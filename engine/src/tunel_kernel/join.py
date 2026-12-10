"""Of a study of air through several parts: their air bodies placed as the parts stand, checked two by two, and joined
into one body, with the faces where each two meet.

gmsh's own geometry kernel (OpenCASCADE) does the checks and the join. It is run as a program on `.geo` files written
here, as the surfaces are (`surface.py`): nothing here imports it. The first run places each body by its matrix, and of
each two whose boxes come close says the volume they share and the faces they share; it meshes those faces alone. The
second joins all the bodies into one and meshes its skin, each triangle tagged with its face, as `surface.tessellate`
does of one STEP. All of it is in the first item's frame, in millimetres, until it is made a `Surface` in metres.
"""

import re
import shutil
import subprocess
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import surface
from .events import EngineError
from .job import Job, Opening
from .regions import CENTRE_MM, CENTRE_SHARE, distances_to_flat
from .surface import Surface, Surfaces

AT = "surface"
#: Closer than this, in mm, two bodies touch: the kernel's tolerance for its joins, so that a gap of rounding is none.
TOUCH_MM = 1e-3
#: How deep two bodies may overlap, mm, on the mean: twice the volume they share over the area round it, which is the
#: thickness of a thin slab. A face drawn a little long is a sliver; more is two parts in each other's place.
SLIVER_MM = 0.5
#: Two bodies whose boxes are further apart than this, mm, are not asked of the kernel: they cannot touch.
NEAR_MM = 1.0
#: Pairs of a point and a triangle worked out at once, when the gap between two bodies is measured.
CHUNK = 400_000
#: What the `.geo` files print, each a word and numbers. gmsh's progress has no line end, so a line may start anywhere.
_SAID = re.compile(r"tunel (body|common|side|joined)((?: -?[0-9][-+0-9.eE]*)+)")


@dataclass(frozen=True, eq=False)
class Meet:
    """Where the air of two parts meets inside the joined air: the faces the two share, metres in the first item's
    frame, each triangle turned to face from `a` into `b`."""

    a: str
    b: str
    points: np.ndarray
    triangles: np.ndarray
    area_mm2: float

    def corners_mm(self) -> np.ndarray:
        return self.points[self.triangles] * 1000


@dataclass(frozen=True, eq=False)
class Joined:
    #: The joined air, named by the first item, its triangles tagged by their face of the join.
    body: Surface
    meets: tuple[Meet, ...]


def _figure(value: float) -> str:
    """Three figures, with no power of ten: 9817 is "9820", 0.4876 is "0.488"."""
    rounded = float(f"{value:.3g}")
    return f"{rounded:.0f}" if abs(rounded) >= 100 else f"{rounded:g}"


def _listed(names: Sequence[str]) -> str:
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


# The .geo files --------------------------------------------------------------------------------------------------------


def _head(job: Job) -> list[str]:
    """The kernel, its units and tolerance, and each item's STEP (`item<i>.step`) placed by its matrix as `b<i>()`. Each
    says how many volumes it has and their volume, mm³."""
    lines = ['SetFactory("OpenCASCADE");', 'Geometry.OCCTargetUnit = "MM";', f"Geometry.ToleranceBoolean = {TOUCH_MM:g};"]
    for i, item in enumerate(job.items):
        affine = ", ".join(f"{float(v):.17g}" for v in item.matrix[:3, :4].reshape(-1))
        lines += [
            "all() = Volume{:};",
            f"n{i} = #all();",
            f'b{i}() = ShapeFromFile("item{i}.step");',
            "all() = Volume{:};",
            f"n{i} = #all() - n{i};",
            "m = 0;",
            f"If (n{i} > 0)",
            f"  Affine {{ {affine} }} {{ Volume{{b{i}()}}; }}",
            f"  For k In {{0:#b{i}()-1}}",
            f"    m += Mass Volume{{b{i}(k)}};",
            "  EndFor",
            "EndIf",
            f'Printf("tunel body {i} %g %.9g", n{i}, m);',
        ]
    return lines


