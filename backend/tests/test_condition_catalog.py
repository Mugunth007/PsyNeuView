"""Every scheduling condition PsyNeuView offers, against real runs (#770).

For each one: the Inspector's change is written into a model's code, the code
is read back, and the model is run beside one written by hand. The order must
be the same, and must be what the sentence says. Runs happen in a separate
program with a time limit, stopped from outside: some conditions can keep a
trial going for ever.
"""

import ast
import json
import os
import subprocess
import sys
from pathlib import Path

import psyneulink as pnl
import pytest

from app.services import schedule_writer
from app.services.condition_catalog import catalog, condition_classes
from app.services.introspector import load_and_introspect

BACKEND = Path(__file__).parent.parent

# A feeds B; C stands alone. A trial is two or eight passes, so a condition
# shows its whole pattern instead of ending the trial.
MODEL = """import psyneulink as pnl

A = pnl.TransferMechanism(name='A')
B = pnl.TransferMechanism(name='B')
C = pnl.TransferMechanism(name='C')
comp = pnl.Composition(name='comp')
comp.add_linear_processing_pathway([A, B])
comp.add_node(C)
comp.scheduler.termination_conds = {pnl.TimeScale.TRIAL: pnl.AfterNPasses(%d)}
"""


def a(**args):
    return args


