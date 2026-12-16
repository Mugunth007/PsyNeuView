"""A model's schedule, read from and written to its code (#770)."""

import shutil
from pathlib import Path

import pytest

from app.services import schedule_writer
from app.services.file_writer import apply_structural_change
from app.services.introspector import load_and_introspect
from app.services.run_counts import watch_run_counts

BACKEND = Path(__file__).parent.parent
DEMOS = BACKEND / "demos"

NESTED = """import psyneulink as pnl

x = pnl.TransferMechanism(name='hidden-1')
y = pnl.TransferMechanism(name='hidden-2')
inner = pnl.Composition(name='inner', pathways=[[x, y]])
start = pnl.TransferMechanism(name='start')
outer = pnl.Composition(name='outer', pathways=[[start, inner]])
"""


def write(source, action, **changes):
    return schedule_writer.apply(source, {"action": action, "composition": "comp", **changes})


def schedules(tmp_path, source):
    path = tmp_path / "model.py"
    path.write_text(source)
    model = load_and_introspect(str(path), use_sandbox=False)
    assert not model.get("error"), model.get("error")
    return {s["name"]: s for s in model["schedules"]}


SIMPLE = """import psyneulink as pnl

a = pnl.TransferMechanism(name='a')
b = pnl.TransferMechanism(name='b')
comp = pnl.Composition(name='comp', pathways=[[a, b]])
"""


# ── Reading ─────────────────────────────────────────────────────────────

def test_each_composition_has_its_own_schedule(tmp_path):
    source = NESTED + "inner.scheduler.add_condition(y, pnl.EveryNCalls(x, 3))\n"
    read = schedules(tmp_path, source)
    assert list(read) == ["outer", "inner"]  # outermost first
    assert read["outer"]["conditions"] == [] and read["inner"]["path"] == ["outer"]
    (condition,) = read["inner"]["conditions"]
    # Names that differ only in a number stay apart.
    assert condition["owner"] == "hidden-2" and condition["ownerVar"] == "y"
    assert condition["condition"]["args"]["dependency"] == {"node": "hidden-1", "varName": "x"}
    assert read["outer"]["order"] == [["start"], ["inner"]]


def test_a_condition_psyneulink_ignores_is_listed_apart(tmp_path):
    """On a projection, or on another composition's node: taken without a word, and no effect."""
    source = NESTED + (
        "outer.scheduler.add_condition(y, pnl.Never())\n"
        "outer.scheduler.add_condition(inner.projections[0], pnl.Never())\n"
    )
    read = schedules(tmp_path, source)["outer"]
    assert read["conditions"] == []
    assert {i["ownerKind"] for i in read["ignored"]} == {"projection", "other"}


def test_conditions_psyneulink_adds_by_itself_are_not_the_users(tmp_path):
    """Running a model gives every node a condition; only the code's count."""
    read = schedules(tmp_path, SIMPLE + "comp.run(inputs={a: [[1.0]]})\n")["comp"]
    assert read["conditions"] == []
    assert all(s["default"] for s in read["stops"])


def test_a_replaced_condition_says_which_line_it_replaced(tmp_path):
    read = schedules(tmp_path, SIMPLE + (
        "comp.scheduler.add_condition(b, pnl.AtPass(0))\ncomp.scheduler.add_condition(b, pnl.AtPass(1))\n"))["comp"]
    (condition,) = read["conditions"]
    assert condition["line"] == 7 and condition["replaced"] == [6]


@pytest.mark.parametrize("lines,why", [
    ("for n in (a, b):\n    comp.scheduler.add_condition(n, pnl.AtPass(0))\n", "way PsyNeuView can't"),
    ("if True:\n    comp.scheduler.add_condition(b, pnl.AtPass(0))\n", "loop or an if"),
    ("when = pnl.AtPass(0)\ncomp.scheduler.add_condition(b, when)\n", "by a name"),
    ("comp.scheduler.add_condition_set({b: pnl.AtPass(0)})\n", "way PsyNeuView can't"),
])
def test_what_cannot_be_changed_says_why(tmp_path, lines, why):
    read = schedules(tmp_path, SIMPLE + lines)["comp"]
    assert read["conditions"]
    for condition in read["conditions"]:
        assert condition["editable"] is False and why in condition["why"]
        assert condition["condition"]["type"] == "AtPass"


