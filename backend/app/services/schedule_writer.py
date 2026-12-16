"""Change a model's schedule in its code (#770).

Each change rewrites one statement, found by ``schedule_source``: a condition
over several lines goes whole, and nothing else in the file moves. A
condition is described by its type and arguments, as the reader gives them:

    {"type": "AfterNCalls", "args": {"dependency": "color_hidden", "n": 10}}
    {"type": "Any", "args": {"conditions": [{"keep": []}, {"type": "AtPass", "args": {"n": 0}}]}}

``{"keep": [1]}`` is the node's present condition's second argument, exactly
as the code has it; ``{"keep": []}`` is all of it. A number can be
``{"name": "settling_time"}``: the name the code already gives it.

What can't be changed safely is refused with the reason, and the file is left
alone.
"""

from __future__ import annotations

import ast
import io
import re
import tokenize

from app.services.controller_writer import _ident, _pnl_prefix
from app.services.schedule_source import Found, find_scheduling

ORDERING = {
    "BeforeNode", "BeforeNodes", "AfterNode", "AfterNodes", "WithNode", "AddEdgeTo", "RemoveEdgeFrom",
    "CustomGraphStructureCondition",
}
# Written in this order, without their names. The rest are written name=value.
_POSITIONAL = ("dependency", "dependencies", "node", "nodes", "condition", "n", "parameter", "threshold", "comparator")
_SCALES = {
    "ENVIRONMENT_STATE_UPDATE": "TRIAL", "ENVIRONMENT_SEQUENCE": "RUN", "CONSIDERATION_SET_EXECUTION": "TIME_STEP",
}
MODES = ("STANDARD", "EXACT_TIME")
ACTIONS = ("set_condition", "remove_condition", "set_ordering", "remove_ordering", "set_stop", "set_scheduler_mode")


def apply(source: str, changes: dict) -> str:
    return {
        "set_condition": _set_condition,
        "remove_condition": _remove_condition,
        "set_ordering": _set_ordering,
        "remove_ordering": _remove_ordering,
        "set_stop": _set_stop,
        "set_scheduler_mode": _set_mode,
    }[changes["action"]](source, changes)


# ── The changes ─────────────────────────────────────────────────────────

def _set_condition(source: str, changes: dict) -> str:
    comp, owner = _ident(changes["composition"], "The composition"), _ident(changes["owner_var"], "The node")
    spec = changes["condition"]
    if spec.get("type") in ORDERING:
        raise ValueError("An ordering condition is a separate one, not when the node runs.")
    mine = _conditions(source, comp, owner, ordering=False)
    if not mine:
        return _insert(source, comp, f"{comp}.scheduler.add_condition({owner}, {_code(source, spec, None)})")
    last = mine[-1]  # PsyNeuLink keeps the last one
    _changeable(last)
    return _replace(source, last.value, _code(source, spec, last))


def _remove_condition(source: str, changes: dict) -> str:
    """Every one the node has: with the last gone, an earlier one that it
    replaced would otherwise come back into force."""
    comp, owner = _ident(changes["composition"], "The composition"), _ident(changes["owner_var"], "The node")
    mine = _conditions(source, comp, owner, ordering=False)
    if not mine:
        raise ValueError(f"The code has no condition on {owner} to remove.")
    for found in mine:
        _changeable(found, removing=True)
    for found in reversed(mine):
        source = _delete(source, found)
    return source


