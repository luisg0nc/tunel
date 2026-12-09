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
