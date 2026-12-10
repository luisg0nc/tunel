"""Of a through study of several parts: their air checked two by two and joined into one body, with the faces where
each two meet. The words of each refusal, from numbers the kernel would print; then, with the real gmsh, boxes made as
STEP files and joined."""

import re
import subprocess

import numpy as np
import pytest

from conftest import IDENTITY, a_parts_job
from shapes import a_body
from tunel_kernel import join, surface
from tunel_kernel.events import EngineError
from tunel_kernel.job import Face, Opening
from tunel_kernel.job import read as read_job


def placed(cells, item_id, shift_mm=(0.0, 0.0, 0.0)):
    """A body of 40 mm cubes, moved by `shift_mm`."""
    body = a_body(cells, item_id)
    return surface.made(item_id, body.points * 1000 + np.asarray(shift_mm), body.triangles, np.eye(4), body.faces)


DUCT = [(i, 0, 0) for i in range(5)]


def test_what_the_kernel_prints_is_read_wherever_a_line_of_progress_leaves_it():
    text = (
        "Info    : [ 90%] Intersection - Classify solids          tunel common 0 1 356.568338 1459.82815\n"
        "tunel body 0 1 160000\nInfo    : Done\ntunel side 0 1 3 18 705.7235\ntunel joined 1\n"
    )
    found = join.said(text)
    assert found["common"] == [(0, 1, 356.568338, 1459.82815)]
    assert found["body"] == [(0, 1, 160000)]
    assert found["side"] == [(0, 1, 3, 18, 705.7235)]
    assert found["joined"] == [(1,)]


def test_the_faces_two_pieces_share_are_where_the_two_meet():
    # Two boxes that touch: the end of one is shared by the two pieces, 3 and 4.
    found = join.said("tunel common 0 1 0 0\ntunel side 0 1 3 20 896\ntunel side 0 1 3 18 705.7\ntunel side 0 1 4 16 7560\ntunel side 0 1 4 18 705.7\n")
    pair = join.pairs_said(found)[(0, 1)]
    assert pair.touch and pair.common == 0 and pair.meeting() == (18,)


def test_of_a_sliver_the_face_across_it_is_taken_and_not_the_one_round_its_side():
    # A box and a cylinder 0.5 mm into it: the piece they share (4) has a disc and a ring with the box's piece (3), and a
    # disc with the cylinder's (5).
    lines = [
        "tunel common 0 1 356.57 1459.8",
        "tunel side 0 1 3 15 893", "tunel side 0 1 3 16 47.25", "tunel side 0 1 3 17 705.7",
        "tunel side 0 1 4 18 706.85", "tunel side 0 1 4 16 47.25", "tunel side 0 1 4 17 705.7",
        "tunel side 0 1 5 19 7512", "tunel side 0 1 5 18 706.85",
    ]
    pair = join.pairs_said(join.said("\n".join(lines)))[(0, 1)]
    assert pair.depth == pytest.approx(0.4885, abs=1e-3)
    assert pair.meeting() == (18,)


def test_two_bodies_that_share_nothing_do_not_touch():
    pair = join.pairs_said(join.said("tunel common 0 1 0 0\ntunel side 0 1 3 11 1600\ntunel side 0 1 4 16 7560\n"))[(0, 1)]
    assert not pair.touch and pair.meeting() == ()


def test_an_overlap_deeper_than_a_sliver_is_refused_with_the_two_and_the_volume():
    parts = (placed(DUCT, "plenum"), placed(DUCT, "runner", (196, 0, 0)))
    pairs = {(0, 1): join.Pair(0, 1, 6400.0, 3520.0, ((5, 1, 2, 1600.0),))}
    with pytest.raises(EngineError) as error:
        join.hold(["plenum", "runner"], [(0, 1, 320000), (1, 1, 320000)], pairs, parts)
    assert error.value.code == "overlap"
    assert error.value.message == (
        "plenum and runner overlap by 6400 mm3, about 3.64 mm deep. Their air may overlap by a sliver of at most 0.5 mm: "
        "move one in the Assembly so that they meet at a face."
    )


def test_an_overlap_of_a_sliver_is_joined():
    parts = (placed(DUCT, "plenum"), placed(DUCT, "runner", (199.7, 0, 0)))
    pairs = {(0, 1): join.Pair(0, 1, 480.0, 3216.0, ((5, 1, 2, 1600.0), (6, 2, 3, 1600.0)))}
    join.hold(["plenum", "runner"], [(0, 1, 320000), (1, 1, 320000)], pairs, parts)


def test_two_bodies_apart_are_refused_with_the_gap_in_mm():
    parts = (placed(DUCT, "plenum"), placed(DUCT, "runner", (203.2, 0, 0)))
    pairs = {(0, 1): join.Pair(0, 1, 0.0, 0.0, ())}
    with pytest.raises(EngineError) as error:
        join.hold(["plenum", "runner"], [(0, 1, 1), (1, 1, 1)], pairs, parts)
    assert error.value.code == "apart"
    assert error.value.message == (
        "plenum and runner do not touch: their air is 3.2 mm apart. Move one in the Assembly so that the two meet at a face."
    )


