# Hand checks

What no test or CI job can do, because it needs a real install of OpenFOAM. Run it once on a computer that has one,
after a change to the engine or to how the toolkit speaks to it. Nothing here is run by `pnpm test`.

You need ESI's OpenFOAM, v2406 or newer (the engine's code was written against v2606), which the engine finds by
itself or by `TUNEL_OPENFOAM`, and uv. Use a folder under the system's temporary folder for uv's cache, so that nothing
is written to your home.

## 1. The engine's environment

In `engine/`:

```sh
export UV_CACHE_DIR=<a folder under the temporary folder>
export UV_PROJECT_ENVIRONMENT="$PWD/.venv"
uv sync --frozen
```

This fetches gmsh's wheel (about 100 MB). gmsh needs a few system libraries, `libGLU.so.1` among them.

## 2. The engine's two real tests

Still in `engine/`, with the same two variables:

```sh
uv run --no-sync pytest -m openfoam
```

One test meshes a cube and holds it to `checkMesh`. The other solves a 100 mm cube in free air and holds its drag
coefficient between 0.85 and 1.25. A test skips itself where no usable install is found, so a run of 2 skipped means the
install was not found: say where it is with `TUNEL_OPENFOAM`.

## 3. The real solves through the toolkit

From the toolkit's folder, with `UV_PROJECT_ENVIRONMENT` as above:

```sh
node test/real-solve.mjs [--threads <n>] [--only cube|ground|duct] [--keep <dir>]
```

It prints what `versions` says and stops with plain words if no solver is found or the one found cannot be used. Then it
solves, through `main/engine.ts`, a 100 mm cube in free air at 20 m/s, the same cube on a moving ground, and a
40 x 40 x 300 mm duct of air at 5 m/s (a speed in at one end, a pressure of 0 out of the other), all on the `quick`
mesh. It prints each stage's progress lines and each run's wall time, and ends with a table. It holds:

- the cube settled or nearly, Cd between 0.85 and 1.25, and Cl and Cs under 0.08 in size;
- `flow.glb`, `friction.glb`, `lines.glb`, `probe.bin`, `air.bin` and `result.json` in every out folder, and no `case-*`
  folder left in the work folder;
- the duct's flow in and out within 1 percent, and a positive pressure drop within a factor of 3 of Darcy-Weisbach's:
  for this duct 3.38 Pa, from D_h = 40 mm, Re = 13 333, f = 0.3164 / Re^0.25 = 0.02944 (Blasius, smooth wall) and
  drop = f (L / D_h) density U^2 / 2. The air comes in at one speed all over the face and the duct is short, so the
  engine's number is expected a little over it.

The exit code is 0 only if every hold passes. With `--keep <dir>` it keeps the out folders (open `flow.glb` and
`lines.glb` in a glTF viewer if you like) and the rest of its temporary folder. Without it, it removes what it made.

The `ground` run is printed, not held: a ground near a cube is expected to change Cd and Cl, and by how much is for you
to judge.

## 4. By eye, once, in MOLDA

Make a flow study of a torno part that is a few tens of centimetres long, on `quick`, and let it solve. Then look:

- **The Result panel's View switches.** Pressure, Friction and Lines each change what is drawn on the part, and each
  has a legend that fits the colours. Friction runs from 0 to the legend's top, and the Lines view shows the part in
  grey with the flow lines coloured by speed.
- **The Cut plane.** The three planes (Section, Lengthwise, Level) are coloured as the legend says, speed against the
  speed's legend and pressure against the pressure's. A cell that has no air (inside a part, under the ground) is
  clear, not a colour.
- **The probe.** Moving the pointer over the part reads the pressure coefficient and the wall shear of the point under
  it, and the numbers change smoothly. For a through study the first number is a pressure in Pa and there is no
  coefficient.
- **The arrows.** The wind arrow points the way the air goes. Each force arrow starts near the part and points the way
  the force acts: drag along the air, lift or downforce up or down, side across. A through study has an arrow at each
  opening, pointing in at an inlet and out at an outlet, with its name and flow.
- **Out of date.** Change the part so that it builds again. The study reads "Out of date" at once (a quick one then builds again by itself, a
  slower one waits). A through study reads out of date only when the part was built again, never for a move.