def _set_ordering(source: str, changes: dict) -> str:
    comp, owner = _ident(changes["composition"], "The composition"), _ident(changes["owner_var"], "The node")
    spec = changes["condition"]
    if spec.get("type") not in ORDERING:
        raise ValueError(f"{spec.get('type')} isn't an ordering condition.")
    code = _code(source, spec, None)
    # Others that contradict it, which the user chose it over: taken out, or
    # left with only the nodes the two agree about. One change, so one Undo.
    edits = [
        (_ordering_at(source, comp, _ident(d["owner_var"], "The node"), d["line"]),
         _code(source, d["condition"], None) if d.get("condition") else None)
        for d in changes.get("drop") or []
    ]
    if changes.get("line") is not None:
        edits.append((_ordering_at(source, comp, owner, changes["line"]), code))
    # From the bottom up, so the lines above keep their places.
    for found, new in sorted(edits, key=lambda e: e[0].line, reverse=True):
        source = _delete(source, found) if new is None else _replace(source, found.value, new)
    if changes.get("line") is None:
        source = _insert(source, comp, f"{comp}.scheduler.add_condition({owner}, {code})")
    return source


def _remove_ordering(source: str, changes: dict) -> str:
    comp, owner = _ident(changes["composition"], "The composition"), _ident(changes["owner_var"], "The node")
    return _delete(source, _ordering_at(source, comp, owner, changes.get("line")))


def _set_stop(source: str, changes: dict) -> str:
    """One stopping rule; ``condition`` None goes back to PsyNeuLink's own."""
    comp = _ident(changes["composition"], "The composition")
    scale = changes["scale"]
    if scale not in ("TRIAL", "RUN"):
        raise ValueError("A stopping rule is for a trial or a run: PsyNeuLink looks at no other.")
    given = find_scheduling(source).of("stops", comp)
    if len(given) > 1 or (given and (given[0].loop or not given[0].whole or not isinstance(given[0].value, ast.Dict))):
        raise ValueError("The code sets when this stops in a way PsyNeuView can't change. Change it in the code.")
    prefix = _pnl_prefix(source)
    new = changes.get("condition")
    entries, done = [], False
    for key, value in zip(given[0].value.keys, given[0].value.values) if given else ():
        if key is None:
            raise ValueError("The code builds the stopping rules from another dictionary. Change it in the code.")
        if _key_scale(key) != scale:
            entries.append((_text(source, key), _text(source, value)))
        elif new is not None:
            entries.append((_text(source, key), _code(source, new, None)))
            done = True
    if new is not None and not done:
        entries.append((f"{prefix}TimeScale.{scale}", _code(source, new, None)))
    if not entries:
        return _delete(source, given[0]) if given else source
    pad = " " * (given[0].stmt.col_offset if given else 0)  # _insert indents a new one
    one = "{" + ", ".join(f"{k}: {v}" for k, v in entries) + "}"
    many = "{\n" + "".join(f"{pad}    {k}: {v},\n" for k, v in entries) + pad + "}"
    if given:
        return _replace(source, given[0].value, many if given[0].value.end_lineno > given[0].value.lineno else one)
    return _insert(source, comp, f"{comp}.scheduler.termination_conds = {many}")


def _set_mode(source: str, changes: dict) -> str:
    """STANDARD is PsyNeuLink's own, so choosing it takes the line out."""
    comp, mode = _ident(changes["composition"], "The composition"), changes["mode"]
    if mode not in MODES:
        raise ValueError(f"Unknown scheduler mode: {mode}")
    given = find_scheduling(source).of("mode", comp)
    code = f"{_pnl_prefix(source)}SchedulingMode.{mode}"
    for found in given:
        _changeable(found)
    if mode == "STANDARD":
        for found in reversed(given):
            source = _delete(source, found)
        return source
    if given:
        return _replace(source, given[-1].value, code)
    return _insert(source, comp, f"{comp}.scheduler.mode = {code}")


# ── Finding ─────────────────────────────────────────────────────────────

def _conditions(source: str, comp: str, owner: str, ordering: bool) -> list[Found]:
    code = find_scheduling(source)
    if code.tree is None:
        raise ValueError("The code has an error in it, so nothing was changed. Fix it first.")
    return [f for f in code.of("condition", comp) if f.owner_var == owner and (f.type in ORDERING) == ordering]


