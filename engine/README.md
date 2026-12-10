# tunel's engine

It makes a closed surface of each part with gmsh, writes a flow case, runs OpenFOAM's programs on it and draws the
result. Apache-2.0. gmsh and OpenFOAM are GPL programs: the engine runs each as a program in its own process, imports
neither and carries none of their code. Its case files are written from the keys the programs read, not from a
tutorial's text.

This offering is not approved or endorsed by OpenCFD Limited.
OPENFOAM® is a registered trade mark of OpenCFD Limited.

- gmsh is the `gmsh` program of the PyPI wheel pinned in `pyproject.toml` (4.15.2), in the engine's environment. The
  wheel's script starts with whatever `python` is first on `PATH`, so the engine runs it with its environment's own
  interpreter. It needs a few system libraries, `libGLU.so.1` among them.
- OpenFOAM is not shipped. The engine runs ESI's (openfoam.com), v2406 or later, with MPI. It looks for the install in
  this order: the job's `solver_dir`, `TUNEL_OPENFOAM`, `WM_PROJECT_DIR`, then `/usr/lib/openfoam/openfoam*`,
  `/opt/OpenFOAM/OpenFOAM-v*`, `/opt/openfoam*` and `~/OpenFOAM/OpenFOAM-v*` (newest first in each). An install is a
  folder with `etc/bashrc`, which is sourced once in `bash` to read its environment. The Foundation's (openfoam.org) is
  found and said not to be run yet.

Units: the job and the answer are in millimetres and newtons, in the first item's frame, Z up. Inside the case the
engine works in metres.

## The run protocol

One process for each op: `python -m tunel_kernel <op> [args]`. Every line on stdout is one JSON object. The exit code is
0, or 1 for a solve that failed and for arguments that name no op.

| Op | What it answers |
|---|---|
| `ping` | `{ "ok": true, "engine": "tunel_kernel", "version": "1.0.0", "protocol": 1 }` |
| `versions` | `{ "ok": true, "engine", "version", "protocol", "gmsh": "4.15.2" \| null, "solver": Solver }` |
| `solve --job <file> --out <dir>` | stage lines, then one end line |

`Solver` is `{ "found": false }`, or `{ "found": true, "flavour": "esi" | "foundation", "version": "v2606", "api": 2606
| null, "dir": string, "mpi": bool, "usable": bool, "why": string | null }`. `usable` is true only for `esi` with `api`
2406 or later, MPI and every program a solve runs; else `why` says why in a sentence.

A stage line is `{ "event": "stage", "stage": "surface" | "mesh" | "start" | "solve" | "read", "line": string,
"fraction": number }`. `fraction` runs from 0 to 1 over the whole solve: the surface to 0.05, the mesh to 0.3, the start
to 0.35, the solve to 0.95 and the reading to 1. During the solve the line reads "Solving: iteration 12 of 500, drag
310 N", or of a through study "Solving: iteration 12 of 500, drop 58.7 Pa" once every opening has said its flow and
total pressure. A line is sent at most every half second, and at once for a new stage.

The end line is `{ "ok": true, "result": Result }` or `{ "ok": false, "code": string, "message": string, "at": stage }`.

| Code | When |
|---|---|
| `job` | `job.json` cannot be read or breaks a rule below, or the arguments name no op |
| `mach` | the wind, or the air at an inlet (by its speed, its flow or its pressure), is past Mach 0.3 (about 103 m/s) |
| `no_solver` | no install was found, or the one found cannot be run (said before anything is made) |
| `surface_open` | an item's surface is not closed (naming the items; of a through study, the middle of the hole) |
| `openings` | of a through study: a face of an opening matches no face of the body, or several, or one that another opening has, or lies where two parts meet; every face is named, so there is no wall; or no air went through any opening |
| `inside` | of a through study: no point inside the body was found in from the first inlet |
| `overlap` | two items share volume, or the ground cuts through an item (naming them); of a through study of several parts, two bodies share more than a sliver |
| `apart` | of a through study of several parts: the bodies do not all meet over a face (naming the nearest two and the gap) |
| `mesh` | gmsh could not make an item's surface, the mesher failed, or the mesh failed its check |
| `diverged` | the solver's residuals ran away or it hit a floating point fault: it is stopped at once |
| `timeout` | the whole ran past `run_s` |
| `cancelled` | the engine was sent a SIGTERM or SIGINT; `message` is "The solve was cancelled." and the exit code 143 |
| `crash` | a program stopped with an error (its own words), the results cannot be read, or a fault of the engine's own |

