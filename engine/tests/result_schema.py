"""The shape of `result.json` as the protocol says it, held by hand: each key, its type and its range.

Three keys may be null and no others: `ground` (free air), `mesh.layers_share` (the mesher printed no table of layers)
and `mesh.yplus` (the solver wrote no y+).
"""

import math
import re

FORCE_KEYS = {"drag_n", "lift_n", "side_n", "cd", "cl", "cs", "force_n", "moment_nm", "centre_mm"}


def _number(value, where, nullable=False):
    if value is None and nullable:
        return
    assert isinstance(value, (int, float)) and not isinstance(value, bool), f"{where} is not a number: {value!r}"
    assert math.isfinite(value), f"{where} is not finite"


def _vector(value, where):
    assert isinstance(value, list) and len(value) == 3, f"{where} is not three numbers"
    for i, v in enumerate(value):
        _number(v, f"{where}[{i}]")


def _keys(value, keys, where):
    assert isinstance(value, dict), f"{where} is not an object"
    assert set(value) == set(keys), f"{where} has {sorted(value)}, not {sorted(keys)}"


def _force(value, where):
    _keys(value, FORCE_KEYS, where)
    for key in ("drag_n", "lift_n", "side_n", "cd", "cl", "cs"):
        _number(value[key], f"{where}.{key}")
    for key in ("force_n", "moment_nm", "centre_mm"):
        _vector(value[key], f"{where}.{key}")


def check(result, item_ids):
    _keys(
        result,
        {"protocol", "type", "settled", "residuals", "drag_moved", "iterations", "mesh", "wind", "up", "ground", "reference",
         "forces", "pressure", "ramp", "seconds", "versions", "friction", "air", "lines"},
        "result",
    )
    assert result["protocol"] == 1 and result["type"] == "outside"
    assert result["settled"] in ("settled", "nearly", "not settled")
    _keys(result["residuals"], {"p", "U", "k", "omega"}, "residuals")
    for key, value in result["residuals"].items():
        _number(value, f"residuals.{key}")
    _number(result["drag_moved"], "drag_moved")
    assert isinstance(result["iterations"], int) and result["iterations"] > 0
    mesh = result["mesh"]
    _keys(mesh, {"name", "cells", "layers_share", "yplus"}, "mesh")
    assert mesh["name"] in ("quick", "normal", "fine") and isinstance(mesh["cells"], int)
    _number(mesh["layers_share"], "mesh.layers_share", nullable=True)
    if mesh["yplus"] is not None:
        _keys(mesh["yplus"], {"min", "mean", "max"}, "mesh.yplus")
    _keys(result["wind"], {"speed_ms", "direction"}, "wind")
    _vector(result["wind"]["direction"], "wind.direction")
    _vector(result["up"], "up")
    if result["ground"] is not None:
        _keys(result["ground"], {"offset_mm", "moving"}, "ground")
        _number(result["ground"]["offset_mm"], "ground.offset_mm")
        assert isinstance(result["ground"]["moving"], bool)
    _keys(result["reference"], {"area_mm2", "length_mm", "measured"}, "reference")
    assert result["reference"]["area_mm2"] > 0 and result["reference"]["length_mm"] > 0
    assert isinstance(result["reference"]["measured"], bool)
    _keys(result["forces"], {"total", "items"}, "forces")
    _force(result["forces"]["total"], "forces.total")
    assert list(result["forces"]["items"]) == list(item_ids)
    for item_id, value in result["forces"]["items"].items():
        _force(value, f"forces.items.{item_id}")
    _keys(result["pressure"], {"cp_min", "cp_max"}, "pressure")
    assert result["pressure"]["cp_min"] <= result["pressure"]["cp_max"]
    assert result["ramp"] and all(isinstance(c, str) and len(c) == 7 and c.startswith("#") for c in result["ramp"])
    _keys(result["seconds"], {"surface", "mesh", "solve"}, "seconds")
    _keys(result["versions"], {"solver", "gmsh"}, "versions")
    # Slice 2: the friction's top, the sampled air's box and the flow lines.
    _keys(result["friction"], {"max_pa"}, "friction")
    _number(result["friction"]["max_pa"], "friction.max_pa")
    assert result["friction"]["max_pa"] >= 0
    air = result["air"]
    _keys(air, {"n", "box_mm", "speed_max_ms", "cp_min", "cp_max"}, "air")
    assert isinstance(air["n"], list) and len(air["n"]) == 3
    assert all(isinstance(n, int) and not isinstance(n, bool) and 1 <= n <= 160 for n in air["n"]), "air.n"
    _keys(air["box_mm"], {"min", "max"}, "air.box_mm")
    _vector(air["box_mm"]["min"], "air.box_mm.min")
    _vector(air["box_mm"]["max"], "air.box_mm.max")
    assert all(a < b for a, b in zip(air["box_mm"]["min"], air["box_mm"]["max"])), "air.box_mm"
    for key in ("speed_max_ms", "cp_min", "cp_max"):
        _number(air[key], f"air.{key}")
    assert air["speed_max_ms"] > 0 and air["cp_min"] < air["cp_max"]
    _lines(result["lines"])


