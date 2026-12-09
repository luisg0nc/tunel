import math
import os

import numpy as np
import pytest

import air_file
from case_dict import parse
from conftest import a_job
from shapes import CORNERS, CUBE
from test_flavour import ESI, an_install
from tunel_kernel import air, case, flavour, read, surface
from tunel_kernel.job import read as read_job


def a_body(size_mm=(4200.0, 1800.0, 1200.0), at=(0.0, 0.0, 0.0)):
    return surface.made("body", CORNERS * np.array(size_mm) + np.array(at), CUBE.copy(), np.eye(4))


@pytest.mark.real_grid
def test_the_grid_of_a_4_2_m_body_at_quick(write_job):
    job = read_job(write_job(a_job()))
    grid = air.grid(job, (a_body(),), ground_mm=None)
    assert grid.n[0] == 96 and grid.n[1] <= 48 and grid.n[2] <= 48
    low, high = grid.box_mm()
    L = 4200
    # 1 L ahead (the thing travels along +x), 3 L behind, 1 L to each side, above and, in free air, below.
    assert high[0] >= 4200 + L - 1e-6 and low[0] <= -3 * L + 1e-6
    assert low[1] <= -L + 1e-6 and high[1] >= 1800 + L - 1e-6
    assert high[2] >= 1200 + L - 1e-6 and low[2] <= -L + 1e-6
    # The cells are cubes, and the box is no bigger than it needs to be by more than a cell on each side.
    sides = (high - low) / np.array(grid.n)
    assert sides == pytest.approx([grid.cell_mm] * 3, rel=0.01)
    assert (high - low)[0] <= 5 * L + 2 * grid.cell_mm


@pytest.mark.real_grid
def test_a_normal_grid_is_160_80_80_at_most(write_job):
    job = read_job(write_job(a_job(mesh="normal")))
    grid = air.grid(job, (a_body(),), ground_mm=None)
    assert grid.n[0] == 160 and grid.n[1] <= 80 and grid.n[2] <= 80


def test_with_a_ground_the_floor_is_the_ground(write_job):
    job = read_job(write_job(a_job(ground={"offset_mm": -40.0, "moving": True})))
    grid = air.grid(job, (a_body(),), ground_mm=-40.0)
    low, high = grid.box_mm()
    assert low[2] == pytest.approx(-40.0) and high[2] >= 1200 + 4200
    assert (grid.points_m()[:, 2] > -0.040).all()


def test_the_grid_s_points_are_the_cells_middles_x_fastest(write_job):
    job = read_job(write_job(a_job()))
    grid = air.grid(job, (a_body(),), ground_mm=None)
    points = grid.points_m()
    assert len(points) == math.prod(grid.n)
    cell = grid.cell_mm / 1000
    low = grid.box_mm()[0] / 1000
    assert points[0] == pytest.approx(low + cell / 2)
    assert points[1] - points[0] == pytest.approx([cell, 0, 0])
    assert points[grid.n[0]] - points[0] == pytest.approx([0, cell, 0])


def test_a_turned_way_still_covers_the_items(write_job):
    job = read_job(write_job(a_job(wind={"speed_ms": 20, "direction": [0, -1, 0], "ahead": [0, 1, 0]})))
    grid = air.grid(job, (a_body(),), ground_mm=None)
    low, high = grid.box_mm()
    L = 1800  # Its length along ahead.
    assert high[1] >= 1800 + L - 1e-6 and low[1] <= -3 * L + 1e-6
    assert low[0] <= -L + 1e-6 and high[0] >= 4200 + L - 1e-6


# The cloud ------------------------------------------------------------------------------------------------------------


def small_grid(write_job, **changes):
    job = read_job(write_job(a_job(**changes)))
    grid = air.Grid(n=(6, 4, 3), low_mm=np.array([-100.0, -200.0, 0.0]), cell_mm=50.0)
    return job, grid


