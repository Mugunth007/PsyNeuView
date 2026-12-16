"""What PsyNeuLink does with schedules that go wrong (#770).

The page warns about contradicting orders, orders against the model's arrows,
and nodes that can never run (frontend/src/utils/scheduleChecks.ts). Its tests
read ``scheduleCases.json``: each model here, its schedule as the app reads
it, and what happened when PsyNeuLink ran it. This test makes the same file
again from real runs, so a warning can't drift from what PsyNeuLink does.

Write it again with PNV_WRITE_CASES=1. No trial can go on for ever: each is
stopped after a set number of passes, and the program from outside.
"""

import json
import os
import random
import subprocess
import sys
from pathlib import Path

BACKEND = Path(__file__).parent.parent
FILE = BACKEND.parent / "frontend" / "src" / "utils" / "__fixtures__" / "scheduleCases.json"

# A feeds B feeds C, and D stands alone. {name: [(node, condition)] or with a stopping rule}
CHAIN = ["AB", "BC"]
CASES = {
    "no conditions": ([], None),
    "two different passes": ([("B", "All(pnl.AtPass(1), pnl.AtPass(3))")], None),
    "two passes, either": ([("B", "Any(pnl.AtPass(1), pnl.AtPass(3))")], None),
    "two passes, nested": ([("B", "All(pnl.AtPass(1), pnl.All(pnl.AfterPass(0), pnl.AtPass(3)))")], None),
    "a pass before and after": ([("B", "All(pnl.BeforePass(2), pnl.AfterPass(1))")], None),
    "odd and even": ([("B", "All(pnl.EveryNPasses(2), pnl.Not(pnl.EveryNPasses(2)))")], None),
    "every second and every third": ([("B", "All(pnl.EveryNPasses(2), pnl.EveryNPasses(3), pnl.AfterPass(0))")], None),
    "passes of a trial and of a run": ([("B", "All(pnl.AtPass(1), pnl.AtPass(5, pnl.TimeScale.RUN))")], None),
    "two counts of one node": ([("B", "All(pnl.AtNCalls(A, 1), pnl.AtNCalls(A, 3))")], None),
    "counts of two nodes": ([("B", "All(pnl.AtNCalls(A, 2), pnl.AtNCalls(D, 2))")], None),
    "each waits for the other": ([("A", "AfterNCalls(D, 1)"), ("D", "AfterNCalls(A, 1)")], None),
    "three in a ring": ([("A", "AfterNCalls(D, 1)"), ("B", "EveryNCalls(A, 1)"), ("D", "AllHaveRun(A, B)")], None),
    "one may start without the other": ([("A", "AfterNCalls(D, 1)"), ("D", "Any(pnl.AtPass(0), pnl.AfterNCalls(A, 1))")], None),
    "a node waits for itself": ([("D", "EveryNCalls(D, 1)")], None),
    "a node runs until it has run": ([("D", "BeforeNCalls(D, 2)")], None),
    "every node has run": ([("B", "AllHaveRun()")], None),
    "never": ([("B", "Never()")], None),
    "never, with a stopping rule": ([("B", "Never()")], "AfterPass(1)"),
    "never, stopping on it": ([("B", "Never()")], "AfterNCalls(C, 1)"),
    "not always": ([("B", "Not(pnl.Always())")], None),
    "not at two passes": ([("B", "All(pnl.Not(pnl.AtPass(0)), pnl.Not(pnl.AtPass(1)))")], None),
    "only the first never": ([("B", "NWhen(pnl.Never(), 2)")], None),
    "first of two trials": ([("B", "AtTrialNStart(1)")], "AfterPass(1)"),
    "two trials at once": ([("B", "All(pnl.AtTrial(0), pnl.AtTrial(1))")], "AfterPass(1)"),
    "just ran, in the first step": ([("A", "JustRan(D)")], None),
    "just ran, in a later step": ([("B", "JustRan(A)")], None),
    "finished": ([("B", "All(pnl.WhenFinished(A), pnl.AfterNCalls(A, 3))")], None),
    # The order
    "before and after": ([("A", "BeforeNode(D)"), ("A", "AfterNode(D)")], None),
    "after and before": ([("A", "AfterNode(D)"), ("A", "BeforeNode(D)")], None),
    "each before the other": ([("A", "BeforeNode(D)"), ("D", "BeforeNode(A)")], None),
    "with and before": ([("A", "WithNode(D)"), ("A", "BeforeNode(D)")], None),
    "before and with": ([("A", "BeforeNode(D)"), ("A", "WithNode(D)")], None),
    "after and free of": ([("D", "AfterNode(A)"), ("D", "RemoveEdgeFrom(A)")], None),
    "orders that agree": ([("D", "AfterNode(A)"), ("D", "BeforeNode(C)")], None),
    "against an arrow": ([("A", "AfterNode(B)")], None),
    "against two arrows": ([("C", "BeforeNode(A)")], None),
    "with the node it feeds": ([("A", "WithNode(B)")], None),
    "along an arrow": ([("B", "AfterNode(A)")], None),
}
# Orders that only go round in a circle together, in a model with no arrows.
APART = {"round in a circle": ([("A", "BeforeNode(B)"), ("B", "BeforeNode(C)"), ("C", "BeforeNode(A)")], None)}

