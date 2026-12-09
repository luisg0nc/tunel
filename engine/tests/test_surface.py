import math
import subprocess

import numpy as np
import pytest

from conftest import IDENTITY, a_job
from shapes import a_surface, cube_mm
from tunel_kernel import surface
from tunel_kernel.events import EngineError
from tunel_kernel.job import read


def test_a_cube_is_closed_and_in_metres():
    made = a_surface()
    assert made.closed
    np.testing.assert_allclose(made.box[0], [0, 0, 0])
    np.testing.assert_allclose(made.box[1], [0.1, 0.1, 0.1])


def test_a_cube_with_a_face_removed_is_not_closed():
    points, triangles = cube_mm()
    assert not surface.made("body", points, triangles[2:], np.eye(4)).closed


def test_the_triangles_are_turned_outward_whatever_they_came_as():
    points, triangles = cube_mm()
    # Every other triangle turned the wrong way, as faces of a STEP may come.
    triangles = triangles.copy()
    triangles[::2] = triangles[::2, ::-1]
    made = surface.made("body", points, triangles, np.eye(4))
    assert made.closed
    a, b, c = (made.points[made.triangles[:, i]] for i in range(3))
    outward = np.einsum("ij,ij->i", np.cross(b - a, c - a), (a + b + c) / 3 - made.points.mean(axis=0))
    assert (outward > 0).all()


def test_the_matrix_puts_an_item_in_the_first_one_s_frame():
    points, triangles = cube_mm(size=10)
    moved = np.array(IDENTITY, dtype=float).reshape(4, 4)
    moved[0, 3] = 100
    made = surface.made("wing", points, triangles, moved)
    np.testing.assert_allclose(made.box[0], [0.1, 0, 0])
    np.testing.assert_allclose(made.box[1], [0.11, 0.01, 0.01])


def test_the_frontal_area_of_a_cube():
    area = surface.frontal_area((a_surface(),), (-1, 0, 0))
    assert math.isclose(area, 10_000, rel_tol=0.01), area


def test_the_frontal_area_of_a_cube_turned_45_degrees():
    area = surface.frontal_area((a_surface(turn_deg=45),), (-1, 0, 0))
    assert math.isclose(area, 10_000 * math.sqrt(2), rel_tol=0.02), area


def test_the_frontal_area_of_two_cubes_one_behind_the_other_is_one_cube_s():
    surfaces = (a_surface("a"), a_surface("b", at=(300, 0, 0)))
    assert math.isclose(surface.frontal_area(surfaces, (-1, 0, 0)), 10_000, rel_tol=0.01)
    assert math.isclose(surface.frontal_area(surfaces, (0, 1, 0)), 20_000, rel_tol=0.01)


def test_two_cubes_that_share_volume_overlap():
    assert surface.overlap((a_surface("a"), a_surface("b", at=(50, 50, 50)))) == ("a", "b")


def test_a_cube_inside_another_overlaps():
    assert surface.overlap((a_surface("big"), a_surface("small", size=10, at=(40, 40, 40)))) == ("big", "small")


def test_two_bars_that_cross_overlap_with_no_corner_inside_the_other():
    # A bar along x and one along y, crossing at the middle: neither has a vertex inside the other.
    def bar(item_id, length_axis):
        points, triangles = cube_mm(size=1)
        scale = np.array([10.0, 10.0, 10.0])
        scale[length_axis] = 100
        points = points * scale - scale / 2
        return surface.made(item_id, points, triangles, np.eye(4))

    assert surface.overlap((bar("x", 0), bar("y", 1))) == ("x", "y")


def test_two_cubes_apart_do_not_overlap():
    assert surface.overlap((a_surface("a"), a_surface("b", at=(150, 0, 0)))) is None


def test_two_cubes_that_touch_do_not_overlap():
    assert surface.overlap((a_surface("a", divisions=4), a_surface("b", at=(100, 0, 0), divisions=4))) is None


def test_the_stl_names_each_solid_and_is_in_metres(tmp_path):
    path = tmp_path / "items.stl"
    surface.write_stl((a_surface("body"), a_surface("front-wing", at=(200, 0, 0))), path)
    text = path.read_text()
    assert text.count("endsolid") == 2
    assert "solid part_body\n" in text and "solid part_front_wing\n" in text
    assert text.count("facet normal") == 24
    vertices = np.array([line.split()[1:] for line in text.splitlines() if line.strip().startswith("vertex")], dtype=float)
    assert vertices.max() == pytest.approx(0.3)