def _lines(lines):
    """`lines`: what `lines.glb` draws, and the ramp its lines are coloured by from 0 m/s to `top_ms`, as a legend takes
    one: 2 to 16 stops, from 0 to 1, each above the one before, in #rrggbb."""
    _keys(lines, {"count", "points", "top_ms", "ramp"}, "lines")
    for key in ("count", "points"):
        value = lines[key]
        assert isinstance(value, int) and not isinstance(value, bool) and value >= 0, f"lines.{key}"
    _number(lines["top_ms"], "lines.top_ms")
    assert lines["top_ms"] > 0, "lines.top_ms"
    ramp = lines["ramp"]
    assert isinstance(ramp, list) and 2 <= len(ramp) <= 16, "lines.ramp"
    for i, stop in enumerate(ramp):
        _keys(stop, {"at", "colour"}, f"lines.ramp[{i}]")
        _number(stop["at"], f"lines.ramp[{i}].at")
        assert re.fullmatch(r"#[0-9a-f]{6}", stop["colour"]), f"lines.ramp[{i}].colour"
    places = [stop["at"] for stop in ramp]
    assert places[0] == 0 and places[-1] == 1 and all(a < b for a, b in zip(places, places[1:])), "lines.ramp"


OPENING_KEYS = {"name", "kind", "area_mm2", "flow_m3s", "speed_ms", "pressure_pa", "total_pa", "back_share"}


MEET_KEYS = {"a", "b", "area_mm2", "flow_m3s", "pressure_pa", "total_pa"}


def check_through(result, openings, meets=None):
    """A through study's result, `openings` being the (name, kind) of each, in the job's order. The same three keys may
    be null: none of a through result's own may. Of several parts, `meets` is the (a, b) of each two that meet, and the
    result says each; of one part it has no `meets`."""
    _keys(
        result,
        {"protocol", "type", "settled", "residuals", "drop_moved", "iterations", "mesh", "openings", "drop_pa", "split",
         "pressure", "speed_max_ms", "reynolds", "ramp", "seconds", "versions", "friction", "air", "lines"}
        | ({"meets"} if meets is not None else set()),
        "result",
    )
    if meets is not None:
        assert [(m["a"], m["b"]) for m in result["meets"]] == list(meets)
        for i, meet in enumerate(result["meets"]):
            _keys(meet, MEET_KEYS, f"meets[{i}]")
            for key in MEET_KEYS - {"a", "b"}:
                _number(meet[key], f"meets[{i}].{key}")
            assert meet["area_mm2"] > 0
    assert result["protocol"] == 1 and result["type"] == "through"
    assert result["settled"] in ("settled", "nearly", "not settled")
    _keys(result["residuals"], {"p", "U", "k", "omega"}, "residuals")
    for key, value in result["residuals"].items():
        _number(value, f"residuals.{key}")
    _number(result["drop_moved"], "drop_moved")
    assert isinstance(result["iterations"], int) and result["iterations"] > 0
    mesh = result["mesh"]
    _keys(mesh, {"name", "cells", "layers_share", "yplus"}, "mesh")
    _number(mesh["layers_share"], "mesh.layers_share", nullable=True)
    if mesh["yplus"] is not None:
        _keys(mesh["yplus"], {"min", "mean", "max"}, "mesh.yplus")
    assert isinstance(result["openings"], list)
    assert [(o["name"], o["kind"]) for o in result["openings"]] == list(openings)
    for i, opening in enumerate(result["openings"]):
        _keys(opening, OPENING_KEYS, f"openings[{i}]")
        for key in OPENING_KEYS - {"name", "kind"}:
            _number(opening[key], f"openings[{i}].{key}")
        assert opening["area_mm2"] > 0 and 0 <= opening["back_share"] <= 1
    _number(result["drop_pa"], "drop_pa")
    _keys(result["split"], {name for name, kind in openings if kind == "outlet"}, "split")
    for name, share in result["split"].items():
        _number(share, f"split.{name}")
    _keys(result["pressure"], {"min_pa", "max_pa"}, "pressure")
    assert result["pressure"]["min_pa"] < result["pressure"]["max_pa"]
    _number(result["speed_max_ms"], "speed_max_ms")
    assert result["speed_max_ms"] > 0
    assert isinstance(result["reynolds"], int) and not isinstance(result["reynolds"], bool) and result["reynolds"] >= 0
    assert result["ramp"] and all(isinstance(c, str) and len(c) == 7 and c.startswith("#") for c in result["ramp"])
    _keys(result["seconds"], {"surface", "mesh", "solve"}, "seconds")
    _keys(result["versions"], {"solver", "gmsh"}, "versions")
    _keys(result["friction"], {"max_pa"}, "friction")
    assert result["friction"]["max_pa"] >= 0
    air = result["air"]
    _keys(air, {"n", "box_mm", "speed_max_ms", "cp_min", "cp_max", "p_unit"}, "air")
    assert air["p_unit"] == "Pa"
    assert all(isinstance(n, int) and 1 <= n <= 160 for n in air["n"]), "air.n"
    assert air["speed_max_ms"] > 0 and air["cp_min"] < air["cp_max"]
    _lines(result["lines"])
