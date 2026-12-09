"""The point the mesher keeps the cells round, inside the air's body: stepped in from the first inlet's middle."""

import numpy as np
import pytest

from shapes import STRAIGHT, TEE, U_BEND, a_body, plane_face
from test_regions import opening
from tunel_kernel import inside, regions, surface
from tunel_kernel.events import EngineError


def sorted_of(body, *named):
    return regions.sort(body, tuple(opening(name, kind, face) for name, kind, face in named))


def test_the_inside_point_of_a_straight_duct_is_on_its_axis():
    body = a_body(STRAIGHT)
    sorted_ = sorted_of(body, ("in", "inlet", plane_face("d/F1", body, 0, -1, 0)), ("out", "outlet", plane_face("d/F2", body, 0, 1, 200)))
    point = np.asarray(inside.point(body, sorted_, "in")) * 1000
    assert point[1:] == pytest.approx([20, 20], abs=1e-3)
    # One step in: a hundredth of the body's diagonal.
    assert point[0] == pytest.approx(0.01 * np.linalg.norm([200, 40, 40]), rel=1e-3)
    assert inside.contains(body, point / 1000)


def test_the_inside_point_of_a_u_bend_is_in_the_air_and_not_at_the_box_s_middle():
    body = a_body(U_BEND)
    sorted_ = sorted_of(body, ("in", "inlet", plane_face("u/F1", body, 0, -1, 0, near=(0, 20, 20))), ("out", "outlet", plane_face("u/F2", body, 0, -1, 0, near=(0, 140, 20))))
    point = np.asarray(inside.point(body, sorted_, "in"))
    middle = (body.box[0] + body.box[1]) / 2
    assert not inside.contains(body, middle), "the box's middle is outside the U's air, which is what is held"
    assert inside.contains(body, point)
    assert np.linalg.norm(point - middle) > 0.05
    # In the first leg, near the inlet.
    assert point[0] * 1000 < 10 and 0 < point[1] * 1000 < 40


def test_the_inside_point_comes_from_the_inlet_named_whichever_is_listed_first():
    body = a_body(TEE)
    sorted_ = sorted_of(body, ("left", "outlet", plane_face("t/F2", body, 1, -1, -80)), ("in", "inlet", plane_face("t/F1", body, 0, -1, 0)))
    point = np.asarray(inside.point(body, sorted_, "in")) * 1000
    assert point[0] < 10 and point[1:] == pytest.approx([20, 20], abs=1e-3)


def test_no_point_inside_in_200_steps_at_each_of_5_sizes_is_inside(monkeypatch):
    body = a_body(STRAIGHT)
    sorted_ = sorted_of(body, ("in", "inlet", plane_face("d/F1", body, 0, -1, 0)), ("out", "outlet", plane_face("d/F2", body, 0, 1, 200)))
    asked = []
    monkeypatch.setattr(inside, "contains", lambda body, point: asked.append(point) or False)
    with pytest.raises(EngineError) as error:
        inside.point(body, sorted_, "in")
    assert error.value.code == "inside" and "in" in error.value.message
    assert len(asked) == inside.MOST_STEPS * (inside.HALVINGS + 1)
    # A walk of 200 steps, then four again, each of half the step before.
    sizes = [np.linalg.norm(asked[k * inside.MOST_STEPS + 1] - asked[k * inside.MOST_STEPS]) for k in range(inside.HALVINGS + 1)]
    assert sizes == pytest.approx([sizes[0] / 2**k for k in range(inside.HALVINGS + 1)])


def test_contains_by_rays_both_ways_along_three_axes():
    body = a_body(TEE)
    assert inside.contains(body, np.array([0.02, 0.02, 0.02]))
    assert inside.contains(body, np.array([0.18, -0.06, 0.02]))
    assert not inside.contains(body, np.array([0.1, 0.1, 0.02]))
    assert not inside.contains(body, np.array([-0.01, 0.02, 0.02]))


def test_contains_many_answers_each_point_as_contains_does():
    body = a_body(TEE)
    points = np.array([[0.02, 0.02, 0.02], [0.18, -0.06, 0.02], [0.1, 0.1, 0.02], [-0.01, 0.02, 0.02], [0.02, 0.02, 0.05]])
    assert inside.contains_many(body, points).tolist() == [True, True, False, False, False]
    assert inside.contains_many(body, points[:0]).tolist() == []
    assert inside.contains_many(body, points).tolist() == [inside.contains(body, p) for p in points]


def test_contains_many_gives_the_same_whatever_the_size_of_a_chunk(monkeypatch):
    body = a_body(TEE)
    rng = np.random.default_rng(3)
    points = rng.uniform([-0.05, -0.1, -0.02], [0.25, 0.15, 0.06], size=(50, 3))
    whole = inside.contains_many(body, points)
    monkeypatch.setattr(inside, "CHUNK", 1000)
    assert inside.contains_many(body, points).tolist() == whole.tolist()
    assert whole.any() and not whole.all()


def thin(cells):
    """A body of 15 mm cubes."""
    return a_body(cells, size=15.0)


def top_over(body, x_mm):
    """The triangles of the body's top face over x from 0 to `x_mm`."""
    corners = body.points[body.triangles] * 1000
    on_top = np.isclose(corners[..., 2], corners[..., 2].max()).all(axis=1)
    within = (corners[..., 0] <= x_mm + 1e-6).all(axis=1)
    return np.flatnonzero(on_top & within)


def test_a_passage_thinner_than_a_hundredth_of_a_2_m_body_is_found_by_the_inlet_s_size():
    # A channel 2010 mm long and 15 mm high and wide, in by the top of its first 15 mm: a hundredth of the diagonal
    # is 20 mm, which steps over the channel; a quarter of the inlet's side is 3.75 mm.
    body = thin([(i, 0, 0) for i in range(134)])
    assert np.linalg.norm(body.box[1] - body.box[0]) > 2.0
    found = np.array(inside.point(body, {"in": top_over(body, 15)}))
    assert inside.contains(body, found) and 0 < found[2] < 0.015 and found[0] < 0.015


def test_a_step_that_misses_is_halved_before_giving_up():
    # A flat chamber 2010 x 120 x 15 mm, in by 105 x 120 mm of its top: a quarter of the inlet's side is 28 mm, which
    # still steps over the 15 mm; half of it lands inside.
    body = thin([(i, j, 0) for i in range(134) for j in range(8)])
    found = np.array(inside.point(body, {"in": top_over(body, 105)}))
    assert inside.contains(body, found) and 0 < found[2] < 0.015