def _pair(i: int, j: int) -> list[str]:
    """Of two bodies: the volume they share and the area round it, then each face of each piece the two make together,
    by the piece it bounds. Faces that two pieces share are kept and meshed (a physical group to each), the rest go."""
    return [
        f"c() = BooleanIntersection{{ Volume{{b{i}()}}; }}{{ Volume{{b{j}()}}; }};",
        "m = 0;",
        "s = 0;",
        "If (#c() > 0)",
        "  For k In {0:#c()-1}",
        "    m += Mass Volume{c(k)};",
        "    bb() = Boundary{ Volume{c(k)}; };",
        "    For q In {0:#bb()-1}",
        "      s += Mass Surface{Abs(bb(q))};",
        "    EndFor",
        "  EndFor",
        "  Recursive Delete { Volume{c()}; }",
        "EndIf",
        f'Printf("tunel common {i} {j} %.9g %.9g", m, s);',
        f"d{i}() = Duplicata{{ Volume{{b{i}()}}; }};",
        f"d{j}() = Duplicata{{ Volume{{b{j}()}}; }};",
        f"f() = BooleanFragments{{ Volume{{d{i}()}}; Delete; }}{{ Volume{{d{j}()}}; Delete; }};",
        "sides() = {};",
        "For p In {0:#f()-1}",
        "  bp() = Boundary{ Volume{f(p)}; };",
        "  For q In {0:#bp()-1}",
        f'    Printf("tunel side {i} {j} %g %g %.9g", f(p), Abs(bp(q)), Mass Surface{{Abs(bp(q))}});',
        "    sides() += Abs(bp(q));",
        "  EndFor",
        "EndFor",
        "Delete { Volume{f()}; }",
        "For q In {0:#sides()-1}",
        "  seen = 0;",
        "  first = 1;",
        "  For r In {0:#sides()-1}",
        "    If (sides(r) == sides(q))",
        "      seen += 1;",
        "      If (r < q)",
        "        first = 0;",
        "      EndIf",
        "    EndIf",
        "  EndFor",
        "  If (seen == 1)",
        "    Recursive Delete { Surface{sides(q)}; }",
        "  EndIf",
        "  If (seen > 1 && first == 1)",
        "    Physical Surface(sides(q)) = {sides(q)};",
        "  EndIf",
        "EndFor",
    ]


def _sizes(diagonal_mm: float) -> list[str]:
    return [
        f"Mesh.MeshSizeMax = {diagonal_mm * surface.LARGEST_SHARE:.9g};",
        f"Mesh.MeshSizeFromCurvature = {surface.CURVATURE};",
        "Mesh.Binary = 0;",
    ]


def meet_geo(job: Job, pairs: Sequence[tuple[int, int]], diagonal_mm: float) -> str:
    """The first run: the bodies, then each pair asked of, then the bodies taken away, so that only the faces two
    bodies share are meshed and saved."""
    lines = _head(job) + [line for i, j in pairs for line in _pair(i, j)]
    every = ", ".join(f"b{i}()" for i in range(len(job.items)))
    lines += [f"Recursive Delete {{ Volume{{{every}}}; }}", "Mesh.SaveAll = 0;", *_sizes(diagonal_mm)]
    return "".join(f"{line}\n" for line in lines)


def joined_geo(job: Job, diagonal_mm: float) -> str:
    """The second run: every body joined into the first, and how many volumes that makes."""
    rest = ", ".join(f"b{i}()" for i in range(1, len(job.items)))
    lines = _head(job) + [
        f"u() = BooleanUnion{{ Volume{{b0()}}; Delete; }}{{ Volume{{{rest}}}; Delete; }};",
        'Printf("tunel joined %g", #u());',
        *_sizes(diagonal_mm),
    ]
    return "".join(f"{line}\n" for line in lines)


def said(output: str) -> dict[str, list[tuple[float, ...]]]:
    """What a run printed, by its word: the numbers of each line."""
    found: dict[str, list[tuple[float, ...]]] = {}
    for word, numbers in _SAID.findall(output):
        found.setdefault(word, []).append(tuple(float(v) for v in numbers.split()))
    return found


def _run(geo_text: str, name: str, work: Path, log: Path, limit_s: float, what: str) -> tuple[str, Path, bool]:
    """Runs gmsh on the file and answers what it printed, the mesh it saved (which may not be there) and whether it
    ended well. What it printed before a fault is still read: it may say the fault better than gmsh does."""
    geo, msh = work / f"{name}.geo", work / f"{name}.msh"
    geo.write_text(geo_text)
    try:
        with open(log, "ab") as out:
            out.write(f"\n== gmsh: {what}\n".encode())
            out.flush()
            done = subprocess.run(
                surface.gmsh_command(geo.name, "-2", "-nopopup", "-format", "msh41", "-o", msh.name),
                cwd=work,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                timeout=limit_s,
            )
            out.write(done.stdout)
    except subprocess.TimeoutExpired:
        raise EngineError("timeout", f"gmsh did not {what} in {limit_s:.0f} s.", AT) from None
    return done.stdout.decode(errors="replace"), msh, done.returncode == 0


