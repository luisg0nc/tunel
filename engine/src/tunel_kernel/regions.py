"""The body of a through study in regions: the triangles of each opening, found by the faces the job names, and the rest,
the wall.

A face is matched to one face of the STEP as gmsh tagged it, by its area, the centre of its area and, of a plane, its
normal, within the tolerances of limite's `faces.py`. A face that is no plane is matched by its area, its box and a
point on it, held a little wider, since flat triangles cut a curve. One face that matches none, or two, fails the solve:
an opening never goes to a guess.
"""

import math
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass

import numpy as np

from .events import EngineError
from .job import Face, Opening
from .surface import Surface

AT = "surface"
AREA_SHARE, LEAST_AREA_MM2 = 0.01, 0.01
CENTRE_MM, CENTRE_SHARE = 0.05, 0.001
NORMAL_DEGREES = 2.0
#: Of a face that is no plane, its box and the point on it are held within this share of its box's diagonal more.
SAG_SHARE = 0.01
#: The solid of the wall, and the start of each opening's: no opening's solid can be the wall's.
WALL = "wall"
PREFIX = "opening_"


def solid_names(names: Iterable[str]) -> dict[str, str]:
    """A solid's name for each opening: `opening_` and its name in letters, digits and `_`, each once."""
    found: dict[str, str] = {}
    for name in names:
        base = PREFIX + re.sub(r"[^A-Za-z0-9_]", "_", name)
        unique, n = base, 2
        while unique in found.values():
            unique, n = f"{base}_{n}", n + 1
        found[name] = unique
    return found


@dataclass(frozen=True, eq=False)
class _Measured:
    area: float
    centre: np.ndarray
    #: Its mean outward normal, of length 1, or zero for a face that closes on itself.
    normal: np.ndarray
    low: np.ndarray
    high: np.ndarray
    indices: np.ndarray
    #: (K, 3, 3) its triangles' corners, mm.
    corners: np.ndarray


def _measured(surface: Surface, matrix: np.ndarray | None = None) -> dict[int, _Measured]:
    """Each face of the surface measured in mm, in the frame of the item `matrix` takes into the first's (the first's
    own where there is none)."""
    points = surface.points * 1000
    if matrix is not None:
        # p = R q + t in the first's frame is q = Rᵀ (p - t) in the item's.
        points = (points - matrix[:3, 3]) @ matrix[:3, :3]
    found = {}
    for tag in np.unique(surface.faces):
        indices = np.flatnonzero(surface.faces == tag)
        corners = points[surface.triangles[indices]]
        vectors = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]) / 2
        areas = np.linalg.norm(vectors, axis=1)
        area = float(areas.sum())
        total = vectors.sum(axis=0)
        length = float(np.linalg.norm(total))
        normal = total / length if length > 1e-9 * max(area, 1e-30) else np.zeros(3)
        centre = (areas @ corners.mean(axis=1)) / area if area > 0 else corners.reshape(-1, 3).mean(axis=0)
        flat = corners.reshape(-1, 3)
        found[int(tag)] = _Measured(area, centre, normal, flat.min(axis=0), flat.max(axis=0), indices, corners)
    return found


def distances_to_flat(triangles: np.ndarray, point: np.ndarray) -> np.ndarray:
    """The distance from a point to each of these flat triangles, (K, 3, 3)."""
    a, b, c = np.moveaxis(triangles, 1, 0)
    normal = np.cross(b - a, c - a)
    length = np.linalg.norm(normal, axis=1)
    flat = length > 0
    normal[flat] /= length[flat, None]
    height = np.einsum("ij,ij->i", point - a, normal)
    foot = point - height[:, None] * normal
    inside = flat.copy()
    nearest = np.full(len(triangles), np.inf)
    for start, end in ((a, b), (b, c), (c, a)):
        side = end - start
        inside &= np.einsum("ij,ij->i", np.cross(side, foot - start), normal) >= 0
        along = np.clip(np.einsum("ij,ij->i", point - start, side) / np.maximum(np.einsum("ij,ij->i", side, side), 1e-30), 0, 1)
        nearest = np.minimum(nearest, np.linalg.norm(point - start - along[:, None] * side, axis=1))
    nearest[inside] = np.abs(height[inside])
    return nearest


def _candidates(face: Face, faces: Mapping[int, _Measured], reach: float) -> list[int]:
    sized = [tag for tag, m in faces.items() if abs(m.area - face.area) <= max(AREA_SHARE * face.area, LEAST_AREA_MM2)]
    if face.normal is not None:
        least_cosine = math.cos(math.radians(NORMAL_DEGREES))
        turned = [tag for tag in sized if float(faces[tag].normal @ np.asarray(face.normal)) >= least_cosine]
        return [tag for tag in turned if math.dist(faces[tag].centre, face.centre) <= reach]
    assert face.box is not None
    low, high = np.asarray(face.box[0], dtype=float), np.asarray(face.box[1], dtype=float)
    held = reach + SAG_SHARE * float(np.linalg.norm(high - low))
    boxed = [tag for tag in sized if np.abs(faces[tag].low - low).max() <= held and np.abs(faces[tag].high - high).max() <= held]
    return [tag for tag in boxed if float(distances_to_flat(faces[tag].corners, np.asarray(face.centre, dtype=float)).min()) <= held]


