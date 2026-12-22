"""`solve` of a through study whole, with the programs replaced by a stand-in that writes what a run would: the log's
lines, each opening's flow and pressures, the skin's and the openings' VTK, y+ and the sampled air."""

import json
import math
import re
from pathlib import Path

import numpy as np
import pytest

import air_file
from case_dict import parse
from conftest import a_parts_job, a_through_job
from result_schema import check_through
from shapes import STRAIGHT, TEE, a_body, plane_face, voxels_mm
from test_logs import solving
from test_solve import StandIn, cases_in, solver_dir  # noqa: F401 (a fixture)
from tunel_kernel import __main__ as engine
from tunel_kernel import case as case_module
from tunel_kernel import glb, join, run, surface
from tunel_kernel.events import EngineError
from tunel_kernel.job import read

DENSITY = 1.225
SPEED = 6.0
AREA = 0.0016


def along_x(points_mm):
    return np.tile([SPEED, 0.0, 0.0], (len(points_mm), 1))


def tee_air(points_mm):
    """The stem along +x, the bar outward to each end."""
    U = np.tile([SPEED, 0.0, 0.0], (len(points_mm), 1))
    bar = points_mm[:, 0] >= 160
    U[bar] = np.column_stack([np.zeros(bar.sum()), np.where(points_mm[bar, 1] < 20, -SPEED / 2, SPEED / 2), np.zeros(bar.sum())])
    return U


def stl_solids(path):
    """Each solid of an ASCII STL: its triangles' corners, (K, 3, 3), metres."""
    solids, name, corners = {}, None, []
    for line in path.read_text().splitlines():
        words = line.split()
        if words[:1] == ["solid"]:
            name, corners = words[1], []
        elif words[:1] == ["vertex"]:
            corners.append([float(v) for v in words[1:]])
        elif words[:1] == ["endsolid"]:
            solids[name] = np.array(corners).reshape(-1, 3, 3)
    return solids


def vtk(path, corners, cell_fields):
    points = corners.reshape(-1, 3)
    text = ["# vtk DataFile Version 2.0", path.stem, "ASCII", "DATASET POLYDATA", f"POINTS {len(points)} float"]
    text += [" ".join(f"{v:.9g}" for v in point) for point in points]
    text += [f"POLYGONS {len(corners)} {4 * len(corners)}"] + [f"3 {3 * i} {3 * i + 1} {3 * i + 2}" for i in range(len(corners))]
    text += [f"CELL_DATA {len(corners)}", f"FIELD attributes {len(cell_fields)}"]
    for name, values in cell_fields.items():
        values = np.asarray(values, dtype=float).reshape(len(corners), -1)
        text += [f"{name} {values.shape[1]} {len(corners)} float"] + [" ".join(f"{v:.9g}" for v in row) for row in values]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(text) + "\n")


