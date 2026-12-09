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
