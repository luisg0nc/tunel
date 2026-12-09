"""Running the solver's programs: at nice 10, within a limit, their output to the log and to whoever reads it line by
line.

A program runs in the engine's own process group, which the host made: when the host ends that group at a quit or a
cancelled build, the programs go with it, even if the engine has no time to act. But MPI's launcher may put the
processes it starts in groups of their own, and those a signal to the group does not reach. So the engine takes in
whatever is orphaned below it (Linux's child subreaper), and at a cancel, a limit or a fault it ends every process below
it, found by walking `/proc`, before it does anything else.
"""

import ctypes
import os
import selectors
import signal
import subprocess
import time
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path

NICE = 10
#: `prctl`'s option that makes a process the reaper of what is orphaned below it.
_SET_CHILD_SUBREAPER = 36
#: How long the processes below the engine have to be gone once they were killed. A killed process goes at once, but
#: for one held in the kernel (writing to a disk): a cancel does not wait long for it, since the host's own kill follows.
GONE_S = 1.0


class Cancelled(BaseException):
    """The engine was asked to stop: by the host's SIGTERM, or a SIGINT."""


class TimedOut(Exception):
    def __init__(self, name: str, limit_s: float):
        super().__init__(f"{name} ran past {limit_s:.0f} s")
        self.name, self.limit_s = name, limit_s


_reaping = False


def _reap_orphans() -> None:
    global _reaping
    if _reaping:
        return
    try:
        libc = ctypes.CDLL(None, use_errno=True)
        _reaping = libc.prctl(_SET_CHILD_SUBREAPER, 1, 0, 0, 0) == 0
    except (OSError, AttributeError):
        _reaping = False


def _stop(signum, _frame) -> None:
    raise Cancelled(signal.Signals(signum).name)


def cancel_on_term() -> None:
    """From now on a SIGTERM or a SIGINT ends what runs, and raises `Cancelled` where the engine is."""
    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)


def _below(root: int) -> list[int]:
    """What `root` started, and what those started, as `/proc` has it."""
    children: dict[int, list[int]] = {}
    for entry in os.scandir("/proc"):
        if not entry.name.isdigit():
            continue
        try:
            told = Path(entry.path, "stat").read_text()
        except OSError:
            continue
        parent = int(told.rsplit(")", 1)[1].split()[1])
        children.setdefault(parent, []).append(int(entry.name))
    found = [root]
    for pid in found:
        found.extend(children.get(pid, []))
    return found[1:]


def _alive(pid: int) -> bool:
    try:
        return Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[0] != "Z"
    except OSError:
        return False


def end_all() -> None:
    """Kills every process below the engine, then waits for them to be gone and reaps what is the engine's to reap. A
    dead process is not gone until it is reaped: one whose leader has died while its other threads still go down (as
    MPI's do) shows as dead but cannot be reaped yet, and left so it would fall to the computer's init."""
    deadline = time.monotonic() + GONE_S
    while time.monotonic() < deadline:
        # Listed before any goes: a process whose parent has gone is no longer found under that parent.
        everything = _below(os.getpid())
        below = [pid for pid in everything if _alive(pid)]
        for pid in below:
            try:
                os.kill(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        while True:
            try:
                pid, _ = os.waitpid(-1, os.WNOHANG)
            except ChildProcessError:
                break
            if pid == 0:
                break
        if not everything:
            return
        time.sleep(0.02)


def program(
    argv: Sequence[str],
    *,
    cwd: Path,
    env: Mapping[str, str],
    log: Path,
    timeout_s: float,
    on_line: Callable[[str], None] = lambda _: None,
) -> int:
    """Runs `argv` to its end and answers its exit status. Its output is added to `log` as it comes, and each line of it
    is handed to `on_line`, whose exception ends the program and is raised. Past `timeout_s` it is ended and `TimedOut`
    is raised."""
    _reap_orphans()
    given = dict(env)
    # The engine is run from its source through PYTHONPATH, which is the engine's alone: no program is handed it.
    given.pop("PYTHONPATH", None)
    # The install's environment has the folder its bashrc was sourced in: each program warns of a `PWD` not its own.
    given["PWD"] = str(Path(cwd).resolve())
    name = Path(argv[0]).name
    deadline = time.monotonic() + timeout_s
    with open(log, "ab") as out:
        out.write(f"\n== {' '.join(argv)}\n".encode())
        out.flush()
        child = subprocess.Popen(
            list(argv),
            cwd=cwd,
            env=given,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            preexec_fn=lambda: os.nice(NICE),
        )
        assert child.stdout is not None
        pipe = child.stdout
        os.set_blocking(pipe.fileno(), False)
        waiting = selectors.DefaultSelector()
        waiting.register(pipe, selectors.EVENT_READ)
        rest = b""
        try:
            while True:
                left = deadline - time.monotonic()
                if left <= 0:
                    raise TimedOut(name, timeout_s)
                if not waiting.select(timeout=min(left, 1.0)):
                    continue
                chunk = pipe.read(65536)
                if chunk is None:
                    continue
                if not chunk:
                    break
                out.write(chunk)
                out.flush()
                *lines, rest = (rest + chunk).split(b"\n")
                for line in lines:
                    on_line(line.decode(errors="replace").rstrip("\r"))
            if rest:
                on_line(rest.decode(errors="replace").rstrip("\r"))
            left = max(deadline - time.monotonic(), 0.1)
            try:
                return child.wait(timeout=left)
            except subprocess.TimeoutExpired:
                raise TimedOut(name, timeout_s) from None
        except BaseException:
            end_all()
            raise
        finally:
            waiting.close()
            pipe.close()
            # What it left running below it goes with it.
            if child.returncode is not None:
                end_all()