A SIGTERM or SIGINT ends every program at once, then the case is deleted, then the end line is said, all within about a
second (more only while the disk deletes a large case). What a kill cuts short, the next solve takes away.

## The job

```json
{
  "protocol": 1,
  "type": "outside",
  "items": [
    { "id": "body", "step": "/work/kart/body.step", "matrix": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
    { "id": "wing", "step": "/work/kart/wing.step", "matrix": [1, 0, 0, 1800, 0, 1, 0, 0, 0, 0, 1, 350, 0, 0, 0, 1] }
  ],
  "wind": { "speed_ms": 27.8, "direction": [-1, 0, 0], "ahead": [1, 0, 0] },
  "up": [0, 0, 1],
  "ground": { "offset_mm": null, "moving": true },
  "air": { "density": 1.225, "viscosity": 1.5e-5 },
  "mesh": "quick",
  "reference": { "area_mm2": null, "length_mm": null },
  "threads": 8,
  "run_s": 14100,
  "solver_dir": null,
  "work_dir": "/work/cache/tunel/solves"
}
```

- `items`: 1 to 16, each id once. `matrix` is row-major 4x4 and takes the item's millimetres into the first item's frame.
  It may only move and turn.
- `direction` is the unit vector the air moves along, `ahead` the unit vector the thing travels along, and `up` the
  project's +Z, all in that frame. A unit vector may be off by 0.001. Straight on, `direction` is `ahead` turned round;
  with yaw or pitch the two differ.
- `ground` is null for free air. `offset_mm` is the plane `p . up = offset`. Null puts it at the lowest point of the
  items, less one of the finest cells, so that no item stands on it in a face. A given offset closer than that to the
  lowest point is put there too, and the result's `ground.offset_mm` says the one used. A ground over the lowest point
  of an item is refused.
- `mesh` is `quick`, `normal` or `fine`. `speed_ms`, `density`, `viscosity`, `run_s`, `area_mm2` and `length_mm` are over
  0. `threads` is a whole number of 1 or more. `solver_dir` is null or a folder.
- `work_dir` is an absolute folder, which the toolkit names in its cache, and is made if it is not there. Each solve
  makes its case in a new folder in it, `case-*`, and deletes it when it ends. At its start a solve deletes every
  `case-*` there, which only a run that was killed leaves, since one solve runs at a time; it touches no other name
  there, and follows no link.

## The job, through

A study of `type: "through"` is of the air inside one body: a duct, a manifold, a shroud, drawn as the solid the air
fills. It comes in by its inlets and leaves by its outlets, each a set of the body's faces; every other face is wall.

```json
{
  "protocol": 1,
  "type": "through",
  "items": [
    { "id": "manifold", "step": "/work/manifold/air.step", "matrix": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }
  ],
  "openings": [
    { "name": "in", "kind": "inlet", "speed_ms": 6, "flow_m3s": null, "pressure_pa": null,
      "faces": [{ "ref": "manifold/air/F1", "area": 1600, "centre": [0, 20, 20], "normal": [-1, 0, 0] }] },
    { "name": "left", "kind": "outlet", "speed_ms": null, "flow_m3s": null, "pressure_pa": 0,
      "faces": [{ "ref": "manifold/air/F4", "area": 1600, "centre": [180, -80, 20], "normal": [0, -1, 0] }] },
    { "name": "right", "kind": "outlet", "speed_ms": null, "flow_m3s": null, "pressure_pa": 0,
      "faces": [{ "ref": "manifold/air/F5", "area": 1600, "centre": [180, 120, 20], "normal": [0, 1, 0] }] }
  ],
  "air": { "density": 1.225, "viscosity": 1.5e-5 },
  "mesh": "quick",
  "threads": 8,
  "run_s": 14100,
  "solver_dir": null,
  "work_dir": "/work/cache/tunel/solves"
}
```

- `items` is one item, its `step` the body alone, with the identity `matrix` (or several: "Several parts", below).
  `wind`, `up`, `ground` and `reference` are refused here, as `openings` is in an outside study.
