import math
import os
import re
import subprocess

import numpy as np
import pytest

from conftest import a_job
from case_dict import Bad, parse, vector
from shapes import a_surface
from test_flavour import ESI, an_install
from tunel_kernel import case, flavour, surface
from tunel_kernel.job import read


@pytest.fixture
def solver(tmp_path):
    folder = an_install(tmp_path / "solver", exports=ESI)
    return flavour.find(str(folder), {"PATH": os.environ["PATH"], "HOME": str(tmp_path)}, known=())


def written(tmp_path, write_job, solver, surfaces=None, **changes):
    job = read(write_job(a_job(**changes)))
    work = tmp_path / "case"
    made = case.write(job, surfaces or (a_surface(),), solver, work)
    return job, made, work


def read_all(work):
    return {
        str(path.relative_to(work)): parse(path.read_text())
        for path in work.rglob("*")
        if path.is_file() and path.suffix != ".stl"
    }


def test_the_reader_of_the_tests_refuses_what_is_unbalanced():
    for bad in ("a { b 1; ", "a 1", "a (1 2;", "} a 1;", "a 1);"):
        with pytest.raises(Bad):
            parse(bad)
    assert parse("a { b (1 2); c x; }") == {"a": {"b": "( 1 2 )", "c": "x"}}


def test_every_file_parses(tmp_path, write_job, solver):
    _, _, work = written(tmp_path, write_job, solver, ground={"offset_mm": None, "moving": True})
    files = read_all(work)
    assert set(files) == {
        "system/blockMeshDict",
        "system/surfaceFeatureExtractDict",
        "system/snappyHexMeshDict",
        "system/controlDict",
        "system/fvSchemes",
        "system/fvSolution",
        "system/decomposeParDict",
        "constant/transportProperties",
        "constant/turbulenceProperties",
        "0.orig/U",
        "0.orig/p",
        "0.orig/k",
        "0.orig/omega",
        "0.orig/nut",
    }
    for name, entries in files.items():
        assert entries["FoamFile"]["object"] == name.split("/")[-1]


def test_the_inlet_s_velocity_is_the_job_s(tmp_path, write_job, solver):
    _, _, work = written(tmp_path, write_job, solver)
    u = parse((work / "0.orig" / "U").read_text())
    assert u["boundaryField"]["inlet"]["type"] == "fixedValue"
    assert vector(u["boundaryField"]["inlet"]["value"]) == pytest.approx([-27.8, 0, 0])
    assert vector(u["internalField"]) == pytest.approx([-27.8, 0, 0])
    assert u["boundaryField"]["outlet"]["type"] == "inletOutlet"
    assert u["boundaryField"]["sides"]["type"] == "slip"
    assert u["boundaryField"]['"part_.*"']["type"] == "noSlip"
    p = parse((work / "0.orig" / "p").read_text())
    assert p["boundaryField"]["outlet"] == {"type": "fixedValue", "value": "uniform 0"}


def block(work):
    """The block's corners, and each patch's type and faces."""
    text = (work / "system" / "blockMeshDict").read_text()
    corners = np.array([vector("(" + p) for p in parse(text)["vertices"].strip("( )").split(") (")])
    patches = {}
    for name, kind, faces in re.findall(r"(\w+)\s*\{\s*type (\w+);\s*faces \((.*?)\);", text.split("boundary", 1)[1], re.S):
        patches[name] = (kind, [[int(v) for v in face.split()] for face in re.findall(r"\(([\d ]+)\)", faces)])
    return corners, patches


def test_the_inlet_is_the_face_the_air_comes_in_by(tmp_path, write_job, solver):
    _, _, work = written(tmp_path, write_job, solver)
    corners, patches = block(work)
    inlet = corners[patches["inlet"][1][0]].mean(axis=0)
    outlet = corners[patches["outlet"][1][0]].mean(axis=0)
    # The air moves along -x: it comes in at the highest x, 2 L ahead of the cube, and leaves 5.5 L behind it.
    assert inlet[0] == pytest.approx(0.1 + 2 * 0.1) and outlet[0] == pytest.approx(0 - 5.5 * 0.1)


