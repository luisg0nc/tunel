"""The case of a study of flow through a part: the body's box as the background, its regions as patches, and each
opening's condition by what the job gives."""

import re

import numpy as np
import pytest

from case_dict import parse, vector
from conftest import a_through_job
from shapes import STRAIGHT, TEE, a_body, plane_face
from test_case import read_all, solver  # noqa: F401 (a fixture)
from tunel_kernel import case, inside, regions
from tunel_kernel.job import read

DENSITY = 1.225


def block(work):
    """The background block as blockMesh will make it: its corners, in its order, and its counts of cells."""
    text = (work / "system" / "blockMeshDict").read_text()
    listed = text.split("vertices", 1)[1].split("blocks", 1)[0]
    corners = np.array([[float(v) for v in found.split()] for found in re.findall(r"\(([^()]+)\)", listed)])
    counts = re.search(r"hex\s*\([^()]*\)\s*\(([^()]*)\)", text).group(1).split()
    return corners, [int(n) for n in counts]


def held_off_the_block_s_cells(work, point):
    """The point lies at 0.3 or 0.7 of a cell of the block, as blockMesh divides it, along each of its edges: so 0.2 of a
    cell or more from a face at every level of refinement."""
    corners, counts = block(work)
    for corner, n in zip((1, 3, 4), counts):
        edge = corners[corner] - corners[0]
        length = float(np.linalg.norm(edge))
        share = float((point - corners[0]) @ edge / length) / (length / n)
        assert min(abs(share % 1 - 0.3), abs(share % 1 - 0.7)) < 1e-6, share
        for level in range(1, 8):
            scaled = share * 2**level
            assert abs(scaled - round(scaled)) > 0.2 - 1e-6


def test_the_point_is_held_off_the_block_s_own_cells_where_the_cell_does_not_divide_the_box(tmp_path, write_job, solver, monkeypatch):
    # A background cell that the box's sides are no whole number of: blockMesh's cells are then smaller than it.
    monkeypatch.setattr(case, "through_sizes", lambda job, body: case.Sizes(0.00737, 2, 0, 3, 1000))
    _, made, work = written(tmp_path, write_job, solver)
    _, counts = block(work)
    corners, _ = block(work)
    lengths = [np.linalg.norm(corners[c] - corners[0]) for c in (1, 3, 4)]
    assert any(abs(length / n - 0.00737) > 1e-6 for length, n in zip(lengths, counts))
    point = np.array(vector(parse((work / "system" / "snappyHexMeshDict").read_text())["castellatedMeshControls"]["locationInMesh"]))
    held_off_the_block_s_cells(work, point)


def written(tmp_path, write_job, solver, *, body=None, openings=None, **changes):
    body = body or a_body(STRAIGHT)
    raw = a_through_job(**changes)
    if openings is not None:
        raw["openings"] = openings
    job = read(write_job(raw))
    sorted_ = regions.sort(body, job.openings)
    work = tmp_path / "case"
    made = case.write(job, (body,), solver, work, regions=sorted_)
    return job, made, work


def field(work, name):
    return parse((work / "0.orig" / name).read_text())["boundaryField"]


def tee_openings(body, inlet, left, right):
    return [
        {"name": "in", "kind": "inlet", **inlet, "faces": [plane_face("tee/air/F1", body, 0, -1, 0)]},
        {"name": "left", "kind": "outlet", **left, "faces": [plane_face("tee/air/F2", body, 1, -1, -80)]},
        {"name": "right", "kind": "outlet", **right, "faces": [plane_face("tee/air/F3", body, 1, 1, 120)]},
    ]


def numbers(speed=None, flow=None, pressure=None):
    return {"speed_ms": speed, "flow_m3s": flow, "pressure_pa": pressure}


