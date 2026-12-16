"""Every composition's schedule, read from the built model (#770).

One entry per composition, nested ones included, since PsyNeuLink gives each
its own scheduler. What is said here is what the scheduler holds: the order is
its consideration queue, the conditions are the ones the code (or PsyNeuLink's
own composition) gave it, and a node without one is listed with the condition
PsyNeuLink will use for it.

Names are PsyNeuLink's own, exactly, so two nodes whose names differ only in a
number stay apart; ``…Var`` is the variable the code uses, or None.
"""

from __future__ import annotations

import ast
import inspect
import re

from app.services.condition_catalog import condition_classes, is_ordering
from app.services.schedule_source import Found, Scheduling, class_name, find_scheduling

_SCALES = {
    "CONSIDERATION_SET_EXECUTION": "TIME_STEP",
    "ENVIRONMENT_STATE_UPDATE": "TRIAL",
    "ENVIRONMENT_SEQUENCE": "RUN",
}

# The compositions a person builds node by node. Others (EMComposition,
# GRUComposition…) come with a schedule PsyNeuLink writes.
_PLAIN = ("Composition", "AutodiffComposition")


def scale_name(scale) -> str:
    """PsyNeuLink's own name for a time scale: TRIAL, not graph-scheduler's."""
    name = getattr(scale, "name", str(scale))
    return _SCALES.get(name, name)


def read_schedules(pnl, module, comps: dict, source: str, line_map: dict, name_to_var: dict) -> list[dict]:
    """``comps``: the compositions the code builds, by the name they are listed under."""
    return _Reader(pnl, vars(module), source, line_map, name_to_var).read(comps)


