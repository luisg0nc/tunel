"""Sorting the body's triangles into its openings by the faces the job names, and finding an opening left open."""

import numpy as np
import pytest

from shapes import STRAIGHT, TEE, a_body, plane_face, voxels_mm
from tunel_kernel import regions, surface
from tunel_kernel.events import EngineError
from tunel_kernel.job import Face, Opening


def opening(name, kind, *faces, **numbers):
    keys = {"speed_ms": None, "flow_m3s": None, "pressure_pa": None}
    keys.update(numbers or ({"speed_ms": 6} if kind == "inlet" else {"pressure_pa": 0}))
    made = tuple(Face(f["ref"], f["area"], tuple(f["centre"]), tuple(f["normal"]) if f["normal"] else None, f.get("box")) for f in faces)
    return Opening(name, kind, keys["speed_ms"], keys["flow_m3s"], keys["pressure_pa"], made)


def area_of(body, indices):
    corners = body.points[body.triangles[indices]] * 1000
    return float(np.linalg.norm(np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]), axis=1).sum() / 2)


def test_each_end_of_a_straight_duct_goes_to_its_opening():
    body = a_body(STRAIGHT)
    inlet = opening("in", "inlet", plane_face("duct/air/F1", body, 0, -1, 0))
    outlet = opening("out", "outlet", plane_face("duct/air/F2", body, 0, 1, 200))
    sorted_ = regions.sort(body, (inlet, outlet))
    assert list(sorted_) == ["in", "out"]
    assert area_of(body, sorted_["in"]) == pytest.approx(1600) and area_of(body, sorted_["out"]) == pytest.approx(1600)
    assert (body.points[body.triangles[sorted_["in"]]][..., 0] == 0).all()
    assert body.points[body.triangles[sorted_["out"]]][..., 0] == pytest.approx(0.2)
    wall = regions.wall(body, sorted_)
    assert len(wall) + 4 == len(body.triangles) and area_of(body, wall) == pytest.approx(4 * 200 * 40)


def test_a_face_of_another_part_is_matched_in_that_part_s_own_frame():
    # The air of two parts joined into an L: the duct along x, and a pipe turned a quarter about z and stood on its end.
    body = a_body([(i, 0, 0) for i in range(6)] + [(5, j, 0) for j in range(1, 6)])
    turned = np.array([[0, -1, 0, 240], [1, 0, 0, 40], [0, 0, 1, 0], [0, 0, 0, 1]], dtype=float)
    inlet = opening("in", "inlet", plane_face("duct/air/F1", body, 0, -1, 0))
    # The pipe's far end as torno tells it, in the pipe's own millimetres: along its own +x.
    out_face = Face("pipe/air/F2", 1600, (200, 20, 20), (1, 0, 0), None, "pipe")
    outlet = Opening("out", "outlet", None, None, 0, (out_face,))
    sorted_ = regions.sort(body, (inlet, outlet), {"duct": np.eye(4), "pipe": turned})
    assert area_of(body, sorted_["out"]) == pytest.approx(1600)
    assert body.points[body.triangles[sorted_["out"]]][..., 1] == pytest.approx(0.24)
    # Taken in the first part's frame, the same numbers match nothing.
    with pytest.raises(EngineError) as error:
        regions.sort(body, (inlet, outlet))
    assert error.value.code == "openings" and "pipe/air/F2" in error.value.message


def test_the_three_ends_of_a_tee_go_to_their_openings():
    body = a_body(TEE)
    inlet = opening("in", "inlet", plane_face("tee/air/F1", body, 0, -1, 0))
    left = opening("left", "outlet", plane_face("tee/air/F2", body, 1, -1, -80))
    right = opening("right", "outlet", plane_face("tee/air/F3", body, 1, 1, 120))
    sorted_ = regions.sort(body, (inlet, left, right))
    for name, axis, at in (("in", 0, 0), ("left", 1, -0.08), ("right", 1, 0.12)):
        assert area_of(body, sorted_[name]) == pytest.approx(1600)
        assert body.points[body.triangles[sorted_[name]]][..., axis] == pytest.approx(at)
    assert regions.leaks(body, sorted_) == []


