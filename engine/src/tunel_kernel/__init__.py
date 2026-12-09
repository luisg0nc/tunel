"""tunel's engine: one process for each op, which makes a closed surface of each part with gmsh, writes a flow case,
runs the solver's programs on it and draws the result."""

ENGINE = "tunel_kernel"
VERSION = "1.0.0"
PROTOCOL = 1