def _ordering_at(source: str, comp: str, owner: str, line) -> Found:
    for found in _conditions(source, comp, owner, ordering=True):
        if found.line == line:
            _changeable(found, removing=True)
            return found
    raise ValueError(f"The code has no ordering condition on {owner} at line {line}.")


def _changeable(found: Found, removing: bool = False) -> None:
    if found.loop:
        raise ValueError(
            f"Line {found.line} sets this inside a loop or an if, so PsyNeuView can't change only this one. "
            "Change it in the code.")
    if found.kind == "condition" and found.type is None and not removing:
        raise ValueError(
            f"Line {found.line} gives this condition by a name set elsewhere in the code. Change it in the code.")


def _key_scale(key: ast.expr) -> str:
    name = key.attr if isinstance(key, ast.Attribute) else getattr(key, "value", None) or getattr(key, "id", "")
    return _SCALES.get(name, name)


# ── Writing a condition ─────────────────────────────────────────────────

def _code(source: str, spec: dict, present: Found | None) -> str:
    prefix = _pnl_prefix(source)
    kept = False

    def condition(c: dict) -> str:
        nonlocal kept
        if "keep" in c:
            kept = True
            if present is None:
                raise ValueError("There is no condition here to keep.")
            node = present.value
            for i in c["keep"]:
                if not isinstance(node, ast.Call) or not 0 <= i < len(node.args) or isinstance(node.args[i], ast.Starred):
                    raise ValueError("The condition in the code has changed. Look at it again first.")
                node = node.args[i]
            return _text(source, node)
        kind = _ident(c.get("type"), "The condition")
        if kind in ORDERING and c is not spec:
            raise ValueError("PsyNeuLink can't run an ordering condition inside another condition.")
        args = dict(c.get("args") or {})
        if "conditions" in args:
            return f"{prefix}{kind}({', '.join(condition(x) for x in args['conditions'])})"
        parts = []
        for name in _POSITIONAL:
            if name not in args:
                continue
            value = args.pop(name)
            if name == "condition":
                parts.append(condition(value))
            elif name in ("dependencies", "nodes"):
                parts += [_ident(v, "The node") for v in value]
            elif name in ("dependency", "node"):
                parts.append(_ident(value, "The node"))
            else:
                parts.append(f"n={_value(value)}" if kind == "AfterNCallsCombined" else _value(value))
        for name, value in args.items():
            parts.append(f"{_ident(name, 'The argument')}=" + (
                f"{prefix}TimeScale.{_ident(value, 'The time scale')}" if name == "time_scale" else _value(value)))
        return f"{prefix}{kind}({', '.join(parts)})"

    text = condition(spec)
    if present is not None and kept:
        if _has_comment(_text(source, present.value, raw=True)):
            raise ValueError(
                f"The condition at line {present.line} has comments inside it, which this would lose. "
                "Change it in the code.")
        # A list of conditions written one to a line stays that way.
        children = (spec.get("args") or {}).get("conditions")
        if children and len(children) > 1 and present.value.end_lineno > present.value.lineno:
            pad = " " * present.stmt.col_offset
            text = f"{prefix}{spec['type']}(\n" + "".join(f"{pad}    {condition(x)},\n" for x in children) + f"{pad})"
    return text


def _value(value) -> str:
    if isinstance(value, dict):
        return _ident(value.get("name"), "The value")
    if isinstance(value, (list, tuple)):
        inner = ", ".join(_value(v) for v in value)
        return f"({inner},)" if len(value) == 1 else f"({inner})"
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        raise ValueError(f"{value!r} isn't a value PsyNeuView can write here")
    return repr(value)


def _has_comment(text: str) -> bool:
    try:
        return any(t.type == tokenize.COMMENT for t in tokenize.generate_tokens(io.StringIO(f"({text})").readline))
    except (tokenize.TokenError, SyntaxError):
        return "#" in text


# ── Changing the text ───────────────────────────────────────────────────

