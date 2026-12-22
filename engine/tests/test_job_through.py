"""`job.json` of a study of flow through a part: its openings and their faces, each rule refused in words."""

import copy

import pytest

from conftest import IDENTITY, SHIFTED, a_job, a_parts_job, a_through_job
from tunel_kernel.events import EngineError
from tunel_kernel.job import read


def refused(write_job, job) -> EngineError:
    with pytest.raises(EngineError) as error:
        read(write_job(job))
    return error.value


def opened(**changes):
    """The through job with its openings changed: `changes` maps an opening's place to the keys it takes."""
    job = a_through_job()
    for at, keys in changes.items():
        job["openings"][int(at[1:])].update(keys)
    return job


def test_a_through_job_reads(write_job):
    job = read(write_job(a_through_job()))
    assert job.type == "through" and job.through
    assert job.wind is None and job.up is None and job.ground is None and job.reference is None
    assert [item.id for item in job.items] == ["duct"]
    assert [(o.name, o.kind) for o in job.openings] == [("in", "inlet"), ("out", "outlet")]
    inlet, outlet = job.openings
    assert (inlet.speed_ms, inlet.flow_m3s, inlet.pressure_pa) == (6, None, None)
    assert (outlet.speed_ms, outlet.flow_m3s, outlet.pressure_pa) == (None, None, 0)
    face = inlet.faces[0]
    assert (face.ref, face.area, face.centre, face.normal, face.box) == ("duct/air/F1", 1600, (0, 20, 20), (-1, 0, 0), None)
    assert job.inlets == (inlet,) and job.outlets == (outlet,)


def test_a_job_of_several_parts_reads_each_with_its_matrix_and_each_face_with_its_part(write_job):
    job = read(write_job(a_parts_job()))
    assert [item.id for item in job.items] == ["duct", "pipe"]
    assert job.items[1].matrix[0, 3] == 200
    inlet, outlet = job.openings
    # A face that names no item is of the first.
    assert inlet.faces[0].item == "duct" and outlet.faces[0].item == "pipe"


def test_a_face_of_a_part_the_study_has_not_is_refused(write_job):
    job = a_parts_job()
    job["openings"][1]["faces"][0]["item"] = "hose"
    error = refused(write_job, job)
    assert error.code == "job" and "openings[1].faces[0].item" in error.message and "hose" in error.message, error.message


def test_four_parts_read_and_five_are_too_many(write_job):
    four = a_parts_job()
    four["items"] += [{"id": f"more{i}", "step": f"/m{i}.step", "matrix": SHIFTED} for i in range(2)]
    assert len(read(write_job(four)).items) == 4
    five = copy.deepcopy(four)
    five["items"].append({"id": "more9", "step": "/m9.step", "matrix": SHIFTED})
    error = refused(write_job, five)
    assert "5 items" in error.message and "1 to 4" in error.message, error.message


def test_an_outside_job_has_no_openings(write_job):
    job = read(write_job(a_job()))
    assert job.openings == () and not job.through


def test_a_face_that_is_no_plane_gives_its_box(write_job):
    face = {"ref": "duct/air/F3", "area": 900, "centre": [0, 0, 20], "normal": None, "box": {"min": [-15, -15, 0], "max": [15, 15, 0]}}
    job = read(write_job(opened(o0={"faces": [face]})))
    assert job.openings[0].faces[0].normal is None and job.openings[0].faces[0].box == ((-15, -15, 0), (15, 15, 0))


@pytest.mark.parametrize(
    "number, value",
    [("speed_ms", None), ("flow_m3s", 0.0096), ("pressure_pa", 20)],
)
def test_an_inlet_gives_any_one_of_its_three(write_job, number, value):
    keys = {"speed_ms": None, "flow_m3s": None, "pressure_pa": None}
    keys[number] = value if value is not None else 6
    job = read(write_job(opened(o0=keys)))
    assert getattr(job.openings[0], number) == keys[number]


def test_an_outlet_may_give_a_flow_where_the_inlet_gives_a_pressure(write_job):
    job = read(write_job(opened(o0={"speed_ms": None, "pressure_pa": 30}, o1={"pressure_pa": None, "flow_m3s": 0.01})))
    assert job.openings[1].flow_m3s == 0.01


