"""Reading a through study: each opening's flow and pressures, the drop, the split, the back flow and the trust word."""

import numpy as np
import pytest

from tunel_kernel import read, results
from tunel_kernel.events import EngineError
from tunel_kernel.logs import Progress
from tunel_kernel.results import Opening

LOW = {"p": 5e-5, "U": 2e-5, "k": 1e-5, "omega": 1e-5}


def field_value_file(folder, columns, rows):
    """A file as surfaceFieldValue writes it: its header lines, the columns' names after `Time`, a row an iteration."""
    folder.mkdir(parents=True)
    head = "# Region type : patch air_opening_in\n# Faces       : 2\n# Area        : 0.0016\n# Scale factor: 1\n"
    head += "# Time        \t" + "\t".join(columns) + "\n"
    (folder / "surfaceFieldValue.dat").write_text(head + "".join("\t".join(f"{v:g}" for v in row) + "\n" for row in rows))


def test_a_surface_field_value_file_is_read_by_its_columns_names(tmp_path):
    field_value_file(tmp_path / "flow_0" / "0", ["sum(phi)"], [(1, -0.009), (2, -0.0095), (3, -0.0096)])
    found = read.series(tmp_path / "flow_0")
    assert list(found) == ["Time", "sum(phi)"]
    assert found["Time"].tolist() == [1, 2, 3] and found["sum(phi)"].tolist() == [-0.009, -0.0095, -0.0096]


def test_two_columns_and_a_restart_s_time_folder_follow_on(tmp_path):
    field_value_file(tmp_path / "pressure_0" / "0", ["areaAverage(p)", "areaAverage(pTotal)"], [(1, 30, 50), (2, 31, 51)])
    field_value_file(tmp_path / "pressure_0" / "2", ["areaAverage(p)", "areaAverage(pTotal)"], [(3, 32, 52)])
    found = read.series(tmp_path / "pressure_0")
    assert found["areaAverage(pTotal)"].tolist() == [50, 51, 52] and found["Time"].tolist() == [1, 2, 3]


def test_no_file_is_an_error(tmp_path):
    with pytest.raises(ValueError):
        read.series(tmp_path / "flow_9")


def tee(back=0.0, left=0.00499, right=0.00461, inflow=0.0096):
    """A T: in by 0.0096 m3/s at 63.2 Pa total, out at 0.52 and 0.48 of it."""
    return [
        Opening("in", "inlet", 1600, inflow, 41.2, 63.2, 0.0),
        Opening("left", "outlet", 1600, left, 0.0, 4.5, back),
        Opening("right", "outlet", 1600, right, 0.0, 4.1, 0.0),
    ]


def test_the_drop_and_the_split_of_a_tee_by_hand():
    found = results.through_numbers(tee())
    outlets_total = (0.00499 * 4.5 + 0.00461 * 4.1) / (0.00499 + 0.00461)
    assert found["drop_pa"] == pytest.approx(63.2 - outlets_total)
    assert found["split"] == {"left": pytest.approx(0.00499 / 0.0096), "right": pytest.approx(0.00461 / 0.0096)}


def test_the_drop_over_the_iterations_is_worked_out_the_same_way():
    flows = {"in": np.array([0.01, 0.0096]), "left": np.array([0.005, 0.00499]), "right": np.array([0.005, 0.00461])}
    totals = {"in": np.array([60.0, 63.2]), "left": np.array([4.0, 4.5]), "right": np.array([4.0, 4.1])}
    kinds = {"in": "inlet", "left": "outlet", "right": "outlet"}
    series = results.drop_series(flows, totals, kinds)
    assert series.tolist() == pytest.approx([56.0, results.through_numbers(tee())["drop_pa"]])


def drops(n=100):
    return [58.7] * n


def test_settled_by_the_drop_s_residuals_and_spread():
    assert results.through_settled(LOW, drops(), tee()) == ("settled", 0.0)


def test_an_outlet_with_a_fifth_of_its_area_turned_back_is_at_best_nearly():
    word, _ = results.through_settled(LOW, drops(), tee(back=0.2))
    assert word == "nearly"
    assert results.through_settled(LOW, drops(), tee(back=0.05))[0] == "settled"


def test_flows_in_and_out_that_differ_by_3_percent_are_at_best_nearly():
    word, _ = results.through_settled(LOW, drops(), tee(left=0.00499 * 0.97 - 0.00461 * 0.03, right=0.00461))
    assert word == "nearly"
    assert results.through_settled(LOW, drops(), tee(left=0.00499 * 0.995))[0] == "settled"


def test_not_settled_stays_not_settled():
    moving = [58.7] * 80 + [58.7 + 10 * (i % 2) for i in range(20)]
    assert results.through_settled(LOW, moving, tee(back=0.2))[0] == "not settled"


def test_no_air_through_any_opening_is_openings_in_words():
    still = [Opening(o.name, o.kind, o.area_mm2, 0.0, 0.0, 0.0, 0.0) for o in tee()]
    with pytest.raises(EngineError) as error:
        results.hold_flow(still)
    assert (error.value.code, error.value.at) == ("openings", "read")
    assert error.value.message == "No air went through: an opening may be closed off or not named."
    results.hold_flow(tee())


def test_the_share_of_an_opening_where_the_air_goes_the_other_way():
    # Four triangles of one size, of an outlet at x = 0.2 m facing +x, the first turned back.
    points = np.array([[0.2, 0, 0], [0.2, 0.02, 0], [0.2, 0, 0.02], [0.2, 0.02, 0.02], [0.2, 0.04, 0], [0.2, 0.04, 0.02]])
    triangles = np.array([[0, 1, 2], [1, 3, 2], [1, 4, 3], [4, 5, 3]])
    U = np.array([[-1.0, 0, 0], [2.0, 0, 0], [2.0, 0, 0], [2.0, 0, 0]])
    assert results.back_share(points, triangles, U, np.array([1.0, 0, 0]), "outlet") == pytest.approx(0.25)
    # At an inlet the other way is out.
    assert results.back_share(points, triangles, U, np.array([1.0, 0, 0]), "inlet") == pytest.approx(0.75)
    # Values at the points are taken at each triangle's middle.
    at_points = np.array([[1.0, 0, 0]] * 6)
    assert results.back_share(points, triangles, at_points, np.array([1.0, 0, 0]), "outlet") == 0.0


def test_the_progress_line_says_the_drop_as_it_goes():
    progress = Progress(cap=500, direction=(1, 0, 0), through={"air_opening_in": "inlet", "air_opening_out": "outlet"}, density=1.225)
    progress.step("solve", "simpleFoam")
    for line in [
        "Time = 7",
        "surfaceFieldValue flow_0 write:",
        "    total faces   = 2",
        "    sum(air_opening_in) of phi = -0.0096",
        "surfaceFieldValue pressure_0 write:",
        "    areaAverage(air_opening_in) of p = 33.6",
        "    areaAverage(air_opening_in) of pTotal = 51.6",
        "    sum(air_opening_out) of phi = 0.0096",
        "    areaAverage(air_opening_out) of p = 0",
    ]:
        said = progress.feed(line) or None
    said = progress.feed("    areaAverage(air_opening_out) of pTotal = 3.6")
    assert progress.drop == pytest.approx((51.6 - 3.6) * 1.225)
    assert said[1] == "Solving: iteration 7 of 500, drop 58.8 Pa"
    assert progress.drag is None
