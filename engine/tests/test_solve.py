"""`solve` whole, with the programs replaced by a stand-in that writes what a run would: the log's lines, the forces,
the skin's VTK and y+."""

import json
import math
import re
import os
import subprocess
from pathlib import Path

import numpy as np
import pytest

from conftest import IDENTITY, a_job
from case_dict import parse
import air_file
from result_schema import check
from shapes import a_surface
from test_flavour import ESI, an_install
from test_logs import solving
from tunel_kernel import __main__ as engine
from tunel_kernel import flavour, glb, run, surface
from tunel_kernel.events import EngineError
from tunel_kernel.job import read

DRAG = 0.5 * 1.225 * 27.8**2 * 0.01 * 1.05


class StandIn:
    """The programs of a run. `diverge_at` makes the solver's residuals run away there."""

    def __init__(self, diverge_at=None, fail=None, layers=True, yplus=True, cloud=True, p_inf=0.0, patches=None):
        self.diverge_at = diverge_at
        #: The free stream's pressure (over density), which the whole box carries: only the outlet is held at 0.
        self.p_inf = p_inf
        #: checkMesh's table of the patches that kept faces, as lines; None prints none.
        self.patches = patches
        self.fail = fail
        #: Whether the mesher prints its table of layers, whether the solver writes y+, and the sampled air.
        self.layers = layers
        self.yplus = yplus
        self.cloud = cloud
        self.ran: list[str] = []

    def __call__(self, argv, *, cwd, env, log, timeout_s, on_line=lambda _: None):
        name = next(word for word in argv if word[0].isalpha() and word not in ("mpirun",) and not word.startswith("-") and not word.isdigit())
        self.ran.append(name)
        assert env["FOAM_API"] == "2606"
        if self.fail == name:
            for line in ["--> FOAM FATAL ERROR: (openfoam-2606)", "Cannot find patchField entry for inlet", "", "FOAM exiting"]:
                on_line(line)
            return 1
        if name == "snappyHexMesh" and self.layers:
            for line in ["Refinement phase", "Morphing phase", "Shrinking and layer addition phase",
                         "patch      faces        layers        overall thickness",
                         "                          target   mesh     [m]       [%]",
                         "-----      -----    -----    ----     ---       ---",
                         "part_body  3000     1        0.8      0.002     80", ""]:
                on_line(line)
        elif name == "checkMesh":
            on_line("    cells:            512340")
            for line in self.patches or []:
                on_line(line)
            on_line("Mesh OK.")
        elif name == "simpleFoam":
            self.solve(Path(cwd), on_line)
        return 0

    def solve(self, case, on_line):
        text = (case / "system" / "controlDict").read_text()
        # The cloud's points are read apart: the tests' parser is slow on a quarter of a million of them.
        cloud = re.search(r"points\s+\(\n(.*?)\n\);", text, re.S)
        points = np.array(cloud.group(1).replace("(", " ").replace(")", " ").split(), dtype=float).reshape(-1, 3)
        control = parse(text[: cloud.start()] + "points ();" + text[cloud.end() :])
        cap = int(control["endTime"])
        functions = control["functions"]
        forces = [name for name, f in functions.items() if f["type"] == "forces"]
        rows = []
        for iteration in range(1, cap + 1):
            settle = min(iteration / 80, 1)
            drag = DRAG * (1 + 0.3 * (1 - settle) * math.cos(iteration))
            residual = 1e-2 * (1 - settle) + 5e-5
            lines = solving(iteration, ux=residual, p=residual, drag=drag)
            if iteration == self.diverge_at:
                lines.insert(2, "smoothSolver:  Solving for Ux, Initial residual = nan, Final residual = nan, No Iterations 1000")
            for line in lines:
                on_line(line.replace("0.03", f"{residual:g}").replace("0.02", f"{residual:g}").replace("0.004", f"{residual:g}").replace("0.005", f"{residual:g}"))
            rows.append((iteration, drag))
            with open(case / "system" / "controlDict") as head:
                stopping = re.search(r"^stopAt\s+writeNow;", head.read(4096), re.M)
            if stopping:
                break
        last = rows[-1][0]
        for name in forces:
            share = 1 if name == "forces_all" else 1 / (len(forces) - 1)
            folder = case / "postProcessing" / name / "0"
            folder.mkdir(parents=True)
            # The columns in an order of their own: they are found by name.
            head = "# Force\n# CofR : (0 0 0)\n#\n# Time\tviscous_x\tviscous_y\tviscous_z\ttotal_z\ttotal_x\ttotal_y\tpressure_x\tpressure_y\tpressure_z\n"
            (folder / "force.dat").write_text(head + "".join(f"{i}\t-0.1\t0\t0\t0\t{-d * share:g}\t0\t{-d * share + 0.1:g}\t0\t0\n" for i, d in rows))
            (folder / "moment.dat").write_text("# Moment\n# Time\ttotal_x\ttotal_y\ttotal_z\n" + "".join(f"{i}\t0\t{0.05 * d * share:g}\t0\n" for i, d in rows))
        if self.yplus:
            (case / "postProcessing" / "yPlus" / "0").mkdir(parents=True)
            (case / "postProcessing" / "yPlus" / "0" / "yPlus.dat").write_text(
                "# y+ ()\n# Time\tpatch\tmin\tmax\taverage\n" + "".join(f"{last}\t{s}\t4\t190\t48\n" for s in functions["skin"]["surfaces"])
            )
        if self.cloud:
            self.write_cloud(case / "postProcessing" / "air" / str(last), points, len(functions["skin"]["surfaces"]), self.p_inf)
        if "freestream" in functions:
            folder = case / "postProcessing" / "freestream" / "0"
            folder.mkdir(parents=True)
            (folder / "surfaceFieldValue.dat").write_text(
                "# Region type : patch inlet\n# Faces  : 400\n# Area   : 1.0\n# Time\tareaAverage(p)\n" + "".join(f"{i}\t{self.p_inf * (1 + 0.5 / i):g}\n" for i, _ in rows[:-1]) + f"{last}\t{self.p_inf:g}\n"
            )
        skin = case / "postProcessing" / "skin" / str(last)
        skin.mkdir(parents=True)
        for i, name in enumerate(functions["skin"]["surfaces"]):
            made = a_surface(name, at=(300 * i, 0, 0))
            faces = made.triangles
            centres = made.points[faces].mean(axis=1)
            # The face the air meets (x = 0.1 m and beyond, the air coming from +x) stops it: Cp 1. The rest is in suction.
            cp = np.where(np.isclose(centres[:, 0] - 0.3 * i, 0.1), 1.0, -0.6)
            p = cp * 0.5 * 27.8**2 + self.p_inf
            text = ["# vtk DataFile Version 2.0", "skin", "ASCII", "DATASET POLYDATA", f"POINTS {len(made.points)} float"]
            text += [" ".join(f"{v:g}" for v in point) for point in made.points]
            text += [f"POLYGONS {len(faces)} {4 * len(faces)}"] + [f"3 {a} {b} {c}" for a, b, c in faces]
            text += [f"CELL_DATA {len(faces)}", "FIELD attributes 2", f"p 1 {len(faces)} float"] + [f"{v:g}" for v in p]
            text += [f"wallShearStress 3 {len(faces)} float"] + ["0.5 0 0"] * len(faces)
            (skin / f"{name}.vtk").write_text("\n".join(text) + "\n")


    @staticmethod
    def write_cloud(folder, points, items, p_inf=0.0):
        """The air at the cloud's points, as the raw writer leaves it unbuffered: no point inside a cube, which is in no
        cell of the mesh. The air slows ahead of the cubes and its pressure rises there."""
        inside = np.zeros(len(points), dtype=bool)
        for i in range(items):
            low = np.array([0.3 * i, 0, 0])
            inside |= ((points >= low) & (points <= low + 0.1)).all(axis=1)
        kept = points[~inside]
        near = np.exp(-(((kept[:, 0] - 0.15) / 0.2) ** 2))
        U = np.column_stack([-27.8 * (1 - 0.5 * near), 3 * near * np.sign(kept[:, 1] - 0.05), np.zeros(len(kept))])
        p = 0.5 * 27.8**2 * (0.6 * near - 0.1) + p_inf
        folder.mkdir(parents=True)
        rows = lambda values: "".join(f"{x:.8g} {y:.8g} {z:.8g} {' '.join(f'{v:.8g}' for v in np.atleast_1d(w))}\n" for (x, y, z), w in zip(kept, values))
        (folder / "p_cloud.raw").write_text(f"# p  \n# POINT_DATA {len(kept)}\n# x y z  p\n" + rows(p))
        (folder / "U_cloud.raw").write_text(f"# U  \n# POINT_DATA {len(kept)}\n# x y z  U_x U_y U_z\n" + rows(U))


