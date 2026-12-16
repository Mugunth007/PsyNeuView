"""The order the Inspector shows is the order PsyNeuLink runs (#770), in every
bundled model that schedules something, nested compositions included.

Each model is read as the app reads it, then run by PsyNeuLink, and what its
schedulers say they ran is held against the order shown: every set of nodes
run together belongs to one step, steps go forwards within a pass, and only
nodes listed there run. ``scheduling_demo`` never ends a trial (its conditions wait for each other), so
every trial here is also stopped after 40 passes, and each program from outside.
"""

import json
import subprocess
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parent.parent
# The last is whether to run the model. The others can't be in a few seconds
# with no inputs given, or only in PyTorch mode, which has no scheduler: their
# schedulers are asked for the order on their own, without the nodes' work.
MODELS = [
    ("demos/scheduling_demo.py", True),
    ("demos/stroop_with_control.py", True),
    ("demos/nested_compositions.py", True),
    ("demos/episodic_memory.py", False),
    ("demos/ego_coffee_shop.py", False),
    ("reference_models/Giallanza2024_ego_study2.py", False),
]

READ = """
import json, sys
from app.services.introspector import load_and_introspect
print("RESULT" + json.dumps(load_and_introspect(sys.argv[1], use_sandbox=False)["schedules"], default=str))
"""

# Each scheduler hands out the sets it runs one by one: noted with the trial
# and pass its clock says.
RUN = """
import importlib.util, json, sys, warnings
warnings.filterwarnings("ignore")
import psyneulink as pnl
spec = importlib.util.spec_from_file_location("bundled", sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
found, ran = {}, {}

def watch(comp):
    if comp.name in found:
        return
    found[comp.name] = comp
    ran[comp.name] = []
    run, scheduler = comp.scheduler.run, comp.scheduler
    def noted(*args, **kwargs):
        context = kwargs.get("context") or pnl.Context(execution_id=comp.default_execution_id)
        for together in run(*args, **kwargs):
            clock = scheduler.get_clock(context).time
            ran[comp.name].append([clock.trial, clock.pass_, sorted(n.name for n in together)])
            yield together
    scheduler.run = noted
    for n in comp.nodes:
        if isinstance(n, pnl.Composition):
            watch(n)

for obj in list(vars(module).values()):
    if isinstance(obj, pnl.Composition):
        watch(obj)
outer, whole = json.loads(sys.argv[2]), sys.argv[3] == "run"
for name in (outer if whole else found):
    comp = found[name]
    ends = {pnl.TimeScale.TRIAL: pnl.Any(comp.termination_processing[pnl.TimeScale.TRIAL], pnl.AfterPass(40))}
    if whole:
        comp.run(num_trials=2, termination_processing=ends)
    else:
        list(comp.scheduler.run(termination_conds=ends))
print("RESULT" + json.dumps(ran))
"""


def program(code, *args):
    done = subprocess.run(
        [sys.executable, "-W", "ignore", "-c", code, *args], capture_output=True, text=True, timeout=300, cwd=BACKEND,
    )
    line = next((x for x in done.stdout.splitlines() if x.startswith("RESULT")), None)
    assert line, done.stderr[-2000:]
    return json.loads(line[6:])


@pytest.mark.parametrize("model,whole", MODELS)
def test_the_order_shown_is_the_order_run(model, whole):
    path = str(BACKEND / model)
    schedules = program(READ, path)
    ran = program(RUN, path, json.dumps([s["name"] for s in schedules if not s["path"]]), "run" if whole else "order")
    compared = 0
    for schedule in schedules:
        step_of = {n: i for i, step in enumerate(schedule["order"]) for n in step}
        before = None
        for trial, pass_, together in ran[schedule["name"]]:
            if not together:
                continue
            places = {step_of.get(n) for n in together}
            assert len(places) == 1 and None not in places, (schedule["name"], together, schedule["order"])
            now = (trial, pass_, places.pop())
            assert before is None or before[:2] != now[:2] or before[2] < now[2], (schedule["name"], before, now)
            before = now
            compared += 1
    assert compared
