"""Reads `air.bin` back, for the tests: the header and the two planes of bytes, as the protocol says them."""

import struct
from dataclasses import dataclass

import numpy as np

HEADER = 64


@dataclass
class Air:
    n: tuple[int, int, int]
    box_min: np.ndarray
    box_max: np.ndarray
    speed_max: float
    p_min: float
    p_max: float
    #: Speed in m/s and pressure coefficient at each cell, x fastest, NaN where there is no air.
    speed: np.ndarray
    cp: np.ndarray


def read(data: bytes) -> Air:
    magic, version, nx, ny, nz = struct.unpack_from("<4sIIII", data, 0)
    assert magic == b"TNLA" and version == 1
    numbers = struct.unpack_from("<9f", data, 20)
    assert data[56:HEADER] == b"\0" * (HEADER - 56)
    count = nx * ny * nz
    assert len(data) == HEADER + 2 * count
    speed_bytes = np.frombuffer(data, dtype=np.uint8, count=count, offset=HEADER)
    cp_bytes = np.frombuffer(data, dtype=np.uint8, count=count, offset=HEADER + count)
    speed_max, p_min, p_max = numbers[6:9]
    speed = np.where(speed_bytes == 255, np.nan, speed_bytes / 254 * speed_max)
    cp = np.where(cp_bytes == 255, np.nan, p_min + cp_bytes / 254 * (p_max - p_min))
    return Air((nx, ny, nz), np.array(numbers[0:3]), np.array(numbers[3:6]), speed_max, p_min, p_max, speed, cp)
