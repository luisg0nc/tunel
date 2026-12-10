"""What the app's scene draws of a solve: ``flow.glb`` and its ref map, ``friction.glb`` and ``lines.glb``.

``flow.glb`` and ``friction.glb`` have one node to an item, named by its id: the item's skin as the mesher made it
(made coarser where it is large, `MOST_VERTICES`), coloured by pressure coefficient and by wall shear. Their colours are
values, so their material is unlit: a shade would read as another value.

``lines.glb`` has the skin of every item in one node, `skin`, its sharp edges and open rims in another, `edges`, and
the flow lines in a third, `lines`, coloured by speed (`line_colours`). Its skin's colour means nothing, so it is lit, to
show its shape: a solid grey round a thing in the wind, and a faint wall, seen through, round air through a part, whose
lines are inside it. Round a thing in the wind a line fades with its distance from the skin (`fade`), so the air near the
body is what is seen. The skins of the three files share one vertex order, which ``probe.bin`` follows. Millimetres, Z
up, in the first item's frame.
"""

import json
import struct
from collections.abc import Sequence
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

import numpy as np

_FLOAT, _UINT = 5126, 5125
_VERTICES, _INDICES = 34962, 34963
TRIANGLES, LINES = 4, 1
#: The most skin vertices of a study, all items together: what keeps `out` small whatever the mesher made.
MOST_VERTICES = 40_000
#: The fewest an item is brought down to.
FEWEST_VERTICES = 500
#: The skin of `lines.glb`: a light grey, lit; round air through a part only this much of it is seen, the rest through it.
GREY = "#aeb4b8"
WALL_ALPHA = 0.16
#: Its edges: where the skin turns by more than `EDGE_DEGREES`, in runs at least `EDGE_SHORTEST` of its size long. Round a
#: thing in the wind dark on the light skin; on a wall seen through, a mid grey that reads on both of the window's grounds.
EDGE_INK = "#2e3539"
WALL_EDGE = "#7d878d"
EDGE_DEGREES = 50.0
EDGE_SHORTEST = 0.03
#: The share of the skin's size the edges are drawn out from it by, so that its faces do not hide them.
EDGE_LIFT = 0.002
#: The share of the skin's wall shear values the friction's ramp ends at: one hot spot does not wash out the rest.
SHEAR_TOP = 99
#: The colours of the lines round a thing in the wind: speed against the wind's, slower in blues, as fast in a grey that
#: reads on both of the window's grounds, faster in oranges. Each is a share of the way from 0 to the wind's speed, or from
#: it to the top of the ramp.
SLOWER = (("#1f4fa3", 0.0), ("#3d7cc9", 0.5))
AS_FAST = "#7f898f"
FASTER = (("#ec8f4e", 0.5), ("#c8321e", 1.0))
#: The top of that ramp, as a share of the wind's speed: at least `TOP_LEAST`, the fastest air if it is more, at most `TOP_MOST`.
TOP_LEAST, TOP_MOST = 1.25, 2.0
#: Of air through a part, which has no wind: the speed from 0 to the fastest, in colours as far apart as each other.
THROUGH_RAMP = ("#2a4c9c", "#2f8db8", "#3aa98a", "#e2b42c", "#d6452a")
#: How a line round a thing in the wind fades: whole within `NEAR_L` L of the skin, to `FAINTEST` at `FAR_L` L and beyond.
NEAR_L, FAR_L, FAINTEST = 0.08, 0.45, 0.25
#: The most skin points a line's distance is measured to: enough for the shape at the scale a line fades over.
FADE_POINTS = 4000


@dataclass(frozen=True, eq=False)
class Skin:
    """One item's skin: points in mm, triangles, and at each point the pressure coefficient, the solver's kinematic
    pressure and the wall shear stress in Pa (NaN where the solver wrote none)."""

    id: str
    points: np.ndarray
    triangles: np.ndarray
    cp: np.ndarray
    shear: np.ndarray | None = None