def _failed(text: str, what: str) -> EngineError:
    return EngineError("mesh", f"gmsh could not {what}: {surface.last_words(text) or 'it said nothing'}.", AT)


# What the first run says -----------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Pair:
    """What the kernel said of two bodies, by their places in the job."""

    i: int
    j: int
    #: The volume they share, mm³, and the area round it, mm².
    common: float
    round: float
    #: Each face that two pieces of the pair share: its tag, the two pieces, its area (mm²).
    shared: tuple[tuple[int, int, int, float], ...]

    @property
    def depth(self) -> float:
        """How deep the two overlap on the mean, mm."""
        return 2 * self.common / self.round if self.round > 0 else 0.0

    @property
    def touch(self) -> bool:
        return bool(self.shared) or self.common > 0

    def meeting(self) -> tuple[int, ...]:
        """The faces where the two meet. Where they only touch, all the faces they share, which bound the same two
        pieces. Where they overlap by a sliver, the piece they share has faces with each of the others: the group of
        less area, which is the sliver's face across, not the one round its side."""
        groups: dict[tuple[int, int], list[tuple[int, float]]] = {}
        for tag, one, other, area in self.shared:
            groups.setdefault((min(one, other), max(one, other)), []).append((tag, area))
        if not groups:
            return ()
        least = min(groups.values(), key=lambda faces: sum(area for _, area in faces))
        return tuple(tag for tag, _ in least)


def pairs_said(found: Mapping[str, list[tuple[float, ...]]]) -> dict[tuple[int, int], Pair]:
    """Each pair the first run asked of: its common volume, and the faces its pieces share."""
    sides: dict[tuple[int, int], dict[int, list[tuple[int, float]]]] = {}
    for i, j, piece, tag, area in found.get("side", []):
        sides.setdefault((int(i), int(j)), {}).setdefault(int(tag), []).append((int(piece), area))
    pairs = {}
    for i, j, volume, round_ in found.get("common", []):
        key = (int(i), int(j))
        shared = tuple(
            (tag, bounds[0][0], bounds[1][0], bounds[0][1])
            for tag, bounds in sorted(sides.get(key, {}).items())
            if len(bounds) >= 2 and bounds[0][0] != bounds[1][0]
        )
        pairs[key] = Pair(key[0], key[1], volume, round_, shared)
    return pairs


# The checks ------------------------------------------------------------------------------------------------------------


def _distances(points: np.ndarray, corners: np.ndarray) -> np.ndarray:
    """The distance of each point to each flat triangle, (P, T): to its plane where the foot is inside it, else to its
    nearest side."""
    a, b, c = corners[:, 0], corners[:, 1], corners[:, 2]
    normal = np.cross(b - a, c - a)
    length = np.linalg.norm(normal, axis=1)
    flat = length > 0
    normal = np.divide(normal, length[:, None], out=np.zeros_like(normal), where=flat[:, None])
    p = points[:, None, :]
    height = np.einsum("ptj,tj->pt", p - a[None], normal)
    foot = p - height[..., None] * normal[None]
    inside = np.broadcast_to(flat, height.shape).copy()
    nearest = np.full(height.shape, np.inf)
    for start, end in ((a, b), (b, c), (c, a)):
        side = end - start
        inside &= np.einsum("ptj,tj->pt", np.cross(side[None], foot - start[None]), normal) >= 0
        squared = np.maximum(np.einsum("tj,tj->t", side, side), 1e-30)
        along = np.clip(np.einsum("ptj,tj->pt", p - start[None], side) / squared, 0, 1)
        nearest = np.minimum(nearest, np.linalg.norm(p - start[None] - along[..., None] * side[None], axis=2))
    return np.where(inside, np.abs(height), nearest)


def _box_distance(points: np.ndarray, box: tuple[np.ndarray, np.ndarray]) -> np.ndarray:
    return np.linalg.norm(np.maximum(np.maximum(box[0] - points, points - box[1]), 0), axis=1)