# type: (arguments, the same by hand, passes, trials, runs,
#        what B does: one character per pass, trials apart by a space)
# "B" ran on that pass, "." didn't.
NODE = {
    "AfterNCalls": (a(dependency="A", n=3), "pnl.AfterNCalls(A, 3)", 8, 1, 1, "..BBBBBB"),
    "EveryNCalls": (a(dependency="A", n=3), "pnl.EveryNCalls(A, 3)", 8, 1, 1, "..B..B.."),
    "AtNCalls": (a(dependency="A", n=3), "pnl.AtNCalls(A, 3)", 8, 1, 1, "..B....."),
    "AfterCall": (a(dependency="A", n=3), "pnl.AfterCall(A, 3)", 8, 1, 1, "...BBBBB"),
    "BeforeNCalls": (a(dependency="A", n=3), "pnl.BeforeNCalls(A, 3)", 8, 1, 1, "BB......"),
    "AfterNCallsCombined": (
        a(dependencies=["A", "C"], n=5), "pnl.AfterNCallsCombined(A, C, n=5)", 8, 1, 1, "..BBBBBB"),
    "AllHaveRun": (a(dependencies=["A", "C"]), "pnl.AllHaveRun(A, C)", 8, 1, 1, "BBBBBBBB"),
    "JustRan": (a(dependency="A"), "pnl.JustRan(A)", 8, 1, 1, "BBBBBBBB"),
    "WhenFinished": (a(dependency="A"), "pnl.WhenFinished(A)", 8, 1, 1, "BBBBBBBB"),
    "WhenFinishedAny": (a(dependencies=["A", "C"]), "pnl.WhenFinishedAny(A, C)", 8, 1, 1, "BBBBBBBB"),
    "WhenFinishedAll": (a(dependencies=["A", "C"]), "pnl.WhenFinishedAll(A, C)", 8, 1, 1, "BBBBBBBB"),
    "AtPass": (a(n=2), "pnl.AtPass(2)", 8, 1, 1, "..B....."),
    "BeforePass": (a(n=2), "pnl.BeforePass(2)", 8, 1, 1, "BB......"),
    "AfterPass": (a(n=2), "pnl.AfterPass(2)", 8, 1, 1, "...BBBBB"),
    "AfterNPasses": (a(n=2), "pnl.AfterNPasses(2)", 8, 1, 1, "..BBBBBB"),
    "EveryNPasses": (a(n=3), "pnl.EveryNPasses(3)", 8, 1, 1, "B..B..B."),
    # A and C are one step, and B's turn is the next, so step 3 falls in the
    # third pass when B hasn't run before it.
    "AtTimeStep": (a(n=3), "pnl.AtTimeStep(3)", 8, 1, 1, "..B....."),
    "BeforeTimeStep": (a(n=3), "pnl.BeforeTimeStep(3)", 8, 1, 1, "B......."),
    "AfterTimeStep": (a(n=3), "pnl.AfterTimeStep(3)", 8, 1, 1, "...BBBBB"),
    "AfterNTimeSteps": (a(n=3), "pnl.AfterNTimeSteps(3)", 8, 1, 1, "..BBBBBB"),
    "AtTrial": (a(n=1), "pnl.AtTrial(1)", 2, 3, 2, ".. BB .. .. BB .."),
    "BeforeTrial": (a(n=1), "pnl.BeforeTrial(1)", 2, 3, 2, "BB .. .. BB .. .."),
    "AfterTrial": (a(n=0), "pnl.AfterTrial(0)", 2, 3, 2, ".. BB BB .. BB BB"),
    "AfterNTrials": (a(n=2), "pnl.AfterNTrials(2)", 2, 3, 2, ".. .. BB .. .. BB"),
    "AtRun": (a(n=1), "pnl.AtRun(1)", 2, 2, 2, ".. .. BB BB"),
    "AfterRun": (a(n=0), "pnl.AfterRun(0)", 2, 2, 2, ".. .. BB BB"),
    "AfterNRuns": (a(n=1), "pnl.AfterNRuns(1)", 2, 2, 2, ".. .. BB BB"),
    "AtTrialStart": (a(), "pnl.AtTrialStart()", 2, 2, 1, "B. B."),
    "AtTrialNStart": (a(n=1), "pnl.AtTrialNStart(1)", 2, 3, 1, ".. B. .."),
    "AtRunStart": (a(), "pnl.AtRunStart()", 2, 2, 2, "BB .. BB .."),
    "AtRunNStart": (a(n=1), "pnl.AtRunNStart(1)", 2, 2, 2, ".. .. BB .."),
    "Threshold": (
        a(dependency="A", parameter="value", threshold=0.5, comparator=">="),
        "pnl.Threshold(A, 'value', 0.5, '>=')", 2, 2, 1, "BB BB"),
    "Always": (a(), "pnl.Always()", 8, 1, 1, "BBBBBBBB"),
    "Never": (a(), "pnl.Never()", 8, 1, 1, "........"),
    "All": (
        a(conditions=[{"type": "AfterPass", "args": a(n=1)}, {"type": "BeforePass", "args": a(n=4)}]),
        "pnl.All(pnl.AfterPass(1), pnl.BeforePass(4))", 8, 1, 1, "..BB...."),
    "Any": (
        a(conditions=[{"type": "AtPass", "args": a(n=1)}, {"type": "AtPass", "args": a(n=4)}]),
        "pnl.Any(pnl.AtPass(1), pnl.AtPass(4))", 8, 1, 1, ".B..B..."),
    "Not": (a(condition={"type": "AtPass", "args": a(n=1)}), "pnl.Not(pnl.AtPass(1))", 8, 1, 1, "B.BBBBBB"),
    "NWhen": (
        a(condition={"type": "AfterPass", "args": a(n=0)}, n=2), "pnl.NWhen(pnl.AfterPass(0), 2)",
        4, 2, 1, ".BB. ...."),
    "TimeInterval": (a(repeat="2 ms"), "pnl.TimeInterval(repeat='2 ms')", 8, 1, 1, None),
}
SCALES = {
    "AfterNCalls": (a(dependency="A", n=3, time_scale="RUN"), "pnl.AfterNCalls(A, 3, time_scale=pnl.TimeScale.RUN)",
                    2, 3, 2, ".. BB BB .. BB BB"),
    "AtPass": (a(n=3, time_scale="RUN"), "pnl.AtPass(3, pnl.TimeScale.RUN)", 2, 3, 2, ".. .B .. .. .B .."),
}
# With a fourth node, D, that stands alone too.
ORDERING = {
    "BeforeNode": ("C", ["A"], "[CD] [A] [B]"),
    "BeforeNodes": ("C", ["A", "D"], "[C] [AD] [B]"),
    "AfterNode": ("C", ["B"], "[AD] [B] [C]"),
    "AfterNodes": ("C", ["B", "D"], "[AD] [B] [C]"),
    "WithNode": ("C", ["B"], "[AD] [BC]"),
    "AddEdgeTo": ("C", ["B"], "[ACD] [B]"),
    "RemoveEdgeFrom": ("B", ["A"], "[ABCD]"),
}
# How a trial ends under each rule offered for it: what ran in it.
STOPS = {
    "AfterNCalls": (a(dependency="A", n=2), "pnl.AfterNCalls(A, 2)"),
    "AtNCalls": (a(dependency="A", n=2), "pnl.AtNCalls(A, 2)"),
    "AfterCall": (a(dependency="A", n=2), "pnl.AfterCall(A, 2)"),
    "AfterNCallsCombined": (a(dependencies=["A", "B"], n=4), "pnl.AfterNCallsCombined(A, B, n=4)"),
    "AllHaveRun": (a(dependencies=["A"]), "pnl.AllHaveRun(A)"),
    "AtPass": (a(n=2), "pnl.AtPass(2)"),
    "AfterPass": (a(n=2), "pnl.AfterPass(2)"),
    "AfterNPasses": (a(n=2), "pnl.AfterNPasses(2)"),
    "AtTimeStep": (a(n=3), "pnl.AtTimeStep(3)"),
    "AfterTimeStep": (a(n=3), "pnl.AfterTimeStep(3)"),
    "AfterNTimeSteps": (a(n=3), "pnl.AfterNTimeSteps(3)"),
    "Threshold": (a(dependency="A", parameter="value", threshold=0.5, comparator=">="),
                  "pnl.Threshold(A, 'value', 0.5, '>=')"),
}

