"""The one list of PsyNeuLink's scheduling conditions (#770).

Which conditions there are, and what each one takes, is read from the
PsyNeuLink in use: every public condition class in ``pnl``, with its
constructor's arguments. ``_WORDS`` adds what PsyNeuLink can't say itself: the
plain words, the group, and where each makes sense. A class PsyNeuLink has and
``_WORDS`` doesn't is still listed, as ``known: False``: the app shows it as
its code and doesn't offer it.

The words are checked against real runs in ``tests/test_condition_catalog.py``;
change a sentence only together with that test. Sentences are fragments that
follow both "Runs …" and "A trial ends …". ``{name}`` is one of the condition's
arguments, ``{n|time|times}`` is the number followed by the word for one or for
several. The page fills them in (``frontend/src/utils/schedule.ts``).
"""

from __future__ import annotations

import inspect

GROUPS = [
    ("nodes", "After another node"),
    ("time", "By pass, step, trial or run"),
    ("value", "By value"),
    ("simple", "Always or never"),
    ("combine", "Combine"),
    ("clock", "By model time"),
    ("order", "Order of nodes"),
    ("other", "Others in this PsyNeuLink"),
]

_CALLS = "Counted afresh in each trial."
_PASSES = "Passes count from 0: the first is pass 0."
_STEPS = "A step is one set of nodes running together. Steps count from 0."
_TRIALS = "Trials count from 0: the first is trial 0."
_RUNS = "Runs count from 0: the first is run 0."
_FINISHED = (
    "Most nodes count as finished from the start. A DDM, or a node with a "
    "termination threshold, has finished only once it gets there."
)