class ThroughStandIn(StandIn):
    """The programs of a through run. The air comes in by every inlet at `inflow` m³/s in all and leaves by the outlets
    in the shares `split`, less `lost` of it. `back` is the share of the first outlet's triangles where the air comes
    back in. The total pressure falls by `drop` Pa from the inlets to the outlets."""

    def __init__(self, cells, air=along_x, inflow=SPEED * AREA, split=None, lost=0.0, back=0.0, drop=58.7, **options):
        super().__init__(**options)
        self.cells, self.air, self.inflow, self.split, self.lost, self.back, self.drop = cells, air, inflow, split, lost, back, drop

    def solve(self, case, on_line):
        text = (case / "system" / "controlDict").read_text()
        cloud = re.search(r"points\s+\(\n(.*?)\n\);", text, re.S)
        points = np.array(cloud.group(1).replace("(", " ").replace(")", " ").split(), dtype=float).reshape(-1, 3)
        control = parse(text[: cloud.start()] + "points ();" + text[cloud.end() :])
        cap = int(control["endTime"])
        functions = control["functions"]
        ports = []
        for name, f in functions.items():
            if name.startswith("flow_"):
                ports.append(f["name"])
        solids = stl_solids(case / "constant" / "triSurface" / "air.stl")
        patch_of = {f"air_{solid}": solid for solid in solids}
        inlets = [p for p in ports if self.kind(case, p) == "inlet"]
        outlets = [p for p in ports if p not in inlets]
        split = self.split or [1 / len(outlets)] * len(outlets)
        flow = {p: self.inflow / len(inlets) for p in inlets}
        flow.update({p: self.inflow * (1 - self.lost) * s for p, s in zip(outlets, split)})
        static = {p: (self.drop - 0.5 * DENSITY * SPEED**2 * 0.6) if p in inlets else 0.0 for p in ports}
        total = {p: (self.drop + 4.0) if p in inlets else 4.0 for p in ports}
        rows = []
        for iteration in range(1, cap + 1):
            settle = min(iteration / 80, 1)
            wobble = 1 + 0.3 * (1 - settle) * math.cos(iteration)
            residual = 1e-2 * (1 - settle) + 5e-5
            lines = solving(iteration, ux=residual, p=residual)
            lines = lines[: lines.index("forces forces_all write:")]
            for p in ports:
                sign = -1 if p in inlets else 1
                lines += [f"    sum({p}) of phi = {sign * flow[p] * wobble:.8g}",
                          f"    areaAverage({p}) of p = {static[p] / DENSITY:.8g}",
                          f"    areaAverage({p}) of pTotal = {total[p] * (wobble if p in inlets else 1) / DENSITY:.8g}"]
            for line in lines:
                on_line(line.replace("0.03", f"{residual:g}").replace("0.02", f"{residual:g}").replace("0.004", f"{residual:g}").replace("0.005", f"{residual:g}"))
            rows.append((iteration, wobble))
            with open(case / "system" / "controlDict") as head:
                if re.search(r"^stopAt\s+writeNow;", head.read(4096), re.M):
                    break
        last = rows[-1][0]
        post = case / "postProcessing"
        for i, p in enumerate(ports):
            sign = -1 if p in inlets else 1
            folder = post / f"flow_{i}" / "0"
            folder.mkdir(parents=True)
            head = f"# Region type : patch {p}\n# Faces       : 2\n# Area        : {AREA}\n# Scale factor: 1\n# Time        \tsum(phi)\n"
            (folder / "surfaceFieldValue.dat").write_text(head + "".join(f"{n}\t{sign * flow[p] * w:.8g}\n" for n, w in rows))
            folder = post / f"pressure_{i}" / "0"
            folder.mkdir(parents=True)
            head = head.replace("sum(phi)", "areaAverage(p)\tareaAverage(pTotal)")
            (folder / "surfaceFieldValue.dat").write_text(
                head + "".join(f"{n}\t{static[p] / DENSITY:.8g}\t{total[p] * (w if p in inlets else 1) / DENSITY:.8g}\n" for n, w in rows)
            )
        # Where two parts meet: all the air crosses, at half the drop.
        for name, f in functions.items():
            if not name.startswith("meet_flow_"):
                continue
            k = name.removeprefix("meet_flow_")
            assert f["regionType"] == "sampledSurface" and f["sampledSurfaceDict"]["type"] == "meshedSurface"
            assert (case / "constant" / "triSurface" / f["sampledSurfaceDict"]["surface"]).is_file()
            head = f"# Region type : sampledSurface meet_{k}\n# Faces       : 2\n# Time        \t"
            for folder, columns, row in (
                (f"meet_flow_{k}", "areaNormalIntegrate(U)", lambda w: f"{self.inflow * w:.8g}"),
                (f"meet_pressure_{k}", "areaAverage(p)\tareaAverage(pTotal)", lambda w: f"{self.drop / 2 / DENSITY:.8g}\t{(self.drop / 2 + 4) / DENSITY:.8g}"),
            ):
                (post / folder / "0").mkdir(parents=True)
                (post / folder / "0" / "surfaceFieldValue.dat").write_text(head + columns + "\n" + "".join(f"{n}\t{row(w)}\n" for n, w in rows))
        if self.yplus:
            (post / "yPlus" / "0").mkdir(parents=True)
            (post / "yPlus" / "0" / "yPlus.dat").write_text(f"# y+ ()\n# Time\tpatch\tmin\tmax\taverage\n{last}\tair_wall\t2\t40\t11\n")
        wall = solids["wall"]
        middles = wall.mean(axis=1)
        # The pressure falls along the way the air goes, and the wall's shear is 0.5 m2/s2.
        p_wall = (self.drop * (1 - np.clip(middles[:, 0] / 0.2, 0, 1)) - 5.0 * (middles[:, 0] > 0.15)) / DENSITY
        skin = next(iter(functions["skin"]["surfaces"]))
        vtk(post / "skin" / str(last) / f"{skin}.vtk", wall, {"p": p_wall, "wallShearStress": np.tile([0.5, 0, 0], (len(wall), 1))})
        for solid in functions["openings"]["surfaces"]:
            corners = solids[solid]
            normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
            normal /= np.linalg.norm(normal, axis=1, keepdims=True)
            patch = f"air_{solid}"
            out = 1.0 if patch in outlets else -1.0
            U = out * SPEED * normal
            if patch == (outlets[0] if outlets else None) and self.back:
                U[: int(round(self.back * len(U)))] *= -1
            vtk(post / "openings" / str(last) / f"{solid}.vtk", corners, {"p": np.zeros(len(corners)), "U": U})
        if self.cloud:
            mm = points * 1000
            cells = {tuple(c) for c in self.cells}
            inside = np.array([tuple(c) in cells for c in np.floor(mm / 40).astype(int).tolist()])
            kept = points[inside]
            U = self.air(kept * 1000)
            p = (self.drop * (1 - kept[:, 0] / 0.2)) / DENSITY
            folder = post / "air" / str(last)
            folder.mkdir(parents=True)
            rows_ = lambda values: "".join(f"{x:.8g} {y:.8g} {z:.8g} {' '.join(f'{v:.8g}' for v in np.atleast_1d(w))}\n" for (x, y, z), w in zip(kept, values))
            (folder / "p_cloud.raw").write_text(f"# p  \n# x y z  p\n" + rows_(p))
            (folder / "U_cloud.raw").write_text(f"# U  \n# x y z  U_x U_y U_z\n" + rows_(U))

    @staticmethod
    def kind(case, patch):
        u = parse((case / "0.orig" / "p").read_text())["boundaryField"][patch]
        U = parse((case / "0.orig" / "U").read_text())["boundaryField"][patch]
        if U["type"] in ("fixedValue", "flowRateInletVelocity") or u["type"] == "totalPressure":
            return "inlet"
        return "outlet"