- `openings`: 1 to 8 inlets and 1 to 8 outlets, each name once and 1 to 40 characters. An inlet gives exactly one of
  `speed_ms` (over 0, along its inward normal), `flow_m3s` (over 0, in) or `pressure_pa` (total, gauge). An outlet gives
  exactly one of `pressure_pa` (static, gauge) or `flow_m3s` (over 0, out). The others are null. At least one opening
  gives a pressure. Every inlet is held to Mach 0.3 (`mach`): its speed, its flow over the sum of its faces' areas, or
  `sqrt(2 (pressure_pa - p) / density)` with `p` the lowest outlet's pressure (0 where no outlet gives one).
- `faces`: 1 to 32 to an opening, no ref in two. Each is what torno answers of the face: `area` in mm², `centre` in mm
  and, of a plane, its outward unit `normal`; of any other face `normal` is null and `box` is `{ "min", "max" }` in mm.
  The engine sorts the body's triangles to them by gmsh's face of each, matching a plane by area, normal and centre
  and another face by area, box and a point on it, within the tolerances of limite's `faces.py` (a hundredth of the
  area, 2 degrees, 0.05 mm or a thousandth of the body, and for a curved face a hundredth of its box's diagonal more).
  A face that matches none, or several, or one another opening has, is `openings`, naming the ref and the opening.
- The body must be closed: an edge of the wall that borders only one triangle and no opening is a hole, which is
  `surface_open` with its middle.

### Several parts

The air may run through up to 4 parts (`MOST_PARTS`), each its own body, placed as the parts stand. The engine joins
them into one body and studies that as it studies one.

```json
{
  "protocol": 1,
  "type": "through",
  "items": [
    { "id": "duct", "step": "/work/duct/air.step", "matrix": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
    { "id": "pipe", "step": "/work/pipe/air.step", "matrix": [1, 0, 0, 200, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }
  ],
  "openings": [
    { "name": "in", "kind": "inlet", "speed_ms": 6, "flow_m3s": null, "pressure_pa": null,
      "faces": [{ "ref": "duct/air/F1", "item": "duct", "area": 1600, "centre": [0, 20, 20], "normal": [-1, 0, 0] }] },
    { "name": "out", "kind": "outlet", "speed_ms": null, "flow_m3s": null, "pressure_pa": 0,
      "faces": [{ "ref": "pipe/air/F2", "item": "pipe", "area": 1600, "centre": [200, 20, 20], "normal": [1, 0, 0] }] }
  ],
  "air": { "density": 1.225, "viscosity": 1.5e-5 },
  "mesh": "quick",
  "threads": 8,
  "run_s": 14100,
  "solver_dir": null,
  "work_dir": "/work/cache/tunel/solves"
}
```

- `items`: 1 to 4, each id once. The first has the identity `matrix`, and the study is in its frame. Each other's
  `matrix` takes it into the first's frame, and must be rigid (a turn and a move, with no scale).
- A face's `item` is the id of the part it is of, and may be left out of a face of the first. Its `centre`, `normal`
  and `box` are in that part's own frame, as torno answers them; the engine moves them by its `matrix`.
- The join (`join.py`) is gmsh's own kernel, OpenCASCADE, run as a program on a `.geo` it writes, as the surfaces are.
  A first run places each body and, of each two whose boxes come within 1 mm, says the volume they share and the faces
  their pieces share, and meshes those faces. A second joins all the bodies into one and meshes its skin, each triangle
  tagged with its face, as one STEP's is. The kernel's tolerance is 0.001 mm (`TOUCH_MM`).
- Before any case is made, each of these fails in words. Two bodies share more than a sliver, more than 0.5 mm deep on
  the mean (`SLIVER_MM`, twice the volume shared over the area round it): `overlap`, "duct and pipe overlap by 3530 mm3,
  about 3.75 mm deep. Their air may overlap by a sliver of at most 0.5 mm: move one in the Assembly so that they meet at
  a face." The bodies are not all one piece by what touches what: `apart`, naming the nearest two of two pieces and the
  gap between their skins, "duct and pipe do not touch: their air is 3 mm apart. Move one in the Assembly so that the
  two meet at a face.", or, where they touch along an edge or at a point alone, "duct and pipe touch only along an edge
  or at a point: their air must meet over a face. Move one in the Assembly." A join of more than one volume is `apart`
  too: "Joined, the air of duct and pipe is 2 pieces, not one. Each part's air must meet another's over a face." A body
  that is no closed solid is `surface_open`.
- An opening on a face where two parts meet is `openings`: "The outlet "out" names duct/air/F2, which lies where duct
  meets pipe, inside the joined air: it can be no opening. Name a face on the outside of the air."

## The result

`result.json`, and the `result` of the end line:

```json
{ "protocol": 1, "type": "outside",
  "settled": "settled", "residuals": { "p": 8e-5, "U": 3e-5, "k": 2e-5, "omega": 1e-5 }, "drag_moved": 0.004,
  "iterations": 412,
  "mesh": { "name": "quick", "cells": 512340, "layers_share": 0.82, "yplus": { "min": 4, "mean": 48, "max": 190 } },
  "wind": { "speed_ms": 27.8, "direction": [-1, 0, 0] }, "up": [0, 0, 1], "ground": { "offset_mm": -40.0, "moving": true },
  "reference": { "area_mm2": 1850000, "length_mm": 4200, "measured": true },
  "forces": { "total": { "drag_n": 310.2, "lift_n": -88.0, "side_n": 0.4, "cd": 0.355, "cl": -0.10, "cs": 0.0,
                         "force_n": [-310.2, 0.4, -88.0], "moment_nm": [0, 12, 0], "centre_mm": [1900, 0, 310] },
              "items": { "body": { "same keys": "as total" } } },
  "pressure": { "cp_min": -1.8, "cp_max": 1.0 }, "ramp": ["#00224e", "..."],
  "seconds": { "surface": 6, "mesh": 140, "solve": 260 }, "versions": { "solver": "v2606", "gmsh": "4.15.2" },
  "friction": { "max_pa": 3.2 },
  "air": { "n": [96, 48, 48], "box_mm": { "min": [-12600, -4200, -40], "max": [8400, 6000, 5400] },
           "speed_max_ms": 41.0, "cp_min": -1.8, "cp_max": 1.0 },
  "lines": { "count": 120, "points": 21840, "top_ms": 41.0,
             "ramp": [{ "at": 0, "colour": "#1f4fa3" }, "...", { "at": 0.678049, "colour": "#7f898f" }, "...",
                      { "at": 1, "colour": "#c8321e" }] } }
```

- `settled` is `settled` when every residual is under 1e-4 and `drag_moved` is under 0.01, `nearly` when `drag_moved`
  is under 0.05, else `not settled`. `drag_moved` is the spread of the drag over the last fifth of the iterations, over
  its mean. `residuals` are the first residual of each field at the last iteration, the velocity's three as one.
- A solve stops once it has been settled for 50 iterations, and not before a fifth of its cap: 500 iterations for
  `quick`, 1500 for `normal`, 3000 for `fine`.
- The forces are the means over the last fifth of the iterations. `drag_n` is along `direction`, `lift_n` along `up`
  and `side_n` along `up x direction`. With pitch, drag (along the air) and lift (along `up`) are not at right angles.
  A coefficient is the force over `0.5 density speed² area`. `moment_nm` is about
  the middle of the items' box, on the ground where there is one. `centre_mm` is the point of the force's line nearest
  the item's middle, where an arrow may be drawn.
- `reference`: the job's, or with `measured` the frontal area of the silhouette along `direction`, and the items'
  length along `ahead`.
- `layers_share` is the share of the skin with the wall layers asked for, as the mesher counted it, and is null where
  the mesher printed no table of layers. `yplus` is null where the solver wrote no y+. `ground` is null in free air.
  These three are the only keys of a result that may be null.
- `cp_min` and `cp_max` are of the pressure on the skin as the solver wrote it. `ramp` runs from `cp_min` (the first
  colour) to 1.
- `friction`, `air` and `lines` came with the second version of tunel, and every result has them now. A reader takes a
  result without them as one of the first version's. `friction.max_pa` is where `friction.glb`'s ramp ends: the 99th
  percentile of the skin's wall shear stress, in Pa, and 0 where the solver wrote none. `air` is `air.bin`'s header:
  the counts, the box in mm, the most speed in m/s and the range of pressure coefficient in the air. `lines` counts the
  flow lines of `lines.glb` and their points, and says what they are coloured by: `ramp`, 2 to 16 stops from 0 m/s at
  `at` 0 to `top_ms` at 1, each above the one before, in `#rrggbb`, as a legend takes them. Round a thing in the wind
  the speed is against the wind's, which has a grey stop of its own: blues are slower, oranges and red faster. The top
  is 1.25 times the wind's speed, or the most speed if that is more, and at most twice the wind's; faster air takes the
  last colour. `top_ms` and `ramp` came with tunel 0.2.1: a result without them colours its lines by `ramp` from 0 to
  `speed_max_ms`.

## The result, through