def test_each_block_face_turns_out(tmp_path, write_job, solver):
    _, _, work = written(tmp_path, write_job, solver)
    corners, patches = block(work)
    faces = [face for _, listed in patches.values() for face in listed]
    assert len(faces) == 6 and set(patches) == {"inlet", "outlet", "sides", "top", "bottom"}
    middle = corners.mean(axis=0)
    for face in faces:
        p = corners[face]
        normal = np.cross(p[1] - p[0], p[2] - p[0])
        assert normal @ (p.mean(axis=0) - middle) > 0


def test_a_moving_ground_is_a_wall_at_the_wind_s_speed(tmp_path, write_job, solver):
    _, made, work = written(tmp_path, write_job, solver, ground={"offset_mm": None, "moving": True})
    _, patches = block(work)
    assert patches["ground"][0] == "wall" and "bottom" not in patches
    u = parse((work / "0.orig" / "U").read_text())["boundaryField"]
    assert u["ground"]["type"] == "fixedValue" and vector(u["ground"]["value"]) == pytest.approx([-27.8, 0, 0])
    assert parse((work / "0.orig" / "nut").read_text())["boundaryField"]["ground"]["type"] == "nutUSpaldingWallFunction"
    # Put one of the finest cells under the cube, so that it does not stand on the ground in a face.
    finest_mm = made.sizes.cell / 2**made.sizes.surface_level * 1000
    assert made.ground_mm == pytest.approx(-finest_mm, rel=0.05)


def test_a_still_ground_has_no_slip(tmp_path, write_job, solver):
    _, _, work = written(tmp_path, write_job, solver, ground={"offset_mm": -40.0, "moving": False})
    u = parse((work / "0.orig" / "U").read_text())["boundaryField"]
    assert u["ground"] == {"type": "noSlip"}


def test_free_air_has_no_ground(tmp_path, write_job, solver):
    _, made, work = written(tmp_path, write_job, solver)
    assert "ground" not in (work / "system" / "blockMeshDict").read_text()
    u = parse((work / "0.orig" / "U").read_text())["boundaryField"]
    assert "ground" not in u and u["bottom"]["type"] == "slip"
    assert made.ground_mm is None


def test_pitch_takes_the_free_stream_on_every_face(tmp_path, write_job, solver):
    pitch = math.radians(10)
    _, _, work = written(tmp_path, write_job, solver, wind={"speed_ms": 30, "direction": [-math.cos(pitch), 0, -math.sin(pitch)], "ahead": [1, 0, 0]})
    u = parse((work / "0.orig" / "U").read_text())["boundaryField"]
    p = parse((work / "0.orig" / "p").read_text())["boundaryField"]
    for patch in ("inlet", "outlet", "sides", "top", "bottom"):
        assert u[patch]["type"] == "freestreamVelocity" and p[patch]["type"] == "freestreamPressure"
        assert vector(u[patch]["freestreamValue"]) == pytest.approx([-30 * math.cos(pitch), 0, -30 * math.sin(pitch)])


def wake_corners(work):
    text = (work / "constant" / "triSurface" / "wake.stl").read_text()
    return np.array([[float(v) for v in line.split()[1:]] for line in text.splitlines() if line.strip().startswith("vertex")])


def test_with_yaw_the_box_stays_along_ahead_and_the_air_crosses_it(tmp_path, write_job, solver):
    yaw = math.radians(10)
    air = [-math.cos(yaw), -math.sin(yaw), 0]
    _, _, work = written(tmp_path, write_job, solver, wind={"speed_ms": 30, "direction": air, "ahead": [1, 0, 0]}, ground={"offset_mm": None, "moving": True})
    corners, patches = block(work)
    # The box is square to the way the thing travels: its corners have two x and two y each.
    assert len(set(np.round(corners[:, 0], 9))) == 2 and len(set(np.round(corners[:, 1], 9))) == 2
    inlet = corners[patches["inlet"][1][0]].mean(axis=0)
    assert inlet[0] == pytest.approx(corners[:, 0].max())
    u = parse((work / "0.orig" / "U").read_text())["boundaryField"]
    for patch in ("inlet", "outlet", "sides", "top"):
        assert u[patch]["type"] == "freestreamVelocity"
        assert vector(u[patch]["freestreamValue"]) == pytest.approx([30 * v for v in air])
    # The road runs under the thing the way it travels, at the air's speed along that way.
    assert vector(u["ground"]["value"]) == pytest.approx([-30 * math.cos(yaw), 0, 0])
    # The wake's refinement leans the way the air goes: past the cube's side, by the yaw over the wake's length.
    wake = wake_corners(work)
    assert wake[:, 1].min() == pytest.approx(-case.WAKE_MARGIN * 0.1 - math.tan(yaw) * case.WAKE * 0.1, rel=1e-6)
    assert wake[:, 1].max() == pytest.approx(0.1 + case.WAKE_MARGIN * 0.1)


