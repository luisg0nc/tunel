# tunel

tunel finds out how air flows round a part made with torno. You say how fast the air moves, which way the thing
travels and whether it has a ground under it. tunel has [gmsh](https://gmsh.info/) make the surfaces of the parts, then [OpenFOAM](https://www.openfoam.com/) meshes the air and
solves the flow on your computer, and gives you the drag, the lift or downforce and the side
force on each part and on all of them. It shows the parts coloured by pressure, with an arrow for the wind and one for
each force. It can also colour the skin by friction, draw flow lines, cut a plane through the air and read values
under the pointer.

It adds one kind of item, the flow study. A study names one or more torno parts. It stands where the first one stands,
and the parts stand where they do in the Assembly.

A study is of one of two kinds. An outside study is the air round the parts. A study of air through a part sends air
through the inside of a part, such as a duct or a manifold, or of a few parts one after another, and says how much
pressure it loses. Either is steady, at
speeds the air can be taken as incompressible. tunel does not model wheels that turn, fans or heat.

## What it needs

- torno, switched on in the project. tunel depends on it, since a study is of torno parts.
- OpenFOAM from ESI (openfoam.com), version v2406 or newer. You install it, because tunel doesn't ship it. If it is
  in an unusual place, set `TUNEL_OPENFOAM` to its folder before you start MOLDA. The OpenFOAM Foundation's release is
  not supported yet, and the Toolkits room says so if it finds that one. tunel has been run against v2512 only: see
  "What has been checked".
- uv, which runs tunel's engine. The MOLDA package comes with it. If you run MOLDA from source, install it from
  [docs.astral.sh/uv](https://docs.astral.sh/uv/).
- Python 3.12 or later, which uv fetches if you have none. The first setup also fetches gmsh, about 100 MB, so it
  needs the network.

gmsh comes with the engine's environment, but it needs a few system libraries, `libGLU.so.1` among them. If one is
missing, the gmsh check names it. Install it with your package manager. gmsh and OpenFOAM are GPL programs. tunel runs
each as a program of its own and carries none of their code.

On Linux with an x86-64 processor, and MOLDA 1.2 or later, you can instead have MOLDA run tunel's engine in a container,
with Docker or Podman. Then you install neither OpenFOAM nor uv: see "Running the engine in a container".

tunel starts at most one process for each physical core of your computer. On a computer with hyperthreads, the number of
processes is the number of cores, not of logical CPUs.

## First setup

1. Open the Toolkits room. Make sure torno reads "Ready".
2. On tunel, press "Make it now".
3. Check the gmsh and OpenFOAM lines. If OpenFOAM is missing, install it and press "Check again".

With a container, step 2 is: choose "In a container" under tunel, then press "Get the image".

## A worked study: a car body at 100 km/h

You need a torno part with a good build, placed in the Assembly. This example assumes a car body called `body`, with its
wheels left out, drawn in millimetres with its front toward +x and its lowest point on the ground. Ask Claude to make the
body first, in torno.

1. Ask in the chat:

   > How much drag and downforce does the body get at 100 km/h on a road? Start with a quick study.

2. Claude makes the study. In the "Ask before edits" mode, MOLDA shows you a card first. Say it is called `body-100`.
   Claude doesn't make a study you haven't asked for or agreed to. It only suggests one.
3. Claude finds which way the body travels from how it stands in the Assembly, and writes `body-100/flow.json`:

   ```json
   {
     "format": 1,
     "type": "outside",
     "items": ["body"],
     "wind": { "speed_ms": 27.8, "ahead": "+x", "yaw_deg": 0, "pitch_deg": 0 },
     "ground": { "at": "lowest", "moving": true },
     "mesh": "quick",
     "note": "100 km/h on a road"
   }
   ```

   - `items` are the torno parts, 1 to 16. The first is the one the study stands on. They must not overlap, and each
     one's surface must be closed.
   - `wind.speed_ms` is metres a second. 100 km/h is 27.8. The most it takes is 102.
   - `wind.ahead` is the way the thing travels, in the project's frame. The air comes from there. `yaw_deg` turns the
     air sideways and `pitch_deg` lifts its nose, each up to 45 degrees.
   - `ground` is left out for free air. `at` is `"lowest"`, the lowest point of the parts, or a height in
     millimetres. With `moving` true the road moves with the air, as under a car. A thing that travels straight up
     can have no ground.
   - `mesh` is `quick`, `normal` or `fine`. See "What a mesh costs".
   - `air` and `reference` are left out above. The air is 1.225 kg/m3 unless you give `air.density` and
     `air.viscosity`. With no `reference`, tunel measures the frontal area and takes the length of the parts along
     `ahead`, and the coefficients use those.

4. Saving the file starts the build. A solve can take minutes, and you can keep chatting. The status line shows the
   stage it is in, and it has "Cancel".
5. Open the study. The body is coloured by the pressure coefficient, with a legend, and an arrow shows the wind ahead of
   it. A faint grid marks the ground. An arrow at the centre of the force on each part points along that force, and the
   longest is the strongest. Read the Result panel. "Seeing the air" says what else the page can show.
6. A quick study is for comparing. When you have the shape you want, choose the normal mesh in the Study panel and
   press Apply, or ask Claude to, and then use that number. See "How far to trust a quick study" for how far apart the two can be.

## A worked duct: air through a manifold

This one sends air through a part. You need a torno part that has a body of its own for the air: the hollow inside the
duct, drawn as a closed solid and named `air`, with the openings as flat faces at its ends. The walls may be other
bodies of the same part, and tunel leaves them out. This example is a manifold called `manifold`, with one inlet at one
end and two outlets, one on each side. Ask Claude to make it in torno first, and to tag the faces of the openings in the
model (`in`, `out_left` and `out_right`) so that a rebuild never loses them.

1. Ask in the chat:

   > How much pressure does the manifold lose with 6 m/s of air going in and both outlets open to the room?

2. Claude makes the study, after a card in the "Ask before edits" mode, and writes `manifold-flow/flow.json`:

   ```json
   {
     "format": 1,
     "type": "through",
     "items": ["manifold"],
     "body": "air",
     "of_build": 12,
     "inlets": [{ "name": "in", "faces": ["manifold/air/@in"], "speed_ms": 6 }],
     "outlets": [
       { "name": "left", "faces": ["manifold/air/@out_left"], "pressure_pa": 0 },
       { "name": "right", "faces": ["manifold/air/@out_right"], "pressure_pa": 0 }
     ],
     "mesh": "quick",
     "note": "6 m/s in, open outlets"
   }
   ```

   - `items` is the torno part, or up to 4 parts whose air runs from one into the next (see "Two parts, one air"
     below). `body` is the part's body that is the air.
   - Each opening has a name and its faces, as a face number (`manifold/air/F4`) or a tag (`manifold/air/@in`). A face
     is in one opening only. An inlet may have up to 32 faces.
   - Each opening gives one number. An inlet gives `speed_ms` (the speed of the air coming in, at most 102), or
     `flow_m3s` (cubic metres a second: 1 l/s is 0.001), or `pressure_pa` (the total pressure that pushes the air in,
     gauge). An outlet gives `pressure_pa` (the static pressure it leaves into, 0 for an open outlet) or `flow_m3s`.
   - At least one opening must give a pressure. Fixed outflows are fine when the only pressure is at an inlet.
   - An inlet that would take the air past Mach 0.3 (102 m/s) is refused, with the speed it would give: a `speed_ms`
     over 102, a `pressure_pa` that is well over the lowest outlet pressure, or a `flow_m3s` over faces too small for it.
   - `of_build` is the build of the part that the faces were read from. A tag follows the part through every rebuild.
     A face number can point at another face after an edit, so tags are better. When a face has no like in a newer
     build, the study fails and names the opening, and you name the face again.

3. Saving the file starts the build. It meshes the air body, with a layer of fine cells along the walls, and solves it.
4. Open the study. The skin is coloured by pressure in pascals, with a legend, and each opening has an arrow: an inlet's
   points into the part, an outlet's points out, each with its name and flow. The Result panel has a row for each
   opening.
5. Read the verdict, for example "Settled: 54.5 Pa lost at 0.6 l/s (quick)". The drop is the pressure the air loses
   from the inlets to the outlets. Under it are the openings' flows, speeds and pressures, and each outlet's share of
   what leaves.

The panel also says how far to trust the result:

- A solve that did not settle says so and gives the drop as not final.
- Under a Reynolds number of 4000 at the inlet the flow is not turbulent, and tunel solved it as if it were: "Slow flow:
  solved as turbulent, the drop may be overstated."
- Where air went the wrong way over more than 5 percent of an opening, the panel names it: "Air went the wrong way over
  30 percent of outlet "left"". The opening is probably too big for the flow, and the split is not to be trusted.
- A quick mesh is for comparing one design with another.
- An inlet that is held at a pressure is solved more cautiously. See "How far to trust a quick study".
- Where air comes back in at an outlet, see "Short outlets".

The Cut and the probe work as they do outside, but the pressure is in pascals, gauge, and there is no pressure
coefficient. The Cut also cuts the part's wall, so you can see the plane inside it (see "Seeing the air"). A study of air through a part is out of date only when its part has been built since. Moving the part
changes nothing.

### Two parts, one air

Air often runs through more than one part: a box, then a pipe. Name both in `items`, in the order the air meets them,
and tunel joins their air bodies as the parts stand in the Assembly. You need no part that holds the two together.

```json
{
  "format": 1,
  "type": "through",
  "items": ["box", "pipe"],
  "body": "air",
  "of_build": { "box": 12, "pipe": 4 },
  "inlets": [{ "name": "in", "faces": ["box/air/@in"], "speed_ms": 6 }],
  "outlets": [{ "name": "out", "faces": ["pipe/air/@out"], "pressure_pa": 0 }],
  "mesh": "quick"
}
```

- Up to 4 parts. Each needs an air body. `body` is one name for all of them, or one for each part where they differ:
  `{ "box": "air", "pipe": "bore" }`.
- `of_build` names the build of each part its faces were read from. A part you leave out takes the first build that is
  solved.
- An opening can be a face of any of the parts. A face where two parts meet is inside the air, so it can be no opening.
- The air bodies must meet over a face. A gap, or parts that touch only at an edge, fails before anything is meshed and
  says which two and how far apart they are. They may overlap by a sliver of up to 0.5 mm. More than that fails too, with
  the volume they share. Move a part in the Assembly and save again.
- The study is out of date when either part has been built since, or when one has moved against the other. Moving both
  together changes nothing.
- The skin you see is the joined air. The Result panel adds a row for each place two parts meet: the flow from the first
  into the second, and the pressure there.

## Seeing the air

A study built with this version of tunel has more to look at than the pressure on the skin. A study built before it has
none of the views below. Build it again and they appear.

The study's page can show three contents. You pick one with the View buttons under the verdict in the Result panel:

- Pressure is the default: the skin coloured by the pressure coefficient.
- Friction colours the skin by the wall shear stress, in pascals. The top of the legend is the 99th percentile, and
  anything above it takes the last colour.
- Flow lines draws up to 120 lines of air round the parts. Most start just off the skin, so they follow the body and
  run into its wake. They are coloured by speed against the wind: grey is the wind's speed (marked "wind" on the
  legend), blue is slower and orange to red is faster. A line fades as it gets further from the parts, and the parts
  are drawn in a shaded grey with their edges, so a line behind them is hidden. A line stops where it runs into a
  part or the ground, where the air has nearly stopped, or a little way out from the parts: 0.4 of their length
  ahead, one length behind and about a third of a length to the sides, above and below.
- Of air through a part, Flow lines draws the wall faintly, with its edges, so the lines inside it show. They are
  coloured from still air (blue) to the fastest (red).

A study built with tunel 0.2.0 keeps the flow lines it was built with: pale lines over a flat grey body. Rebuild it to
see them as above.

**Reading a value.** Hold the pointer over the skin, on the pressure or the friction content, and a line by the pointer
says "Cp -0.42, -196 Pa, shear 1.3 Pa": the pressure coefficient, the pressure in pascals (gauge, so 0 is the air far
away) and the wall shear. Over the ground grid, an arrow or a flow line it says nothing. Where the solver wrote no shear
for a spot, the line leaves it out.

**Cut.** The Cut switch in the view's bar (or the key X) puts a plane through the air. Its two choices say which way it
lies and what it shows.

| Choice | Options |
| --- | --- |
| Plane | Section, Lengthwise or Level. Section is a cross-section: a plane across the way the thing travels. Lengthwise is a plane along the way, from the front to the back and up. Level is a plane parallel to the ground. |
| Shows | Speed or pressure. Speed runs from still air, in the pressure legend's first colour, to the fastest air, in its last. Pressure uses the pressure legend's scale. |

Drag the plane in the view to move it, or use the field on the switch's card. It stops at the middle of a cell of the
air's grid, so each cell is one block of colour. Cells inside a part or under the ground have no air and are left clear.
Cut shows on all three contents. It is offered only for a study with the new files, and your place is kept until you
close MOLDA.

Of air through a part the air is inside the wall, so the Cut cuts the wall too: the half of the part nearer to where
the view first looks from is taken away at the plane, and a dark outline marks where the wall meets it. The plane's
colours are drawn over what is left of the wall. Switch the Cut off and the whole part comes back. A picture Claude
takes of the study does not cut the wall, but draws the plane and its outline over it.

## Requirements

You can put a requirement on a study in the brief, and tunel checks it after each good build. There are four for a
study of the air round a thing, and two for a study of air through a part.

| Check | Passes when |
| --- | --- |
| Drag under | The drag is at most `n` newtons. |
| Downforce at least | The downforce is at least `n` newtons. A lift counts as a negative downforce. |
| Lift at least | The lift is at least `n` newtons. |
| Drag coefficient under | Cd is at most `cd`. |
| Pressure drop under | The pressure drop is at most `pa` pascals. |
| Flow at least | The flow through the outlet `outlet` is at least `l_s` litres a second. With no `outlet`, the flow in at all the inlets. |

The first four are for the air round a thing and the last two for air through a part. A check of the wrong kind says it
does not apply. The first four each take an optional `item`, one part of the study. Without it the check reads all the
parts together. A drag of exactly the limit passes, and the words never round a figure down to the limit it is over: a drag of 9.9407 N against
a limit of 9.94 N says "Drag 9.95 N, over 9.94 N."

A check says "not checked" and why, rather than passing or failing, when the study did not settle, when a part was built
or moved since it was solved, when it has no good build yet, or when `item` is not in the study. A result that nearly
settled is checked, and the words end "(nearly settled)".

## Comparing two solves

Tick two builds of a study on the Map and Compare them. Each side shows its own result, with the figures that differ
from the other side in bold. MOLDA also lists what changed, in tunel's words and with the speed first:

- Speed, then the drag, lift or downforce and side force in all, as "Drag 310 N to 295 N (-4.8%)".
- The same for each part, one line each. A part that one build has and the other has not reads "wing: not in #3", and
  the rest is still compared.
- The way ahead, the ground and the reference area, if they differ.
- The mesh, and how well each solve settled. Two different meshes say "compare with care", since a change of mesh
  moves the numbers on its own.
- The builds of the parts the study read, if they differ.

Two studies of air through a part are compared by the pressure drop and the flow in, then each opening that differs
(its flow, speed and pressures), an opening that only one has, the mesh, how well each settled and the build of the
part. A study of the air round a thing cannot be compared with one of air through a part.

## What a mesh costs

| Mesh | Cells | Time |
| --- | --- | --- |
| `quick` | about half a million | about 4 minutes round a part, 2 to 4 minutes through one |
| `normal` | about 3 million | about half an hour (an estimate) |
| `fine` | about 10 million | hours (an estimate) |

The times for `quick` were measured on a computer with 16 cores. About 30 seconds of that is the mesh, and the rest is the
solve. The mesh step can take about half as long again from one run to the next. `normal` and `fine` have not been run yet, and
their times are what the cell counts suggest. The cells the mesh makes came out between 0.91 and 1.02 of the count aimed
at.

A build is stopped after 4 hours. A quick study is built again by itself after a good build of one of its parts and
after you move or turn one so that the flow changes. Moving the whole thing along the ground changes nothing, and
neither does lifting it where the ground is the lowest point of the parts. A normal or fine study is not: it waits, says it is out of date, and you press "Build again" or ask
Claude to build it again.

## The Result panel

| Row | What it says |
| --- | --- |
| Wind, Ahead | The speed in km/h and m/s, and the way the thing travels as the study says it, with its yaw and pitch beside it. |
| Ground | Where it is (a height in the project, or under the lowest point of the parts), and whether it moves with the air. None for free air. |
| Reference | The frontal area and the length the coefficients are held to, and whether tunel measured them. |
| The table | The drag, the lift or downforce and the side force on each part and in all, with Cd and Cl. The side force has a sign: positive is to the right of the way of travel. |

Where the air went past Mach 0.3 anywhere, the panel says "Air past Mach 0.3 somewhere: solved as incompressible, do not
trust the numbers.", calls a settled solve nearly settled, and a requirement on it reads "not checked". This holds for
air through a part too.

A lift below zero is a downforce, and the panel says "downforce". With a pitch the drag is along the air and the lift along up, so the two are not at right angles. The panel also says how far to trust the result: the
mesh, how close the solve came, and for a quick mesh that it is good for comparing and not for a final number. When a
part has been built again or moved since, it says "Out of date" and offers "Build again".

## The Study panel

The Study panel changes a study without asking Claude. It shows the values of `flow.json` as the file has them now:

- Round a part: the wind speed in m/s (with km/h beside it), the mesh and the ground. Under "More": the yaw, the pitch,
  the air's density and its viscosity.
- Through a part: the value each inlet and outlet gives, as a speed, a flow or a pressure, as the file has it. Then the
  mesh, and the air under "More".

Change a value and nothing is saved yet. A line says what will change, such as "wind 27.8 to 20 m/s; mesh quick to
normal", and how long the build after it takes. A changed field has a yellow dot and says what the file has. Press
Apply to save the file, and the study builds again. Reset puts the fields back. Enter in a field doesn't apply.

Apply is off while a value is not valid. The reason is under the field, in the words tunel uses when it reads the file.

MOLDA saves the file for you, and only the values you changed. The rest of the file stays as it was written, with its
note and its order. MOLDA won't save while Claude is working, while a build of the study runs (cancel it first) or while
tunel is switched off, and the panel says why. If the file changed since the panel read it, nothing is saved and the
panel shows the file as it is now. Your changes that still differ stay. When Claude or an editor changes the file, the
panel shows the new values.

The parts, the faces, the way ahead and the reference are not changed here. Ask Claude for those. The next time you
write to Claude, it is told that you changed the file, and it reads it again.

Changing values here needs MOLDA 1.3. An older MOLDA shows them without fields.

## How to read a result

The verdict starts with how well the solve settled.

- Settled: the residuals fell and the drag moved less than 1 percent over the last fifth of the run. Take the numbers as the solver's best answer.
- Nearly settled: the drag still moved by 1 to 5 percent. The numbers are close, not final.
- Not settled: the drag moved by more than 5 percent. Don't take them as a result. Try a finer mesh, or look at the parts.

tunel gives the coefficients with the reference area, so two studies are only comparable when they use the same
one. Move a wing a little, build again and compare the two. That is what a quick mesh is for.

## How far to trust a quick study

A `quick` study is for comparing designs. It is not a number to quote.

- **Drag runs high.** A 100 mm cube face-on, in free air, read a drag coefficient of 1.21, against about 1.05 in the
  books. For a body with sharp edges, take the absolute drag as about 15 percent too high. Two designs run the same way
  are still fairly compared.
- **Nearly settled is usual outside.** Behind a blunt body the air sheds a wake that never quite stops moving, so the
  residuals level off and the solve goes through all its iterations. The verdict then reads "Nearly settled", with the
  drag moving by about 1 percent over the last fifth. That is how an outside study normally ends. A study of air through a
  part, with a speed or a flow at the inlet, settled at about 230 iterations.
- **A pressure at the inlet takes longer.** The more speed the air has at the face, the less static pressure there, and
  that draws in more air, so tunel solves such a case with steadier, slower settings. It runs to its full iterations,
  and it finds the flow the pressure gives: 20 Pa of total pressure drove 4.9 m/s through a 40 mm square duct.
- **A short duct loses more than the textbook says.** Over 7.5 diameters, the pressure drop read about a third more
  (1.32 to 1.34 times) than the estimate for a fully developed flow, the same at three different inlets. The air enters
  with a flat profile and is still developing along the duct, so that is expected, not an error.
- **The pressure coefficient can pass 1.** At the stagnation point on the front of the cube it read 1.09. That comes
  from the turbulence model and the coarse mesh, not from the reference pressure, which is the free stream's.
- **The skin is not resolved.** On a car-sized part a quick mesh puts y+ in the range of the wall functions, which the
  solve is set up for.

A mesh that is too coarse near the skin makes the forces wrong in a way the settling doesn't show. The panel gives the
share of the skin that has wall layers and the range of y+. Look at them before you rely on a number.

## Short outlets

An outlet needs some straight leg to leave by. In a T whose outlets ran only 80 to 120 mm past the junction, air came
back in over 17 to 20 percent of each outlet's area. The panel gives that as the share of an opening where the air goes
the wrong way (`back_share`), and it says so when it is over 5 percent. The flow in and out still balanced and the split
read 0.501 and 0.499, but trust the split less the higher the share. Make the legs a few diameters long past a junction
or a bend, and build again.

## What has been checked

The engine has been run on a real ESI v2512, on the `quick` mesh only, round a 100 mm cube in free air (drag coefficient
1.21), on a moving ground (1.59) and at 10 degrees of yaw, round a box the size of a car, through a square duct with a
speed, a flow and a pressure at the inlet, and through a T. A cancel ended every process within a fraction of a second
and left no folder behind. The cube has also been solved in tunel's own image, through MOLDA, with the same result. Another version of OpenFOAM,
and a mesh other than `quick`, have not been run. The file
`docs/hand-checks.md` in tunel's repository lists what is confirmed and what is not.

## Running the engine in a container

If you have Docker or Podman, MOLDA can run tunel's engine in tunel's own image instead of on your computer. It is
optional, and only for Linux on x86-64: there is no image for ARM, since gmsh has no package for Linux on ARM.

1. In the Toolkits room, under tunel, choose "In a container". The line under it names Docker or Podman and the size.
2. Press "Get the image, about 634 MB". The image takes about 2 GB on disk.
3. When the checks read "Ready", build as usual.

The image holds ESI's OpenFOAM v2512, taken from ESI's own `openfoam-default` image, the libraries gmsh needs, and the
engine's Python environment with gmsh 4.15.2. It holds none of tunel's code, which MOLDA runs from the toolkit's folder.
The engine runs as you, with no network, and sees only the project, the toolkit and its own folders.

When a new tunel needs another image, its image line says "The engine's image is out of date" and no solve runs in the
old one: press "Get the image" again. `engine/image/SOURCES` in tunel's repository says where the source of each GPL
program in the image is, and the image's `/licenses` folder holds their licences.

## What it does not model

- Wheels that turn, parts that move, and fans.
- Heat.
- Air through a part that has no body of its own for the air. Make one in torno first.
- Flow past Mach 0.3, where the air can't be taken as incompressible.
- Flow that changes with time, such as a part that sheds eddies. tunel gives one steady answer.

The ground moves as a whole, and the wheels stand still on it. A result is no wind tunnel test. For a number you rely
on, use a finer mesh and check it against what you know of the thing.

## When a study fails

A failed build says what to try, and the last good result stays on screen, marked out of date.

When you cancel a build, or MOLDA closes in the middle of one, every process it started ends at once and the case's
folder is deleted. Nothing has to be cleaned by hand.

- A part with an open surface, or two parts that overlap, are named.
- A solve that blew up gives the solver's last words.
- A solve that ran past 4 hours is stopped and says so.
- A part that is not placed in the Assembly says so. Ask Claude to place it.

## What Claude gets

| Tool | What it does |
| --- | --- |
| `tunel_result` | The newest good result: how it settled, the forces on each part and in all, and whether the project has changed since. |
| `tunel_studies` | Lists the studies, or those with one part in the air, side by side. |
| `tunel_rebuild` | Solves a study again as it is. |

`tunel_result` and `tunel_studies` say the pressure drop, the flow and each opening for a study of air through a part.

Claude shouldn't give a force without saying how well the solve settled, and it says when a result is from a quick mesh.

## Trade marks

This offering is not approved or endorsed by OpenCFD Limited.

OPENFOAM® is a registered trade mark of OpenCFD Limited.
