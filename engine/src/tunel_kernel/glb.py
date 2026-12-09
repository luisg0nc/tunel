"""What the app's scene draws of a solve: ``flow.glb`` and its ref map, ``friction.glb`` and ``lines.glb``.

``flow.glb`` and ``friction.glb`` have one node to an item, named by its id: the item's skin as the mesher made it
(made coarser where it is large, `MOST_VERTICES`), coloured by pressure coefficient and by wall shear. ``lines.glb`` has
the skin of every item in one node, `skin`, in a flat grey, and the flow lines in another, `lines`, coloured by speed.
The three share one vertex order, which ``probe.bin`` follows. Millimetres, Z up, in the first item's frame. The colours
are values, so every material is unlit: a shade would read as another value.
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
GREY = "#8a8a8a"
#: The share of the skin's wall shear values the friction's ramp ends at: one hot spot does not wash out the rest.
SHEAR_TOP = 99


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
    colours: np.ndarray | None = None
    mode: int = TRIANGLES
    material: int = 0


def _unlit(colour: Sequence[float] = (1, 1, 1)) -> dict[str, Any]:
    return {
        "pbrMetallicRoughness": {"baseColorFactor": [*map(float, colour), 1], "metallicFactor": 0, "roughnessFactor": 1},
        "extensions": {"KHR_materials_unlit": {}},
        "doubleSided": True,
    }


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
        accessor["type"] = "VEC3" if values.ndim == 2 else "SCALAR"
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
            if node.colours is not None:
                attributes["COLOR_0"] = add(np.asarray(linear(node.colours), dtype="<f4"), _VERTICES)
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
        "extensionsUsed": ["KHR_materials_unlit"],
        "scene": 0,
        "scenes": [{"nodes": list(range(len(written)))}],
        "nodes": written,
        "materials": list(materials),
    }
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
    skins: Sequence[Skin], traced: Sequence[np.ndarray], speeds: Sequence[np.ndarray], speed_max: float, ramp: Sequence[str], out: Path
) -> None:
    """Writes `lines.glb`: the skins in grey as one node, `skin`, and the flow lines as another, `lines`."""
    offsets = np.cumsum([0] + [len(s.points) for s in skins])
    skin = _Node(
        "skin",
        np.concatenate([s.points for s in skins]) if skins else None,
        np.concatenate([s.triangles + offset for s, offset in zip(skins, offsets)]) if skins else None,
        material=0,
    )
    points, segments, values = [], [], []
    at = 0
    for line, speed in zip(traced, speeds):
        points.append(line)
        values.append(speed)
        segments.append(np.column_stack([np.arange(at, at + len(line) - 1), np.arange(at + 1, at + len(line))]))
        at += len(line)
    drawn = _Node("lines", mode=LINES, material=1)
    if points:
        drawn = _Node("lines", np.concatenate(points), np.concatenate(segments), colours(np.concatenate(values), 0.0, speed_max, ramp), LINES, 1)
    grey = linear(np.array([int(GREY[i : i + 2], 16) / 255 for i in (1, 3, 5)]))
    (out / "lines.glb").write_bytes(_glb([skin, drawn], [_unlit(grey), _unlit()]))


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
