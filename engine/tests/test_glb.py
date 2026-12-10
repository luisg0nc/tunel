import math
import struct

import numpy as np
import pytest

from conftest import a_job
from shapes import cube_mm
from tunel_kernel import air, glb, results
from tunel_kernel.job import read


def a_skin(item_id, at=(0.0, 0.0, 0.0), divisions=4):
    points, triangles = cube_mm(100.0, at=at, divisions=divisions)
    cp = np.linspace(-1, 1, len(points))
    shear = np.linspace(0, 5, len(points))
    return glb.Skin(item_id, points, triangles, cp, shear)


def accessor(document, binary, index, dtype, width):
    view = document["bufferViews"][document["accessors"][index]["bufferView"]]
    data = np.frombuffer(binary[view["byteOffset"] : view["byteOffset"] + view["byteLength"]], dtype=dtype)
    return data.reshape(-1, width) if width > 1 else data


def positions(path):
    document, binary = glb.read_glb(path)
    found = {}
    for node in document["nodes"]:
        if "mesh" in node:
            primitive = document["meshes"][node["mesh"]]["primitives"][0]
            found[node["name"]] = (accessor(document, binary, primitive["attributes"]["POSITION"], "<f4", 3), primitive)
    return document, binary, found


def test_friction_has_the_nodes_and_vertex_order_of_flow(tmp_path):
    skins = [a_skin("body"), a_skin("wing", at=(300, 0, 0))]
    glb.write(skins, -1.0, 1.0, results.RAMP, tmp_path)
    top = glb.write_friction(skins, results.RAMP, tmp_path)
    _, _, flow = positions(tmp_path / "flow.glb")
    document, binary, friction = positions(tmp_path / "friction.glb")
    assert list(flow) == list(friction) == ["body", "wing"]
    for name in flow:
        assert (flow[name][0] == friction[name][0]).all()
    assert top == pytest.approx(np.percentile(np.concatenate([s.shear for s in skins]), 99))
    # The most is the ramp's last colour, from the 99th percentile on.
    colour = accessor(document, binary, friction["wing"][1]["attributes"]["COLOR_0"], "<f4", 3)
    last = glb.linear(np.array([int(results.RAMP[-1][i : i + 2], 16) / 255 for i in (1, 3, 5)]))
    assert colour[-1] == pytest.approx(last, rel=1e-5)


def test_no_shear_is_a_top_of_0(tmp_path):
    skins = [glb.Skin("body", *cube_mm(100.0), np.zeros(8))]
    assert glb.write_friction(skins, results.RAMP, tmp_path) == 0
    assert glb.shear_top([glb.Skin("body", *cube_mm(100.0), np.zeros(8), np.full(8, np.nan))]) == 0


TWO_LINES = [np.array([[0.0, 0, 0], [10, 0, 0], [20, 0, 0]]), np.array([[50.0, 50, 400], [50, 50, 410]])]
TWO_SPEEDS = [np.array([1.0, 2.0, 3.0]), np.array([4.0, 5.0])]


def material(document, primitive):
    return document["materials"][primitive["material"]]


def test_lines_round_a_thing_in_the_wind_have_a_lit_skin_its_edges_and_lines_that_fade_away_from_it(tmp_path):
    skins = [a_skin("body"), a_skin("wing", at=(300, 0, 0))]
    glb.write_lines(skins, TWO_LINES, TWO_SPEEDS, glb.line_colours(5.0, 4.0), tmp_path, length=100.0)
    document, binary, found = positions(tmp_path / "lines.glb")
    assert [node["name"] for node in document["nodes"]] == ["skin", "edges", "lines"]
    skin = found["skin"][1]
    assert (found["skin"][0] == np.concatenate([s.points for s in skins])).all()
    assert "COLOR_0" not in skin["attributes"]
    # Lit, to show the shape: normals, and no unlit extension. Solid.
    normals = accessor(document, binary, skin["attributes"]["NORMAL"], "<f4", 3)
    assert np.linalg.norm(normals, axis=1) == pytest.approx(1, abs=1e-6)
    assert "extensions" not in material(document, skin) and "alphaMode" not in material(document, skin)
    # Each cube's twelve edges, each cut in four by its divisions, and none of its flat inner ones.
    edges = found["edges"][1]
    assert edges["mode"] == 1 and document["accessors"][edges["indices"]]["count"] == 2 * 2 * 12 * 4
    lines = found["lines"][1]
    assert lines["mode"] == 1
    assert accessor(document, binary, lines["indices"], "<u4", 1).tolist() == [0, 1, 1, 2, 3, 4]
    assert len(found["lines"][0]) == 5
    # Four to a colour: the last is how much is seen, whole on the skin and faint far from it, and the material blends.
    seen = accessor(document, binary, lines["attributes"]["COLOR_0"], "<f4", 4)[:, 3]
    assert seen[0] == pytest.approx(1) and seen[3] == pytest.approx(glb.FAINTEST)
    assert material(document, lines)["alphaMode"] == "BLEND"


