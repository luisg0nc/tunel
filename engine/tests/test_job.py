import math
from pathlib import Path

import pytest

from conftest import IDENTITY, a_job
from tunel_kernel.events import EngineError
from tunel_kernel.job import read


def refused(write_job, job) -> EngineError:
    with pytest.raises(EngineError) as error:
        read(write_job(job))
    return error.value


def test_a_job_reads(write_job):
    job = read(write_job(a_job(ground={"offset_mm": None, "moving": True})))
    assert job.type == "outside"
    assert [item.id for item in job.items] == ["body"]
    assert str(job.items[0].step) == "/abs/body.step"
    assert job.items[0].matrix.shape == (4, 4) and (job.items[0].matrix == [IDENTITY[i : i + 4] for i in range(0, 16, 4)]).all()
    assert job.wind.speed_ms == 27.8 and job.wind.direction == (-1, 0, 0) and job.wind.ahead == (1, 0, 0)
    assert job.up == (0, 0, 1)
    assert job.ground is not None and job.ground.offset_mm is None and job.ground.moving
    assert (job.air.density, job.air.viscosity) == (1.225, 1.5e-5)
    assert job.mesh == "quick"
    assert job.reference.area_mm2 is None and job.reference.length_mm is None
    assert (job.threads, job.run_s, job.solver_dir) == (2, 14100, None)
    assert job.work_dir == Path("/work/cache/tunel/solves")


def test_free_air_has_no_ground(write_job):
    assert read(write_job(a_job())).ground is None


def test_the_matrix_is_row_major(write_job):
    moved = [1, 0, 0, 100, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    job = read(write_job(a_job(items=[{"id": "a", "step": "/a.step", "matrix": IDENTITY}, {"id": "b", "step": "/b.step", "matrix": moved}])))
    assert job.items[1].matrix[0, 3] == 100


@pytest.mark.parametrize(
    "change, key",
    [
        (lambda job: job["wind"].pop("direction"), "wind.direction"),
        (lambda job: job["wind"].pop("ahead"), "wind.ahead"),
        (lambda job: job.pop("up"), "up"),
        (lambda job: job["items"][0].pop("step"), "items[0].step"),
        (lambda job: job.pop("air"), "air"),
        (lambda job: job["air"].pop("viscosity"), "air.viscosity"),
        (lambda job: job.pop("threads"), "threads"),
        (lambda job: job.pop("work_dir"), "work_dir"),
    ],
)
def test_a_missing_key_is_named(write_job, change, key):
    job = a_job()
    change(job)
    error = refused(write_job, job)
    assert error.code == "job" and key in error.message


@pytest.mark.parametrize(
    "changes, key",
    [
        ({"wind": {"speed_ms": 27.8, "direction": [-1, 0.2, 0], "ahead": [1, 0, 0]}}, "wind.direction"),
        ({"wind": {"speed_ms": 27.8, "direction": [-1, 0, 0], "ahead": [0, 0, 0]}}, "wind.ahead"),
        ({"wind": {"speed_ms": 27.8, "direction": [-1, 0, 0], "ahead": "forward"}}, "wind.ahead"),
        ({"up": [0, 0, 2]}, "up"),
        ({"items": [{"id": "body", "step": "/abs/body.step", "matrix": IDENTITY[:15]}]}, "items[0].matrix"),
        ({"items": [{"id": f"p{i}", "step": f"/p{i}.step", "matrix": IDENTITY} for i in range(17)]}, "items"),
        ({"items": []}, "items"),
        ({"items": [{"id": "a", "step": "/a.step", "matrix": IDENTITY}, {"id": "a", "step": "/b.step", "matrix": IDENTITY}]}, "items[1].id"),
        ({"mesh": "huge"}, "mesh"),
        ({"type": "through"}, "type"),
        ({"protocol": 2}, "protocol"),
        ({"wind": {"speed_ms": 0, "direction": [-1, 0, 0], "ahead": [1, 0, 0]}}, "wind.speed_ms"),
        ({"air": {"density": -1, "viscosity": 1.5e-5}}, "air.density"),
        ({"reference": {"area_mm2": 0, "length_mm": None}}, "reference.area_mm2"),
        ({"threads": 0}, "threads"),
        ({"threads": 2.5}, "threads"),
        ({"run_s": True}, "run_s"),
        ({"ground": {"offset_mm": "low", "moving": True}}, "ground.offset_mm"),
        ({"ground": {"offset_mm": None, "moving": 1}}, "ground.moving"),
        ({"solver_dir": ""}, "solver_dir"),
        ({"work_dir": "cache/solves"}, "work_dir"),
        ({"work_dir": ""}, "work_dir"),
        ({"work_dir": None}, "work_dir"),
        ({"items": [{"id": "body", "step": "/abs/body.step", "matrix": [*IDENTITY[:15], 2]}]}, "items[0].matrix"),
    ],
)
def test_a_bad_value_is_named(write_job, changes, key):
    error = refused(write_job, a_job(**changes))
    assert error.code == "job" and key in error.message, error.message


def test_a_number_that_is_not_finite_is_refused(write_job):
    error = refused(write_job, a_job(wind={"speed_ms": math.nan, "direction": [-1, 0, 0], "ahead": [1, 0, 0]}))
    assert error.code == "job"


def test_what_is_not_json_is_refused(tmp_path):
    path = tmp_path / "job.json"
    path.write_text("{ not json")
    with pytest.raises(EngineError) as error:
        read(path)
    assert error.value.code == "job"


def test_a_missing_file_is_refused(tmp_path):
    with pytest.raises(EngineError) as error:
        read(tmp_path / "none.json")
    assert error.value.code == "job"


def test_past_mach_0_3_is_its_own_code(write_job):
    error = refused(write_job, a_job(wind={"speed_ms": 110, "direction": [-1, 0, 0], "ahead": [1, 0, 0]}))
    assert error.code == "mach"
    assert "110 m/s" in error.message and "Mach 0.3" in error.message


def test_102_m_s_is_still_taken(write_job):
    assert read(write_job(a_job(wind={"speed_ms": 102, "direction": [-1, 0, 0], "ahead": [1, 0, 0]}))).wind.speed_ms == 102


def test_a_unit_vector_may_be_a_little_off(write_job):
    job = read(write_job(a_job(wind={"speed_ms": 20, "direction": [-0.9999, 0, 0], "ahead": [1, 0, 0]})))
    assert math.isclose(math.hypot(*job.wind.direction), 1)
