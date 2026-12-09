"""Flow lines through the sampled air: from a rake of seeds ahead of the items, each traced both ways.

A line is integrated along the air's direction (fourth-order Runge-Kutta, a step of half a cell), with the velocity
taken between the cells' middles. Only cells with air are weighed, and a line ends where its point is in a cell with
none, so that it never crosses a part or the ground and never shows a value that was not sampled. It also ends at the
box, after `MOST_STEPS` steps each way, or where the air is nearly still.
"""

from collections.abc import Sequence

import numpy as np

from .air import Grid
from .job import Job
from .surface import Surfaces

#: Seeds across the items and up them.
ACROSS, UP = 12, 10
#: The rake is the items' frontal box widened by this share, a quarter of L ahead of them.
WIDER = 0.2
AHEAD = 0.25
STEP = 0.5
MOST_STEPS = 400
#: Below this share of the wind's speed the air is still, and a line ends.
STILL = 0.01
FEWEST_POINTS = 8


def _frame(job: Job) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    u = np.asarray(job.up, dtype=float)
    u = u / np.linalg.norm(u)
    a = np.asarray(job.wind.ahead, dtype=float)
    a = a - (a @ u) * u
    if np.linalg.norm(a) < 1e-9:
        a = np.cross(u, np.eye(3)[int(np.argmin(np.abs(u)))])
    a = a / np.linalg.norm(a)
    return a, np.cross(u, a), u


def rake(grid: Grid, job: Job, surfaces: Surfaces) -> np.ndarray:
    """The seeds, in mm: `ACROSS` x `UP` over the items' frontal box widened by a fifth, a quarter of L ahead of them,
    and none under the ground."""
    points = np.concatenate([s.points for s in surfaces]) * 1000
    a, s, u = _frame(job)
    along = points @ np.column_stack([a, s, u])
    low, high = along.min(axis=0), along.max(axis=0)
    length = float(np.ptp(points @ np.asarray(job.wind.ahead, dtype=float)))
    middle, half = (low + high) / 2, (high - low) / 2 * (1 + WIDER)
    s_low, s_high = middle[1] - half[1], middle[1] + half[1]
    u_low, u_high = middle[2] - half[2], middle[2] + half[2]
    if job.ground is not None:
        floor = grid.box_mm()[0] @ u if abs(u @ np.array([0, 0, 1.0])) > 1 - 1e-9 else u_low
        u_low = max(u_low, float(floor))
    across = s_low + (np.arange(ACROSS) + 0.5) * (s_high - s_low) / ACROSS
    up = u_low + (np.arange(UP) + 0.5) * (u_high - u_low) / UP
    front = high[0] + AHEAD * length
    seeds = [front * a + x * s + z * u for z in up for x in across]
    return np.array(seeds)


class _Field:
    """The velocity between the cells' middles, weighing the cells with air alone."""

    def __init__(self, grid: Grid, U: np.ndarray, has_air: np.ndarray):
        nx, ny, nz = grid.n
        self.grid = grid
        self.n = np.array(grid.n)
        self.low = np.asarray(grid.low_mm, dtype=float)
        self.air = np.asarray(has_air, dtype=bool).reshape(nz, ny, nx)
        self.U = np.where(self.air[..., None], np.nan_to_num(np.asarray(U, dtype=float).reshape(nz, ny, nx, 3)), 0.0)

    def at(self, points: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """The velocity at each point (mm), and whether the point is in a cell with air."""
        f = (points - self.low) / self.grid.cell_mm
        inside = ((f >= 0) & (f < self.n)).all(axis=1) & np.isfinite(f).all(axis=1)
        cell = np.clip(np.floor(np.nan_to_num(f)), 0, self.n - 1).astype(int)
        ok = inside & self.air[cell[:, 2], cell[:, 1], cell[:, 0]]
        g = np.nan_to_num(f) - 0.5
        base = np.floor(g).astype(int)
        t = g - base
        total = np.zeros((len(points), 3))
        weight = np.zeros(len(points))
        for corner in range(8):
            step = np.array([(corner >> 0) & 1, (corner >> 1) & 1, (corner >> 2) & 1])
            index = np.clip(base + step, 0, self.n - 1)
            w = np.prod(np.where(step == 1, t, 1 - t), axis=1)
            w = w * self.air[index[:, 2], index[:, 1], index[:, 0]]
            total += w[:, None] * self.U[index[:, 2], index[:, 1], index[:, 0]]
            weight += w
        ok &= weight > 0
        return np.where(ok[:, None], total / np.where(weight > 0, weight, 1)[:, None], 0.0), ok


def _half(field: _Field, seeds: np.ndarray, sign: float, h: float, still: float) -> list[list[np.ndarray]]:
    """Each seed's line one way, the seed not in it."""
    paths: list[list[np.ndarray]] = [[] for _ in seeds]
    at = seeds.copy()
    going = np.ones(len(seeds), dtype=bool)

    def direction(points: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        velocity, ok = field.at(points)
        speed = np.linalg.norm(velocity, axis=1)
        ok &= speed >= still
        return sign * velocity / np.where(speed > 0, speed, 1)[:, None], ok

    for _ in range(MOST_STEPS):
        if not going.any():
            break
        live = np.flatnonzero(going)
        p = at[live]
        k1, ok1 = direction(p)
        k2, ok2 = direction(p + h / 2 * k1)
        k3, ok3 = direction(p + h / 2 * k2)
        k4, ok4 = direction(p + h * k3)
        nxt = p + h / 6 * (k1 + 2 * k2 + 2 * k3 + k4)
        _, here = field.at(nxt)
        ok = ok1 & ok2 & ok3 & ok4 & here
        for i, point, fine in zip(live, nxt, ok):
            if fine:
                paths[i].append(point)
                at[i] = point
            else:
                going[i] = False
    return paths


def _thinned(points: np.ndarray, gap: float) -> np.ndarray:
    kept = [points[0]]
    for point in points[1:]:
        if np.linalg.norm(point - kept[-1]) >= gap:
            kept.append(point)
    return np.array(kept)


def trace(grid: Grid, U: np.ndarray, has_air: np.ndarray, job: Job, surfaces: Surfaces) -> list[np.ndarray]:
    """The flow lines, each an array of points in mm from where the air comes to where it goes."""
    field = _Field(grid, U, has_air)
    seeds = rake(grid, job, surfaces)
    _, ok = field.at(seeds)
    still = STILL * job.wind.speed_ms
    h = STEP * grid.cell_mm
    ahead = _half(field, seeds, 1.0, h, still)
    behind = _half(field, seeds, -1.0, h, still)
    velocity, _ = field.at(seeds)
    moving = np.linalg.norm(velocity, axis=1) >= still
    traced = []
    for i, seed in enumerate(seeds):
        if not (ok[i] and moving[i]):
            continue
        points = np.array([*reversed(behind[i]), seed, *ahead[i]])
        line = _thinned(points, grid.cell_mm)
        if len(line) >= FEWEST_POINTS:
            traced.append(line)
    return traced


def speeds(grid: Grid, U: np.ndarray, has_air: np.ndarray, traced: Sequence[np.ndarray]) -> list[np.ndarray]:
    """The air's speed at each point of each line, m/s."""
    field = _Field(grid, U, has_air)
    return [np.linalg.norm(field.at(line)[0], axis=1) for line in traced]
