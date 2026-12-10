---
name: tunel-study
description: How to find out with tunel how much drag, lift or downforce one or more torno parts get in moving air, and how much pressure the air loses going through a duct, a manifold or a pipe. Use when the person asks about drag, downforce, lift, wind, aerodynamics or airflow round a body, a wing or a free part, or about pressure drop, flow or the split of flow in a duct, before you say anything about how air moves, and when a flow study fails, is out of date or says it did not settle.
---

# Flow studies with tunel

A flow study is an item that puts torno parts in a wind tunnel on this computer, or sends air through parts. The
first kind is the air round a thing, an outside study, and it is what most of this page is about. "Flow through a part"
is the second kind.

An outside study has gmsh make the parts' surfaces, then OpenFOAM's own mesher meshes the air round them and solves the flow. It answers the drag, the
lift or downforce and the side force on each part and on all of them, and draws the pressure on their skin. The parts
are the ones in the Assembly, where they stand. The study stands where its first part stands.

## When to suggest one

When the person asks how a body, a wing or a part behaves in moving air, say that tunel can find out, what you would
need to know (how fast, which way, whether there is a road) and how long it takes. The person decides. Don't make a
study they haven't asked for or agreed to, and don't start a slow one without asking.

## Making one

Every part must be a torno part with a good build, and placed in the Assembly. Call `mcp__molda__item_new` with
`toolkit` `tunel`, `kind` `flow`, an `id` and `input` `{ "items": ["body", "wing"] }`. The person may be asked first.
The first part is the main one: the study stands where it stands. The new item has one file, `flow.json`, with a
wind of 100 km/h along x, a moving road at the lowest point and the quick mesh. Change it to what the person asked for.

```json
{
  "format": 1,
  "type": "outside",
  "items": ["body", "wing"],
  "wind": { "speed_ms": 27.8, "ahead": [1, 0, 0], "yaw_deg": 0, "pitch_deg": 0 },
  "ground": { "at": "lowest", "moving": true },
  "air": { "density": 1.225, "viscosity": 1.5e-5 },
  "mesh": "quick",
  "reference": { "area_mm2": null, "length_mm": null },
  "note": "100 km/h, track ride height"
}
```

| Key | What it takes |
| --- | --- |
| `items` | 1 to 16 torno part ids, each once. The parts must not overlap, and each surface must be closed |
| `wind.speed_ms` | metres a second, over 0 and at most 102. 100 km/h is 27.8. Nothing faster: the air is taken as incompressible |
| `wind.ahead` | the way the thing travels, in the project's frame: three numbers, or `+x`, `-x`, `+y`, `-y`, `+z`, `-z`. The air comes from there |
| `wind.yaw_deg`, `wind.pitch_deg` | turn the air, within 45 degrees. A positive yaw turns the way of travel counter-clockwise seen from above. A positive pitch lifts the nose |
| `ground` | left out for free air. `at` is `"lowest"` (the lowest point of the parts) or a height in millimetres of the project. `moving` is true for a road under a moving thing |
| `mesh` | `quick`, `normal` or `fine` |
| `air` | `density` 0.5 to 2 kg/m3, `viscosity` 1e-6 to 1e-4 m2/s. The defaults are air at 15 degrees |
| `reference` | the frontal area in mm2 and the length in mm the coefficients are held to. null: tunel measures the area and takes the parts' length along `ahead` |
| `note` | text, up to 200 characters |

The person can change the wind's speed, yaw and pitch, the ground, the mesh, the air and each opening's value in the
study's Study panel, without asking you. When they do, the next prompt says they changed `<study>/flow.json` in tunel's
panel: read the file again before you change it, and keep their values unless they ask otherwise.

## The wind and the ground

Find which way the thing travels from how the parts stand in the project, not from the file names. Look at the
Assembly with `mcp__molda__look` before you write `ahead`. For a car body on a road the ground is `lowest` and moving,
with the wheels' contact at the lowest point. Don't give a ground to a free part such as a wing in the air, and a thing
that travels straight up can have none. When a speed comes in km/h, divide by 3.6 and say so.

