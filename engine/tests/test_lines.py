import math

import numpy as np
import pytest

from conftest import a_job, a_through_job
from shapes import STRAIGHT, a_body, a_surface
from tunel_kernel import air, inside, lines
from tunel_kernel.job import read


def a_grid(n=(40, 20, 20), cell=10.0, low=(-250.0, -100.0, -100.0)):
    return air.Grid(n=n, low_mm=np.array(low), cell_mm=cell)


def uniform(grid, velocity=(-20.0, 0.0, 0.0)):
    count = grid.count()
    return np.tile(np.array(velocity, dtype=float), (count, 1)), np.ones(count, dtype=bool)


def cells_of(grid, points_mm):
    f = np.floor((points_mm - grid.low_mm) / grid.cell_mm).astype(int)
    nx, ny, _ = grid.n
    return f[:, 0] + nx * (f[:, 1] + ny * f[:, 2])


@pytest.fixture
def job(write_job):
    return read(write_job(a_job(wind={"speed_ms": 20, "direction": [-1, 0, 0], "ahead": [1, 0, 0]})))


def test_in_a_uniform_field_every_line_is_straight_and_spans_what_is_kept(job):
    grid = a_grid()
    U, has_air = uniform(grid)
    traced = lines.trace(grid, U, has_air, job, (a_surface("body", size=50.0),))
    assert len(traced) == lines.ACROSS * lines.UP + lines.NEAR
    _, low, high = lines.kept_box(job, (a_surface("body", size=50.0),), grid.cell_mm)
    for line in traced:
        assert np.ptp(line[:, 1]) < 1e-6 and np.ptp(line[:, 2]) < 1e-6
        # From the front of what is kept to its back, to within a cell, though the grid reaches from 150 to -250.
        assert high[0] - grid.cell_mm <= line[0, 0] <= high[0] and low[0] <= line[-1, 0] <= low[0] + grid.cell_mm
        # Thinned: each point at least a cell from the one before.
        assert (np.linalg.norm(np.diff(line, axis=0), axis=1) >= grid.cell_mm - 1e-9).all()


def test_the_rake_is_across_the_items_a_quarter_of_l_ahead(job):
    grid = a_grid()
    seeds = lines.rake(grid, job, (a_surface("body", size=50.0),))
    assert seeds.shape == (lines.ACROSS * lines.UP, 3)
    # The cube is 50 mm from 0: a quarter of L ahead is x = 62.5, and the rake is 60 mm wide and high round its middle.
    assert seeds[:, 0] == pytest.approx(62.5)
    assert seeds[:, 1].min() > -5 - 1e-9 and seeds[:, 1].max() < 55 + 1e-9
    assert len(set(np.round(seeds[:, 1], 6))) == lines.ACROSS and len(set(np.round(seeds[:, 2], 6))) == lines.UP


def test_the_seeds_off_the_skin_are_a_cell_out_from_every_item(job):
    body, wing = a_surface("body", size=50.0), a_surface("wing", size=20.0, at=(200.0, 0.0, 0.0))
    seeds = lines.skin_seeds((body, wing), 10.0)
    assert seeds.shape == (lines.NEAR, 3)
    # Each is outside a cube, and a cell (10 mm) from its nearest face.
    for low, size in (((0, 0, 0), 50.0), ((200, 0, 0), 20.0)):
        mine = seeds[(np.abs(seeds - (np.array(low) + size / 2)).max(axis=1) < size)]
        assert len(mine) > 0
        out = np.maximum(np.array(low) - mine, mine - (np.array(low) + size)).max(axis=1)
        assert out == pytest.approx(10.0)
    # Spread by area: the wing's six faces have a sixth of the body's area and get about a sixth of their seeds.
    near_wing = (seeds[:, 0] > 150).sum()
    assert lines.NEAR / 7 - 3 <= near_wing <= lines.NEAR / 7 + 3