@pytest.fixture
def solver_dir(tmp_path):
    return str(an_install(tmp_path / "solver", exports=ESI))


@pytest.fixture
def stand_in(monkeypatch):
    def made(**options):
        standing = StandIn(**options)
        monkeypatch.setattr(run, "program", standing)
        return standing

    return made


@pytest.fixture
def cubes(monkeypatch):
    def place(job, work, log, limit_s):
        return tuple(a_surface(item.id, at=(300 * i, 0, 0)) for i, item in enumerate(job.items))

    monkeypatch.setattr(surface, "of", place)


def a_solve(tmp_path, write_job, solver_dir, **changes):
    job = read(write_job(a_job(solver_dir=solver_dir, work_dir=str(tmp_path / "work"), **changes)))
    out = tmp_path / "out"
    out.mkdir()
    return job, out


def cases_in(job):
    """The cases left in the job's work folder."""
    return sorted(p.name for p in job.work_dir.iterdir()) if job.work_dir.exists() else []


def test_a_solve_ends_with_its_result_and_no_case(tmp_path, write_job, solver_dir, stand_in, cubes, capsys):
    ran = stand_in()
    job, out = a_solve(tmp_path, write_job, solver_dir)
    result = engine.solve(job, out)
    check(result, ["body"])
    assert sorted(p.name for p in out.iterdir()) == [
        "air.bin", "flow.glb", "flow.refs.json", "friction.glb", "lines.glb", "probe.bin", "result.json", "run.log",
    ]
    assert cases_in(job) == []
    assert json.loads((out / "result.json").read_text()) == result
    assert ran.ran == ["blockMesh", "surfaceFeatureExtract", "decomposePar", "snappyHexMesh", "checkMesh", "potentialFoam", "simpleFoam"]

    assert result["settled"] == "settled"
    # It stopped once it had been settled for 50 iterations, not at its cap.
    assert 100 <= result["iterations"] < 200
    total = result["forces"]["total"]
    assert total["drag_n"] == pytest.approx(DRAG, rel=1e-3) and total["lift_n"] == pytest.approx(0, abs=1e-6)
    assert total["cd"] == pytest.approx(1.05, rel=0.02)
    assert result["reference"] == {"area_mm2": pytest.approx(10_000, rel=0.01), "length_mm": pytest.approx(100), "measured": True}
    assert result["mesh"] == {"name": "quick", "cells": 512340, "layers_share": 0.8, "yplus": {"min": 4, "mean": 48, "max": 190}}
    assert result["pressure"]["cp_max"] == pytest.approx(1) and result["pressure"]["cp_min"] == pytest.approx(-0.6)
    assert result["versions"]["solver"] == "v2606"

    document, _ = glb.read_glb(out / "flow.glb")
    assert [node["name"] for node in document["nodes"]] == ["body"]

    stages = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    fractions = [line["fraction"] for line in stages]
    assert [line["stage"] for line in stages][0] == "surface" and stages[-1]["fraction"] == 1
    assert fractions == sorted(fractions)
    assert {line["stage"] for line in stages} == {"surface", "mesh", "start", "solve", "read"}


