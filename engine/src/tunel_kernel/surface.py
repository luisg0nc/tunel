"""The skin of each item: a closed triangle surface made from its STEP by gmsh, put in the first item's frame.

gmsh is run as a program, with the interpreter of the engine's own environment. Nothing here imports it.
"""

import re
import shutil
import subprocess
import sys
import tempfile
from collections import deque
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .events import EngineError
from .job import Job

AT = "surface"
VERSION_S = 10
#: gmsh's 3-node triangle.
TRIANGLE = 2
#: Triangles to a whole turn of a curved face.
CURVATURE = 36
#: The largest triangle's side, as a share of the item's box diagonal.
LARGEST_SHARE = 1 / 40
#: The silhouette is drawn in squares of this share of its box diagonal.
PIXEL_SHARE = 1 / 400
#: Of the vertices of one item inside the box of another, at most this many are asked whether they are inside it.
MOST_SAMPLES = 1500
#: Of the edges of one item inside the box of another, at most this many are asked whether they cross its skin.
MOST_EDGES = 1500
#: A winding number over this is inside.
INSIDE = 0.75
#: Pairs of a point (or an edge) and a triangle worked out at once, which bounds the memory the tests of overlap take.
CHUNK = 400_000

_COLOUR = re.compile(r"\x1b\[[0-9;]*m")


@dataclass(frozen=True, eq=False)
class Surface:
    """One item's skin: metres, in the first item's frame."""

    id: str
    points: np.ndarray
    #: (M, 3) places in `points`, turned outward where the surface is closed.
    triangles: np.ndarray
    closed: bool
    #: Its lowest and highest corner.
    box: tuple[np.ndarray, np.ndarray]
    #: Of each triangle, the face of the STEP it is of (gmsh's tag of that surface), where it is known.
    faces: np.ndarray | None = None


Surfaces = tuple[Surface, ...]


def gmsh_program() -> str:
    """The `gmsh` script of the environment this engine runs in. It starts with whatever `python` `PATH` finds first, so
    it is run with this environment's own."""
    return str(Path(sys.executable).parent / "gmsh")


def gmsh_command(*args: str) -> list[str]:
    return [sys.executable, gmsh_program(), *args]


def gmsh_version() -> str | None:
    """The version gmsh says, or None where it does not start."""
    if not Path(gmsh_program()).is_file():
        return None
    try:
        with tempfile.TemporaryDirectory() as folder:
            done = subprocess.run(gmsh_command("--version"), cwd=folder, capture_output=True, text=True, timeout=VERSION_S)
    except (OSError, subprocess.TimeoutExpired):
        return None
    found = re.search(r"^\s*(\d+\.\d+\.\d+)", done.stdout + done.stderr, re.MULTILINE)
    return found.group(1) if done.returncode == 0 and found else None


def last_words(output: str) -> str:
    """gmsh's own word for what went wrong: its last error line, else its last line."""
    lines = [_COLOUR.sub("", line).strip() for line in output.splitlines() if line.strip()]
    errors = [line for line in lines if line.startswith("Error")]
    return errors[-1] if errors else (lines[-1] if lines else "")


_last_words = last_words


def geo_text(step: str) -> str:
    """Triangles fine on curved faces, and on flat ones no larger than a share of the whole."""
    return "".join(
        f"{line}\n"
        for line in (
            'Geometry.OCCTargetUnit = "MM";',
            f'Merge "{step}";',
            "faces() = Surface{:};",
            "box() = BoundingBox Surface{faces()};",
            "diagonal = Sqrt((box(3) - box(0))^2 + (box(4) - box(1))^2 + (box(5) - box(2))^2);",
            f"Mesh.MeshSizeMax = diagonal * {LARGEST_SHARE:g};",
            f"Mesh.MeshSizeFromCurvature = {CURVATURE};",
            "Mesh.Binary = 0;",
        )
    )


