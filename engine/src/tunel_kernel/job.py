"""Reading and checking ``job.json``. All of it is held to its shape before anything runs.

Everything is in the first item's frame: millimetres, with `up` the project's +Z there.
"""

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from . import PROTOCOL
from .events import EngineError

Vec3 = tuple[float, float, float]

MESHES = ("quick", "normal", "fine")
MOST_ITEMS = 16
#: Mach 0.3 in air at 20 °C. Past it the air compresses, which the solver here does not model.
MACH_LIMIT_MS = 0.3 * 343.0
#: How far from 1 the length of a unit vector may be.
UNIT_SLACK = 1e-3
#: How far from rigid an item's matrix may be.
RIGID_SLACK = 1e-4

AT = "surface"


@dataclass(frozen=True, eq=False)
class Item:
    id: str
    step: Path
    #: 4x4, row-major as the job has it: takes the item's millimetres into the first item's frame.
    matrix: np.ndarray


@dataclass(frozen=True)
class Wind:
    speed_ms: float
    #: The unit vector the air moves along.
    direction: Vec3
    #: The unit vector the thing travels along: the air's box is laid along its level part.
    ahead: Vec3


@dataclass(frozen=True)
class Ground:
    #: The plane `p . up = offset_mm`; None for the lowest point of the items.
    offset_mm: float | None
    moving: bool


@dataclass(frozen=True)
class Air:
    #: kg/m³.
    density: float
    #: Kinematic, m²/s.
    viscosity: float


@dataclass(frozen=True)
class Reference:
    area_mm2: float | None
    length_mm: float | None


@dataclass(frozen=True, eq=False)
class Job:
    type: str
    items: tuple[Item, ...]
    wind: Wind
    up: Vec3
    #: None for free air.
    ground: Ground | None
    air: Air
    mesh: str
    reference: Reference
    threads: int
    run_s: float
    #: None: the engine looks for the install itself.
    solver_dir: str | None
    #: The folder the case is made in, under the toolkit's cache: an absolute path.
    work_dir: Path


def _bad(message: str) -> EngineError:
    return EngineError("job", message, AT)


def _refuse_constant(name: str) -> float:
    raise ValueError(f"{name} is no number")


class _Reader:
    """Reads one object of the job, naming each key by its whole path when it is wrong."""

    def __init__(self, value: Any, path: str):
        if not isinstance(value, dict):
            raise _bad(f"job.json: {path or 'the job'} is not an object")
        self.value, self.path = value, path

    def name(self, key: str) -> str:
        return f"{self.path}.{key}" if self.path else key

    def get(self, key: str) -> Any:
        if key not in self.value:
            raise _bad(f"job.json has no {self.name(key)}")
        return self.value[key]

    def object(self, key: str) -> "_Reader":
        return _Reader(self.get(key), self.name(key))

    def number(self, key: str, *, above: float | None = None, at_least: float | None = None, nullable: bool = False) -> float | None:
        value = self.get(key)
        if value is None and nullable:
            return None
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise _bad(f"job.json: {self.name(key)} is not a number")
        if above is not None and not value > above:
            raise _bad(f"job.json: {self.name(key)} is {value:g}, and it has to be over {above:g}")
        if at_least is not None and not value >= at_least:
            raise _bad(f"job.json: {self.name(key)} is {value:g}, and it has to be at least {at_least:g}")
        return float(value)

    def whole(self, key: str, *, at_least: int) -> int:
        value = self.get(key)
        if isinstance(value, bool) or not isinstance(value, int) or value < at_least:
            raise _bad(f"job.json: {self.name(key)} has to be a whole number of {at_least} or more")
        return value

    def text(self, key: str, *, nullable: bool = False) -> str | None:
        value = self.get(key)
        if value is None and nullable:
            return None
        if not isinstance(value, str) or not value:
            raise _bad(f"job.json: {self.name(key)} is not a word")
        return value

    def unit(self, key: str) -> Vec3:
        value = self.get(key)
        if (
            not isinstance(value, list)
            or len(value) != 3
            or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in value)
        ):
            raise _bad(f"job.json: {self.name(key)} is not three numbers")
        length = math.hypot(*value)
        if abs(length - 1) > UNIT_SLACK:
            raise _bad(f"job.json: {self.name(key)} is not a unit vector (its length is {length:.4g})")
        x, y, z = (float(v) / length for v in value)
        return (x, y, z)


