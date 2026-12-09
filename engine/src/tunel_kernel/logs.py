"""Reading the programs' output: how far the run is, what the solver says of its residuals and forces, and the words of a
failure."""

import math
import re
from collections.abc import Sequence
from dataclasses import dataclass, field

import numpy as np

from .events import STAGES

#: Where in the whole each program, or each phase of the mesher, starts.
MESH_STARTS = {
    "blockMesh": (0.05, "Meshing: making the background"),
    "surfaceFeatureExtract": (0.06, "Meshing: finding the parts' edges"),
    "decomposePar": (0.07, "Meshing: sharing the work"),
    "snappyHexMesh": (0.08, "Meshing: refining round the parts"),
    "checkMesh": (0.29, "Checking the mesh"),
}
PHASES = (
    ("Refinement phase", 0.08, "Meshing: refining round the parts"),
    ("Morphing phase", 0.17, "Meshing: fitting the cells to the surface"),
    ("layer addition phase", 0.23, "Meshing: adding wall layers"),
)
SOLVE_FROM = STAGES["start"]
SOLVE_TO = STAGES["solve"]

_TIME = re.compile(r"^Time = (\S+)\s*$")
_RESIDUAL = re.compile(r"Solving for (\w+), Initial residual = ([^,\s]+),")
_TOTAL = re.compile(r"^\s*Total\s*:\s*\(([^)]*)\)")
_CELLS = re.compile(r"^\s*cells:\s+(\d+)\s*$")
#: A row of checkMesh's table of the patches that kept faces: its name, faces and points.
_PATCH_ROW = re.compile(r"^\s*([^\s\"]+)\s+(\d+)\s+(\d+)\s")
_LAYER_ROW = re.compile(r"^(\S+)\s+(\d+)\s+(\d+)\s+([-+.\deE]+)\s+([-+.\deE]+)\s+([-+.\deE]+)\s*$")
_NOT_A_NUMBER = re.compile(r"Initial residual = [-+]?(nan|inf)", re.IGNORECASE)
#: A floating point fault: the handler in the program's stack trace, or the launcher's word that a rank died of it. Not
#: the banner's `trapFpe: Floating point exception trapping enabled`, which every program prints at its start.
_FLOATING = re.compile(r"sigFpe::sigHandler|on signal 8 \(Floating point exception\)")
#: A value surfaceFieldValue logs: `    sum(<patch>) of phi = -0.0096`.
_ON_PATCH = re.compile(r"^\s*(\w+)\((\S+)\) of (\S+) = (\S+)\s*$")