def test_two_items_each_have_their_forces(tmp_path, write_job, solver_dir, stand_in, cubes):
    stand_in()
    items = [{"id": "body", "step": "/b.step", "matrix": IDENTITY}, {"id": "wing", "step": "/w.step", "matrix": IDENTITY}]
    job, out = a_solve(tmp_path, write_job, solver_dir, items=items, ground={"offset_mm": None, "moving": True})
    result = engine.solve(job, out)
    check(result, ["body", "wing"])
    assert result["forces"]["items"]["wing"]["drag_n"] == pytest.approx(DRAG / 2, rel=1e-3)
    assert result["ground"]["moving"] is True and result["ground"]["offset_mm"] < 0
    document, _ = glb.read_glb(out / "flow.glb")
    assert [node["name"] for node in document["nodes"]] == ["body", "wing"]


def test_a_solve_that_diverges_stops_at_once_and_leaves_no_case(tmp_path, write_job, solver_dir, stand_in, cubes):
    ran = stand_in(diverge_at=30)
    job, out = a_solve(tmp_path, write_job, solver_dir)
    with pytest.raises(EngineError) as error:
        engine.solve(job, out)
    assert error.value.code == "diverged" and error.value.at == "solve"
    assert "iteration 30" in error.value.message and "nan" in error.value.message
    assert sorted(p.name for p in out.iterdir()) == ["run.log"] and cases_in(job) == []