## What each mesh costs

On a computer with 32 cores:

| Mesh | Cells | Time | Use |
| --- | --- | --- | --- |
| `quick` | about 0.5 million | about 5 minutes | comparing one shape or one wind with another |
| `normal` | about 3 million | about half an hour | a number to work with |
| `fine` | about 10 million | hours | a number to rely on, when it is worth the wait |

A build is stopped after 4 hours. A `quick` study is built again by itself after a good build of one of its parts and
after a part is moved. A `normal` or `fine` one is not: it ends on what it read and then says it is out of date, and you
build it again with `mcp__molda__tunel_rebuild` when the person says so. Ask first. You can wait on a long build with
`mcp__molda__build_wait`, but tell the person it will take a while.

## Reading a result

The verdict begins with how well the solve settled. Say that word whenever you say a force.

- `Settled`: the residuals fell and the drag moved under 1 percent over the last fifth of the run. Take the numbers as the solver's best answer.
- `Nearly settled`: the drag still moved by 1 to 5 percent. Say the numbers are close but not final.
- `Not settled`: the drag moved by over 5 percent. Don't give them as a result. Suggest a finer mesh or a look at the parts.

A `quick` result is for comparing studies with each other, not for a final number: it always says so. A negative lift is
a downforce. The side force has a sign: positive is to the right of the way of travel. With a pitch, drag is along the air and
lift along up, so they are not at right angles. Where a force acts is told in the project's frame. `mcp__molda__tunel_result` gives the forces on each part with the coefficients and the area used, the mesh,
the wall layers and y+, and whether the result is of the project as it is. `mcp__molda__tunel_studies` lines up all the
studies, which is how two ride heights or two wings are compared.

## Seeing the air

A study built with this version also has friction (the wall shear on the skin), flow lines, a cut through the air and a
probe. The person uses them in the study's page. You can ask for a picture with `mcp__molda__look`, and the person can
point at a spot to read its pressure coefficient, its pressure and its shear. A study built before this version has
none of these: say so and offer to build it again, and ask first, since a build can take a while.

Friction tells you where the skin is dragged most, and the flow lines show where the air separates or stays attached.
Use them to explain a number, not to replace it. The cut shows speed or pressure on a plane through the air, and a cell
with no air (inside a part, under the ground) is left clear and must not be read as zero.

The flow lines of a study built with tunel 0.2.1 or later are coloured by speed against the wind: grey is the wind's
speed, blue slower (a wake, a stall), orange and red faster. Of air through a part they run from blue (still) to red
(fastest), inside a faint wall. A study built before keeps its old lines, all one pale colour: offer to build it again
if the person wants to read them. Of air through a part, the person's Cut takes away the near half of the wall at the
plane; your `look` picture keeps the wall whole and draws the plane and its outline over it, so describe the plane, not
the wall around it.

## Requirements

When the person states a goal in numbers, put it in the brief as a requirement on the study, with one of these checks.
Ask which one if it is not clear.

| Check | Params | Passes when |
| --- | --- | --- |
| `drag-under` | `n`, newtons | the drag is at most `n` |
| `downforce-at-least` | `n`, newtons | the downforce is at least `n` (a lift is a negative downforce) |
| `lift-at-least` | `n`, newtons | the lift is at least `n` |
| `cd-under` | `cd` | the drag coefficient is at most `cd` |

Each takes an optional `item`, one part of the study, and reads all the parts together without it. A value exactly at
the limit passes. A check reads "not checked" and says why when the study did not settle, when a part was built or moved
since, when it has no good build, or when `item` is not in the study. That is no failure: fix the cause and build again.
A requirement on a result that only nearly settled is checked, and its words say so. Say that too.

## Comparing

When the person asks what a change did, build the second study or build again, then ask for a compare of the two builds.
The lines say the speed first, then the forces in all and by part as a change in percent, then what else differs. A part
in one build only reads "not in #n". If the meshes differ, the lines say so: tell the person the two are not like for
like, and prefer to build both on the same mesh.

