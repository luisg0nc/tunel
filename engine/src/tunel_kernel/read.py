"""Reading what the solver wrote: the forces, the skin's fields as legacy ASCII VTK, and y+. Standard library and numpy
alone. A column is found by its name in the file's header, never by its place."""

import re
from pathlib import Path

import numpy as np

_NUMBER = re.compile(r"^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$")


def _times(folder: Path) -> list[Path]:
    """The time folders of a function object's output, earliest first."""
    found = []
    for path in Path(folder).iterdir() if Path(folder).is_dir() else []:
        if path.is_dir() and _NUMBER.match(path.name):
            found.append((float(path.name), path))
    return [path for _, path in sorted(found)]


def _table(path: Path) -> tuple[list[str], list[list[str]]]:
    """A file of the solver's columns: the names of its last header line that starts with `# Time`, and its rows, with
    the brackets of vectors taken out."""
    names: list[str] = []
    rows: list[list[str]] = []
    for line in path.read_text(errors="replace").splitlines():
        if line.startswith("#"):
            words = line[1:].replace("(", " ").replace(")", " ").split()
            if words and words[0] == "Time":
                names = words
            continue
        words = line.replace("(", " ").replace(")", " ").split()
        if words:
            rows.append(words)
    return names, rows


def _file(time: Path, base: str) -> Path | None:
    for candidate in (time / f"{base}.dat", time / base):
        if candidate.is_file():
            return candidate
    return None


def _vectors(names: list[str], rows: list[list[str]], what: str) -> np.ndarray:
    """The total of a force or moment file, by its columns' names: `total_x` and the rest, else pressure plus viscous."""
    place = {name: i for i, name in enumerate(names)}

    def columns(prefix: str) -> np.ndarray | None:
        wanted = [f"{prefix}_{axis}" for axis in "xyz"]
        if not all(name in place for name in wanted):
            return None
        return np.array([[float(row[place[name]]) for name in wanted] for row in rows], dtype=float).reshape(-1, 3)

    total = columns("total")
    if total is None:
        parts = [columns("pressure"), columns("viscous")]
        if any(part is None for part in parts):
            raise ValueError(f"the {what} file has no columns named total_x, total_y and total_z")
        total = parts[0] + parts[1]
    return total


def forces(folder: Path) -> dict[str, np.ndarray]:
    """What a `forces` function object wrote, all its time folders in order: `iterations`, and `force` and `moment` (N
    and N m, each row the total at an iteration)."""
    iterations: list[np.ndarray] = []
    force: list[np.ndarray] = []
    moment: list[np.ndarray] = []
    for time in _times(folder):
        force_file, moment_file = _file(time, "force"), _file(time, "moment")
        if force_file is None:
            continue
        names, rows = _table(force_file)
        if "Time" not in names:
            raise ValueError(f"{force_file} has no header naming its columns")
        rows = [row for row in rows if len(row) == len(names)]
        iterations.append(np.array([float(row[names.index("Time")]) for row in rows]))
        force.append(_vectors(names, rows, "force"))
        if moment_file is not None:
            m_names, m_rows = _table(moment_file)
            m_rows = [row for row in m_rows if len(row) == len(m_names)][: len(rows)]
            moment.append(_vectors(m_names, m_rows, "moment"))
        else:
            moment.append(np.zeros((len(rows), 3)))
    if not force:
        raise ValueError(f"no force file under {folder}")
    found = {"iterations": np.concatenate(iterations), "force": np.concatenate(force), "moment": np.concatenate(moment)}
    if len(found["moment"]) != len(found["force"]):
        found["moment"] = np.zeros_like(found["force"])
    return found


def _tokens(text: str):
    for line in text.splitlines():
        yield from line.split()