def at_points(points: np.ndarray, triangles: np.ndarray, per_triangle: np.ndarray) -> np.ndarray:
    """A value of each triangle as a value of each point: the mean of the triangles round it, weighed by their area."""
    a, b, c = (points[triangles[:, i]] for i in range(3))
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2
    total = np.zeros(len(points))
    weight = np.zeros(len(points))
    for i in range(3):
        np.add.at(total, triangles[:, i], per_triangle * area)
        np.add.at(weight, triangles[:, i], area)
    return np.divide(total, weight, out=np.zeros_like(total), where=weight > 0)


def colours(values: np.ndarray, low: float, high: float, ramp: Sequence[str]) -> np.ndarray:
    """Each value's colour on the ramp, from `low` to `high`, in sRGB from 0 to 1. A value that is not finite takes the
    ramp's first colour."""
    stops = np.array([[int(colour[i : i + 2], 16) / 255 for i in (1, 3, 5)] for colour in ramp])
    span = high - low
    values = np.nan_to_num(np.asarray(values, dtype=float), nan=low, posinf=high, neginf=low)
    share = np.clip((values - low) / span, 0, 1) if span > 0 else np.zeros_like(values)
    places = np.linspace(0, 1, len(stops))
    return np.column_stack([np.interp(share, places, stops[:, k]) for k in range(3)])


def line_colours(speed_max: float, wind_ms: float | None) -> dict[str, Any]:
    """What the lines are coloured by: `top_ms`, the speed at the ramp's top, and `ramp`, its stops from 0 m/s at 0 to
    `top_ms` at 1, each `{"at", "colour"}`. Round a thing in the wind (`wind_ms`) the ramp is speed against the wind's,
    which is at a stop of its own: the top is `TOP_LEAST` times the wind's speed, or the fastest air, kept under
    `TOP_MOST` times it. Of air through a part (None) it runs from 0 to the fastest air."""
    if wind_ms is None or not wind_ms > 0:
        top = speed_max if speed_max > 0 else 1.0
        last = len(THROUGH_RAMP) - 1
        return {"top_ms": round(top, 6), "ramp": [{"at": round(i / last, 6), "colour": c} for i, c in enumerate(THROUGH_RAMP)]}
    top = min(max(speed_max, TOP_LEAST * wind_ms), TOP_MOST * wind_ms)
    wind = wind_ms / top
    stops = [(c, share * wind) for c, share in SLOWER] + [(AS_FAST, wind)] + [(c, wind + share * (1 - wind)) for c, share in FASTER]
    return {"top_ms": round(top, 6), "ramp": [{"at": round(at, 6), "colour": c} for c, at in stops]}


def colours_at(values: np.ndarray, top: float, ramp: Sequence[dict[str, Any]]) -> np.ndarray:
    """Each value's colour on a ramp of stops (`line_colours`) from 0 to `top`, in sRGB from 0 to 1."""
    stops = np.array([[int(stop["colour"][i : i + 2], 16) / 255 for i in (1, 3, 5)] for stop in ramp])
    places = np.array([stop["at"] for stop in ramp], dtype=float)
    share = np.clip(np.nan_to_num(np.asarray(values, dtype=float)) / top, 0, 1) if top > 0 else np.zeros(len(values))
    return np.column_stack([np.interp(share, places, stops[:, k]) for k in range(3)])