def _matrix(reader: _Reader) -> np.ndarray:
    name = reader.name("matrix")
    value = reader.get("matrix")
    if not isinstance(value, list):
        raise _bad(f"job.json: {name} is not a list of numbers")
    if len(value) != 16:
        raise _bad(f"job.json: {name} has {len(value)} numbers, not 16")
    if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in value):
        raise _bad(f"job.json: {name} is not a list of numbers")
    matrix = np.array(value, dtype=float).reshape(4, 4)
    turn = matrix[:3, :3]
    rigid = np.allclose(matrix[3], [0, 0, 0, 1], atol=RIGID_SLACK) and np.allclose(turn @ turn.T, np.eye(3), atol=RIGID_SLACK)
    if not rigid or np.linalg.det(turn) < 0:
        raise _bad(f"job.json: {name} does not only move and turn an item")
    return matrix


def _items(reader: _Reader) -> tuple[Item, ...]:
    value = reader.get("items")
    if not isinstance(value, list) or not 1 <= len(value) <= MOST_ITEMS:
        count = len(value) if isinstance(value, list) else "no list of"
        raise _bad(f"job.json: items has {count} items, and a study has 1 to {MOST_ITEMS}")
    items: list[Item] = []
    for i, raw in enumerate(value):
        item = _Reader(raw, f"items[{i}]")
        name = item.text("id")
        if any(name == other.id for other in items):
            raise _bad(f"job.json: items[{i}].id is {name}, which an item before it has")
        items.append(Item(name, Path(item.text("step")), _matrix(item)))
    return tuple(items)


def _ground(reader: _Reader) -> Ground | None:
    if reader.get("ground") is None:
        return None
    ground = reader.object("ground")
    moving = ground.get("moving")
    if not isinstance(moving, bool):
        raise _bad("job.json: ground.moving is not true or false")
    return Ground(ground.number("offset_mm", nullable=True), moving)


def read(path: Path) -> Job:
    try:
        text = Path(path).read_text()
    except OSError as error:
        raise _bad(f"job.json cannot be read: {error.strerror}") from None
    try:
        raw = json.loads(text, parse_constant=_refuse_constant)
    except ValueError as error:
        raise _bad(f"job.json is not JSON: {error}") from None
    job = _Reader(raw, "")
    if job.get("protocol") != PROTOCOL:
        raise _bad(f"job.json: protocol is {job.get('protocol')!r}, and this engine speaks {PROTOCOL}")
    if job.get("type") != "outside":
        raise _bad(f"job.json: type is {job.get('type')!r}, and only outside flow is built in this version")
    mesh = job.get("mesh")
    if mesh not in MESHES:
        raise _bad(f"job.json: mesh is {mesh!r}, and it is quick, normal or fine")

    items = _items(job)
    windy = job.object("wind")
    wind = Wind(windy.number("speed_ms", above=0), windy.unit("direction"), windy.unit("ahead"))
    up = job.unit("up")
    ground = _ground(job)
    air = job.object("air")
    reference = job.object("reference")
    solver_dir = job.text("solver_dir", nullable=True)
    work_dir = job.text("work_dir")
    if not Path(work_dir).is_absolute():
        raise _bad(f"job.json: work_dir is {work_dir!r}, which is no absolute folder")
    read_job = Job(
        type="outside",
        items=items,
        wind=wind,
        up=up,
        ground=ground,
        air=Air(air.number("density", above=0), air.number("viscosity", above=0)),
        mesh=mesh,
        reference=Reference(reference.number("area_mm2", above=0, nullable=True), reference.number("length_mm", above=0, nullable=True)),
        threads=job.whole("threads", at_least=1),
        run_s=job.number("run_s", above=0),
        solver_dir=solver_dir,
        work_dir=Path(work_dir),
    )
    if wind.speed_ms > MACH_LIMIT_MS:
        raise EngineError(
            "mach",
            f"The wind is {wind.speed_ms:g} m/s, past Mach 0.3 ({MACH_LIMIT_MS:.0f} m/s): tunel solves only air that does not compress.",
            AT,
        )
    return read_job