def read_msh(path: Path) -> tuple[np.ndarray, np.ndarray]:
    """The points and the 3-node triangles of a ``.msh`` 4.1 in ASCII. Points no triangle uses are left out."""
    points, triangles, _ = read_msh_faces(path)
    return points, triangles


def read_msh_faces(path: Path) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """As `read_msh`, with the tag of the surface each triangle is of: one tag to a face of the STEP."""
    blocks: dict[str, list[str]] = {}
    name = None
    for line in Path(path).read_text(errors="replace").splitlines():
        if line.startswith("$End"):
            name = None
        elif line.startswith("$"):
            name = line[1:].strip()
            blocks[name] = []
        elif name:
            blocks[name].append(line)
    if not blocks.get("MeshFormat", [""])[0].startswith("4.1 0"):
        raise ValueError(f"{path} is not a .msh 4.1 in ASCII")

    tags: list[int] = []
    coordinates: list[str] = []
    lines = iter(blocks.get("Nodes", [])[1:])
    for header in lines:
        *_, count = (int(value) for value in header.split())
        tags.extend(int(next(lines)) for _ in range(count))
        coordinates.extend(next(lines) for _ in range(count))

    triangles: list[list[int]] = []
    faces: list[int] = []
    lines = iter(blocks.get("Elements", [])[1:])
    for header in lines:
        _, tag, kind, count = (int(value) for value in header.split())
        rows = [next(lines) for _ in range(count)]
        if kind == TRIANGLE:
            triangles.extend([int(value) for value in row.split()[1:4]] for row in rows)
            faces.extend([tag] * count)
    if not triangles:
        return np.empty((0, 3)), np.empty((0, 3), dtype=np.int64), np.empty(0, dtype=np.int64)
    points = np.array([line.split()[:3] for line in coordinates], dtype=float)
    place = np.full(max(tags) + 1, -1, dtype=np.int64)
    place[np.array(tags)] = np.arange(len(tags))
    of = place[np.array(triangles)]
    used = np.unique(of)
    renumbered = np.full(len(tags), -1, dtype=np.int64)
    renumbered[used] = np.arange(len(used))
    return points[used], renumbered[of], np.array(faces, dtype=np.int64)


