"""The contract's fixtures, which the toolkit's TypeScript tests read: a job as the README shows it, and the results the
stand-in solve makes of it.

`TUNEL_WRITE_FIXTURES=1 uv run --no-sync pytest tests/test_fixtures.py` writes the results again. Without it the
tests hold the files to what the engine makes now, but for `seconds`, which no two runs share.
"""

import json
import os
import re
from pathlib import Path

import pytest

from result_schema import check, check_through
from shapes import TEE
from test_solve import StandIn, cubes, solver_dir  # noqa: F401 (fixtures)
from test_solve_through import JOINED, ThroughStandIn, body, parts, tee_air  # noqa: F401 (fixtures)
from tunel_kernel import __main__ as engine
from tunel_kernel import run, surface
from tunel_kernel.job import read

FIXTURES = Path(__file__).parent / "fixtures"
README = Path(__file__).parent.parent / "README.md"
WRITE = os.environ.get("TUNEL_WRITE_FIXTURES") == "1"


def test_the_job_fixture_reads():
    job = read(FIXTURES / "job.outside.json")
    assert [item.id for item in job.items] == ["body", "wing"]
    assert job.items[1].matrix[0, 3] == 1800 and job.items[1].matrix[2, 3] == 350
    assert job.wind.direction == (-1, 0, 0) and job.wind.ahead == (1, 0, 0)
    assert job.ground is not None and job.ground.offset_mm is None and job.ground.moving
    assert job.work_dir == Path("/work/cache/tunel/solves")


def test_the_job_fixture_is_the_readme_s_example():
    text = README.read_text().split("## The job", 1)[1]
    shown = re.search(r"```json\n(.*?)```", text, re.S).group(1)
    assert json.loads(shown) == json.loads((FIXTURES / "job.outside.json").read_text())


def test_the_through_job_fixture_reads():
    job = read(FIXTURES / "job.through.json")
    assert job.through and [item.id for item in job.items] == ["manifold"]
    assert [(o.name, o.kind) for o in job.openings] == [("in", "inlet"), ("left", "outlet"), ("right", "outlet")]
    assert job.openings[0].speed_ms == 6 and job.openings[1].pressure_pa == 0
    assert job.wind is None and job.up is None and job.ground is None and job.reference is None


def test_the_through_job_fixture_is_the_readme_s_example():
    text = README.read_text().split("## The job, through", 1)[1]
    shown = re.search(r"```json\n(.*?)```", text, re.S).group(1)
    assert json.loads(shown) == json.loads((FIXTURES / "job.through.json").read_text())


def made(tmp_path, monkeypatch, solver_dir, name, **options):
    """The result the stand-in solve makes of the job fixture, with `options` for the stand-in and the job."""
    monkeypatch.setattr(run, "program", StandIn(**options.pop("stand_in", {})))
    monkeypatch.setattr(surface, "gmsh_version", lambda: "4.15.2")
    raw = json.loads((FIXTURES / "job.outside.json").read_text())
    raw.update(options, solver_dir=solver_dir, work_dir=str(tmp_path / "work"))
    (tmp_path / "job.json").write_text(json.dumps(raw))
    out = tmp_path / "out"
    out.mkdir()
    result = engine.solve(read(tmp_path / "job.json"), out)
    path = FIXTURES / name
    if WRITE:
        path.write_text(json.dumps(result, indent=2) + "\n")
    return result, json.loads(path.read_text())


def same_but_seconds(result, kept):
    def without(r):
        return {k: v for k, v in r.items() if k != "seconds"}

    assert without(result) == without(kept), "the fixture is not what the engine makes: write it again"


@pytest.mark.real_grid
def test_the_result_fixture_is_what_a_solve_of_the_job_makes(tmp_path, monkeypatch, solver_dir, cubes):
    result, kept = made(tmp_path, monkeypatch, solver_dir, "result.outside.json")
    check(kept, ["body", "wing"])
    same_but_seconds(result, kept)
    assert kept["mesh"]["layers_share"] is not None and kept["mesh"]["yplus"] is not None
    assert kept["ground"]["moving"] is True


