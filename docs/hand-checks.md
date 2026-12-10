# Hand checks

What no test or CI job can do, because it needs a real install of OpenFOAM. Run it once on a computer that has one,
after a change to the engine or to how the toolkit speaks to it. Nothing here is run by `pnpm test`. The engine's image
has a real install too: section 6 runs the same checks in it.

You need ESI's OpenFOAM, v2406 or newer (the engine's code was written against v2606 and has run on v2512), which the engine finds by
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
  has a legend that fits the colours. Friction runs from 0 to the legend's top. The Lines view shows the part shaded in
  grey with its edges, and the flow lines coloured by speed against the wind: the legend marks the wind's speed, in
  grey, with blue under it and orange to red over it. Most lines run along the part and into its wake, they fade away
  from it, and the part hides the lines behind it. Of a through study the wall is faint, with its edges, and the lines
  inside it read clearly in both themes.
- **The Cut plane.** The three planes (Section, Lengthwise, Level) are coloured as the legend says, speed against the
  speed's legend and pressure against the pressure's. A cell that has no air (inside a part, under the ground) is
  clear, not a colour. Of a through study the wall is cut at the plane: its near half goes, a dark outline marks where
  the wall meets the plane, and switching the Cut off brings the whole wall back. Ask Claude for a `look` of the study
  with the Cut on: its picture keeps the wall whole and draws the plane and its outline over it.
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

## 5. Confirmed on ESI v2512

These ran on a real v2512 (in a container, 16 cores, the `quick` mesh), through the engine itself. Nine faults showed
only there and were fixed, each with a held sample of the real output.

Numbers, for a 100 mm cube at 20 m/s unless said:

- **Cube, free air:** Cd 1.21, Cl and Cs near 0, Cp from -1.34 to 1.09, 475,000 cells, 500 iterations, "nearly
  settled". Against about 1.05 in the books, `quick` reads about 15 percent high.
- **Cube on a moving ground:** Cd 1.59, Cl -0.03. **At 10 degrees of yaw:** Cd 0.98, Cs -0.26, with the negative slope of
  a square section.
- **A box the size of a car** (4200 x 1750 mm, 300 mm over a moving ground, 27.8 m/s): Cd 0.585, Cl -0.07, 509,384
  cells, y+ 8.7 to 831, 244 s in all.
- **A 40 x 40 x 300 mm duct at 5 m/s:** the drop is 1.34 times the Darcy-Weisbach estimate with Blasius's friction
  (4.52 Pa against 3.38 Pa). By flow (0.006 m3/s) it is 1.32 times and by a total pressure of 20 Pa, 1.33 times, which fits
  a flow still developing over 7.5 diameters. Flow in and out agree to the shown digits. The pressure inlet gave
  0.007861 m3/s (4.9 m/s).
- **The T with two outlets:** the split is 0.501 and 0.499, and the two add to 1.000. The outlets' `back_share` is 0.17
  and 0.20, since their legs are short.
- **Cell counts:** 0.91 to 1.02 of `case.estimate`, on every run.
- **Time, 16 cores:** 217 to 253 s for a cube, 124 to 233 s for a duct or the T. The mesh is 25 to 42 s.
- **Cancels:** during the mesh and twice during the solve, exit 143 within 0.13 s, no process left a second later, no
  case folder, and the out folder holds `run.log` only.

`node test/real-solve.mjs` (3 above) has run, with 16 threads, in a container with Node 22 added to the image, and ended with
exit 0: all 18 holds passed. It went through `main/engine.ts`, and needed no change.

| Stage | Wall time | What it said |
| --- | --- | --- |
| Cube, free air | 4.0 min | nearly settled (drag moved 2.64 percent), Cd 1.224, Cl -0.003, Cs 0.015, drag 3.00 N, 475,188 cells |
| Cube, moving ground | 3.6 min | nearly settled, Cd 1.589, Cl -0.019, Cs -0.007, drag 3.90 N, 456,766 cells, ground at -1.27 mm |
| Duct, 5 m/s | 2.4 min | settled, 4.52 Pa lost against 3.38 Pa from Darcy-Weisbach (1.34 times), 8.0000 l/s in and out, Re 13,333, 499,564 cells |

An earlier run of the same cube, through the engine alone, read Cd 1.209 and "nearly" at 0.5 percent. The two differ by
1.2 percent, which is what a wake that does not settle does from one run to the next.

