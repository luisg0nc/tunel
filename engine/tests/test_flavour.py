import os
import stat

from tunel_kernel import flavour

ESI_PROGRAMS = (*flavour.PROGRAMS, "mpirun")


def an_install(folder, *, exports, programs=ESI_PROGRAMS, last="false"):
    """A made-up install: an `etc/bashrc` that exports what it is given, puts its own `bin` first on PATH and ends on a
    command that fails, as many do."""
    (folder / "etc").mkdir(parents=True)
    (folder / "bin").mkdir()
    for name in programs:
        program = folder / "bin" / name
        program.write_text("#!/bin/sh\nexit 0\n")
        program.chmod(program.stat().st_mode | stat.S_IXUSR)
    lines = [f"export {key}={value}" for key, value in exports.items()]
    lines += [f'export WM_PROJECT_DIR="{folder}"', f'export PATH="{folder}/bin:$PATH"', last]
    (folder / "etc" / "bashrc").write_text("\n".join(lines) + "\n")
    return folder


ESI = {"FOAM_API": "2606", "WM_PROJECT_VERSION": "v2606", "FOAM_MPI": "sys-openmpi"}


def environ(tmp_path, **more):
    return {"PATH": os.environ["PATH"], "HOME": str(tmp_path / "home"), **more}


def test_an_esi_install_is_found_usable(tmp_path):
    folder = an_install(tmp_path / "esi", exports=ESI)
    found = flavour.find(str(folder), environ(tmp_path), known=())
    assert (found.flavour, found.version, found.api, found.usable, found.why, found.mpi) == ("esi", "v2606", 2606, True, None, True)
    assert found.dir == folder
    assert found.env["FOAM_API"] == "2606" and found.env["PATH"].startswith(f"{folder}/bin")
    assert found.told() == {
        "found": True, "flavour": "esi", "version": "v2606", "api": 2606, "dir": str(folder), "mpi": True, "usable": True, "why": None,
    }


def test_the_foundation_s_is_found_and_not_usable(tmp_path):
    folder = an_install(tmp_path / "f14", exports={"WM_PROJECT_VERSION": "14"})
    found = flavour.find(str(folder), environ(tmp_path), known=())
    assert (found.flavour, found.version, found.api, found.usable) == ("foundation", "14", None, False)
    assert "Foundation" in found.why and "not run" in found.why


def test_an_api_below_2406_is_not_usable(tmp_path):
    folder = an_install(tmp_path / "old", exports={**ESI, "FOAM_API": "2312", "WM_PROJECT_VERSION": "v2312"})
    found = flavour.find(str(folder), environ(tmp_path), known=())
    assert found.flavour == "esi" and found.api == 2312 and not found.usable
    assert "v2312" in found.why and "v2406" in found.why


def test_with_no_mpi_it_is_not_usable(tmp_path):
    folder = an_install(tmp_path / "esi", exports={**ESI, "FOAM_MPI": "dummy"})
    found = flavour.find(str(folder), environ(tmp_path), known=())
    assert not found.mpi and not found.usable and "MPI" in found.why


def test_a_program_missing_is_said(tmp_path):
    folder = an_install(tmp_path / "esi", exports=ESI, programs=[p for p in ESI_PROGRAMS if p != "snappyHexMesh"])
    found = flavour.find(str(folder), environ(tmp_path), known=())
    assert not found.usable and "snappyHexMesh" in found.why


def test_nothing_found_is_none(tmp_path):
    assert flavour.find(None, environ(tmp_path), known=(str(tmp_path / "nowhere*"),)) is None
    assert flavour.find(str(tmp_path / "empty"), environ(tmp_path), known=()) is None


def test_the_order_is_the_job_s_then_the_two_variables_then_the_known_folders(tmp_path):
    (tmp_path / "home" / "OpenFOAM").mkdir(parents=True)
    known = (str(tmp_path / "opt" / "openfoam*"), "~/OpenFOAM/OpenFOAM-v*")
    (tmp_path / "opt").mkdir()
    for name in ("openfoam2406", "openfoam2606"):
        (tmp_path / "opt" / name).mkdir()
    (tmp_path / "home" / "OpenFOAM" / "OpenFOAM-v2512").mkdir()
    told = environ(tmp_path, TUNEL_OPENFOAM=str(tmp_path / "chosen"), WM_PROJECT_DIR=str(tmp_path / "sourced"))
    assert flavour.candidates(str(tmp_path / "job"), told, known) == [
        tmp_path / "job",
        tmp_path / "chosen",
        tmp_path / "sourced",
        tmp_path / "opt" / "openfoam2606",
        tmp_path / "opt" / "openfoam2406",
        tmp_path / "home" / "OpenFOAM" / "OpenFOAM-v2512",
    ]


def test_a_usable_install_goes_ahead_of_one_found_before_it(tmp_path):
    old = an_install(tmp_path / "opt" / "openfoam2606", exports={"WM_PROJECT_VERSION": "14"})
    good = an_install(tmp_path / "opt" / "openfoam2406", exports={**ESI, "FOAM_API": "2406", "WM_PROJECT_VERSION": "v2406"})
    assert old.exists()
    found = flavour.find(None, environ(tmp_path), known=(str(tmp_path / "opt" / "openfoam*"),))
    assert found.dir == good and found.usable


def test_another_install_s_variables_do_not_reach_the_one_sourced(tmp_path):
    folder = an_install(tmp_path / "esi", exports=ESI)
    (folder / "etc" / "bashrc").write_text((folder / "etc" / "bashrc").read_text() + 'export SAW_OLD="$FOAM_OLD"\n')
    found = flavour.find(str(folder), environ(tmp_path, FOAM_OLD="yes"), known=())
    assert found.env["SAW_OLD"] == ""


def test_the_bashrc_is_sourced_with_no_arguments(tmp_path):
    """ESI's `etc/bashrc` hands its arguments on to its setup, which reads each as a setting or a file to source: given
    its own path, it sourced itself until bash ran out of stack. So it is sourced with none."""
    folder = an_install(tmp_path / "esi", exports=ESI)
    bashrc = folder / "etc" / "bashrc"
    bashrc.write_text('if [ "$#" -ne 0 ]; then echo "asked to read $*" >&2; return 1; fi\n' + bashrc.read_text())
    found = flavour.find(str(folder), environ(tmp_path), known=())
    assert found is not None and found.usable and found.api == 2606