def test_lines_through_a_part_have_a_faint_wall_and_whole_lines(tmp_path):
    glb.write_lines([a_skin("body")], TWO_LINES, TWO_SPEEDS, glb.line_colours(5.0, None), tmp_path, through=True)
    document, binary, found = positions(tmp_path / "lines.glb")
    wall = material(document, found["skin"][1])
    assert wall["alphaMode"] == "BLEND" and wall["pbrMetallicRoughness"]["baseColorFactor"][3] == pytest.approx(glb.WALL_ALPHA)
    lines = found["lines"][1]
    assert document["accessors"][lines["attributes"]["COLOR_0"]]["type"] == "VEC3"
    assert "alphaMode" not in material(document, lines)


def test_the_colours_of_the_lines_are_their_speed_against_the_wind_s():
    coloured = glb.line_colours(30.0, 20.0)
    # The fastest air is under twice the wind's: the ramp ends there. The wind's speed is at a stop of its own, in grey.
    assert coloured["top_ms"] == pytest.approx(30.0)
    stops = {stop["colour"]: stop["at"] for stop in coloured["ramp"]}
    assert stops[glb.AS_FAST] == pytest.approx(20 / 30)
    assert coloured["ramp"][0]["at"] == 0 and coloured["ramp"][-1]["at"] == pytest.approx(1)
    assert [stop["at"] for stop in coloured["ramp"]] == sorted(stop["at"] for stop in coloured["ramp"])
    rgb = glb.colours_at(np.array([0.0, 20.0, 30.0, 99.0]), coloured["top_ms"], coloured["ramp"])
    assert rgb[1] == pytest.approx([int(glb.AS_FAST[i : i + 2], 16) / 255 for i in (1, 3, 5)])
    assert (rgb[3] == rgb[2]).all()
    # Air little faster than the wind still has room above it; a jet far faster is held to twice the wind's.
    assert glb.line_colours(21.0, 20.0)["top_ms"] == pytest.approx(25.0)
    assert glb.line_colours(90.0, 20.0)["top_ms"] == pytest.approx(40.0)


def test_the_colours_of_lines_through_a_part_run_from_still_to_the_fastest():
    coloured = glb.line_colours(12.0, None)
    assert coloured["top_ms"] == pytest.approx(12.0)
    assert [stop["colour"] for stop in coloured["ramp"]] == list(glb.THROUGH_RAMP)
    assert glb.line_colours(0.0, None)["top_ms"] > 0


def test_no_lines_is_a_lines_node_with_nothing_to_draw(tmp_path):
    glb.write_lines([a_skin("body")], [], [], glb.line_colours(5.0, 4.0), tmp_path, length=100.0)
    document, _, found = positions(tmp_path / "lines.glb")
    assert [node["name"] for node in document["nodes"]] == ["skin", "edges", "lines"] and "lines" not in found


def test_the_edges_are_where_the_skin_turns():
    points, triangles = cube_mm(100.0, divisions=1)
    assert len(glb.edges(points, triangles)) == 12
    assert len(glb.edges(points, triangles, degrees=95)) == 0
    # Without its top, the top's four edges have one triangle each: what a coarser skin has where it merged, so none.
    top = points[triangles].mean(axis=1)[:, 2] > 99
    assert len(glb.edges(points, triangles[~top])) == 8