def vtk_surface(path: Path) -> tuple[np.ndarray, np.ndarray, dict[str, np.ndarray]]:
    """A legacy ASCII VTK file of POLYDATA: its points, its polygons as triangles (a fan of each), and its fields. A
    field of the cells is given for each triangle; a field of the points for each point."""
    lines = Path(path).read_text(errors="replace").splitlines()
    if len(lines) < 4 or not lines[0].startswith("# vtk DataFile") or lines[2].strip().upper() != "ASCII":
        raise ValueError(f"{path} is not a legacy ASCII VTK file")
    if "POLYDATA" not in lines[3].upper():
        raise ValueError(f"{path} is not POLYDATA")
    words = list(_tokens("\n".join(lines[4:])))
    at = 0
    points = np.empty((0, 3))
    polygons: list[list[int]] = []
    fields: dict[str, np.ndarray] = {}
    #: Whose each field is: the cells' or the points'.
    whose: dict[str, str] = {}
    where = None
    count = 0

    def take(n: int) -> list[str]:
        nonlocal at
        if at + n > len(words):
            raise ValueError(f"{path} ends early")
        chunk = words[at : at + n]
        at += n
        return chunk

    while at < len(words):
        key = words[at].upper()
        at += 1
        if key == "POINTS":
            n, _ = int(words[at]), words[at + 1]
            at += 2
            points = np.array(take(3 * n), dtype=float).reshape(n, 3)
        elif key == "POLYGONS":
            n, size = int(words[at]), int(words[at + 1])
            at += 2
            if at < len(words) and words[at].upper() == "OFFSETS":
                # The newer layout: offsets, then the connectivity.
                at += 2
                offsets = [int(v) for v in take(n)]
                if words[at].upper() == "CONNECTIVITY":
                    at += 2
                links = [int(v) for v in take(size)]
                polygons = [links[offsets[i] : offsets[i + 1]] for i in range(n - 1)]
            else:
                values = [int(v) for v in take(size)]
                i = 0
                while i < len(values):
                    polygons.append(values[i + 1 : i + 1 + values[i]])
                    i += 1 + values[i]
        elif key in ("CELL_DATA", "POINT_DATA"):
            where = "cell" if key == "CELL_DATA" else "point"
            count = int(words[at])
            at += 1
        elif key in ("FIELD", "SCALARS", "VECTORS", "NORMALS") and where is None:
            raise ValueError(f"{path} has a field before saying whose it is")
        elif key == "FIELD":
            arrays = int(words[at + 1])
            at += 2
            for _ in range(arrays):
                name, parts, tuples = words[at], int(words[at + 1]), int(words[at + 2])
                at += 4
                values = np.array(take(parts * tuples), dtype=float)
                fields[name] = values.reshape(tuples, parts) if parts > 1 else values
                whose[name] = where or ""
        elif key == "SCALARS":
            name = words[at]
            at += 2
            parts = 1
            if at < len(words) and words[at].isdigit():
                parts = int(words[at])
                at += 1
            if at < len(words) and words[at].upper() == "LOOKUP_TABLE":
                at += 2
            values = np.array(take(parts * count), dtype=float)
            fields[name] = values.reshape(count, parts) if parts > 1 else values
            whose[name] = where or ""
        elif key in ("VECTORS", "NORMALS"):
            name = words[at]
            at += 2
            fields[name] = np.array(take(3 * count), dtype=float).reshape(count, 3)
            whose[name] = where or ""
        elif key == "METADATA":
            # Information on the arrays, which ends at a blank line: not needed here.
            while at < len(words) and words[at].upper() not in ("CELL_DATA", "POINT_DATA", "FIELD", "SCALARS", "VECTORS"):
                at += 1

    triangles: list[list[int]] = []
    of_cell: list[int] = []
    for cell, polygon in enumerate(polygons):
        for i in range(1, len(polygon) - 1):
            triangles.append([polygon[0], polygon[i], polygon[i + 1]])
            of_cell.append(cell)
    triangles_ = np.array(triangles, dtype=np.int64).reshape(-1, 3)
    mapped = np.array(of_cell, dtype=np.int64)
    for name, values in list(fields.items()):
        if whose[name] == "cell":
            if len(values) != len(polygons):
                raise ValueError(f"{path}: {name} has {len(values)} values for {len(polygons)} cells")
            fields[name] = values[mapped]
        elif len(values) != len(points):
            raise ValueError(f"{path}: {name} has {len(values)} values for {len(points)} points")
    return points, triangles_, fields


def yplus(folder: Path, patches: re.Pattern[str]) -> dict[str, float] | None:
    """The least, mean and most y+ over the patches that match, at the newest time the `yPlus` function object wrote."""
    times = _times(folder)
    for time in reversed(times):
        found = _file(time, "yPlus")
        if found is None:
            continue
        names, rows = _table(found)
        if not {"Time", "patch", "min", "max", "average"} <= set(names):
            return None
        place = {name: i for i, name in enumerate(names)}
        rows = [row for row in rows if len(row) == len(names) and patches.fullmatch(row[place["patch"]])]
        if not rows:
            return None
        newest = max(float(row[place["Time"]]) for row in rows)
        rows = [row for row in rows if float(row[place["Time"]]) == newest]
        least = min(float(row[place["min"]]) for row in rows)
        most = max(float(row[place["max"]]) for row in rows)
        mean = sum(float(row[place["average"]]) for row in rows) / len(rows)
        return {"min": least, "mean": mean, "max": most}
    return None