# Runs each model file it is given and prints, per trial, the steps.
RUNNER = """
import json, runpy, sys, warnings
warnings.filterwarnings('ignore')
import psyneulink as pnl
out = {}
for path, trials, runs in json.loads(sys.stdin.read()):
    pnl.clear_registry()
    try:
        m = runpy.run_path(path)
        comp, A, C = m['comp'], m['A'], m['C']
        ends = []
        record = lambda: comp.scheduler.execution_list.get('comp', [])
        for _ in range(runs):
            comp.run(inputs={A: [[1.]] * trials, C: [[1.]] * trials}, call_after_trial=lambda: ends.append(len(record())))
        steps = [''.join(sorted(n.name for n in s)) for s in record()]
        out[path] = [steps[a:b] for a, b in zip([0] + ends, ends)]
    except Exception as e:
        out[path] = f'{type(e).__name__}: {e}'
print('RESULT' + json.dumps(out))
"""


def run_all(cases, timeout=240):
    done = subprocess.run(
        [sys.executable, "-W", "ignore", "-c", RUNNER], input=json.dumps([[str(p), t, r] for p, t, r in cases]),
        capture_output=True, text=True, timeout=timeout, env={**os.environ, "PYTHONPATH": str(BACKEND)})
    line = next((x for x in done.stdout.splitlines() if x.startswith("RESULT")), None)
    assert line, done.stderr[-2000:]
    return json.loads(line[6:])


def pattern(trials):
    """B's passes: every pass starts with A (and C) running."""
    out = []
    for steps in trials:
        row = ""
        for step in steps:
            if "A" in step:
                row += "."
            if "B" in step:
                row = row[:-1] + "B"
        out.append(row)
    return " ".join(out)


def changed(source, **changes):
    result = schedule_writer.apply(source, {"composition": "comp", **changes})
    ast.parse(result)
    return result


@pytest.fixture(scope="module")
def ran(tmp_path_factory):
    """Each case's two models, run together in one program."""
    folder = tmp_path_factory.mktemp("schedules")
    cases, n = {}, 0

    def both(key, written, by_hand, trials, runs):
        nonlocal n
        paths = []
        for source in (written, by_hand):
            path = folder / f"model_{n}.py"
            path.write_text(source)
            paths.append(path)
            n += 1
        cases[key] = (paths, trials, runs)

    for kind, table in (("node", NODE), ("scale", SCALES)):
        for name, (args, hand, passes, trials, runs, _) in table.items():
            base = MODEL % passes
            both((kind, name), changed(base, action="set_condition", owner_var="B", condition={"type": name, "args": args}),
                 base + f"comp.scheduler.add_condition(B, {hand})\n", trials, runs)
    for name, (owner, nodes, _) in ORDERING.items():
        base = MODEL % 1 + "D = pnl.TransferMechanism(name='D')\ncomp.add_node(D)\n"
        both(("order", name), changed(base, action="set_ordering", owner_var=owner, condition={"type": name, "args": a(nodes=nodes)}),
             base + f"comp.scheduler.add_condition({owner}, pnl.{name}({', '.join(nodes)}))\n", 1, 1)
    plain = MODEL.rsplit("comp.scheduler", 1)[0]
    for name, (args, hand) in STOPS.items():
        both(("stop", name), changed(plain, action="set_stop", scale="TRIAL", condition={"type": name, "args": args}),
             plain + f"comp.termination_processing = {{pnl.TimeScale.TRIAL: {hand}}}\n", 1, 1)
    results = run_all([(p, t, r) for paths, t, r in cases.values() for p in paths])
    return {key: ([p.read_text() for p in paths], [results[str(p)] for p in paths]) for key, (paths, _, _) in cases.items()}


@pytest.mark.parametrize("kind,name", [("node", n) for n in NODE] + [("scale", n) for n in SCALES])
def test_a_node_runs_as_the_sentence_says(ran, kind, name):
    sources, (written, by_hand) = ran[(kind, name)]
    assert isinstance(written, list), (written, sources[0])
    assert written == by_hand
    expected = (NODE if kind == "node" else SCALES)[name][-1]
    if expected is not None:
        assert pattern(written) == expected


