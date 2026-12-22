"""The run protocol: ``python -m tunel_kernel <op> [args]``, one process for each op. The README says it."""

import json
import re
import shutil
import sys
import tempfile
import time
from collections import deque
from pathlib import Path
from typing import Any

import numpy as np

from . import ENGINE, PROTOCOL, VERSION, air, case, events, flavour, glb, join, lines, logs, read, regions, results, run, surface
from .events import STAGES, EngineError, emit, failed
from .job import Job
from .job import read as read_job

USAGE = "usage: python -m tunel_kernel ping | versions | solve --job <file> --out <dir>"
#: The most a gmsh run may take to make one item's surface.
SURFACE_S = 300
#: Lines of `run.log` kept once the solve is over: the end of each program's output is what tells.
LOG_LINES = 2000
#: A stage line is sent at most this often, but for a new stage.
EVERY_S = 0.5
NO_SOLVER = (
    "No install of OpenFOAM was found. Install OpenFOAM v2406 or newer (v2606 is the one checked) from "
    "openfoam.com/download, or say where it is with TUNEL_OPENFOAM."
)
#: The start of the name of each case's folder in the job's `work_dir`. No other name there is the engine's.
CASE_PREFIX = "case-"
#: A line of checkMesh's that says the mesh cannot be solved on.
_BROKEN = re.compile(r"^\s*\*\*\*.*negative", re.IGNORECASE)


def versions() -> dict[str, Any]:
    found = flavour.find(None)
    return {
        "ok": True,
        "engine": ENGINE,
        "version": VERSION,
        "protocol": PROTOCOL,
        "gmsh": surface.gmsh_version(),
        "solver": found.told() if found else {"found": False},
    }


class _Teller:
    """Sends the stage lines, no more often than `EVERY_S` but for a new stage."""

    def __init__(self) -> None:
        self.last = ("", 0.0)

    def __call__(self, said: tuple[str, str, float] | None, *, now: bool = False) -> None:
        if said is None:
            return
        stage, line, fraction = said
        at = time.monotonic()
        if now or stage != self.last[0] or at - self.last[1] >= EVERY_S:
            events.stage(stage, line, fraction)
            self.last = (stage, at)


def _keep_the_end(log: Path) -> None:
    if log.is_file():
        lines = log.read_text(errors="replace").splitlines()[-LOG_LINES:]
        log.write_text("".join(f"{line}\n" for line in lines))


def _skin_files(folder: Path, name: str) -> list[Path]:
    """The VTK files of one sampled surface at the newest time written: one with all fields, or one to a field."""
    times = [path for path in folder.iterdir() if path.is_dir()] if folder.is_dir() else []
    for time_folder in sorted(times, key=lambda p: float(p.name) if re.fullmatch(r"[-+.\deE]+", p.name) else -1, reverse=True):
        found = [p for p in time_folder.glob("*.vtk") if p.stem == name or p.stem.endswith(f"_{name}")]
        if found:
            return found
    return []


def _skin(
    work: Path, item_id: str, name: str, speed: float, density: float, in_pa: bool = False, p_ref: float = 0.0
) -> tuple[glb.Skin, tuple[float, float]]:
    """The item's skin with the pressure coefficient and the wall shear stress (Pa) at each point, and the least and
    most coefficient as the solver wrote them, before they are spread to the points. With `in_pa`, the pressure in Pa
    in the coefficient's place. `p_ref` is the free stream's pressure (over density), which the coefficient is from."""
    files = _skin_files(work / "postProcessing" / "skin", name)
    if not files:
        raise EngineError("crash", f"The solver wrote no pressure on the skin of {item_id}.", "read")
    points, triangles, fields = None, None, {}
    for path in files:
        points, triangles, more = read.vtk_surface(path)
        fields.update(more)
    if "p" not in fields or points is None or not len(triangles):
        raise EngineError("crash", f"The solver wrote no pressure on the skin of {item_id}.", "read")
    # The solver's pressure is over density: less the free stream's, over half the speed squared, it is the coefficient.
    written = fields["p"] * density if in_pa else (fields["p"] - p_ref) / (0.5 * speed**2)
    per_face = len(written) == len(triangles) and len(triangles) != len(points)
    cp = glb.at_points(points, triangles, written) if per_face else written
    # The wall shear stress of incompressible flow is over density too: its size with the density is in Pa.
    shear = None
    stress = fields.get("wallShearStress")
    if stress is not None and stress.ndim == 2 and stress.shape[1] == 3:
        size = np.linalg.norm(stress, axis=1) * density
        if len(size) == len(triangles) and len(triangles) != len(points):
            shear = glb.at_points(points, triangles, size)
        elif len(size) == len(points):
            shear = size
    return glb.Skin(item_id, points * 1000, triangles, cp, shear), (float(written.min()), float(written.max()))