@pytest.fixture
def body(monkeypatch):
    def place(cells, item_id="duct", cut=None):
        def made(job, work, log, limit_s):
            points, triangles, tags = voxels_mm(cells)
            keep = np.ones(len(triangles), dtype=bool) if cut is None else ~cut(points[triangles])
            return (surface.made(job.items[0].id, points, triangles[keep], np.eye(4), faces=tags[keep]),)

        monkeypatch.setattr(surface, "of", made)
        return a_body(cells, item_id)

    return place


def tee_job(body, **numbers):
    keys = {"speed_ms": None, "flow_m3s": None, "pressure_pa": None}
    inlet = {**keys, "speed_ms": SPEED, **numbers.get("inlet", {})}
    outlet = {**keys, "pressure_pa": 0}
    return a_through_job(
        items=[{"id": "manifold", "step": "/abs/manifold.step", "matrix": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]}],
        openings=[
            {"name": "in", "kind": "inlet", **inlet, "faces": [plane_face("manifold/air/F1", body, 0, -1, 0)]},
            {"name": "left", "kind": "outlet", **outlet, "faces": [plane_face("manifold/air/F4", body, 1, -1, -80)]},
            {"name": "right", "kind": "outlet", **outlet, "faces": [plane_face("manifold/air/F5", body, 1, 1, 120)]},
        ],
    )


def a_solve(tmp_path, write_job, solver_dir, raw):
    raw.update(solver_dir=solver_dir, work_dir=str(tmp_path / "work"))
    job = read(write_job(raw))
    out = tmp_path / "out"
    out.mkdir()
    return job, out


def stand_in(monkeypatch, *args, **kwargs):
    standing = ThroughStandIn(*args, **kwargs)
    monkeypatch.setattr(run, "program", standing)
    return standing


EIGHT = ["air.bin", "flow.glb", "flow.refs.json", "friction.glb", "lines.glb", "probe.bin", "result.json", "run.log"]