def _one_way(one: Surface, other: Surface) -> float:
    """The least distance from a vertex of `one` to the skin of `other`, mm."""
    points, corners = one.points * 1000, other.points[other.triangles] * 1000
    box = (other.box[0] * 1000, other.box[1] * 1000)
    # Only the vertices that can be nearest: those no further from the other's box than the nearest one is from it.
    reach = _box_distance(points, box)
    near_points = points[reach <= reach.min() + float(np.linalg.norm(box[1] - box[0]))]
    low, high = near_points.min(axis=0), near_points.max(axis=0)
    best = np.inf
    step = max(1, CHUNK // max(len(near_points), 1))
    for start in range(0, len(corners), step):
        chunk = corners[start : start + step]
        # A triangle further from the vertices' box than the best so far cannot be nearer.
        far = np.linalg.norm(np.maximum(np.maximum(low - chunk.max(axis=1), chunk.min(axis=1) - high), 0), axis=1)
        chunk = chunk[far < best]
        if len(chunk):
            best = min(best, float(_distances(near_points, chunk).min()))
    return best


def gap_mm(one: Surface, other: Surface) -> float:
    """How far apart the skins of two bodies are, mm: the least distance from a vertex of either to the other's skin."""
    return min(_one_way(one, other), _one_way(other, one))


def _apart(ids: Sequence[str], touching: set[tuple[int, int]], parts: Surfaces) -> None:
    """Refuses bodies that are not all one piece by what touches what: the nearest two of two pieces, and how far."""
    group = list(range(len(ids)))

    def root(i: int) -> int:
        while group[i] != i:
            group[i] = group[group[i]]
            i = group[i]
        return i

    for i, j in touching:
        group[root(i)] = root(j)
    if len({root(i) for i in range(len(ids))}) == 1:
        return
    across = [(i, j) for i in range(len(ids)) for j in range(i + 1, len(ids)) if root(i) != root(j)]
    gaps = {(i, j): gap_mm(parts[i], parts[j]) for i, j in across}
    i, j = min(gaps, key=lambda pair: gaps[pair])
    if gaps[(i, j)] <= max(10 * TOUCH_MM, 0.01):
        raise EngineError(
            "apart",
            f"{ids[i]} and {ids[j]} touch only along an edge or at a point: their air must meet over a face. "
            "Move one in the Assembly.",
            AT,
        )
    raise EngineError(
        "apart",
        f"{ids[i]} and {ids[j]} do not touch: their air is {_figure(gaps[(i, j)])} mm apart. "
        "Move one in the Assembly so that the two meet at a face.",
        AT,
    )


def hold(
    ids: Sequence[str], bodies: Sequence[tuple[float, ...]], pairs: Mapping[tuple[int, int], Pair], parts: Surfaces, apart: bool = True
) -> None:
    """Refuses, in words and before any mesh, what cannot be joined into one air: a body that is no solid, two that
    overlap by more than a sliver, and (unless `apart` is false) bodies that do not all touch."""
    for i, (_, volumes, _) in enumerate(bodies):
        if volumes < 1:
            raise EngineError(
                "surface_open", f"The air of {ids[i]} is no closed solid, so it cannot be joined. Check the part with torno's checks.", AT
            )
    for (i, j), pair in sorted(pairs.items()):
        if pair.common > 0 and pair.depth > SLIVER_MM:
            raise EngineError(
                "overlap",
                f"{ids[i]} and {ids[j]} overlap by {_figure(pair.common)} mm3, about {_figure(pair.depth)} mm deep. Their air may "
                f"overlap by a sliver of at most {SLIVER_MM:g} mm: move one in the Assembly so that they meet at a face.",
                AT,
            )
    if apart:
        _apart(ids, {key for key, pair in pairs.items() if pair.touch}, parts)


def hold_openings(job: Job, meets: Sequence[Meet], openings: Sequence[Opening]) -> None:
    """Refuses an opening on a face where two parts meet: that face is inside the joined air, so no air comes in or
    goes out there."""
    if not meets:
        return
    matrices = {item.id: item.matrix for item in job.items}
    every = np.concatenate([meet.corners_mm() for meet in meets])
    diagonal = float(np.linalg.norm(every.reshape(-1, 3).max(axis=0) - every.reshape(-1, 3).min(axis=0)))
    reach = max(CENTRE_MM, CENTRE_SHARE * diagonal)
    for opening in openings:
        for face in opening.faces:
            matrix = matrices.get(face.item, np.eye(4))
            centre = matrix[:3, :3] @ np.asarray(face.centre, dtype=float) + matrix[:3, 3]
            for meet in meets:
                if float(distances_to_flat(meet.corners_mm(), centre).min()) <= reach:
                    raise EngineError(
                        "openings",
                        f'The {opening.kind} "{opening.name}" names {face.ref}, which lies where {meet.a} meets {meet.b}, inside the '
                        "joined air: it can be no opening. Name a face on the outside of the air.",
                        AT,
                    )


# The join --------------------------------------------------------------------------------------------------------------


def _oriented(points: np.ndarray, triangles: np.ndarray, into: Surface) -> np.ndarray:
    """The triangles turned so that each faces into the body `into`: a step off it along its normal is inside."""
    a, b, c = (points[triangles[:, i]] for i in range(3))
    normal = np.cross(b - a, c - a)
    length = np.linalg.norm(normal, axis=1, keepdims=True)
    normal = np.divide(normal, length, out=np.zeros_like(normal), where=length > 0)
    middle = (a + b + c) / 3
    step = 1e-3 * float(np.linalg.norm(into.box[1] - into.box[0]))
    ahead = surface.winding(middle + step * normal, into)
    behind = surface.winding(middle - step * normal, into)
    return np.where((ahead < behind)[:, None], triangles[:, ::-1], triangles)


def _meets(ids: Sequence[str], pairs: Mapping[tuple[int, int], Pair], msh: Path, parts: Surfaces) -> tuple[Meet, ...]:
    """The faces where each two bodies meet, from the first run's mesh, each turned from the first of the two into the
    second."""
    wanted = {key: pair.meeting() for key, pair in sorted(pairs.items()) if pair.touch}
    if not any(wanted.values()):
        return ()
    if not msh.is_file():
        raise EngineError("mesh", "gmsh meshed no face where two parts meet.", AT)
    points_mm, triangles, tags = surface.read_msh_faces(msh)
    found = []
    for (i, j), faces in wanted.items():
        chosen = triangles[np.isin(tags, faces)]
        if not len(chosen):
            continue
        corners = points_mm[chosen]
        area = float(np.linalg.norm(np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]), axis=1).sum() / 2)
        used, kept = np.unique(chosen, return_inverse=True)
        points = points_mm[used] / 1000
        kept = kept.reshape(-1, 3)
        found.append(Meet(ids[i], ids[j], points, _oriented(points, kept, parts[j]), area))
    return tuple(found)