def sort(surface: Surface, openings: Sequence[Opening], frames: Mapping[str, np.ndarray] | None = None) -> dict[str, np.ndarray]:
    """The triangles of each opening, by its name, in the job's order. The rest is the wall (`wall`). `frames` takes each
    item's millimetres into the first's: a face of an item in it is measured in that item's own frame, as torno told it."""
    if surface.faces is None or len(surface.faces) != len(surface.triangles):
        raise EngineError("openings", f"The faces of {surface.id} are not known, so its openings cannot be found.", AT)
    measured: dict[str, dict[int, _Measured]] = {}

    def faces_of(item: str) -> dict[int, _Measured]:
        if item not in measured:
            measured[item] = _measured(surface, (frames or {}).get(item))
        return measured[item]

    points = surface.points * 1000
    diagonal = float(np.linalg.norm(points.max(axis=0) - points.min(axis=0))) if len(points) else 0.0
    reach = max(CENTRE_MM, CENTRE_SHARE * diagonal)
    taken: dict[int, str] = {}
    found: dict[str, np.ndarray] = {}
    for opening in openings:
        indices = []
        for face in opening.faces:
            faces = faces_of(face.item)
            like = _candidates(face, faces, reach)
            if len(like) != 1:
                how_many = "no face" if not like else f"{len(like)} faces"
                raise EngineError(
                    "openings",
                    f"{face.ref}, a face of the opening {opening.name}, matches {how_many} of {surface.id}. "
                    "Name the face again on the part as it is now.",
                    AT,
                )
            if like[0] in taken:
                raise EngineError("openings", f"{taken[like[0]]} and {face.ref} match the same face of {surface.id}.", AT)
            taken[like[0]] = face.ref
            indices.append(faces[like[0]].indices)
        found[opening.name] = np.sort(np.concatenate(indices))
    if sum(len(v) for v in found.values()) >= len(surface.triangles):
        raise EngineError("openings", f"Every face of {surface.id} is named as an opening, so the air has no wall.", AT)
    return found


def wall(surface: Surface, regions: Mapping[str, np.ndarray]) -> np.ndarray:
    """The triangles of no opening."""
    named = np.zeros(len(surface.triangles), dtype=bool)
    for indices in regions.values():
        named[indices] = True
    return np.flatnonzero(~named)


def _edge_keys(triangles: np.ndarray, count: int) -> np.ndarray:
    sides = np.sort(triangles[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), axis=1)
    return sides[:, 0] * count + sides[:, 1]


def leaks(surface: Surface, regions: Mapping[str, np.ndarray]) -> list[np.ndarray]:
    """The openings left open: with the named triangles taken off, each loop of the wall's free edges that borders no
    named region, answered with its middle (mm). A closed body has none, whatever is named."""
    count = len(surface.points)
    walls = surface.triangles[wall(surface, regions)]
    keys, number = np.unique(_edge_keys(walls, count), return_counts=True)
    free = keys[number == 1]
    named = [surface.triangles[np.asarray(i, dtype=np.int64)] for i in regions.values()]
    bordering = np.unique(_edge_keys(np.concatenate(named), count)) if named else np.empty(0, dtype=np.int64)
    open_edges = free[~np.isin(free, bordering)]
    if not len(open_edges):
        return []
    starts, ends = open_edges // count, open_edges % count
    parent = {int(v): int(v) for v in np.concatenate([starts, ends])}

    def root(v: int) -> int:
        while parent[v] != v:
            parent[v] = parent[parent[v]]
            v = parent[v]
        return v

    for a, b in zip(starts.tolist(), ends.tolist()):
        parent[root(a)] = root(b)
    loops: dict[int, list[int]] = {}
    for v in sorted(parent):
        loops.setdefault(root(v), []).append(v)
    return [surface.points[vertices].mean(axis=0) * 1000 for vertices in sorted(loops.values())]


def _place(point: np.ndarray) -> str:
    return "(" + ", ".join(f"{round(float(v), 1):g}" for v in point) + ")"


def hold(surface: Surface, regions: Mapping[str, np.ndarray]) -> None:
    """Refuses a body the air would leak out of: a hole no opening is named at, said by where it is, or any other way
    its surface is not closed."""
    holes = leaks(surface, regions)
    if holes:
        places = ", ".join(_place(hole) for hole in holes[:4]) + (f" and {len(holes) - 4} more" if len(holes) > 4 else "")
        raise EngineError(
            "surface_open",
            f"{surface.id} is not closed: it has a hole round {places} mm, so the air would leak out there. "
            "A face may be missing: check the part with torno's checks.",
            AT,
        )
    if not surface.closed:
        raise EngineError(
            "surface_open", f"The surface of {surface.id} is not closed, so the air would leak out. Check the part with torno's checks.", AT
        )
