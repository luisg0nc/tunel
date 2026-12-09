"""Finding the solver's install and reading its environment, behind one seam for each flavour.

An install is a folder with ``etc/bashrc``. Its environment is read once, by sourcing that file in `bash`, and handed
to each of its programs. ESI's (openfoam.com) says `FOAM_API`; the Foundation's (openfoam.org) does not.
"""

import glob
import os
import shutil
import subprocess
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

#: The oldest ESI version whose case files are those `case` writes.
LOWEST_API = 2406
SOURCE_S = 30
#: Where an install is looked for after the job's folder and the two variables, newest first within each.
KNOWN = ("/usr/lib/openfoam/openfoam*", "/opt/OpenFOAM/OpenFOAM-v*", "/opt/openfoam*", "~/OpenFOAM/OpenFOAM-v*")
#: The programs a solve runs.
PROGRAMS = ("blockMesh", "surfaceFeatureExtract", "decomposePar", "snappyHexMesh", "checkMesh", "potentialFoam", "simpleFoam")


@dataclass(frozen=True, eq=False)
class Solver:
    flavour: str
    version: str
    #: ESI's `FOAM_API`, such as 2606; None for the Foundation's.
    api: int | None
    dir: Path
    env: Mapping[str, str] = field(repr=False)
    mpi: bool
    usable: bool
    #: Why it cannot be run, in a sentence; None when it can.
    why: str | None

    def told(self) -> dict[str, Any]:
        """What `versions` says of it."""
        return {
            "found": True,
            "flavour": self.flavour,
            "version": self.version,
            "api": self.api,
            "dir": str(self.dir),
            "mpi": self.mpi,
            "usable": self.usable,
            "why": self.why,
        }


def _clean(environ: Mapping[str, str]) -> dict[str, str]:
    """The environment a bashrc is sourced in: none of another install's variables, and not the engine's own path."""
    return {k: v for k, v in environ.items() if not k.startswith(("FOAM_", "WM_")) and k not in ("PYTHONPATH", "BASH_ENV", "ENV")}


def _sourced(folder: Path, environ: Mapping[str, str]) -> dict[str, str] | None:
    """The environment after sourcing the install's bashrc. Its exit status says nothing: many end on a test that
    failed. None where bash cannot run it. It is sourced with no arguments: ESI's hands its own on to its setup, which
    takes each as a setting or a file to read, and `.` with none gives it the shell's, which would be its own path."""
    try:
        done = subprocess.run(
            ["bash", "--noprofile", "--norc", "-c", 'f=$1; shift; . "$f" >/dev/null 2>&1; env -0', "bash", str(folder / "etc" / "bashrc")],
            cwd=folder,
            env=_clean(environ),
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=SOURCE_S,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    pairs = (entry.split("=", 1) for entry in done.stdout.decode(errors="replace").split("\0") if "=" in entry)
    return {key: value for key, value in pairs}


def _api(text: str | None) -> int | None:
    try:
        return int(text) if text else None
    except ValueError:
        return None


def solver_at(folder: Path, environ: Mapping[str, str]) -> Solver | None:
    """The install in `folder`, or None where there is none."""
    if not (folder / "etc" / "bashrc").is_file():
        return None
    env = _sourced(folder, environ)
    if env is None:
        return None
    api = _api(env.get("FOAM_API"))
    version = env.get("WM_PROJECT_VERSION", "")
    if api is None and not version:
        return None
    flavour = "esi" if api is not None else "foundation"
    path = env.get("PATH", "")
    mpi = shutil.which("mpirun", path=path) is not None and env.get("FOAM_MPI", "") != "dummy"
    missing = [name for name in PROGRAMS if shutil.which(name, path=path) is None]
    why = None
    if flavour == "foundation":
        why = f"This is the OpenFOAM Foundation's version {version}, which tunel does not run yet."
    elif api < LOWEST_API:
        why = f"This is OpenFOAM {version or api}, older than v{LOWEST_API}, the oldest tunel runs."
    elif missing:
        why = f"The install has no {', '.join(missing)}: it may not be built whole."
    elif not mpi:
        why = "The install has no MPI to run in parallel: mpirun was not found."
    return Solver(flavour, version or f"v{api}", api, folder, env, mpi, why is None, why)


def candidates(solver_dir: str | None, environ: Mapping[str, str], known: Sequence[str] = KNOWN) -> list[Path]:
    """The folders an install is looked for in, in order, each once."""
    found: list[Path] = []
    named = [solver_dir, environ.get("TUNEL_OPENFOAM"), environ.get("WM_PROJECT_DIR")]
    home = environ.get("HOME")
    for pattern in known:
        if pattern.startswith("~"):
            if not home:
                continue
            pattern = home + pattern[1:]
        named.extend(sorted(glob.glob(pattern), reverse=True))
    for name in named:
        if name and (path := Path(name)) not in found:
            found.append(path)
    return found


def find(solver_dir: str | None, environ: Mapping[str, str] | None = None, known: Sequence[str] = KNOWN) -> Solver | None:
    """The first install that can be run, in the order of `candidates`; else the first found, which says why it cannot
    be; else None."""
    environ = os.environ if environ is None else environ
    first = None
    for folder in candidates(solver_dir, environ, known):
        solver = solver_at(folder, environ)
        if solver is None:
            continue
        if solver.usable:
            return solver
        first = first or solver
    return first
