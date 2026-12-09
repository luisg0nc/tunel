---
name: tunel-study
description: How to find out with tunel how much drag, lift or downforce one or more torno parts get in moving air. Use when the person asks about drag, downforce, lift, wind, aerodynamics or airflow round a body, a wing or a free part, before you say anything about how air moves round a part, and when a flow study fails, is out of date or says it did not settle.
---

# Flow studies with tunel

A flow study is an item that puts one or more torno parts in a wind tunnel on this computer. Its build meshes the air
round the parts with gmsh and solves the flow with OpenFOAM. It answers the drag, the lift or downforce and the side
force on each part and on all of them, and draws the pressure on their skin. The parts are the ones in the Assembly,
where they stand. The study stands where its first part stands.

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

## What tunel does not model

Rotating wheels, moving parts, fans, heat, flow past Mach 0.3, unsteady flow and air flowing through ducts (that comes
later). The ground moves as a whole, and the wheels stand still on it. Say so when it matters to the question. A study
is no wind tunnel test: for a number to rely on, use a finer mesh and check it against what is known of the thing.

## When a build fails

The words of the failure say what to do. A part with an open surface or two parts that overlap are named. A solve that
diverged gives the solver's last words. A part that has moved is not a failure: the study says it is out of date.