def _write_lines(
    skins: list[glb.Skin], traced: list[np.ndarray], grid: air.Grid, U: np.ndarray, has_air: np.ndarray,
    speed_max: float, job: Job, surfaces: surface.Surfaces, out: Path,
) -> dict[str, Any]:
    """Writes `lines.glb` and answers the result's `lines`: the count, the points and the colours they are drawn in,
    speed against the wind's round a thing in the wind, from 0 to the fastest air through a part."""
    coloured = glb.line_colours(speed_max, None if job.through else job.wind.speed_ms)
    length = 0.0 if job.through or not surfaces else lines.length_of(job, surfaces)
    glb.write_lines(skins, traced, lines.speeds(grid, U, has_air, traced), coloured, out, through=job.through, length=length)
    return {"count": len(traced), "points": sum(len(line) for line in traced), **coloured}


def _air(post: Path, made: case.Case, log: Path) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """The sampled air, or, where the solver left none that can be read, no air anywhere: never a value made up. The
    forces stand without it, so it fails no solve; `run.log` says why."""
    try:
        return read.cloud(post / "air", made.grid)
    except (OSError, ValueError) as error:
        with open(log, "a") as told:
            told.write(f"\n== tunel: no air was sampled, so the cut and the flow lines are empty: {error}\n")
        count = made.grid.count()
        return np.full((count, 3), np.nan), np.full(count, np.nan), np.zeros(count, dtype=bool)


def _wrong_air(job: Job, patches: dict[str, int]) -> str | None:
    """Whether the mesher kept the wrong air, by checkMesh's table of the patches that kept faces: the mesher keeps the
    region round its point whatever it is, and the solver's own words for it are of something else. Outside, the box's
    faces must keep some; through, the block's none. Nothing is said where no table was read."""
    if not patches:
        return None
    if job.through:
        return "The mesh kept the air outside the body, not the air inside it." if patches.get(case.OUTSIDE, 0) else None
    if not any(patches.get(face, 0) for face in case.FAR_FACES):
        return "The mesh kept the inside of a part, not the air round it."
    return None


def _free_stream(post: Path, log: Path) -> float:
    """The free stream's pressure (over density): the inlet's mean at the last iteration. Only the outlet is held at 0,
    so the free stream carries the losses of the whole box. Where the solver wrote none, 0, and `run.log` says so."""
    try:
        return float(read.series(post / case.FREESTREAM)["areaAverage(p)"][-1])
    except (OSError, ValueError, KeyError, IndexError) as error:
        with open(log, "a") as told:
            told.write(f"\n== tunel: no pressure of the free stream was read, so it is taken as 0: {error!r}\n")
        return 0.0