def test_a_custom_function_is_shown_as_its_code(tmp_path):
    read = schedules(tmp_path, SIMPLE + (
        "def ready(node):\n    return True\n\ncomp.scheduler.add_condition(b, pnl.While(ready, a))\n"))["comp"]
    condition = read["conditions"][0]["condition"]
    assert condition["type"] == "While" and condition["function"] == "ready"
    assert condition["code"] == "pnl.While(ready, a)"


def test_a_number_given_by_name_says_the_name():
    model = load_and_introspect(str(DEMOS / "stroop_with_control.py"), use_sandbox=False)
    hidden = next(c for c in model["schedules"][0]["conditions"] if c["owner"] == "COLOR HIDDEN")
    assert hidden["condition"]["args"]["n"] == 10 and hidden["condition"]["names"] == {"n": "settling_time"}


# ── Writing ─────────────────────────────────────────────────────────────

def test_a_condition_over_several_lines_is_removed_whole():
    """#770: only its first line went, and the model no longer loaded."""
    source = (DEMOS / "scheduling_demo.py").read_text()
    result = write(source, "remove_condition", owner_var="output")
    compile(result, "model", "exec")
    assert "pnl.AfterNCalls(sensor, 3)" not in result
    assert "pnl.AfterNode(processor)" in result  # its ordering condition stays
    start = source.index("comp.scheduler.add_condition(output, pnl.All(")
    assert result == source[:start] + source[source.index("))\n", start) + 3:]


def test_removing_takes_the_replaced_ones_too():
    """Otherwise the earlier one would come back into force."""
    source = SIMPLE + "comp.scheduler.add_condition(b, pnl.AtPass(0))\ncomp.scheduler.add_condition(b, pnl.AtPass(1))\n"
    assert write(source, "remove_condition", owner_var="b") == SIMPLE


def test_a_second_condition_can_join_the_first():
    source = SIMPLE + "comp.scheduler.add_condition(b, pnl.EveryNCalls(a, settling))  # why\n"
    new = {"type": "AtPass", "args": {"n": 0}}
    joined = write(source, "set_condition", owner_var="b",
                   condition={"type": "Any", "args": {"conditions": [{"keep": []}, new]}})
    assert "add_condition(b, pnl.Any(pnl.EveryNCalls(a, settling), pnl.AtPass(0)))  # why\n" in joined
    # and leave again
    alone = write(joined, "set_condition", owner_var="b", condition={"keep": [0]})
    assert alone == source


def test_a_list_written_one_to_a_line_stays_so():
    source = (DEMOS / "scheduling_demo.py").read_text()
    result = write(source, "set_condition", owner_var="output", condition={
        "type": "All", "args": {"conditions": [{"keep": [0]}, {"keep": [1]}, {"type": "AfterPass", "args": {"n": 1}}]}})
    assert result == source.replace(
        "    pnl.AfterNCalls(sensor, 3),\n", "    pnl.AfterNCalls(sensor, 3),\n    pnl.AfterPass(1),\n")


def test_it_goes_in_the_composition_it_is_for(tmp_path):
    """#770: it went to the file's first composition."""
    result = schedule_writer.apply(NESTED, {
        "action": "set_condition", "composition": "inner", "owner_var": "y",
        "condition": {"type": "EveryNCalls", "args": {"dependency": "x", "n": 2}}})
    assert "inner.scheduler.add_condition(y, pnl.EveryNCalls(x, 2))" in result
    assert schedules(tmp_path, result)["inner"]["conditions"][0]["owner"] == "hidden-2"


def test_it_is_written_where_the_model_is_built(tmp_path):
    """Inside the function that builds the model, before it returns or runs."""
    path = tmp_path / "ego.py"
    shutil.copy(DEMOS / "ego_coffee_shop.py", path)
    schedule = load_and_introspect(str(path), use_sandbox=False)["schedules"][0]
    assert schedule["codeVar"] == "ego"
    result = apply_structural_change(str(path), {
        "action": "set_condition", "composition": "ego", "owner_var": "prediction_layer",
        "condition": {"type": "AfterNCalls", "args": {"dependency": "em", "n": 1}}})
    assert "    ego.scheduler.add_condition(prediction_layer, pnl.AfterNCalls(em, 1))\n    return" in result.replace("\n\n", "\n")
    read = load_and_introspect(str(path), use_sandbox=False)["schedules"][0]
    assert read["conditions"][0]["editable"]


