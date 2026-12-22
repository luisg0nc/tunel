"""The case: every file the solver's programs read, and the programs to run on it, in order.

Written from the keys the programs read, never from a tutorial's text. Steady incompressible flow with the k-omega SST
model and wall functions. The pressure is the solver's kinematic one (pressure over density), 0 at the outlet.

The air's box is laid along the way the thing travels: `a` the level part of `ahead` turned round (the way the air goes
past a thing that travels in still air), `u` up, `s` = `u` x `a`. Its inlet is the face ahead of the items and its
outlet the one across. With yaw or pitch the air does not run along the box, and every face but the ground takes the
free stream as it comes, in or out.
"""

import math
import os
import shutil
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from . import air, surface
from .flavour import Solver
from .job import Job

#: Cells each mesh aims at, the level of refinement on the skin and in the wake, and the wall layers.
AIMS = {"quick": 500_000, "normal": 3_000_000, "fine": 10_000_000}
LEVELS = {"quick": (3, 2), "normal": (4, 3), "fine": (5, 4)}
LAYERS = {"quick": 1, "normal": 2, "fine": 3}
#: The most iterations of the solver.
CAPS = {"quick": 500, "normal": 1500, "fine": 3000}
#: Cells between two levels of refinement.
BETWEEN = 3
#: Turbulence of the air that comes in: its intensity, and its eddy viscosity over the air's.
INTENSITY = 0.01
VISCOSITY_RATIO = 10.0
#: Lengths of the items' length L: ahead of them, behind, to each side, above, and below in free air.
AHEAD, BEHIND, SIDE, ABOVE, BELOW = 2.0, 5.5, 2.0, 1.7, 2.0
#: The wake box: from the items to this many L behind, and this share of L round them.
WAKE, WAKE_MARGIN = 2.0, 0.1
#: Over this the air runs up or down out of the ground's plane, and the box's faces take it as it comes.
PITCHED = 1e-6
#: The file of ESI's install that gives each constraint patch group (processor, cyclic, empty, symmetry...) its type.
CONSTRAINT_TYPES = '"caseDicts/setConstraintTypes"'

PATCH_ALL = '"part_.*"'
#: The faces of an outside study's box, as patches: all but the ground.
FAR_FACES = ("inlet", "outlet", "sides", "top", "bottom")
#: The function object of an outside study that averages the pressure over the inlet: the free stream's.
FREESTREAM = "freestream"

# A study of flow through a part ---------------------------------------------------------------------------------------

#: The level of refinement on the body's skin: the air is all near a wall, so the background is finer and the levels
#: fewer than outside.
THROUGH_LEVELS = {"quick": 2, "normal": 3, "fine": 3}
#: Turbulence of the air that comes in by an opening: its intensity (a duct's is higher than the free stream's).
THROUGH_INTENSITY = 0.05
#: The background block is the body's box grown by this share of its size on each side.
GROW = 0.1
#: The background cell is at most this share of the body's smallest side, so that a passage has cells across it.
ACROSS = 4
#: The body's surface is one file of this name, a solid to a region, so each region's patch is `air_<solid>`.
GEOMETRY = "air"
#: The patch of the background block's faces, which the mesher leaves with no face: the air is inside the body.
OUTSIDE = "outside"
#: The field the total pressure is made in, which each opening's average is taken of.
TOTAL = "pTotal"
#: Of a point the mesher keeps the cells round, where it lies in a background cell along each axis: halving a cell
#: again and again never brings either close to a face.
SHARES_IN_CELL = (0.3, 0.7)


@dataclass(frozen=True)
class Step:
    """One program of the run: the stage it is of, its name, and its whole command."""

    stage: str
    name: str
    argv: list[str]


@dataclass(frozen=True, eq=False)
class Box:
    """The air's box: a corner and its three edges, metres."""

    corner: np.ndarray
    a: np.ndarray
    s: np.ndarray
    u: np.ndarray
    #: Its length along each of `a`, `s` and `u`.
    lengths: tuple[float, float, float]

    def point(self, fa: float, fs: float, fu: float) -> np.ndarray:
        la, ls, lu = self.lengths
        return self.corner + fa * la * self.a + fs * ls * self.s + fu * lu * self.u


@dataclass(frozen=True, eq=False)
class Geometry:
    """The items as the case sees them: metres, in the first item's frame."""

    a: np.ndarray
    s: np.ndarray
    u: np.ndarray
    #: The items' extent along `a`, `s` and `u`: low and high.
    low: np.ndarray
    high: np.ndarray
    #: The length the box is made of: the largest extent, so that a thin item across the wind still has room.
    length: float
    #: Of all the skins.
    area: float
    #: The ground's height along `u`, or None in free air.
    ground: float | None
    #: The air's direction along `a`, `s` and `u`.
    air: tuple[float, float, float] = (1.0, 0.0, 0.0)


@dataclass(frozen=True)
class Sizes:
    #: The background cell, m.
    cell: float
    #: Refinement levels on the skin and in the wake.
    surface_level: int
    wake_level: int
    layers: int
    estimate: int


@dataclass(frozen=True, eq=False)
class Case:
    folder: Path
    steps: list[Step]
    processes: int
    sizes: Sizes
    #: The ground's plane, `p . up = ground_mm`, mm; None in free air.
    ground_mm: float | None
    #: The point moments are taken about, m.
    centre: np.ndarray
    #: The items' patch name pattern (quoted, as the dictionaries take it), in the job's order.
    patches: list[str]
    names: list[str]
    cap: int
    #: The free stream: velocity m/s, and the turbulence it brings.
    velocity: np.ndarray
    k: float
    omega: float
    #: The box of points the air is sampled at, and those of its points asked of the solver (m).
    grid: air.Grid
    cloud: np.ndarray
    #: Of a through study: its openings as the case has them, the wall's patch, the speed its turbulence is of, and
    #: the function objects, which `stop_now` writes again.
    ports: tuple["Port", ...] = ()
    wall: str = ""
    speed: float = 0.0
    functions: dict[str, Any] | None = None
    #: Of a through study of several parts: the faces where each two meet, each measured as `meet_flow_<k>` and
    #: `meet_pressure_<k>`.
    meets: tuple[Any, ...] = ()


@dataclass(frozen=True, eq=False)
class Port:
    """An opening of a through study, as the case has it."""

    name: str
    kind: str
    solid: str
    patch: str
    #: m², the outward unit normal, the middle (m) and the length round it (m), of its triangles.
    area: float
    normal: np.ndarray
    middle: np.ndarray
    perimeter: float
    speed_ms: float | None
    flow_m3s: float | None
    pressure_pa: float | None