@dataclass
class Progress:
    """Fed the programs' lines, says where the run is: `(stage, line, fraction)`."""

    cap: int
    #: The way the air goes, which drag is along.
    direction: Sequence[float]
    stage: str = "surface"
    line: str = "Making the surface"
    fraction: float = 0.0
    iteration: int = 0
    #: The first residual of each field at the newest iteration, the velocity's three as one.
    residuals: dict[str, float] = field(default_factory=dict)
    drag: float | None = None
    cells: int | None = None
    #: Of each patch with layers: its faces, the layers asked for, and the mean it got.
    layers: list[tuple[str, int, int, float]] = field(default_factory=list)
    #: Of a through study, each opening's patch and kind, the air's density and the field of the total pressure: the
    #: drop is worked out from what the solver logs of them.
    through: dict[str, str] | None = None
    density: float = 1.0
    total_field: str = "pTotal"
    _flows: dict[str, float] = field(default_factory=dict)
    _totals: dict[str, float] = field(default_factory=dict)
    _forces_next: bool = False
    _layer_table: int = 0
    #: Of checkMesh's table, the faces each patch kept. It lists only those that kept some.
    patches: dict[str, int] = field(default_factory=dict)
    _patch_table: bool = False

    def now(self) -> tuple[str, str, float]:
        return self.stage, self.line, self.fraction

    def _set(self, stage: str, line: str, fraction: float) -> tuple[str, str, float]:
        self.stage, self.line, self.fraction = stage, line, max(fraction, self.fraction)
        return self.now()

    def step(self, stage: str, name: str) -> tuple[str, str, float]:
        if name in MESH_STARTS:
            fraction, line = MESH_STARTS[name]
            return self._set(stage, line, fraction)
        if stage == "start":
            return self._set(stage, "Starting the flow", SOLVE_FROM - 0.05)
        if stage == "solve":
            return self._set(stage, f"Solving: iteration 0 of {self.cap}", SOLVE_FROM)
        return self._set(stage, self.line, self.fraction)

    def _solving(self) -> tuple[str, str, float]:
        words = f"Solving: iteration {self.iteration} of {self.cap}"
        if self.drag is not None:
            words += f", drag {self.drag:.0f} N"
        elif self.drop is not None:
            words += f", drop {self.drop:.3g} Pa"
        return self._set("solve", words, SOLVE_FROM + (SOLVE_TO - SOLVE_FROM) * min(self.iteration / self.cap, 1))

    def feed(self, line: str) -> tuple[str, str, float] | None:
        """Takes one line; answers where the run is when that moved."""
        if self._layer_table:
            self._layer_table += 1
            if self._layer_table > 3:
                row = _LAYER_ROW.match(line.strip())
                if row:
                    self.layers.append((row.group(1), int(row.group(2)), int(row.group(3)), float(row.group(4))))
                else:
                    self._layer_table = 0
            return None
        if "overall thickness" in line:
            self._layer_table = 1
            return None
        if "Checking patch topology" in line:
            self._patch_table = True
            self.patches = {}
            return None
        if self._patch_table:
            if not line.strip():
                self._patch_table = False
            elif row := _PATCH_ROW.match(line):
                self.patches[row.group(1)] = int(row.group(2))
            return None
        if self.stage == "mesh":
            for words, fraction, said in PHASES:
                if words.lower() in line.lower() and fraction > self.fraction:
                    return self._set("mesh", said, fraction)
            if cells := _CELLS.match(line):
                self.cells = int(cells.group(1))
            return None
        if self.stage != "solve":
            return None
        if time := _TIME.match(line):
            try:
                self.iteration = int(float(time.group(1)))
            except ValueError:
                return None
            self.residuals = {}
            return self._solving()
        if residual := _RESIDUAL.search(line):
            name, value = residual.group(1), residual.group(2)
            try:
                number = float(value)
            except ValueError:
                return None
            key = "U" if name in ("Ux", "Uy", "Uz") else name
            if name in ("Ux", "Uy", "Uz"):
                self.residuals["U"] = max(self.residuals.get("U", 0.0), number)
            else:
                self.residuals.setdefault(key, number)
            return None
        if self.through is not None and (value := _ON_PATCH.match(line)):
            operation, patch, name, number = value.groups()
            try:
                said = float(number)
            except ValueError:
                return None
            if patch not in self.through or not math.isfinite(said):
                return None
            if operation == "sum" and name == "phi":
                self._flows[patch] = said
            elif operation == "areaAverage" and name == self.total_field:
                self._totals[patch] = said
            else:
                return None
            return self._solving() if self.drop is not None else None
        if "Sum of forces" in line:
            self._forces_next = True
            return None
        if "Sum of moments" in line:
            self._forces_next = False
            return None
        if self._forces_next and (total := _TOTAL.match(line)):
            self._forces_next = False
            try:
                force = np.array([float(v) for v in total.group(1).split()])
            except ValueError:
                return None
            if len(force) == 3 and np.isfinite(force).all():
                self.drag = float(force @ np.asarray(self.direction, dtype=float))
                return self._solving()
        return None

    @property
    def drop(self) -> float | None:
        """Of a through study, the inlets' total pressure less the outlets', each weighed by its flow, Pa: once every
        opening has said both."""
        if self.through is None or set(self._flows) != set(self.through) or set(self._totals) != set(self.through):
            return None
        sides = []
        for kind, sign in (("inlet", -1.0), ("outlet", 1.0)):
            # The flux is out of the air: into it at an inlet is the flow the inlet gives.
            names = [p for p, k in self.through.items() if k == kind]
            weights = np.array([max(sign * self._flows[p], 0.0) for p in names])
            if weights.sum() <= 0:
                weights = np.ones(len(names))
            sides.append(float(weights @ np.array([self._totals[p] for p in names]) / weights.sum()))
        return (sides[0] - sides[1]) * self.density

    def layers_share(self) -> float | None:
        """The share of the skin's faces with the layers asked for, as the mesher counted them."""
        faces = sum(row[1] for row in self.layers)
        if not faces:
            return None
        got = sum(faces_ * min(mean / asked, 1.0) for _, faces_, asked, mean in self.layers if asked > 0)
        return got / faces


def diverged(line: str) -> bool:
    """Whether the line says the solve has run away: a residual that is no number, or a floating point fault."""
    return bool(_NOT_A_NUMBER.search(line) or _FLOATING.search(line))


def _fatal_words(lines: Sequence[str], at: int) -> str:
    words = []
    for line in lines[at + 1 :]:
        text = line.strip()
        if not text:
            if words:
                break
            continue
        if text.startswith(("From ", "in file", "FOAM ")) or text.startswith("-->"):
            break
        words.append(text)
        if len(words) == 2:
            break
    return " ".join(words)


def failure(lines: Sequence[str], iteration: int | None = None) -> tuple[str, str] | None:
    """The code and the words of what went wrong in a program's last lines, or None where they say nothing of it."""
    for line in lines:
        if diverged(line):
            at = f" at iteration {iteration}" if iteration else ""
            return "diverged", f"The solve diverged{at}: {line.strip()}"
    for line in lines:
        if "is not inside the mesh" in line:
            return "mesh", "The point the air starts from is inside a part, or a surface is open."
    for i, line in enumerate(lines):
        if "FOAM FATAL ERROR" in line or "FOAM FATAL IO ERROR" in line:
            said = _fatal_words(lines, i)
            return "crash", f"The solver stopped: {said}" if said else "The solver stopped with a fatal error."
    for line in lines:
        if "not enough slots available" in line:
            return "crash", f"MPI could not start the solver's processes: {line.strip()}"
    return None


def last_words(lines: Sequence[str]) -> str:
    said = [line.strip() for line in lines if line.strip()]
    return said[-1] if said else ""


def finite(values: dict[str, float]) -> bool:
    return all(math.isfinite(v) for v in values.values())