def write_cloud(folder, grid, keep, header=True, separate=True, time="150", shuffle=False):
    """The sampled cloud as the raw writer leaves it, for the points `keep` says: U = (index, 0, 0), p = -index."""
    out = folder / time
    out.mkdir(parents=True)
    points = grid.points_m()
    order = np.flatnonzero(keep)
    if shuffle:
        order = order[::-1]
    rows_p = [f"{x:.8g} {y:.8g} {z:.8g} {-float(i):.8g}" for i in order for x, y, z in [points[i]]]
    rows_u = [f"{x:.8g} {y:.8g} {z:.8g} {float(i):.8g} 0 0" for i in order for x, y, z in [points[i]]]
    if separate:
        head_p = ["# p  ", "# POINT_DATA %d" % len(order), "# x y z  p"] if header else []
        head_u = ["# U  ", "# POINT_DATA %d" % len(order), "# x y z  U_x U_y U_z"] if header else []
        (out / "p_cloud.raw").write_text("\n".join(head_p + rows_p) + "\n")
        (out / "U_cloud.raw").write_text("\n".join(head_u + rows_u) + "\n")
    else:
        rows = [f"{p} {u.split(' ', 3)[3]}" for p, u in zip(rows_p, rows_u)]
        head = ["# x y z  p  U_x U_y U_z"] if header else []
        (out / "cloud_p_U.xy").write_text("\n".join(head + rows) + "\n")


@pytest.mark.parametrize("header", [True, False])
@pytest.mark.parametrize("separate", [True, False])
def test_the_cloud_marks_the_points_the_solver_did_not_answer_as_no_air(tmp_path, write_job, header, separate):
    _, grid = small_grid(write_job)
    count = math.prod(grid.n)
    keep = np.arange(count) % 3 != 0
    write_cloud(tmp_path, grid, keep, header=header, separate=separate)
    U, p, has_air = read.cloud(tmp_path, grid)
    assert (has_air == keep).all()
    assert (U[keep, 0] == np.flatnonzero(keep)).all() and (p[keep] == -np.flatnonzero(keep)).all()
    assert np.isnan(U[~keep]).all() and np.isnan(p[~keep]).all()


def test_the_cloud_is_put_back_by_its_coordinates_not_its_order(tmp_path, write_job):
    _, grid = small_grid(write_job)
    keep = np.ones(math.prod(grid.n), dtype=bool)
    write_cloud(tmp_path, grid, keep, shuffle=True)
    U, p, has_air = read.cloud(tmp_path, grid)
    assert has_air.all() and (U[:, 0] == np.arange(len(keep))).all()


def test_the_cloud_is_read_at_its_newest_time_and_under_a_region_folder(tmp_path, write_job):
    _, grid = small_grid(write_job)
    keep = np.ones(math.prod(grid.n), dtype=bool)
    write_cloud(tmp_path / "region0", grid, keep, time="20")
    newest = np.arange(len(keep)) % 2 == 0
    write_cloud(tmp_path / "region0", grid, newest, time="150")
    _, _, has_air = read.cloud(tmp_path, grid)
    assert (has_air == newest).all()


def test_a_point_off_the_grid_or_not_finite_is_no_air(tmp_path, write_job):
    _, grid = small_grid(write_job)
    out = tmp_path / "1"
    out.mkdir()
    x, y, z = grid.points_m()[0]
    (out / "p_cloud.raw").write_text(f"# x y z  p\n{x + 0.02:.8g} {y} {z} 3\n{x} {y} {z} nan\n9 9 9 1\n")
    (out / "U_cloud.raw").write_text(f"# x y z  U_x U_y U_z\n{x} {y} {z} 1 0 0\n")
    _, _, has_air = read.cloud(tmp_path, grid)
    assert not has_air.any()


def test_no_cloud_is_an_error(tmp_path, write_job):
    _, grid = small_grid(write_job)
    with pytest.raises(ValueError):
        read.cloud(tmp_path, grid)


# The file -------------------------------------------------------------------------------------------------------------