# The dictionaries' syntax ---------------------------------------------------------------------------------------------


def _value(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        return f"{value:.10g}"
    if isinstance(value, (list, tuple, np.ndarray)):
        return "(" + " ".join(_value(v) for v in value) + ")"
    return str(value)


def _entries(entries: Mapping[str, Any], depth: int) -> list[str]:
    pad = "    " * depth
    lines: list[str] = []
    for key, value in entries.items():
        if key.startswith("#"):  # A directive, such as `#includeEtc "file"`: no `;`.
            lines.append(f"{pad}{key} {value}")
        elif isinstance(value, Mapping):
            lines += [f"{pad}{key}", f"{pad}{{", *_entries(value, depth + 1), f"{pad}}}"]
        elif isinstance(value, list) and value and all(isinstance(v, Mapping) for v in value):
            lines += [f"{pad}{key}", f"{pad}("]
            for each in value:
                lines += [f"{pad}    {{", *_entries(each, depth + 2), f"{pad}    }}"]
            lines.append(f"{pad});")
        else:
            lines.append(f"{pad}{key} {_value(value)};")
    return lines


def dictionary(name: str, entries: Mapping[str, Any], kind: str = "dictionary") -> str:
    header = {"FoamFile": {"version": "2.0", "format": "ascii", "class": kind, "object": name}}
    return "// Written by tunel's engine.\n\n" + "\n".join(_entries({**header, **entries}, 0)) + "\n"


def _vector(v: Sequence[float]) -> str:
    return "(" + " ".join(f"{float(x):.10g}" for x in v) + ")"


def _uniform(value: float | Sequence[float]) -> str:
    return f"uniform {_vector(value)}" if isinstance(value, (list, tuple, np.ndarray)) else f"uniform {float(value):.10g}"


# The items and the box ------------------------------------------------------------------------------------------------


def _axes(ahead: Sequence[float], up: Sequence[float]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    u = np.asarray(up, dtype=float)
    u /= np.linalg.norm(u)
    d = -np.asarray(ahead, dtype=float)
    a = d - (d @ u) * u
    if np.linalg.norm(a) < 1e-9:  # Travelling straight up or down: any way along the ground will do.
        a = np.cross(u, np.eye(3)[int(np.argmin(np.abs(u)))])
    a /= np.linalg.norm(a)
    return a, np.cross(u, a), u


def geometry(job: Job, surfaces: surface.Surfaces, ground_gap: float = 0.0) -> Geometry:
    """The items along the box's axes. A ground at the lowest point is put `ground_gap` (m) under it, so that no item
    stands on it in a line or a face, which the mesher cannot make cells of."""
    a, s, u = _axes(job.wind.ahead, job.up)
    points = np.concatenate([x.points for x in surfaces])
    along = points @ np.column_stack([a, s, u])
    low, high = along.min(axis=0), along.max(axis=0)
    ground = None
    if job.ground is not None:
        lowest = low[2] - ground_gap
        # A ground given within a gap of the lowest point would lie on the skin: it goes a gap under it, as one at the
        # lowest point does.
        ground = lowest if job.ground.offset_mm is None else min(job.ground.offset_mm / 1000, lowest)
    area = 0.0
    for x in surfaces:
        p, q, r = (x.points[x.triangles[:, i]] for i in range(3))
        area += float(np.linalg.norm(np.cross(q - p, r - p), axis=1).sum()) / 2
    d = np.asarray(job.wind.direction, dtype=float)
    return Geometry(a, s, u, low, high, float((high - low).max()), area, ground, (float(d @ a), float(d @ s), float(d @ u)))


def air_box(g: Geometry) -> Box:
    length = g.length
    bottom = g.ground if g.ground is not None else g.low[2] - BELOW * length
    low = np.array([g.low[0] - AHEAD * length, g.low[1] - SIDE * length, bottom])
    high = np.array([g.high[0] + BEHIND * length, g.high[1] + SIDE * length, g.high[2] + ABOVE * length])
    return _box(g, low, high)


def wake_box(g: Geometry) -> Box:
    """The box over the wake, from the items to `WAKE` lengths behind them. With yaw or pitch it leans the way the air
    goes, by as far as the air moves across the box over that length."""
    margin = WAKE_MARGIN * g.length
    low = g.low - margin
    high = g.high + margin
    behind = WAKE * g.length
    high[0] = g.high[0] + behind
    along, across, upward = g.air
    if along > 1e-9:
        for axis, drift in ((1, across), (2, upward)):
            lean = behind * drift / along
            if lean > 0:
                high[axis] += lean
            else:
                low[axis] += lean
    if g.ground is not None:
        low[2] = max(low[2], g.ground)
    return _box(g, low, high)


def _box(g: Geometry, low: np.ndarray, high: np.ndarray) -> Box:
    corner = low[0] * g.a + low[1] * g.s + low[2] * g.u
    la, ls, lu = (float(v) for v in high - low)
    return Box(corner, g.a, g.s, g.u, (la, ls, lu))


def _volume(box: Box) -> float:
    return math.prod(box.lengths)


def count(g: Geometry, cell: float, surface_level: int, wake_level: int, layers: int) -> float:
    """About how many cells the mesher makes: the background, the wake at its level, a band of cells round the skin at
    each level past the wake's, and the wall layers. The items' own volume is left in: it is small beside the air."""
    total = _volume(air_box(g)) / cell**3
    wake = _volume(wake_box(g))
    total += wake * (1 / (cell / 2**wake_level) ** 3 - 1 / cell**3)
    for level in range(wake_level + 1, surface_level + 1):
        size = cell / 2**level
        total += g.area * BETWEEN / size**2
    finest = cell / 2**surface_level
    total += g.area * layers / finest**2
    return total


def sizes(job: Job, g: Geometry) -> Sizes:
    """The background cell that makes the mesh's count the aim of its size."""
    surface_level, wake_level = LEVELS[job.mesh]
    layers = LAYERS[job.mesh]
    aim = AIMS[job.mesh]
    low, high = g.length / 1e4, g.length * 10
    for _ in range(100):
        middle = math.sqrt(low * high)
        if count(g, middle, surface_level, wake_level, layers) > aim:
            low = middle
        else:
            high = middle
    return Sizes(high, surface_level, wake_level, layers, round(count(g, high, surface_level, wake_level, layers)))


def estimate(job: Job, surfaces: surface.Surfaces) -> int:
    """About how many cells the case of this job will have."""
    return _settled(job, surfaces)[1].estimate


def _settled(job: Job, surfaces: surface.Surfaces) -> tuple[Geometry, Sizes]:
    first = sizes(job, geometry(job, surfaces))
    g = geometry(job, surfaces, ground_gap=first.cell / 2**first.surface_level)
    return g, sizes(job, g)


def physical_cores() -> int:
    """The cores this process may run on, counting two threads of one core once."""
    try:
        allowed = os.sched_getaffinity(0)
    except AttributeError:
        allowed = set(range(os.cpu_count() or 1))
    cores = set()
    for cpu in allowed:
        topology = Path(f"/sys/devices/system/cpu/cpu{cpu}/topology")
        try:
            cores.add(((topology / "physical_package_id").read_text().strip(), (topology / "core_id").read_text().strip()))
        except OSError:
            cores.add(("", str(cpu)))
    return max(1, len(cores))


# The files ------------------------------------------------------------------------------------------------------------


def _faces(box_points: np.ndarray) -> dict[str, list[tuple[int, ...]]]:
    """The six faces of the block, each with its corners in the order that turns it out of the block."""
    middle = box_points.mean(axis=0)
    named = {
        "inlet": [(0, 3, 7, 4)],
        "outlet": [(1, 2, 6, 5)],
        "sides": [(0, 1, 5, 4), (3, 2, 6, 7)],
        "top": [(4, 5, 6, 7)],
        "bottom": [(0, 1, 2, 3)],
    }
    turned: dict[str, list[tuple[int, ...]]] = {}
    for name, faces in named.items():
        turned[name] = []
        for face in faces:
            p = box_points[list(face)]
            normal = np.cross(p[1] - p[0], p[2] - p[0])
            turned[name].append(face if normal @ (p.mean(axis=0) - middle) > 0 else tuple(reversed(face)))
    return turned


def _counts(box: Box, cell: float) -> list[int]:
    """The block's cells along each of its edges: as many as the cell goes into it, a part counting whole. Its cells are
    then each edge over its count, no larger than `cell`."""
    return [max(1, math.ceil(length / cell)) for length in box.lengths]


def _in_cell(box: Box, cell: float, point: np.ndarray, keep: Callable[[np.ndarray], bool] = lambda _: True) -> np.ndarray:
    """The point moved within its cell of the block, as blockMesh divides it, to a share of `SHARES_IN_CELL` along each
    edge, the nearer where `keep` takes it: halving a cell again and again then never brings it near a face."""
    kept = np.asarray(point, dtype=float).copy()
    for axis, length, count in zip((box.a, box.s, box.u), box.lengths, _counts(box, cell)):
        size = length / count
        along = float((kept - box.corner) @ axis)
        floor = math.floor(along / size)
        for share in sorted(SHARES_IN_CELL, key=lambda share: abs((floor + share) * size - along)):
            moved = kept + ((floor + share) * size - along) * axis
            if keep(moved):
                kept = moved
                break
    return kept


def _block_mesh(box: Box, cell: float, ground: bool, one_patch: str | None = None) -> str:
    """The background block. With `one_patch`, every face of it is that one patch."""
    corners = np.array([box.point(fa, fs, fu) for fu in (0, 1) for fa, fs in ((0, 0), (1, 0), (1, 1), (0, 1))])
    cells = _counts(box, cell)
    faces = _faces(corners)
    boundary: dict[str, Any] = {}
    if one_patch is not None:
        every = [face for listed in faces.values() for face in listed]
        boundary[one_patch] = {"type": "patch", "faces": "(" + " ".join(_value(list(f)) for f in every) + ")"}
        faces = {}
    for name, listed in faces.items():
        patch = "ground" if name == "bottom" and ground else name
        boundary[patch] = {"type": "wall" if patch == "ground" else "patch", "faces": "(" + " ".join(_value(list(f)) for f in listed) + ")"}
    text = dictionary(
        "blockMeshDict",
        {
            "scale": 1,
            "vertices": "(\n" + "\n".join(f"    {_vector(p)}" for p in corners) + "\n)",
            "blocks": f"(hex (0 1 2 3 4 5 6 7) {_value(cells)} simpleGrading (1 1 1))",
            "edges": "()",
        },
    )
    # `boundary` is a list of named dictionaries.
    lines = ["boundary", "("]
    for name, patch in boundary.items():
        lines += [f"    {name}", "    {", f"        type {patch['type']};", f"        faces {patch['faces']};", "    }"]
    lines.append(");")
    return text + "\n".join(lines) + "\n"


def _box_stl(box: Box, path: Path) -> None:
    """A closed box as a surface, for the mesher's refinement inside it."""
    corners = np.array([box.point(fa, fs, fu) for fu in (0, 1) for fa, fs in ((0, 0), (1, 0), (1, 1), (0, 1))])
    triangles = []
    for faces in _faces(corners).values():
        for a, b, c, d in faces:
            triangles += [(a, b, c), (a, c, d)]
    lines = ["solid wake"]
    for t in triangles:
        p = corners[list(t)]
        n = np.cross(p[1] - p[0], p[2] - p[0])
        n /= np.linalg.norm(n)
        lines += [f"  facet normal {n[0]:.9g} {n[1]:.9g} {n[2]:.9g}", "    outer loop"]
        lines += [f"      vertex {v[0]:.9g} {v[1]:.9g} {v[2]:.9g}" for v in p]
        lines += ["    endloop", "  endfacet"]
    lines.append("endsolid wake")
    path.write_text("\n".join(lines) + "\n")


def _snappy(names: list[str], sizes_: Sizes, inside: np.ndarray, processes: int, aim: int) -> str:
    geometry_ = {f"{name}.stl": {"type": "triSurfaceMesh", "name": name} for name in names}
    geometry_["wake.stl"] = {"type": "triSurfaceMesh", "name": "wake"}
    level = sizes_.surface_level
    refinement = {name: {"level": (level, level), "patchInfo": {"type": "wall"}} for name in names}
    return _snappy_dict(
        geometry_,
        refinement,
        names,
        {"wake": {"mode": "inside", "levels": f"((1e15 {sizes_.wake_level}))"}},
        {'"part_.*"': {"nSurfaceLayers": sizes_.layers}},
        sizes_,
        inside,
        processes,
        aim,
    )


def _snappy_dict(
    geometry_: dict[str, Any],
    refinement: dict[str, Any],
    names: list[str],
    regions: dict[str, Any],
    layers: dict[str, Any],
    sizes_: Sizes,
    inside: np.ndarray,
    processes: int,
    aim: int,
) -> str:
    level = sizes_.surface_level
    return dictionary(
        "snappyHexMeshDict",
        {
            "castellatedMesh": True,
            "snap": True,
            "addLayers": True,
            "geometry": geometry_,
            "castellatedMeshControls": {
                "maxLocalCells": max(100_000, 2 * aim // processes),
                "maxGlobalCells": 4 * aim,
                "minRefinementCells": 10,
                "maxLoadUnbalance": 0.1,
                "nCellsBetweenLevels": BETWEEN,
                "features": [{"file": f'"{name}.eMesh"', "level": level} for name in names],
                "refinementSurfaces": refinement,
                "resolveFeatureAngle": 30,
                "refinementRegions": regions,
                "locationInMesh": _vector(inside),
                "allowFreeStandingZoneFaces": True,
            },
            "snapControls": {
                "nSmoothPatch": 3,
                "tolerance": 2.0,
                "nSolveIter": 30,
                "nRelaxIter": 5,
                "nFeatureSnapIter": 10,
                "implicitFeatureSnap": False,
                "explicitFeatureSnap": True,
                "multiRegionFeatureSnap": False,
            },
            "addLayersControls": {
                "relativeSizes": True,
                "layers": layers,
                "expansionRatio": 1.2,
                "finalLayerThickness": 0.5,
                "minThickness": 0.1,
                "nGrow": 0,
                "featureAngle": 130,
                "slipFeatureAngle": 30,
                "nRelaxIter": 5,
                "nSmoothSurfaceNormals": 1,
                "nSmoothNormals": 3,
                "nSmoothThickness": 10,
                "maxFaceThicknessRatio": 0.5,
                "maxThicknessToMedialRatio": 0.3,
                "minMedialAxisAngle": 90,
                "nBufferCellsNoExtrude": 0,
                "nLayerIter": 50,
            },
            "meshQualityControls": {
                "maxNonOrtho": 65,
                "maxBoundarySkewness": 20,
                "maxInternalSkewness": 4,
                "maxConcave": 80,
                "minVol": 1e-13,
                "minTetQuality": 1e-15,
                "minArea": -1,
                "minTwist": 0.02,
                "minDeterminant": 0.001,
                "minFaceWeight": 0.05,
                "minVolRatio": 0.01,
                "minTriangleTwist": -1,
                "nSmoothScale": 4,
                "errorReduction": 0.75,
                "relaxed": {"maxNonOrtho": 75},
            },
            "mergeTolerance": 1e-6,
        },
    )


def _features(names: list[str]) -> str:
    return dictionary(
        "surfaceFeatureExtractDict",
        {
            f"{name}.stl": {
                "extractionMethod": "extractFromSurface",
                "includedAngle": 150,
                "subsetFeatures": {"nonManifoldEdges": "no", "openEdges": "yes"},
                "writeObj": "no",
            }
            for name in names
        },
    )


def _boundary(job: Job, g: Geometry, velocity: np.ndarray, k: float, omega: float, field_name: str) -> dict[str, Any]:
    """Each patch's condition of one field."""
    # The air crosses the box with yaw or pitch: it may come in by any face but the ground.
    pitched = math.hypot(g.air[1], g.air[2]) > PITCHED
    far = ["inlet", "outlet", "sides", "top"] + ([] if g.ground is not None else ["bottom"])
    free = {"U": _uniform(velocity), "k": _uniform(k), "omega": _uniform(omega)}
    # First, so that what follows wins: the constraint patches the case never names, the processor patches of a run in
    # parallel among them, take their type by their group, as in ESI's own tutorials.
    conditions: dict[str, Any] = {"#includeEtc": CONSTRAINT_TYPES}
    for patch in far:
        if field_name == "nut":
            conditions[patch] = {"type": "calculated", "value": _uniform(0.0)}
        elif pitched:
            conditions[patch] = {
                "U": {"type": "freestreamVelocity", "freestreamValue": free["U"], "value": free["U"]},
                "p": {"type": "freestreamPressure", "freestreamValue": _uniform(0.0), "value": _uniform(0.0)},
                "k": {"type": "inletOutlet", "inletValue": free["k"], "value": free["k"]},
                "omega": {"type": "inletOutlet", "inletValue": free["omega"], "value": free["omega"]},
            }[field_name]
        elif patch == "inlet":
            conditions[patch] = {"type": "zeroGradient"} if field_name == "p" else {"type": "fixedValue", "value": free[field_name]}
        elif patch == "outlet":
            if field_name == "p":
                conditions[patch] = {"type": "fixedValue", "value": _uniform(0.0)}
            else:
                back = _uniform([0.0, 0.0, 0.0]) if field_name == "U" else free[field_name]
                conditions[patch] = {"type": "inletOutlet", "inletValue": back, "value": free[field_name]}
        else:
            conditions[patch] = {"type": "slip"} if field_name == "U" else {"type": "zeroGradient"}

    walls = [PATCH_ALL] + (["ground"] if g.ground is not None else [])
    for patch in walls:
        if field_name == "U":
            moving = patch == "ground" and job.ground is not None and job.ground.moving
            # The road runs under the items the way they travel, at the air's speed along that way.
            road = (velocity @ g.a) * g.a
            conditions[patch] = {"type": "fixedValue", "value": _uniform(road)} if moving else {"type": "noSlip"}
        elif field_name == "p":
            conditions[patch] = {"type": "zeroGradient"}
        elif field_name == "k":
            conditions[patch] = {"type": "kqRWallFunction", "value": free["k"]}
        elif field_name == "omega":
            conditions[patch] = {"type": "omegaWallFunction", "value": free["omega"]}
        else:
            conditions[patch] = {"type": "nutUSpaldingWallFunction", "value": _uniform(0.0)}
    return conditions


FIELDS = {
    "U": ("volVectorField", "[0 1 -1 0 0 0 0]"),
    "p": ("volScalarField", "[0 2 -2 0 0 0 0]"),
    "k": ("volScalarField", "[0 2 -2 0 0 0 0]"),
    "omega": ("volScalarField", "[0 0 -1 0 0 0 0]"),
    "nut": ("volScalarField", "[0 2 -1 0 0 0 0]"),
}


def _field(job: Job, g: Geometry, name: str, velocity: np.ndarray, k: float, omega: float) -> str:
    kind, dimensions = FIELDS[name]
    inside = {"U": _uniform(velocity), "p": _uniform(0.0), "k": _uniform(k), "omega": _uniform(omega), "nut": _uniform(0.0)}[name]
    return dictionary(
        name,
        {"dimensions": dimensions, "internalField": inside, "boundaryField": _boundary(job, g, velocity, k, omega, name)},
        kind,
    )


def _functions(job: Job, names: list[str], patches: list[str], centre: np.ndarray, cap: int, cloud: np.ndarray) -> dict[str, Any]:
    def forces(patch: str, log: bool) -> dict[str, Any]:
        return {
            "type": "forces",
            "libs": "(forces)",
            "writeControl": "timeStep",
            "writeInterval": 1,
            "log": log,
            "patches": f"({patch})",
            "rho": "rhoInf",
            "rhoInf": job.air.density,
            "CofR": _vector(centre),
        }

    functions: dict[str, Any] = {"forces_all": forces(PATCH_ALL, True)}
    for i, patch in enumerate(patches):
        functions[f"forces_{i}"] = forces(patch, False)
    # Only the outlet is held at 0, so the free stream's pressure carries the losses of the whole box: the pressure
    # coefficient is taken from the mean at the inlet, the face the air comes in by.
    functions[FREESTREAM] = {
        "type": "surfaceFieldValue",
        "libs": "(fieldFunctionObjects)",
        "regionType": "patch",
        "name": "inlet",
        "operation": "areaAverage",
        "fields": "(p)",
        "writeFields": False,
        "writeControl": "timeStep",
        "writeInterval": 1,
        "log": False,
    }
    functions["yPlus"] = {"type": "yPlus", "libs": "(fieldFunctionObjects)", "writeControl": "writeTime"}
    functions["wallShearStress"] = {
        "type": "wallShearStress",
        "libs": "(fieldFunctionObjects)",
        "patches": f"({PATCH_ALL})",
        "writeControl": "writeTime",
    }
    functions["skin"] = {
        "type": "surfaces",
        "libs": "(sampling)",
        "writeControl": "writeTime",
        "surfaceFormat": "vtk",
        "formatOptions": {"vtk": {"format": "ascii", "legacy": True}},
        "fields": "(p wallShearStress)",
        "interpolationScheme": "cellPoint",
        "surfaces": {name: {"type": "patch", "patches": f"({patch})", "triangulate": True} for name, patch in zip(names, patches)},
    }
    # The air at the grid's points, at the last write alone. A point in no cell of the mesh is left out by the solver.
    # Not buffered, the raw writer puts one field to a file, under a header that names the columns.
    functions["air"] = {
        "type": "sets",
        "libs": "(sampling)",
        "writeControl": "writeTime",
        "fields": "(p U)",
        "interpolationScheme": "cellPoint",
        "setFormat": "raw",
        "formatOptions": {"raw": {"buffer": False, "precision": 8}},
        "sets": {"cloud": {"type": "cloud", "axis": "xyz", "points": air.cloud_text(cloud)}},
    }
    return functions


def control_dict(
    job: Job, names: list[str], patches: list[str], centre: np.ndarray, cap: int, cloud: np.ndarray, stop_now: bool = False
) -> str:
    """The run's control. With `stop_now` the solver writes at its next iteration and ends there, which is how a run
    that has settled is stopped: the solver reads this file again at each iteration."""
    return _control(_functions(job, names, patches, centre, cap, cloud), cap, stop_now)


def _control(functions: dict[str, Any], cap: int, stop_now: bool) -> str:
    return dictionary(
        "controlDict",
        {
            "application": "simpleFoam",
            "startFrom": "startTime",
            "startTime": 0,
            "stopAt": "writeNow" if stop_now else "endTime",
            "endTime": cap,
            "deltaT": 1,
            "writeControl": "timeStep",
            "writeInterval": cap,
            "purgeWrite": 0,
            "writeFormat": "binary",
            "writePrecision": 8,
            "writeCompression": "off",
            "timeFormat": "general",
            "timePrecision": 6,
            "runTimeModifiable": True,
            "functions": functions,
        },
    )


def _schemes() -> str:
    limited = "cellLimited Gauss linear 1"
    return dictionary(
        "fvSchemes",
        {
            "ddtSchemes": {"default": "steadyState"},
            "gradSchemes": {"default": "Gauss linear", "grad(U)": limited, "grad(k)": limited, "grad(omega)": limited},
            "divSchemes": {
                "default": "none",
                "div(phi,U)": "bounded Gauss linearUpwindV grad(U)",
                "div(phi,k)": "bounded Gauss upwind",
                "div(phi,omega)": "bounded Gauss upwind",
                "div((nuEff*dev2(T(grad(U)))))": "Gauss linear",
            },
            "laplacianSchemes": {"default": "Gauss linear limited corrected 0.33"},
            "interpolationSchemes": {"default": "linear"},
            "snGradSchemes": {"default": "limited corrected 0.33"},
            "wallDist": {"method": "meshWave"},
        },
    )


def _solution(by_pressure: bool = False) -> str:
    """SIMPLEC, with the velocity relaxed to 0.9. `by_pressure`, for air let in by a total pressure: plain SIMPLE, the
    pressure relaxed to 0.3 and the velocity to 0.7. There the speed at the face lowers the pressure, which draws more
    air, and under SIMPLEC a real duct's inflow doubled at each iteration until it overflowed."""
    pressure = {"solver": "GAMG", "smoother": "GaussSeidel", "tolerance": 1e-7, "relTol": 0.01}
    relaxation: dict[str, Any] = {"equations": {"U": 0.9, '"(k|omega)"': 0.7}}
    if by_pressure:
        relaxation = {"fields": {"p": 0.3}, "equations": {"U": 0.7, '"(k|omega)"': 0.7}}
    return dictionary(
        "fvSolution",
        {
            "solvers": {
                "p": pressure,
                "Phi": pressure,
                '"(U|k|omega)"': {"solver": "smoothSolver", "smoother": "symGaussSeidel", "tolerance": 1e-8, "relTol": 0.1, "nSweeps": 1},
            },
            "SIMPLE": {"nNonOrthogonalCorrectors": 0, "consistent": "no" if by_pressure else "yes"},
            "potentialFlow": {"nNonOrthogonalCorrectors": 10},
            "relaxationFactors": relaxation,
        },
    )


def _inside(g: Geometry, box: Box, cell: float) -> np.ndarray:
    """A point in the air the mesher keeps the cells round: ahead of the items, halfway to the inlet, off every face of
    the background's cells (it moves less than a cell, in free air)."""
    return _in_cell(box, cell, box.point(AHEAD * g.length * 0.5 / box.lengths[0], 0.5, 0.5))


def write(
    job: Job,
    surfaces: surface.Surfaces,
    solver: Solver,
    work: Path,
    regions: Mapping[str, np.ndarray] | None = None,
    meets: Sequence[Any] = (),
) -> Case:
    """Writes the case into `work` and answers it with its steps. A through study takes the body's `regions`, and of
    several parts, the faces where they meet (`join.Meet`)."""
    if job.through:
        if regions is None:
            raise ValueError("a through study's case needs the body's regions")
        return _write_through(job, surfaces[0], regions, solver, work, tuple(meets))
    g, sized = _settled(job, surfaces)
    box = air_box(g)
    processes = max(1, min(job.threads, physical_cores()))
    names = surface.safe_names([x.id for x in surfaces])
    patches = [f'"{name}(_{name})?"' for name in names]
    cap = CAPS[job.mesh]

    speed = job.wind.speed_ms
    velocity = speed * np.asarray(job.wind.direction, dtype=float)
    k = 1.5 * (INTENSITY * speed) ** 2
    omega = k / (VISCOSITY_RATIO * job.air.viscosity)

    middle = (g.low + g.high) / 2
    if g.ground is not None:
        middle[2] = g.ground
    centre = middle[0] * g.a + middle[1] * g.s + middle[2] * g.u

    for folder in ("system", "constant/triSurface", "0.orig"):
        (work / folder).mkdir(parents=True, exist_ok=True)
    for name, made in zip(names, surfaces):
        # One file to an item, whose one solid has the item's safe name: its patch is that name, or that name twice.
        surface.write_stl((made,), work / "constant" / "triSurface" / f"{name}.stl", [name])
    _box_stl(wake_box(g), work / "constant" / "triSurface" / "wake.stl")
    ground_mm = None if g.ground is None else g.ground * 1000
    grid = air.grid(job, surfaces, ground_mm)
    cloud = grid.points_m()[air.over_ground(grid, job, ground_mm)]

    files = {
        "system/blockMeshDict": _block_mesh(box, sized.cell, g.ground is not None),
        "system/surfaceFeatureExtractDict": _features(names),
        "system/snappyHexMeshDict": _snappy(names, sized, _inside(g, box, sized.cell), processes, AIMS[job.mesh]),
        "system/controlDict": control_dict(job, names, patches, centre, cap, cloud),
        "system/fvSchemes": _schemes(),
        "system/fvSolution": _solution(),
        "system/decomposeParDict": dictionary("decomposeParDict", {"numberOfSubdomains": processes, "method": "scotch"}),
        "constant/transportProperties": dictionary("transportProperties", {"transportModel": "Newtonian", "nu": job.air.viscosity}),
        "constant/turbulenceProperties": dictionary(
            "turbulenceProperties", {"simulationType": "RAS", "RAS": {"RASModel": "kOmegaSST", "turbulence": "on", "printCoeffs": "on"}}
        ),
    }
    for name in FIELDS:
        files[f"0.orig/{name}"] = _field(job, g, name, velocity, k, omega)
    for relative, text in files.items():
        (work / relative).write_text(text)

    return Case(work, _steps(solver, processes), processes, sized, ground_mm, centre, patches, names, cap, velocity, k, omega, grid, cloud)


def _steps(solver: Solver, processes: int) -> list[Step]:
    flags = solver.env.get("FOAM_MPIRUN_FLAGS", "").split()

    def parallel(*argv: str) -> list[str]:
        return ["mpirun", "-np", str(processes), *flags, *argv, "-parallel"] if processes > 1 else list(argv)

    steps = [Step("mesh", "blockMesh", ["blockMesh"]), Step("mesh", "surfaceFeatureExtract", ["surfaceFeatureExtract"])]
    if processes > 1:
        steps.append(Step("mesh", "decomposePar", ["decomposePar"]))
    steps += [
        Step("mesh", "snappyHexMesh", parallel("snappyHexMesh", "-overwrite")),
        Step("mesh", "checkMesh", parallel("checkMesh", "-constant")),
        Step("start", "potentialFoam", parallel("potentialFoam", "-writephi")),
        Step("solve", "simpleFoam", parallel("simpleFoam")),
    ]
    return steps


def place_fields(case: Case) -> None:
    """Puts the starting fields where the solver reads them, once the mesh is made: in each piece of a run in
    parallel."""
    source = case.folder / "0.orig"
    targets = sorted(case.folder.glob("processor*")) if case.processes > 1 else [case.folder]
    for target in targets:
        shutil.rmtree(target / "0", ignore_errors=True)
        shutil.copytree(source, target / "0")


def stop_now(case: Case, job: Job) -> None:
    """Tells the solver to write and end at its next iteration. The file is replaced whole, so it is never read half
    written."""
    path = case.folder / "system" / "controlDict"
    fresh = path.with_name("controlDict.new")
    if case.functions is not None:
        fresh.write_text(_control(case.functions, case.cap, True))
    else:
        fresh.write_text(control_dict(job, case.names, case.patches, case.centre, case.cap, case.cloud, stop_now=True))
    os.replace(fresh, path)


# The case of a study of flow through a part ---------------------------------------------------------------------------


def _volume_of(body: surface.Surface) -> float:
    """The volume a closed surface turned outward holds, m³."""
    a, b, c = (body.points[body.triangles[:, i]] for i in range(3))
    return abs(float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum())) / 6


def _area_of(body: surface.Surface) -> float:
    a, b, c = (body.points[body.triangles[:, i]] for i in range(3))
    return float(np.linalg.norm(np.cross(b - a, c - a), axis=1).sum()) / 2


def through_count(volume: float, area: float, cell: float, level: int, layers: int) -> float:
    """About how many cells the mesher makes of the air inside a body: the background, a band of cells along the skin at
    each level (no more than the whole), and the wall layers."""
    total = volume / cell**3
    for at in range(1, level + 1):
        size = cell / 2**at
        band = min(volume, area * BETWEEN * size)
        total += band * (1 / size**3 - 1 / (2 * size) ** 3)
    return total + area * layers / (cell / 2**level) ** 2


def through_sizes(job: Job, body: surface.Surface) -> Sizes:
    """The background cell that makes the aim of the mesh's size, and no larger than a share of the body's least side."""
    level, layers, aim = THROUGH_LEVELS[job.mesh], LAYERS[job.mesh], AIMS[job.mesh]
    volume, area = _volume_of(body), _area_of(body)
    extent = body.box[1] - body.box[0]
    diagonal = float(np.linalg.norm(extent))
    low, high = diagonal / 1e5, diagonal * 10
    for _ in range(100):
        middle = math.sqrt(low * high)
        if through_count(volume, area, middle, level, layers) > aim:
            low = middle
        else:
            high = middle
    cell = min(high, float(extent.min()) / ACROSS)
    return Sizes(cell, level, 0, layers, round(through_count(volume, area, cell, level, layers)))


def _ports(job: Job, body: surface.Surface, regions: Mapping[str, np.ndarray]) -> tuple[Port, ...]:
    solids = regions_names([o.name for o in job.openings])
    found = []
    for opening in job.openings:
        indices = np.asarray(regions[opening.name], dtype=np.int64)
        triangles = body.triangles[indices]
        corners = body.points[triangles]
        vectors = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]) / 2
        areas = np.linalg.norm(vectors, axis=1)
        normal = vectors.sum(axis=0)
        normal = normal / np.linalg.norm(normal) if np.linalg.norm(normal) > 0 else normal
        sides = np.sort(triangles[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), axis=1)
        edges, count = np.unique(sides, axis=0, return_counts=True)
        rim = edges[count == 1]
        perimeter = float(np.linalg.norm(body.points[rim[:, 1]] - body.points[rim[:, 0]], axis=1).sum())
        middle = (areas @ corners.mean(axis=1)) / areas.sum()
        solid = solids[opening.name]
        found.append(
            Port(opening.name, opening.kind, solid, f"{GEOMETRY}_{solid}", float(areas.sum()), normal, middle, perimeter,
                 opening.speed_ms, opening.flow_m3s, opening.pressure_pa)
        )
    return tuple(found)