def test_an_opening_of_two_faces_takes_both():
    body = a_body(TEE)
    both = opening("ends", "outlet", plane_face("tee/air/F2", body, 1, -1, -80), plane_face("tee/air/F3", body, 1, 1, 120))
    sorted_ = regions.sort(body, (opening("in", "inlet", plane_face("tee/air/F1", body, 0, -1, 0)), both))
    assert area_of(body, sorted_["ends"]) == pytest.approx(3200)


@pytest.mark.parametrize(
    "change",
    [
        lambda f: {**f, "area": f["area"] * 1.02},
        lambda f: {**f, "centre": [f["centre"][0], f["centre"][1] + 1, f["centre"][2]]},
        lambda f: {**f, "normal": [-np.cos(np.radians(3)), np.sin(np.radians(3)), 0]},
    ],
)
def test_a_face_that_matches_nothing_is_openings_naming_its_ref(change):
    body = a_body(STRAIGHT)
    face = change(plane_face("duct/air/F1", body, 0, -1, 0))
    with pytest.raises(EngineError) as error:
        regions.sort(body, (opening("in", "inlet", face), opening("out", "outlet", plane_face("duct/air/F2", body, 0, 1, 200))))
    assert error.value.code == "openings" and "duct/air/F1" in error.value.message
    assert "in" in error.value.message


def test_a_face_within_the_tolerances_still_matches():
    body = a_body(STRAIGHT)
    face = plane_face("duct/air/F1", body, 0, -1, 0)
    # Within 1 % of the area, a hair off its centre and 1 degree off its normal, as a tessellation may be.
    face = {**face, "area": face["area"] * 1.008, "centre": [0.1, 20.1, 19.95], "normal": [-np.cos(np.radians(1)), 0, np.sin(np.radians(1))]}
    sorted_ = regions.sort(body, (opening("in", "inlet", face), opening("out", "outlet", plane_face("duct/air/F2", body, 0, 1, 200))))
    assert area_of(body, sorted_["in"]) == pytest.approx(1600)


def test_a_face_that_is_no_plane_matches_by_its_area_its_box_and_a_point_on_it():
    body = a_body(STRAIGHT)
    face = plane_face("duct/air/F1", body, 0, -1, 0)
    curved = {"ref": "duct/air/F1", "area": face["area"], "centre": [0, 5, 7], "normal": None, "box": ((0, 0, 0), (0, 40, 40))}
    sorted_ = regions.sort(body, (opening("in", "inlet", curved), opening("out", "outlet", plane_face("duct/air/F2", body, 0, 1, 200))))
    assert area_of(body, sorted_["in"]) == pytest.approx(1600)
    off = {**curved, "centre": [10, 5, 7]}
    with pytest.raises(EngineError) as error:
        regions.sort(body, (opening("in", "inlet", off), opening("out", "outlet", plane_face("duct/air/F2", body, 0, 1, 200))))
    assert error.value.code == "openings" and "duct/air/F1" in error.value.message


def test_two_refs_on_one_face_are_refused():
    body = a_body(STRAIGHT)
    face = plane_face("duct/air/F1", body, 0, -1, 0)
    twice = {**face, "ref": "duct/air/F9"}
    with pytest.raises(EngineError) as error:
        regions.sort(body, (opening("in", "inlet", face), opening("out", "outlet", twice)))
    assert error.value.code == "openings" and "duct/air/F1" in error.value.message and "duct/air/F9" in error.value.message


def test_a_tee_with_one_end_not_named_is_no_leak_but_a_wall():
    body = a_body(TEE)
    sorted_ = regions.sort(body, (opening("in", "inlet", plane_face("tee/air/F1", body, 0, -1, 0)),
                                  opening("left", "outlet", plane_face("tee/air/F2", body, 1, -1, -80))))
    assert regions.leaks(body, sorted_) == []
    # The end not named is wall: closed, and so is the whole.
    assert area_of(body, regions.wall(body, sorted_)) == pytest.approx(area_of(body, np.arange(len(body.triangles))) - 3200)