def solve(job: Job, out: Path) -> dict[str, Any]:
    """Meshes, solves and draws one job into `out`. The case, which is large, goes when it ends."""
    started = time.monotonic()
    seconds: dict[str, float] = {}

    def left() -> float:
        remaining = job.run_s - (time.monotonic() - started)
        if remaining <= 0:
            raise run.TimedOut("the solve", job.run_s)
        return remaining

    # One solve runs at a time: a case in the work folder now is one a run that was killed left.
    sweep(job.work_dir)
    # Asked before anything is made: a computer with no solver is not made to wait for one.
    solver = flavour.find(job.solver_dir)
    if solver is None:
        raise EngineError("no_solver", NO_SOLVER, "surface")
    if not solver.usable:
        raise EngineError("no_solver", solver.why or "The install found cannot be run.", "surface")

    log = out / "run.log"
    log.write_text("")
    job.work_dir.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix=CASE_PREFIX, dir=job.work_dir))
    tell = _Teller()
    try:
        tell(("surface", "Making the surface of each item", 0.0), now=True)
        surfaces = surface.of(job, work / "surfaces", log, min(SURFACE_S, left()))
        if job.through:
            meets: tuple[join.Meet, ...] = ()
            if len(job.items) > 1:
                tell(("surface", "Joining the air of the parts", 0.0), now=True)
                joined = join.join(job, surfaces, work / "join", log, min(SURFACE_S, left()))
                join.hold_openings(job, joined.meets, job.openings)
                surfaces, meets = (joined.body,), joined.meets
            sorted_ = regions.sort(surfaces[0], job.openings, {item.id: item.matrix for item in job.items})
            regions.hold(surfaces[0], sorted_)
            made = case.write(job, surfaces, solver, work / "case", regions=sorted_, meets=meets)
        else:
            surface.hold(surfaces, up=job.up, ground_mm=None if job.ground is None else job.ground.offset_mm)
            measured = job.reference.area_mm2 is None
            area = job.reference.area_mm2 if not measured else surface.frontal_area(surfaces, job.wind.direction)
            if job.reference.length_mm is not None:
                length = job.reference.length_mm
            else:
                along = np.concatenate([s.points for s in surfaces]) @ np.asarray(job.wind.ahead)
                length = float(along.max() - along.min()) * 1000
            made = case.write(job, surfaces, solver, work / "case")
        seconds["surface"] = time.monotonic() - started

        if job.through:
            progress = logs.Progress(
                cap=made.cap, direction=(1.0, 0.0, 0.0), through={port.patch: port.kind for port in made.ports},
                density=job.air.density, total_field=case.TOTAL,
            )
        else:
            progress = logs.Progress(cap=made.cap, direction=job.wind.direction)
        watch = results.Watch(made.cap, [])
        stopping = False
        mesh_started = time.monotonic()
        for step in made.steps:
            if step.stage == "start" and "mesh" not in seconds:
                seconds["mesh"] = time.monotonic() - mesh_started
                case.place_fields(made)
            if step.stage == "solve":
                solve_started = time.monotonic()
            tell(progress.step(step.stage, step.name), now=True)
            tail: deque[str] = deque(maxlen=200)
            iteration = 0

            def on_line(line: str, step=step, tail=tail) -> None:
                nonlocal stopping, iteration
                tail.append(line)
                if logs.diverged(line):
                    raise EngineError("diverged", logs.failure([line], progress.iteration)[1], step.stage)
                residuals = dict(progress.residuals)
                # What the solve is watched by: the drag outside, the pressure drop through.
                drag = progress.drop if job.through else progress.drag
                tell(progress.feed(line))
                if step.stage == "solve" and progress.iteration != iteration:
                    # A new iteration began: the one before it is whole.
                    if iteration and not stopping and watch.done(iteration, residuals, drag):
                        stopping = True
                        case.stop_now(made, job)
                    iteration = progress.iteration

            try:
                code = run.program(step.argv, cwd=made.folder, env=solver.env, log=log, timeout_s=left(), on_line=on_line)
            except run.TimedOut:
                raise EngineError("timeout", f"The solve did not finish in {job.run_s / 60:.0f} minutes.", step.stage) from None
            if code != 0:
                told = logs.failure(list(tail), progress.iteration or None)
                if told is None:
                    code_word = "mesh" if step.stage == "mesh" else "crash"
                    told = (code_word, f"{step.name} stopped with status {code}: {logs.last_words(tail) or 'it said nothing'}")
                raise EngineError(told[0], told[1], step.stage)
            if step.name == "checkMesh":
                broken = next((line.strip() for line in tail if _BROKEN.match(line)), None)
                if broken or progress.cells == 0:
                    raise EngineError("mesh", f"The mesh failed its check: {broken or 'it has no cells'}", "mesh")
                if wrong := _wrong_air(job, progress.patches):
                    raise EngineError("mesh", wrong, "mesh")
        seconds["solve"] = time.monotonic() - solve_started

        tell(("read", "Reading the results", STAGES["solve"]), now=True)
        post = made.folder / "postProcessing"
        if job.through:
            return _read_through(job, made, surfaces, sorted_, progress, solver, seconds, out, log, tell)
        try:
            whole = read.forces(post / "forces_all")
            each = [read.forces(post / f"forces_{i}") for i in range(len(surfaces))]
        except (OSError, ValueError) as error:
            raise EngineError("crash", f"The solver's forces cannot be read: {error}", "read") from None
        drag_axis = np.asarray(job.wind.direction)
        word, moved = results.settled(progress.residuals, whole["force"] @ drag_axis)
        p_ref = _free_stream(post, log)
        drawn = [_skin(made.folder, s.id, name, job.wind.speed_ms, job.air.density, p_ref=p_ref) for s, name in zip(surfaces, made.names)]
        # One vertex order for flow.glb, friction.glb, the skin of lines.glb and probe.bin, small whatever the mesher made.
        skins = glb.coarser([skin for skin, _ in drawn])
        cp_low = min(low for _, (low, _) in drawn)
        cp_high = max(high for _, (_, high) in drawn)

        def entry(found: dict[str, np.ndarray], near: np.ndarray) -> dict[str, Any]:
            force, moment = results.mean_of_last(found["force"]), results.mean_of_last(found["moment"])
            return results.force_entry(job, force, moment, made.centre, near, area)

        U, p, has_air = _air(post, made, log)
        air_told = air.write(made.grid, U, p - p_ref, has_air, job, out / "air.bin")
        traced = lines.trace(made.grid, U, has_air, job, surfaces)
        lines_told = _write_lines(skins, traced, made.grid, U, has_air, air_told["speed_max_ms"], job, surfaces, out)
        max_pa = glb.write_friction(skins, results.RAMP, out)
        (out / "probe.bin").write_bytes(results.probe(skins, job))

        middles = [(s.box[0] + s.box[1]) / 2 for s in surfaces]
        everything = (np.min([s.box[0] for s in surfaces], axis=0) + np.max([s.box[1] for s in surfaces], axis=0)) / 2
        result = results.of(
            job,
            word=word,
            drag_moved=moved,
            residuals=progress.residuals,
            iterations=progress.iteration or int(whole["iterations"][-1]),
            cells=progress.cells or 0,
            layers_share=progress.layers_share(),
            yplus=read.yplus(post / "yPlus", re.compile(r"part_.*")),
            ground_mm=made.ground_mm,
            reference=(area, length, measured),
            total=entry(whole, everything),
            items={s.id: entry(found, middle) for s, found, middle in zip(surfaces, each, middles)},
            cp=(cp_low, cp_high),
            seconds=seconds,
            versions={"solver": solver.version, "gmsh": surface.gmsh_version()},
            friction=max_pa,
            air=air_told,
            lines=lines_told,
        )
        glb.write(skins, cp_low, 1.0, results.RAMP, out)
        (out / "result.json").write_text(json.dumps(result, allow_nan=False))
        tell(("read", "Done", 1.0), now=True)
        return result
    finally:
        # The programs are ended first, wherever the solve was left, so that none writes into the case as it goes. Then
        # the case, which is gigabytes. What a kill cuts short here, the next solve's sweep takes away.
        run.end_all()
        shutil.rmtree(work, ignore_errors=True)
        _keep_the_end(log)