# name -> group, label (a menu row), sentence, and optionally:
#   note    what a sentence alone would leave unclear
#   node    False: not offered for a node
#   stop    True: offered as a stopping rule for a trial or a run. The others
#           crash the run, end a trial before anything runs, or never end one
#   least   the smallest number it takes (1 unless said)
#   start   the number it is offered with
_WORDS: dict[str, dict] = {
    "AfterNCalls": dict(
        group="nodes", label="After it has run N times", stop=True,
        sentence="after {dependency} has run {n|time|times}",
        note=f"Then on every pass until the trial ends. {_CALLS}"),
    "EveryNCalls": dict(
        group="nodes", label="Every N times it runs",
        sentence="each time {dependency} has run {n|more time|more times}", one="each time {dependency} has run", note=_CALLS),
    "AtNCalls": dict(
        group="nodes", label="When it has run exactly N times", stop=True,
        sentence="when {dependency} has run exactly {n|time|times}", note=_CALLS),
    "AfterCall": dict(
        group="nodes", label="After it has run more than N times", stop=True,
        sentence="after {dependency} has run more than {n|time|times}", note=_CALLS),
    "BeforeNCalls": dict(
        group="nodes", label="Until it has run N times",
        sentence="until {dependency} has run {n|time|times}", note=_CALLS),
    "AfterNCallsCombined": dict(
        group="nodes", label="After several have run N times between them", stop=True, start=2,
        sentence="after {dependencies} have run {n|time|times} between them",
        one_of="after {dependencies} has run {n|time|times}", note=_CALLS),
    "AllHaveRun": dict(
        group="nodes", label="After several have all run", stop=True,
        sentence="after {dependencies} have all run", one_of="after {dependencies} has run",
        none="when every node has run", note=_CALLS),
    "JustRan": dict(
        group="nodes", label="Right after it runs",
        sentence="right after {dependency} runs", note="Only if it ran in the step just before."),
    "WhenFinished": dict(
        group="nodes", label="When it has finished", stop=True,
        sentence="when {dependency} has finished", note=_FINISHED),
    "WhenFinishedAny": dict(
        group="nodes", label="When any of several has finished", stop=True,
        sentence="when any of {dependencies} has finished", one_of="when {dependencies} has finished",
        none="when any node has finished", note=_FINISHED),
    "WhenFinishedAll": dict(
        group="nodes", label="When several have all finished", stop=True,
        sentence="when {dependencies} have all finished", one_of="when {dependencies} has finished",
        none="when every node has finished", note=_FINISHED),
    "AtPass": dict(group="time", label="On pass N", least=0, start=0, stop=True,
                   sentence="on pass {n} of each {time_scale}", note=_PASSES),
    "BeforePass": dict(group="time", label="Before pass N",
                       sentence="before pass {n} of each {time_scale}", note=_PASSES),
    "AfterPass": dict(group="time", label="After pass N", least=0, start=0, stop=True,
                      sentence="after pass {n} of each {time_scale}", note=_PASSES),
    "AfterNPasses": dict(group="time", label="After N passes", stop=True,
                         sentence="after {n|pass|passes} of each {time_scale}"),
    "EveryNPasses": dict(group="time", label="Every N passes", start=2,
                         sentence="every {n} passes of each {time_scale}", one="on every pass of each {time_scale}",
                         note="Starting with the first pass."),
    "AtTimeStep": dict(group="time", label="On step N", least=0, start=0, stop=True,
                       sentence="on step {n} of each {time_scale}", note=_STEPS),
    "BeforeTimeStep": dict(group="time", label="Before step N",
                           sentence="before step {n} of each {time_scale}", note=_STEPS),
    "AfterTimeStep": dict(group="time", label="After step N", least=0, start=0, stop=True,
                          sentence="after step {n} of each {time_scale}", note=_STEPS),
    "AfterNTimeSteps": dict(group="time", label="After N steps", stop=True,
                            sentence="after {n|step|steps} of each {time_scale}",
                            note="A step is one set of nodes running together."),
    "AtTrial": dict(group="time", label="On trial N", least=0, start=0, stop=True,
                    sentence="on trial {n} of each {time_scale}", note=_TRIALS),
    "BeforeTrial": dict(group="time", label="Before trial N",
                        sentence="before trial {n} of each {time_scale}", note=_TRIALS),
    "AfterTrial": dict(group="time", label="After trial N", least=0, start=0, stop=True,
                       sentence="after trial {n} of each {time_scale}", note=_TRIALS),
    "AfterNTrials": dict(group="time", label="After N trials", stop=True,
                         sentence="after {n|trial|trials} of each {time_scale}"),
    "AtRun": dict(group="time", label="On run N", least=0, start=0, sentence="on run {n}", note=_RUNS),
    "AfterRun": dict(group="time", label="After run N", least=0, start=0, sentence="after run {n}", note=_RUNS),
    "AfterNRuns": dict(group="time", label="After N runs", sentence="after {n|run|runs}"),
    "AtTrialStart": dict(group="time", label="On the first pass of each trial",
                         sentence="on the first pass of each trial"),
    "AtTrialNStart": dict(group="time", label="On the first pass of trial N", least=0, start=0,
                          sentence="on the first pass of trial {n}", note=_TRIALS),
    "AtRunStart": dict(group="time", label="On the first trial of each run",
                       sentence="on the first trial of each run"),
    "AtRunNStart": dict(group="time", label="On the first trial of run N", least=0, start=0,
                        sentence="on the first trial of run {n}", note=_RUNS),
    "Threshold": dict(
        group="value", label="When a node's value passes a threshold", stop=True,
        sentence="when {dependency}'s {parameter}{indices} is {comparator} {threshold}{atol}"),
    "Always": dict(group="simple", label="On every pass", sentence="on every pass",
                   note="Even if the nodes before it haven't run."),
    "Never": dict(group="simple", label="Never", sentence="never"),
    "All": dict(group="combine", label="All of these are true", stop=True,
                sentence="when all of these are true: {conditions}", pair="when both are true: {conditions}"),
    "And": dict(group="combine", label="All of these are true", same_as="All",
                sentence="when all of these are true: {conditions}", pair="when both are true: {conditions}"),
    "Any": dict(group="combine", label="Any of these is true", stop=True,
                sentence="when any of these is true: {conditions}", pair="when either is true: {conditions}"),
    "Or": dict(group="combine", label="Any of these is true", same_as="Any",
               sentence="when any of these is true: {conditions}", pair="when either is true: {conditions}"),
    "Not": dict(group="combine", label="This isn't true", stop=True,
                sentence="whenever this isn't true: {condition}"),
    "NWhen": dict(group="combine", label="Only the first N times this is true",
                  sentence="only the first {n|time|times} this is true: {condition}",
                  note="Counted once for all trials and runs, not afresh in each."),
    "TimeInterval": dict(
        group="clock", label="Every so much time", sentence="{interval}",
        note="In model time, not seconds on a clock. Not for a composition inside another."),
    "TimeTermination": dict(
        group="clock", label="After an amount of time", node=False, stop=True, sentence="after {t} of model time",
        note="Use it with a time interval on a node. Without one, the trial ends before anything runs."),
    "BeforeNode": dict(group="order", label="Before another node", sentence="before {nodes} in each pass"),
    "BeforeNodes": dict(group="order", label="Before several nodes", sentence="before {nodes} in each pass"),
    "AfterNode": dict(group="order", label="After another node", sentence="after {nodes} in each pass"),
    "AfterNodes": dict(group="order", label="After several nodes", sentence="after {nodes} in each pass"),
    "WithNode": dict(group="order", label="In the same step as another node",
                     sentence="in the same step as {nodes}"),
    "AddEdgeTo": dict(group="order", label="Makes another node wait for it",
                      sentence="first: {nodes} waits for it, as if they were connected"),
    "RemoveEdgeFrom": dict(group="order", label="Doesn't wait for another node",
                           sentence="without waiting for {nodes}, even if they are connected"),
}

