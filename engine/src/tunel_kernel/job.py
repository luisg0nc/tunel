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
TYPES = ("outside", "through")
MOST_ITEMS = 16
#: Of a through study, the parts whose air is joined into one: every pair of them is checked before the mesh, and each
#: place where two meet is measured at each iteration.
MOST_PARTS = 4
#: Of a through study: the inlets and the outlets, each 1 to this many, a name of 1 to `NAME_LONGEST` characters,
#: and 1 to `MOST_FACES` faces to an opening.
MOST_OPENINGS = 8
NAME_LONGEST = 40
MOST_FACES = 32
#: The keys of one kind of study that the other has none of.
OUTSIDE_ONLY = ("wind", "up", "ground", "reference")
THROUGH_ONLY = ("openings",)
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


@dataclass(frozen=True)
class Face:
    """One face of the body an opening is made of, as torno answers it: in the millimetres of its item."""

    ref: str
    #: mm².
    area: float
    #: Of a plane, the centre of its area; of any other face, a point on it.
    centre: Vec3
    #: The outward unit normal of a plane, else None.
    normal: Vec3 | None
    #: The lowest and highest corner of a face that is no plane, else None.
    box: tuple[Vec3, Vec3] | None
    #: The id of the item the face is of: the first where the job names none.
    item: str = ""


@dataclass(frozen=True)
class Opening:
    """An inlet or an outlet of a through study: exactly one of its three numbers is given."""

    name: str
    #: `inlet` or `outlet`.
    kind: str
    #: At an inlet, the speed the air comes in at, along the inward normal.
    speed_ms: float | None
    #: Into the air at an inlet, out of it at an outlet.
    flow_m3s: float | None
    #: Gauge: the total pressure at an inlet, the static one at an outlet.
    pressure_pa: float | None
    faces: tuple[Face, ...]


@dataclass(frozen=True, eq=False)
class Job:
    type: str
    items: tuple[Item, ...]
    #: None in a through study, as are `up`, `ground` and `reference`.
    wind: Wind | None
    up: Vec3 | None
    #: None for free air.
    ground: Ground | None
    air: Air
    mesh: str
    reference: Reference | None
    threads: int
    run_s: float
    #: None: the engine looks for the install itself.
    solver_dir: str | None
    #: The folder the case is made in, under the toolkit's cache: an absolute path.
    work_dir: Path
    #: A through study's inlets and outlets, in the job's order; none in an outside one.
    openings: tuple[Opening, ...] = ()

    @property
    def through(self) -> bool:
        return self.type == "through"

    @property
    def inlets(self) -> tuple[Opening, ...]:
        return tuple(o for o in self.openings if o.kind == "inlet")

    @property
    def outlets(self) -> tuple[Opening, ...]:
        return tuple(o for o in self.openings if o.kind == "outlet")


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

    def three(self, key: str) -> Vec3:
        value = self.get(key)
        if (
            not isinstance(value, list)
            or len(value) != 3
            or any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in value)
        ):
            raise _bad(f"job.json: {self.name(key)} is not three numbers")
        x, y, z = (float(v) for v in value)
        return (x, y, z)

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


def _items(reader: _Reader, most: int = MOST_ITEMS, of: str = "a study") -> tuple[Item, ...]:
    value = reader.get("items")
    if not isinstance(value, list) or not 1 <= len(value) <= most:
        count = len(value) if isinstance(value, list) else "no list of"
        raise _bad(f"job.json: items has {count} items, and {of} has 1 to {most}")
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
    kind = job.get("type")
    if kind not in TYPES:
        raise _bad(f"job.json: type is {kind!r}, and it is outside or through")
    mesh = job.get("mesh")
    if mesh not in MESHES:
        raise _bad(f"job.json: mesh is {mesh!r}, and it is quick, normal or fine")
    others = THROUGH_ONLY if kind == "outside" else OUTSIDE_ONLY
    for key in others:
        if key in job.value:
            raise _bad(f"job.json: {key} is not a key of a study of type {kind}")
    return _outside(job, mesh) if kind == "outside" else _through(job, mesh)


def _common(job: _Reader) -> dict[str, Any]:
    """What both kinds of study have, beside the items, the mesh and their own keys."""
    air = job.object("air")
    solver_dir = job.text("solver_dir", nullable=True)
    work_dir = job.text("work_dir")
    if not Path(work_dir).is_absolute():
        raise _bad(f"job.json: work_dir is {work_dir!r}, which is no absolute folder")
    return {
        "air": Air(air.number("density", above=0), air.number("viscosity", above=0)),
        "threads": job.whole("threads", at_least=1),
        "run_s": job.number("run_s", above=0),
        "solver_dir": solver_dir,
        "work_dir": Path(work_dir),
    }


def _too_fast(speed_ms: float, what: str) -> None:
    if speed_ms > MACH_LIMIT_MS:
        raise EngineError(
            "mach",
            f"{what} is {speed_ms:g} m/s, past Mach 0.3 ({MACH_LIMIT_MS:.0f} m/s): tunel solves only air that does not compress.",
            AT,
        )


def _outside(job: _Reader, mesh: str) -> Job:
    items = _items(job)
    windy = job.object("wind")
    wind = Wind(windy.number("speed_ms", above=0), windy.unit("direction"), windy.unit("ahead"))
    up = job.unit("up")
    ground = _ground(job)
    reference = job.object("reference")
    read_job = Job(
        type="outside",
        items=items,
        wind=wind,
        up=up,
        ground=ground,
        mesh=mesh,
        reference=Reference(reference.number("area_mm2", above=0, nullable=True), reference.number("length_mm", above=0, nullable=True)),
        **_common(job),
    )
    _too_fast(wind.speed_ms, "The wind")
    return read_job


