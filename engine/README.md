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
310 N". A line is sent at most every half second, and at once for a new stage.

The end line is `{ "ok": true, "result": Result }` or `{ "ok": false, "code": string, "message": string, "at": stage }`.

| Code | When |
|---|---|
| `job` | `job.json` cannot be read or breaks a rule below, or the arguments name no op |
| `mach` | the wind is past Mach 0.3 (about 103 m/s) |
| `no_solver` | no install was found, or the one found cannot be run (said before anything is made) |
| `surface_open` | an item's surface is not closed (naming the items) |
| `overlap` | two items share volume, or the ground cuts through an item (naming them) |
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
  "lines": { "count": 120, "points": 21840 } }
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
  the counts, the box in mm, the most speed in m/s and the range of pressure coefficient in the air (the ramp of
  `lines.glb` runs from 0 to `speed_max_ms`). `lines` counts the flow lines of `lines.glb` and their points.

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
- `lines.glb`: one node `skin`, every item's skin in one mesh, in `flow.glb`'s vertex order, unlit in a flat grey
  (`#8a8a8a`), and one node `lines`, glTF mode 1 (LINES), with vertex colours from `ramp` by speed from 0 to
  `air.speed_max_ms`. With no flow line, `lines` is a node with no mesh. Millimetres, Z up.
- `probe.bin`: for each vertex of `flow.glb`, in its order over its nodes, three little-endian `float32`: the pressure
  coefficient, the pressure in Pa (gauge, with the job's density) and the wall shear stress in Pa (NaN where the solver
  wrote none). 12 bytes a vertex.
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

The flow lines start from a rake of 12 by 10 seeds over the items' frontal box widened by a fifth, a quarter of L
ahead of them, none under the ground. Each is traced both ways (fourth-order Runge-Kutta, a step of half a cell) with
the velocity taken between the cells' middles from those with air alone. A line ends at the box, in a cell with no
air, after 400 steps each way, or where the air is under 1 % of the wind's speed. A line of fewer than 8 points is
dropped, and each keeps points at least a cell apart.

## The case

The air's box is laid along the level part of `ahead`: 2 L ahead of the items, 5.5 L behind, 2 L to each side, 1.7 L
above and, in free air, 2 L below, where L is the items' largest extent. Straight on, its inlet is the face ahead and
the outlet the one across, with `slip` on the rest. With yaw or pitch the air crosses the box, and every face but the
ground takes the free stream as it comes, in or out. The flow is steady and incompressible, with the k-omega SST model
and Spalding's wall function. The air comes in with 1 % turbulence and an eddy viscosity of 10 times its own. A moving
ground runs the way the thing travels, at the air's speed along that way.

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

## The fixtures

`tests/fixtures/` holds the contract as files, for the toolkit's TypeScript tests to read:

- `job.outside.json` is the job shown above, with two items and a ground. `tests/test_fixtures.py` holds it equal to
  this README's example and reads it with `job.read`.
- `result.outside.json` is the result the tests' stand-in solve makes of that job.
- `result.nulls.json` is the result of the same job in free air, with no table of layers and no y+, so `ground`,
  `layers_share` and `yplus` are null.

The stand-in writes the files a run would, but its numbers are made up. Both results are made on the air's grid at the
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
| `read` | the forces, the skin's VTK, y+ and the sampled cloud of the air |
| `results` | how well it settled, the forces along the job's axes, `probe.bin`, `result.json` |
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
