import os
import signal
import subprocess
import sys
import textwrap
import time
from pathlib import Path

import pytest

from tunel_kernel import run

#: A program that starts a grandchild in a session of its own, as MPI's launcher may, an orphan whose parent has gone,
#: and a grandchild of its own, writes their numbers, then waits.
FAMILY = textwrap.dedent(
    """\
    setsid sleep 300 &
    echo $! > pids.new
    ( setsid sleep 300 & echo $! >> pids.new )
    sleep 300 &
    echo $! >> pids.new
    echo $$ >> pids.new
    mv pids.new pids
    echo started
    wait
    """
)


def alive(pid: int) -> bool:
    try:
        return Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[0] != "Z"
    except OSError:
        return False


def pids_of(folder: Path, deadline_s: float = 10) -> list[int]:
    end = time.monotonic() + deadline_s
    while time.monotonic() < end:
        if (folder / "pids").is_file():
            return [int(line) for line in (folder / "pids").read_text().split()]
        time.sleep(0.02)
    raise AssertionError("the family did not start")


def gone_within(pids: list[int], seconds: float) -> bool:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if not any(alive(pid) for pid in pids):
            return True
        time.sleep(0.05)
    return False


def cleanup(pids: list[int]) -> None:
    """Only what this test started."""
    for pid in pids:
        if alive(pid):
            os.kill(pid, signal.SIGKILL)


def an_engine(folder: Path, timeout_s: float) -> subprocess.Popen:
    """An engine that runs the family, as a process of its own in a group of its own."""
    (folder / "family.sh").write_text(FAMILY)
    script = folder / "engine.py"
    script.write_text(
        textwrap.dedent(
            f"""\
            import os, sys
            from pathlib import Path
            from tunel_kernel import run
            run.cancel_on_term()
            folder = Path({str(folder)!r})
            try:
                run.program(["sh", "family.sh"], cwd=folder, env=dict(os.environ), log=folder / "run.log", timeout_s={timeout_s})
            except run.Cancelled:
                print("cancelled", flush=True)
                raise SystemExit(143)
            except run.TimedOut:
                print("timed out", flush=True)
                raise SystemExit(2)
            """
        )
    )
    return subprocess.Popen([sys.executable, str(script)], cwd=folder, stdout=subprocess.PIPE, text=True, start_new_session=True)


def test_sigterm_to_the_engine_ends_the_program_and_all_below_it(tmp_path):
    engine = an_engine(tmp_path, timeout_s=300)
    pids = pids_of(tmp_path)
    try:
        os.kill(engine.pid, signal.SIGTERM)  # To the engine alone, not to its group.
        assert gone_within(pids, 2), [pid for pid in pids if alive(pid)]
        assert engine.wait(timeout=5) == 143
        assert engine.stdout.read().strip() == "cancelled"
    finally:
        cleanup(pids + [engine.pid])


def test_a_timeout_ends_them_the_same(tmp_path):
    engine = an_engine(tmp_path, timeout_s=1.5)
    pids = pids_of(tmp_path)
    try:
        assert engine.wait(timeout=10) == 2
        assert gone_within(pids, 2), [pid for pid in pids if alive(pid)]
    finally:
        cleanup(pids + [engine.pid])


def test_lines_go_to_the_log_and_to_the_reader(tmp_path):
    log = tmp_path / "run.log"
    seen: list[str] = []
    code = run.program(
        ["sh", "-c", "echo one; echo two >&2; printf three; exit 3"], cwd=tmp_path, env=dict(os.environ), log=log, timeout_s=30, on_line=seen.append
    )
    assert code == 3
    assert seen == ["one", "two", "three"]
    assert log.read_text().endswith("one\ntwo\nthree")


def test_the_reader_s_exception_ends_the_program(tmp_path):
    def stop(line: str) -> None:
        if line == "go":
            raise ValueError("enough")

    started = time.monotonic()
    with pytest.raises(ValueError):
        run.program(["sh", "-c", "echo go; exec sleep 300"], cwd=tmp_path, env=dict(os.environ), log=tmp_path / "log", timeout_s=60, on_line=stop)
    assert time.monotonic() - started < 10


def test_a_program_is_not_handed_the_engine_s_python_path(tmp_path):
    seen: list[str] = []
    run.program(["sh", "-c", 'echo "[$PYTHONPATH]"'], cwd=tmp_path, env={**os.environ, "PYTHONPATH": "/x"}, log=tmp_path / "log", timeout_s=30, on_line=seen.append)
    assert seen == ["[]"]


def test_a_program_is_told_the_folder_it_runs_in(tmp_path):
    """The install's environment has the `PWD` its bashrc was sourced in, and each of its programs warns that `PWD` is
    not its folder when it is handed that one."""
    seen: list[str] = []
    run.program(["printenv", "PWD"], cwd=tmp_path, env={**os.environ, "PWD": "/elsewhere"}, log=tmp_path / "log", timeout_s=30, on_line=seen.append)
    assert seen == [str(tmp_path)]


def test_it_runs_at_nice_10(tmp_path):
    seen: list[str] = []
    run.program(["sh", "-c", "cut -d' ' -f19 /proc/self/stat"], cwd=tmp_path, env=dict(os.environ), log=tmp_path / "log", timeout_s=30, on_line=seen.append)
    assert int(seen[0]) >= run.NICE


def test_it_waits_until_no_process_is_left_below_it_not_even_one_dead(monkeypatch):
    """As a real cancel of `simpleFoam` under mpirun went: killed, every process shows as dead (`Z`), but a dead leader
    whose other threads are still going down cannot be reaped yet. Returning then left them to the computer's init."""
    below = {701: "R", 702: "R", 703: "R"}
    #: What each pass's `waitpid` can take: none at first, one on the second pass, the other two only on the third.
    ready = [[], [701], [702, 703]]
    passes = []

    def fake_below(root):
        return list(below)

    def fake_kill(pid, sig):
        below[pid] = "Z"

    waiting: list[int] = []

    def fake_waitpid(pid, options):
        if not below:
            raise ChildProcessError
        if not waiting:
            return 0, 0
        taken = waiting.pop(0)
        del below[taken]
        return taken, 0

    def fake_sleep(seconds):
        passes.append(seconds)
        waiting.extend(ready[min(len(passes), len(ready) - 1)])

    monkeypatch.setattr(run, "_below", fake_below)
    monkeypatch.setattr(run, "_alive", lambda pid: below.get(pid) == "R")
    monkeypatch.setattr(run.os, "kill", fake_kill)
    monkeypatch.setattr(run.os, "waitpid", fake_waitpid)
    monkeypatch.setattr(run.time, "sleep", fake_sleep)
    run.end_all()
    assert below == {}