@pytest.mark.parametrize(
    "job, key",
    [
        (opened(o0={"flow_m3s": 0.01}), "openings[0]"),
        (opened(o0={"speed_ms": None}), "openings[0]"),
        (opened(o1={"speed_ms": 3}), "openings[1].speed_ms"),
        (opened(o1={"pressure_pa": None}), "openings[1]"),
        (opened(o0={"speed_ms": 0}), "openings[0].speed_ms"),
        (opened(o0={"speed_ms": None, "flow_m3s": -1}), "openings[0].flow_m3s"),
        (opened(o0={"name": ""}), "openings[0].name"),
        (opened(o0={"name": "x" * 41}), "openings[0].name"),
        (opened(o1={"name": "in"}), "openings[1].name"),
        (opened(o0={"kind": "vent"}), "openings[0].kind"),
        (opened(o0={"faces": []}), "openings[0].faces"),
        (opened(o0={"faces": [{"ref": f"duct/air/F{i}", "area": 1, "centre": [0, 0, 0], "normal": [1, 0, 0]} for i in range(33)]}), "openings[0].faces"),
        (opened(o0={"faces": [{"ref": "duct/air/F1", "area": 0, "centre": [0, 0, 0], "normal": [1, 0, 0]}]}), "openings[0].faces[0].area"),
        (opened(o0={"faces": [{"ref": "duct/air/F1", "area": 1, "centre": [0, 0], "normal": [1, 0, 0]}]}), "openings[0].faces[0].centre"),
        (opened(o0={"faces": [{"ref": "duct/air/F1", "area": 1, "centre": [0, 0, 0], "normal": [2, 0, 0]}]}), "openings[0].faces[0].normal"),
        (opened(o0={"faces": [{"ref": "duct/air/F1", "area": 1, "centre": [0, 0, 0], "normal": None}]}), "openings[0].faces[0].box"),
        (opened(o0={"faces": [{"ref": "duct/air/F1", "area": 1, "centre": [0, 0, 0], "normal": None, "box": {"min": [1, 0, 0], "max": [0, 0, 0]}}]}), "openings[0].faces[0].box"),
        (opened(o1={"faces": [{"ref": "duct/air/F1", "area": 1600, "centre": [0, 20, 20], "normal": [-1, 0, 0]}]}), "duct/air/F1"),
        (opened(o0={"kind": "outlet", "speed_ms": None, "pressure_pa": 0}), "inlets"),
        (opened(o1={"kind": "inlet"}), "outlets"),
        (a_through_job(items=[{"id": f"part{i}", "step": f"/p{i}.step", "matrix": IDENTITY} for i in range(5)]), "items"),
        (a_through_job(items=[{"id": "duct", "step": "/d.step", "matrix": [1, 0, 0, 5, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]}]), "items[0].matrix"),
        (a_parts_job(items=[{"id": "duct", "step": "/d.step", "matrix": IDENTITY}, {"id": "pipe", "step": "/p.step", "matrix": [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]}]), "items[1].matrix"),
        (a_parts_job(items=[{"id": "duct", "step": "/d.step", "matrix": IDENTITY}, {"id": "duct", "step": "/p.step", "matrix": SHIFTED}]), "items[1].id"),
        (a_through_job(wind={"speed_ms": 6, "direction": [-1, 0, 0], "ahead": [1, 0, 0]}), "wind"),
        (a_through_job(ground=None), "ground"),
        (a_through_job(up=[0, 0, 1]), "up"),
        (a_through_job(reference={"area_mm2": None, "length_mm": None}), "reference"),
        (a_through_job(openings="in"), "openings"),
        (a_job(openings=[]), "openings"),
    ],
)
def test_a_bad_opening_is_named(write_job, job, key):
    error = refused(write_job, job)
    assert error.code == "job" and key in error.message, error.message


def test_nine_inlets_are_too_many(write_job):
    job = a_through_job()
    inlet = job["openings"][0]
    job["openings"] = [
        {**copy.deepcopy(inlet), "name": f"in{i}", "faces": [{**inlet["faces"][0], "ref": f"duct/air/F{10 + i}"}]} for i in range(9)
    ] + [job["openings"][1]]
    error = refused(write_job, job)
    assert "9 inlets" in error.message and "1 to 8" in error.message


def test_no_pressure_anywhere_is_refused_in_words(write_job):
    error = refused(write_job, opened(o1={"pressure_pa": None, "flow_m3s": 0.0096}))
    assert error.code == "job" and "At least one opening must give a pressure." in error.message


def test_an_inlet_past_mach_0_3_is_mach(write_job):
    error = refused(write_job, opened(o0={"speed_ms": 120}))
    assert error.code == "mach" and "in" in error.message


def test_an_inlet_by_flow_past_mach_0_3_over_its_faces_area_is_mach(write_job):
    # 1600 mm2: 0.192 m3/s is 120 m/s, and 0.16 m3/s is 100 m/s.
    error = refused(write_job, opened(o0={"speed_ms": None, "flow_m3s": 0.192}))
    assert error.code == "mach" and "in" in error.message and "120" in error.message
    read(write_job(opened(o0={"speed_ms": None, "flow_m3s": 0.16})))


def test_the_flow_is_over_the_sum_of_the_inlet_s_faces(write_job):
    two = [
        {"ref": "duct/air/F1", "area": 1600, "centre": [0, 20, 20], "normal": [-1, 0, 0]},
        {"ref": "duct/air/F9", "area": 1600, "centre": [0, 60, 20], "normal": [-1, 0, 0]},
    ]
    # 0.32 m3/s over 3200 mm2 is 100 m/s: under the limit, where over the first face alone it would be 200.
    read(write_job(opened(o0={"speed_ms": None, "flow_m3s": 0.32, "faces": two})))


def test_an_inlet_by_pressure_past_mach_0_3_over_the_lowest_outlet_is_mach(write_job):
    # sqrt(2 x 7000 / 1.225) is 106.9 m/s; with the outlet at 1000 Pa it is sqrt(2 x 6000 / 1.225), 99.0 m/s.
    error = refused(write_job, opened(o0={"speed_ms": None, "pressure_pa": 7000}))
    assert error.code == "mach" and "in" in error.message and "106.9" in error.message
    read(write_job(opened(o0={"speed_ms": None, "pressure_pa": 7000}, o1={"pressure_pa": 1000})))


def test_an_inlet_by_pressure_with_outlets_by_flow_alone_is_held_against_0_pa(write_job):
    error = refused(write_job, opened(o0={"speed_ms": None, "pressure_pa": 7000}, o1={"pressure_pa": None, "flow_m3s": 0.01}))
    assert error.code == "mach"