```json
{ "protocol": 1, "type": "through",
  "settled": "settled", "residuals": { "p": 8e-5, "U": 3e-5, "k": 2e-5, "omega": 1e-5 }, "drop_moved": 0.004,
  "iterations": 412,
  "mesh": { "name": "quick", "cells": 512340, "layers_share": 0.82, "yplus": { "min": 2, "mean": 11, "max": 40 } },
  "openings": [{ "name": "in", "kind": "inlet", "area_mm2": 1600, "flow_m3s": 0.0096, "speed_ms": 6.0,
                 "pressure_pa": 41.2, "total_pa": 63.2, "back_share": 0.0 }, "..."],
  "drop_pa": 58.7, "split": { "left": 0.52, "right": 0.48 },
  "pressure": { "min_pa": -12.0, "max_pa": 63.5 }, "speed_max_ms": 11.4, "reynolds": 16000,
  "ramp": ["#00224e", "..."], "seconds": { "surface": 6, "mesh": 140, "solve": 260 },
  "versions": { "solver": "v2606", "gmsh": "4.15.2" }, "friction": { "max_pa": 0.6 },
  "air": { "n": [48, 48, 10], "box_mm": { "min": [0, -80, -0.8], "max": [200, 120, 40.8] },
           "speed_max_ms": 11.4, "cp_min": -12.0, "cp_max": 63.5, "p_unit": "Pa" },
  "lines": { "count": 60, "points": 2850, "top_ms": 11.4,
             "ramp": [{ "at": 0, "colour": "#2a4c9c" }, "...", { "at": 1, "colour": "#d6452a" }] } }
```

It has no `wind`, `up`, `ground`, `reference` or `forces`; `layers_share` and `yplus` are its only keys that may be null.

- `openings`, in the job's order: `area_mm2` is the sum of its faces' areas as the job gives them. `flow_m3s` is the
  mean over the last fifth of the iterations of the flow through it, positive into the air at an inlet and out of it at
  an outlet, and `speed_ms` that over the area. `pressure_pa` and `total_pa` are the static and total pressure (gauge,
  with the job's density) averaged over its area. `back_share` is the share of its area where the air goes the other
  way (out at an inlet, in at an outlet), at the last iteration.
- `drop_pa` is the inlets' total pressure, each weighed by its flow, less the outlets', the same way. `split` is each
  outlet's share of what leaves. `reynolds` is of the inlets: the mean speed times the hydraulic diameter (4 area over
  the length round the opening) over the viscosity, weighed by flow, a whole number.
- `settled` is as outside, with `drop_moved` (the spread of the drop over the last fifth, over its mean) for
  `drag_moved`, and is never better than `nearly` where any `back_share` is over 0.05 or the flows in and out differ by
  more than 1 percent of the larger. A solve with no flow at any opening (under 1e-9 m³/s) fails with `openings`:
  "No air went through: an opening may be closed off or not named."
- `pressure` is the range of the static pressure on the wall in Pa, as the solver wrote it, and `ramp` runs over it.
  `speed_max_ms` is the most speed in the air, as `air.speed_max_ms`.
- `air` is `air.bin`'s header as outside, and `"p_unit": "Pa"`: its second plane, and `cp_min` and `cp_max`, are of
  the pressure in Pa. An outside result has no `p_unit`, and a reader takes one without it as the pressure coefficient.
- Of several parts, `meets` says each two that meet, in the job's order of the first and then of the second:
  `{ "a": "duct", "b": "pipe", "area_mm2": 706.9, "flow_m3s": 0.0096, "pressure_pa": 21.4, "total_pa": 30.9 }`.
  `area_mm2` is of the faces where they meet, `flow_m3s` the flow across them from `a` into `b` (less than 0 where
  the air goes the other way), and `pressure_pa` and `total_pa` the static and total pressure averaged over them, each
  the mean over the last fifth of the iterations. A result of one part has no `meets`.

## The out folder

What stays after a solve: `flow.glb`, `flow.refs.json`, `friction.glb`, `lines.glb`, `probe.bin`, `air.bin`,
`result.json` and `run.log` (its last 2000 lines). After a failure, `run.log` alone. Together they stay under 12 MB for
any study. The case, which can be gigabytes, is never in `out`: it is made in `work_dir` and deleted
when the solve ends, whatever the end.

