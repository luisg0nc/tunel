import math

import numpy as np
import pytest

from conftest import a_job
from shapes import a_surface
from tunel_kernel import air, lines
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


def test_in_a_uniform_field_every_line_is_straight_and_spans_the_box(job):
    grid = a_grid()
    U, has_air = uniform(grid)
    traced = lines.trace(grid, U, has_air, job, (a_surface("body", size=50.0),))
    assert len(traced) == 12 * 10
    low, high = grid.box_mm()
    for line in traced:
        assert np.ptp(line[:, 1]) < 1e-6 and np.ptp(line[:, 2]) < 1e-6
        # From the face the air comes in by to the one it leaves by, to within a step and a cell.
        assert line[0, 0] >= high[0] - 1.5 * grid.cell_mm and line[-1, 0] <= low[0] + 1.5 * grid.cell_mm
        # Thinned: each point at least a cell from the one before.
        assert (np.linalg.norm(np.diff(line, axis=0), axis=1) >= grid.cell_mm - 1e-9).all()


def test_the_rake_is_across_the_items_a_quarter_of_l_ahead(job):
    grid = a_grid()
    U, has_air = uniform(grid)
    seeds = lines.rake(grid, job, (a_surface("body", size=50.0),))
    assert seeds.shape == (120, 3)
    # The cube is 50 mm from 0: a quarter of L ahead is x = 62.5, and the rake is 60 mm wide and high round its middle.
    assert seeds[:, 0] == pytest.approx(62.5)
    assert seeds[:, 1].min() > -5 - 1e-9 and seeds[:, 1].max() < 55 + 1e-9
    assert len(set(np.round(seeds[:, 1], 6))) == 12 and len(set(np.round(seeds[:, 2], 6))) == 10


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
    # Not one under the ground, and the rake still spans the cube's height (0 to 50, widened by a fifth).
    assert (seeds[:, 2] < 51.0).all() and seeds[:, 2].min() < 0 and seeds[:, 2].max() > 45


def test_no_line_has_a_point_where_there_is_no_air(job):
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


@pytest.mark.real_grid
def test_the_points_of_the_largest_grid_stay_under_60_000(job):
    grid = air.Grid(n=(160, 80, 80), low_mm=np.array([-300.0, -100.0, -100.0]), cell_mm=2.5)
    U, has_air = uniform(grid, (-20.0, 1.0, 0.5))
    traced = lines.trace(grid, U, has_air, job, (a_surface("body", size=50.0),))
    assert len(traced) == 120
    assert sum(len(line) for line in traced) < 60_000
