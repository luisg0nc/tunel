"""What the app's scene draws of a solve: ``flow.glb`` and its ref map.

The ``.glb`` has one node to an item, named by its id: the item's skin as the mesher made it, coloured by pressure
coefficient. Millimetres, Z up, in the first item's frame. The colours are values, so the material is unlit: a shade
would read as another pressure.
"""

import json
import struct
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

_FLOAT, _UINT = 5126, 5125
_VERTICES, _INDICES = 34962, 34963


@dataclass(frozen=True, eq=False)
class Skin:
    """One item's skin: points in mm, triangles, and the pressure coefficient at each point."""

    id: str
    points: np.ndarray
    triangles: np.ndarray
    cp: np.ndarray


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
    """Each value's colour on the ramp, from `low` to `high`, in sRGB from 0 to 1."""
    stops = np.array([[int(colour[i : i + 2], 16) / 255 for i in (1, 3, 5)] for colour in ramp])
    span = high - low
    share = np.clip((values - low) / span, 0, 1) if span > 0 else np.zeros_like(values)
    places = np.linspace(0, 1, len(stops))
    return np.column_stack([np.interp(share, places, stops[:, k]) for k in range(3)])


def _material() -> dict[str, Any]:
    return {
        "pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 1], "metallicFactor": 0, "roughnessFactor": 1},
        "extensions": {"KHR_materials_unlit": {}},
        "doubleSided": True,
    }


def _chunk(kind: bytes, data: bytes, fill: bytes) -> bytes:
    data += fill * (-len(data) % 4)
    return struct.pack("<I4s", len(data), kind) + data


def _glb(skins: Sequence[Skin], low: float, high: float, ramp: Sequence[str]) -> bytes:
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
    for skin in skins:
        srgb = colours(skin.cp, low, high, ramp)
        # A glTF vertex colour is linear light, and the screen turns it back: so what is seen is the legend's colour.
        linear = np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)
        primitive = {
            "attributes": {"POSITION": add(skin.points.astype("<f4"), _VERTICES, bounds=True), "COLOR_0": add(linear.astype("<f4"), _VERTICES)},
            "indices": add(skin.triangles.reshape(-1).astype("<u4"), _INDICES),
            "material": 0,
        }
        meshes.append({"primitives": [primitive]})
    document = {
        "asset": {"version": "2.0", "generator": "tunel"},
        "extensionsUsed": ["KHR_materials_unlit"],
        "scene": 0,
        "scenes": [{"nodes": list(range(len(skins)))}],
        "nodes": [{"name": skin.id, "mesh": i} for i, skin in enumerate(skins)],
        "meshes": meshes,
        "materials": [_material()],
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{"byteLength": len(binary)}],
    }
    chunks = _chunk(b"JSON", json.dumps(document, separators=(",", ":"), allow_nan=False).encode(), b" ")
    chunks += _chunk(b"BIN\0", bytes(binary), b"\0")
    return struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks


def write(skins: Sequence[Skin], low: float, high: float, ramp: Sequence[str], out: Path) -> None:
    """Writes `flow.glb` and `flow.refs.json` into `out`."""
    (out / "flow.glb").write_bytes(_glb(skins, low, high, ramp))
    refs = {"format": 1, "nodes": {skin.id: skin.id for skin in skins}, "ranges": []}
    (out / "flow.refs.json").write_text(json.dumps(refs))


def read_glb(path: Path) -> tuple[dict[str, Any], bytes]:
    """The JSON and the binary chunk of a `.glb`, for whoever checks one."""
    data = Path(path).read_bytes()
    magic, version, length = struct.unpack_from("<4sII", data)
    if magic != b"glTF" or version != 2 or length != len(data):
        raise ValueError(f"{path} is not a glTF 2 binary")
    size, _ = struct.unpack_from("<I4s", data, 12)
    document = json.loads(data[20 : 20 + size])
    binary_size, _ = struct.unpack_from("<I4s", data, 20 + size)
    return document, data[28 + size : 28 + size + binary_size]
