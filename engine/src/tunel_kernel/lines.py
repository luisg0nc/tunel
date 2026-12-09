"""Flow lines through the sampled air: from a rake of seeds ahead of the items, each traced both ways.

A line is integrated along the air's direction (fourth-order Runge-Kutta, a step of half a cell), with the velocity
taken between the cells' middles. Only cells with air are weighed, and a line ends where its point is in a cell with
none, so that it never crosses a part or the ground and never shows a value that was not sampled. It also ends at the
box, after `MOST_STEPS` steps each way, or where the air is nearly still.

A cell counts as air by where its middle is, so near a large body a cell whose middle is in the air may still have part
of the body in it, and a line could run up to half a cell into the body. So each new point near such a cell is also
asked of the surface (the ray test of `inside`): a line ends at the last point on the right side of it, outside the
parts, or, in a through study, inside the body.
"""

from collections.abc import Mapping, Sequence

import numpy as np

from . import inside
from .air import Grid
from .job import Job
from .surface import Surface, Surfaces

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
#: Of a through study: the seeds on each inlet, and in all.
PER_INLET, MOST_SEEDS = 60, 120
#: The golden ratio's part: a second number for each seed that never falls in step with the first.
_TURN = (5**0.5 - 1) / 2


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
        # The box's corner least along up, which is its top where up is -z.
        corners = np.array([[x, y, z] for x in (0, 1) for y in (0, 1) for z in (0, 1)])
        low_mm, high_mm = grid.box_mm()
        floor = float(((low_mm + corners * (high_mm - low_mm)) @ u).min()) if abs(u[2]) > 1 - 1e-9 else u_low
        u_low = max(u_low, float(floor))
    across = s_low + (np.arange(ACROSS) + 0.5) * (s_high - s_low) / ACROSS
    up = u_low + (np.arange(UP) + 0.5) * (u_high - u_low) / UP
    front = high[0] + AHEAD * length
    seeds = [front * a + x * s + z * u for z in up for x in across]
    return np.array(seeds)


def inlet_seeds(body: Surface, regions: Mapping[str, np.ndarray], inlets: Sequence[str], cell_mm: float) -> np.ndarray:
    """The seeds of a through study, in mm: spread evenly by area over each inlet's triangles, `PER_INLET` to an inlet
    and `MOST_SEEDS` in all, each a cell of the air's grid in from its triangle."""
    each = min(PER_INLET, MOST_SEEDS // max(len(inlets), 1))
    seeds = []
    points = body.points * 1000
    for name in inlets:
        corners = points[body.triangles[np.asarray(regions[name], dtype=np.int64)]]
        vectors = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
        areas = np.linalg.norm(vectors, axis=1)
        if areas.sum() <= 0:
            continue
        reach = np.cumsum(areas) / areas.sum()
        for k in range(each):
            at = (k + 0.5) / each
            t = min(int(np.searchsorted(reach, at)), len(areas) - 1)
            before = reach[t - 1] if t else 0.0
            r1 = (at - before) / (reach[t] - before) if reach[t] > before else 0.5
            r2 = (k * _TURN) % 1.0
            a, b, c = corners[t]
            root = np.sqrt(r1)
            on = (1 - root) * a + root * (1 - r2) * b + root * r2 * c
            # The triangles are turned outward, so in is against their normal.
            seeds.append(on - vectors[t] / areas[t] * cell_mm)
    return np.array(seeds).reshape(-1, 3)


class _Field:
    """The velocity between the cells' middles, weighing the cells with air alone."""

    def __init__(self, grid: Grid, U: np.ndarray, has_air: np.ndarray, surfaces: Surfaces = (), keep_in: bool = False):
        nx, ny, nz = grid.n
        self.grid = grid
        self.surfaces = surfaces
        self.keep_in = keep_in
        self.n = np.array(grid.n)
        self.low = np.asarray(grid.low_mm, dtype=float)
        self.air = np.asarray(has_air, dtype=bool).reshape(nz, ny, nx)
        self.U = np.where(self.air[..., None], np.nan_to_num(np.asarray(U, dtype=float).reshape(nz, ny, nx, 3)), 0.0)
        # The cells in or beside one with no air (the 26 that touch it). A part's surface cuts a cell whose middle is in
        # the air only where the part is big enough to have a cell's middle inside it, and then a cell beside it has no
        # air. So a point can be on the wrong side of a surface only in these cells, and only these are asked of it. A
        # part thinner than a cell has no such cell, and is as the air says. The grid's edge is no wall. In open air
        # there are none, and nothing more is done.
        solid = np.pad(~self.air, 1, constant_values=False)
        near = np.zeros_like(self.air)
        for dz in range(3):
            for dy in range(3):
                for dx in range(3):
                    near |= solid[dz : dz + nz, dy : dy + ny, dx : dx + nx]
        self.near = near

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

    def wrong_side(self, points: np.ndarray, among: np.ndarray) -> np.ndarray:
        """Whether each point (mm) of those `among` is on the wrong side of the surface: inside a part, or in a through
        study outside the body. Only a point in or beside a cell with no air is asked of the surface; the rest are as the
        air says. Outside, a point is asked only within a cell of a part's box."""
        wrong = np.zeros(len(points), dtype=bool)
        if not self.surfaces or not self.near.any():
            return wrong
        f = np.nan_to_num((points - self.low) / self.grid.cell_mm)
        cell = np.clip(np.floor(f), 0, self.n - 1).astype(int)
        ask = among & self.near[cell[:, 2], cell[:, 1], cell[:, 0]]
        if not ask.any():
            return wrong
        at = np.flatnonzero(ask)
        metres = points[at] / 1000
        if self.keep_in:
            wrong[at] = ~np.any([inside.contains_many(body, metres) for body in self.surfaces], axis=0)
            return wrong
        reach = self.grid.cell_mm / 1000
        for body in self.surfaces:
            low, high = body.box
            close = ((metres >= low - reach) & (metres <= high + reach)).all(axis=1)
            if close.any():
                wrong[at[close]] |= inside.contains_many(body, metres[close])
        return wrong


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
        ok &= ~field.wrong_side(nxt, ok)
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


def trace(
    grid: Grid,
    U: np.ndarray,
    has_air: np.ndarray,
    job: Job,
    surfaces: Surfaces,
    seeds: np.ndarray | None = None,
    still_ms: float | None = None,
) -> list[np.ndarray]:
    """The flow lines, each an array of points in mm from where the air comes to where it goes: from the rake ahead of
    the items, or from `seeds`. A line ends where the air is under `still_ms` (by default a hundredth of the wind's)."""
    field = _Field(grid, U, has_air, surfaces, keep_in=job.through)
    seeds = rake(grid, job, surfaces) if seeds is None else np.asarray(seeds, dtype=float).reshape(-1, 3)
    if not len(seeds):
        return []
    _, ok = field.at(seeds)
    ok &= ~field.wrong_side(seeds, ok)
    still = STILL * job.wind.speed_ms if still_ms is None else still_ms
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
