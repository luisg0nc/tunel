"""The shape of `result.json` as the protocol says it, held by hand: each key, its type and its range.

Three keys may be null and no others: `ground` (free air), `mesh.layers_share` (the mesher printed no table of layers)
and `mesh.yplus` (the solver wrote no y+).
"""

import math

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
    _keys(result["lines"], {"count", "points"}, "lines")
    for key in ("count", "points"):
        value = result["lines"][key]
        assert isinstance(value, int) and not isinstance(value, bool) and value >= 0, f"lines.{key}"
