# The schedule in PsyNeuView

When a node runs, in what order, and when a trial ends. All of it is read and
changed in the **Inspector**, in plain words, with PsyNeuLink's own name for it
beneath (decided in [#770](https://github.com/jonhanke-nam/PsyNeuView/issues/770),
which removed the separate Scheduler tab).

## First principle: the code is the source of truth

Every change is one statement in the model's `.py`:

- a condition: `comp.scheduler.add_condition(node, pnl.EveryNCalls(other, 2))`
- a stopping rule: `comp.scheduler.termination_conds = {pnl.TimeScale.TRIAL: …}`
- the mode: `comp.scheduler.mode = pnl.SchedulingMode.EXACT_TIME`

Nothing about the schedule is kept anywhere else. What the code already has is
shown as it is, with a note where something is wrong with it; PsyNeuView never
changes it unasked. A condition made in a loop, by a function, or in another
way PsyNeuView can't rewrite says so, and **Show in code** goes to it.

## Where it is

| Selected | The Scheduling section shows |
| --- | --- |
| Nothing, or a composition | The mode; the order within each pass; every condition, ordering condition and condition with no effect; when a trial and a run end (**Change…**) |
| A node | When it runs (change, add or remove a condition); its place in the order, and its ordering conditions; what waits for it; how often it ran in the last run |
| A scheduling arrow | The ordering condition it draws |

A nested composition has its own schedule, and the same section. Clicking a
node's name selects it on the graph.

On the graph: a node's right-click menu has **Remove condition ▸** with each of
its conditions in words, and **Runs when… finishes**, where the next click is
the node it waits for. The Delete key doesn't remove conditions. A small clock
marks each node that has one: hover or focus reads the condition, a click opens
the node's Scheduling section (Settings ▸ Appearance ▸ Scheduling hides it). It
is placed clear of the nodes, lines, names and badges; a node with no clear
place near it has no clock, and only the Inspector says it.

## Several conditions, and conflicts

PsyNeuLink keeps one condition a node: a second replaces the first. So:

1. A node's conditions are one list: "Runs when **all** / **any** of these are
   true". None comes before another.
2. Each line has its own Remove. With one left, it is a plain condition again.
3. Adding one to a node that has one asks: both, either, or replace.
4. **Ordering conditions** (before, after, together with) are a separate list.
   Inside All or Any, PsyNeuLink fails when the model runs, so PsyNeuView never
   writes that.
5. Two orders that contradict: PsyNeuView asks which to keep. PsyNeuLink would
   follow the last without saying so.
6. An order against one of the model's arrows is allowed; PsyNeuView says so.
7. A condition that can never be met: PsyNeuView warns before adding it, and
   only where it is certain. Elsewhere Stop still works.

What comes first overall: a stopping rule ends the trial even if a node never
ran; ordering conditions come before the model's arrows; a node's own condition
decides whether it runs on its turn.

## How it is built

| Part | File |
| --- | --- |
| The list of conditions, read from the installed PsyNeuLink, with the words for each | `backend/app/services/condition_catalog.py`, `GET /api/scheduling/conditions` |
| Each composition's schedule, read from the built model | `schedule_reader.py` (`schedules` in the model) |
| Changing one statement | `schedule_writer.py`, `schedule_source.py` |
| Counts from a run, from PsyNeuLink's own record | `run_counts.py` |
| Sentences | `frontend/src/utils/schedule.ts` |
| Contradictions, orders against arrows, conditions that can never be met | `frontend/src/utils/scheduleChecks.ts` |
| Putting a condition on a node, with the questions | `frontend/src/utils/placeCondition.ts` |
| The clocks on the graph, and where they go | `frontend/src/components/graph/ScheduleMarks.tsx`, `frontend/src/utils/scheduleMarkPlacement.ts` |
| The Inspector's sections | `frontend/src/components/inspector/scheduling/` |

A condition the list doesn't know is shown as its code.

A change is worked out from the schedule shown. When its turn comes
(`editModel` makes them one at a time) and the code has changed since, it is
refused and says so: it never overwrites the other change unsaid.

What a sentence or a warning says has to be what PsyNeuLink does.
`test_condition_catalog.py` runs each condition; `test_bundled_schedules.py`
holds the order shown against the order run, in the bundled models; `test_schedule_checks.py` runs
models with conflicts and conditions put together by chance, and
`scheduleChecks.test.ts` holds every warning against those runs.
