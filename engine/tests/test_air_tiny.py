"""`fixtures/air.tiny.bin`: an `air.bin` of a 4 x 3 x 2 grid, written by `air.write` itself, and `air.tiny.json` beside it
with the values it was made from, its box and what each byte decodes to. The toolkit's TypeScript tests read both.

`TUNEL_WRITE_FIXTURES=1 uv run --no-sync pytest tests/test_air_tiny.py` writes them again. Without it the test holds the
files to what the writer makes now.
"""

import json
import os
import struct
from pathlib import Path

import numpy as np

import air_file
from conftest import a_job
from tunel_kernel import air
from tunel_kernel.job import read

FIXTURES = Path(__file__).parent / "fixtures"
WRITE = os.environ.get("TUNEL_WRITE_FIXTURES") == "1"

SPEED = 20.0
N = (4, 3, 2)
LOW_MM = (-100.0, -50.0, 0.0)
CELL_MM = 25.0
#: Cells 5 and 6 are inside a part, and the solver did not answer cell 23.
NO_AIR = (5, 6, 23)


def _values():
    count = int(np.prod(N))
    index = np.arange(count, dtype=float)
    # The air slows as it goes and turns a little; the pressure coefficient runs from -1 to 1 over the cells.
    U = np.column_stack([-(10.0 + index), 0.25 * index, np.where(index >= 12, 1.0, 0.0)])
    p = 0.5 * SPEED**2 * (-1.0 + 2.0 * index / (count - 1))
    has_air = np.ones(count, dtype=bool)
    has_air[list(NO_AIR)] = False
    U[~has_air] = np.nan
    p[~has_air] = np.nan
    return U, p, has_air


def _round(value: float) -> float:
    return float(f"{value:.7g}") + 0.0


def _made(tmp_path: Path, write_job):
    job = read(write_job(a_job(wind={"speed_ms": SPEED, "direction": [-1, 0, 0], "ahead": [1, 0, 0]})))
    grid = air.Grid(N, np.array(LOW_MM), CELL_MM)
    U, p, has_air = _values()
    path = tmp_path / "air.tiny.bin"
    told = air.write(grid, U, p, has_air, job, path)
    data = path.read_bytes()
    back = air_file.read(data)
    count = int(np.prod(N))
    speed_bytes = data[air.HEADER : air.HEADER + count]
    cp_bytes = data[air.HEADER + count :]
    nx, ny, _ = N
    cells = []
    for i in range(count):
        cells.append(
            {
                "i": i,
                "x": i % nx,
                "y": (i // nx) % ny,
                "z": i // (nx * ny),
                "air": bool(has_air[i]),
                "U": None if not has_air[i] else [_round(v) for v in U[i]],
                "p": None if not has_air[i] else _round(p[i]),
                "speed_byte": speed_bytes[i],
                "cp_byte": cp_bytes[i],
                "speed_ms": None if np.isnan(back.speed[i]) else _round(back.speed[i]),
                "cp": None if np.isnan(back.cp[i]) else _round(back.cp[i]),
            }
        )
    header = struct.unpack_from("<9f", data, 20)
    described = {
        "about": "air.tiny.bin, written by the engine's air.write from these values. p is the solver's (pressure over "
        "density, m2/s2), so the pressure coefficient is p / (0.5 speed_ms^2). speed_ms and cp of each cell are what its "
        "bytes decode to with the header's float32 numbers; null where there is no air (byte 255).",
        "speed_ms": SPEED,
        "n": list(N),
        "low_mm": list(LOW_MM),
        "cell_mm": CELL_MM,
        "box_mm": {"min": list(LOW_MM), "max": [lo + n * CELL_MM for lo, n in zip(LOW_MM, N)]},
        "bytes": len(data),
        "header": {
            "magic": "TNLA",
            "version": 1,
            "n": list(N),
            "box_min_mm": [_round(v) for v in header[0:3]],
            "box_max_mm": [_round(v) for v in header[3:6]],
            "speed_max_ms": _round(header[6]),
            "cp_min": _round(header[7]),
            "cp_max": _round(header[8]),
        },
        "result_air": told,
        "cells": cells,
    }
    return data, described


def test_the_tiny_air_file_is_what_the_writer_makes(tmp_path, write_job):
    data, described = _made(tmp_path, write_job)
    if WRITE:
        (FIXTURES / "air.tiny.bin").write_bytes(data)
        (FIXTURES / "air.tiny.json").write_text(json.dumps(described, indent=2) + "\n")
    assert (FIXTURES / "air.tiny.bin").read_bytes() == data, "the fixture is not what the writer makes: write it again"
    assert json.loads((FIXTURES / "air.tiny.json").read_text()) == described


def test_the_tiny_air_file_holds_what_its_json_says(write_job, tmp_path):
    kept = json.loads((FIXTURES / "air.tiny.json").read_text())
    data = (FIXTURES / "air.tiny.bin").read_bytes()
    assert len(data) == kept["bytes"] == 64 + 2 * 24
    assert [cell["i"] for cell in kept["cells"] if not cell["air"]] == list(NO_AIR)
    for cell in kept["cells"]:
        if cell["air"]:
            assert cell["speed_byte"] <= 254 and cell["cp_byte"] <= 254
            speed = float(np.linalg.norm(cell["U"]))
            assert abs(cell["speed_ms"] - speed) <= kept["header"]["speed_max_ms"] / 254 / 2 + 1e-4
            cp = cell["p"] / (0.5 * SPEED**2)
            assert abs(cell["cp"] - cp) <= (kept["header"]["cp_max"] - kept["header"]["cp_min"]) / 254 / 2 + 1e-4
        else:
            assert (cell["speed_byte"], cell["cp_byte"], cell["speed_ms"], cell["cp"]) == (255, 255, None, None)
    assert kept["header"]["box_min_mm"] == [-100, -50, 0] and kept["header"]["box_max_mm"] == [0, 25, 50]