def test_with_no_yaw_the_wake_is_straight_behind(tmp_path, write_job, solver):
    _, _, work = written(tmp_path, write_job, solver)
    wake = wake_corners(work)
    assert wake[:, 1].min() == pytest.approx(-case.WAKE_MARGIN * 0.1) and wake[:, 0].min() == pytest.approx(-case.WAKE * 0.1)


def test_the_box_lies_along_the_level_part_of_ahead(tmp_path, write_job, solver):
    climb = math.radians(20)
    way = [math.cos(climb), 0, math.sin(climb)]
    _, _, work = written(tmp_path, write_job, solver, wind={"speed_ms": 30, "direction": [-v for v in way], "ahead": way})
    corners, patches = block(work)
    assert len(set(np.round(corners[:, 0], 9))) == 2 and len(set(np.round(corners[:, 2], 9))) == 2
    assert corners[patches["inlet"][1][0]].mean(axis=0)[0] == pytest.approx(corners[:, 0].max())


def test_the_stl_is_in_metres_one_file_to_an_item(tmp_path, write_job, solver):
    _, made, work = written(tmp_path, write_job, solver, surfaces=(a_surface("body"), a_surface("wing", at=(300, 0, 0))))
    folder = work / "constant" / "triSurface"
    assert sorted(p.name for p in folder.iterdir()) == ["part_body.stl", "part_wing.stl", "wake.stl"]
    text = (folder / "part_wing.stl").read_text()
    assert text.startswith("solid part_wing\n")
    vertices = np.array([line.split()[1:] for line in text.splitlines() if line.strip().startswith("vertex")], dtype=float)
    assert vertices.min(axis=0) == pytest.approx([0.3, 0, 0]) and vertices.max(axis=0) == pytest.approx([0.4, 0.1, 0.1])


def test_one_forces_object_for_each_item_and_one_for_all(tmp_path, write_job, solver):
    _, made, work = written(tmp_path, write_job, solver, surfaces=(a_surface("body"), a_surface("wing", at=(300, 0, 0))))
    functions = parse((work / "system" / "controlDict").read_text())["functions"]
    forces = {name: f for name, f in functions.items() if f["type"] == "forces"}
    assert set(forces) == {"forces_all", "forces_0", "forces_1"}
    assert forces["forces_0"]["patches"] == '( "part_body(_part_body)?" )'
    assert forces["forces_all"]["patches"] == '( "part_.*" )'
    assert forces["forces_all"]["rhoInf"] == "1.225"
    assert functions["skin"]["formatOptions"]["vtk"] == {"format": "ascii", "legacy": "true"}
    assert set(functions["skin"]["surfaces"]) == {"part_body", "part_wing"}


@pytest.mark.parametrize("yaw", [False, True])
def test_the_free_stream_s_pressure_is_the_inlet_s_mean(tmp_path, write_job, solver, yaw):
    """Only the outlet is held at 0: the free stream's pressure carries the losses of the whole box (a tenth of the
    dynamic pressure round a cube in a real run), so the pressure coefficient is taken from the inlet's mean."""
    wind = {"speed_ms": 27.8, "direction": [-0.984807753, -0.173648178, 0], "ahead": [1, 0, 0]} if yaw else None
    _, _, work = written(tmp_path, write_job, solver, **({"wind": wind} if wind else {}))
    functions = parse((work / "system" / "controlDict").read_text())["functions"]
    assert functions["freestream"] == {
        "type": "surfaceFieldValue", "libs": "( fieldFunctionObjects )", "regionType": "patch", "name": "inlet",
        "operation": "areaAverage", "fields": "( p )", "writeFields": "false", "writeControl": "timeStep",
        "writeInterval": "1", "log": "false",
    }


