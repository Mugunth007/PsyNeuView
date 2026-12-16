"""Where a model's code sets its schedule (#770).

Finds the statements by parsing the code, never by matching lines, so a
condition written over several lines, inside a function or under another name
for the scheduler is found whole. The reader uses it to say which line a
condition is on and whether PsyNeuView can change it there; the writer uses it
to change exactly that statement.
"""

from __future__ import annotations

import ast
from dataclasses import dataclass, field


@dataclass
class Found:
    """One statement about a composition's schedule."""

    kind: str  # "condition" | "stops" | "mode"
    comp: str  # the composition's variable
    stmt: ast.stmt
    block: list[ast.stmt]
    loop: bool  # runs more than once, or might not run: not one condition per line
    owner: ast.expr | None = None
    value: ast.expr | None = None
    whole: bool = True  # False: part of a larger statement, or sets only one entry

    @property
    def line(self) -> int:
        return self.stmt.lineno

    @property
    def owner_var(self) -> str | None:
        return self.owner.id if isinstance(self.owner, ast.Name) else None

    @property
    def type(self) -> str | None:
        """The condition class the code names, e.g. ``EveryNCalls``."""
        return class_name(self.value)


@dataclass
class Scheduling:
    tree: ast.Module | None
    found: list[Found] = field(default_factory=list)

    def of(self, kind: str, comp: str | None = None) -> list[Found]:
        return [f for f in self.found if f.kind == kind and (comp is None or f.comp == comp)]


def class_name(node: ast.expr | None) -> str | None:
    func = node.func if isinstance(node, ast.Call) else None
    if isinstance(func, ast.Attribute):
        return func.attr
    return func.id if isinstance(func, ast.Name) else None


def _scheduler_of(node: ast.expr, aliases: dict[str, str]) -> str | None:
    """The composition whose scheduler ``node`` is: ``comp.scheduler``, or a name given to it."""
    if isinstance(node, ast.Attribute) and node.attr == "scheduler" and isinstance(node.value, ast.Name):
        return node.value.id
    return aliases.get(node.id) if isinstance(node, ast.Name) else None


def find_scheduling(source: str) -> Scheduling:
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return Scheduling(None)
    result = Scheduling(tree)
    _walk(tree.body, {}, False, result.found)
    return result


def _walk(block: list[ast.stmt], aliases: dict[str, str], loop: bool, found: list[Found]) -> None:
    for stmt in block:
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)):
            _walk(stmt.body, dict(aliases), loop, found)
        elif isinstance(stmt, ast.With):
            _walk(stmt.body, aliases, loop, found)
        elif isinstance(stmt, (ast.For, ast.While, ast.If, ast.Try)):
            for name in ("body", "orelse", "finalbody"):
                _walk(getattr(stmt, name, []) or [], aliases, True, found)
            for handler in getattr(stmt, "handlers", []) or []:
                _walk(handler.body, aliases, True, found)
        elif isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Call):
            _condition(stmt, stmt.value, block, aliases, loop, found)
        elif isinstance(stmt, ast.Assign) and len(stmt.targets) == 1:
            _assignment(stmt, stmt.targets[0], block, aliases, loop, found)


def _condition(stmt, call, block, aliases, loop, found) -> None:
    func = call.func
    if not (isinstance(func, ast.Attribute) and func.attr == "add_condition"):
        return
    comp = _scheduler_of(func.value, aliases)
    given = dict(zip(("owner", "condition"), call.args)) | {k.arg: k.value for k in call.keywords if k.arg}
    if comp and "owner" in given and "condition" in given:
        found.append(Found("condition", comp, stmt, block, loop, given["owner"], given["condition"]))


def _assignment(stmt, target, block, aliases, loop, found) -> None:
    value = stmt.value
    if isinstance(target, ast.Name):
        comp = _scheduler_of(value, aliases)
        if comp:
            aliases[target.id] = comp
        elif isinstance(value, ast.Call):
            for kw in value.keywords:
                if kw.arg == "termination_processing":
                    found.append(Found("stops", target.id, stmt, block, loop, value=kw.value, whole=False))
        return
    whole = True
    if isinstance(target, ast.Subscript):
        target, whole = target.value, False
    if not isinstance(target, ast.Attribute):
        return
    if target.attr == "termination_processing" and isinstance(target.value, ast.Name):
        found.append(Found("stops", target.value.id, stmt, block, loop, value=value, whole=whole))
        return
    comp = _scheduler_of(target.value, aliases)
    if comp and target.attr == "termination_conds":
        found.append(Found("stops", comp, stmt, block, loop, value=value, whole=whole))
    elif comp and target.attr == "mode" and whole:
        found.append(Found("mode", comp, stmt, block, loop, value=value))