def _column(table: dict[str, np.ndarray], name: str, port: case.Port) -> np.ndarray:
    if name not in table:
        raise EngineError("crash", f"The solver wrote no {name} at the opening {port.name}.", "read")
    return table[name]


def _ports_read(job: Job, made: case.Case, post: Path) -> tuple[list[results.Opening], np.ndarray]:
    """Each opening's means over the last fifth of the iterations, and the drop at each iteration all of them wrote."""
    density = job.air.density
    flows, statics, totals, times = {}, {}, {}, []
    for i, port in enumerate(made.ports):
        try:
            flow, pressure = read.series(post / f"flow_{i}"), read.series(post / f"pressure_{i}")
        except (OSError, ValueError) as error:
            raise EngineError("crash", f"The solver's flow at the opening {port.name} cannot be read: {error}", "read") from None
        # The flux is out of the air: an inlet's flow is into it.
        sign = -1.0 if port.kind == "inlet" else 1.0
        flows[port.name] = dict(zip(_column(flow, "Time", port).tolist(), (sign * _column(flow, "sum(phi)", port)).tolist()))
        statics[port.name] = _column(pressure, "areaAverage(p)", port) * density
        totals[port.name] = dict(
            zip(_column(pressure, "Time", port).tolist(), (_column(pressure, f"areaAverage({case.TOTAL})", port) * density).tolist())
        )
        times.append(set(flows[port.name]) & set(totals[port.name]))
    common = sorted(set.intersection(*times)) if times else []
    kinds = {port.name: port.kind for port in made.ports}
    drops = results.drop_series(
        {name: np.array([flows[name][t] for t in common]) for name in kinds},
        {name: np.array([totals[name][t] for t in common]) for name in kinds},
        kinds,
    ) if common else np.zeros(0)
    found = []
    for port, opening in zip(made.ports, job.openings):
        shells = _skin_files(post / "openings", port.solid)
        U = None
        for path in shells:
            points, triangles, fields = read.vtk_surface(path)
            U = fields.get("U", U)
        if U is None or not len(triangles):
            raise EngineError("crash", f"The solver wrote no velocity at the opening {port.name}.", "read")
        back = results.back_share(points, triangles, U, port.normal, port.kind)
        found.append(
            results.Opening(
                port.name,
                port.kind,
                sum(face.area for face in opening.faces),
                float(results.mean_of_last(np.array(list(flows[port.name].values())))),
                float(results.mean_of_last(statics[port.name])),
                float(results.mean_of_last(np.array(list(totals[port.name].values())))),
                back,
            )
        )
    return found, drops