def test_the_moments_are_about_the_items_middle_on_the_ground(tmp_path, write_job, solver):
    _, made, work = written(tmp_path, write_job, solver, ground={"offset_mm": None, "moving": True})
    assert made.centre == pytest.approx([0.05, 0.05, made.ground_mm / 1000])
    _, made, work = written(tmp_path / "free", write_job, solver)
    assert made.centre == pytest.approx([0.05, 0.05, 0.05])


def test_the_steps_are_in_order(tmp_path, write_job, solver, monkeypatch):
    monkeypatch.setattr(case, "physical_cores", lambda: 8)
    _, made, _ = written(tmp_path, write_job, solver, threads=30)
    assert [(s.stage, s.name) for s in made.steps] == [
        ("mesh", "blockMesh"),
        ("mesh", "surfaceFeatureExtract"),
        ("mesh", "decomposePar"),
        ("mesh", "snappyHexMesh"),
        ("mesh", "checkMesh"),
        ("start", "potentialFoam"),
        ("solve", "simpleFoam"),
    ]
    assert made.processes == 8
    assert made.steps[3].argv == ["mpirun", "-np", "8", "snappyHexMesh", "-overwrite", "-parallel"]
    assert parse((tmp_path / "case" / "system" / "decomposeParDict").read_text())["numberOfSubdomains"] == "8"


def test_one_thread_runs_with_no_mpi(tmp_path, write_job, solver):
    _, made, _ = written(tmp_path, write_job, solver, threads=1)
    assert [s.name for s in made.steps] == ["blockMesh", "surfaceFeatureExtract", "snappyHexMesh", "checkMesh", "potentialFoam", "simpleFoam"]
    assert made.steps[-1].argv == ["simpleFoam"]


@pytest.mark.parametrize("mesh", ["quick", "normal", "fine"])
def test_the_estimate_is_near_the_aim(tmp_path, write_job, solver, mesh):
    job = read(write_job(a_job(mesh=mesh)))
    for surfaces in ((a_surface(),), (a_surface("a"), a_surface("b", at=(0, 300, 0), size=40))):
        estimate = case.estimate(job, surfaces)
        assert case.AIMS[mesh] / 2 <= estimate <= case.AIMS[mesh] * 2


def test_the_cap_of_iterations_by_mesh(tmp_path, write_job, solver):
    for mesh, cap in (("quick", 500), ("normal", 1500), ("fine", 3000)):
        _, _, work = written(tmp_path / mesh, write_job, solver, mesh=mesh)
        assert parse((work / "system" / "controlDict").read_text())["endTime"] == str(cap)


def test_stop_now_rewrites_the_control(tmp_path, write_job, solver):
    job, made, work = written(tmp_path, write_job, solver)
    case.stop_now(made, job)
    control = parse((work / "system" / "controlDict").read_text())
    assert control["stopAt"] == "writeNow" and "forces_all" in control["functions"]


def test_the_fields_are_placed_in_each_piece(tmp_path, write_job, solver, monkeypatch):
    monkeypatch.setattr(case, "physical_cores", lambda: 4)
    _, made, work = written(tmp_path, write_job, solver, threads=4)
    for i in range(4):
        (work / f"processor{i}" / "constant").mkdir(parents=True)
    case.place_fields(made)
    assert sorted(p.name for p in (work / "processor3" / "0").iterdir()) == ["U", "k", "nut", "omega", "p"]


def test_the_point_kept_is_in_the_air_ahead(tmp_path, write_job, solver):
    _, made, work = written(tmp_path, write_job, solver)
    snappy = parse((work / "system" / "snappyHexMeshDict").read_text())
    inside = vector(snappy["castellatedMeshControls"]["locationInMesh"])
    # Ahead of the cube (the air comes from +x), within the box.
    assert 0.1 < inside[0] < 0.3