def join(job: Job, parts: Surfaces, work: Path, log: Path, limit_s: float) -> Joined:
    """The air of the job's items as one body, and where each two meet. `parts` are their skins, each placed, as
    `surface.of` makes them. Whatever stands in the way is refused in words before the case is made."""
    ids = [item.id for item in job.items]
    open_ones = [part.id for part in parts if not part.closed]
    if open_ones:
        their = "air is" if len(open_ones) == 1 else "airs are"
        raise EngineError(
            "surface_open",
            f"The {their} of {_listed(open_ones)} not closed, so it cannot be joined. Check the part with torno's checks.",
            AT,
        )
    work.mkdir(parents=True, exist_ok=True)
    for i, item in enumerate(job.items):
        try:
            shutil.copyfile(item.step, work / f"item{i}.step")
        except OSError as error:
            raise EngineError("mesh", f"The STEP file of {item.id} cannot be read: {error.strerror}.", AT) from None
    low = np.min([part.box[0] for part in parts], axis=0) * 1000
    high = np.max([part.box[1] for part in parts], axis=0) * 1000
    diagonal = float(np.linalg.norm(high - low))
    near = [
        (i, j)
        for i in range(len(parts))
        for j in range(i + 1, len(parts))
        if (np.maximum(parts[i].box[0], parts[j].box[0]) * 1000 <= np.minimum(parts[i].box[1], parts[j].box[1]) * 1000 + NEAR_MM).all()
    ]
    what = f"check where the air of {_listed(ids)} meets"
    text, meets_msh, ok = _run(meet_geo(job, near, diagonal), "meet", work, log, limit_s, what)
    found = said(text)
    bodies = sorted(found.get("body", []))
    if [int(one[0]) for one in bodies] != list(range(len(ids))):
        raise _failed(text, what)
    # A body that is no solid is said in its own words, whatever the kernel then made of it.
    hold(ids, bodies, {}, parts, apart=False)
    if not ok or sorted(pairs_said(found)) != near:
        raise _failed(text, what)
    pairs = pairs_said(found)
    hold(ids, bodies, pairs, parts)
    meets = _meets(ids, pairs, meets_msh, parts)

    what = f"join the air of {_listed(ids)}"
    text, msh, ok = _run(joined_geo(job, diagonal), "joined", work, log, limit_s, what)
    if not ok or "joined" not in said(text):
        raise _failed(text, what)
    count = said(text)["joined"][-1][0]
    if count != 1:
        raise EngineError(
            "apart",
            f"Joined, the air of {_listed(ids)} is {count:g} pieces, not one. Each part's air must meet another's over a face.",
            AT,
        )
    points, triangles, faces = surface.read_msh_faces(msh) if msh.is_file() else (None, None, None)
    if triangles is None or not len(triangles):
        raise EngineError("mesh", f"gmsh made no surface of the air of {_listed(ids)} joined.", AT)
    return Joined(surface.made(ids[0], points, triangles, np.eye(4), faces), meets)