def regions_names(names: Sequence[str]) -> dict[str, str]:
    from .regions import solid_names

    return solid_names(names)


def through_speed(job: Job, ports: Sequence[Port]) -> float:
    """The speed the air comes in at, about: by an inlet's speed, its flow over its area, or the speed its pressure
    over the outlets' lowest would give. The most of the inlets', and never under 0.1 m/s."""
    given = [p.pressure_pa for p in ports if p.kind == "outlet" and p.pressure_pa is not None]
    lowest = min(given) if given else 0.0
    speeds = []
    for port in ports:
        if port.kind != "inlet":
            continue
        if port.speed_ms is not None:
            speeds.append(port.speed_ms)
        elif port.flow_m3s is not None:
            speeds.append(port.flow_m3s / port.area)
        elif port.pressure_pa is not None:
            speeds.append(math.sqrt(2 * max(port.pressure_pa - lowest, 0.0) / job.air.density))
    return max([0.1, *speeds])


def _through_boundary(name: str, job: Job, ports: Sequence[Port], wall: str, k: float, omega: float) -> dict[str, Any]:
    """Each patch's condition of one field: the block's faces (which keep no face), the wall, and each opening."""
    density = job.air.density
    still = _uniform([0.0, 0.0, 0.0])
    conditions: dict[str, Any] = {"#includeEtc": CONSTRAINT_TYPES}
    conditions[OUTSIDE] = {"type": "calculated", "value": _uniform(0.0)} if name == "nut" else {"type": "zeroGradient"}
    conditions[wall] = {
        "U": {"type": "noSlip"},
        "p": {"type": "zeroGradient"},
        "k": {"type": "kqRWallFunction", "value": _uniform(k)},
        "omega": {"type": "omegaWallFunction", "value": _uniform(omega)},
        "nut": {"type": "nutUSpaldingWallFunction", "value": _uniform(0.0)},
    }[name]
    for port in ports:
        inlet = port.kind == "inlet"
        if name == "U":
            if inlet and port.speed_ms is not None:
                condition = {"type": "fixedValue", "value": _uniform(-port.normal * port.speed_ms)}
            elif port.flow_m3s is not None:
                # Positive into the air at an inlet, out of it at an outlet, as the job gives it.
                kind = "flowRateInletVelocity" if inlet else "flowRateOutletVelocity"
                condition = {"type": kind, "volumetricFlowRate": port.flow_m3s}
                if inlet:
                    condition["extrapolateProfile"] = False
                condition["value"] = still
            else:
                # By a pressure: out as it comes, and back in by the part of the velocity along the normal.
                condition = {"type": "pressureInletOutletVelocity", "value": still}
        elif name == "p":
            if port.pressure_pa is None:
                condition = {"type": "zeroGradient"}
            elif inlet:
                total = _uniform(port.pressure_pa / density)
                condition = {"type": "totalPressure", "p0": total, "value": total}
            else:
                condition = {"type": "fixedValue", "value": _uniform(port.pressure_pa / density)}
        elif name == "nut":
            condition = {"type": "calculated", "value": _uniform(0.0)}
        else:
            value = _uniform(k if name == "k" else omega)
            condition = {"type": "inletOutlet", "inletValue": value, "value": value}
        conditions[port.patch] = condition
    return conditions