def test_a_cancel_ends_every_program_and_leaves_no_case(tmp_path, write_job, solver_dir, stand_in, cubes, monkeypatch):
    standing = stand_in()

    def cancel(argv, **kwargs):
        if "simpleFoam" in argv:
            raise run.Cancelled()
        return StandIn.__call__(standing, argv, **kwargs)

    monkeypatch.setattr(run, "program", cancel)
    job, out = a_solve(tmp_path, write_job, solver_dir)
    with pytest.raises(run.Cancelled):
        engine.solve(job, out)
    assert sorted(p.name for p in out.iterdir()) == ["run.log"] and cases_in(job) == []


def test_a_fatal_error_is_a_crash_with_the_solver_s_words(tmp_path, write_job, solver_dir, stand_in, cubes):
    stand_in(fail="potentialFoam")
    job, out = a_solve(tmp_path, write_job, solver_dir)
    with pytest.raises(EngineError) as error:
        engine.solve(job, out)
    assert (error.value.code, error.value.at) == ("crash", "start")
    assert error.value.message == "The solver stopped: Cannot find patchField entry for inlet"
    assert sorted(p.name for p in out.iterdir()) == ["run.log"] and cases_in(job) == []


def test_an_open_surface_fails_before_any_program_runs(tmp_path, write_job, solver_dir, stand_in, monkeypatch):
    ran = stand_in()
    closed = a_surface("body")
    open_one = surface.made("lid", closed.points * 1000, closed.triangles[2:], np.eye(4))
    monkeypatch.setattr(surface, "of", lambda *_: (closed, open_one))
    items = [{"id": "body", "step": "/b.step", "matrix": IDENTITY}, {"id": "lid", "step": "/l.step", "matrix": IDENTITY}]
    job, out = a_solve(tmp_path, write_job, solver_dir, items=items)
    with pytest.raises(EngineError) as error:
        engine.solve(job, out)
    assert error.value.code == "surface_open" and "lid" in error.value.message
    assert ran.ran == [] and sorted(p.name for p in out.iterdir()) == ["run.log"] and cases_in(job) == []


def test_two_items_that_overlap_fail_naming_both(tmp_path, write_job, solver_dir, stand_in, monkeypatch):
    stand_in()
    monkeypatch.setattr(surface, "of", lambda *_: (a_surface("body"), a_surface("wing", at=(50, 0, 0))))
    items = [{"id": "body", "step": "/b.step", "matrix": IDENTITY}, {"id": "wing", "step": "/w.step", "matrix": IDENTITY}]
    job, out = a_solve(tmp_path, write_job, solver_dir, items=items)
    with pytest.raises(EngineError) as error:
        engine.solve(job, out)
    assert error.value.code == "overlap" and "body" in error.value.message and "wing" in error.value.message


def test_no_solver_is_said_before_anything_is_made(tmp_path, write_job, monkeypatch, stand_in):
    stand_in()
    monkeypatch.setattr(flavour, "find", lambda _: None)
    job = read(write_job(a_job(work_dir=str(tmp_path / "work"))))
    out = tmp_path / "out"
    out.mkdir()
    with pytest.raises(EngineError) as error:
        engine.solve(job, out)
    assert error.value.code == "no_solver" and "TUNEL_OPENFOAM" in error.value.message
    assert "v2406 or newer (v2606 is the one checked)" in error.value.message
    assert list(out.iterdir()) == [] and cases_in(job) == []


def test_the_foundation_s_is_said_not_run(tmp_path, write_job, stand_in):
    stand_in()
    folder = an_install(tmp_path / "f14", exports={"WM_PROJECT_VERSION": "14"})
    job = read(write_job(a_job(solver_dir=str(folder), work_dir=str(tmp_path / "work"))))
    with pytest.raises(EngineError) as error:
        engine.solve(job, tmp_path)
    assert error.value.code == "no_solver" and "Foundation" in error.value.message