@pytest.mark.parametrize("wind", [
    {"speed_ms": 20, "direction": [-1, 0, 0], "ahead": [1, 0, 0]},
    {"speed_ms": 20, "direction": [-0.9659258, -0.2588190, 0], "ahead": [1, 0, 0]},
])
def test_the_point_kept_is_held_off_the_block_s_own_cells(tmp_path, write_job, solver, wind):
    from test_case_through import held_off_the_block_s_cells

    _, made, work = written(tmp_path, write_job, solver, wind=wind)
    snappy = parse((work / "system" / "snappyHexMeshDict").read_text())
    held_off_the_block_s_cells(work, np.array(vector(snappy["castellatedMeshControls"]["locationInMesh"])))


@pytest.mark.openfoam
@pytest.mark.gmsh
def test_the_case_of_a_cube_passes_check_mesh(tmp_path, write_job):
    solver = flavour.find(None)
    job = read(write_job(a_job(threads=2)))
    made = case.write(job, (a_surface(),), solver, tmp_path / "case")
    for step in made.steps[:-2]:
        done = subprocess.run(step.argv, cwd=made.folder, env=dict(solver.env), capture_output=True, text=True, timeout=1800)
        assert done.returncode == 0, done.stdout[-2000:]
    assert "Mesh OK" in done.stdout


FIELD_FILES = ("U", "p", "k", "omega", "nut")


@pytest.mark.parametrize("threads", [1, 4])
@pytest.mark.parametrize("ground", [None, {"offset_mm": None, "moving": True}])
def test_every_field_takes_esi_s_constraint_types_first(tmp_path, write_job, solver, threads, ground, monkeypatch):
    """In parallel the mesher makes processor patches, which no field names: ESI's `setConstraintTypes` gives each its
    type by its group, as ESI's own tutorials do."""
    monkeypatch.setattr(case, "physical_cores", lambda: threads)
    _, _, work = written(tmp_path, write_job, solver, threads=threads, ground=ground)
    for name in FIELD_FILES:
        boundary = parse((work / "0.orig" / name).read_text())["boundaryField"]
        assert list(boundary.items())[0] == ("#includeEtc", '"caseDicts/setConstraintTypes"'), name


@pytest.mark.parametrize("ground", [None, {"offset_mm": None, "moving": False}])
def test_every_patch_the_case_makes_has_an_entry_in_every_field(tmp_path, write_job, solver, ground):
    _, made, work = written(tmp_path, write_job, solver, surfaces=(a_surface("body"), a_surface("wing", at=(300, 0, 0))), ground=ground)
    _, patches = block(work)
    for name in FIELD_FILES:
        boundary = parse((work / "0.orig" / name).read_text())["boundaryField"]
        for patch in patches:
            assert patch in boundary, (name, patch)
        # The items' patches, however the mesher names them.
        assert '"part_.*"' in boundary
        assert all(re.fullmatch("part_.*", f"{n}_{n}") for n in made.names)


def finest_mm(made):
    return made.sizes.cell / 2**made.sizes.surface_level * 1000


@pytest.mark.parametrize("share", [0.0, 0.5, 0.999])
def test_a_ground_given_within_one_cell_of_the_lowest_point_is_put_one_cell_under_it(tmp_path, write_job, solver, share):
    first = written(tmp_path / "a", write_job, solver, ground={"offset_mm": None, "moving": True})[1]
    cell = finest_mm(first)
    _, made, _ = written(tmp_path / "b", write_job, solver, ground={"offset_mm": -share * cell, "moving": True})
    # One of its own finest cells under the cube, which may differ a little from the first's: the box is another.
    assert made.ground_mm == pytest.approx(-finest_mm(made), rel=0.01) and made.ground_mm == pytest.approx(-cell, rel=0.01)


def test_a_ground_given_further_down_stays_where_it_was_given(tmp_path, write_job, solver):
    _, made, _ = written(tmp_path, write_job, solver, ground={"offset_mm": -40.0, "moving": False})
    assert made.ground_mm == pytest.approx(-40.0)
