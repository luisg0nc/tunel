"""The run protocol: ``python -m tunel_kernel <op> [args]``, one process for each op. The README says it."""

import sys
from pathlib import Path
from typing import Any

from . import ENGINE, PROTOCOL, VERSION, events
from .events import EngineError, emit, failed
from .job import Job, read

USAGE = "usage: python -m tunel_kernel ping | versions | solve --job <file> --out <dir>"


def solve(job: Job, out: Path) -> dict[str, Any]:
    raise NotImplementedError("the solve is not built yet")


def _solve_op(args: list[str]) -> int:
    options = dict(zip(args[::2], args[1::2]))
    if len(args) != 4 or set(options) != {"--job", "--out"}:
        failed("job", USAGE, "surface")
        return 1
    try:
        job = read(Path(options["--job"]))
        out = Path(options["--out"]).resolve()
        out.mkdir(parents=True, exist_ok=True)
        emit({"ok": True, "result": solve(job, out)})
        return 0
    except EngineError as error:
        failed(error.code, error.message, error.at)
    except Exception as error:  # A fault of the engine's own still ends in a line the toolkit can read.
        print(repr(error), file=sys.stderr)
        failed("crash", f"tunel's engine failed: {error!r}", events.current)
    return 1


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    op, rest = (args[0], args[1:]) if args else (None, [])
    if op == "ping" and not rest:
        emit({"ok": True, "engine": ENGINE, "version": VERSION, "protocol": PROTOCOL})
    elif op == "solve":
        return _solve_op(rest)
    else:
        failed("job", USAGE, "surface")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