## Flow through a part

A through study sends air through the inside of a torno part, such as a duct, a manifold, a pipe or a shroud, or of up
to 4 parts the air runs through one after another. It
answers how much pressure the air loses between the inlets and the outlets, how the flow splits between the outlets,
and the pressure and speed at each opening. It also draws the pressure on the walls. Say "air through a part" to the
person, not "type through".

**The air's body.** tunel solves the air itself, so the part must have a body that is the air: the hollow inside the
duct, drawn as a closed solid. Name that body `air` in torno's `assembly(p)`. The walls can be other bodies of the
same part, and tunel ignores them. The openings are flat faces at the ends of the air body, where it would meet the
outside. If the part is only walls, with no air body, add one first, in torno, and build it. Check it with
`mcp__molda__look` and `mcp__molda__torno_measure` (its volume and bounding box) before you start a study.

**Naming the openings.** Take the faces from the person where you can: what they selected, which each prompt names, or a
pin. Otherwise start with `mcp__molda__torno_faces` for the part, and pick the faces at the ends of the air body by the
way they face and where they are. Never pick a face by its number alone. Tag each opening's faces in the model with
`tags(p, parts)` (skill `torno-model`), such as `air: {"in": ..., "out_left": ...}`, then name the tag, `manifold/air/@in`,
in `flow.json`. A tag keeps its face through every rebuild. A number can point at another face after an edit, and nothing
warns you. Select the faces with `mcp__molda__select` so the person sees what you mean.