@pytest.mark.parametrize("name", ORDERING)
def test_an_ordering_condition_orders_as_it_says(ran, name):
    sources, (written, by_hand) = ran[("order", name)]
    assert written == by_hand, sources[0]
    assert " ".join(f"[{step}]" for step in written[0]) == ORDERING[name][2]


@pytest.mark.parametrize("name", STOPS)
def test_a_stopping_rule_ends_the_trial_as_by_hand(ran, name):
    sources, (written, by_hand) = ran[("stop", name)]
    assert isinstance(written, list), (written, sources[0])
    assert written == by_hand
    assert written[0], "the trial ended before anything ran"


def test_every_condition_offered_for_a_node_is_tried_here():
    offered = {e["type"] for e in catalog(pnl)["conditions"] if e["node"]}
    assert offered == set(NODE) | set(ORDERING)


def test_every_stopping_rule_offered_is_tried_or_accounted_for():
    offered = {e["type"] for e in catalog(pnl)["conditions"] if e["stop"]}
    # The rest are tried as stopping rules elsewhere or need more than these
    # nodes: trials rules end a run, "finished" needs a node that takes time.
    run_rules = {"AtTrial", "AfterTrial", "AfterNTrials"}
    finished = {"WhenFinished", "WhenFinishedAny", "WhenFinishedAll", "TimeTermination"}
    assert offered == set(STOPS) | run_rules | finished | {"All", "Any", "Not"}


def test_the_list_is_read_from_this_psyneulink():
    """A class PsyNeuLink adds is listed, as one this list has no words for."""
    class Holder:
        pass

    fake = Holder()
    fake.__dict__.update({n: getattr(pnl, n) for n in dir(pnl)})

    class AfterTheRain(pnl.Condition):
        def __init__(self, n):
            super().__init__(lambda: True)

    fake.AfterTheRain = AfterTheRain
    entry = next(e for e in catalog(fake)["conditions"] if e["type"] == "AfterTheRain")
    assert entry["known"] is False and entry["node"] is False
    assert len(catalog(pnl)["conditions"]) == len(condition_classes(pnl))


def test_every_sentence_names_every_argument():
    """Nothing the code says may be missing from the sentence."""
    unsaid = {"rtol"}  # shown as its code, see schedule.ts
    for entry in catalog(pnl)["conditions"]:
        if not entry["known"] or entry["type"] == "TimeInterval":
            continue
        words = entry["sentence"] + entry.get("note", "")
        for arg in entry["args"]:
            if arg["kind"] != "other" and arg["name"] not in unsaid and arg["name"] != "time_scale":
                name = "nodes" if arg["name"] == "node" else arg["name"]
                assert f"{{{name}" in words, (entry["type"], arg["name"])


@pytest.mark.parametrize("kind,name", [("node", n) for n in NODE] + [("scale", n) for n in SCALES])
def test_a_condition_reads_back_as_it_was_written(tmp_path, kind, name):
    args, hand, *_ = (NODE if kind == "node" else SCALES)[name]
    path = tmp_path / "model.py"
    path.write_text(changed(MODEL % 2, action="set_condition", owner_var="B", condition={"type": name, "args": args}))
    model = load_and_introspect(str(path), use_sandbox=False)
    (entry,) = model["schedules"][0]["conditions"]
    assert entry["owner"] == "B" and entry["editable"] and entry["source"] == "code"
    assert _spec(entry["condition"]) == {"type": name, "args": args}
    # Edited as read, it is the same code again; removed, the file is as it was.
    again = changed(path.read_text(), action="set_condition", owner_var="B", condition=_spec(entry["condition"]))
    assert again == path.read_text()
    assert changed(again, action="remove_condition", owner_var="B") == MODEL % 2


def _spec(condition):
    """What the reader says, as the writer takes it."""
    def value(v):
        if isinstance(v, dict):
            return _spec(v) if "type" in v else v["varName"]
        return [value(x) for x in v] if isinstance(v, list) else v

    return {"type": condition["type"], "args": {k: value(v) for k, v in condition["args"].items()}}


def test_the_pages_tests_use_this_list():
    """frontend/src/utils/schedule.test.ts reads a copy of the list, so its
    sentences are the app's. Write it again with PNV_WRITE_CATALOG=1."""
    path = BACKEND.parent / "frontend" / "src" / "utils" / "__fixtures__" / "conditionCatalog.json"
    now = {**catalog(pnl), "pnlVersion": "test"}
    if os.environ.get("PNV_WRITE_CATALOG"):
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps(now, indent=1) + "\n")
    assert json.loads(path.read_text()) == now