def _meets_read(job: Job, made: case.Case, post: Path) -> list[results.MeetResult]:
    """What crossed each face where two parts meet, as the solver sampled it on the face's triangles: the means over
    the last fifth of the iterations."""
    found = []
    for k, meet in enumerate(made.meets):
        try:
            flow, pressure = read.series(post / f"meet_flow_{k}"), read.series(post / f"meet_pressure_{k}")
            flows = _meet_column(flow, "areaNormalIntegrate(U)", meet)
            statics = _meet_column(pressure, "areaAverage(p)", meet) * job.air.density
            totals = _meet_column(pressure, f"areaAverage({case.TOTAL})", meet) * job.air.density
        except (OSError, ValueError) as error:
            raise EngineError("crash", f"The solver's flow where {meet.a} meets {meet.b} cannot be read: {error}", "read") from None
        found.append(
            results.MeetResult(
                meet.a,
                meet.b,
                meet.area_mm2,
                float(results.mean_of_last(flows)),
                float(results.mean_of_last(statics)),
                float(results.mean_of_last(totals)),
            )
        )
    return found


def _meet_column(table: dict[str, np.ndarray], name: str, meet: join.Meet) -> np.ndarray:
    if name not in table or not len(table[name]):
        raise ValueError(f"no {name} where {meet.a} meets {meet.b}")
    return table[name]


def _reynolds(job: Job, made: case.Case, openings: list[results.Opening]) -> float:
    """At the inlets: each one's mean speed times its hydraulic diameter (four times its area over the length round
    it) over the viscosity, weighed by its flow."""
    values, weights = [], []
    for port, opening in zip(made.ports, openings):
        if port.kind != "inlet" or port.perimeter <= 0:
            continue
        diameter = 4 * port.area / port.perimeter
        values.append(abs(opening.flow_m3s) / port.area * diameter / job.air.viscosity)
        weights.append(abs(opening.flow_m3s))
    if not values:
        return 0.0
    return float(np.average(values, weights=weights)) if sum(weights) > 0 else float(np.mean(values))