def test_every_file_parses_and_the_body_is_one_stl_of_regions(tmp_path, write_job, solver):
    _, made, work = written(tmp_path, write_job, solver)
    files = read_all(work)
    assert set(files) == {
        "system/blockMeshDict", "system/surfaceFeatureExtractDict", "system/snappyHexMeshDict", "system/controlDict",
        "system/fvSchemes", "system/fvSolution", "system/decomposeParDict", "constant/transportProperties",
        "constant/turbulenceProperties", "0.orig/U", "0.orig/p", "0.orig/k", "0.orig/omega", "0.orig/nut",
    }
    assert [p.name for p in (work / "constant" / "triSurface").iterdir()] == ["air.stl"]
    stl = (work / "constant" / "triSurface" / "air.stl").read_text()
    assert [line.split()[1] for line in stl.splitlines() if line.startswith("solid ")] == ["wall", "opening_in", "opening_out"]
    # Metres.
    assert "vertex 0.2 " in stl
    assert [port.patch for port in made.ports] == ["air_opening_in", "air_opening_out"]


def test_the_wall_s_patch_matches_no_opening_s_even_one_called_wall(tmp_path, write_job, solver):
    body = a_body(STRAIGHT)
    openings = a_through_job()["openings"]
    openings[1]["name"] = "wall"
    _, made, work = written(tmp_path, write_job, solver, body=body, openings=openings)
    patches = set(field(work, "U")) - {"#includeEtc"}
    assert patches == {"outside", "air_wall", "air_opening_in", "air_opening_wall"}
    assert made.wall == "air_wall" and "air_wall" not in [port.patch for port in made.ports]


def test_an_inlet_by_speed_comes_in_along_its_inward_normal(tmp_path, write_job, solver):
    _, _, work = written(tmp_path, write_job, solver)
    u, p = field(work, "U"), field(work, "p")
    assert u["air_opening_in"]["type"] == "fixedValue" and vector(u["air_opening_in"]["value"]) == pytest.approx([6, 0, 0])
    assert p["air_opening_in"] == {"type": "zeroGradient"}
    # The outlet by static pressure, in the solver's pressure over density, lets air back in.
    assert p["air_opening_out"] == {"type": "fixedValue", "value": "uniform 0"}
    assert u["air_opening_out"]["type"] == "pressureInletOutletVelocity"
    assert u["air_wall"] == {"type": "noSlip"}
    assert field(work, "k")["air_wall"]["type"] == "kqRWallFunction"
    assert field(work, "omega")["air_wall"]["type"] == "omegaWallFunction"
    assert field(work, "nut")["air_wall"]["type"] == "nutUSpaldingWallFunction"
    for name in ("k", "omega"):
        assert field(work, name)["air_opening_in"]["type"] == "inletOutlet"


def test_each_kind_of_opening_has_its_condition(tmp_path, write_job, solver):
    body = a_body(TEE)
    openings = tee_openings(body, numbers(flow=0.0096), numbers(pressure=-20), numbers(flow=0.004))
    _, _, work = written(tmp_path, write_job, solver, body=body, openings=openings)
    u, p = field(work, "U"), field(work, "p")
    assert u["air_opening_in"]["type"] == "flowRateInletVelocity" and float(u["air_opening_in"]["volumetricFlowRate"]) == 0.0096
    assert p["air_opening_in"] == {"type": "zeroGradient"}
    assert p["air_opening_left"] == {"type": "fixedValue", "value": f"uniform {-20 / DENSITY:.10g}"}
    assert u["air_opening_right"]["type"] == "flowRateOutletVelocity" and float(u["air_opening_right"]["volumetricFlowRate"]) == 0.004
    assert p["air_opening_right"] == {"type": "zeroGradient"}


def test_an_inlet_by_total_pressure(tmp_path, write_job, solver):
    body = a_body(TEE)
    openings = tee_openings(body, numbers(pressure=50), numbers(pressure=0), numbers(pressure=0))
    _, _, work = written(tmp_path, write_job, solver, body=body, openings=openings)
    u, p = field(work, "U"), field(work, "p")
    assert p["air_opening_in"]["type"] == "totalPressure" and p["air_opening_in"]["p0"] == f"uniform {50 / DENSITY:.10g}"
    assert u["air_opening_in"]["type"] == "pressureInletOutletVelocity"


