from pathlib import Path

import pytest

from tunel_kernel.logs import Progress, diverged, failure

#: What the programs of ESI's v2512 printed in a real run, a host's name and a case's path taken out.
SAMPLES = Path(__file__).parent / "samples" / "v2512"


def sample(name: str) -> list[str]:
    return (SAMPLES / name).read_text().splitlines()


def solving(iteration, ux=0.01, p=0.2, drag=310.0):
    return [
        f"Time = {iteration}",
        "",
        f"smoothSolver:  Solving for Ux, Initial residual = {ux}, Final residual = 0.0005, No Iterations 2",
        "smoothSolver:  Solving for Uy, Initial residual = 0.03, Final residual = 0.0005, No Iterations 2",
        "smoothSolver:  Solving for Uz, Initial residual = 0.02, Final residual = 0.0005, No Iterations 2",
        f"GAMG:  Solving for p, Initial residual = {p}, Final residual = 0.001, No Iterations 4",
        "GAMG:  Solving for p, Initial residual = 0.05, Final residual = 0.001, No Iterations 4",
        "time step continuity errors : sum local = 1e-05, global = 1e-07, cumulative = 1e-07",
        "smoothSolver:  Solving for omega, Initial residual = 0.004, Final residual = 1e-05, No Iterations 3",
        "smoothSolver:  Solving for k, Initial residual = 0.005, Final residual = 1e-05, No Iterations 3",
        "ExecutionTime = 12.5 s  ClockTime = 13 s",
        "",
        "forces forces_all write:",
        "    Sum of forces",
        f"        Total    : ({-drag} 0.4 -88)",
        f"        Pressure : ({-drag + 10} 0.4 -88)",
        "        Viscous  : (-10 0 0)",
        "    Sum of moments",
        "        Total    : (999 12 0)",
        "",
    ]


def fed(progress, lines):
    said = None
    for line in lines:
        said = progress.feed(line) or said
    return said


def test_the_solve_s_fraction_rises_with_the_iterations():
    progress = Progress(cap=500, direction=(-1, 0, 0))
    assert progress.step("solve", "simpleFoam") == ("solve", "Solving: iteration 0 of 500", 0.35)
    stage, line, fraction = fed(progress, solving(12))
    assert stage == "solve" and line == "Solving: iteration 12 of 500, drag 310 N"
    assert fraction == pytest.approx(0.35 + 0.6 * 12 / 500)
    _, _, later = fed(progress, solving(250))
    assert later == pytest.approx(0.35 + 0.6 * 250 / 500) and later > fraction


def test_the_residuals_are_the_first_of_each_field_at_the_newest_iteration():
    progress = Progress(cap=500, direction=(-1, 0, 0))
    progress.step("solve", "simpleFoam")
    fed(progress, solving(1, ux=0.5) + solving(2, ux=0.01, p=0.2))
    assert progress.residuals == {"U": 0.03, "p": 0.2, "omega": 0.004, "k": 0.005}
    assert progress.iteration == 2


def test_the_moment_s_total_is_not_taken_for_the_force():
    progress = Progress(cap=500, direction=(-1, 0, 0))
    progress.step("solve", "simpleFoam")
    fed(progress, solving(3, drag=200))
    assert progress.drag == pytest.approx(200)


def test_the_mesher_s_phases_move_it_on():
    progress = Progress(cap=500, direction=(-1, 0, 0))
    assert progress.step("mesh", "blockMesh")[2] == pytest.approx(0.05)
    progress.step("mesh", "snappyHexMesh")
    assert progress.feed("Refinement phase") is None  # Where it already is.
    assert progress.feed("Morphing phase") == ("mesh", "Meshing: fitting the cells to the surface", 0.17)
    assert progress.feed("Shrinking and layer addition phase")[1] == "Meshing: adding wall layers"
    assert progress.step("mesh", "checkMesh")[1] == "Checking the mesh"
    progress.feed("    cells:            512340")
    assert progress.cells == 512340


def test_the_layers_table_gives_the_share_with_layers():
    progress = Progress(cap=500, direction=(-1, 0, 0))
    progress.step("mesh", "snappyHexMesh")
    for line in [
        "patch      faces        layers        overall thickness",
        "                          target   mesh     [m]       [%]",
        "-----      -----    -----    ----     ---       ---",
        "part_body  3000     2        2        0.004     90",
        "part_wing  1000     2        1        0.002     45",
        "",
        "Layer mesh : cells:512340",
    ]:
        progress.feed(line)
    assert progress.layers == [("part_body", 3000, 2, 2.0), ("part_wing", 1000, 2, 1.0)]
    assert progress.layers_share() == pytest.approx((3000 + 1000 * 0.5) / 4000)


def test_a_floating_point_exception_is_diverged():
    """As v2512 says it: its stack trace names the handler, and under mpirun the launcher says the signal."""
    for name in ("fpe.log", "fpe.parallel.log"):
        lines = sample(name)
        assert any(diverged(line) for line in lines), name
        code, message = failure(lines, iteration=88)
        assert code == "diverged" and "iteration 88" in message, name


def test_the_banner_every_program_prints_is_no_failure():
    """Each program says at its start that it traps floating point faults: that is no fault."""
    lines = sample("banner.log")
    assert not any(diverged(line) for line in lines)
    assert failure(lines) is None


def test_a_residual_that_is_no_number_is_diverged():
    line = "smoothSolver:  Solving for Ux, Initial residual = nan, Final residual = nan, No Iterations 1000"
    assert diverged(line)
    assert failure([line])[0] == "diverged"
    assert not diverged("smoothSolver:  Solving for Ux, Initial residual = 0.001, Final residual = 1e-05, No Iterations 2")


def test_a_point_outside_the_mesh_is_the_mesh_s_failure():
    lines = ["--> FOAM FATAL ERROR: (openfoam-2606)", "Point (3 3 0.4) is not inside the mesh or on a face or edge.", ""]
    assert failure(lines) == ("mesh", "The point the air starts from is inside a part, or a surface is open.")


def test_a_fatal_error_is_a_crash_with_its_next_line():
    lines = [
        "Create mesh for time = 0",
        "--> FOAM FATAL ERROR: (openfoam-2606)",
        "Cannot find patchField entry for inlet",
        "",
        "    From Foam::GeometricField<...>::readFields()",
        "    in file GeometricField.C at line 211.",
        "FOAM exiting",
    ]
    assert failure(lines) == ("crash", "The solver stopped: Cannot find patchField entry for inlet")


def test_lines_that_say_nothing_are_no_failure():
    assert failure(["Time = 1", "End"]) is None


def test_v2512_s_fatal_error_is_a_crash_with_its_words():
    code, message = failure(sample("fatal.log"))
    assert code == "crash" and message == 'The solver stopped: cannot find file "/tmp/case/system/controlDict"'


def test_mpi_s_words_for_too_few_slots_are_a_crash():
    code, message = failure(sample("slots.log"))
    assert code == "crash" and "There are not enough slots available" in message


def test_check_mesh_s_table_says_the_faces_each_patch_kept():
    progress = Progress(cap=500, direction=(-1, 0, 0))
    progress.step("mesh", "checkMesh")
    for name, kept in (("air", {"inlet": 2024, "outlet": 2024, "sides": 6864, "top": 3588, "bottom": 3588, "part_cube": 32854}),
                       ("inside", {"part_cube": 32776})):
        for line in sample(f"checkMesh.patches.{name}.log"):
            progress.feed(line)
        assert progress.patches == kept, name
