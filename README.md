# tunel

tunel is a toolkit for [MOLDA](https://molda.luisg.me), a Linux desktop workbench where an AI coding agent builds
things. tunel puts parts you made with torno in a wind tunnel. A flow study says how fast and from where the air comes,
and whether there is a ground under the parts. tunel has gmsh make the surfaces of the parts, then OpenFOAM mesh the air
and solve the flow on your computer, and gives you the drag, the lift or downforce and the side force on each part and on all of them. It colours
the parts by pressure and draws an arrow for the wind and one for each force. It can also colour the skin by friction,
draw flow lines, cut a plane through the air and read the pressure and shear under the pointer. A brief can require a
study's drag, downforce, lift or drag coefficient to stay within a figure, and Compare says what changed between two
solves.

tunel also sends air through a part. Give it a torno part with a body that is the air inside a duct or manifold, name
the faces that are its inlets and outlets, and it says how much pressure the air loses, how the flow splits between
the outlets and what the pressure and speed are at each opening. A brief can require a pressure drop under a figure or
a flow at an outlet.

This is an early version. It does flow round a body and through one, with the air taken as steady and incompressible. It
does not model wheels that turn, fans or heat.

OpenFOAM is a program of its own that you install. tunel runs it and carries none of its code.

## What it needs

- The torno toolkit.
- OpenFOAM from ESI (openfoam.com), version v2406 or newer. Install it yourself, then press "Check again" in MOLDA's
  Toolkits room. If it is in an unusual place, set `TUNEL_OPENFOAM` to its folder. The OpenFOAM Foundation's release is
  not supported yet.
- [uv](https://docs.astral.sh/uv/), which makes the Python environment for tunel's engine. The MOLDA package comes with
  uv. If you run MOLDA from source, install uv yourself. The first time, press "Make it now" in the Toolkits room. That
  downloads gmsh among other things (its package is about 100 MB), so you need to be online. gmsh also needs a few
  system libraries, `libGLU.so.1` among them.

A solve uses the physical cores of your computer. On 16 cores the quick mesh took about 4 minutes round a part and 2 to
4 minutes through one. The normal mesh should take about half an hour and the fine mesh hours, but those two have not
been run. A build is stopped after 4 hours.

## What it has been run against

Its engine has run on one real install, ESI's v2512 in a Docker container, on the quick mesh only: a cube in free air, on
a moving ground and at 10 degrees of yaw, a car-sized box, a square duct with a speed, a flow and a pressure at the
inlet, and a T. The forces, the flow and the cancel behave as designed there, and about nine faults that only a real
solver showed were fixed along the way. On the quick mesh the drag of a blunt body reads about 15 percent high, so use it
to compare designs. Another version of OpenFOAM, the normal and fine meshes, and the views in MOLDA's window have not
been checked on a real solve. [docs/hand-checks.md](docs/hand-checks.md) lists both sides.

## Add it to MOLDA

Open the Toolkits room with no project open and press "Add a toolkit". Then give it a release's `tunel-<version>.tgz`,
either as a file or as its `https` address. When MOLDA has two versions of tunel, it runs the newer one that it can
load.

A toolkit is trusted code. It runs with your rights and MOLDA doesn't sandbox it.

## Work on it

You need Node 22.12 or later and pnpm.

```sh
pnpm install
pnpm typecheck
pnpm test          # the unit tests, against a stand-in engine
pnpm run pack      # builds dist/ and writes tunel-<version>.tgz
```

`pnpm install` takes `@molda/sdk` from the `sdk-v1.1.0` release of [MOLDA](https://github.com/luisg0nc/molda), at the
address `package.json` names. The `@molda` name on npm belongs to someone else, so never install `@molda/sdk` from
the npm registry.

Keep the `run` in `pnpm run pack`. `pnpm pack` is pnpm's own command and makes an npm package.

The engine is in `engine/`, described in [its README](engine/README.md). Its tests can run without gmsh or OpenFOAM:

```sh
cd engine
uv sync --frozen
uv run --no-sync pytest -m "not gmsh and not openfoam"
```

Without `-m`, the tests marked `gmsh` and `openfoam` run too, and each one skips itself if its program doesn't start
or isn't found.

No unit test runs a real solve. The toolkit's tests talk to a stand-in engine, `test/fake-engine.mjs`, which answers as
the protocol in the engine's README says. What a person with a real OpenFOAM install checks by hand, with
`test/real-solve.mjs`, is in [docs/hand-checks.md](docs/hand-checks.md).

To try a change in MOLDA, pack it and add the archive as a file. Give it a higher version in `toolkit.json` than the
one MOLDA has, or MOLDA won't switch to it. [Writing a toolkit](https://github.com/luisg0nc/molda/blob/main/docs/toolkits.md)
is the guide to the contract between a toolkit and MOLDA.

## Licence

Apache-2.0. See [LICENSE](LICENSE). gmsh and OpenFOAM have GPL licences. tunel runs each as a separate program and
carries none of their code.

This offering is not approved or endorsed by OpenCFD Limited.

OPENFOAM® is a registered trade mark of OpenCFD Limited.