def test_safe_names_are_words_and_never_the_same():
    assert surface.safe_names(["body", "front-wing", "front_wing", "2nd"]) == ["part_body", "part_front_wing", "part_front_wing_2", "part_2nd"]


def test_hold_says_which_surfaces_are_open():
    points, triangles = cube_mm()
    open_one = surface.made("lid", points, triangles[2:], np.eye(4))
    with pytest.raises(EngineError) as error:
        surface.hold((a_surface("body", at=(300, 0, 0)), open_one), up=(0, 0, 1), ground_mm=None)
    assert error.value.code == "surface_open" and "lid" in error.value.message and "body" not in error.value.message


def test_hold_says_which_items_overlap():
    with pytest.raises(EngineError) as error:
        surface.hold((a_surface("body"), a_surface("wing", at=(50, 0, 0))), up=(0, 0, 1), ground_mm=None)
    assert error.value.code == "overlap" and "body" in error.value.message and "wing" in error.value.message


def test_hold_refuses_a_ground_through_an_item():
    with pytest.raises(EngineError) as error:
        surface.hold((a_surface("body"),), up=(0, 0, 1), ground_mm=20.0)
    assert error.value.code == "overlap" and "body" in error.value.message


def test_the_lowest_point_along_up():
    assert surface.lowest((a_surface("a", at=(0, 0, -40)), a_surface("b")), (0, 0, 1)) == pytest.approx(-40)


def test_gmsh_s_mesh_file_is_read(tmp_path):
    # Two triangles of a square, as gmsh writes a 2D mesh in format 4.1.
    (tmp_path / "s.msh").write_text(
        "$MeshFormat\n4.1 0 8\n$EndMeshFormat\n"
        "$Nodes\n1 4 1 4\n2 1 0 4\n1\n2\n3\n4\n0 0 0\n1 0 0\n1 1 0\n0 1 0\n$EndNodes\n"
        "$Elements\n2 3 1 3\n1 1 1 1\n1 1 2\n2 1 2 2\n2 1 2 3\n3 1 3 4\n$EndElements\n"
    )
    points, triangles = surface.read_msh(tmp_path / "s.msh")
    assert points.shape == (4, 3)
    assert sorted(map(tuple, triangles.tolist())) == [(0, 1, 2), (0, 2, 3)]


def _box_step(folder):
    """A STEP of a 100 x 60 x 40 mm box, written by gmsh."""
    (folder / "make.geo").write_text('SetFactory("OpenCASCADE");\nBox(1) = {0, 0, 0, 100, 60, 40};\nSave "box.step";\n')
    subprocess.run(surface.gmsh_command("make.geo", "-0", "-nopopup"), cwd=folder, check=True, capture_output=True, timeout=60)
    return folder / "box.step"


@pytest.mark.gmsh
def test_a_step_tessellates_closed(tmp_path, write_job):
    step = _box_step(tmp_path)
    moved = list(IDENTITY)
    moved[3] = 500
    job = read(write_job(a_job(items=[{"id": "box", "step": str(step), "matrix": IDENTITY}, {"id": "moved", "step": str(step), "matrix": moved}])))
    work = tmp_path / "work"
    made = surface.of(job, work, tmp_path / "run.log", limit_s=120)
    assert [s.id for s in made] == ["box", "moved"]
    assert all(s.closed for s in made)
    np.testing.assert_allclose(made[0].box[0], [0, 0, 0], atol=1e-6)
    np.testing.assert_allclose(made[0].box[1], [0.1, 0.06, 0.04], atol=1e-6)
    np.testing.assert_allclose(made[1].box[0], [0.5, 0, 0], atol=1e-6)
    assert math.isclose(surface.frontal_area(made[:1], (-1, 0, 0)), 60 * 40, rel_tol=0.01)
    assert not list(work.glob("**/*.msh")), "gmsh's files are not left behind"


@pytest.mark.gmsh
def test_a_step_that_cannot_be_read_names_its_item(tmp_path, write_job):
    (tmp_path / "bad.step").write_text("not a step")
    job = read(write_job(a_job(items=[{"id": "body", "step": str(tmp_path / "bad.step"), "matrix": IDENTITY}])))
    with pytest.raises(EngineError) as error:
        surface.of(job, tmp_path / "work", tmp_path / "run.log", limit_s=60)
    assert error.value.code == "mesh" and error.value.at == "surface" and "body" in error.value.message