def test_a_straight_duct_solves_to_its_flow_and_its_drop(tmp_path, write_job, solver_dir, monkeypatch, body, capsys):
    # Every stage line is sent, so that the stand-in's quick iterations say the drop.
    monkeypatch.setattr(engine, "EVERY_S", 0)
    body(STRAIGHT)
    ran = stand_in(monkeypatch, STRAIGHT)
    job, out = a_solve(tmp_path, write_job, solver_dir, a_through_job())
    result = engine.solve(job, out)
    check_through(result, [("in", "inlet"), ("out", "outlet")])
    assert sorted(p.name for p in out.iterdir()) == EIGHT and cases_in(job) == []
    assert json.loads((out / "result.json").read_text()) == result
    assert ran.ran == ["blockMesh", "surfaceFeatureExtract", "decomposePar", "snappyHexMesh", "checkMesh", "potentialFoam", "simpleFoam"]

    assert result["settled"] == "settled" and 100 <= result["iterations"] < 200
    inlet, outlet = result["openings"]
    assert inlet == {"name": "in", "kind": "inlet", "area_mm2": 1600, "flow_m3s": pytest.approx(0.0096, rel=1e-3),
                     "speed_ms": pytest.approx(6, rel=1e-3), "pressure_pa": pytest.approx(58.7 - 0.5 * DENSITY * 36 * 0.6, rel=1e-3),
                     "total_pa": pytest.approx(62.7, rel=1e-3), "back_share": 0}
    assert outlet["flow_m3s"] == pytest.approx(0.0096, rel=1e-3) and outlet["total_pa"] == pytest.approx(4)
    assert result["drop_pa"] == pytest.approx(58.7, rel=1e-3) and result["split"] == {"out": 1}
    # 6 m/s in a duct of 40 mm square, whose hydraulic diameter is 40 mm.
    assert result["reynolds"] == pytest.approx(6 * 0.04 / 1.5e-5, rel=1e-3)
    assert result["pressure"]["max_pa"] > result["pressure"]["min_pa"]
    assert result["mesh"]["yplus"] == {"min": 2, "mean": 11, "max": 40}
    assert result["air"]["p_unit"] == "Pa"
    told = air_file.read((out / "air.bin").read_bytes())
    # The second plane of air.bin is in Pa: the stand-in's pressure runs from 58.7 Pa at the inlet down.
    assert np.nanmax(told.cp) == pytest.approx(58.7, rel=0.05)

    document, _ = glb.read_glb(out / "flow.glb")
    assert [node["name"] for node in document["nodes"]] == ["duct"]
    assert result["lines"]["count"] > 0
    flow = document
    vertices = sum(flow["accessors"][m["primitives"][0]["attributes"]["POSITION"]]["count"] for m in flow["meshes"])
    probe = np.frombuffer((out / "probe.bin").read_bytes(), dtype="<f4").reshape(-1, 3)
    assert len(probe) == vertices and (probe[:, 0] == probe[:, 1]).all()
    assert probe[:, 0].max() <= result["pressure"]["max_pa"] + 1e-3

    stages = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert any("drop" in line["line"] and line["line"].endswith("Pa") for line in stages if line["stage"] == "solve")


def test_the_lines_start_a_cell_in_from_the_inlet_and_follow_the_duct(tmp_path, write_job, solver_dir, monkeypatch, body):
    body(STRAIGHT)
    stand_in(monkeypatch, STRAIGHT)
    job, out = a_solve(tmp_path, write_job, solver_dir, a_through_job())
    result = engine.solve(job, out)
    document, binary = glb.read_glb(out / "lines.glb")
    lines = next(n for n in document["nodes"] if n["name"] == "lines")
    accessor = document["accessors"][document["meshes"][lines["mesh"]]["primitives"][0]["attributes"]["POSITION"]]
    view = document["bufferViews"][accessor["bufferView"]]
    points = np.frombuffer(binary[view["byteOffset"] : view["byteOffset"] + view["byteLength"]], dtype="<f4").reshape(-1, 3)
    assert len(points) == result["lines"]["points"] and result["lines"]["count"] == 60
    # Every point is in the duct, and the lines run from near the inlet to near the outlet.
    assert (points[:, 1:] >= 0).all() and (points[:, 1:] <= 40).all() and points[:, 0].min() < 10 and points[:, 0].max() > 180


def test_a_tee_splits_its_flow_and_an_outlet_with_air_coming_back_is_nearly(tmp_path, write_job, solver_dir, monkeypatch, body):
    made = body(TEE, "manifold")
    stand_in(monkeypatch, TEE, air=tee_air, split=[0.52, 0.48], back=0.5)
    job, out = a_solve(tmp_path, write_job, solver_dir, tee_job(made))
    result = engine.solve(job, out)
    check_through(result, [("in", "inlet"), ("left", "outlet"), ("right", "outlet")])
    assert result["split"] == {"left": pytest.approx(0.52), "right": pytest.approx(0.48)}
    assert [o["back_share"] for o in result["openings"]] == [0, 0.5, 0]
    assert result["settled"] == "nearly"


