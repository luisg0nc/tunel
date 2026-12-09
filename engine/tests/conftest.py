import copy
import json
from pathlib import Path

import pytest

IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]


def a_job(**changes):
    """A job that reads: one item in free air, the wind along -x."""
    job = {
        "protocol": 1,
        "type": "outside",
        "items": [{"id": "body", "step": "/abs/body.step", "matrix": list(IDENTITY)}],
        "wind": {"speed_ms": 27.8, "direction": [-1, 0, 0]},
        "up": [0, 0, 1],
        "ground": None,
        "air": {"density": 1.225, "viscosity": 1.5e-5},
        "mesh": "quick",
        "reference": {"area_mm2": None, "length_mm": None},
        "threads": 2,
        "run_s": 14100,
        "solver_dir": None,
    }
    job = copy.deepcopy(job)
    job.update(copy.deepcopy(changes))
    return job


@pytest.fixture
def write_job(tmp_path):
    def write(job) -> Path:
        path = tmp_path / "job.json"
        # `json.dumps` writes NaN as `NaN`, which the engine's reader takes and has to refuse.
        path.write_text(json.dumps(job))
        return path

    return write
