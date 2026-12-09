import re

import numpy as np
import pytest

from tunel_kernel import read


def write_forces(folder, rows, order=("total", "pressure", "viscous"), time="0", header="Force"):
    """A force file as the forces function object writes one, with its column groups in `order`."""
    (folder / time).mkdir(parents=True, exist_ok=True)
    names = [f"{group}_{axis}" for group in order for axis in "xyz"]
    lines = [f"# {header}", "# CofR                : (0 0 0)", "#", "# Time\t" + "\t".join(names)]
    for iteration, total in rows:
        groups = {"total": total, "pressure": [v - 1 for v in total], "viscous": [1, 1, 1]}
        lines.append(f"{iteration}\t" + "\t".join(f"{v:g}" for group in order for v in groups[group]))
    (folder / time / f"{header.lower()}.dat").write_text("\n".join(lines) + "\n")


def test_forces_are_found_by_their_columns_names(tmp_path):
    write_forces(tmp_path, [(1, [-10, 0, 3]), (2, [-11, 0.5, 4])], order=("viscous", "total", "pressure"))
    write_forces(tmp_path, [(1, [1, 2, 3]), (2, [4, 5, 6])], order=("pressure", "viscous", "total"), header="Moment")
    found = read.forces(tmp_path)
    assert found["iterations"].tolist() == [1, 2]
    assert found["force"].tolist() == [[-10, 0, 3], [-11, 0.5, 4]]
    assert found["moment"].tolist() == [[1, 2, 3], [4, 5, 6]]


def test_forces_with_no_total_are_pressure_and_viscous(tmp_path):
    write_forces(tmp_path, [(1, [-10, 0, 3])], order=("pressure", "viscous"))
    assert read.forces(tmp_path)["force"].tolist() == [[-10, 0, 3]]


def test_forces_of_a_run_taken_up_again_follow_on(tmp_path):
    write_forces(tmp_path, [(1, [-10, 0, 0])])
    write_forces(tmp_path, [(2, [-12, 0, 0])], time="1")
    assert read.forces(tmp_path)["force"][:, 0].tolist() == [-10, -12]


def test_vectors_in_brackets_are_read_too(tmp_path):
    (tmp_path / "0").mkdir()
    (tmp_path / "0" / "force.dat").write_text("# Time total_x total_y total_z\n5 (1 2 3)\n")
    assert read.forces(tmp_path)["force"].tolist() == [[1, 2, 3]]


def test_no_force_file_is_an_error(tmp_path):
    with pytest.raises(ValueError):
        read.forces(tmp_path)


TWO_TRIANGLES = """\
# vtk DataFile Version 2.0
sampled surface
ASCII
DATASET POLYDATA
POINTS 4 float
0 0 0 1 0 0
1 1 0 0 1 0
POLYGONS 2 8
3 0 1 2
3 0 2 3
CELL_DATA 2
FIELD attributes 2
p 1 2 float
-0.5 1.5
wallShearStress 3 2 float
0.1 0 0 0.2 0 0
"""


def test_a_vtk_surface_of_two_triangles(tmp_path):
    (tmp_path / "s.vtk").write_text(TWO_TRIANGLES)
    points, triangles, fields = read.vtk_surface(tmp_path / "s.vtk")
    assert points.shape == (4, 3) and triangles.tolist() == [[0, 1, 2], [0, 2, 3]]
    assert fields["p"].tolist() == [-0.5, 1.5]
    assert fields["wallShearStress"].shape == (2, 3) and fields["wallShearStress"][1, 0] == 0.2


def test_a_quad_is_a_fan_of_triangles_and_its_value_goes_to_both(tmp_path):
    (tmp_path / "q.vtk").write_text(
        "# vtk DataFile Version 2.0\nq\nASCII\nDATASET POLYDATA\nPOINTS 4 float\n0 0 0 1 0 0 1 1 0 0 1 0\n"
        "POLYGONS 1 5\n4 0 1 2 3\nCELL_DATA 1\nSCALARS p float 1\nLOOKUP_TABLE default\n0.25\n"
        "POINT_DATA 4\nVECTORS U float\n1 0 0 1 0 0 1 0 0 1 0 0\n"
    )
    points, triangles, fields = read.vtk_surface(tmp_path / "q.vtk")
    assert triangles.tolist() == [[0, 1, 2], [0, 2, 3]]
    assert fields["p"].tolist() == [0.25, 0.25]
    assert fields["U"].shape == (4, 3)