def test_versions_says_the_engine_gmsh_and_the_solver(monkeypatch, capsys):
    monkeypatch.setattr(flavour, "find", lambda _: None)
    assert engine.main(["versions"]) == 0
    told = json.loads(capsys.readouterr().out)
    assert {k: told[k] for k in ("ok", "engine", "version", "protocol", "solver")} == {
        "ok": True, "engine": "tunel_kernel", "version": "1.0.0", "protocol": 1, "solver": {"found": False},
    }
    assert told["gmsh"] is None or told["gmsh"].count(".") == 2


@pytest.mark.openfoam
@pytest.mark.gmsh
def test_a_100_mm_cube_in_free_air_settles_near_its_drag(tmp_path, write_job):
    """By the real programs: slow, and run only where an install is found."""
    (tmp_path / "make.geo").write_text('SetFactory("OpenCASCADE");\nBox(1) = {0, 0, 0, 100, 100, 100};\nSave "cube.step";\n')
    subprocess.run(surface.gmsh_command("make.geo", "-0", "-nopopup"), cwd=tmp_path, check=True, capture_output=True, timeout=60)
    job = read(write_job(a_job(
        items=[{"id": "cube", "step": str(tmp_path / "cube.step"), "matrix": IDENTITY}],
        threads=min(16, os.cpu_count() or 1),
        work_dir=str(tmp_path / "work"),
    )))
    out = tmp_path / "out"
    out.mkdir()
    result = engine.solve(job, out)
    assert result["settled"] in ("settled", "nearly")
    assert 0.85 <= result["forces"]["total"]["cd"] <= 1.25
    assert abs(result["forces"]["total"]["cl"]) < 0.05 and abs(result["forces"]["total"]["cs"]) < 0.05


def test_the_case_is_made_in_a_new_folder_of_the_work_folder(tmp_path, write_job, solver_dir, monkeypatch, cubes):
    seen = []

    def look(argv, *, cwd, **_):
        seen.append(Path(cwd))
        return 0

    monkeypatch.setattr(run, "program", look)
    job, out = a_solve(tmp_path, write_job, solver_dir)
    with pytest.raises(EngineError):
        engine.solve(job, out)
    folder = seen[0]
    assert folder.parent.parent == job.work_dir and folder.parent.name.startswith("case-")
    assert not folder.is_relative_to(out) and cases_in(job) == []


def test_a_solve_first_removes_the_cases_a_killed_run_left(tmp_path, write_job, solver_dir, stand_in, cubes):
    stand_in()
    job, out = a_solve(tmp_path, write_job, solver_dir)
    work = job.work_dir
    (work / "case-killed" / "case" / "processor0").mkdir(parents=True)
    (work / "case-killed" / "case" / "processor0" / "U").write_text("x")
    (work / "case-file").write_text("x")
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    (elsewhere / "kept").write_text("x")
    (work / "case-link").symlink_to(elsewhere)
    (work / "notes.txt").write_text("not a case")
    engine.solve(job, out)
    assert cases_in(job) == ["notes.txt"]
    # A link is taken away, never followed.
    assert (elsewhere / "kept").exists()


def test_a_solve_leaves_the_air_the_lines_the_friction_and_the_probe(tmp_path, write_job, solver_dir, stand_in, cubes):
    stand_in()
    job, out = a_solve(tmp_path, write_job, solver_dir)
    result = engine.solve(job, out)
    told = air_file.read((out / "air.bin").read_bytes())
    assert result["air"]["n"] == list(told.n) and result["air"]["speed_max_ms"] == pytest.approx(told.speed_max, rel=1e-5)
    # The cells inside the cube have no air; those far from it have.
    middles = (told.box_min + (np.indices(told.n[::-1]).reshape(3, -1)[::-1].T + 0.5) * (told.box_max - told.box_min) / told.n)
    inside = ((middles >= 0) & (middles <= 100)).all(axis=1)
    assert np.isnan(told.speed[inside]).all() and np.isfinite(told.speed[~inside]).all()
    assert result["lines"]["count"] > 0 and result["lines"]["points"] >= 8 * result["lines"]["count"]
    document, _ = glb.read_glb(out / "lines.glb")
    assert [n["name"] for n in document["nodes"]] == ["skin", "edges", "lines"]
    # Coloured against the wind's speed, which has a stop of its own.
    assert result["lines"] == {**result["lines"], **glb.line_colours(result["air"]["speed_max_ms"], result["wind"]["speed_ms"])}
    flow, _ = glb.read_glb(out / "flow.glb")
    vertices = sum(flow["accessors"][m["primitives"][0]["attributes"]["POSITION"]]["count"] for m in flow["meshes"])
    assert (out / "probe.bin").stat().st_size == 12 * vertices
    # The stand-in's shear is 0.5 m2/s2 on every face: 0.6125 Pa with the air's density.
    assert result["friction"]["max_pa"] == pytest.approx(0.5 * 1.225, rel=1e-4)
    probe = np.frombuffer((out / "probe.bin").read_bytes(), dtype="<f4").reshape(-1, 3)
    assert probe[:, 2] == pytest.approx(0.5 * 1.225, rel=1e-5)