- **Closing MOLDA in the middle of a long build.** Start a study on a mesh slower than `quick`, then close MOLDA. It asks
  before it quits, and the question says a build is running. Say no, and the build goes on. Quit anyway, and look in
  the work folder (`cache/tunel/solves` of MOLDA's cache folder): no `case-*` folder stays, and no `simpleFoam`,
  `snappyHexMesh` or `mpirun` process is left.
- **Yaw.** A study with 10 degrees of yaw: the air comes in through the side faces of its box as well, the moving
  ground runs along the way the thing travels, and the wake's refinement leans with the air.

## 5. Known only from ESI's source so far

The engine's case was written from ESI's source and documentation (openfoam.com), never from a run, so each line below
is a guess that a real run confirms or corrects. Read `run.log` of a solve, and keep a case by hand (comment out the
`rmtree` in `solve`'s `finally`) to look at `postProcessing/`.

Confirmed in the source only:

- the forces function object's `force` and `moment` files, with `total_x..z`, `pressure_*` and `viscous_*` columns and
  the "Sum of forces" and "Total :" lines of the log;
- the `yPlus` file's columns, the VTK writer's `format ascii; legacy true;` with one file to a surface and time, and
  `sampledPatch`'s `patches` and `triangulate`;
- `surfaceFeatureExtractDict`, `freestreamVelocity` and `freestreamPressure` with `freestreamValue`, the surface's
  `patchInfo`, `constant/turbulenceProperties` with `RASModel`, `nutUSpaldingWallFunction` and `onEnd`;
- `potentialFoam -writephi`, the layer table's layout and the "Morphing phase" and "Shrinking and layer addition phase"
  lines;
- `#includeEtc "caseDicts/setConstraintTypes"` first in every field's `boundaryField`, and the entries' order of
  precedence (name, then patch group, then wildcard); not read directly: that `processor` is in the table that makes it
  a constraint type;
- the sampling: `sets` with a `cloud` set, `setFormat raw` with `buffer false`, one file a field, written by the master
  alone;
- the keys of `flowRateInletVelocity`, `flowRateOutletVelocity`, `totalPressure` (`p0` required),
  `pressureInletOutletVelocity`, `inletOutlet`, the `pressure` function object (`mode total`, `rhoInf`, `result`) and
  `surfaceFieldValue` (`regionType patch`, `operation sum | areaAverage`, `fields`, `writeFields`);
- snappy's naming of a multi-solid STL under `name air`, which gives the patches `air_<solid>`.

Not confirmed, to check on a real install:

- How snappy names a single-region STL's patch (`part_x` or `part_x_part_x`). The regex takes both.
- `inGroups` inside `patchInfo`, and where `includedAngle` goes in `surfaceFeatureExtractDict`.
- The surfaces function object's registration name (`type patch`), whether one VTK holds both `p` and
  `wallShearStress`, and the folder it is in (`postProcessing/skin/<time>/<name>.vtk`).
- The extension of the forces and yPlus files (`.dat` or none), and the layout of the `surfaceFieldValue.dat` header.
  The reader takes both forms.
- The log's exact lines: "Refinement phase", "Time = N", "Solving for Ux, Initial residual = ...", checkMesh's
  "cells:", its "***" lines for negative volumes, "is not inside the mesh" (`locationInMesh`), the layout of "FOAM FATAL
  ERROR" and of a floating point exception, and the spacing of the `sum(<patch>) of phi` line.
- The values in `meshQualityControls` and `addLayersControls`, `fvSchemes` (`limited corrected 0.33`), the keys of
  `wallShearStress` and the surfaces' `interpolationScheme`.
- That `stopAt writeNow`, written into `controlDict` while `simpleFoam` runs, is read again (`runTimeModifiable`) and
  ends the run with a write.
- What `mpirun` does when asked for more slots than it finds, and that `FOAM_MPIRUN_FLAGS` is what ESI's `etc/bashrc`
  sets. That `potentialFoam -parallel` after `decomposePar`, with fields from `0.orig`, works as written and gets past
  the processor patches.
- The real cell counts against `case.estimate`, which holds to a factor of 2 in the tests against its own arithmetic.
- That the solver's `p` is kinematic (over density, 0 far away) and that `wallShearStress` is kinematic too for an
  incompressible solver. The engine multiplies by the density; the probe's wall shear in Pa depends on it.
- The `air` function object: where its files land and what they are called (the reader takes any file of the newest
  time folder at any depth, finds fields by the header or the count of columns, and places rows by coordinates), whether
  the base class reads `writeControl` and `writeInterval`, and how long the solver takes to parse a `controlDict` of 7
  to 31 MB and to find a million points' cells, in parallel, at the start and again when `stop_now` rewrites it.
- Whether the keys of `refinementSurfaces.<geom>.regions` are the solid names as they are in the STL.
- Whether `totalPressure` needs or accepts `value` beside `p0` (the engine writes both).
- The default of `log` for `surfaceFieldValue` (the engine sets `log true`).
- That a `surfaces` of `type patch` on an opening patch writes `U` per face in the patch's orientation, and whether `U`
  comes as point or cell data in v2606's VTK writer (both are handled).
- Whether `pressure` with `mode total` accepts `rho rhoInf` for an incompressible solver, and whether
  `executeControl timeStep` makes `pTotal` exist before `surfaceFieldValue` reads it in the same iteration.

Also to look at in a real run:

- The stage lines move smoothly (the mesh's phases, then the iterations), and the `quick` study of a car-sized part has
  a cell count near its aim, a sensible wall time, `layers_share` and y+.
- A through study: `checkMesh` passes, the patches are `air_wall` and `air_opening_*`, `outside` has no faces, and
  `locationInMesh` lands inside; `postProcessing/openings/<t>/opening_*.vtk` exist and carry `U`; `back_share` is
  about 0 on a plain duct; a pressure-driven case (inlet `totalPressure`, outlet `fixedValue`) converges, and a
  flow-rate inlet gives the flow it was set to; wall layers are on `air_wall` only.
- A SIGTERM to the engine during `snappyHexMesh` and during `simpleFoam` under `mpirun` leaves no process and no case
  folder, and ends within the host's 2 s.
- With `threads` over 1, `potentialFoam -parallel` gets past with no "Cannot find patchField entry for procBoundary".
- The probe's and the cut's numbers and the flow lines look right round the body.
