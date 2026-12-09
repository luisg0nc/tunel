"""Closed triangle surfaces made in the tests, in millimetres."""

import numpy as np

from tunel_kernel import surface

#: The cube's corners, by x, y and z bits, and its twelve triangles turned outward.
CORNERS = np.array([[x, y, z] for x in (0, 1) for y in (0, 1) for z in (0, 1)], dtype=float)
CUBE = np.array(
    [
        [0, 1, 3], [0, 3, 2],  # x = 0
        [4, 6, 7], [4, 7, 5],  # x = 1
        [0, 4, 5], [0, 5, 1],  # y = 0
        [2, 3, 7], [2, 7, 6],  # y = 1
        [0, 2, 6], [0, 6, 4],  # z = 0
        [1, 5, 7], [1, 7, 3],  # z = 1
    ]
)


def cube_mm(size=100.0, at=(0.0, 0.0, 0.0), turn_deg=0.0, divisions=1):
    """Points and triangles of a cube from `at`, turned about its own vertical axis. With `divisions`, each face is a
    grid of that many squares a side, so that the cube has vertices inside its faces too."""
    if divisions == 1:
        points, triangles = CORNERS * size, CUBE.copy()
    else:
        points, triangles = _divided(size, divisions)
    middle = np.array([size / 2, size / 2, 0])
    angle = np.radians(turn_deg)
    turn = np.array([[np.cos(angle), -np.sin(angle), 0], [np.sin(angle), np.cos(angle), 0], [0, 0, 1]])
    points = (points - middle) @ turn.T + middle + np.array(at)
    return points, triangles


def _divided(size, n):
    points: list[tuple[float, float, float]] = []
    index: dict[tuple[int, int, int], int] = {}

    def at(i, j, k):
        key = (i, j, k)
        if key not in index:
            index[key] = len(points)
            points.append((i * size / n, j * size / n, k * size / n))
        return index[key]

    triangles = []
    for axis in range(3):
        for side in (0, n):
            for u in range(n):
                for v in range(n):
                    quad = []
                    for du, dv in ((0, 0), (1, 0), (1, 1), (0, 1)):
                        place = [0, 0, 0]
                        place[axis] = side
                        place[(axis + 1) % 3] = u + du
                        place[(axis + 2) % 3] = v + dv
                        quad.append(at(*place))
                    a, b, c, d = quad
                    triangles += [[a, b, c], [a, c, d]]
    return np.array(points, dtype=float), np.array(triangles)


def a_surface(item_id="body", **cube):
    points, triangles = cube_mm(**cube)
    return surface.made(item_id, points, triangles, np.eye(4))


#: The six ways out of a cube: an axis and a side.
_WAYS = [(axis, side) for axis in range(3) for side in (-1, 1)]


def voxels_mm(cells, size=40.0):
    """The closed surface of a set of cubes of `size` mm, `cells` being whole (i, j, k). Each triangle carries a face
    tag, as gmsh tags the faces of a STEP: the squares that lie in one plane, face one way and touch are one face.
    Answers the points, the triangles (turned outward) and the tags."""
    cells = {tuple(int(v) for v in cell) for cell in cells}
    index: dict[tuple[int, int, int], int] = {}
    points: list[tuple[int, int, int]] = []

    def at(corner):
        if corner not in index:
            index[corner] = len(points)
            points.append(corner)
        return index[corner]

    squares = []
    for cell in sorted(cells):
        for axis, side in _WAYS:
            beside = list(cell)
            beside[axis] += side
            if tuple(beside) in cells:
                continue
            plane = cell[axis] + (1 if side > 0 else 0)
            u, v = (axis + 1) % 3, (axis + 2) % 3
            corners = []
            for du, dv in ((0, 0), (1, 0), (1, 1), (0, 1)):
                corner = [0, 0, 0]
                corner[axis], corner[u], corner[v] = plane, cell[u] + du, cell[v] + dv
                corners.append(at(tuple(corner)))
            # (u, v, axis) is right-handed, so these corners turn toward +axis.
            if side < 0:
                corners.reverse()
            squares.append(((axis, side, plane), corners))

    # Squares of one plane and way that share an edge are one face.
    parent = list(range(len(squares)))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    by_edge: dict[tuple, int] = {}
    for i, (key, corners) in enumerate(squares):
        for a, b in zip(corners, corners[1:] + corners[:1]):
            edge = (key, min(a, b), max(a, b))
            if edge in by_edge:
                parent[root(i)] = root(by_edge[edge])
            else:
                by_edge[edge] = i
    roots = sorted({root(i) for i in range(len(squares))})
    tag_of = {r: n + 1 for n, r in enumerate(roots)}
    triangles, tags = [], []
    for i, (_, (a, b, c, d)) in enumerate(squares):
        triangles += [[a, b, c], [a, c, d]]
        tags += [tag_of[root(i)]] * 2
    return np.array(points, dtype=float) * size, np.array(triangles), np.array(tags)


def a_body(cells, item_id="duct", size=40.0):
    points, triangles, tags = voxels_mm(cells, size)
    return surface.made(item_id, points, triangles, np.eye(4), faces=tags)


#: A straight duct along x, 200 mm long and 40 mm square.
STRAIGHT = [(i, 0, 0) for i in range(5)]
#: A T: a stem along x from x = 0, into a bar along y, open at y = -80 and y = 120 mm.
TEE = [(i, 0, 0) for i in range(4)] + [(4, j, 0) for j in range(-2, 3)]
#: A U: in along x at y = 0, round at x = 160..200 mm and back along x at y = 120..160 mm.
U_BEND = [(i, 0, 0) for i in range(5)] + [(4, j, 0) for j in (1, 2)] + [(i, 3, 0) for i in range(5)]


def plane_face(ref, body, axis, side, plane_mm, near=None):
    """The job's face of the body's face in one plane: its area, centre and outward normal, as torno would answer. Of
    several in that plane, the one whose centre is nearest `near` (mm)."""
    pts = body.points * 1000
    found = []
    for tag in np.unique(body.faces):
        chosen = body.triangles[body.faces == tag]
        corners = pts[chosen]
        normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
        areas = np.linalg.norm(normal, axis=1) / 2
        n = normal.sum(axis=0)
        n /= np.linalg.norm(n)
        if np.isclose(n[axis], side) and np.allclose(corners[..., axis], plane_mm):
            centre = (areas @ corners.mean(axis=1)) / areas.sum()
            found.append({"ref": ref, "area": float(areas.sum()), "centre": centre.tolist(), "normal": n.round(9).tolist()})
    assert found, "no such face"
    if near is None:
        assert len(found) == 1, "more than one such face"
        return found[0]
    return min(found, key=lambda f: np.linalg.norm(np.subtract(f["centre"], near)))
