"""A point inside the air's body, where the mesher keeps the cells: the middle of a bent duct's box may well be outside it.

From the middle of an inlet the point steps along the inlet's inward normal until rays cast both ways along the three
axes each cross the surface an odd number of times. A step is a hundredth of the body's diagonal, or a quarter of the
inlet's side where that is less, so that it does not step over a thin passage behind a small inlet; where no step finds
the inside, the step is halved and the walk taken again.
"""

from collections.abc import Mapping

import numpy as np

from .events import EngineError
from .surface import Surface

#: The step, as a share of the body's box diagonal and of the side of a square of the inlet's area; the most steps of
#: one walk; and how many times the step is halved for a walk again.
STEP_SHARE = 0.01
SIDE_SHARE = 0.25
MOST_STEPS = 200
HALVINGS = 4
#: The rays start this share of the diagonal off the point, in a way no edge of a mesh follows, so that none runs
#: through an edge or a corner, where it would be counted twice or not at all.
ASIDE_SHARE = 1e-6
#: Pairs of a point and a triangle worked out at once, which bounds the memory of a test of many points.
CHUNK = 400_000
_ASIDE = np.array([0.3141, 0.5926, 0.7358])
_ASIDE = _ASIDE / np.linalg.norm(_ASIDE)


def _diagonal(body: Surface) -> float:
    return float(np.linalg.norm(body.box[1] - body.box[0]))


def _crossings(corners: np.ndarray, origins: np.ndarray, way: np.ndarray) -> np.ndarray:
    """How many triangles a ray from each of `origins` along `way` passes through (Moller and Trumbore), as one count
    for each origin."""
    a = corners[:, 0]
    ab, ac = corners[:, 1] - a, corners[:, 2] - a
    p = np.cross(way, ac)
    det = np.einsum("ij,ij->i", ab, p)
    flat = np.abs(det) < 1e-300
    inverse = np.divide(1.0, det, out=np.zeros_like(det), where=~flat)
    counts = np.zeros(len(origins), dtype=np.int64)
    step = max(1, CHUNK // max(len(corners), 1))
    for start in range(0, len(origins), step):
        t = origins[start : start + step, None, :] - a[None]
        u = np.einsum("pti,ti->pt", t, p) * inverse
        q = np.cross(t, ab[None])
        v = (q @ way) * inverse
        along = np.einsum("pti,ti->pt", q, ac) * inverse
        counts[start : start + step] = (~flat & (u >= 0) & (v >= 0) & (u + v <= 1) & (along > 0)).sum(axis=1)
    return counts


def contains_many(body: Surface, points: np.ndarray) -> np.ndarray:
    """Whether each point (m, one to a row) is inside the closed surface: each of the six rays along the axes crosses it
    an odd number of times. The points are worked out a chunk of pairs with a triangle at a time."""
    points = np.asarray(points, dtype=float).reshape(-1, 3)
    answer = np.ones(len(points), dtype=bool)
    if not len(points):
        return answer
    corners = body.points[body.triangles]
    origins = points + ASIDE_SHARE * _diagonal(body) * _ASIDE
    for axis in range(3):
        for side in (1.0, -1.0):
            way = np.zeros(3)
            way[axis] = side
            live = np.flatnonzero(answer)
            if not len(live):
                return answer
            answer[live] = _crossings(corners, origins[live], way) % 2 == 1
    return answer


def contains(body: Surface, point: np.ndarray) -> bool:
    """Whether a point (m) is inside the closed surface."""
    return bool(contains_many(body, np.asarray(point, dtype=float).reshape(1, 3))[0])


def _middle_inward_area(body: Surface, indices: np.ndarray) -> tuple[np.ndarray, np.ndarray, float]:
    corners = body.points[body.triangles[indices]]
    vectors = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]) / 2
    areas = np.linalg.norm(vectors, axis=1)
    middle = (areas @ corners.mean(axis=1)) / areas.sum()
    total = vectors.sum(axis=0)
    if np.linalg.norm(total) < 1e-9 * areas.sum():
        # A face that closes on itself: the way of its largest triangle.
        total = vectors[int(np.argmax(areas))]
    return middle, -total / np.linalg.norm(total), float(areas.sum())


def point(body: Surface, regions: Mapping[str, np.ndarray], start: str | None = None) -> tuple[float, float, float]:
    """A point inside the body, in metres: stepped in from the middle of the opening `start` (the first, by default)."""
    name = start if start is not None else next(iter(regions))
    middle, inward, area = _middle_inward_area(body, np.asarray(regions[name], dtype=np.int64))
    size = min(STEP_SHARE * _diagonal(body), SIDE_SHARE * float(np.sqrt(area)))
    for _ in range(HALVINGS + 1):
        for step in range(1, MOST_STEPS + 1):
            here = middle + step * size * inward
            if contains(body, here):
                x, y, z = (float(v) for v in here)
                return (x, y, z)
        size /= 2
    raise EngineError(
        "inside",
        f"No point inside {body.id} was found in from the opening {name}: the body may be thinner there than "
        f"{size * 1000:.2g} mm, or the opening may face into it.",
        "surface",
    )