`flow.glb` has one node to an item, named by its id: the item's skin as the mesher made it, millimetres, unlit, with
vertex colours from `ramp` by pressure coefficient. `flow.refs.json` is `{"format":1,"nodes":{"<id>":"<id>"},"ranges":[]}`.
A skin of more than 40 000 vertices in all is made coarser first: vertices that share a cube of a grid are merged, the
grid as fine as keeps the study under that count, each value the mean of those merged.

- `friction.glb`: the skin as `flow.glb` has it, the same nodes and vertex order, coloured by the size of the wall
  shear stress in Pa, from 0 to `friction.max_pa` (the values over it take the last colour).
- `lines.glb`: three nodes, millimetres, Z up. `skin` is every item's skin in one mesh, in `flow.glb`'s vertex order,
  with normals, lit, in a light grey (`#aeb4b8`): its colour means nothing, so it is shaded to show its shape. `edges`,
  glTF mode 1 (LINES), unlit, is where the skin turns by more than 50 degrees, in runs at least 3 % of its size long.
  `lines`, mode 1 too, unlit, is the flow lines, with vertex colours by speed on `lines.ramp` up to `lines.top_ms`.
  Round a thing in the wind the skin is solid, its edges dark, and each colour has a fourth value, how much of the line
  is seen (its material blends): whole within 0.08 L of the skin, fading to a quarter at 0.45 L and beyond. Of air
  through a part the skin is a wall seen through (blended, a sixth of it seen), its edges a mid grey, and the lines are
  whole. With no flow line, `lines` is a node with no mesh, and `edges` is one where the skin has no sharp edge.
- `probe.bin`: for each vertex of `flow.glb`, in its order over its nodes, three little-endian `float32`: the pressure
  coefficient, the pressure in Pa (gauge, with the job's density) and the wall shear stress in Pa (NaN where the solver
  wrote none). 12 bytes a vertex. Of a through study the first is the pressure in Pa too.
- `air.bin`: the air, sampled once at the end. A header of 64 bytes, little-endian: `TNLA`, `uint32` version 1,
  `uint32` `nx`, `ny`, `nz`, six `float32` for the box's lowest and highest corner in mm, `float32` most speed (m/s),
  `float32` least and most pressure coefficient, then zeros. Then `nx ny nz` bytes of speed (0 to 254 over 0 to the
  most speed, 255 for no air) and as many of pressure coefficient (0 to 254 over its range, 255 for no air), x
  fastest, each byte for the middle of its cell. The box's axes are the frame's own. It covers the items with 1 L
  ahead, 3 L behind, 1 L to each side and above, and 1 L below or down to the ground, L being the items' length along
  `ahead`, and its cells are cubes: at most 96 on its longest side and 48 on the others for `quick`, 160 and 80 for
  `normal` and `fine`. No air is a cell inside a part or under the ground, or one the solver did not answer: never a
  value made up. Where the solver left no air that can be read, every cell is no air, there is no flow line, the
  solve still ends `ok`, and `run.log` says why.

The flow lines start from 120 seeds: a rake of 8 by 5 over the items' frontal box widened by a fifth, a quarter of L
ahead of them, none under the ground, and 80 spread evenly by area over the items' skin, each a cell of the air's grid
out from its triangle, so that most lines run along the body and into its wake. Each is traced both ways (fourth-order
Runge-Kutta, a step of half a cell) with the velocity taken between the cells' middles from those with air alone. A
line ends at the box, in a cell with no air, after 400 steps each way, or where the air is under 1 % of the wind's
speed. What is far from the items says little and fills the picture, so of each line only the run round its seed that
stays within 0.4 L ahead of the items, 1 L behind them and 0.35 L to each side, above and below is kept (at least 6
cells of the grid each way). A seed outside that starts no line. A line of fewer than 8 points is dropped, and each
keeps points at least a cell apart.

Of a through study the five files are the same, with these differences: `flow.glb` has one node, the item's, the
body's wall alone, coloured by pressure in Pa from `pressure.min_pa` to `pressure.max_pa`. The air's box is the body's
own box, its cells cubes at the same counts. The flow lines start on the inlets: 60 to an inlet and 120 in all, spread
evenly by area over its triangles, each a cell of the air's grid in from its face, and a line ends where the air is
under 1 % of the speed the case's turbulence is worked from (below). Each is kept whole, and coloured by speed from
still air to the fastest, `air.speed_max_ms`.

## The case

