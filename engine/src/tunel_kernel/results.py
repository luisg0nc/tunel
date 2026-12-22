"""What is made of a solve: how well it settled, the forces along the job's axes and as coefficients, and `result.json`."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np

from . import PROTOCOL
from .events import EngineError
from .job import Job

#: Every residual under this, and the drag's spread under `STEADY`, is settled; a spread under `NEARLY` is nearly.
RESIDUAL = 1e-4
STEADY = 0.01
NEARLY = 0.05
#: The share of the iterations, at the end, the drag's spread and the forces' means are taken over.
LAST_SHARE = 0.2
#: A solve is stopped once it has been settled for this many iterations, and not before this share of its cap.
SETTLED_FOR = 50
NOT_BEFORE = 0.2

_STOPS = ("#00224e", "#19366f", "#434e6c", "#5c606e", "#747475", "#8f8978", "#ada075", "#d0bb66", "#fee838")
#: Nine stops of a map of the cividis kind, from dark blue (the lowest pressure) to light yellow (where the air stops).
#: It rises evenly in lightness, so it reads without telling red from green.
RAMP = list(_STOPS)


def _last(values: np.ndarray) -> np.ndarray:
    count = max(1, int(round(len(values) * LAST_SHARE)))
    return values[-count:]


def settled(residuals: Mapping[str, float], drag_series: Sequence[float]) -> tuple[str, float]:
    """`settled`, `nearly` or `not settled`, and how much the drag moved over the last fifth of the run: its spread over
    its mean."""
    drag = np.asarray(drag_series, dtype=float)
    if not len(drag):
        return "not settled", float("inf")
    last = _last(drag)
    spread = float(last.max() - last.min())
    mean = abs(float(last.mean()))
    moved = 0.0 if spread == 0 else (spread / mean if mean > 0 else float("inf"))
    if residuals and all(value < RESIDUAL for value in residuals.values()) and moved < STEADY:
        return "settled", moved
    if moved < NEARLY:
        return "nearly", moved
    return "not settled", moved


@dataclass
class Watch:
    """Watches a solve iteration by iteration, and says when it has settled for long enough to stop."""

    cap: int
    drag: list[float]
    held: int = 0

    def done(self, iteration: int, residuals: Mapping[str, float], drag: float | None) -> bool:
        if drag is None:
            return False
        self.drag.append(drag)
        if iteration < NOT_BEFORE * self.cap:
            return False
        word, _ = settled(residuals, self.drag)
        self.held = self.held + 1 if word == "settled" else 0
        return self.held >= SETTLED_FOR


def axes(direction: Sequence[float], up: Sequence[float]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Drag along the air, lift along up, side along up x the air."""
    d, u = np.asarray(direction, dtype=float), np.asarray(up, dtype=float)
    side = np.cross(u, d)
    length = np.linalg.norm(side)
    return d, u, side / length if length > 0 else side


def centre(force: np.ndarray, moment: np.ndarray, about: np.ndarray, near: np.ndarray) -> np.ndarray:
    """The point of the force's line of action nearest `near`: where the force may be drawn. Metres."""
    size = float(force @ force)
    if size == 0:
        return near
    on_line = about + np.cross(force, moment) / size
    return on_line + ((near - on_line) @ force) / size * force


def _round(value: float, digits: int = 4) -> float:
    return float(f"{value:.{digits}g}") + 0.0


def force_entry(job: Job, force: np.ndarray, moment: np.ndarray, about: np.ndarray, near: np.ndarray, area_mm2: float) -> dict[str, Any]:
    drag_axis, lift_axis, side_axis = axes(job.wind.direction, job.up)
    q_area = 0.5 * job.air.density * job.wind.speed_ms**2 * area_mm2 * 1e-6
    drag, lift, side = (float(force @ axis) for axis in (drag_axis, lift_axis, side_axis))
    return {
        "drag_n": _round(drag),
        "lift_n": _round(lift),
        "side_n": _round(side),
        "cd": _round(drag / q_area),
        "cl": _round(lift / q_area),
        "cs": _round(side / q_area),
        "force_n": [_round(v) for v in force],
        "moment_nm": [_round(v) for v in moment],
        "centre_mm": [_round(v * 1000, 6) for v in centre(force, moment, about, near)],
    }


def probe(skins: Sequence[Any], job: Job) -> bytes:
    """`probe.bin`: for each vertex of the skins, in `flow.glb`'s order, the pressure coefficient, the pressure in Pa
    (gauge, with the job's density) and the wall shear stress in Pa (NaN where the solver wrote none), as `float32`.
    Of a through study the skin's value is the pressure in Pa, which is then the first column and the second."""
    q = 1.0 if job.through else 0.5 * job.air.density * job.wind.speed_ms**2
    rows = []
    for skin in skins:
        cp = np.asarray(skin.cp, dtype=float)
        shear = np.asarray(skin.shear, dtype=float) if skin.shear is not None else np.full(len(cp), np.nan)
        rows.append(np.column_stack([cp, cp * q, shear]))
    return np.concatenate(rows).astype("<f4").tobytes() if rows else b""