def _offsets(source: str, node: ast.AST) -> tuple[int, int]:
    """Where ``node`` starts and ends in ``source``; ast counts columns in bytes."""
    lines = source.splitlines(keepends=True)

    def at(line: int, col: int) -> int:
        return sum(map(len, lines[: line - 1])) + len(lines[line - 1].encode()[:col].decode())

    return at(node.lineno, node.col_offset), at(node.end_lineno, node.end_col_offset)


def _text(source: str, node: ast.AST, raw: bool = False) -> str:
    start, end = _offsets(source, node)
    text = source[start:end]
    if raw or _has_comment(text) or '"""' in text or "'''" in text:
        return text
    text = re.sub(r"\s*\n\s*", " ", text)
    return re.sub(r",? \)", ")", re.sub(r"\( ", "(", text)) if "\n" in source[start:end] else text


def _replace(source: str, node: ast.AST, text: str) -> str:
    start, end = _offsets(source, node)
    return source[:start] + text + source[end:]


def _delete(source: str, found: Found) -> str:
    """The whole statement and its line(s)."""
    start, end = _offsets(source, found.stmt)
    first = source.rfind("\n", 0, start) + 1
    last = source.find("\n", end)
    last = len(source) if last < 0 else last + 1
    rest = source[end:last].strip()
    if source[first:start].strip() or (rest and not rest.startswith("#")) or len(found.block) == 1:
        raise ValueError(f"Line {found.line} has other code on it, so PsyNeuView can't remove it. Change it in the code.")
    return source[:first] + source[last:]


def _insert(source: str, comp: str, statement: str) -> str:
    """After the composition's other scheduling lines; with none, after all that
    builds it and the names the statement uses, where PsyNeuLink needs it."""
    code = find_scheduling(source)
    if code.tree is None:
        raise ValueError("The code has an error in it, so nothing was changed. Fix it first.")
    used = {n.id for n in ast.walk(ast.parse(statement)) if isinstance(n, ast.Name)}
    present = [f for f in code.of("condition", comp) + code.of("stops", comp) + code.of("mode", comp) if not f.loop and f.whole]
    block = present[-1].block if present else _block_building(code.tree, comp)
    if block is None:
        raise ValueError(f"The code doesn't say where {comp} is built, so PsyNeuView can't add to its schedule there.")
    anchor = max(
        (s for s in block if _builds(s, comp, used) or any(f.stmt is s for f in present)),
        key=lambda s: s.end_lineno, default=block[-1],
    )
    at, heading = anchor.end_lineno, not present
    lines = source.splitlines(keepends=True)
    if heading and block is code.tree.body:
        from app.services.file_writer import _find_section

        start, end = _find_section(source, "Scheduling")
        if start >= at:
            at, heading = end, False
    pad = " " * anchor.col_offset
    new = "".join(f"{pad}{line}\n" for line in statement.split("\n"))
    if heading:
        new = f"\n{pad}# Scheduling\n{new}"
    if at and at <= len(lines) and not lines[at - 1].endswith("\n"):
        lines[at - 1] += "\n"
    return "".join(lines[:at]) + new + "".join(lines[at:])


def _blocks(body: list[ast.stmt]):
    yield body
    for stmt in body:
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.With)):
            yield from _blocks(stmt.body)


def _targets(stmt: ast.stmt) -> set[str]:
    targets = stmt.targets if isinstance(stmt, ast.Assign) else [stmt.target] if isinstance(stmt, ast.AnnAssign) else []
    return {n.id for t in targets for n in ast.walk(t) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}


def _block_building(tree: ast.Module, comp: str) -> list[ast.stmt] | None:
    return next((b for b in _blocks(tree.body) if any(comp in _targets(s) for s in b)), None)


def _builds(stmt: ast.stmt, comp: str, used: set[str]) -> bool:
    if _targets(stmt) & used:
        return True
    return any(
        isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr.startswith("add_")
        and isinstance(n.func.value, ast.Name) and n.func.value.id == comp
        for n in ast.walk(stmt)
    )
