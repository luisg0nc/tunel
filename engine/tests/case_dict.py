"""A small reader of the solver's dictionary syntax, for the tests: it holds braces and parentheses balanced and every
entry ended by `;`, and answers nested dicts whose values are the entry's words joined by one space."""

import re

TOKEN = re.compile(r'"[^"]*"|//[^\n]*|/\*.*?\*/|[{}();\[\]]|[^\s{}();\[\]"]+', re.S)


class Bad(ValueError):
    pass


def _tokens(text: str) -> list[str]:
    return [t for t in TOKEN.findall(text) if not t.startswith(("//", "/*"))]


def parse(text: str) -> dict:
    tokens = _tokens(text)
    entries, at = _entries(tokens, 0, top=True)
    if at != len(tokens):
        raise Bad(f"left over at token {at}: {tokens[at:at + 5]}")
    return entries


def _entries(tokens: list[str], at: int, top: bool = False) -> tuple[dict, int]:
    entries: dict = {}
    while at < len(tokens):
        if tokens[at] == "}":
            if top:
                raise Bad("a } with no {")
            return entries, at
        key = tokens[at]
        if key in "{}();[]":
            raise Bad(f"an entry starts with {key!r}")
        at += 1
        if key.startswith("#"):
            # A directive, such as `#includeEtc "file"`: one word, and no `;`.
            if at >= len(tokens) or tokens[at] in "{}();[]":
                raise Bad(f"{key} names nothing")
            entries[key] = tokens[at]
            at += 1
            continue
        if at < len(tokens) and tokens[at] == "{":
            inner, at = _entries(tokens, at + 1)
            if at >= len(tokens) or tokens[at] != "}":
                raise Bad(f"{key} is not closed")
            entries[key] = inner
            at += 1
            continue
        words: list[str] = []
        depth = 0
        while True:
            if at >= len(tokens):
                raise Bad(f"{key} has no ;")
            token = tokens[at]
            at += 1
            if token in "([":
                depth += 1
            elif token in ")]":
                depth -= 1
                if depth < 0:
                    raise Bad(f"{key} closes more than it opens")
            elif token == "{":
                # A list of dictionaries, as `features` is.
                inner, at = _entries(tokens, at)
                if at >= len(tokens) or tokens[at] != "}":
                    raise Bad(f"a dictionary in {key} is not closed")
                at += 1
                words.append(inner)
                continue
            elif token == "}":
                raise Bad(f"{key} has a stray }}")
            elif token == ";" and depth == 0:
                break
            words.append(token)
        entries[key] = words if any(isinstance(w, dict) for w in words) else " ".join(words)
    if not top:
        raise Bad("a { is not closed")
    return entries, at


def vector(value: str) -> list[float]:
    """`uniform (1 2 3)` or `(1 2 3)` as numbers."""
    return [float(v) for v in re.findall(r"[-+0-9.eE]+", value.split("(", 1)[1])]
