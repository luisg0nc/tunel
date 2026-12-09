"""The air round the items, sampled once at the end on a regular box of points: what the cut and the flow lines are made of.

The box's axes are the first item's frame's own. It covers the items with 1 L ahead, 3 L behind, 1 L to each side and
above, and 1 L below in free air or down to the ground, L being the items' length along `ahead`. Its cells are cubes,
as many as the mesh allows on the longest side (`COUNTS`). `air.bin` holds the speed and the pressure coefficient of
each cell as one byte each, 255 where there is no air: inside a part, under the ground, or where the solver gave no
value.
"""

import math
import struct
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from .job import Job
from .surface import Surfaces

#: The most cells on the box's longest side and on the other two.
COUNTS = {"quick": (96, 48), "normal": (160, 80), "fine": (160, 80)}
AHEAD, BEHIND, SIDE, ABOVE, BELOW = 1.0, 3.0, 1.0, 1.0, 1.0
MAGIC = b"TNLA"
VERSION = 1
HEADER = 64
NO_AIR = 255
STEPS = 254


@dataclass(frozen=True, eq=False)
class Grid:
    #: Cells along x, y and z.
    n: tuple[int, int, int]
    #: The box's lowest corner, mm.
    low_mm: np.ndarray
    #: A cell's side, mm.
    cell_mm: float

    def box_mm(self) -> tuple[np.ndarray, np.ndarray]:
        low = np.asarray(self.low_mm, dtype=float)
        return low, low + np.array(self.n) * self.cell_mm

    def count(self) -> int:
        return math.prod(self.n)

    def points_m(self) -> np.ndarray:
        """The middle of each cell, x fastest, in metres."""
        nx, ny, nz = self.n
        index = np.arange(self.count())
        ijk = np.column_stack([index % nx, (index // nx) % ny, index // (nx * ny)])
        return (np.asarray(self.low_mm) + (ijk + 0.5) * self.cell_mm) / 1000

    def index_of(self, points_m: np.ndarray) -> np.ndarray:
        """The cell whose middle each point is, or -1 for a point that is no cell's middle (by more than a quarter of a
        cell)."""
        f = (np.asarray(points_m, dtype=float) * 1000 - self.low_mm) / self.cell_mm - 0.5
        ijk = np.rint(f)
        with np.errstate(invalid="ignore"):
            ok = np.isfinite(f).all(axis=1) & (np.abs(f - ijk) < 0.25).all(axis=1)
            ok &= ((ijk >= 0) & (ijk < np.array(self.n))).all(axis=1)
        ijk = np.where(ok[:, None], ijk, 0).astype(np.int64)
        nx, ny, _ = self.n
        return np.where(ok, ijk[:, 0] + nx * (ijk[:, 1] + ny * ijk[:, 2]), -1)


def _frame(job: Job) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    u = np.asarray(job.up, dtype=float)
    u = u / np.linalg.norm(u)
    a = np.asarray(job.wind.ahead, dtype=float)
    a = a - (a @ u) * u
    if np.linalg.norm(a) < 1e-9:  # Straight up or down: any way along the ground will do.
        a = np.cross(u, np.eye(3)[int(np.argmin(np.abs(u)))])
    a = a / np.linalg.norm(a)
    return a, np.cross(u, a), u


def grid(job: Job, surfaces: Surfaces, ground_mm: float | None) -> Grid:
    """The box of points round `surfaces`, with the ground at `ground_mm` (`p . up`), or none."""
    points = np.concatenate([s.points for s in surfaces]) * 1000
    length = float(np.ptp(points @ np.asarray(job.wind.ahead, dtype=float)))
    a, s, u = _frame(job)
    along = points @ np.column_stack([a, s, u])
    low, high = along.min(axis=0), along.max(axis=0)
    low = low - np.array([BEHIND, SIDE, 0]) * length
    high = high + np.array([AHEAD, SIDE, ABOVE]) * length
    low[2] = ground_mm if ground_mm is not None else low[2] - BELOW * length
    corners = np.array([[x, y, z] for x in (low[0], high[0]) for y in (low[1], high[1]) for z in (low[2], high[2])])
    in_frame = corners @ np.vstack([a, s, u])
    box_low, box_high = in_frame.min(axis=0), in_frame.max(axis=0)
    # Where up is one of the frame's axes, the box stops at the ground. Otherwise its cells under the ground have no air.
    floor = int(np.argmax(np.abs(u)))
    level = ground_mm is not None and abs(u[floor]) > 1 - 1e-9
    if level:
        if u[floor] > 0:
            box_low[floor] = ground_mm
        else:
            box_high[floor] = -ground_mm

    extent = np.maximum(box_high - box_low, 1e-9)
    most, rest = COUNTS[job.mesh]
    limits = np.full(3, rest)
    limits[int(np.argmax(extent))] = most
    cell = float((extent / limits).max())
    n = np.maximum(1, np.ceil(extent / cell - 1e-9)).astype(int)
    grow = n * cell - extent
    low_mm = box_low - grow / 2
    if level:
        # Grown away from the ground alone.
        low_mm[floor] = box_low[floor] if u[floor] > 0 else box_low[floor] - grow[floor]
    return Grid((int(n[0]), int(n[1]), int(n[2])), low_mm, cell)


def body_grid(job: Job, surfaces: Surfaces) -> Grid:
    """The box of points over the body of a through study: its own box, along the frame's axes, grown to whole cubic
    cells, as many as the mesh allows on its longest side."""
    points = np.concatenate([s.points for s in surfaces]) * 1000
    low, high = points.min(axis=0), points.max(axis=0)
    extent = np.maximum(high - low, 1e-9)
    most, rest = COUNTS[job.mesh]
    limits = np.full(3, rest)
    limits[int(np.argmax(extent))] = most
    cell = float((extent / limits).max())
    n = np.maximum(1, np.ceil(extent / cell - 1e-9)).astype(int)
    low_mm = low - (n * cell - extent) / 2
    return Grid((int(n[0]), int(n[1]), int(n[2])), low_mm, cell)


def _bytes(values: np.ndarray, low: float, high: float, air: np.ndarray) -> np.ndarray:
    scaled = np.rint((np.where(air, values, low) - low) / (high - low) * STEPS)
    return np.where(air, np.clip(scaled, 0, STEPS), NO_AIR).astype(np.uint8)


def _round(value: float) -> float:
    return float(f"{value:.6g}") + 0.0


def write(
    grid: Grid, U: np.ndarray, p: np.ndarray, has_air: np.ndarray, job: Job, path: Path, speed_ms: float | None = None
) -> dict[str, Any]:
    """Writes `air.bin` and answers the result's `air`. `p` is the solver's (over density), less the free stream's
    outside. Outside, the second plane is the pressure coefficient; of a through study it is the pressure in Pa, in the same places of the
    header, and the answer says `"p_unit": "Pa"`. `speed_ms` is the speed a range stands on where there is no air (the
    wind's, by default)."""
    through = job.through
    speed_ms = job.wind.speed_ms if speed_ms is None else speed_ms
    U = np.asarray(U, dtype=float).reshape(-1, 3)
    p = np.asarray(p, dtype=float)
    with np.errstate(invalid="ignore"):
        air = np.asarray(has_air, dtype=bool) & np.isfinite(U).all(axis=1) & np.isfinite(p)
    speed = np.linalg.norm(np.where(air[:, None], U, 0), axis=1)
    scale = job.air.density if through else 1 / (0.5 * job.wind.speed_ms**2)
    cp = np.where(air, p, 0) * scale
    speed_max = float(speed[air].max()) if air.any() else 0.0
    if speed_max <= 0:
        speed_max = speed_ms
    cp_min, cp_max = (float(cp[air].min()), float(cp[air].max())) if air.any() else (-1.0, 1.0)
    if cp_max - cp_min < 1e-6:
        cp_min, cp_max = cp_min - 0.5, cp_max + 0.5
    low, high = grid.box_mm()
    header = struct.pack("<4sIIII", MAGIC, VERSION, *grid.n) + struct.pack("<9f", *low, *high, speed_max, cp_min, cp_max)
    header += b"\0" * (HEADER - len(header))
    Path(path).write_bytes(header + _bytes(speed, 0.0, speed_max, air).tobytes() + _bytes(cp, cp_min, cp_max, air).tobytes())
    told = {
        "n": list(grid.n),
        "box_mm": {"min": [_round(v) for v in low], "max": [_round(v) for v in high]},
        "speed_max_ms": _round(speed_max),
        "cp_min": _round(cp_min),
        "cp_max": _round(cp_max),
    }
    if through:
        told["p_unit"] = "Pa"
    return told


def over_ground(grid: Grid, job: Job, ground_mm: float | None) -> np.ndarray:
    """Which of the grid's points are over the ground: the only ones asked of the solver."""
    points = grid.points_m()
    if ground_mm is None:
        return np.ones(len(points), dtype=bool)
    u = np.asarray(job.up, dtype=float)
    return points @ (u / np.linalg.norm(u)) > ground_mm / 1000


def cloud_text(points_m: Sequence[Sequence[float]]) -> str:
    """The points as the solver's dictionaries take a list of vectors."""
    return "(\n" + "\n".join(f"({x:.9g} {y:.9g} {z:.9g})" for x, y, z in points_m) + "\n)"