def fade(points: np.ndarray, skins: Sequence["Skin"], length: float) -> np.ndarray:
    """How much of each point of a line is seen, from `FAINTEST` to 1, by its distance from the nearest skin (mm): whole
    within `NEAR_L` L, faint from `FAR_L` L, smooth between."""
    skin = np.concatenate([s.points for s in skins]) if skins else np.zeros((0, 3))
    if not len(points) or not len(skin) or not length > 0:
        return np.ones(len(points))
    skin = skin[:: max(1, len(skin) // FADE_POINTS)]
    nearest = np.empty(len(points))
    for start in range(0, len(points), 2048):
        part = points[start : start + 2048]
        nearest[start : start + len(part)] = np.sqrt(((part[:, None, :] - skin[None, :, :]) ** 2).sum(axis=2).min(axis=1))
    t = np.clip((nearest / length - NEAR_L) / (FAR_L - NEAR_L), 0, 1)
    smooth = t * t * (3 - 2 * t)
    return 1 - (1 - FAINTEST) * smooth


def normals(points: np.ndarray, triangles: np.ndarray) -> np.ndarray:
    """Each point's normal, the mean of its triangles' weighed by their area: what a lit skin is shaded by."""
    a, b, c = (points[triangles[:, i]] for i in range(3))
    faces = np.cross(b - a, c - a)
    total = np.zeros_like(points, dtype=float)
    for i in range(3):
        np.add.at(total, triangles[:, i], faces)
    size = np.linalg.norm(total, axis=1)
    return np.divide(total, size[:, None], out=np.tile([0.0, 0.0, 1.0], (len(points), 1)), where=size[:, None] > 0)


def edges(points: np.ndarray, triangles: np.ndarray, degrees: float = EDGE_DEGREES, shortest: float = EDGE_SHORTEST) -> np.ndarray:
    """The edges that show a skin's shape, as pairs of point indices: where its two triangles turn by more than
    `degrees`, in runs that join at their ends, each at least `shortest` of the skin's size long. An edge of one triangle
    or of more than two is none: a skin made coarser has them where its triangles were merged, not where it has a rim."""
    none = np.zeros((0, 2), dtype=np.int64)
    if not len(triangles):
        return none
    found = _sharp(points, triangles, degrees)
    if not len(found) or shortest <= 0:
        return found
    # The runs: the edges that share a point, joined.
    parent = np.arange(len(points))

    def root(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = int(parent[i])
        return i

    for a, b in found:
        ra, rb = root(int(a)), root(int(b))
        if ra != rb:
            parent[ra] = rb
    runs = np.array([root(int(a)) for a in found[:, 0]])
    length = np.linalg.norm(points[found[:, 0]] - points[found[:, 1]], axis=1)
    total = np.zeros(len(points))
    np.add.at(total, runs, length)
    kept = total[runs] >= shortest * float(np.linalg.norm(np.ptp(points, axis=0)))
    return found[kept] if kept.any() else none


def _sharp(points: np.ndarray, triangles: np.ndarray, degrees: float) -> np.ndarray:
    """The edges of two triangles that turn by more than `degrees`."""
    a, b, c = (points[triangles[:, i]] for i in range(3))
    faces = np.cross(b - a, c - a)
    size = np.linalg.norm(faces, axis=1)
    unit = np.divide(faces, size[:, None], out=np.zeros_like(faces), where=size[:, None] > 0)
    pairs = np.concatenate([triangles[:, [0, 1]], triangles[:, [1, 2]], triangles[:, [2, 0]]])
    owner = np.tile(np.arange(len(triangles)), 3)
    pairs = np.sort(pairs, axis=1)
    order = np.lexsort((pairs[:, 1], pairs[:, 0]))
    pairs, owner = pairs[order], owner[order]
    starts = np.flatnonzero(np.r_[True, (np.diff(pairs, axis=0) != 0).any(axis=1)])
    counts = np.diff(np.r_[starts, len(pairs)])
    two = starts[counts == 2]
    turn = np.einsum("ij,ij->i", unit[owner[two]], unit[owner[two + 1]])
    return pairs[two[turn < np.cos(np.radians(degrees))]]


def linear(srgb: np.ndarray) -> np.ndarray:
    """A glTF colour is linear light, and the screen turns it back: so what is seen is the sRGB colour given."""
    srgb = np.asarray(srgb, dtype=float)
    return np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)


# Fewer vertices -------------------------------------------------------------------------------------------------------


def _clustered(skin: Skin, most: int) -> Skin:
    """The skin with nearby vertices merged on a grid of cubes, as fine as leaves at most `most` vertices. Each value is
    the mean of the vertices merged."""
    if len(skin.points) <= most:
        return skin
    extent = float(np.ptp(skin.points, axis=0).max()) or 1.0
    size = extent / np.sqrt(most)
    while True:
        cells = np.floor((skin.points - skin.points.min(axis=0)) / size).astype(np.int64)
        span = cells.max(axis=0) + 1
        keys = (cells[:, 0] * span[1] + cells[:, 1]) * span[2] + cells[:, 2]
        _, inverse, counts = np.unique(keys, return_inverse=True, return_counts=True)
        inverse = inverse.reshape(-1)
        if len(counts) <= most:
            break
        size *= 1.2

    def mean(values: np.ndarray | None) -> np.ndarray | None:
        if values is None:
            return None
        values = np.asarray(values, dtype=float)
        total = np.zeros((len(counts),) + values.shape[1:])
        np.add.at(total, inverse, values)
        return total / counts.reshape((-1,) + (1,) * (values.ndim - 1))

    triangles = inverse[skin.triangles]
    whole = (triangles[:, 0] != triangles[:, 1]) & (triangles[:, 1] != triangles[:, 2]) & (triangles[:, 0] != triangles[:, 2])
    triangles = triangles[whole]
    if len(triangles):
        _, first = np.unique(np.sort(triangles, axis=1), axis=0, return_index=True)
        triangles = triangles[np.sort(first)]
    return replace(skin, points=mean(skin.points), triangles=triangles, cp=mean(skin.cp), shear=mean(skin.shear))


def coarser(skins: Sequence[Skin], most: int = MOST_VERTICES) -> list[Skin]:
    """The skins brought under `most` vertices in all, each item by its share of them."""
    total = sum(len(skin.points) for skin in skins)
    if total <= most:
        return list(skins)
    return [_clustered(skin, max(FEWEST_VERTICES, int(most * len(skin.points) / total))) for skin in skins]


# The file -------------------------------------------------------------------------------------------------------------


@dataclass
class _Node:
    name: str
    points: np.ndarray | None = None
    indices: np.ndarray | None = None
    #: sRGB, 3 to a point, or 4 with how much of it is seen.
    colours: np.ndarray | None = None
    mode: int = TRIANGLES
    material: int = 0
    normals: np.ndarray | None = None


def _unlit(colour: Sequence[float] = (1, 1, 1), alpha: float | None = None) -> dict[str, Any]:
    """A material drawn as its colours are; with `alpha`, blended, its vertices' own alpha times this."""
    material: dict[str, Any] = {
        "pbrMetallicRoughness": {"baseColorFactor": [*map(float, colour), 1.0 if alpha is None else float(alpha)], "metallicFactor": 0, "roughnessFactor": 1},
        "extensions": {"KHR_materials_unlit": {}},
        "doubleSided": True,
    }
    if alpha is not None:
        material["alphaMode"] = "BLEND"
    return material


def _lit(colour: str, alpha: float | None = None) -> dict[str, Any]:
    """A matt material the scene's lights shade; with `alpha`, blended and seen through."""
    material: dict[str, Any] = {
        "pbrMetallicRoughness": {"baseColorFactor": [*map(float, linear(_rgb(colour))), 1.0 if alpha is None else float(alpha)], "metallicFactor": 0, "roughnessFactor": 0.85},
        "doubleSided": True,
    }
    if alpha is not None:
        material["alphaMode"] = "BLEND"
    return material


def _rgb(colour: str) -> np.ndarray:
    return np.array([int(colour[i : i + 2], 16) / 255 for i in (1, 3, 5)])


def _chunk(kind: bytes, data: bytes, fill: bytes) -> bytes:
    data += fill * (-len(data) % 4)
    return struct.pack("<I4s", len(data), kind) + data


def _glb(nodes: Sequence[_Node], materials: Sequence[dict[str, Any]]) -> bytes:
    binary = bytearray()
    views: list[dict[str, Any]] = []
    accessors: list[dict[str, Any]] = []

    def add(values: np.ndarray, target: int, bounds: bool = False) -> int:
        data = values.tobytes()
        views.append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(data), "target": target})
        binary.extend(data)
        binary.extend(b"\0" * (-len(binary) % 4))
        accessor: dict[str, Any] = {"bufferView": len(views) - 1, "count": len(values)}
        accessor["componentType"] = _FLOAT if values.dtype.kind == "f" else _UINT
        accessor["type"] = f"VEC{values.shape[1]}" if values.ndim == 2 else "SCALAR"
        if bounds:
            accessor["min"], accessor["max"] = values.min(axis=0).tolist(), values.max(axis=0).tolist()
        accessors.append(accessor)
        return len(accessors) - 1

    meshes = []
    written = []
    for node in nodes:
        entry: dict[str, Any] = {"name": node.name}
        # A node with nothing to draw has no mesh: glTF has no empty accessor.
        if node.points is not None and len(node.points) and node.indices is not None and len(node.indices):
            attributes = {"POSITION": add(np.asarray(node.points, dtype="<f4"), _VERTICES, bounds=True)}
            if node.normals is not None:
                attributes["NORMAL"] = add(np.asarray(node.normals, dtype="<f4"), _VERTICES)
            if node.colours is not None:
                colours_ = np.asarray(node.colours, dtype=float)
                # glTF's colours are linear light; how much of a point is seen is not a colour, and stays as it is.
                rgb = linear(colours_[:, :3])
                drawn = np.column_stack([rgb, colours_[:, 3]]) if colours_.shape[1] == 4 else rgb
                attributes["COLOR_0"] = add(np.asarray(drawn, dtype="<f4"), _VERTICES)
            primitive = {
                "attributes": attributes,
                "indices": add(np.asarray(node.indices, dtype="<u4").reshape(-1), _INDICES),
                "material": node.material,
                "mode": node.mode,
            }
            meshes.append({"primitives": [primitive]})
            entry["mesh"] = len(meshes) - 1
        written.append(entry)
    document: dict[str, Any] = {
        "asset": {"version": "2.0", "generator": "tunel"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(written)))}],
        "nodes": written,
        "materials": list(materials),
    }
    if any("KHR_materials_unlit" in m.get("extensions", {}) for m in materials):
        document["extensionsUsed"] = ["KHR_materials_unlit"]
    if meshes:
        document.update(meshes=meshes, accessors=accessors, bufferViews=views, buffers=[{"byteLength": len(binary)}])
    chunks = _chunk(b"JSON", json.dumps(document, separators=(",", ":"), allow_nan=False).encode(), b" ")
    if meshes:
        chunks += _chunk(b"BIN\0", bytes(binary), b"\0")
    return struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks


def _skin_nodes(skins: Sequence[Skin], values: Sequence[np.ndarray], low: float, high: float, ramp: Sequence[str]) -> list[_Node]:
    return [_Node(skin.id, skin.points, skin.triangles, colours(v, low, high, ramp)) for skin, v in zip(skins, values)]


def write(skins: Sequence[Skin], low: float, high: float, ramp: Sequence[str], out: Path) -> None:
    """Writes `flow.glb` and `flow.refs.json` into `out`: the skins coloured by their pressure (a coefficient, or Pa of a
    through study), `low` to `high`."""
    (out / "flow.glb").write_bytes(_glb(_skin_nodes(skins, [s.cp for s in skins], low, high, ramp), [_unlit()]))
    refs = {"format": 1, "nodes": {skin.id: skin.id for skin in skins}, "ranges": []}
    (out / "flow.refs.json").write_text(json.dumps(refs))


def shear_top(skins: Sequence[Skin]) -> float:
    """The wall shear stress the friction's ramp ends at, Pa: the `SHEAR_TOP` percentile of the skin's, or 0 where the
    solver wrote none."""
    values = np.concatenate([np.asarray(s.shear, dtype=float) for s in skins if s.shear is not None] or [np.zeros(0)])
    values = values[np.isfinite(values)]
    return float(np.percentile(values, SHEAR_TOP)) if len(values) else 0.0