def _through_field(name: str, job: Job, ports: Sequence[Port], wall: str, k: float, omega: float) -> str:
    kind, dimensions = FIELDS[name]
    inside = {"U": _uniform([0.0, 0.0, 0.0]), "p": _uniform(0.0), "k": _uniform(k), "omega": _uniform(omega), "nut": _uniform(0.0)}[name]
    return dictionary(
        name, {"dimensions": dimensions, "internalField": inside, "boundaryField": _through_boundary(name, job, ports, wall, k, omega)}, kind
    )


def meet_file(k: int) -> str:
    return f"meet_{k}.stl"


def _through_functions(job: Job, skin: str, wall: str, ports: Sequence[Port], cloud: np.ndarray, meets: int = 0) -> dict[str, Any]:
    def across(k: int, operation: str, fields: str) -> dict[str, Any]:
        """Of the face where two parts meet, which is inside the air: the air sampled on its triangles, which face
        from the first part into the second, in the cells they cross."""
        return {
            "type": "surfaceFieldValue",
            "libs": "(fieldFunctionObjects)",
            "regionType": "sampledSurface",
            "name": f"meet_{k}",
            "sampledSurfaceDict": {"type": "meshedSurface", "surface": meet_file(k), "source": "cells", "interpolate": True},
            "operation": operation,
            "fields": fields,
            "writeFields": False,
            "writeControl": "timeStep",
            "writeInterval": 1,
            "log": False,
        }

    def on(port: Port, operation: str, fields: str) -> dict[str, Any]:
        return {
            "type": "surfaceFieldValue",
            "libs": "(fieldFunctionObjects)",
            "regionType": "patch",
            "name": port.patch,
            "operation": operation,
            "fields": fields,
            "writeFields": False,
            "writeControl": "timeStep",
            "writeInterval": 1,
            "log": True,
        }

    surfaces = {"type": "surfaces", "libs": "(sampling)", "writeControl": "writeTime", "surfaceFormat": "vtk",
                "formatOptions": {"vtk": {"format": "ascii", "legacy": True}}, "interpolationScheme": "cellPoint"}
    # The total pressure, made at each iteration before it is averaged on the openings. With rhoInf 1 it stays the
    # solver's pressure over density, as p is.
    functions: dict[str, Any] = {
        TOTAL: {"type": "pressure", "libs": "(fieldFunctionObjects)", "mode": "total", "rho": "rhoInf", "rhoInf": 1,
                "result": TOTAL, "executeControl": "timeStep", "executeInterval": 1, "writeControl": "writeTime"},
    }
    for i, port in enumerate(ports):
        functions[f"flow_{i}"] = on(port, "sum", "(phi)")
        functions[f"pressure_{i}"] = on(port, "areaAverage", f"(p {TOTAL})")
    for k in range(meets):
        functions[f"meet_flow_{k}"] = across(k, "areaNormalIntegrate", "(U)")
        functions[f"meet_pressure_{k}"] = across(k, "areaAverage", f"(p {TOTAL})")
    functions["yPlus"] = {"type": "yPlus", "libs": "(fieldFunctionObjects)", "writeControl": "writeTime"}
    functions["wallShearStress"] = {"type": "wallShearStress", "libs": "(fieldFunctionObjects)", "patches": f"({wall})", "writeControl": "writeTime"}
    functions["skin"] = {**surfaces, "fields": "(p wallShearStress)", "surfaces": {skin: {"type": "patch", "patches": f"({wall})", "triangulate": True}}}
    functions["openings"] = {
        **surfaces,
        "fields": "(p U)",
        "surfaces": {port.solid: {"type": "patch", "patches": f"({port.patch})", "triangulate": True} for port in ports},
    }
    functions["air"] = {
        "type": "sets",
        "libs": "(sampling)",
        "writeControl": "writeTime",
        "fields": "(p U)",
        "interpolationScheme": "cellPoint",
        "setFormat": "raw",
        "formatOptions": {"raw": {"buffer": False, "precision": 8}},
        "sets": {"cloud": {"type": "cloud", "axis": "xyz", "points": air.cloud_text(cloud)}},
    }
    return functions