def test_flows_in_and_out_that_differ_by_3_percent_are_nearly(tmp_path, write_job, solver_dir, monkeypatch, body):
    made = body(TEE, "manifold")
    stand_in(monkeypatch, TEE, air=tee_air, lost=0.03)
    job, out = a_solve(tmp_path, write_job, solver_dir, tee_job(made))
    assert engine.solve(job, out)["settled"] == "nearly"


def test_no_air_through_any_opening_fails_in_words(tmp_path, write_job, solver_dir, monkeypatch, body):
    body(STRAIGHT)
    stand_in(monkeypatch, STRAIGHT, inflow=0.0)
    job, out = a_solve(tmp_path, write_job, solver_dir, a_through_job())
    with pytest.raises(EngineError) as error:
        engine.solve(job, out)
    assert (error.value.code, error.value.at) == ("openings", "read")
    assert error.value.message == "No air went through: an opening may be closed off or not named."
    assert sorted(p.name for p in out.iterdir()) == ["run.log"] and cases_in(job) == []


def test_a_face_not_on_the_body_fails_before_any_program_runs(tmp_path, write_job, solver_dir, monkeypatch, body):
    body(STRAIGHT)
    ran = stand_in(monkeypatch, STRAIGHT)
    raw = a_through_job()
    raw["openings"][1]["faces"][0]["centre"] = [200, 25, 20]
    job, out = a_solve(tmp_path, write_job, solver_dir, raw)
    with pytest.raises(EngineError) as error:
        engine.solve(job, out)
    assert error.value.code == "openings" and "duct/air/F2" in error.value.message and "out" in error.value.message
    assert ran.ran == [] and cases_in(job) == []


def test_a_body_with_a_hole_fails_before_any_program_runs(tmp_path, write_job, solver_dir, monkeypatch, body):
    # The top of the bar's right arm is not there.
    made = body(TEE, "manifold", cut=lambda c: (c[..., 2] == 40).all(axis=1) & (c[..., 0] >= 160).all(axis=1) & (c[..., 1] >= 40).all(axis=1))
    ran = stand_in(monkeypatch, TEE)
    job, out = a_solve(tmp_path, write_job, solver_dir, tee_job(made))
    with pytest.raises(EngineError) as error:
        engine.solve(job, out)
    assert error.value.code == "surface_open" and "hole round" in error.value.message
    assert ran.ran == [] and cases_in(job) == []


def test_a_mesh_that_kept_faces_of_the_block_is_a_mesh_failure(tmp_path, write_job, solver_dir, monkeypatch, body):
    """The air is inside the body, so the block's faces keep none: a mesh that kept some kept the air outside it."""
    table = (Path(__file__).parent / "samples" / "v2512" / "checkMesh.patches.through.log").read_text().splitlines()
    # The table of a real duct, with the block's faces kept as a point outside the body would keep them.
    table.insert(2, "                 outside     4600     4800  ok (non-closed singly connected)")
    body(STRAIGHT)
    ran = stand_in(monkeypatch, STRAIGHT, patches=table)
    job, out = a_solve(tmp_path, write_job, solver_dir, a_through_job())
    with pytest.raises(EngineError) as error:
        engine.solve(job, out)
    assert (error.value.code, error.value.at) == ("mesh", "mesh")
    assert error.value.message == "The mesh kept the air outside the body, not the air inside it."
    assert "potentialFoam" not in ran.ran and cases_in(job) == []


# Several parts -----------------------------------------------------------------------------------------------------------

#: The duct and the pipe of `a_parts_job` joined: 400 mm along x.
JOINED = [(i, 0, 0) for i in range(10)]


@pytest.fixture
def parts(monkeypatch):
    """The two parts' surfaces as `surface.of` places them, and their join, made of cubes: what `join.join` was handed
    is kept. `refuse` is an error the join raises instead."""
    handed = []

    def place(refuse=None):
        def made(job, work, log, limit_s):
            return tuple(
                surface.made(item.id, voxels_mm(STRAIGHT)[0] + item.matrix[:3, 3], *voxels_mm(STRAIGHT)[1:2], np.eye(4), faces=voxels_mm(STRAIGHT)[2])
                for item in job.items
            )

        def joined(job, surfaces, work, log, limit_s):
            handed.append([(s.id, float(s.box[0][0] * 1000)) for s in surfaces])
            if refuse is not None:
                raise refuse
            square = np.array([[200, 0, 0], [200, 40, 0], [200, 40, 40], [200, 0, 40]]) / 1000
            meet = join.Meet("duct", "pipe", square, np.array([[0, 2, 1], [0, 3, 2]]), 1600.0)
            return join.Joined(a_body(JOINED, "duct"), (meet,))

        monkeypatch.setattr(surface, "of", made)
        monkeypatch.setattr(join, "join", joined)
        return handed

    return place


