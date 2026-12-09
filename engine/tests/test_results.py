import numpy as np
import pytest

from conftest import a_job
from tunel_kernel import glb, results
from tunel_kernel.job import read

LOW = {"p": 5e-5, "U": 2e-5, "k": 1e-5, "omega": 1e-5}


def test_settled_when_every_residual_is_low_and_the_drag_still():
    drag = [300.0] * 80 + [310.0 + 0.5 * (i % 2) for i in range(20)]
    word, moved = results.settled(LOW, drag)
    assert word == "settled" and moved == pytest.approx(0.5 / 310.25)


def test_nearly_when_the_drag_moves_1_to_5_percent():
    drag = [300.0] * 80 + [300.0 + 9 * (i % 2) for i in range(20)]
    word, moved = results.settled(LOW, drag)
    assert word == "nearly" and 0.01 <= moved < 0.05


def test_nearly_when_the_drag_is_still_but_a_residual_is_high():
    assert results.settled({**LOW, "p": 3e-4}, [300.0] * 100)[0] == "nearly"


def test_not_settled_when_the_drag_moves_more():
    drag = [300.0] * 80 + [300.0 + 30 * (i % 2) for i in range(20)]
    assert results.settled(LOW, drag)[0] == "not settled"


def test_the_marks_are_the_protocol_s():
    assert results.settled(LOW, [100.0] * 80 + [100.0, 100.99] * 10)[0] == "settled"
    assert results.settled(LOW, [100.0] * 80 + [100.0, 101.02] * 10)[0] == "nearly"
    assert results.settled(LOW, [100.0] * 80 + [100.0, 105.2] * 10)[0] == "not settled"


def test_a_watch_stops_after_50_settled_iterations_and_not_before_a_fifth():
    watch = results.Watch(cap=500, drag=[])
    stopped = [i for i in range(1, 500) if watch.done(i, LOW, 300.0)]
    assert stopped[0] == 100 + results.SETTLED_FOR - 1


def test_forces_turn_into_drag_lift_and_side_by_the_job_s_axes(write_job):
    job = read(write_job(a_job()))
    entry = results.force_entry(job, np.array([-10.0, 0, 3]), np.zeros(3), np.zeros(3), np.zeros(3), area_mm2=10_000)
    assert (entry["drag_n"], entry["lift_n"], entry["side_n"]) == (10, 3, 0)
    q_area = 0.5 * 1.225 * 27.8**2 * 0.01
    assert entry["cd"] == pytest.approx(10 / q_area, rel=1e-3)
    assert entry["cl"] == pytest.approx(3 / q_area, rel=1e-3)


def test_side_is_along_up_cross_the_air(write_job):
    job = read(write_job(a_job()))
    # Air along -x and up +z: up x air is -y.
    entry = results.force_entry(job, np.array([0.0, -2, 0]), np.zeros(3), np.zeros(3), np.zeros(3), area_mm2=10_000)
    assert entry["side_n"] == 2


def test_the_centre_is_on_the_force_s_line_nearest_the_item():
    force = np.array([-10.0, 0, 0])
    about = np.zeros(3)
    # The force acts along y = 0, z = 0.5: its moment about the origin is r x F.
    moment = np.cross(np.array([0.3, 0, 0.5]), force)
    point = results.centre(force, moment, about, near=np.array([1.0, 0, 0]))
    assert point == pytest.approx([1.0, 0, 0.5])


def test_values_at_points_are_the_area_weighed_mean_of_their_triangles():
    points = np.array([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], dtype=float)
    triangles = np.array([[0, 1, 2], [0, 2, 3]])
    values = glb.at_points(points, triangles, np.array([1.0, 3.0]))
    assert values.tolist() == [2.0, 1.0, 2.0, 3.0]


def test_the_glb_has_one_node_to_an_item_named_by_its_id(tmp_path):
    points = np.array([[0, 0, 0], [100, 0, 0], [0, 100, 0]], dtype=float)
    skins = [glb.Skin("body", points, np.array([[0, 1, 2]]), np.array([-1.0, 0.0, 1.0])), glb.Skin("wing", points + 200, np.array([[0, 1, 2]]), np.zeros(3))]
    glb.write(skins, -1.0, 1.0, results.RAMP, tmp_path)
    document, binary = glb.read_glb(tmp_path / "flow.glb")
    assert [node["name"] for node in document["nodes"]] == ["body", "wing"]
    assert len(document["meshes"]) == 2 and document["materials"][0]["extensions"] == {"KHR_materials_unlit": {}}
    position = document["accessors"][document["meshes"][1]["primitives"][0]["attributes"]["POSITION"]]
    assert position["min"] == [200, 200, 200] and position["max"] == [300, 300, 200]
    view = document["bufferViews"][document["accessors"][document["meshes"][0]["primitives"][0]["attributes"]["COLOR_0"]]["bufferView"]]
    colours = np.frombuffer(binary[view["byteOffset"] : view["byteOffset"] + view["byteLength"]], dtype="<f4").reshape(-1, 3)
    # The lowest is the ramp's first colour and the highest its last, in linear light.
    first = int(results.RAMP[0][1:3], 16) / 255
    assert colours[0, 0] == pytest.approx(first / 12.92 if first <= 0.04045 else ((first + 0.055) / 1.055) ** 2.4, rel=1e-5)
    assert (tmp_path / "flow.refs.json").read_text() == '{"format": 1, "nodes": {"body": "body", "wing": "wing"}, "ranges": []}'