@pytest.mark.real_grid
def test_the_nulls_fixture_has_every_key_that_may_be_null_null(tmp_path, monkeypatch, solver_dir, cubes):
    result, kept = made(tmp_path, monkeypatch, solver_dir, "result.nulls.json", ground=None, stand_in={"layers": False, "yplus": False})
    check(kept, ["body", "wing"])
    same_but_seconds(result, kept)
    assert kept["mesh"]["layers_share"] is None and kept["mesh"]["yplus"] is None and kept["ground"] is None


@pytest.mark.real_grid
def test_the_through_result_fixture_is_what_a_solve_of_the_job_makes(tmp_path, monkeypatch, solver_dir, body):
    body(TEE, "manifold")
    monkeypatch.setattr(run, "program", ThroughStandIn(TEE, air=tee_air, split=[0.52, 0.48]))
    monkeypatch.setattr(surface, "gmsh_version", lambda: "4.15.2")
    raw = json.loads((FIXTURES / "job.through.json").read_text())
    raw.update(solver_dir=solver_dir, work_dir=str(tmp_path / "work"))
    (tmp_path / "job.json").write_text(json.dumps(raw))
    out = tmp_path / "out"
    out.mkdir()
    result = engine.solve(read(tmp_path / "job.json"), out)
    path = FIXTURES / "result.through.json"
    if WRITE:
        path.write_text(json.dumps(result, indent=2) + "\n")
    kept = json.loads(path.read_text())
    check_through(kept, [("in", "inlet"), ("left", "outlet"), ("right", "outlet")])
    same_but_seconds(result, kept)
    assert kept["split"] == {"left": 0.52, "right": 0.48} and kept["air"]["p_unit"] == "Pa"


def test_the_parts_job_fixture_reads():
    job = read(FIXTURES / "job.parts.json")
    assert job.through and [item.id for item in job.items] == ["duct", "pipe"]
    assert job.items[1].matrix[0, 3] == 200
    assert [face.item for opening in job.openings for face in opening.faces] == ["duct", "pipe"]


def test_the_parts_job_fixture_is_the_readme_s_example():
    text = README.read_text().split("### Several parts", 1)[1]
    shown = re.search(r"```json\n(.*?)```", text, re.S).group(1)
    assert json.loads(shown) == json.loads((FIXTURES / "job.parts.json").read_text())


@pytest.mark.real_grid
def test_the_parts_result_fixture_is_what_a_solve_of_the_job_makes(tmp_path, monkeypatch, solver_dir, parts):
    parts()
    monkeypatch.setattr(run, "program", ThroughStandIn(JOINED))
    monkeypatch.setattr(surface, "gmsh_version", lambda: "4.15.2")
    raw = json.loads((FIXTURES / "job.parts.json").read_text())
    raw.update(solver_dir=solver_dir, work_dir=str(tmp_path / "work"))
    (tmp_path / "job.json").write_text(json.dumps(raw))
    out = tmp_path / "out"
    out.mkdir()
    result = engine.solve(read(tmp_path / "job.json"), out)
    path = FIXTURES / "result.parts.json"
    if WRITE:
        path.write_text(json.dumps(result, indent=2) + "\n")
    kept = json.loads(path.read_text())
    check_through(kept, [("in", "inlet"), ("out", "outlet")], meets=[("duct", "pipe")])
    same_but_seconds(result, kept)


@pytest.mark.skipif(WRITE, reason="the fixtures are being written")
def test_the_fixtures_are_committed_whole():
    assert sorted(p.name for p in FIXTURES.iterdir()) == [
        "air.tiny.bin", "air.tiny.json", "job.outside.json", "job.parts.json", "job.through.json", "result.nulls.json",
        "result.outside.json", "result.parts.json", "result.through.json",
    ]