**Making one.** Call `mcp__molda__item_new` with `toolkit` `tunel`, `kind` `flow`, an `id` and `input`
`{ "items": ["manifold"], "type": "through" }`. The person may be asked first. The new `flow.json` is a starter: one
inlet at 5 m/s on `F1` and one outlet at 0 Pa on `F2`. Change it to the real faces and numbers.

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
  "air": { "density": 1.225, "viscosity": 1.5e-5 },
  "mesh": "quick",
  "note": "6 m/s into the manifold, open outlets"
}
```

| Key | What it takes |
| --- | --- |
| `items` | 1 to 4 torno part ids, in the order the air meets them (see "Air through several parts") |
| `body` | the part's body that is the air, `air` unless the model says otherwise. Of several parts, one name for all, or an object with each part's |
| `of_build` | the build of the part that all the face refs were read from. Leave it out and tunel takes the first build it solves. Of several parts, an object with each part's build, such as `{ "box": 12, "pipe": 4 }` |
| `inlets`, `outlets` | 1 to 8 each. Each has a `name` (one line, up to 40 characters, not used twice), `faces` (1 to 32 refs, each in one opening only) and exactly one number |
| `mesh`, `air`, `note` | as for an outside study |

**What an opening takes.** Give each opening one number, no more.

| Opening | Number | Meaning |
| --- | --- | --- |
| inlet | `speed_ms` | the speed of the air coming in, over 0 and at most 102 m/s |
| inlet | `flow_m3s` | the flow coming in, in cubic metres a second. 1 l/s is 0.001 |
| inlet | `pressure_pa` | the total pressure that pushes the air in, in pascals, gauge (0 is the room) |
| outlet | `pressure_pa` | the static pressure the air leaves into: 0 for an outlet open to the room |
| outlet | `flow_m3s` | the flow that must leave through it |

At least one opening must give a pressure, or the solve has nothing to hold the pressure to. Fixed outflows are fine
when the only pressure is at an inlet. An inlet that would take the air past Mach 0.3 (102 m/s) is refused in words: a
speed over 102, a pressure well over the lowest outlet pressure, or a flow over faces too small for it. Use
a speed or a flow at the inlet and a pressure of 0 at the outlets for the usual question, how much is lost. Use a
pressure at the inlet and at the outlets to ask how much air a given pressure moves.

**Air through several parts.** When the air runs from one part into another (a box into a pipe, a pipe into a bend),
name each part in `items`, in the order the air meets them, up to 4. tunel joins their air bodies as the parts stand in
the Assembly. Never make a torno part that joins or holds the others to study them together: it copies their shapes,
falls out of date with them, and is not needed. Make the study with `input` `{ "items": ["box", "pipe"], "type":
"through" }`; the starter has its inlet on the first part and its outlet on the last.

- An opening can be a face of any of the parts: `pipe/air/@out`. A face where two parts meet is inside the air, and the
  build fails if an opening names one.
- The air bodies must meet over a face. Before anything is meshed, tunel fails with the two parts and the gap where they
  do not touch, or with the volume they share where they overlap by more than 0.5 mm. Look at the Assembly with
  `mcp__molda__look`, and ask the person before you move a part.
- The result adds, for each two parts that meet, the flow from the first into the second and the pressure there.
- The study is out of date when a part has been built since or moved against another. Moving them all together changes
  nothing.

**A lost face.** All the faces of a study are of one build (`of_build`), one for each part. When an edit of the part leaves a face with no
like in a newer build, the study fails and says which opening it was on. Look at the part's new build, name the face
again from what it is now, and set `of_build` to that build, rewriting every face, not only the lost one. With tags this
does not happen. Ask the person if you can't tell which face is meant.

**Reading a result.** The verdict says how it settled first, then the drop: "Settled: 54.5 Pa lost at 0.6 l/s (quick)".
Say that word whenever you say a number. `mcp__molda__tunel_result` gives the pressure drop (the inlets' total pressure,
weighted by flow, less the outlets'), the flow in, and for each opening its flow, speed, static and total pressure and,
for an outlet, its share of what leaves. Read these before you answer:

- `Settled`, `Nearly settled` and `Not settled` mean what they do outside, with the pressure drop in the place of the
  drag. Don't give the drop of a `Not settled` solve as a result.
- **Slow flow.** Under a Reynolds number of 4000 at the inlet the air is not turbulent, and tunel solves it as if it
  were: "Slow flow: solved as turbulent, the drop may be overstated." Say that with the number.
- **Air going back.** Where air goes the wrong way over more than 5 percent of an opening (out of an inlet, or into an
  outlet), the result says so by name. That usually means the opening is too big for the flow, or the part has a dead
  end beside it. Say it, and suggest a smaller opening or a different place for it, before you trust the split.
- **Mach.** Where the air went past Mach 0.3 (102.9 m/s) anywhere, the solve took it as incompressible and the numbers
  are not to be trusted. The result says "Air past Mach 0.3 somewhere", a settled solve is called nearly settled at
  best, and a requirement on it reads "not checked". This holds for a study of the air round a thing too.
- A `quick` result is for comparing one design with another, not for a final number. It says so.

The pressure on the walls is in pascals, gauge, and the cut and the probe say pascals too, with no coefficient. A study
of air through a part is out of date only when its part was built since: moving the part changes nothing.

**Requirements.** Two more checks, for these studies only:

| Check | Params | Passes when |
| --- | --- | --- |
| `pressure-drop-under` | `pa`, pascals | the pressure drop is at most `pa` |
| `flow-at-least` | `l_s`, litres a second, and an optional `outlet` | the flow through that outlet is at least `l_s`, or the flow in at all the inlets with no `outlet` |

They are "not checked", with why, in the same cases as the others, and an outside check on a through study (or the other
way round) says it does not apply.

**What it does not do.** No fans, pumps, heat, compressible flow or unsteady flow, and the air is one fluid with one
density. A study of air through a part says nothing of the force on the walls.

## What tunel does not model

Rotating wheels, moving parts, fans, heat, flow past Mach 0.3 and unsteady flow. The ground moves as a whole, and the wheels stand still on it. Say so when it matters to the question. A study
is no wind tunnel test: for a number to rely on, use a finer mesh and check it against what is known of the thing.

## When a build fails

The words of the failure say what to do. A part with an open surface or two parts that overlap are named. A solve that
diverged gives the solver's last words. A part that has moved is not a failure: the study says it is out of date.
