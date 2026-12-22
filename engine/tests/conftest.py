import copy
import json
from pathlib import Path

import pytest

IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
#: 200 mm along x.
SHIFTED = [1, 0, 0, 200, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]


def a_job(**changes):
    """A job that reads: one item in free air, the wind along -x."""
    job = {
        "protocol": 1,
        "type": "outside",
        "items": [{"id": "body", "step": "/abs/body.step", "matrix": list(IDENTITY)}],
        "wind": {"speed_ms": 27.8, "direction": [-1, 0, 0], "ahead": [1, 0, 0]},
        "up": [0, 0, 1],
        "ground": None,
        "air": {"density": 1.225, "viscosity": 1.5e-5},
        "mesh": "quick",
        "reference": {"area_mm2": None, "length_mm": None},
        "threads": 2,
        "run_s": 14100,
        "solver_dir": None,
        "work_dir": "/work/cache/tunel/solves",
    }
    job = copy.deepcopy(job)
    job.update(copy.deepcopy(changes))
    return job


def _why_not(program: str) -> str | None:
    if program == "gmsh":
        from tunel_kernel import surface

        return None if surface.gmsh_version() else "gmsh does not start here"
    from tunel_kernel import flavour

    found = flavour.find(None)
    if found is None:
        return "no install of the solver was found"
    return None if found.usable else f"the solver found is not usable: {found.why}"


def pytest_collection_modifyitems(items):
    """A marked test skips itself where its program is missing, or does not start."""
    asked: dict[str, str | None] = {}
    for item in items:
        for program in ("gmsh", "openfoam"):
            if item.get_closest_marker(program):
                if program not in asked:
                    asked[program] = _why_not(program)
                if asked[program]:
                    item.add_marker(pytest.mark.skip(reason=asked[program]))


@pytest.fixture(autouse=True)
def small_air(request, monkeypatch):
    """A case of a test samples the air at a few hundred points, not at a quarter of a million, which its dictionaries
    would carry: a test marked `real_grid` has the protocol's counts."""
    if request.node.get_closest_marker("real_grid") is None:
        from tunel_kernel import air

        monkeypatch.setattr(air, "COUNTS", {"quick": (12, 6), "normal": (16, 8), "fine": (16, 8)})


@pytest.fixture
def write_job(tmp_path):
    def write(job) -> Path:
        path = tmp_path / "job.json"
        # `json.dumps` writes NaN as `NaN`, which the engine's reader takes and has to refuse.
        path.write_text(json.dumps(job))
        return path

    return write


def a_through_job(**changes):
    """A through job that reads: a straight box duct along x, 200 mm long and 40 mm square, in at x = 0 and out at x =
    200 mm."""
    job = {
        "protocol": 1,
        "type": "through",
        "items": [{"id": "duct", "step": "/abs/duct.step", "matrix": list(IDENTITY)}],
        "air": {"density": 1.225, "viscosity": 1.5e-5},
        "mesh": "quick",
        "threads": 2,
        "run_s": 14100,
        "solver_dir": None,
        "work_dir": "/work/cache/tunel/solves",
        "openings": [
            {"name": "in", "kind": "inlet", "speed_ms": 6, "flow_m3s": None, "pressure_pa": None,
             "faces": [{"ref": "duct/air/F1", "area": 1600, "centre": [0, 20, 20], "normal": [-1, 0, 0]}]},
            {"name": "out", "kind": "outlet", "speed_ms": None, "flow_m3s": None, "pressure_pa": 0,
             "faces": [{"ref": "duct/air/F2", "area": 1600, "centre": [200, 20, 20], "normal": [1, 0, 0]}]},
        ],
    }
    job = copy.deepcopy(job)
    job.update(copy.deepcopy(changes))
    return job


def a_parts_job(**changes):
    """A through job of two parts that read: the duct of `a_through_job`, and a pipe like it 200 mm on along x, whose own
    far end is the outlet. The inlet's face names no item, so it is the first's."""
    job = a_through_job(
        items=[
            {"id": "duct", "step": "/abs/duct.step", "matrix": list(IDENTITY)},
            {"id": "pipe", "step": "/abs/pipe.step", "matrix": list(SHIFTED)},
        ]
    )
    job["openings"][1]["faces"] = [{"ref": "pipe/air/F2", "item": "pipe", "area": 1600, "centre": [200, 20, 20], "normal": [1, 0, 0]}]
    job = copy.deepcopy(job)
    job.update(copy.deepcopy(changes))
    return job