def test_every_patch_has_an_entry_in_every_field_after_the_constraint_types(tmp_path, write_job, solver):
    _, made, work = written(tmp_path, write_job, solver)
    block = parse((work / "system" / "blockMeshDict").read_text())
    made_by_block = re_names((work / "system" / "blockMeshDict").read_text())
    assert made_by_block == ["outside"]
    for name in ("U", "p", "k", "omega", "nut"):
        entries = field(work, name)
        assert list(entries)[0] == "#includeEtc"
        assert set(entries) - {"#includeEtc"} == {"outside", made.wall, *[port.patch for port in made.ports]}
    assert block["FoamFile"]["object"] == "blockMeshDict"


def re_names(text):
    after = text.split("boundary", 1)[1]
    return [line.strip() for line in after.splitlines() if line.startswith("    ") and not line.startswith("     ") and line.strip() not in ("{", "}")]


def test_the_background_is_the_body_s_box_grown_by_a_tenth(tmp_path, write_job, solver):
    _, _, work = written(tmp_path, write_job, solver)
    text = (work / "system" / "blockMeshDict").read_text()
    listed = text.split("vertices", 1)[1].split("blocks", 1)[0]
    corners = np.array([[float(v) for v in found.split()] for found in re.findall(r"\(([^()]+)\)", listed)])
    assert corners.shape == (8, 3)
    np.testing.assert_allclose(corners.min(axis=0), [-0.02, -0.004, -0.004], atol=1e-9)
    np.testing.assert_allclose(corners.max(axis=0), [0.22, 0.044, 0.044], atol=1e-9)


def test_the_mesher_keeps_the_air_inside_the_body_with_layers_on_the_wall_alone(tmp_path, write_job, solver):
    body = a_body(STRAIGHT)
    _, made, work = written(tmp_path, write_job, solver, body=body)
    snappy = parse((work / "system" / "snappyHexMeshDict").read_text())
    controls = snappy["castellatedMeshControls"]
    assert snappy["geometry"] == {"air.stl": {"type": "triSurfaceMesh", "name": "air"}}
    surface = controls["refinementSurfaces"]["air"]
    assert surface["patchInfo"] == {"type": "wall"}
    assert set(surface["regions"]) == {"opening_in", "opening_out"}
    assert all(r["patchInfo"] == {"type": "patch"} for r in surface["regions"].values())
    assert controls["refinementRegions"] == {}
    assert list(snappy["addLayersControls"]["layers"]) == ["air_wall"]
    point = np.array(vector(controls["locationInMesh"]))
    assert inside.contains(body, point)
    held_off_the_block_s_cells(work, point)


def test_the_function_objects_measure_each_opening_and_the_skin(tmp_path, write_job, solver):
    _, made, work = written(tmp_path, write_job, solver)
    functions = control(work)["functions"]
    assert not [f for f in functions.values() if f["type"] == "forces"]
    assert functions["pTotal"]["type"] == "pressure" and functions["pTotal"]["mode"] == "total"
    assert functions["pTotal"]["result"] == "pTotal" and functions["pTotal"]["rho"] == "rhoInf" and functions["pTotal"]["rhoInf"] == "1"
    names = list(functions)
    for i, port in enumerate(made.ports):
        flow, pressure = functions[f"flow_{i}"], functions[f"pressure_{i}"]
        assert (flow["type"], flow["regionType"], flow["name"], flow["operation"], flow["fields"]) == (
            "surfaceFieldValue", "patch", port.patch, "sum", "( phi )")
        assert (pressure["operation"], pressure["fields"], pressure["name"]) == ("areaAverage", "( p pTotal )", port.patch)
        assert flow["writeControl"] == "timeStep" and flow["log"] == "true"
        # The total pressure is made before it is averaged.
        assert names.index("pTotal") < names.index(f"pressure_{i}")
    assert functions["skin"]["surfaces"] == {made.names[0]: {"type": "patch", "patches": "( air_wall )", "triangulate": "true"}}
    assert functions["openings"]["fields"] == "( p U )"
    assert set(functions["openings"]["surfaces"]) == {"opening_in", "opening_out"}
    assert functions["wallShearStress"]["patches"] == "( air_wall )"