def mean_of_last(values: np.ndarray) -> np.ndarray:
    return _last(values).mean(axis=0)


def of(
    job: Job,
    *,
    word: str,
    drag_moved: float,
    residuals: Mapping[str, float],
    iterations: int,
    cells: int,
    layers_share: float | None,
    yplus: Mapping[str, float] | None,
    ground_mm: float | None,
    reference: tuple[float, float, bool],
    total: dict[str, Any],
    items: dict[str, dict[str, Any]],
    cp: tuple[float, float],
    seconds: Mapping[str, float],
    versions: Mapping[str, str | None],
    friction: float,
    air: Mapping[str, Any],
    lines: Mapping[str, Any],
) -> dict[str, Any]:
    """`result.json`, as the protocol says it. `lines` is its `lines`: their count and points, and their colours
    (`glb.line_colours`)."""
    area, length, measured = reference
    return {
        "protocol": PROTOCOL,
        "type": job.type,
        "settled": word,
        "residuals": {name: _round(value, 3) for name, value in residuals.items()},
        "drag_moved": _round(drag_moved, 3) if np.isfinite(drag_moved) else 1.0,
        "iterations": iterations,
        "mesh": {
            "name": job.mesh,
            "cells": cells,
            "layers_share": None if layers_share is None else _round(layers_share, 3),
            "yplus": None if yplus is None else {key: _round(value, 3) for key, value in yplus.items()},
        },
        "wind": {"speed_ms": job.wind.speed_ms, "direction": [_round(v, 9) for v in job.wind.direction]},
        "up": [_round(v, 9) for v in job.up],
        "ground": None if job.ground is None else {"offset_mm": _round(ground_mm, 6), "moving": job.ground.moving},
        "reference": {"area_mm2": _round(area, 6), "length_mm": _round(length, 6), "measured": measured},
        "forces": {"total": total, "items": items},
        "pressure": {"cp_min": _round(cp[0], 3), "cp_max": _round(cp[1], 3)},
        "ramp": RAMP,
        "seconds": {name: round(value, 1) for name, value in seconds.items()},
        "versions": dict(versions),
        "friction": {"max_pa": _round(friction, 4)},
        "air": dict(air),
        "lines": dict(lines),
    }


# A study of flow through a part ---------------------------------------------------------------------------------------

#: Past this share of an opening's area turned back, or flows in and out that differ by more than `BALANCE`, a through
#: study is at best nearly settled.
BACK_MOST = 0.05
BALANCE = 0.01
#: Under this at every opening, m³/s, no air went through.
STILL_M3S = 1e-9


@dataclass(frozen=True)
class Opening:
    """What a solve found at one opening: its flow (into the air at an inlet, out of it at an outlet, m³/s), its static
    and total pressure (Pa, gauge, the means over its area) and the share of its area where the air goes the other way."""

    name: str
    kind: str
    area_mm2: float
    flow_m3s: float
    pressure_pa: float
    total_pa: float
    back_share: float


@dataclass(frozen=True)
class MeetResult:
    """What crossed the face where two parts meet: the flow from `a` into `b` (m³/s) and the static and total pressure
    over it (Pa, gauge), means over the last fifth of the iterations."""

    a: str
    b: str
    area_mm2: float
    flow_m3s: float
    pressure_pa: float
    total_pa: float


def _weighed(flows: np.ndarray, totals: np.ndarray) -> np.ndarray:
    """The total pressure of several openings, each weighed by its flow, iteration by iteration: (openings, n)."""
    weights = np.maximum(flows, 0.0)
    count = weights.sum(axis=0)
    even = np.ones_like(weights)
    weights = np.where(count > 0, weights, even)
    return (weights * totals).sum(axis=0) / weights.sum(axis=0)


def drop_series(flows: Mapping[str, np.ndarray], totals: Mapping[str, np.ndarray], kinds: Mapping[str, str]) -> np.ndarray:
    """The pressure drop at each iteration, Pa: the inlets' total pressure weighed by their flows, less the outlets'."""
    sides = []
    for kind in ("inlet", "outlet"):
        names = [name for name in kinds if kinds[name] == kind]
        sides.append(_weighed(np.array([flows[n] for n in names], dtype=float), np.array([totals[n] for n in names], dtype=float)))
    return sides[0] - sides[1]


def through_numbers(openings: Sequence[Opening]) -> dict[str, Any]:
    """The drop (Pa) and each outlet's share of what leaves."""
    flows = {o.name: np.array([o.flow_m3s]) for o in openings}
    totals = {o.name: np.array([o.total_pa]) for o in openings}
    drop = float(drop_series(flows, totals, {o.name: o.kind for o in openings})[0])
    leaving = sum(o.flow_m3s for o in openings if o.kind == "outlet")
    split = {o.name: (o.flow_m3s / leaving if abs(leaving) > STILL_M3S else 0.0) for o in openings if o.kind == "outlet"}
    return {"drop_pa": drop, "split": split}