# Base classes and generic ones: not conditions a person picks from a list.
_NOT_LISTED = {
    "ConditionBase", "AbsoluteCondition", "CompositeCondition", "GraphStructureCondition", "ConditionSet",
}

_KINDS = {
    "dependency": "node", "dependencies": "nodes", "node": "node", "nodes": "nodes",
    "n": "count", "time_scale": "scale", "condition": "condition", "threshold": "number",
    "comparator": "comparator", "parameter": "parameter", "indices": "indices",
    "atol": "number", "rtol": "number",
    "repeat": "duration", "start": "duration", "end": "duration", "t": "duration",
}

# graph-scheduler's names for PsyNeuLink's time scales.
_SCALES = {
    "CONSIDERATION_SET_EXECUTION": "TIME_STEP",
    "ENVIRONMENT_STATE_UPDATE": "TRIAL",
    "ENVIRONMENT_SEQUENCE": "RUN",
}


def scale_name(scale) -> str:
    """PsyNeuLink's own name for a time scale: TRIAL, not graph-scheduler's."""
    name = getattr(scale, "name", str(scale))
    return _SCALES.get(name, name)


def _args(name: str, cls) -> list[dict]:
    """What the constructor takes, in order, from its own signature."""
    out = []
    composite = name in ("All", "Any", "And", "Or")
    for pname, p in list(inspect.signature(cls.__init__).parameters.items())[1:]:
        if p.kind is p.VAR_KEYWORD:
            continue
        variadic = p.kind is p.VAR_POSITIONAL
        kind = "conditions" if composite else _KINDS.get(pname, "other")
        arg = {"name": "conditions" if composite else pname, "kind": kind}
        if variadic:
            arg["variadic"] = True
        # A count with no default value is one it can't run without: it only says so in the run.
        if p.default is not p.empty and not (kind == "count" and p.default is None):
            arg["optional"] = True
            if kind == "scale":
                arg["default"] = scale_name(p.default)
        out.append(arg)
    # A class made for one node says so with its base, not its signature.
    if any(b.__name__ == "_GSCSingleNode" for b in cls.__mro__):
        for arg in out:
            if arg["kind"] == "nodes":
                arg["single"] = True
    return out


def condition_classes(pnl) -> dict:
    """Every public condition class this PsyNeuLink has, by name."""
    base = pnl.ConditionBase if hasattr(pnl, "ConditionBase") else pnl.Condition
    return {
        name: cls
        for name in dir(pnl)
        if not name.startswith("_") and name not in _NOT_LISTED
        and inspect.isclass(cls := getattr(pnl, name)) and issubclass(cls, base)
        # While and When are other names for Condition: kept under their own.
        and (cls.__name__ == name or name in ("While", "When"))
    }


def is_ordering(cls) -> bool:
    return any(b.__name__ == "GraphStructureCondition" for b in cls.__mro__)


def catalog(pnl) -> dict:
    """The list, as the page gets it."""
    entries = []
    for name, cls in condition_classes(pnl).items():
        words = _WORDS.get(name)
        ordering = is_ordering(cls)
        entry = {
            "type": name,
            "kind": "ordering" if ordering else "condition",
            "known": words is not None,
            "group": (words or {}).get("group", "other"),
            "label": (words or {}).get("label", name),
            "args": _args(name, cls),
            "node": bool(words) and words.get("node", True) and "same_as" not in words,
            "stop": bool(words) and words.get("stop", False),
        }
        for key in ("sentence", "one", "one_of", "none", "pair", "note"):
            if words and key in words:
                entry[key] = words[key]
        if any(a["kind"] == "count" for a in entry["args"]):
            entry["least"] = (words or {}).get("least", 1)
            entry["start"] = (words or {}).get("start", entry["least"])
        entries.append(entry)
    order = list(_WORDS)
    entries.sort(key=lambda e: (order.index(e["type"]) if e["type"] in order else len(order), e["type"]))
    return {
        "groups": [{"id": i, "label": label} for i, label in GROUPS],
        "conditions": entries,
        "pnlVersion": getattr(pnl, "__version__", "?"),
    }