def test_a_line_round_a_thing_in_the_wind_is_kept_near_it_and_one_through_a_part_is_not(job):
    grid = a_grid()
    U, has_air = uniform(grid, (-20.0, 0.0, 0.0))
    body = a_surface("body", size=50.0)
    # The cube is 50 mm from 0, so L is 50: 0.4 L ahead, 1 L behind and 0.35 L round.
    frame, low, high = lines.kept_box(job, (body,))
    assert frame == pytest.approx(np.eye(3)) and low == pytest.approx([-50, -17.5, -17.5]) and high == pytest.approx([70, 67.5, 67.5])
    # On a grid of 10 mm cells, at least six of them each way.
    _, low, high = lines.kept_box(job, (body,), 10.0)
    assert low == pytest.approx([-60, -60, -60]) and high == pytest.approx([110, 110, 110])
    # A seed far to the side starts no line; one ahead is cut to the box.
    traced = lines.trace(grid, U, has_air, job, (body,), seeds=np.array([[60.0, 95.0, 125.0], [60.0, 25.0, 60.0]]))
    assert len(traced) == 1 and traced[0][:, 0].max() <= 110 and traced[0][:, 0].min() >= -60


def test_with_a_ground_no_seed_is_under_it(write_job):
    job = read(write_job(a_job(ground={"offset_mm": -1.0, "moving": True})))
    grid = a_grid(low=(-250.0, -100.0, -1.0))
    seeds = lines.rake(grid, job, (a_surface("body", size=50.0),))
    assert (seeds[:, 2] > -1.0).all()


def test_with_up_along_minus_z_the_ground_is_at_the_box_s_top_and_the_rake_stays_on_the_items(write_job):
    # A first part placed upside down: up is -z, so the ground (p . up = -51) is the plane z = 51, over the cube.
    job = read(write_job(a_job(up=[0, 0, -1], ground={"offset_mm": -51.0, "moving": True})))
    grid = a_grid(low=(-250.0, -100.0, -149.0))
    assert grid.box_mm()[1][2] == pytest.approx(51.0)
    seeds = lines.rake(grid, job, (a_surface("body", size=50.0),))
    # Not one under the ground, and the rake still spans the cube's height (0 to 50, widened by a fifth), its rows at
    # the middles of bands 12 mm high.
    assert (seeds[:, 2] < 51.0).all() and seeds[:, 2].min() < 6 and seeds[:, 2].max() > 45


@pytest.fixture
def whole_grid(monkeypatch):
    """Lines kept over all the grid: a 50 mm cube in 10 mm cells is too small for what is kept round it."""
    for name in ("KEEP_AHEAD", "KEEP_BEHIND", "KEEP_ROUND"):
        monkeypatch.setattr(lines, name, 10.0)


def test_no_line_has_a_point_where_there_is_no_air(job, whole_grid):
    grid = a_grid()
    points = grid.points_m() * 1000
    block = (np.abs(points[:, 0]) < 40) & (np.abs(points[:, 1] - 25) < 40) & (np.abs(points[:, 2] - 25) < 40)
    # The air parts round the block: it turns away from its middle as it nears it.
    off = points[:, 1] - 25
    U = np.column_stack([np.full(len(points), -20.0), 8 * np.sign(off) * np.exp(-((points[:, 0] / 60) ** 2)), np.zeros(len(points))])
    U[block] = np.nan
    has_air = ~block
    traced = lines.trace(grid, U, has_air, job, (a_surface("body", size=50.0),))
    assert traced
    for line in traced:
        assert has_air[cells_of(grid, line)].all()
    # Some meet the block and end there, before its downstream side.
    assert any(line[-1, 0] > 0 for line in traced)


def test_a_still_field_gives_no_lines(job):
    grid = a_grid()
    U, has_air = uniform(grid, (0.0, 0.0, 0.0))
    assert lines.trace(grid, U, has_air, job, (a_surface("body", size=50.0),)) == []


def test_lines_of_fewer_than_8_points_are_dropped(job):
    grid = a_grid(n=(5, 20, 20), low=(0.0, -100.0, -100.0))
    U, has_air = uniform(grid)
    assert lines.trace(grid, U, has_air, job, (a_surface("body", size=5.0),)) == []


def test_no_air_at_all_gives_no_lines(job):
    grid = a_grid()
    U, has_air = uniform(grid)
    assert lines.trace(grid, U * np.nan, ~has_air, job, (a_surface("body", size=50.0),)) == []


def test_speeds_are_the_field_s_at_each_point(job):
    grid = a_grid()
    U, has_air = uniform(grid, (-12.0, 5.0, 0.0))
    traced = lines.trace(grid, U, has_air, job, (a_surface("body", size=50.0),))
    for speeds in lines.speeds(grid, U, has_air, traced):
        assert speeds == pytest.approx(13.0)


