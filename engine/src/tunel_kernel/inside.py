"""A point inside the air's body, where the mesher keeps the cells: the middle of a bent duct's box may well be outside it.

From the middle of an inlet the point steps along the inlet's inward normal, a hundredth of the body's diagonal at a
time, until rays cast both ways along the three axes each cross the surface an odd number of times.
"""

from collections.abc import Mapping

import numpy as np

from .events import EngineError
from .surface import Surface

#: The step, as a share of the body's box diagonal, and the most steps taken.
STEP_SHARE = 0.01
MOST_STEPS = 200
#: The rays start this share of the diagonal off the point, in a way no edge of a mesh follows, so that none runs
#: through an edge or a corner, where it would be counted twice or not at all.
ASIDE_SHARE = 1e-6
_ASIDE = np.array([0.3141, 0.5926, 0.7358])
_ASIDE = _ASIDE / np.linalg.norm(_ASIDE)


def _diagonal(body: Surface) -> float:
    return float(np.linalg.norm(body.box[1] - body.box[0]))


def _crossings(corners: np.ndarray, origin: np.ndarray, way: np.ndarray) -> int:
    """How many triangles a ray from `origin` along `way` passes through (Moller and Trumbore)."""
    a = corners[:, 0]
    ab, ac = corners[:, 1] - a, corners[:, 2] - a
    p = np.cross(way, ac)
    det = np.einsum("ij,ij->i", ab, p)
    flat = np.abs(det) < 1e-300
    inverse = np.divide(1.0, det, out=np.zeros_like(det), where=~flat)
    t = origin - a
    u = np.einsum("ij,ij->i", t, p) * inverse
    q = np.cross(t, ab)
    v = (q @ way) * inverse
    along = np.einsum("ij,ij->i", q, ac) * inverse
    return int((~flat & (u >= 0) & (v >= 0) & (u + v <= 1) & (along > 0)).sum())


def contains(body: Surface, point: np.ndarray) -> bool:
    """Whether a point (m) is inside the closed surface: each of the six rays along the axes crosses it an odd number of
    times."""
    corners = body.points[body.triangles]
    origin = np.asarray(point, dtype=float) + ASIDE_SHARE * _diagonal(body) * _ASIDE
    for axis in range(3):
        for side in (1.0, -1.0):
            way = np.zeros(3)
            way[axis] = side
            if _crossings(corners, origin, way) % 2 == 0:
                return False
    return True


def _middle_and_inward(body: Surface, indices: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    corners = body.points[body.triangles[indices]]
    vectors = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]) / 2
    areas = np.linalg.norm(vectors, axis=1)
    middle = (areas @ corners.mean(axis=1)) / areas.sum()
    total = vectors.sum(axis=0)
    if np.linalg.norm(total) < 1e-9 * areas.sum():
        # A face that closes on itself: the way of its largest triangle.
        total = vectors[int(np.argmax(areas))]
    return middle, -total / np.linalg.norm(total)


def point(body: Surface, regions: Mapping[str, np.ndarray], start: str | None = None) -> tuple[float, float, float]:
    """A point inside the body, in metres: stepped in from the middle of the opening `start` (the first, by default)."""
    name = start if start is not None else next(iter(regions))
    middle, inward = _middle_and_inward(body, np.asarray(regions[name], dtype=np.int64))
    diagonal = _diagonal(body)
    for step in range(1, MOST_STEPS + 1):
        here = middle + step * STEP_SHARE * diagonal * inward
        if contains(body, here):
            x, y, z = (float(v) for v in here)
            return (x, y, z)
    raise EngineError(
        "inside",
        f"No point inside {body.id} was found in from the opening {name}: the body may be thinner there than a hundredth "
        "of its size, or the opening may face into it.",
        "surface",
    )