def test_a_run_in_the_code_comes_after_it():
    source = SIMPLE + "comp.run(inputs={a: [[1.0]]})\n"
    result = write(source, "set_condition", owner_var="b", condition={"type": "AtPass", "args": {"n": 0}})
    assert result.index("add_condition(b") < result.index("comp.run(")


@pytest.mark.parametrize("header,prefix", [
    ("import psyneulink as psy", "psy."), ("import psyneulink", "psyneulink."), ("from psyneulink import *", "")])
def test_it_spells_psyneulink_as_the_file_does(header, prefix):
    source = SIMPLE.replace("import psyneulink as pnl", header).replace("pnl.", prefix)
    result = write(source, "set_stop", scale="TRIAL", condition={"type": "AfterNPasses", "args": {"n": 3}})
    assert f"{prefix}TimeScale.TRIAL: {prefix}AfterNPasses(3)" in result
    assert "pnl." not in result


def test_a_stopping_rule_changes_where_the_code_sets_it(tmp_path):
    """#770: one set by ``termination_processing`` was left, and a second written after it."""
    source = (DEMOS / "hebbian_learning.py").read_text()
    changes = {"action": "set_stop", "composition": "hebbian_learning", "scale": "TRIAL"}
    result = schedule_writer.apply(source, {
        **changes, "condition": {"type": "AfterNCalls", "args": {"dependency": "feature_layer", "n": 4}}})
    assert result == source.replace("pnl.AfterNCalls(feature_layer, 2)", "pnl.AfterNCalls(feature_layer, 4)")
    gone = schedule_writer.apply(result, {**changes, "condition": None})
    assert "termination_processing" not in gone
    compile(gone, "model", "exec")


def test_the_other_stopping_rule_stays():
    one = write(SIMPLE, "set_stop", scale="TRIAL", condition={"type": "AfterPass", "args": {"n": 1}})
    two = write(one, "set_stop", scale="RUN", condition={"type": "AfterNTrials", "args": {"n": 2}})
    assert "pnl.TimeScale.TRIAL: pnl.AfterPass(1)" in two and "pnl.TimeScale.RUN: pnl.AfterNTrials(2)" in two
    assert write(write(two, "set_stop", scale="RUN", condition=None), "set_stop", scale="TRIAL", condition=None).count("termination") == 0


def test_the_mode_is_one_line_changed_in_place():
    exact = write(SIMPLE, "set_scheduler_mode", mode="EXACT_TIME")
    assert exact.count("comp.scheduler.mode = pnl.SchedulingMode.EXACT_TIME") == 1
    assert "scheduler.mode" not in write(exact, "set_scheduler_mode", mode="STANDARD")


@pytest.mark.parametrize("changes,why", [
    (dict(action="set_condition", owner_var="b", condition={"type": "AfterNode", "args": {"nodes": ["a"]}}), "separate"),
    # PsyNeuLink takes this and then fails the run with an AttributeError.
    (dict(action="set_condition", owner_var="b", condition={"type": "All", "args": {"conditions": [
        {"type": "AfterNode", "args": {"nodes": ["a"]}}]}}), "inside another"),
    (dict(action="set_condition", owner_var="b); import os; (", condition={"type": "Always"}), "variable name"),
    (dict(action="set_condition", owner_var="b", condition={"type": "AtPass", "args": {"n": {"name": "f()"}}}), "variable name"),
    (dict(action="set_stop", scale="PASS", condition={"type": "Always"}), "trial or a run"),
    (dict(action="set_scheduler_mode", mode="BOGUS"), "Unknown scheduler mode"),
    (dict(action="remove_condition", owner_var="b"), "no condition on b"),
])
def test_what_it_refuses(changes, why):
    with pytest.raises(ValueError, match=why):
        schedule_writer.apply(SIMPLE, {"composition": "comp", **changes})


def test_comments_inside_a_condition_are_not_lost():
    source = SIMPLE + "comp.scheduler.add_condition(b, pnl.All(\n    pnl.AtPass(0),  # first\n    pnl.Always(),\n))\n"
    with pytest.raises(ValueError, match="comments inside"):
        write(source, "set_condition", owner_var="b", condition={"keep": [0]})


