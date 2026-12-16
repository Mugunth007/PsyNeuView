"""How many times each node ran in each trial of a real run (#770).

Counted from the schedulers' own record, at the end of each trial, for the
composition that ran and every one inside it: a nested composition has its own
scheduler, which adds to its record under the outer run's id. Compiled runs
keep no record and call no hooks, so they have no counts, and none are made up.
"""

from __future__ import annotations


class RunCounts:
    def __init__(self, pnl, comp):
        self.comps = _all(pnl, comp)
        self.execution_id = comp.default_execution_id
        self.trials = 0
        self.seen = [len(self._record(c)) for c in self.comps]
        self.counts = [{n: {"total": 0, "least": None, "most": 0} for n in c.nodes} for c in self.comps]

    def _record(self, comp) -> list:
        return comp.scheduler.execution_list.get(self.execution_id, [])

    def trial_ended(self) -> None:
        self.trials += 1
        for i, comp in enumerate(self.comps):
            record = self._record(comp)
            ran: dict = {}
            for step in record[self.seen[i]:]:
                for node in step:
                    ran[node] = ran.get(node, 0) + 1
            self.seen[i] = len(record)
            for node, tally in self.counts[i].items():
                n = ran.get(node, 0)
                tally["total"] += n
                tally["least"] = n if tally["least"] is None else min(tally["least"], n)
                tally["most"] = max(tally["most"], n)

    def result(self, num_trials: int) -> list[dict] | None:
        """None when the hooks didn't see every trial: no counts beats wrong ones."""
        if not self.trials or self.trials != num_trials:
            return None
        return [
            {"composition": comp.name, "trials": self.trials, "nodes": {n.name: t for n, t in counts.items()}}
            for comp, counts in zip(self.comps, self.counts)
        ]


def _all(pnl, comp) -> list:
    found, todo = [], [comp]
    while todo:
        c = todo.pop(0)
        if c not in found:
            found.append(c)
            todo += [n for n in c.nodes if isinstance(n, pnl.Composition)]
    return found


def watch_run_counts(pnl, comp, run_kwargs: dict) -> RunCounts:
    """Count from the run about to be made with ``run_kwargs``."""
    from psyneulink.core.globals.utilities import call_with_pruned_args

    counts, after = RunCounts(pnl, comp), run_kwargs.get("call_after_trial")

    def ended(context=None):
        counts.trial_ended()
        if after is not None:
            call_with_pruned_args(after, context=context)

    run_kwargs["call_after_trial"] = ended
    return counts