def test_two_parts_solve_as_one_air_and_say_what_crosses_where_they_meet(tmp_path, write_job, solver_dir, monkeypatch, parts):
    handed = parts()
    ran = stand_in(monkeypatch, JOINED)
    written = {}
    real_write = case_module.write

    def write(job, surfaces, solver, work, **options):
        made = real_write(job, surfaces, solver, work, **options)
        written["stl"] = stl_solids(work / "constant" / "triSurface" / "meet_0.stl")
        written["air"] = stl_solids(work / "constant" / "triSurface" / "air.stl")
        return made

    monkeypatch.setattr(case_module, "write", write)
    job, out = a_solve(tmp_path, write_job, solver_dir, a_parts_job())
    result = engine.solve(job, out)

    check_through(result, [("in", "inlet"), ("out", "outlet")], meets=[("duct", "pipe")])
    assert handed == [[("duct", 0.0), ("pipe", 200.0)]]
    assert ran.ran[-1] == "simpleFoam" and cases_in(job) == []
    (meet,) = result["meets"]
    assert meet == {"a": "duct", "b": "pipe", "area_mm2": 1600, "flow_m3s": pytest.approx(0.0096, rel=1e-3),
                    "pressure_pa": pytest.approx(58.7 / 2, rel=1e-3), "total_pa": pytest.approx(58.7 / 2 + 4, rel=1e-3)}
    assert result["drop_pa"] == pytest.approx(58.7, rel=1e-3)
    # The pipe's far end, told in its own frame at x = 200 mm, is the joined air's end at x = 400 mm.
    (outlet,) = [corners for name, corners in written["air"].items() if name not in ("wall",) and corners[..., 0].min() > 0]
    assert outlet[..., 0] == pytest.approx(0.4)
    assert written["stl"]["meet_0"][..., 0] == pytest.approx(0.2)
    document, _ = glb.read_glb(out / "flow.glb")
    assert [node["name"] for node in document["nodes"]] == ["duct"]


def test_a_one_part_result_says_nothing_of_meets(tmp_path, write_job, solver_dir, monkeypatch, body):
    body(STRAIGHT)
    stand_in(monkeypatch, STRAIGHT)
    job, out = a_solve(tmp_path, write_job, solver_dir, a_through_job())
    assert "meets" not in engine.solve(job, out)


def test_an_opening_where_two_parts_meet_fails_before_any_program_runs(tmp_path, write_job, solver_dir, monkeypatch, parts):
    parts()
    ran = stand_in(monkeypatch, JOINED)
    raw = a_parts_job()
    # The duct's own far end, where the pipe begins.
    raw["openings"][1]["faces"] = [{"ref": "duct/air/F2", "item": "duct", "area": 1600, "centre": [200, 20, 20], "normal": [1, 0, 0]}]
    job, out = a_solve(tmp_path, write_job, solver_dir, raw)
    with pytest.raises(EngineError) as error:
        engine.solve(job, out)
    assert (error.value.code, error.value.at) == ("openings", "surface")
    assert error.value.message == (
        'The outlet "out" names duct/air/F2, which lies where duct meets pipe, inside the joined air: it can be no opening. '
        "Name a face on the outside of the air."
    )
    assert ran.ran == [] and cases_in(job) == []


def test_parts_that_cannot_be_joined_fail_before_any_program_runs(tmp_path, write_job, solver_dir, monkeypatch, parts):
    parts(refuse=EngineError("apart", "duct and pipe do not touch: their air is 3 mm apart.", "surface"))
    ran = stand_in(monkeypatch, JOINED)
    job, out = a_solve(tmp_path, write_job, solver_dir, a_parts_job())
    with pytest.raises(EngineError) as error:
        engine.solve(job, out)
    assert (error.value.code, error.value.at) == ("apart", "surface")
    assert ran.ran == [] and cases_in(job) == []