def test_a_body_with_a_face_missing_is_a_leak_answered_with_its_middle():
    points, triangles, tags = voxels_mm(TEE)
    # The end at y = 120 mm is not there: the body is open there.
    end = (points[triangles][..., 1] == 120).all(axis=1)
    body = surface.made("tee", points, triangles[~end], np.eye(4), faces=tags[~end])
    assert not body.closed
    sorted_ = regions.sort(body, (opening("in", "inlet", plane_face("tee/air/F1", body, 0, -1, 0)),
                                  opening("left", "outlet", plane_face("tee/air/F2", body, 1, -1, -80))))
    found = regions.leaks(body, sorted_)
    assert len(found) == 1
    np.testing.assert_allclose(found[0], [180, 120, 20])
    with pytest.raises(EngineError) as error:
        regions.hold(body, sorted_)
    assert error.value.code == "surface_open" and "(180, 120, 20)" in error.value.message


def test_a_closed_body_holds():
    body = a_body(STRAIGHT)
    sorted_ = regions.sort(body, (opening("in", "inlet", plane_face("duct/air/F1", body, 0, -1, 0)),
                                  opening("out", "outlet", plane_face("duct/air/F2", body, 0, 1, 200))))
    regions.hold(body, sorted_)


def test_a_body_that_is_all_openings_has_no_wall():
    # One cube, with every face named in turn by two openings.
    body = a_body([(0, 0, 0)])
    faces = [plane_face(f"c/air/F{n}", body, axis, side, 40 if side > 0 else 0) for n, (axis, side) in enumerate([(a, s) for a in range(3) for s in (-1, 1)])]
    with pytest.raises(EngineError) as error:
        regions.sort(body, (opening("in", "inlet", *faces[:3]), opening("out", "outlet", *faces[3:])))
    assert error.value.code == "openings" and "wall" in error.value.message


def test_the_names_are_made_safe_and_prefixed_so_wall_matches_none():
    named = regions.solid_names(["in", "wall", "a b", "a_b", "über"])
    assert named == {"in": "opening_in", "wall": "opening_wall", "a b": "opening_a_b", "a_b": "opening_a_b_2", "über": "opening__ber"}
    assert regions.WALL not in named.values()
    assert all(not name.startswith(regions.WALL) for name in named.values())


def test_the_stl_has_one_solid_to_a_region(tmp_path):
    body = a_body(STRAIGHT)
    sorted_ = regions.sort(body, (opening("in", "inlet", plane_face("duct/air/F1", body, 0, -1, 0)),
                                  opening("out", "outlet", plane_face("duct/air/F2", body, 0, 1, 200))))
    path = tmp_path / "air.stl"
    solids = {"wall": regions.wall(body, sorted_), "opening_in": sorted_["in"], "opening_out": sorted_["out"]}
    surface.write_stl((body,), path, regions=solids)
    text = path.read_text()
    assert [line.split()[1] for line in text.splitlines() if line.startswith("solid ")] == ["wall", "opening_in", "opening_out"]
    assert text.count("facet normal") == len(body.triangles)
    inlet = text.split("solid opening_in\n", 1)[1].split("endsolid", 1)[0]
    # Outward: the inlet's facets face -x.
    assert inlet.count("facet normal -1 0 0") == 2


def test_gmsh_s_faces_are_kept_from_the_msh(tmp_path):
    (tmp_path / "s.msh").write_text(
        "$MeshFormat\n4.1 0 8\n$EndMeshFormat\n"
        "$Nodes\n1 4 1 4\n2 1 0 4\n1\n2\n3\n4\n0 0 0\n1 0 0\n1 1 0\n0 1 0\n$EndNodes\n"
        "$Elements\n2 2 1 2\n2 7 2 1\n1 1 2 3\n2 9 2 1\n2 1 3 4\n$EndElements\n"
    )
    points, triangles, faces = surface.read_msh_faces(tmp_path / "s.msh")
    assert len(points) == 4 and triangles.tolist() == [[0, 1, 2], [0, 2, 3]] and faces.tolist() == [7, 9]
    assert [len(x) for x in surface.read_msh(tmp_path / "s.msh")] == [4, 2]


def test_a_surface_keeps_its_tags_through_the_merge_of_its_points():
    points, triangles, tags = voxels_mm(STRAIGHT)
    # A triangle with no area, which the merge drops, and its tag with it.
    points = np.vstack([points, points[0]])
    triangles = np.vstack([triangles, [[0, len(points) - 1, 1]]])
    tags = np.append(tags, 99)
    body = surface.made("duct", points, triangles, np.eye(4), faces=tags)
    assert body.closed and len(body.faces) == len(body.triangles) and 99 not in body.faces