def _merged(points: np.ndarray, triangles: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """One point for points that are one, so that two faces that meet share their edge. Answers which triangles are
    kept too."""
    if not len(points):
        return points, triangles, np.ones(len(triangles), dtype=bool)
    slack = 1e-7 * max(float(np.linalg.norm(points.max(axis=0) - points.min(axis=0))), 1e-12)
    _, first, inverse = np.unique(np.round(points / slack), axis=0, return_index=True, return_inverse=True)
    triangles = inverse.reshape(-1)[triangles]
    # A triangle two of whose corners became one has no area.
    keep = (triangles[:, 0] != triangles[:, 1]) & (triangles[:, 1] != triangles[:, 2]) & (triangles[:, 2] != triangles[:, 0])
    return points[first], triangles[keep], keep


def _edges(triangles: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Of each side of each triangle (triangle by triangle, three a triangle), the number of its undirected edge, and
    how many triangles each edge has."""
    sides = triangles[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)
    _, number, count = np.unique(np.sort(sides, axis=1), axis=0, return_inverse=True, return_counts=True)
    return number.reshape(-1), count


def _turned_outward(points: np.ndarray, triangles: np.ndarray) -> np.ndarray:
    """Turns the triangles of a closed surface so that, piece by piece, they agree with each other and lead outward."""
    number, _ = _edges(triangles)
    sides = triangles[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)
    forward = sides[:, 0] < sides[:, 1]
    by_edge: dict[int, list[int]] = {}
    for side, edge in enumerate(number.tolist()):
        by_edge.setdefault(edge, []).append(side)

    flip = np.zeros(len(triangles), dtype=bool)
    seen = np.zeros(len(triangles), dtype=bool)
    triangles = triangles.copy()
    for start in range(len(triangles)):
        if seen[start]:
            continue
        piece = [start]
        seen[start] = True
        queue = deque([start])
        while queue:
            here = queue.popleft()
            for side in range(3 * here, 3 * here + 3):
                for other in by_edge[int(number[side])]:
                    there = other // 3
                    if there == here or seen[there]:
                        continue
                    # Two triangles agree when they run along their shared edge in opposite ways.
                    same_way = (forward[side] != flip[here]) == bool(forward[other])
                    flip[there] = same_way
                    seen[there] = True
                    piece.append(there)
                    queue.append(there)
        of = np.array(piece)
        turned = np.where(flip[of, None], triangles[of][:, ::-1], triangles[of])
        a, b, c = (points[turned[:, i]] for i in range(3))
        if np.einsum("ij,ij->i", a, np.cross(b, c)).sum() < 0:
            turned = turned[:, ::-1]
        triangles[of] = turned
    return triangles


def made(item_id: str, points_mm: np.ndarray, triangles: np.ndarray, matrix: np.ndarray, faces: np.ndarray | None = None) -> Surface:
    """A surface of an item's triangles in its own millimetres, put by `matrix` into the first item's frame. `faces`
    tags each triangle with the face of the STEP it is of."""
    points, triangles, kept = _merged(np.asarray(points_mm, dtype=float), np.asarray(triangles, dtype=np.int64))
    tags = None if faces is None else np.asarray(faces, dtype=np.int64)[kept]
    _, count = _edges(triangles) if len(triangles) else (None, np.array([0]))
    closed = bool(len(triangles)) and bool((count == 2).all())
    if closed:
        triangles = _turned_outward(points, triangles)
    placed = (points @ matrix[:3, :3].T + matrix[:3, 3]) / 1000
    box = (placed.min(axis=0), placed.max(axis=0)) if len(placed) else (np.zeros(3), np.zeros(3))
    return Surface(item_id, placed, triangles, closed, box, tags)


def tessellate(item_id: str, step: Path, work: Path, log: Path, limit_s: float) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """The triangles gmsh makes of a STEP, in its millimetres, and the face of the STEP each is of. `work` keeps nothing
    of it."""
    work.mkdir(parents=True, exist_ok=True)
    copy, geo, msh = work / "item.step", work / "item.geo", work / "item.msh"
    try:
        try:
            shutil.copyfile(step, copy)
        except OSError as error:
            raise EngineError("mesh", f"The STEP file of {item_id} cannot be read: {error.strerror}.", AT) from None
        geo.write_text(geo_text(copy.name))
        try:
            with open(log, "ab") as out:
                out.write(f"\n== gmsh: the surface of {item_id}\n".encode())
                out.flush()
                done = subprocess.run(
                    gmsh_command(geo.name, "-2", "-nopopup", "-format", "msh41", "-o", msh.name),
                    cwd=work,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    timeout=limit_s,
                )
                out.write(done.stdout)
        except subprocess.TimeoutExpired:
            raise EngineError("timeout", f"gmsh did not make the surface of {item_id} in {limit_s:.0f} s.", AT) from None
        said = _last_words(done.stdout.decode(errors="replace"))
        points, triangles, faces = read_msh_faces(msh) if done.returncode == 0 and msh.is_file() else (None, None, None)
        if triangles is None or not len(triangles):
            raise EngineError("mesh", f"gmsh could not make a surface of {item_id}: {said or 'it made no triangle'}.", AT)
        return points, triangles, faces
    finally:
        for path in (copy, geo, msh):
            path.unlink(missing_ok=True)


def of(job: Job, work: Path, log: Path, limit_s: float) -> Surfaces:
    """Each item's skin, in the job's order."""
    found = []
    for i, item in enumerate(job.items):
        points, triangles, faces = tessellate(item.id, item.step, work / f"item{i}", log, limit_s)
        found.append(made(item.id, points, triangles, item.matrix, faces))
    return tuple(found)


def safe_names(ids: Sequence[str]) -> list[str]:
    """A name for each item that is one word of letters, digits and `_`, that no other item and no patch of the case
    has."""
    names: list[str] = []
    for item_id in ids:
        name = "part_" + re.sub(r"[^A-Za-z0-9_]", "_", item_id)
        unique, n = name, 2
        while unique in names:
            unique, n = f"{name}_{n}", n + 1
        names.append(unique)
    return names


def write_stl(
    surfaces: Surfaces, path: Path, names: Sequence[str] | None = None, regions: Mapping[str, np.ndarray] | None = None
) -> None:
    """One ASCII STL, a solid to an item, named by its id made safe (or by `names`). Metres. With `regions`, of the one
    surface given, a solid to a region instead: its name, and the triangles it has."""
    if regions is not None:
        (whole,) = surfaces
        pieces = [(name, whole.points, whole.triangles[np.asarray(indices, dtype=np.int64)]) for name, indices in regions.items()]
    else:
        pieces = [(name, s.points, s.triangles) for name, s in zip(names or safe_names([s.id for s in surfaces]), surfaces)]
    parts = []
    for name, points, triangles in pieces:
        a, b, c = (points[triangles[:, i]] for i in range(3))
        normals = np.cross(b - a, c - a)
        lengths = np.linalg.norm(normals, axis=1, keepdims=True)
        normals = np.divide(normals, lengths, out=np.zeros_like(normals), where=lengths > 0)
        parts.append(f"solid {name}\n")
        for n, p, q, r in zip(normals, a, b, c):
            parts.append(
                f"  facet normal {n[0]:.9g} {n[1]:.9g} {n[2]:.9g}\n    outer loop\n"
                f"      vertex {p[0]:.9g} {p[1]:.9g} {p[2]:.9g}\n"
                f"      vertex {q[0]:.9g} {q[1]:.9g} {q[2]:.9g}\n"
                f"      vertex {r[0]:.9g} {r[1]:.9g} {r[2]:.9g}\n"
                "    endloop\n  endfacet\n"
            )
        parts.append(f"endsolid {name}\n")
    Path(path).write_text("".join(parts))


def _across(direction: Sequence[float]) -> tuple[np.ndarray, np.ndarray]:
    """Two unit vectors square to `direction` and to each other."""
    d = np.asarray(direction, dtype=float)
    d = d / np.linalg.norm(d)
    helper = np.eye(3)[int(np.argmin(np.abs(d)))]
    first = np.cross(d, helper)
    first /= np.linalg.norm(first)
    return first, np.cross(d, first)


def frontal_area(surfaces: Surfaces, direction: Sequence[float]) -> float:
    """The area of the items' silhouette seen along `direction`, mm². It is drawn in squares of 1/400 of the
    silhouette's box diagonal, a square counting where its centre is covered."""
    first, second = _across(direction)
    flat = [np.column_stack([s.points @ first, s.points @ second])[s.triangles] * 1000 for s in surfaces if len(s.triangles)]
    if not flat:
        return 0.0
    triangles = np.concatenate(flat)
    low, high = triangles.reshape(-1, 2).min(axis=0), triangles.reshape(-1, 2).max(axis=0)
    size = float(np.linalg.norm(high - low)) * PIXEL_SHARE
    if size <= 0:
        return 0.0
    across, down = (int(np.ceil(v)) for v in (high - low) / size)
    covered = np.zeros((down, across), dtype=bool)
    x, y = triangles[..., 0] - low[0], triangles[..., 1] - low[1]
    lowest, highest = y.min(axis=1), y.max(axis=1)
    order = np.argsort(lowest)
    lowest_sorted = lowest[order]
    for row in range(down):
        at = (row + 0.5) * size
        # Only the triangles that start below the row can cross it.
        maybe = order[: np.searchsorted(lowest_sorted, at, side="right")]
        maybe = maybe[highest[maybe] >= at]
        if not len(maybe):
            continue
        xs, ys = x[maybe], y[maybe]
        starts = np.full(len(maybe), np.inf)
        ends = np.full(len(maybe), -np.inf)
        for i, j in ((0, 1), (1, 2), (2, 0)):
            y0, y1, x0, x1 = ys[:, i], ys[:, j], xs[:, i], xs[:, j]
            crosses = (np.minimum(y0, y1) <= at) & (np.maximum(y0, y1) >= at) & (y0 != y1)
            share = np.divide(at - y0, y1 - y0, out=np.zeros_like(y0), where=crosses)
            meet = x0 + share * (x1 - x0)
            starts = np.where(crosses, np.minimum(starts, meet), starts)
            ends = np.where(crosses, np.maximum(ends, meet), ends)
        spans = np.isfinite(starts) & np.isfinite(ends)
        # The squares whose centres lie within the span.
        first_square = np.clip(np.ceil(np.where(spans, starts, 0) / size - 0.5), 0, across).astype(np.int64)
        last_square = np.clip(np.floor(np.where(spans, ends, 0) / size - 0.5), -1, across - 1).astype(np.int64)
        keep = spans & (last_square >= first_square)
        marks = np.zeros(across + 1, dtype=np.int64)
        np.add.at(marks, first_square[keep], 1)
        np.add.at(marks, last_square[keep] + 1, -1)
        covered[row] = np.cumsum(marks)[:across] > 0
    return float(covered.sum()) * size * size


def _winding(points: np.ndarray, surface: Surface) -> np.ndarray:
    """How many times the closed surface wraps each point: about 1 inside, 0 outside."""
    corners = surface.points[surface.triangles]
    total = np.zeros(len(points))
    step = max(1, CHUNK // max(len(corners), 1))
    for start in range(0, len(points), step):
        at = points[start : start + step, None, None, :]
        a, b, c = (corners[None, :, i, :] - at[:, :, 0, :] for i in range(3))
        la, lb, lc = (np.linalg.norm(v, axis=2) for v in (a, b, c))
        det = np.einsum("pti,pti->pt", a, np.cross(b, c))
        below = la * lb * lc + np.einsum("pti,pti->pt", a, b) * lc + np.einsum("pti,pti->pt", a, c) * lb + np.einsum("pti,pti->pt", b, c) * la
        total[start : start + step] = np.arctan2(det, below).sum(axis=1) / (2 * np.pi)
    return np.abs(total)


def winding(points: np.ndarray, surface: Surface) -> np.ndarray:
    """How many times the closed surface wraps each point (metres): about 1 inside, 0 outside."""
    return _winding(np.asarray(points, dtype=float), surface)


def _vertex_normals(surface: Surface) -> np.ndarray:
    a, b, c = (surface.points[surface.triangles[:, i]] for i in range(3))
    faces = np.cross(b - a, c - a)
    normals = np.zeros_like(surface.points)
    for i in range(3):
        np.add.at(normals, surface.triangles[:, i], faces)
    lengths = np.linalg.norm(normals, axis=1, keepdims=True)
    return np.divide(normals, lengths, out=np.zeros_like(normals), where=lengths > 0)


def _within(points: np.ndarray, box: tuple[np.ndarray, np.ndarray]) -> np.ndarray:
    return ((points >= box[0]) & (points <= box[1])).all(axis=1)


def _strided(indices: np.ndarray, most: int) -> np.ndarray:
    return indices if len(indices) <= most else indices[:: int(np.ceil(len(indices) / most))]


def _corner_inside(one: Surface, other: Surface, common: tuple[np.ndarray, np.ndarray]) -> bool:
    """Whether a vertex of `one`, moved a hair into it, is inside `other`. The move keeps two items that only touch
    apart."""
    near = _strided(np.flatnonzero(_within(one.points, common)), MOST_SAMPLES)
    if not len(near):
        return False
    hair = 1e-4 * float(np.linalg.norm(one.box[1] - one.box[0]))
    samples = one.points[near] - hair * _vertex_normals(one)[near]
    return bool((_winding(samples, other) > INSIDE).any())


def _edges_cross(one: Surface, other: Surface, common: tuple[np.ndarray, np.ndarray]) -> bool:
    """Whether an edge of `one` passes through a triangle of `other`, away from both of their ends and sides."""
    sides = np.unique(np.sort(one.triangles[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), axis=1), axis=0)
    starts, ends = one.points[sides[:, 0]], one.points[sides[:, 1]]
    lows, highs = np.minimum(starts, ends), np.maximum(starts, ends)
    near = np.flatnonzero(((highs >= common[0]) & (lows <= common[1])).all(axis=1))
    near = _strided(near, MOST_EDGES)
    corners = other.points[other.triangles]
    hit = ((corners.max(axis=1) >= common[0]) & (corners.min(axis=1) <= common[1])).all(axis=1)
    corners = corners[hit]
    if not len(near) or not len(corners):
        return False
    a, ab, ac = corners[:, 0], corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]
    slack = 1e-6
    step = max(1, CHUNK // len(corners))
    for start in range(0, len(near), step):
        chosen = near[start : start + step]
        origin = starts[chosen][:, None, :]
        way = (ends[chosen] - starts[chosen])[:, None, :]
        p = np.cross(way, ac[None])
        det = np.einsum("eti,ti->et", p, ab)
        flat = np.abs(det) < 1e-18
        inverse = np.divide(1.0, det, out=np.zeros_like(det), where=~flat)
        t = origin - a[None]
        u = np.einsum("eti,eti->et", t, p) * inverse
        q = np.cross(t, ab[None])
        v = np.einsum("eti,eti->et", np.broadcast_to(way, q.shape), q) * inverse
        along = np.einsum("eti,ti->et", q, ac) * inverse
        crossing = ~flat & (u > slack) & (v > slack) & (u + v < 1 - slack) & (along > slack) & (along < 1 - slack)
        if crossing.any():
            return True
    return False


def overlap(surfaces: Surfaces) -> tuple[str, str] | None:
    """The first two items whose solids share volume: their boxes first, then a vertex of one inside the other, then an
    edge of one through the other's skin. Two that only touch do not."""
    for i, one in enumerate(surfaces):
        for other in surfaces[i + 1 :]:
            common = (np.maximum(one.box[0], other.box[0]), np.minimum(one.box[1], other.box[1]))
            if (common[0] >= common[1]).any():
                continue
            if (
                _corner_inside(one, other, common)
                or _corner_inside(other, one, common)
                or _edges_cross(one, other, common)
                or _edges_cross(other, one, common)
            ):
                return one.id, other.id
    return None


def lowest(surfaces: Surfaces, up: Sequence[float]) -> float:
    """The lowest point of the items along `up`, mm."""
    return float(min((s.points @ np.asarray(up)).min() for s in surfaces)) * 1000


def _listed(names: list[str]) -> str:
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def hold(surfaces: Surfaces, *, up: Sequence[float], ground_mm: float | None) -> None:
    """Refuses, naming the items, what the mesher would fail at long after: a surface that is not closed, two items
    that overlap, and a ground through an item."""
    open_ones = [s.id for s in surfaces if not s.closed]
    if open_ones:
        their = "surface" if len(open_ones) == 1 else "surfaces"
        raise EngineError(
            "surface_open",
            f"The {their} of {_listed(open_ones)} {'is' if len(open_ones) == 1 else 'are'} not closed, so the air would leak in. "
            "Check the part with torno's checks.",
            AT,
        )
    both = overlap(surfaces)
    if both:
        raise EngineError("overlap", f"{both[0]} and {both[1]} overlap. Move one in the Assembly so that they stand apart.", AT)
    if ground_mm is not None:
        lows = [(float((s.points @ np.asarray(up)).min()) * 1000, s.id) for s in surfaces]
        through = [item_id for low, item_id in lows if low < ground_mm - 1e-3]
        if through:
            raise EngineError(
                "overlap",
                f"The ground at {ground_mm:g} mm cuts through {_listed(through)}. Set the ground lower, or at the lowest point.",
                AT,
            )
