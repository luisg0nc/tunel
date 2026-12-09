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