def a_coarse_cube_case():
    """A cube of 49.8 mm round the origin on a grid of 10 mm cells. A cell is air where its middle is outside the cube, so
    the cells a mesher would call boundary ones, whose middles at 25 are outside, are air with 4.9 mm of the cube in
    them."""
    grid = a_grid()
    middles = grid.points_m() * 1000
    has_air = ~(np.abs(middles) < 24.9).all(axis=1)
    return grid, has_air, a_surface("body", size=49.8, at=(-24.9, -24.9, -24.9))


def test_a_line_aimed_at_a_body_s_face_or_corner_ends_before_it(job, whole_grid):
    grid, has_air, body = a_coarse_cube_case()
    U, _ = uniform(grid, (-20.0, -4.0, -3.0))
    seeds = np.array([[120.0, y, z] for y in range(10, 55, 5) for z in range(10, 55, 5)] + [[125.0, 49.9, 49.9], [124.0, 49.1, 48.7]])
    traced = lines.trace(grid, U, has_air, job, (body,), seeds=seeds)
    assert traced
    for line in traced:
        assert not inside.contains_many(body, line / 1000).any()
        assert not (np.abs(line) < 24.9).all(axis=1).any()
    # The test is not empty: some of them meet the cube, and end on its near side.
    met = [line for line in traced if line[-1, 0] > 0]
    assert len(met) > 10
    assert all(line[-1, 0] >= 24.9 - 3 * grid.cell_mm for line in met)


def test_a_line_in_a_through_study_ends_before_the_wall(write_job):
    body = a_body(STRAIGHT)
    job = read(write_job(a_through_job()))
    # Cells of 12 mm, whose middles at 38 are in the duct: the cell [32, 44] is air with 4 mm outside it.
    grid = air.Grid(n=(22, 5, 5), low_mm=np.array([-24.0, -4.0, -4.0]), cell_mm=12.0)
    middles = grid.points_m() * 1000
    has_air = (middles[:, 1:] > 0).all(axis=1) & (middles[:, 1:] < 40).all(axis=1) & (middles[:, 0] > 0) & (middles[:, 0] < 200)
    U, _ = uniform(grid, (20.0, 2.5, 0.0))
    seeds = np.array([[5.0, 18.0, 20.0], [5.0, 22.0, 20.0], [5.0, 26.0, 30.0]])
    traced = lines.trace(grid, U, has_air, job, (body,), seeds=seeds, still_ms=0.2)
    assert traced
    for line in traced:
        assert inside.contains_many(body, line / 1000).all()
    assert any(line[-1, 1] > 30 for line in traced)


def test_a_line_in_open_air_asks_nothing_of_the_surface(job, monkeypatch):
    def refuse(*_):
        raise AssertionError("a point in open air was tested against the surface")

    monkeypatch.setattr(inside, "contains_many", refuse)
    grid = a_grid()
    U, has_air = uniform(grid)
    assert len(lines.trace(grid, U, has_air, job, (a_surface("body", size=50.0),))) == lines.ACROSS * lines.UP + lines.NEAR


def test_only_the_points_in_or_beside_a_cell_with_no_air_are_tested(job, monkeypatch):
    grid, has_air, body = a_coarse_cube_case()
    U, _ = uniform(grid)
    asked = []
    real = inside.contains_many

    def noted(surface, points):
        asked.append(points * 1000)
        return real(surface, points)

    monkeypatch.setattr(inside, "contains_many", noted)
    seeds = np.array([[120.0, y, 0.0] for y in (0.0, 20.0, 60.0, 90.0)])
    lines.trace(grid, U, has_air, job, (body,), seeds=seeds)
    points = np.concatenate(asked)
    assert len(points)
    # The cube's no-air cells reach 20 mm, and a point beside one is within a cell of it.
    assert (np.abs(points).max(axis=1) <= 20 + grid.cell_mm + 1e-6).all()
    # The line at y = 90 never comes near, and costs nothing.
    assert not (points[:, 1] > 40).any()


@pytest.mark.real_grid
def test_the_points_of_the_largest_grid_stay_under_60_000(job):
    grid = air.Grid(n=(160, 80, 80), low_mm=np.array([-300.0, -100.0, -100.0]), cell_mm=2.5)
    U, has_air = uniform(grid, (-20.0, 1.0, 0.5))
    traced = lines.trace(grid, U, has_air, job, (a_surface("body", size=50.0),))
    assert len(traced) == lines.ACROSS * lines.UP + lines.NEAR
    assert sum(len(line) for line in traced) < 60_000