def test_a_solve_with_no_sampled_air_still_ends_with_none(tmp_path, write_job, solver_dir, stand_in, cubes):
    """The air is the slice's extra: without it the forces still stand, the cells all say no air and there is no line."""
    stand_in(cloud=False)
    job, out = a_solve(tmp_path, write_job, solver_dir)
    result = engine.solve(job, out)
    check(result, ["body"])
    assert np.isnan(air_file.read((out / "air.bin").read_bytes()).speed).all()
    assert result["lines"]["count"] == 0 and result["lines"]["points"] == 0
    assert "no air" in (out / "run.log").read_text()


@pytest.mark.real_grid
def test_out_at_the_largest_grid_stays_under_12_mb(tmp_path, write_job, solver_dir, stand_in, cubes):
    stand_in()
    job, out = a_solve(tmp_path, write_job, solver_dir, mesh="fine")
    result = engine.solve(job, out)
    # The largest grid: one side at its most (160 long, or 80 across), the cells as small as that allows.
    n = result["air"]["n"]
    assert max(n) <= 160 and (n[0] == 160 or 80 in n[1:]) and math.prod(n) > 400_000
    total = sum(p.stat().st_size for p in out.iterdir())
    assert total < 12 * 2**20


def test_the_pressure_coefficient_is_taken_from_the_free_stream_s_pressure(tmp_path, write_job, solver_dir, stand_in, cubes):
    """The box's losses raise the pressure of the whole free stream over the outlet's 0: it is taken off everything
    drawn of the pressure, and the forces, which a pressure the same all round does not move, stay."""
    said = {}
    for name, p_inf in (("still", 0.0), ("raised", 0.1 * 0.5 * 27.8**2)):
        stand_in(p_inf=p_inf)
        (tmp_path / name).mkdir()
        job, out = a_solve(tmp_path / name, write_job, solver_dir)
        said[name] = (engine.solve(job, out), (out / "probe.bin").read_bytes(), (out / "air.bin").read_bytes())
    (still, still_probe, still_air), (raised, raised_probe, raised_air) = said["still"], said["raised"]
    assert raised["pressure"] == still["pressure"] == {"cp_min": pytest.approx(-0.6), "cp_max": pytest.approx(1)}
    assert raised["air"] == still["air"]
    assert raised["forces"] == still["forces"]
    assert np.allclose(np.frombuffer(raised_probe, "<f4"), np.frombuffer(still_probe, "<f4"), atol=1e-4)
    assert raised_air == still_air


def test_a_mesh_that_kept_no_face_of_the_box_is_a_mesh_failure(tmp_path, write_job, solver_dir, stand_in, cubes):
    """As v2512 does it: with the point it keeps the cells round inside a part, the mesher keeps the part's inside, and
    checkMesh lists no face of the box. Unchecked, the solver then stopped with words of its own about a reference cell."""
    table = (Path(__file__).parent / "samples" / "v2512" / "checkMesh.patches.inside.log").read_text().splitlines()
    ran = stand_in(patches=table)
    job, out = a_solve(tmp_path, write_job, solver_dir)
    with pytest.raises(EngineError) as error:
        engine.solve(job, out)
    assert (error.value.code, error.value.at) == ("mesh", "mesh")
    assert error.value.message == "The mesh kept the inside of a part, not the air round it."
    assert "potentialFoam" not in ran.ran and cases_in(job) == []


def test_a_mesh_that_kept_the_box_s_faces_solves(tmp_path, write_job, solver_dir, stand_in, cubes):
    table = (Path(__file__).parent / "samples" / "v2512" / "checkMesh.patches.air.log").read_text().splitlines()
    stand_in(patches=table)
    job, out = a_solve(tmp_path, write_job, solver_dir)
    assert engine.solve(job, out)["settled"] == "settled"
