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


def test_no_point_inside_in_200_steps_is_inside(monkeypatch):
    body = a_body(STRAIGHT)
    sorted_ = sorted_of(body, ("in", "inlet", plane_face("d/F1", body, 0, -1, 0)), ("out", "outlet", plane_face("d/F2", body, 0, 1, 200)))
    asked = []
    monkeypatch.setattr(inside, "contains", lambda body, point: asked.append(point) or False)
    with pytest.raises(EngineError) as error:
        inside.point(body, sorted_, "in")
    assert error.value.code == "inside" and "in" in error.value.message and len(asked) == inside.MOST_STEPS


def test_contains_by_rays_both_ways_along_three_axes():
    body = a_body(TEE)
    assert inside.contains(body, np.array([0.02, 0.02, 0.02]))
    assert inside.contains(body, np.array([0.18, -0.06, 0.02]))
    assert not inside.contains(body, np.array([0.1, 0.1, 0.02]))
    assert not inside.contains(body, np.array([-0.01, 0.02, 0.02]))