What the run confirmed of the list that follows (it was a list of guesses from ESI's documentation):

- A single-region STL's patch is `part_<name>`, not doubled. `inGroups` in `patchInfo` and `includedAngle` in
  `surfaceFeatureExtractDict` are accepted.
- One VTK a time holds `p` and `wallShearStress`, in `postProcessing/skin/<time>/`, with the time as field data before
  its points. The forces and yPlus files are `.dat`.
- The log lines the engine reads: "Refinement phase", "Morphing phase", "Shrinking and layer addition phase", the layer
  table, "Time = N", "Solving for Ux, Initial residual =", checkMesh's "cells:" and "Mesh OK.".
- The layout of "FOAM FATAL ERROR" and of a floating point exception, serial and under `mpirun`. Every program prints a
  banner about trapping them, which is no fault.
- `meshQualityControls`, `addLayersControls`, `fvSchemes` and `wallShearStress` are accepted: 100 percent of layers on the
  cube, 98.5 on the duct.
- `stopAt writeNow` is read again in the middle of the run and ends it with a write.
- `mpirun` asked for more slots than it finds refuses, and the engine says so in the solver's words. ESI's `etc/bashrc`
  sets no `FOAM_MPIRUN_FLAGS`. `potentialFoam -parallel` after `decomposePar` works.
- The solver's `p` is kinematic and 0 at the outlet, so the free stream sits above 0 by the box's losses. Cp is taken from
  the free stream's pressure, measured at the inlet.
- A through study: checkMesh passes, the patches are `air_wall` and `air_opening_*`, `outside` keeps no face,
  `locationInMesh` lands inside, the opening files carry `U`, `back_share` is 0 on a plain duct, a flow inlet gives the
  flow it was set to, and layers are on `air_wall` only.
- A mesh that kept the wrong air (a point put inside a part by hand) fails as `mesh`, in plain words.
- A pressure-driven case converges, with plain SIMPLE and the pressure relaxed. It diverged under SIMPLEC.

## 6. In the engine's image

Build the image from the repository's root, as the README says, and give it a name:

```sh
docker build -f engine/Containerfile --build-arg LOCK_SHA256="$(sha256sum engine/uv.lock | cut -d' ' -f1)" -t tunel-engine:dev .
```

Then run the real solves in it, from the toolkit's folder. No `UV_PROJECT_ENVIRONMENT` is needed:

```sh
node test/real-solve.mjs --image tunel-engine:dev [--threads <n>] [--only cube|ground|duct] [--keep <dir>]
```

Each engine runs as MOLDA runs it: in a container of its own, as you, with no network, the toolkit's folder read-only and
the work folders at their own paths. `TUNEL_RUNTIME=podman` uses Podman. `--shm <size>` gives the container more shared
memory, which tunel has not needed.

Confirmed, with the image built from this repository (1,994 MB on disk, 649 MB to download):

- `versions`, as a user with no name in the image and no network: gmsh 4.15.2, ESI v2512 found and usable, MPI there.
- `node test/real-solve.mjs --image tunel-engine:dev --threads 8 --only cube` ended with exit 0, all its holds passed:
  nearly settled (drag moved 1.36 percent), Cd 1.207, Cl 0.003, Cs 0.000, drag 2.96 N, 475,174 cells, 3.8 min on 8 cores.
- Open MPI needs no more shared memory than Docker's default 64 MB. The solve on 8 cores used under 1 MB of `/dev/shm`.
  A test of 32 processes, each sending 256 KB to every other, peaked at 7.3 MB and ended well. So `toolkit.json` asks for
  no `shm`.
- Through MOLDA, on a real Docker: the room's choice and checks, a pull, a quick study of a 20 mm cube built in the
  container (nearly settled, drag 0.301 N, 456,759 cells, 6.3 min on 8 cores), its files owned by you, a cancel, a quit
  and a project's close, none of which left a container behind, a crash's container removed at the next start, and an
  image made from another `uv.lock` that runs nothing.

## 7. Still not confirmed

- Any mesh but `quick`.
- An install other than ESI v2512.
- The image with Podman, with rootless Docker, and in MOLDA's AppImage with a Docker that runs as root.
- An image for ARM: there is none, since gmsh 4.15.2 has no wheel for Linux on ARM.
- checkMesh's `***` lines for negative volumes: no run made a bad mesh.
- A kept point (`locationInMesh`) outside the box altogether.
- Everything "by eye" in the window (4 above): the View switches, the Cut plane, the probe, the arrows, "Out of date",
  closing MOLDA in the middle of a build, and the look of a yawed study.
