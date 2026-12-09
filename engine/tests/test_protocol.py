import json
import subprocess
import sys

import pytest

from conftest import a_job
from tunel_kernel import __main__ as engine
from tunel_kernel import events
from tunel_kernel import run as programs


def run(*args, cwd=None, env=None):
    done = subprocess.run([sys.executable, "-m", "tunel_kernel", *args], capture_output=True, text=True, cwd=cwd, env=env, timeout=120)
    return done.returncode, [json.loads(line) for line in done.stdout.splitlines()]


def test_ping():
    assert run("ping") == (0, [{"ok": True, "engine": "tunel_kernel", "version": "1.0.0", "protocol": 1}])


@pytest.mark.parametrize("args", [[], ["fly"], ["ping", "now"], ["solve"], ["solve", "--job", "x"], ["solve", "--job", "x", "--in", "y"]])
def test_an_op_that_is_none(args):
    code, lines = run(*args)
    assert code == 1
    assert lines[-1]["ok"] is False and lines[-1]["code"] == "job" and "usage" in lines[-1]["message"]


def test_a_broken_job_ends_with_why(tmp_path):
    (tmp_path / "job.json").write_text(json.dumps(a_job(mesh="huge")))
    code, lines = run("solve", "--job", str(tmp_path / "job.json"), "--out", str(tmp_path / "out"))
    assert code == 1
    assert lines[-1]["ok"] is False
    assert set(lines[-1]) == {"ok", "code", "message", "at"}
    assert (lines[-1]["code"], lines[-1]["at"]) == ("job", "surface")
    assert "mesh" in lines[-1]["message"]


def test_too_fast_ends_with_mach(tmp_path):
    (tmp_path / "job.json").write_text(json.dumps(a_job(wind={"speed_ms": 150, "direction": [-1, 0, 0], "ahead": [1, 0, 0]})))
    code, lines = run("solve", "--job", str(tmp_path / "job.json"), "--out", str(tmp_path / "out"))
    assert code == 1 and lines[-1]["code"] == "mach"


def test_a_fault_of_the_engine_s_own_still_ends_in_a_line(monkeypatch, capsys, tmp_path, write_job):
    def broken(*_):
        raise KeyError("oops")

    monkeypatch.setattr(engine, "solve", broken)
    assert engine.main(["solve", "--job", str(write_job(a_job())), "--out", str(tmp_path / "out")]) == 1
    last = json.loads(capsys.readouterr().out.splitlines()[-1])
    assert last["ok"] is False and last["code"] == "crash" and "oops" in last["message"]


def test_a_cancel_ends_cancelled_never_crash(monkeypatch, capsys, tmp_path, write_job):
    def cancelled(*_):
        raise programs.Cancelled()

    monkeypatch.setattr(engine, "solve", cancelled)
    monkeypatch.setattr(events, "current", "solve")
    assert engine.main(["solve", "--job", str(write_job(a_job())), "--out", str(tmp_path / "out")]) == 143
    last = json.loads(capsys.readouterr().out.splitlines()[-1])
    assert last == {"ok": False, "code": "cancelled", "message": "The solve was cancelled.", "at": "solve"}


def _alive(pid):
    try:
        with open(f"/proc/{pid}/stat") as stat:
            return stat.read().rsplit(")", 1)[1].split()[0] != "Z"
    except OSError:
        return False


@pytest.mark.gmsh
def test_a_cancel_mid_run_ends_the_programs_and_the_case_well_inside_the_host_s_wait(tmp_path):
    """The host sends SIGTERM, and kills the group 2 s later. The engine ends its programs, then deletes the case, then
    says `cancelled`, well before."""
    import os
    import signal
    import time

    from conftest import IDENTITY
    from test_flavour import ESI, an_install
    from tunel_kernel import surface

    install = an_install(tmp_path / "solver", exports=ESI)
    pids = tmp_path / "pids"
    # A mesher that runs long, with a program of its own under it.
    (install / "bin" / "blockMesh").write_text(f'#!/bin/sh\necho $$ >> "{pids}"\nsleep 60 &\necho $! >> "{pids}"\nwait\n')
    (tmp_path / "make.geo").write_text('SetFactory("OpenCASCADE");\nBox(1) = {0, 0, 0, 100, 100, 100};\nSave "cube.step";\n')
    subprocess.run(surface.gmsh_command("make.geo", "-0", "-nopopup"), cwd=tmp_path, check=True, capture_output=True, timeout=60)
    work = tmp_path / "work"
    job = a_job(items=[{"id": "cube", "step": str(tmp_path / "cube.step"), "matrix": IDENTITY}], threads=1, solver_dir=str(install), work_dir=str(work))
    (tmp_path / "job.json").write_text(json.dumps(job))
    command = [sys.executable, "-m", "tunel_kernel", "solve", "--job", str(tmp_path / "job.json"), "--out", str(tmp_path / "out")]
    engine_run = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, start_new_session=True)
    try:
        deadline = time.monotonic() + 60
        while not (pids.exists() and len(pids.read_text().split()) == 2):
            assert engine_run.poll() is None, "the engine ended before its mesher started"
            assert time.monotonic() < deadline, "the mesher never started"
            time.sleep(0.02)
        assert len(list(work.iterdir())) == 1
        sent = time.monotonic()
        engine_run.send_signal(signal.SIGTERM)
        said, _ = engine_run.communicate(timeout=10)
        took = time.monotonic() - sent
        assert engine_run.returncode == 143
        last = json.loads(said.splitlines()[-1])
        assert (last["ok"], last["code"], last["message"]) == (False, "cancelled", "The solve was cancelled.")
        assert took < 1.0, f"the cancel took {took:.2f} s"
        assert not any(_alive(int(pid)) for pid in pids.read_text().split())
        assert list(work.iterdir()) == []
    finally:
        if engine_run.poll() is None:
            os.killpg(engine_run.pid, signal.SIGKILL)
            engine_run.wait()
        for pid in pids.read_text().split() if pids.exists() else []:
            if _alive(int(pid)):
                os.kill(int(pid), signal.SIGKILL)