# ── Counts from a run ───────────────────────────────────────────────────

def test_counts_are_the_schedulers_own_nested_ones_too():
    import psyneulink as pnl

    pnl.clear_registry()
    x, y, s = (pnl.TransferMechanism(name=n) for n in "xys")
    inner = pnl.Composition(name="inner", pathways=[[x, y]])
    inner.scheduler.add_condition(y, pnl.EveryNCalls(x, 3))
    outer = pnl.Composition(name="outer", pathways=[[s, inner]])
    kwargs = {"inputs": {s: [[1.0], [2.0]]}}
    counts = watch_run_counts(pnl, outer, kwargs)
    outer.run(**kwargs)
    result = {c["composition"]: c["nodes"] for c in counts.result(2)}
    assert result["outer"]["inner"] == {"total": 2, "least": 1, "most": 1}
    assert result["inner"] == {"x": {"total": 6, "least": 3, "most": 3}, "y": {"total": 2, "least": 1, "most": 1}}
    assert counts.result(3) is None  # trials it didn't see: say nothing


# ── Through the app ─────────────────────────────────────────────────────

def test_what_psyneulink_cannot_build_is_put_back(tmp_path):
    """The file is as it was, and the reason comes back."""
    from fastapi.testclient import TestClient

    from app.main import app

    path = tmp_path / "model.py"
    path.write_text(SIMPLE)
    reply = TestClient(app).post("/api/model/structural-change", json={"file_path": str(path), "changes": {
        "action": "set_condition", "composition": "comp", "owner_var": "b",
        "condition": {"type": "AfterNCalls", "args": {"dependency": "nobody", "n": 1}}}})
    assert reply.status_code == 400 and "nobody" in reply.json()["detail"]
    assert path.read_text() == SIMPLE


def test_an_order_that_goes_round_in_a_circle_is_put_back(tmp_path):
    """PsyNeuLink only warns, and then no node runs."""
    from fastapi.testclient import TestClient

    from app.main import app

    path = tmp_path / "model.py"
    path.write_text(ORDERED)
    reply = TestClient(app).post("/api/model/structural-change", json={"file_path": str(path), "changes": {
        "action": "set_ordering", "composition": "comp", "owner_var": "C",
        "condition": {"type": "WithNode", "args": {"node": "A"}}, "line": None}})
    assert reply.status_code == 400 and "circle" in reply.json()["detail"], reply.text
    assert path.read_text() == ORDERED


ORDERED = """import psyneulink as pnl

A = pnl.TransferMechanism(name='A')
B = pnl.TransferMechanism(name='B')
C = pnl.TransferMechanism(name='C')
D = pnl.TransferMechanism(name='D')
comp = pnl.Composition(name='comp')
comp.add_linear_processing_pathway([A, B, C])
comp.add_node(D)
"""


def test_the_one_chosen_takes_out_those_it_contradicts(tmp_path):
    """In one change: one goes, one keeps the nodes the two agree about."""
    source = ORDERED + (
        "comp.scheduler.add_condition(D, pnl.BeforeNodes(A, C))\n"
        "comp.scheduler.add_condition(A, pnl.AfterNode(D))\n"
    )
    new = write(source, "set_ordering", composition="comp", owner_var="D",
                condition={"type": "AfterNode", "args": {"nodes": ["A"]}}, line=None,
                drop=[{"owner_var": "D", "line": 10, "condition": {"type": "BeforeNode", "args": {"nodes": ["C"]}}},
                      {"owner_var": "A", "line": 11}])
    assert new == ORDERED + (
        "comp.scheduler.add_condition(D, pnl.BeforeNode(C))\n"
        "comp.scheduler.add_condition(D, pnl.AfterNode(A))\n"
    )
    schedule = schedules(tmp_path, new)["comp"]
    assert schedule["order"] == [["A"], ["D"], ["B"], ["C"]]


def test_taking_out_all_but_one_leaves_it_plain():
    source = SIMPLE + "comp.scheduler.add_condition(b, pnl.All(pnl.AtPass(1), pnl.AfterNCalls(a, 2)))\n"
    new = write(source, "set_condition", composition="comp", owner_var="b", condition={"keep": [1]})
    assert new.endswith("comp.scheduler.add_condition(b, pnl.AfterNCalls(a, 2))\n")