def test_what_is_not_legacy_ascii_vtk_is_refused(tmp_path):
    (tmp_path / "b.vtk").write_text("# vtk DataFile Version 2.0\nb\nBINARY\nDATASET POLYDATA\n")
    with pytest.raises(ValueError):
        read.vtk_surface(tmp_path / "b.vtk")


def test_y_plus_over_the_items_patches_at_the_newest_time(tmp_path):
    (tmp_path / "0").mkdir()
    (tmp_path / "0" / "yPlus.dat").write_text(
        "# y+ ()\n# Time\tpatch\tmin\tmax\taverage\n"
        "100\tpart_body\t1\t500\t60\n100\tground\t0.1\t9000\t20\n"
        "200\tpart_body\t4\t190\t48\n200\tpart_wing_part_wing\t6\t120\t30\n200\tground\t0.1\t9000\t20\n"
    )
    assert read.yplus(tmp_path, re.compile(r"part_.*")) == {"min": 4, "mean": 39, "max": 190}


def test_no_y_plus_is_none(tmp_path):
    assert read.yplus(tmp_path, re.compile(r"part_.*")) is None


# What ESI's v2512 wrote in a real run of a 100 mm cube, cut to a few rows ---------------------------------------------

SAMPLES = __import__("pathlib").Path(__file__).parent / "samples" / "v2512"


def test_v2512_s_skin_has_the_time_as_field_data_before_its_points(tmp_path):
    """The writer puts the time first, as a FIELD of the whole data set, and then both fields of the cells in one file."""
    points, triangles, fields = read.vtk_surface(SAMPLES / "skin.vtk")
    assert points.shape == (4, 3) and triangles.tolist() == [[0, 1, 3], [1, 2, 3]]
    assert fields["p"].tolist() == [-129.37886, -129.37886]
    assert fields["wallShearStress"].shape == (2, 3)
    assert "TimeValue" not in fields


def test_v2512_s_force_and_moment_files(tmp_path):
    (tmp_path / "0").mkdir()
    for name in ("force.dat", "moment.dat"):
        (tmp_path / "0" / name).write_text((SAMPLES / name).read_text())
    found = read.forces(tmp_path)
    assert found["iterations"].tolist() == [1, 2, 3]
    assert found["force"][0].tolist() == [-3.5628953, -0.0115960663, -0.0684751349]
    assert found["moment"][2].tolist() == [-1.51402229e-05, 2.3202894e-03, 4.07536789e-04]


def test_v2512_s_y_plus_file_says_the_last_time_twice(tmp_path):
    (tmp_path / "0").mkdir()
    (tmp_path / "0" / "yPlus.dat").write_text((SAMPLES / "yPlus.dat").read_text())
    told = read.yplus(tmp_path, re.compile(r"part_.*"))
    assert told == pytest.approx({"min": 0.686793426, "mean": 12.4559847, "max": 39.159002})


@pytest.mark.parametrize(
    ("name", "columns", "first"),
    [
        ("flow.surfaceFieldValue.dat", ["Time", "sum(phi)"], [1, -7.99999964e-03]),
        ("pressure.surfaceFieldValue.dat", ["Time", "areaAverage(p)", "areaAverage(pTotal)"], [1, 9.42497959, 21.9249796]),
        ("freestream.surfaceFieldValue.dat", ["Time", "areaAverage(p)"], [1, None]),
    ],
)
def test_v2512_s_surface_field_value_files(tmp_path, name, columns, first):
    """Four lines of the region first, then the columns' names after `Time`, tab between them."""
    (tmp_path / "0").mkdir()
    (tmp_path / "0" / "surfaceFieldValue.dat").write_text((SAMPLES / name).read_text())
    table = read.series(tmp_path)
    assert list(table) == columns and len(table["Time"]) == 3
    assert [table[c][0] for c in columns if first[columns.index(c)] is not None] == pytest.approx([v for v in first if v is not None])