The air's box is laid along the level part of `ahead`: 2 L ahead of the items, 5.5 L behind, 2 L to each side, 1.7 L
above and, in free air, 2 L below, where L is the items' largest extent. Straight on, its inlet is the face ahead and
the outlet the one across, with `slip` on the rest. With yaw or pitch the air crosses the box, and every face but the
ground takes the free stream as it comes, in or out. The flow is steady and incompressible, with the k-omega SST model
and Spalding's wall function. The air comes in with 1 % turbulence and an eddy viscosity of 10 times its own. A moving
ground runs the way the thing travels, at the air's speed along that way.

The outlet's pressure is held at 0 and the inlet's is free, so the free stream's pressure carries the losses of the
whole box: 0.066 of the dynamic pressure round a 100 mm cube in free air, in v2512. A function object, `freestream`,
averages `p` over the inlet at each iteration, and the pressure coefficient, the probe's pressure and `air.bin` are
taken from its last value. Where it wrote none the free stream is taken at 0, and `run.log` says so.

Every field's `boundaryField` begins with `#includeEtc "caseDicts/setConstraintTypes"`, as ESI's tutorials do, so that
the patches the case never names (the processor patches of a run in parallel) take their type by their group.

The mesher refines round each item's skin, with wall layers, and in a box over its wake, which leans the way the air
goes with yaw or pitch. The background cell is the one that makes about 0.5 million cells for `quick`, 3 million for
`normal` and 10 million for `fine` (`case.estimate`). With more than one thread the mesher and the solver run in parallel under `mpirun`, on at most as many processes as
the computer has cores.

The air is sampled at the grid's points over the ground by a `sets` function object, `air`, with one `cloud` set, at
the last write alone (`writeControl writeTime`): `fields (p U)`, `interpolationScheme cellPoint`, `setFormat raw`,
not buffered, so one file a field, with a header naming its columns. The points are written in `controlDict` itself,
about 31 MB of it at 160 x 80 x 80. A point in no cell of the mesh is left out by the solver. The reader finds each
file's fields by its header, else by its count of columns and its name, and puts each row back in its cell by its
coordinates, whatever the order.

## The case, through

The air is inside the body, so the background block is the body's box grown by a tenth of its size on each side, all
its faces one patch, `outside`, which the mesher leaves with no face. The body is one STL, `air.stl`, with a solid to
a region: `wall` and `opening_<name>` (the name made safe, and given `_2` where two would be the same), so its patches
are `air_wall` and `air_opening_<name>`; no wall's name can match an opening's. The mesher refines on the whole body (2
levels for `quick`, 3 for the others) with wall layers on `air_wall` alone, and keeps the cells round a point found by
stepping in from the middle of the first inlet along its inward normal until rays along the three axes, both ways, each
cross the skin an odd number of times. A step is a hundredth of the body's diagonal, or a quarter of the side of a
square of the inlet's area where that is less; after 200 steps it is halved and the walk taken again, four times, before
`inside`. That point is then put at 0.3 or 0.7 of its cell of the block on each axis, the block's cell being each side
over its count of cells, so no refinement brings it near a face. The point of an outside case is put the same way. The background
cell makes the same aims of cells as outside, worked out on the body's volume and area, and is never more than a
quarter of the body's smallest side.

Each opening's conditions by what the job gives:

| Opening | `U` | `p` |
|---|---|---|
| inlet by speed | `fixedValue`, the speed along the inward normal | `zeroGradient` |
| inlet by flow | `flowRateInletVelocity`, `volumetricFlowRate` | `zeroGradient` |
| inlet by pressure | `pressureInletOutletVelocity` | `totalPressure`, `p0` the pressure over density |
| outlet by pressure | `pressureInletOutletVelocity` (out as it comes, back in by the normal part) | `fixedValue`, the pressure over density |
| outlet by flow | `flowRateOutletVelocity`, `volumetricFlowRate` | `zeroGradient` |

The solver is SIMPLEC, the velocity relaxed to 0.9, but where an inlet is by pressure: there the speed at the face
lowers the pressure, which draws more air, and SIMPLEC ran away on a real duct, so it is plain SIMPLE with the pressure
relaxed to 0.3 and the velocity to 0.7. It settles more slowly.

`k` and `omega` are `inletOutlet` on every opening; the wall is `noSlip` with the wall functions of outside. The air
comes in with 5 % turbulence, of the inlets' largest speed: the one given, the flow over the area, or the speed a total
pressure over the outlets' lowest would give (at least 0.1 m/s).