def control(work):
    text = (work / "system" / "controlDict").read_text()
    text = re.sub(r"points\s+\(\n.*?\n\);", "points ();", text, flags=re.S)
    return parse(text)


def test_the_air_is_sampled_on_the_body_s_box(tmp_path, write_job, solver):
    _, made, _ = written(tmp_path, write_job, solver)
    low, high = made.grid.box_mm()
    assert (low <= [0, 0, 0]).all() and (high >= [200, 40, 40]).all()
    assert (high - low)[0] < 200 + 2 * made.grid.cell_mm
    assert len(made.cloud) == made.grid.count()


def test_stop_now_keeps_the_openings_measured(tmp_path, write_job, solver):
    job, made, work = written(tmp_path, write_job, solver)
    case.stop_now(made, job)
    told = control(work)
    assert told["stopAt"] == "writeNow" and "flow_0" in told["functions"] and "pTotal" in told["functions"]


def test_the_steps_are_the_outside_ones(tmp_path, write_job, solver):
    _, made, _ = written(tmp_path, write_job, solver, threads=1)
    assert [s.name for s in made.steps] == ["blockMesh", "surfaceFeatureExtract", "snappyHexMesh", "checkMesh", "potentialFoam", "simpleFoam"]


@pytest.mark.parametrize("mesh", ["quick", "normal", "fine"])
def test_the_estimate_is_near_the_aim(tmp_path, write_job, solver, mesh):
    _, made, _ = written(tmp_path, write_job, solver, mesh=mesh)
    aim = case.AIMS[mesh]
    assert aim / 2 <= made.sizes.estimate <= aim * 2


def test_the_inlet_s_air_brings_its_turbulence(tmp_path, write_job, solver):
    _, made, work = written(tmp_path, write_job, solver)
    k = field(work, "k")["air_opening_in"]
    assert k["inletValue"] == f"uniform {1.5 * (case.THROUGH_INTENSITY * 6) ** 2:.10g}"
    assert made.speed == 6


def solution(work):
    return parse((work / "system" / "fvSolution").read_text())


def test_an_inlet_by_pressure_is_solved_by_plain_simple_with_the_pressure_relaxed(tmp_path, write_job, solver):
    """A real duct with a total pressure at its inlet ran away under SIMPLEC (its inflow doubled at each iteration):
    the speed at the face lowers the pressure there, which draws more air. Plain SIMPLE, the pressure relaxed to 0.3
    and the velocity to 0.7, settled on the flow the pressure gives."""
    body = a_body(TEE)
    openings = tee_openings(body, numbers(pressure=50), numbers(pressure=0), numbers(pressure=0))
    _, _, work = written(tmp_path, write_job, solver, body=body, openings=openings)
    told = solution(work)
    assert told["SIMPLE"]["consistent"] == "no"
    assert told["relaxationFactors"]["fields"] == {"p": "0.3"}
    assert told["relaxationFactors"]["equations"]["U"] == "0.7"


@pytest.mark.parametrize("inlet", [numbers(speed=6), numbers(flow=0.01)])
def test_an_inlet_by_speed_or_flow_keeps_simplec(tmp_path, write_job, solver, inlet):
    body = a_body(TEE)
    openings = tee_openings(body, inlet, numbers(pressure=0), numbers(pressure=0))
    _, _, work = written(tmp_path, write_job, solver, body=body, openings=openings)
    told = solution(work)
    assert told["SIMPLE"]["consistent"] == "yes" and "fields" not in told["relaxationFactors"]
    assert told["relaxationFactors"]["equations"]["U"] == "0.9"