PASSES = 60  # more than any case's numbers need
RUNNER = """
import importlib.util, json, sys, warnings
from pathlib import Path
warnings.filterwarnings('ignore')
import psyneulink as pnl
from app.services.introspector import _build_line_map, _build_name_index
from app.services.fresh_source import module_spec
from app.services.schedule_reader import read_schedules
folder, passes = Path(sys.argv[1]), int(sys.argv[2])
class StillGoing(Exception): pass
out = {}
for name, source in json.loads(sys.stdin.read()).items():
    pnl.clear_registry()
    path = folder / 'model.py'; path.write_text(source)
    spec = module_spec('m', str(path))  # never a cached copy of the last model
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    (schedule,) = read_schedules(pnl, m, {'comp': m.comp}, source, _build_line_map(source), _build_name_index(source, vars(m)))
    seen = [0]
    def after_pass():
        seen[0] += 1
        if seen[0] > passes: raise StillGoing
    def new_trial(): seen[0] = 0
    inputs = {n: [[1.]] * 3 for n in m.comp.get_nodes_by_role(pnl.NodeRole.INPUT)}
    still = False
    try:
        for _ in range(2): m.comp.run(inputs=inputs, call_after_pass=after_pass, call_before_trial=new_trial)
    except StillGoing: still = True
    except Exception as e:  # PsyNeuLink itself failed: nothing to learn about the nodes
        out[name] = dict(schedule=schedule, fails=type(e).__name__)
        continue
    record = m.comp.scheduler.execution_list.get('comp', [])
    ran = {n.name for step in record for n in step}
    if still:  # a trial that never ends hides the later ones: end them, to see whether the node ever runs
        m.comp.scheduler.termination_conds = {pnl.TimeScale.TRIAL: pnl.AfterNPasses(12)}
        try:
            for _ in range(2): m.comp.run(inputs=inputs)
        except Exception as e:
            out[name] = dict(schedule=schedule, fails=type(e).__name__)
            continue
        ran |= {n.name for step in m.comp.scheduler.execution_list.get('comp', []) for n in step}
    out[name] = dict(schedule=schedule, neverRan=[n['name'] for n in schedule['nodes'] if n['name'] not in ran], stillGoing=still)
print('RESULT' + json.dumps(out))
"""


def model(arrows, conditions, stop):
    lines = ["import psyneulink as pnl", ""]
    lines += [f"{n} = pnl.TransferMechanism(name='{n}')" for n in "ABCD"]
    lines += ["comp = pnl.Composition(name='comp')", "comp.add_nodes([A, B, C, D])"]
    lines += [f"comp.add_projection(pnl.MappingProjection(sender={a}, receiver={b}), sender={a}, receiver={b})" for a, b in arrows]
    lines += [f"comp.scheduler.add_condition({n}, pnl.{c})" for n, c in conditions]
    if stop:
        lines.append(f"comp.scheduler.termination_conds = {{pnl.TimeScale.TRIAL: pnl.{stop}}}")
    return "\n".join(lines) + "\n"


def tried(models, folder, timeout=300):
    done = subprocess.run(
        [sys.executable, "-W", "ignore", "-c", RUNNER, str(folder), str(PASSES)], input=json.dumps(models),
        capture_output=True, text=True, timeout=timeout, env={**os.environ, "PYTHONPATH": str(BACKEND)})
    line = next((x for x in done.stdout.splitlines() if x.startswith("RESULT")), None)
    assert line, done.stderr[-3000:]
    return json.loads(line[6:])


def at_random(seed):
    """A model with conditions put together by chance, to try warnings no one thought of."""
    rng = random.Random(seed)

    def one(depth=0):
        kind = rng.choice(["pass", "pass", "calls", "calls", "calls", "every", "have", "trial", "simple", "join", "not"])
        node = rng.choice("ABCD")
        if kind == "pass":
            return f"{rng.choice(['AtPass', 'BeforePass', 'AfterPass', 'AfterNPasses', 'EveryNPasses'])}({rng.randint(1, 3)})"
        if kind == "calls":
            return f"{rng.choice(['AtNCalls', 'BeforeNCalls', 'AfterNCalls', 'AfterCall'])}({node}, {rng.randint(1, 3)})"
        if kind == "every":
            return rng.choice([f"EveryNCalls({node}, {rng.randint(1, 2)})", f"JustRan({node})"])
        if kind == "have":
            return f"AllHaveRun({', '.join(rng.sample('ABCD', rng.randint(1, 3)))})"
        if kind == "trial":
            return f"{rng.choice(['AtTrial', 'AfterTrial'])}({rng.randint(0, 1)})"
        if kind == "simple" or depth > 1:
            return rng.choice(["Never()", "Always()", "AtTrialStart()"])
        if kind == "not":
            return f"Not(pnl.{one(depth + 1)})"
        return f"{rng.choice(['All', 'All', 'Any'])}(pnl.{one(depth + 1)}, pnl.{one(depth + 1)})"

    conditions = [(n, one()) for n in rng.sample("ABCD", rng.randint(1, 3))]
    return model(rng.choice([CHAIN, [], ["AB", "AC"]]), conditions, rng.choice([None, None, "AfterPass(4)", f"AfterNCalls({rng.choice('ABCD')}, 2)"]))


def test_the_pages_warnings_are_checked_against_these_runs(tmp_path):
    models = {name: model(CHAIN, *case) for name, case in CASES.items()}
    models |= {name: model([], *case) for name, case in APART.items()}
    models |= {f"by chance {seed}": at_random(seed) for seed in range(int(os.environ.get("PNV_CASES", 40)))}
    now = tried(models, tmp_path, timeout=900)
    if os.environ.get("PNV_WRITE_CASES"):
        target = Path(os.environ["PNV_WRITE_CASES"]) if len(os.environ["PNV_WRITE_CASES"]) > 1 else FILE
        target.write_text("{\n" + ",\n".join(f"{json.dumps(k)}: {json.dumps(v)}" for k, v in now.items()) + "\n}\n")
        return
    assert json.loads(FILE.read_text()) == now
