# Design principles

Three rules the owner has set for everything PsyNeuView and the Mac app show or
do. They apply to the code, the backend and the Mac app alike, and reviewers
(people and CodeRabbit) check new work against them.

## 1. What's displayed must be accurate

What the app shows matches the model as it is now. A person should never have
to wonder whether what they are looking at still applies.

- **Derived views carry the version they came from.** Run results, per-trial
  values, stepping traces, graph highlights, previews and anything else
  computed from the model are tagged with the model version that produced
  them (for run results: a hash of the source that ran, plus the composition
  name).
- **Every derived view knows what it was computed from** (#674). Not only the
  model's code: the composition, the inputs or trial set, the run and learning
  settings, the view options. When any of them changes, the view either
  **recomputes**, when that is cheap and safe, or is **clearly marked out of
  date**: its old values stay, dimmed, with a note saying what changed and one
  action to refresh ("Out of date: the inputs changed since this run. Run
  again"). Nothing is left showing results that no longer match what is on
  screen, and nothing is hidden silently. One mechanism does this for every
  view; the map of views and their inputs is
  [`docs/design/dependencies.md`](design/dependencies.md).
- **Going back makes it current again.** If Undo returns the model to the exact
  version a result came from, the result is current again, because the
  versions match.
- **Changes that don't touch the model don't make things stale.** Moving nodes,
  folding or expanding a composition, and other layout-only changes leave the
  source alone.

The first application was run results going stale after an edit
([#337](https://github.com/jonhanke-nam/PsyNeuView/issues/337)); #674 extended
it to every derived view and every input.

**Checking a change:** if it adds or changes a view computed from the model,
what is it computed from (a row in `docs/design/dependencies.md`), where is
that record stored, and what does the view do when one of its inputs moves on?

## 2. Automatic behaviour only by consent

Anything that changes the person's app or data without them asking for it at
that moment happens only after they have agreed to it.

- **Off by default.** Automatic installs, automatic rewrites of files, moving
  folders, changing settings on the person's behalf: none of it is on until
  they turn it on.
- **A quick opt-in.** Turning it on is one clear choice, offered where it is
  relevant (a setting in the one Settings surface, or a one-time offer), never
  buried. An existing user's saved choice is never switched silently.
- **It always says what changed and why.** When automatic behaviour acts, the
  app tells the person what it did and why, in plain English, and how to turn
  it off.

The first application is the Mac app's "Install updates automatically"
setting, which is off until the person opts in
([PsyNeuView-MacApp#79](https://github.com/jonhanke-nam/PsyNeuView-MacApp/issues/79)).

**Checking a change:** if the app does something on its own, is it off by
default, how does a person turn it on, and what does the app say when it acts?

## 3. Nothing on the graph is hidden or confusing

Everything on the graph is visible in two dimensions. A person should never
misread what connects to what because one thing sits on top of another.

- **Arrows never substantively overlap.** Arrows between the same two nodes,
  in either direction, and arrows that share an end attach at distinct points
  on each node and stay apart for most of their length. A brief crossing is
  fine; running on top of each other is not. A self-loop goes on a side of
  its node that no other arrow comes near, or failing that the side where it
  touches least
  ([#464](https://github.com/jonhanke-nam/PsyNeuView/issues/464)).
- **Arrows never pass behind or through nodes they don't connect to.** An
  arrow routes around any node in its way.
- **Arrows keep a clear gap from nodes they don't connect to.** An arrow
  never passes closer than the gap to such a node, so it never touches or
  crosses its outline. The gap is a setting, *Settings ▸ Appearance ▸ Gap
  between lines and other nodes* (8 px by default, 0–24). Routed arrows keep
  at least their usual 20 px from node boxes, or the gap if it is larger,
  and half of that where two nodes stand closer than twice it
  ([#517](https://github.com/jonhanke-nam/PsyNeuView/issues/517)). In Like
  show_graph, an arrow that comes within the gap is bowed away by one smooth
  bend, or rerouted around the node when a bend can't clear it
  ([#525](https://github.com/jonhanke-nam/PsyNeuView/issues/525)).
- **Nodes never overlap.** This holds in every layout, Custom included, after
  moves, additions and expanded compositions.
- **Labels stay readable.** Arrow labels and port names don't sit on top of
  each other or on top of nodes.

Where the Like show_graph layout follows show_graph's own course for an arrow
and that course already keeps it apart, the course is kept: show_graph is the
reference. Where show_graph's own courses run on top of each other, or meet
a node at one point, the canvas nudges them apart by up to about 12 units,
gently: ends spread along the node's outline and one smooth bow along the
line, never a ripple, and no more than one extra change of direction
([#389](https://github.com/jonhanke-nam/PsyNeuView/issues/389)). This is done
once when the layout is made, not while a node is dragged. So in a few
places the canvas departs slightly from show_graph's picture to keep every
arrow visible. The same pass then keeps every course the gap clear of nodes
it doesn't join: PsyNeuView's nodes are drawn a little larger than
show_graph's ovals, so a course that just misses an oval in show_graph's
picture can graze the canvas's node. Such a course is bowed away by one
smooth bend, by no more than the gap plus the 12 units, or, if no bend
clears it, rerouted around the node
([#525](https://github.com/jonhanke-nam/PsyNeuView/issues/525)).

### How lines are routed: the goals, in order

Every layout draws its lines by the same goals, in this order; a higher goal
always wins a conflict
([#597](https://github.com/jonhanke-nam/PsyNeuView/issues/597)):

0. **Nothing hidden** (the hard rule, never broken): no line through a node,
   and none within the gap of a node it doesn't connect.
1. **As little overlap as possible:** lines don't run on top of one another.
2. **As short as possible.**
3. **As few control points as possible:** the fewest points a line is drawn
   through between its ends; one smooth curve over a chain of pieces.

In **Like show_graph**, one more goal sits between 0 and 1: **match
show_graph's own course**. A line that already keeps the hard rule and
overlaps no more than in show_graph's own picture is drawn exactly as
show_graph draws it. The adjustment passes move only lines that break the
hard rule or overlap, and the goals then choose among their small moves: a
nudge within the separation's 12 units still counts as show_graph's course,
anything further is a departure, and a reroute always is.

**Auto Layered and Custom** use goals 0 to 3 as they stand.

The goals are one score, compared goal by goal (`frontend/src/utils/routeScore.ts`).
The router's candidate choice, the self-loop placement and the Like
show_graph passes all choose by it; where two candidates tie on every goal,
the earlier one in the caller's own order of preference wins.

**Self-loops** sit where show_graph puts them, usually on the node's right,
in every layout, and are its size: show_graph draws every loop 18 points out
from its node, whatever the node's size, and here it is 22 units, about 1.2
times larger, as the rest of the picture usually is. Where that spot would put the
loop on another line or node, a slightly smaller loop there is tried first,
and only then another side
([#464](https://github.com/jonhanke-nam/PsyNeuView/issues/464),
[#771](https://github.com/jonhanke-nam/PsyNeuView/issues/771)). They
travel **downward**: a loop leaves its node at its higher end and comes back
at its lower end, so its arrowhead points down. *Settings ▸ Appearance ▸
Lines between nodes ▸ Self-loop direction* turns them upward; only the
direction changes, never the place.

The first application is a second arrow dragged between two nodes that are
already connected, which was drawn exactly on top of the first
([#388](https://github.com/jonhanke-nam/PsyNeuView/issues/388)). The wider
work, a "nothing hidden" check across every reference model and view, is
[#389](https://github.com/jonhanke-nam/PsyNeuView/issues/389).

**Checking a change:** if it draws or moves anything on the graph, can any
arrow, node or label end up on top of another, or an arrow behind a node?

**What CI checks:** `e2e/nothing-hidden.spec.ts` measures representative
models in every view and layout. It fails on any arrow through a node, any
arrow within the gap of a node it doesn't connect to, or any node on another. It also fails if overlapping arrows, wiggles, hooks, the
total length of the lines or their total control points (goals 2 and 3, #597) rise
above the committed baseline, `docs/testing-coverage/nothing-hidden-baseline.json`.
In Like show_graph, it fails on an overlap that show_graph's own picture
doesn't have; the canvas may have fewer than show_graph, since it nudges
show_graph's overlapping lines apart. Labels aren't checked yet. When a change improves the numbers,
lower the baseline in the same pull request; see
[Testing: nothing hidden](testing.md#nothing-hidden).

## Related

- [Settings, and the Mac app as a thin wrapper](settings-and-mac-app.md): one
  Settings surface, one control per setting. Opt-in switches live there.
- [UI interaction conventions](ui-interaction-conventions.md): how controls
  advertise what they do.
