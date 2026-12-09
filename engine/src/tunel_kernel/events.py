"""What a run says: one JSON object to a line of stdout, and the failure that ends a solve."""

import json
import sys
from typing import Any

#: The stages of a solve, in order, each with the share of the whole it ends at.
STAGES = {"surface": 0.05, "mesh": 0.3, "start": 0.35, "solve": 0.95, "read": 1.0}


class EngineError(Exception):
    """Why a solve ends without a result: a code, words a person reads, and the stage it was at."""

    def __init__(self, code: str, message: str, at: str):
        super().__init__(message)
        self.code, self.message, self.at = code, message, at


def emit(line: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(line, separators=(",", ":"), allow_nan=False) + "\n")
    sys.stdout.flush()


#: The stage the run is at: the one a fault of the engine's own is said to be of.
current = "surface"


def stage(name: str, line: str, fraction: float) -> None:
    global current
    current = name
    emit({"event": "stage", "stage": name, "line": line, "fraction": round(min(max(fraction, 0.0), 1.0), 4)})


def failed(code: str, message: str, at: str) -> None:
    emit({"ok": False, "code": code, "message": message, "at": at})