def _write_through(
    job: Job, body: surface.Surface, regions: Mapping[str, np.ndarray], solver: Solver, work: Path, meets: tuple[Any, ...] = ()
) -> Case:
    from . import inside

    sized = through_sizes(job, body)
    processes = max(1, min(job.threads, physical_cores()))
    names = surface.safe_names([body.id])
    ports = _ports(job, body, regions)
    wall_solid = "wall"
    wall = f"{GEOMETRY}_{wall_solid}"
    cap = CAPS[job.mesh]
    speed = through_speed(job, ports)
    k = 1.5 * (THROUGH_INTENSITY * speed) ** 2
    omega = k / (VISCOSITY_RATIO * job.air.viscosity)

    extent = body.box[1] - body.box[0]
    low, high = body.box[0] - GROW * extent, body.box[1] + GROW * extent
    axes = np.eye(3)
    box = Box(low.copy(), axes[0], axes[1], axes[2], tuple(float(v) for v in high - low))
    first = next(o.name for o in job.openings if o.kind == "inlet")
    kept = _in_cell(box, sized.cell, np.array(inside.point(body, regions, first)), lambda moved: inside.contains(body, moved))

    for folder in ("system", "constant/triSurface", "0.orig"):
        (work / folder).mkdir(parents=True, exist_ok=True)
    from .regions import wall as wall_of

    solids = {wall_solid: wall_of(body, regions), **{port.solid: regions[port.name] for port in ports}}
    surface.write_stl((body,), work / "constant" / "triSurface" / f"{GEOMETRY}.stl", regions=solids)
    for k, meet in enumerate(meets):
        surface.write_stl((meet,), work / "constant" / "triSurface" / meet_file(k), names=[f"meet_{k}"])
    grid = air.body_grid(job, (body,))
    cloud = grid.points_m()
    functions = _through_functions(job, names[0], wall, ports, cloud, len(meets))
    level = sized.surface_level
    refinement = {
        GEOMETRY: {
            "level": (level, level),
            "patchInfo": {"type": "wall"},
            "regions": {port.solid: {"level": (level, level), "patchInfo": {"type": "patch"}} for port in ports},
        }
    }
    snappy = _snappy_dict(
        {f"{GEOMETRY}.stl": {"type": "triSurfaceMesh", "name": GEOMETRY}},
        refinement,
        [GEOMETRY],
        {},
        {wall: {"nSurfaceLayers": sized.layers}},
        sized,
        kept,
        processes,
        AIMS[job.mesh],
    )
    files = {
        "system/blockMeshDict": _block_mesh(box, sized.cell, False, one_patch=OUTSIDE),
        "system/surfaceFeatureExtractDict": _features([GEOMETRY]),
        "system/snappyHexMeshDict": snappy,
        "system/controlDict": _control(functions, cap, False),
        "system/fvSchemes": _schemes(),
        "system/fvSolution": _solution(by_pressure=any(p.kind == "inlet" and p.pressure_pa is not None for p in ports)),
        "system/decomposeParDict": dictionary("decomposeParDict", {"numberOfSubdomains": processes, "method": "scotch"}),
        "constant/transportProperties": dictionary("transportProperties", {"transportModel": "Newtonian", "nu": job.air.viscosity}),
        "constant/turbulenceProperties": dictionary(
            "turbulenceProperties", {"simulationType": "RAS", "RAS": {"RASModel": "kOmegaSST", "turbulence": "on", "printCoeffs": "on"}}
        ),
    }
    for name in FIELDS:
        files[f"0.orig/{name}"] = _through_field(name, job, ports, wall, k, omega)
    for relative, text in files.items():
        (work / relative).write_text(text)
    return Case(
        work, _steps(solver, processes), processes, sized, None, (body.box[0] + body.box[1]) / 2, [wall], names, cap,
        np.zeros(3), k, omega, grid, cloud, ports=ports, wall=wall, speed=speed, functions=functions, meets=meets,
    )