The function objects: `pTotal` (`pressure`, `mode total`, `rhoInf 1`, so it is over density as `p` is), and for each
opening `flow_<i>`, a `surfaceFieldValue` that sums `phi` on its patch, and `pressure_<i>`, one that averages `p` and
`pTotal` over its area, at each iteration and logged; then y+, the wall shear stress on `air_wall`, `skin`, the VTK of
`air_wall`, `openings`, the VTK of each opening's `p` and `U`, and `air`, the cloud on the body's box.

Of several parts, the faces where each two meet are inside the air, so they are no patch: each is an STL of its own,
`meet_<k>.stl`, its triangles facing from the first part into the second, and two more `surfaceFieldValue`s sample the
air on it (`regionType sampledSurface`, a `meshedSurface` from the cells it crosses, interpolated): `meet_flow_<k>`
integrates `U` along its normals, and `meet_pressure_<k>` averages `p` and `pTotal` over it, at each iteration and not
logged. They are small beside the solve: a face where two parts meet has a few hundred triangles.

## The fixtures

`tests/fixtures/` holds the contract as files, for the toolkit's TypeScript tests to read:

- `job.outside.json` is the job shown above, with two items and a ground. `tests/test_fixtures.py` holds it equal to
  this README's example and reads it with `job.read`.
- `result.outside.json` is the result the tests' stand-in solve makes of that job.
- `result.nulls.json` is the result of the same job in free air, with no table of layers and no y+, so `ground`,
  `layers_share` and `yplus` are null.
- `job.through.json` is the through job shown above, a T with one inlet and two outlets, and `result.through.json` the
  result of the tests' stand-in of it, on a T of 40 mm cubes.
- `job.parts.json` is the job of several parts shown above, a duct and a pipe that meet end to end, and
  `result.parts.json` the result of the stand-in of it, with their join made of cubes.
- `air.tiny.bin` is an `air.bin` of 4 x 3 x 2 cells written by `air.write`, some with no air, and `air.tiny.json` the
  values it was written from, its header and what each byte decodes to.

The stand-in writes the files a run would, but its numbers are made up. The results are made on the air's grid at the
protocol's counts (the other tests use a small one, `small_air` in `tests/conftest.py`). The tests hold both results to what the engine
makes now, except `seconds`. After a change to the result, `TUNEL_WRITE_FIXTURES=1 uv run --no-sync pytest
tests/test_fixtures.py` writes them again.

## The modules

| Module | What it does |
|---|---|
| `__main__` | the ops, and `solve` from the job to the result |
| `events` | the lines on stdout |
| `job` | reads and checks `job.json` |
| `surface` | gmsh's surface of each STEP, whether it is closed, the frontal area, overlaps, the STL |
| `flavour` | finds the install and reads its environment |
| `case` | writes every file of the case and answers its steps |
| `run` | runs a program at nice 10 within a limit, and ends everything below the engine at a cancel |
| `logs` | the progress, the residuals and the failure words from the programs' output |
| `read` | the forces, the skin's VTK, y+, the sampled cloud of the air, and a patch's sums and means |
| `results` | how well it settled, the forces along the job's axes, the openings' numbers, `probe.bin`, `result.json` |
| `regions` | of a through study, the body's triangles sorted to its openings, and the holes of its wall |
| `join` | of a through study of several parts, their bodies checked two by two and joined, and where they meet |
| `inside` | of a through study, whether a point is inside the body, and the point the mesher keeps |
| `glb` | `flow.glb` and its ref map, `friction.glb`, `lines.glb`, the coarser skin |
| `air` | the grid of the air and `air.bin` |
| `lines` | the flow lines |

## Tests

With `UV_CACHE_DIR` under the system's temporary folder and `UV_PROJECT_ENVIRONMENT` in the checkout:

```sh
uv sync --frozen
uv run --no-sync pytest -m "not gmsh and not openfoam"
uv run --no-sync pytest
```

The tests marked `gmsh` run the real gmsh and skip themselves where it does not start. Those marked `openfoam` run the
real solver and skip themselves where no usable install is found: one meshes a cube and holds it to `checkMesh`, one
solves a 100 mm cube in free air and holds its drag coefficient between 0.85 and 1.25. Every other test runs with
stand-ins, so the suite passes on a computer with no OpenFOAM.

The checklist for a person with a real install, with the real solves of `test/real-solve.mjs` and the list of what is
known only from ESI's source, is [docs/hand-checks.md](../docs/hand-checks.md).