def imbalance(openings: Sequence[Opening]) -> float:
    """How far the flows in and out differ, over the larger."""
    inflow = sum(o.flow_m3s for o in openings if o.kind == "inlet")
    outflow = sum(o.flow_m3s for o in openings if o.kind == "outlet")
    larger = max(abs(inflow), abs(outflow))
    return abs(inflow - outflow) / larger if larger > 0 else 0.0


def through_settled(residuals: Mapping[str, float], drops: Sequence[float], openings: Sequence[Opening]) -> tuple[str, float]:
    """As `settled`, by the drop, and never better than `nearly` where air comes back in by an opening or the flows in
    and out do not agree."""
    word, moved = settled(residuals, drops)
    if word == "settled" and (any(o.back_share > BACK_MOST for o in openings) or imbalance(openings) > BALANCE):
        word = "nearly"
    return word, moved


def hold_flow(openings: Sequence[Opening]) -> None:
    """Refuses a solve where no air went through, which every face not named, taken as wall, makes."""
    if all(abs(o.flow_m3s) < STILL_M3S for o in openings):
        raise EngineError("openings", "No air went through: an opening may be closed off or not named.", "read")


def back_share(points: np.ndarray, triangles: np.ndarray, U: np.ndarray, outward: np.ndarray, kind: str) -> float:
    """The share of an opening's area where the air goes the other way: out at an inlet, in at an outlet. `U` is of
    each triangle, or of each point (taken at each triangle's middle)."""
    corners = points[triangles]
    areas = np.linalg.norm(np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]), axis=1) / 2
    U = np.asarray(U, dtype=float)
    per_face = len(U) == len(triangles) and len(triangles) != len(points)
    velocity = U if per_face else U[triangles].mean(axis=1)
    along = velocity @ np.asarray(outward, dtype=float)
    other = along > 0 if kind == "inlet" else along < 0
    return float(areas[other].sum() / areas.sum()) if areas.sum() > 0 else 0.0


def through_of(
    job: Job,
    *,
    word: str,
    drop_moved: float,
    residuals: Mapping[str, float],
    iterations: int,
    cells: int,
    layers_share: float | None,
    yplus: Mapping[str, float] | None,
    openings: Sequence[Opening],
    pressure: tuple[float, float],
    speed_max: float,
    reynolds: float,
    seconds: Mapping[str, float],
    versions: Mapping[str, str | None],
    friction: float,
    air: Mapping[str, Any],
    lines: Mapping[str, Any],
    meets: Sequence[MeetResult] = (),
) -> dict[str, Any]:
    """`result.json` of a through study, as the protocol says it. `lines` is as `of` has it. A study of several parts says
    what crossed each face where two of them meet (`meets`); one of one part has no such key."""
    numbers = through_numbers(openings)
    told = {
        "meets": [
            {
                "a": m.a,
                "b": m.b,
                "area_mm2": _round(m.area_mm2, 6),
                "flow_m3s": _round(m.flow_m3s),
                "pressure_pa": _round(m.pressure_pa),
                "total_pa": _round(m.total_pa),
            }
            for m in meets
        ]
    } if len(job.items) > 1 else {}
    return {
        "protocol": PROTOCOL,
        "type": job.type,
        "settled": word,
        "residuals": {name: _round(value, 3) for name, value in residuals.items()},
        "drop_moved": _round(drop_moved, 3) if np.isfinite(drop_moved) else 1.0,
        "iterations": iterations,
        "mesh": {
            "name": job.mesh,
            "cells": cells,
            "layers_share": None if layers_share is None else _round(layers_share, 3),
            "yplus": None if yplus is None else {key: _round(value, 3) for key, value in yplus.items()},
        },
        "openings": [
            {
                "name": o.name,
                "kind": o.kind,
                "area_mm2": _round(o.area_mm2, 6),
                "flow_m3s": _round(o.flow_m3s),
                "speed_ms": _round(o.flow_m3s / (o.area_mm2 * 1e-6)),
                "pressure_pa": _round(o.pressure_pa),
                "total_pa": _round(o.total_pa),
                "back_share": _round(o.back_share, 3),
            }
            for o in openings
        ],
        "drop_pa": _round(numbers["drop_pa"]),
        "split": {name: _round(share, 3) for name, share in numbers["split"].items()},
        "pressure": {"min_pa": _round(pressure[0]), "max_pa": _round(pressure[1])},
        "speed_max_ms": _round(speed_max),
        "reynolds": int(round(reynolds)),
        "ramp": RAMP,
        "seconds": {name: round(value, 1) for name, value in seconds.items()},
        "versions": dict(versions),
        "friction": {"max_pa": _round(friction, 4)},
        "air": dict(air),
        "lines": dict(lines),
        **told,
    }