def test_of_three_bodies_in_two_pieces_the_nearest_two_across_are_named():
    parts = (placed(DUCT, "plenum"), placed(DUCT, "pipe", (200, 0, 0)), placed(DUCT, "chamber", (0, 60, 0)))
    touching = {(0, 1): join.Pair(0, 1, 0.0, 0.0, ((5, 1, 2, 1600.0),))}
    with pytest.raises(EngineError) as error:
        join.hold(["plenum", "pipe", "chamber"], [(0, 1, 1), (1, 1, 1), (2, 1, 1)], touching, parts)
    assert "plenum and chamber do not touch: their air is 20 mm apart." in error.value.message


def test_two_bodies_that_meet_along_an_edge_alone_are_refused_in_words():
    parts = (placed(DUCT, "plenum"), placed(DUCT, "runner", (0, 40, 40)))
    with pytest.raises(EngineError) as error:
        join.hold(["plenum", "runner"], [(0, 1, 1), (1, 1, 1)], {(0, 1): join.Pair(0, 1, 0.0, 0.0, ())}, parts)
    assert error.value.code == "apart" and "touch only along an edge or at a point" in error.value.message


def test_a_body_that_is_no_solid_is_named():
    parts = (placed(DUCT, "plenum"), placed(DUCT, "runner", (200, 0, 0)))
    with pytest.raises(EngineError) as error:
        join.hold(["plenum", "runner"], [(0, 1, 1), (1, 0, 0)], {}, parts, apart=False)
    assert error.value.code == "surface_open" and "The air of runner is no closed solid" in error.value.message


def test_the_gap_is_measured_to_the_skin_and_not_only_between_vertices():
    # A cube over the middle of a large face, whose nearest vertex is 100 mm from the face's corners.
    floor = placed([(i, j, 0) for i in range(5) for j in range(5)], "floor")
    cube = placed([(0, 0, 0)], "cube", (60, 60, 47))
    assert join.gap_mm(floor, cube) == pytest.approx(7.0)


def a_meet(a="plenum", b="runner", x_mm=200.0):
    """The square where a duct's end meets the next along x, turned from `a` into `b`."""
    points = np.array([[x_mm, 0, 0], [x_mm, 40, 0], [x_mm, 40, 40], [x_mm, 0, 40]]) / 1000
    return join.Meet(a, b, points, np.array([[0, 1, 2], [0, 2, 3]]), 1600.0)


def test_an_opening_on_a_face_where_two_parts_meet_is_refused():
    job = read_job_of(a_parts_job())
    inside = Opening("out", "outlet", None, None, 0, (Face("duct/air/F2", 1600, (200, 20, 20), (1, 0, 0), None, "duct"),))
    with pytest.raises(EngineError) as error:
        join.hold_openings(job, [a_meet("duct", "pipe")], [job.openings[0], inside])
    assert error.value.code == "openings"
    assert error.value.message == (
        'The outlet "out" names duct/air/F2, which lies where duct meets pipe, inside the joined air: it can be no opening. '
        "Name a face on the outside of the air."
    )
    # The pipe's own far end, told in its own frame, is on the outside.
    join.hold_openings(job, [a_meet("duct", "pipe")], job.openings)


def read_job_of(job, tmp=None):
    import json
    import tempfile
    from pathlib import Path

    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "job.json"
        path.write_text(json.dumps(job))
        return read_job(path)


def test_a_meeting_face_is_turned_to_face_into_the_second_body():
    runner = placed(DUCT, "runner", (200, 0, 0))
    meet = a_meet()
    # Its triangles as given face -x, out of the runner.
    turned = join._oriented(meet.points, meet.triangles, runner)
    a, b, c = (meet.points[turned[:, i]] for i in range(3))
    assert (np.cross(b - a, c - a)[:, 0] > 0).all()


def test_the_geo_places_each_body_by_its_matrix_and_asks_only_of_the_pairs_given():
    job = read_job_of(a_parts_job())
    text = join.meet_geo(job, [(0, 1)], 400.0)
    assert 'b0() = ShapeFromFile("item0.step");' in text and 'b1() = ShapeFromFile("item1.step");' in text
    assert "Affine { 1, 0, 0, 200, 0, 1, 0, 0, 0, 0, 1, 0 } { Volume{b1()}; }" in text
    assert "c() = BooleanIntersection{ Volume{b0()}; }{ Volume{b1()}; };" in text
    assert "Geometry.ToleranceBoolean = 0.001;" in text and "Mesh.SaveAll = 0;" in text
    assert "BooleanUnion{ Volume{b0()}; Delete; }{ Volume{b1()}; Delete; }" in join.joined_geo(job, 400.0)