def test_the_air_file_gives_back_speeds_within_a_step(tmp_path, write_job):
    job, grid = small_grid(write_job)
    count = math.prod(grid.n)
    rng = np.random.default_rng(3)
    U = rng.normal(0, 15, (count, 3))
    p = rng.normal(0, 200, count)
    has_air = np.arange(count) % 5 != 0
    told = air.write(grid, U, p, has_air, job, tmp_path / "air.bin")
    back = air_file.read((tmp_path / "air.bin").read_bytes())
    speed = np.linalg.norm(U, axis=1)
    assert back.n == grid.n
    assert back.box_min == pytest.approx(grid.box_mm()[0]) and back.box_max == pytest.approx(grid.box_mm()[1])
    assert back.speed_max == pytest.approx(speed[has_air].max(), rel=1e-6)
    assert np.abs(back.speed[has_air] - speed[has_air]).max() <= back.speed_max / 254 / 2 + 1e-4
    cp = p / (0.5 * job.wind.speed_ms**2)
    assert np.abs(back.cp[has_air] - cp[has_air]).max() <= (back.p_max - back.p_min) / 254 / 2 + 1e-4
    assert np.isnan(back.speed[~has_air]).all() and np.isnan(back.cp[~has_air]).all()
    assert told == {
        "n": list(grid.n),
        "box_mm": {"min": pytest.approx(list(grid.box_mm()[0])), "max": pytest.approx(list(grid.box_mm()[1]))},
        "speed_max_ms": pytest.approx(speed[has_air].max(), rel=1e-3),
        "cp_min": pytest.approx(cp[has_air].min(), rel=1e-3),
        "cp_max": pytest.approx(cp[has_air].max(), rel=1e-3),
    }


def test_no_air_at_all_is_still_a_lawful_file(tmp_path, write_job):
    job, grid = small_grid(write_job)
    count = math.prod(grid.n)
    told = air.write(grid, np.full((count, 3), np.nan), np.full(count, np.nan), np.zeros(count, bool), job, tmp_path / "air.bin")
    back = air_file.read((tmp_path / "air.bin").read_bytes())
    assert np.isnan(back.speed).all()
    assert told["speed_max_ms"] > 0 and told["cp_min"] < told["cp_max"]


def test_the_largest_air_file_is_2_048_064_bytes(tmp_path, write_job):
    job = read_job(write_job(a_job()))
    grid = air.Grid(n=(160, 80, 80), low_mm=np.zeros(3), cell_mm=10.0)
    count = math.prod(grid.n)
    air.write(grid, np.ones((count, 3)), np.zeros(count), np.ones(count, bool), job, tmp_path / "air.bin")
    assert (tmp_path / "air.bin").stat().st_size == 2_048_064


# The case -------------------------------------------------------------------------------------------------------------


@pytest.fixture
def solver(tmp_path):
    folder = an_install(tmp_path / "solver", exports=ESI)
    return flavour.find(str(folder), {"PATH": os.environ["PATH"], "HOME": str(tmp_path)}, known=())


def test_the_case_samples_u_and_p_at_the_grid_s_points_at_the_end(tmp_path, write_job, solver):
    job = read_job(write_job(a_job(ground={"offset_mm": None, "moving": True})))
    from shapes import a_surface

    made = case.write(job, (a_surface("body"),), solver, tmp_path / "case")
    sampled = parse((tmp_path / "case" / "system" / "controlDict").read_text())["functions"]["air"]
    assert sampled["type"] == "sets" and sampled["libs"] == "( sampling )"
    assert sampled["writeControl"] == "writeTime"
    assert sampled["fields"] == "( p U )" and sampled["interpolationScheme"] == "cellPoint"
    assert sampled["setFormat"] == "raw" and sampled["formatOptions"]["raw"] == {"buffer": "false", "precision": "8"}
    cloud = sampled["sets"]["cloud"]
    assert cloud["type"] == "cloud" and cloud["axis"] == "xyz"
    points = np.array([float(v) for v in cloud["points"].replace("(", " ").replace(")", " ").split()]).reshape(-1, 3)
    # Every point of the grid that is over the ground, in metres.
    over = made.grid.points_m()[:, 2] > made.ground_mm / 1000
    assert len(points) == over.sum() and points == pytest.approx(made.grid.points_m()[over], abs=1e-7)
    # A settled run that is stopped samples too: the rewrite keeps it.
    case.stop_now(made, job)
    again = parse((tmp_path / "case" / "system" / "controlDict").read_text())["functions"]["air"]
    assert again == sampled