def _read_through(job, made, surfaces, sorted_, progress, solver, seconds, out, log, tell) -> dict[str, Any]:
    """The reading of a through study: its openings, its skin by pressure in Pa, the air and the lines from the inlets."""
    post = made.folder / "postProcessing"
    body = surfaces[0]
    openings, drops = _ports_read(job, made, post)
    results.hold_flow(openings)
    word, moved = results.through_settled(progress.residuals, drops, openings)
    skin, (low, high) = _skin(made.folder, body.id, made.names[0], made.speed, job.air.density, in_pa=True)
    skins = glb.coarser([skin])
    if high - low < 1e-9:
        low, high = low - 0.5, high + 0.5

    U, p, has_air = _air(post, made, log)
    air_told = air.write(made.grid, U, p, has_air, job, out / "air.bin", speed_ms=made.speed)
    inlets = [port.name for port in made.ports if port.kind == "inlet"]
    seeds = lines.inlet_seeds(body, sorted_, inlets, made.grid.cell_mm)
    traced = lines.trace(made.grid, U, has_air, job, surfaces, seeds=seeds, still_ms=lines.STILL * made.speed)
    lines_told = _write_lines(skins, traced, made.grid, U, has_air, air_told["speed_max_ms"], job, surfaces, out)
    max_pa = glb.write_friction(skins, results.RAMP, out)
    (out / "probe.bin").write_bytes(results.probe(skins, job))
    result = results.through_of(
        job,
        word=word,
        drop_moved=moved,
        residuals=progress.residuals,
        iterations=progress.iteration or len(drops),
        cells=progress.cells or 0,
        layers_share=progress.layers_share(),
        yplus=read.yplus(post / "yPlus", re.compile(re.escape(made.wall))),
        openings=openings,
        pressure=(low, high),
        speed_max=air_told["speed_max_ms"],
        reynolds=_reynolds(job, made, openings),
        seconds=seconds,
        versions={"solver": solver.version, "gmsh": surface.gmsh_version()},
        friction=max_pa,
        air=air_told,
        lines=lines_told,
        meets=_meets_read(job, made, post),
    )
    glb.write(skins, low, high, results.RAMP, out)
    (out / "result.json").write_text(json.dumps(result, allow_nan=False))
    tell(("read", "Done", 1.0), now=True)
    return result


def sweep(folder: Path) -> None:
    """Takes away every case left in `folder`: only names the engine gives, and a link as a link, never followed."""
    if not folder.is_dir():
        return
    for entry in folder.iterdir():
        if not entry.name.startswith(CASE_PREFIX):
            continue
        if entry.is_dir() and not entry.is_symlink():
            shutil.rmtree(entry, ignore_errors=True)
        else:
            entry.unlink(missing_ok=True)


def _solve_op(args: list[str]) -> int:
    options = dict(zip(args[::2], args[1::2]))
    if len(args) != 4 or set(options) != {"--job", "--out"}:
        failed("job", USAGE, "surface")
        return 1
    try:
        job = read_job(Path(options["--job"]))
        out = Path(options["--out"]).resolve()
        out.mkdir(parents=True, exist_ok=True)
        emit({"ok": True, "result": solve(job, out)})
        return 0
    except EngineError as error:
        failed(error.code, error.message, error.at)
    except run.Cancelled:
        failed("cancelled", "The solve was cancelled.", events.current)
        return 143
    except Exception as error:  # A fault of the engine's own still ends in a line the toolkit can read.
        print(repr(error), file=sys.stderr)
        failed("crash", f"tunel's engine failed: {error!r}", events.current)
    return 1


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    op, rest = (args[0], args[1:]) if args else (None, [])
    if op == "ping" and not rest:
        emit({"ok": True, "engine": ENGINE, "version": VERSION, "protocol": PROTOCOL})
    elif op == "versions" and not rest:
        emit(versions())
    elif op == "solve":
        if argv is None:  # A run of its own, which the host ends with SIGTERM.
            run.cancel_on_term()
        return _solve_op(rest)
    else:
        failed("job", USAGE, "surface")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