# With the real gmsh ----------------------------------------------------------------------------------------------------


def step_of(tmp_path, name, shape):
    """A STEP file of one OpenCASCADE shape of gmsh's `.geo` language, in mm."""
    geo = tmp_path / f"{name}.geo"
    geo.write_text(f'SetFactory("OpenCASCADE");\n{shape}\nSave "{name}.step";\n')
    subprocess.run(surface.gmsh_command(geo.name, "-0", "-nopopup", "-o", f"{name}.unused"), cwd=tmp_path, check=True, capture_output=True)
    return tmp_path / f"{name}.step"


def a_real_job(tmp_path, pipe_at_mm, pipe="Cylinder(1) = {0, 20, 20, 150, 0, 0, 15};"):
    """A 200 mm box duct, 40 mm square, and a round pipe along x from `pipe_at_mm`, as STEP files, in a job."""
    box = step_of(tmp_path, "box", "Box(1) = {0, 0, 0, 200, 40, 40};")
    tube = step_of(tmp_path, "pipe", pipe)
    job = a_parts_job(
        items=[
            {"id": "plenum", "step": str(box), "matrix": list(IDENTITY)},
            {"id": "runner", "step": str(tube), "matrix": [1, 0, 0, pipe_at_mm, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]},
        ]
    )
    job["openings"][1]["faces"][0]["item"] = "runner"
    return read_job_of(job)


def joined_of(tmp_path, job):
    parts = surface.of(job, tmp_path / "surfaces", tmp_path / "run.log", 120)
    return join.join(job, parts, tmp_path / "join", tmp_path / "run.log", 120)


def volume_mm3(body):
    a, b, c = (body.points[body.triangles[:, i]] * 1000 for i in range(3))
    return abs(float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum())) / 6


@pytest.mark.gmsh
def test_a_box_and_a_pipe_that_meet_end_to_end_join_into_one_closed_body(tmp_path):
    joined = joined_of(tmp_path, a_real_job(tmp_path, 200))
    body = joined.body
    assert body.id == "plenum" and body.closed
    assert volume_mm3(body) == pytest.approx(200 * 40 * 40 + np.pi * 15**2 * 150, rel=0.01)
    (meet,) = joined.meets
    assert (meet.a, meet.b) == ("plenum", "runner")
    assert meet.area_mm2 == pytest.approx(np.pi * 15**2, rel=0.01)
    corners = meet.corners_mm()
    assert corners[..., 0] == pytest.approx(200)
    # Turned from the box into the pipe: along +x.
    assert (np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])[:, 0] > 0).all()


@pytest.mark.gmsh
def test_a_pipe_a_sliver_into_the_box_is_joined(tmp_path):
    joined = joined_of(tmp_path, a_real_job(tmp_path, 199.7))
    assert joined.body.closed and len(joined.meets) == 1
    assert joined.meets[0].area_mm2 == pytest.approx(np.pi * 15**2, rel=0.02)


@pytest.mark.gmsh
def test_a_pipe_5_mm_into_the_box_is_refused_with_its_volume(tmp_path):
    with pytest.raises(EngineError) as error:
        joined_of(tmp_path, a_real_job(tmp_path, 195))
    assert error.value.code == "overlap"
    # 5 mm of a pipe of 15 mm radius: 3530 mm3, about 3.75 mm deep.
    assert re.match(r"plenum and runner overlap by 35\d0 mm3, about 3\.[78]\d? mm deep\.", error.value.message), error.value.message


@pytest.mark.gmsh
def test_a_pipe_3_mm_off_the_box_is_refused_with_the_gap(tmp_path):
    with pytest.raises(EngineError) as error:
        joined_of(tmp_path, a_real_job(tmp_path, 203))
    assert error.value.code == "apart"
    assert error.value.message.startswith("plenum and runner do not touch: their air is 3 mm apart.")


@pytest.mark.gmsh
def test_the_join_keeps_the_faces_of_each_part_for_its_openings(tmp_path):
    from tunel_kernel import regions

    job = a_real_job(tmp_path, 200)
    # The pipe's far end, in the pipe's own frame.
    out = Opening("out", "outlet", None, None, 0, (Face("runner/air/F3", np.pi * 15**2, (150, 20, 20), (1, 0, 0), None, "runner"),))
    inlet = Opening("in", "inlet", 6, None, None, (Face("plenum/air/F1", 1600, (0, 20, 20), (-1, 0, 0), None, "plenum"),))
    joined = joined_of(tmp_path, job)
    sorted_ = regions.sort(joined.body, (inlet, out), {item.id: item.matrix for item in job.items})
    regions.hold(joined.body, sorted_)
    corners = joined.body.points[joined.body.triangles[sorted_["out"]]] * 1000
    assert corners[..., 0] == pytest.approx(350)