def _face(reader: _Reader, items: tuple[Item, ...]) -> Face:
    ref = reader.text("ref")
    item = items[0].id
    if "item" in reader.value:
        item = reader.text("item") or ""
        if all(item != one.id for one in items):
            raise _bad(f"job.json: {reader.name('item')} is {item!r}, which is no item of the job")
    area = reader.number("area", above=0)
    centre = reader.three("centre")
    normal = None if reader.get("normal") is None else reader.unit("normal")
    box = None
    if normal is None:
        boxed = reader.object("box")
        low, high = boxed.three("min"), boxed.three("max")
        if any(a > b for a, b in zip(low, high)):
            raise _bad(f"job.json: {boxed.path}.min is above its max")
        box = (low, high)
    return Face(ref, area, centre, normal, box, item)


def _opening(reader: _Reader, items: tuple[Item, ...]) -> Opening:
    name = reader.get("name")
    if not isinstance(name, str) or not 1 <= len(name) <= NAME_LONGEST:
        raise _bad(f"job.json: {reader.name('name')} is not a name of 1 to {NAME_LONGEST} characters")
    kind = reader.get("kind")
    if kind not in ("inlet", "outlet"):
        raise _bad(f"job.json: {reader.name('kind')} is {kind!r}, and it is inlet or outlet")
    speed = reader.number("speed_ms", above=0, nullable=True)
    flow = reader.number("flow_m3s", above=0, nullable=True)
    pressure = reader.number("pressure_pa", nullable=True)
    given = [key for key, value in (("speed_ms", speed), ("flow_m3s", flow), ("pressure_pa", pressure)) if value is not None]
    if kind == "outlet" and speed is not None:
        raise _bad(f"job.json: {reader.name('speed_ms')} is given, and an outlet gives a pressure or a flow")
    if len(given) != 1:
        which = "speed_ms, flow_m3s or pressure_pa" if kind == "inlet" else "pressure_pa or flow_m3s"
        raise _bad(f"job.json: {reader.path} gives {len(given)} of {which}, and an {kind} gives exactly one")
    faces = reader.get("faces")
    if not isinstance(faces, list) or not 1 <= len(faces) <= MOST_FACES:
        count = len(faces) if isinstance(faces, list) else "no list of"
        raise _bad(f"job.json: {reader.name('faces')} has {count} faces, and an opening has 1 to {MOST_FACES}")
    read_faces = tuple(_face(_Reader(raw, f"{reader.name('faces')}[{i}]"), items) for i, raw in enumerate(faces))
    if speed is not None:
        _too_fast(speed, f"The air at {name}")
    return Opening(name, kind, speed, flow, pressure, read_faces)


def _inlets_too_fast(openings: tuple[Opening, ...], density: float) -> None:
    """Holds each inlet by flow or by pressure to Mach 0.3 too: its flow over its faces' area, or the speed its total
    pressure over the lowest outlet's would give (over 0 Pa where no outlet gives a pressure)."""
    given = [o.pressure_pa for o in openings if o.kind == "outlet" and o.pressure_pa is not None]
    lowest = min(given) if given else 0.0
    for opening in openings:
        if opening.kind != "inlet":
            continue
        if opening.flow_m3s is not None:
            area = sum(face.area for face in opening.faces) * 1e-6
            _too_fast(round(opening.flow_m3s / area, 1), f"The air at {opening.name}, its flow over its faces' area,")
        elif opening.pressure_pa is not None:
            speed = math.sqrt(2 * max(opening.pressure_pa - lowest, 0.0) / density)
            _too_fast(round(speed, 1), f"The air at {opening.name}, by its pressure over the lowest outlet's,")


def _through(job: _Reader, mesh: str) -> Job:
    items = _items(job, MOST_PARTS, "a study of flow through")
    if not np.allclose(items[0].matrix, np.eye(4), atol=RIGID_SLACK):
        raise _bad("job.json: items[0].matrix is not the identity, and a study of flow through is in the first item's own frame")
    raw = job.get("openings")
    if not isinstance(raw, list):
        raise _bad("job.json: openings is not a list")
    openings = tuple(_opening(_Reader(value, f"openings[{i}]"), items) for i, value in enumerate(raw))
    for kind in ("inlet", "outlet"):
        count = sum(o.kind == kind for o in openings)
        if not 1 <= count <= MOST_OPENINGS:
            raise _bad(f"job.json: openings has {count} {kind}s, and a study has 1 to {MOST_OPENINGS}")
    names: set[str] = set()
    refs: dict[str, str] = {}
    for i, opening in enumerate(openings):
        if opening.name in names:
            raise _bad(f"job.json: openings[{i}].name is {opening.name}, which an opening before it has")
        names.add(opening.name)
        for face in opening.faces:
            if face.ref in refs:
                raise _bad(f"job.json: {face.ref} is a face of both {refs[face.ref]} and {opening.name}")
            refs[face.ref] = opening.name
    if all(o.pressure_pa is None for o in openings):
        raise _bad("job.json: no opening gives a pressure. At least one opening must give a pressure.")
    common = _common(job)
    _inlets_too_fast(openings, common["air"].density)
    return Job(
        type="through",
        items=items,
        wind=None,
        up=None,
        ground=None,
        mesh=mesh,
        reference=None,
        openings=openings,
        **common,
    )