class _Reader:
    def __init__(self, pnl, names: dict, source: str, line_map: dict, name_to_var: dict):
        self.pnl = pnl
        self.source = source
        self.code: Scheduling = find_scheduling(source)
        self.classes = condition_classes(pnl)
        self.returned = self._returned_names()
        self.line_map = line_map
        self.name_to_var = name_to_var
        self.var_of_id: dict[int, str] = {}
        for var, obj in names.items():
            if not var.startswith("_") and isinstance(obj, (pnl.Component, pnl.Composition)):
                # `a = b` gives one node two names; the declaration's wins.
                known = self.var_of_id.get(id(obj))
                if known is None or (known not in line_map and var in line_map):
                    self.var_of_id[id(obj)] = var

    def var(self, obj) -> str | None:
        """The variable the code uses for ``obj``."""
        found = self.var_of_id.get(id(obj))
        if found:
            return found
        name = getattr(obj, "name", "")
        clean = re.sub(r"-\d+$", "", name)
        for key in (name, clean):
            if self.name_to_var.get(key):
                return self.name_to_var[key]
        return clean if clean in self.line_map else None

    def code_var(self, comp, var: str | None) -> str | None:
        """A model built by a function (``model = build()``) has its schedule
        set under the function's own name for it."""
        for name in (var, self.returned.get(var or "")):
            if name and any(name in _assigned(s) for s in ast.walk(self.code.tree or ast.Module([], []))):
                if name == var and self.returned.get(var):
                    continue
                return name
        return None

    def _returned_names(self) -> dict[str, str]:
        tree = self.code.tree
        if tree is None:
            return {}
        gives: dict[str, list] = {}
        for fn in tree.body:
            if isinstance(fn, ast.FunctionDef):
                values = [s.value for s in ast.walk(fn) if isinstance(s, ast.Return)]
                if len(values) == 1:
                    gives[fn.name] = _names(values[0])
        out = {}
        for s in tree.body:
            if (isinstance(s, ast.Assign) and len(s.targets) == 1 and isinstance(s.value, ast.Call)
                    and isinstance(s.value.func, ast.Name) and s.value.func.id in gives):
                outer, inner = _names(s.targets[0]), gives[s.value.func.id]
                if len(outer) == len(inner):
                    out |= {o: i for o, i in zip(outer, inner) if o and i}
        return out

    def read(self, comps: dict) -> list[dict]:
        out, seen = [], set()

        def visit(comp, path):
            if id(comp) in seen:
                return
            seen.add(id(comp))
            entry = self.schedule(comp, path)
            if entry is not None:
                out.append(entry)
            for node in comp.nodes:
                if isinstance(node, self.pnl.Composition):
                    visit(node, [*path, comp.name])

        inner = {
            id(n) for c in comps.values() for n in c.nodes if isinstance(n, self.pnl.Composition)
        }
        for comp in sorted(comps.values(), key=lambda c: id(c) in inner):  # outermost first
            visit(comp, [])
        return out

    # ── One composition ─────────────────────────────────────────────────

    def schedule(self, comp, path) -> dict | None:
        sched = getattr(comp, "scheduler", None)
        if sched is None:
            return None
        comp_var = self.var(comp)
        code_var = self.code_var(comp, comp_var)
        plain = type(comp).__name__ in _PLAIN
        position = {id(n): i for i, n in enumerate(comp.nodes)}

        def by_place(nodes):
            return [n.name for n in self._placed(nodes, position)]

        nodes = list(sched.nodes)
        order = [by_place(step) for step in sched.consideration_queue if step]
        graph = sched.graph
        # These run only while the model learns.
        learning = {id(n) for n in comp.nodes if self.pnl.NodeRole.LEARNING in comp.get_roles_by_node(n)}
        entry = {
            "name": comp.name,
            "varName": comp_var,
            # The name its building code uses: what a change is written with.
            # None: PsyNeuView can't add to this schedule.
            "codeVar": code_var if plain else None,
            "path": path,
            "type": type(comp).__name__,
            "mode": getattr(getattr(sched, "mode", None), "name", "STANDARD"),
            "nodes": [
                {"name": n.name, "varName": self.var(n), **({"learning": True} if id(n) in learning else {})}
                for n in self._placed(nodes, position)
            ],
            "order": order,
            "after": {n.name: by_place(graph[n]) for n in nodes if n in graph and graph[n]},
        }
        if nodes and not order:
            entry["problem"] = (
                "These ordering conditions go round in a circle, so PsyNeuLink can't work out an order."
            )
        # Only what the code (or PsyNeuLink's own composition) set. Running a
        # model adds the default condition of every node without one.
        own = getattr(sched, "_user_specified_conds", None) or sched.conditions
        basic = dict(own.conditions_basic)
        given = self.code.of("condition", code_var) if code_var else []
        inside = {id(n) for n in nodes}
        entry["conditions"], entry["ignored"] = [], []
        for owner, cond in basic.items():
            expr, where = self.where(given, owner, cond, plain)
            item = {
                "owner": getattr(owner, "name", str(owner)), "ownerVar": self.var(owner), **where,
                "condition": self.condition(cond, expr),
            }
            if id(owner) in inside:
                entry["conditions"].append(item)
            else:
                # PsyNeuLink takes a condition on anything, and asks only
                # about the composition's own nodes.
                item["ownerKind"] = "projection" if isinstance(owner, self.pnl.Projection) else "other"
                entry["ignored"].append(item)
        place = {n["name"]: i for i, n in enumerate(entry["nodes"])}
        entry["conditions"].sort(key=lambda c: place[c["owner"]])
        entry["ordering"] = self.ordering(sched, given, plain)
        entry["stops"], entry["stopsEditable"], entry["stopsLine"] = self.stops(sched, code_var, plain)
        controller = getattr(comp, "controller", None)
        if controller is not None:
            entry["controller"] = {
                "name": controller.name,
                "when": str(getattr(comp, "controller_mode", "after")),
                "scale": scale_name(getattr(comp, "controller_time_scale", "TRIAL")),
            }
        return entry

    def _placed(self, nodes, position):
        return sorted(nodes, key=lambda n: (position.get(id(n), len(position)), n.name))

    def where(self, given: list[Found], owner, cond, plain: bool) -> tuple[ast.expr | None, dict]:
        """The code that sets ``cond`` on ``owner``: its expression, its line,
        and whether PsyNeuView can change it there or why not."""
        var = self.var(owner)
        ordering = is_ordering(type(cond))
        mine = [f for f in given if var and f.owner_var == var]
        same = [f for f in mine if f.type is None or self.orders(f) == ordering]
        hit = None
        if not ordering:
            if same and (same[-1].type is None or self.names_class(same[-1], cond)):
                hit = same[-1]  # the last one is the one PsyNeuLink kept
        else:
            wanted = [self.var(n) for n in getattr(cond, "nodes", ())]
            hit = next((
                f for f in same
                if self.names_class(f, cond) and [getattr(a, "id", None) for a in f.value.args] == wanted
            ), None)
        if hit is None and not plain:
            return None, {"source": "psyneulink", "line": None, "editable": False, "why": "Set by PsyNeuLink, not by this model's code."}
        if hit is None:
            # In a loop, through add_condition_set, or on a name that isn't a node's.
            loose = [f for f in given if f.loop and self.names_class(f, cond)]
            return None, {
                "source": "code", "line": loose[0].line if len(loose) == 1 else None, "editable": False,
                "why": "The code sets this in a way PsyNeuView can't change. Change it in the code.",
            }
        out = {"source": "code", "line": hit.line, "editable": not hit.loop and hit.type is not None}
        if hit.loop:
            out["why"] = "Set inside a loop or an if. Change it in the code."
        elif hit.type is None:
            out["why"] = "Set by a name defined elsewhere in the code. Change it in the code."
        if not ordering and len(same) > 1:
            out["replaced"] = [f.line for f in same[:-1]]
        return hit.value if hit.type else None, out

    def orders(self, found: Found) -> bool:
        return found.type in self.classes and is_ordering(self.classes[found.type])

    def names_class(self, found: Found, cond) -> bool:
        named = self.classes.get(found.type or "")
        return named is not None and type(cond).__name__ == named.__name__

    # ── Conditions ──────────────────────────────────────────────────────

    def ref(self, obj) -> dict:
        return {"node": getattr(obj, "name", str(obj)), "varName": self.var(obj)}

    def written(self, cond, expr: ast.expr | None) -> str:
        """The condition as the code has it, on one line; or as it would be written."""
        if expr is not None:
            text = ast.get_source_segment(self.source, expr)
            if text:
                text = re.sub(r"\s*\n\s*", " ", text)
                return re.sub(r",? \)", ")", text.replace("( ", "("))
        return self.render(cond)

    def render(self, cond) -> str:
        parts = []
        for name, value in self.arguments(cond).items():
            values = value if name in ("dependencies", "nodes", "conditions") else [value]
            for v in values:
                text = v["code"] if isinstance(v, dict) and "code" in v else (
                    (v["varName"] or v["node"]) if isinstance(v, dict) else
                    f"pnl.TimeScale.{v}" if name == "time_scale" else repr(v))
                keyword = name in ("time_scale", "repeat", "start", "end", "t") or (
                    name == "n" and type(cond).__name__ == "AfterNCallsCombined")
                parts.append(f"{name}={text}" if keyword else text)
        return f"{type(cond).__name__}({', '.join(parts)})"

    def condition(self, cond, expr: ast.expr | None = None) -> dict:
        kind = type(cond).__name__
        if class_name(expr) in ("While", "When"):
            kind = class_name(expr)
        given = self.given_args(cond, expr)
        out = {"type": kind, "args": self.arguments(cond, given)}
        # A number the code gives by name (`settling_time`), so the page can
        # say where it comes from instead of writing over the name.
        names = {}
        for arg, e in given.items():
            if arg in out["args"] and isinstance(e, (ast.Name, ast.Attribute)) and not isinstance(out["args"][arg], (dict, list)):
                if arg != "time_scale":
                    names[arg] = ast.unparse(e)
        if names:
            out["names"] = names
        if getattr(getattr(cond, "func", None), "__name__", None) and kind in ("Condition", "While", "When", "WhileNot"):
            out["function"] = cond.func.__name__
        out["code"] = self.written(cond, expr)
        return out

    def given_args(self, cond, expr) -> dict:
        """What the code writes for each argument, by the argument's name."""
        if not isinstance(expr, ast.Call) or any(isinstance(a, ast.Starred) for a in expr.args):
            return {}
        if class_name(expr) not in self.classes or self.classes[class_name(expr)].__name__ != type(cond).__name__:
            return {}
        if type(cond).__name__ in ("All", "Any", "And", "Or"):
            return {"conditions": expr.args}
        out = {k.arg: k.value for k in expr.keywords if k.arg}
        params = [p for p in list(inspect.signature(type(cond).__init__).parameters.values())[1:]]
        if not any(p.kind is p.VAR_POSITIONAL for p in params):
            out |= {p.name: e for p, e in zip(params, expr.args)}
        return out

    def arguments(self, cond, given: dict | None = None) -> dict:
        """The constructor's arguments, by name. A time scale is given only when
        it isn't the default: PsyNeuLink doesn't keep it with the arguments,
        only inside the condition's function, so it is read from there."""
        kind = type(cond).__name__
        args, kwargs = list(getattr(cond, "args", ()) or ()), dict(getattr(cond, "kwargs", {}) or {})
        if kind in ("All", "Any", "And", "Or"):
            exprs = (given or {}).get("conditions") or []
            exprs = exprs if len(exprs) == len(args) else [None] * len(args)
            return {"conditions": [self.condition(a, e) for a, e in zip(args, exprs)]}
        if kind in ("AtTrialNStart", "AtRunNStart"):
            return {"n": args[1].args[0]}
        if kind in ("AtTrialStart", "AtRunStart", "Condition", "WhileNot"):
            return {}
        if is_ordering(type(cond)):
            return {"nodes": [self.ref(n) for n in getattr(cond, "nodes", ()) or ()]}
        out = {}
        params = list(inspect.signature(type(cond).__init__).parameters.values())[1:]
        for p in params:
            if p.kind is p.VAR_POSITIONAL:
                out[p.name] = [self.value(a) for a in args]
                args = []
            elif p.name in kwargs:
                if self.differs(kwargs[p.name], p):
                    out[p.name] = self.value(kwargs[p.name], (given or {}).get(p.name))
            elif args and p.kind is not p.KEYWORD_ONLY:
                out[p.name] = self.value(args.pop(0), (given or {}).get(p.name))
        default = next((p.default for p in params if p.name == "time_scale"), None)
        scale = _from_closure(cond, "time_scale")
        if scale is not None:
            out["time_scale"] = scale_name(scale)
        if out.get("time_scale") == scale_name(default):
            out.pop("time_scale", None)
        return out

    @staticmethod
    def differs(value, param) -> bool:
        if param.default is param.empty:
            return True
        try:
            return bool(value is not None and value != param.default)
        except Exception:
            return True

    def value(self, arg, expr=None):
        base = self.pnl.ConditionBase if hasattr(self.pnl, "ConditionBase") else self.pnl.Condition
        if isinstance(arg, base):
            return self.condition(arg, expr)
        if isinstance(arg, (self.pnl.Component, self.pnl.Composition)):
            return self.ref(arg)
        if isinstance(arg, (bool, int, float, str)) or arg is None:
            return arg
        if hasattr(arg, "magnitude") and hasattr(arg, "units"):
            return f"{arg.magnitude} {arg.units:~}"
        if hasattr(arg, "item") and getattr(arg, "ndim", 1) == 0:
            return arg.item()
        if isinstance(arg, (list, tuple)):
            return [self.value(a) for a in arg]
        return scale_name(arg) if type(arg).__name__ == "TimeScale" else str(arg)

    def ordering(self, sched, given, plain) -> list[dict]:
        out = []
        places: dict[int, int] = {}
        for cond in sched.conditions.structural_condition_order:
            owner = cond.owner
            nth = places.get(id(owner), 0)
            places[id(owner)] = nth + 1
            expr, where = self.where(given, owner, cond, plain)
            clean = re.sub(r"-\d+$", "", getattr(owner, "name", str(owner)))
            out.append({
                "id": f"gsc_{clean}_{nth}",  # the id of its arrows on the graph
                "owner": getattr(owner, "name", str(owner)), "ownerVar": self.var(owner), **where,
                # Anything beyond the nodes changes what it does; say so, and don't rewrite it.
                "options": isinstance(expr, ast.Call) and bool(expr.keywords),
                "condition": self.condition(cond, expr),
            })
        return out

    def stops(self, sched, code_var, plain):
        rules = getattr(sched, "termination_conds", None) or {}
        given = self.code.of("stops", code_var) if code_var else []
        changed = {scale_name(s) for s, c in rules.items() if not _is_default(s, c)}
        exprs = {}
        for f in given:
            if f.whole and isinstance(f.value, ast.Dict):
                exprs = {scale_name(getattr(k, "attr", getattr(k, "value", None))): v for k, v in zip(f.value.keys, f.value.values)}
        out = [
            {"scale": scale_name(s), "condition": self.condition(c, exprs.get(scale_name(s))), "default": scale_name(s) not in changed}
            for s, c in sorted(rules.items(), key=lambda sc: getattr(sc[0], "value", 0))
        ]
        line = given[-1].line if given else None
        editable = plain and code_var is not None and (not changed and not given or (
            len(given) == 1 and given[0].whole and not given[0].loop and isinstance(given[0].value, ast.Dict)))
        return out, editable, line


def _is_default(scale, cond) -> bool:
    kind = type(cond).__name__
    name = scale_name(scale)
    return (name == "RUN" and kind == "Never") or (
        name == "TRIAL" and kind == "AllHaveRun" and not cond.args
        and scale_name(_from_closure(cond, "time_scale") or "TRIAL") == "TRIAL")


def _from_closure(cond, name: str):
    func = getattr(cond, "func", None)
    code, cells = getattr(func, "__code__", None), getattr(func, "__closure__", None)
    if code is None or not cells or name not in code.co_freevars:
        return None
    try:
        return cells[code.co_freevars.index(name)].cell_contents
    except ValueError:
        return None


def _assigned(node) -> set[str]:
    return {n for t in node.targets for n in _names(t) if n} if isinstance(node, ast.Assign) else set()


def _names(node) -> list[str | None]:
    """The names in ``a`` or ``a, b``; None for anything that isn't one."""
    return [getattr(e, "id", None) for e in (node.elts if isinstance(node, ast.Tuple) else [node])]