def write_friction(skins: Sequence[Skin], ramp: Sequence[str], out: Path) -> float:
    """Writes `friction.glb`: the skins as `flow.glb` has them, coloured by wall shear stress from 0 to `shear_top`.
    Answers that top."""
    top = shear_top(skins)
    shears = [s.shear if s.shear is not None else np.full(len(s.points), np.nan) for s in skins]
    (out / "friction.glb").write_bytes(_glb(_skin_nodes(skins, shears, 0.0, top, ramp), [_unlit()]))
    return top


def write_lines(
    skins: Sequence[Skin],
    traced: Sequence[np.ndarray],
    speeds: Sequence[np.ndarray],
    coloured: dict[str, Any],
    out: Path,
    *,
    through: bool = False,
    length: float = 0.0,
) -> None:
    """Writes `lines.glb`: the skins as one node, `skin`, lit, with normals; their edges as another, `edges`; and the
    flow lines as a third, `lines`, coloured by speed as `coloured` says (`line_colours`). Round a thing in the wind the
    skin is solid and each line fades with its distance from it (`fade`, over `length`, the items' L); of air
    `through` a part the skin is a faint wall and the lines are whole."""
    offsets = np.cumsum([0] + [len(s.points) for s in skins])
    points = np.concatenate([s.points for s in skins]) if skins else np.zeros((0, 3))
    triangles = np.concatenate([s.triangles + offset for s, offset in zip(skins, offsets)]) if skins else np.zeros((0, 3), dtype=np.int64)
    skin = _Node("skin", points if len(points) else None, triangles if len(triangles) else None, material=0)
    rims = _Node("edges", mode=LINES, material=1)
    if len(triangles):
        skin.normals = normals(points, triangles)
        pairs = edges(points, triangles)
        if len(pairs):
            used, inverse = np.unique(pairs.reshape(-1), return_inverse=True)
            lift = EDGE_LIFT * float(np.linalg.norm(np.ptp(points, axis=0)))
            rims = _Node("edges", points[used] + skin.normals[used] * lift, inverse.reshape(-1, 2), mode=LINES, material=1)
    drawn = _Node("lines", mode=LINES, material=2)
    if len(traced):
        line_points = np.concatenate(traced)
        segments, at = [], 0
        for line in traced:
            segments.append(np.column_stack([np.arange(at, at + len(line) - 1), np.arange(at + 1, at + len(line))]))
            at += len(line)
        colours_ = colours_at(np.concatenate(speeds), coloured["top_ms"], coloured["ramp"])
        if not through:
            colours_ = np.column_stack([colours_, fade(line_points, skins, length)])
        drawn = _Node("lines", line_points, np.concatenate(segments), colours_, LINES, 2)
    if through:
        materials = [_lit(GREY, WALL_ALPHA), _unlit(linear(_rgb(WALL_EDGE))), _unlit()]
    else:
        materials = [_lit(GREY), _unlit(linear(_rgb(EDGE_INK))), _unlit(alpha=1.0)]
    (out / "lines.glb").write_bytes(_glb([skin, rims, drawn], materials))


def read_glb(path: Path) -> tuple[dict[str, Any], bytes]:
    """The JSON and the binary chunk of a `.glb`, for whoever checks one."""
    data = Path(path).read_bytes()
    magic, version, length = struct.unpack_from("<4sII", data)
    if magic != b"glTF" or version != 2 or length != len(data):
        raise ValueError(f"{path} is not a glTF 2 binary")
    size, _ = struct.unpack_from("<I4s", data, 12)
    document = json.loads(data[20 : 20 + size])
    if 20 + size >= len(data):
        return document, b""
    binary_size, _ = struct.unpack_from("<I4s", data, 20 + size)
    return document, data[28 + size : 28 + size + binary_size]