def test_a_short_run_of_edges_is_left_out():
    big, big_triangles = cube_mm(100.0, divisions=1)
    small, small_triangles = cube_mm(0.5, divisions=1, at=(50.0, 50.0, 200.0))
    points = np.concatenate([big, small])
    triangles = np.concatenate([big_triangles, small_triangles + len(big)])
    # The small cube's twelve edges are one run 6 mm long, under 3 % of the 245 mm the two reach.
    found = glb.edges(points, triangles)
    assert len(found) == 12 and (found < len(big)).all()
    assert len(glb.edges(points, triangles, shortest=0)) == 24


def test_a_large_skin_is_made_coarser_and_keeps_its_values(tmp_path):
    big = a_skin("body", divisions=150)
    assert len(big.points) > 100_000
    small = a_skin("wing", at=(300, 0, 0))
    made = glb.coarser([big, small], most=20_000)
    assert sum(len(s.points) for s in made) <= 20_000
    assert made[1] is small or len(made[1].points) <= len(small.points)
    coarse = made[0]
    assert coarse.triangles.max() < len(coarse.points)
    assert coarse.cp.min() >= -1 - 1e-9 and coarse.cp.max() <= 1 + 1e-9
    assert np.ptp(coarse.points, axis=0) == pytest.approx(np.ptp(big.points, axis=0), rel=0.05)


def test_a_small_skin_is_left_as_it_is():
    skins = [a_skin("body")]
    assert glb.coarser(skins)[0] is skins[0]


def test_the_probe_is_three_floats_a_vertex_in_flow_s_order(tmp_path, write_job):
    job = read(write_job(a_job()))
    skins = [a_skin("body"), a_skin("wing", at=(300, 0, 0))]
    data = results.probe(skins, job)
    count = sum(len(s.points) for s in skins)
    assert len(data) == 12 * count
    values = np.frombuffer(data, dtype="<f4").reshape(-1, 3)
    cp = np.concatenate([s.cp for s in skins])
    assert values[:, 0] == pytest.approx(cp, abs=1e-6)
    q = 0.5 * job.air.density * job.wind.speed_ms**2
    assert values[:, 1] == pytest.approx(cp * q, rel=1e-5)
    assert values[:, 2] == pytest.approx(np.concatenate([s.shear for s in skins]), rel=1e-6)
    # The second item's first vertex is read at its offset.
    first = len(skins[0].points)
    assert struct.unpack_from("<3f", data, 12 * first) == pytest.approx((skins[1].cp[0], skins[1].cp[0] * q, skins[1].shear[0]))


def test_the_new_files_stay_small_at_the_largest_inputs(tmp_path, write_job):
    """The largest the code allows: a skin of any size is brought to `MOST_VERTICES`, the grid is at most 160 x 80 x
    80, and 120 lines of at most 801 points."""
    job = read(write_job(a_job()))
    skins = glb.coarser([a_skin("body", divisions=200), a_skin("wing", at=(300, 0, 0), divisions=200)])
    glb.write(skins, -1.0, 1.0, results.RAMP, tmp_path)
    glb.write_friction(skins, results.RAMP, tmp_path)
    traced = [np.column_stack([np.arange(801.0), np.full(801, float(i)), np.zeros(801)]) for i in range(120)]
    glb.write_lines(skins, traced, [np.ones(801)] * 120, glb.line_colours(2.0, 1.5), tmp_path, length=400.0)
    (tmp_path / "probe.bin").write_bytes(results.probe(skins, job))
    grid = air.Grid(n=(160, 80, 80), low_mm=np.zeros(3), cell_mm=10.0)
    count = math.prod(grid.n)
    air.write(grid, np.ones((count, 3)), np.zeros(count), np.ones(count, bool), job, tmp_path / "air.bin")
    sizes = {p.name: p.stat().st_size for p in tmp_path.iterdir() if p.suffix in (".glb", ".bin")}
    assert sum(sizes.values()) < 11 * 2**20, sizes
