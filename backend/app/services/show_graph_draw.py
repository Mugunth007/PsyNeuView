"""Asking PsyNeuLink's show_graph for a picture, whatever options are on (#773).

The show_graph tab has eight options, and PsyNeuLink's show_graph can't draw
some of them on some models: it raises, or quietly ignores the option.
``draw`` asks for exactly what was ticked and answers with

- ``picture``: the picture, as the caller's ``render`` makes it from
  show_graph's Graphviz description;
- ``leftOff``: the options that were ticked but aren't in the picture, each
  with the reason in one plain sentence. The others are all drawn;
- ``cannotApply``: the options that have nothing to show on this composition,
  ticked or not, with the reason. The tab grays them out;
- ``alwaysShown``: those of them that the picture shows all the same.

Where show_graph fails only because of how it goes about drawing, not because
the picture can't be drawn, ``show_graph_repaired`` gets it drawn. Each
repair lasts for the one call and is listed there with the fault it is for.
They change nothing in PsyNeuLink's code or in the model, and where a later
PsyNeuLink has the fault mended, the repair makes no difference.
"""

from __future__ import annotations

import contextlib
import re

from graphviz.backend import ExecutableNotFound

# Each option as the tab names it.
LABELS = {
    "show_cim": "CIMs",
    "show_controller": "Controller",
    "show_learning": "Learning",
    "show_node_structure": "Node Structure",
    "show_types": "Types",
    "show_dimensions": "Dimensions",
    "show_projection_labels": "Projection Labels",
    "show_pytorch": "PyTorch View",
}

_HTML_ATTRIBUTE = re.compile(r'="([^"\'<>]*)"')


def composition_tree(pnl, comp):
    """``comp`` and every composition nested in it, at any depth, once each."""
    seen, todo = set(), [comp]
    while todo:
        c = todo.pop(0)
        if id(c) in seen:
            continue
        seen.add(id(c))
        yield c
        todo.extend(n for n in c.nodes if isinstance(n, pnl.Composition))


def find_nested(pnl, module, name):
    """A nested composition of one of the module's, by the name the graph
    shows it under (without the ``-1`` PsyNeuLink adds to a repeated name)."""
    nested = [c for outer in list(vars(module).values()) if isinstance(outer, pnl.Composition)
              for c in composition_tree(pnl, outer)]
    return (next((c for c in nested if c.name == name), None)
            or next((c for c in nested if re.sub(r"-\d+$", "", c.name) == name), None))


def learning_is_known(comp) -> bool:
    """Whether PsyNeuLink can say what learning ``comp`` has yet."""
    try:
        getattr(comp, "learning_components", None)
        return True
    except Exception:
        return False


def options_that_cannot_apply(pnl, comp, pytorch: bool) -> dict[str, str]:
    """The options with nothing to show on ``comp``, each with the reason.

    ``pytorch``: PyTorch View is on.
    """
    def has(c, what):
        try:
            return bool(getattr(c, what, None))
        except Exception:  # PsyNeuLink can't say: leave the option to be tried
            return True

    tree = list(composition_tree(pnl, comp))
    why = {}
    if not any(has(c, "controller") for c in tree):
        why["show_controller"] = "This composition has no controller."
    if isinstance(comp, pnl.AutodiffComposition):
        # show_graph ignores show_learning for one of these, or refuses it
        # when a composition is nested inside (#72): PyTorch View always shows
        # its learning, and nothing else does.
        why["show_learning"] = (
            "PyTorch View always shows this composition's learning." if pytorch
            else "PsyNeuLink shows this composition's learning only in PyTorch View.")
    else:
        why["show_pytorch"] = "Only an AutodiffComposition has a PyTorch view."
        if not any(has(c, "learning_components") for c in tree if not isinstance(c, pnl.AutodiffComposition)):
            why["show_learning"] = "This composition has no learning to show."
    return why


class NotDrawn(Exception):
    """show_graph couldn't draw the composition even with every option off."""


def draw(pnl, comp, options: dict, render) -> dict:
    """The picture of ``comp`` with ``options``, as far as it can be drawn.

    ``render`` turns show_graph's description into the picture. A description
    Graphviz can't lay out counts as one show_graph can't draw; Graphviz not
    being there at all doesn't, and is raised (``ExecutableNotFound``).
    """
    on = [o for o in options if options[o]]
    cannot = options_that_cannot_apply(pnl, comp, bool(options.get("show_pytorch")))
    left_off = []
    # Learning is ticked for the graph too, so say where this picture has it.
    if "show_learning" in on and isinstance(comp, pnl.AutodiffComposition) and "show_pytorch" not in on:
        left_off.append({"option": "show_learning", "reason": cannot["show_learning"]})
    wanted = {o: options[o] for o in on if o not in cannot}

    try:
        dot = _ask(pnl, comp, wanted)
        picture = render(dot)
    except ExecutableNotFound:
        raise
    except Exception as refusal:
        wanted, dot, picture, refused = _as_much_as_can_be_drawn(pnl, comp, wanted, render, refusal)
        left_off += [{"option": o, "reason": f"PsyNeuLink can't draw {LABELS.get(o, o)} for this composition"
                      + (f" together with {_listed(others)}." if others else "."), "detail": detail}
                     for o, others, detail in refused]

    # A node drawn with its structure has no room for these: show_graph
    # leaves them out of it without a word.
    for o in ("show_types", "show_dimensions"):
        if o in wanted and "show_node_structure" in wanted:
            if _ask(pnl, comp, {k: v for k, v in wanted.items() if k != o}) == dot:
                left_off.append({"option": o, "reason": "PsyNeuLink doesn't write "
                                 f"{LABELS[o].lower()} in the nodes that Node Structure draws."})
    return {"picture": picture, "leftOff": left_off, "cannotApply": cannot,
            "alwaysShown": ["show_learning"] if "show_pytorch" in wanted else []}


def _listed(options) -> str:
    names = [LABELS.get(o, o) for o in options]
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


def _as_much_as_can_be_drawn(pnl, comp, wanted, render, refusal):
    """Add the options one at a time, keeping each that can be drawn.

    Returns the options kept, the description, its picture, and for each option
    refused: it, the options it was refused together with (none when it fails
    on its own), and the error's own words.
    """
    def words(e):
        return f"{type(e).__name__}: {e}" if str(e) else type(e).__name__

    def attempt(options):
        dot = _ask(pnl, comp, options)
        return dot, render(dot)

    try:
        dot, picture = attempt({})
    except Exception as e:
        raise NotDrawn(words(e)) from refusal
    kept, refused = {}, []
    for option, value in wanted.items():
        try:
            dot, picture = attempt({**kept, option: value})
            kept[option] = value
        except Exception as e:
            others = list(kept)
            if others:
                try:
                    attempt({option: value})
                except Exception:
                    others = []
            refused.append((option, others, words(e)))
    return kept, dot, picture, refused


def _ask(pnl, comp, wanted: dict) -> str:
    """One call to show_graph. Every option is named, so that its own default
    (the controller is shown) never stands in for an unticked box."""
    kwargs = {o: wanted.get(o, False) for o in LABELS if o != "show_pytorch"}
    kwargs.update({o: v for o, v in wanted.items() if o not in LABELS})
    if wanted.get("show_pytorch"):
        kwargs["show_pytorch"] = True
    # The documentation has True meaning ALL here, but the code only knows
    # "all", so True draws no dimensions at all.
    if kwargs["show_dimensions"] is True:
        kwargs["show_dimensions"] = "all"
    with show_graph_repaired(pnl, kwargs) as finish:
        return finish(comp.show_graph(output_fmt="source", **kwargs))


@contextlib.contextmanager
def show_graph_repaired(pnl, kwargs):
    """show_graph without the faults that keep it from drawing. Yields what to
    do to its description afterwards.

    1. With types or dimensions shown, a node's label is also its Graphviz id,
       and show_graph then looks nodes up by their plain name: it doesn't find
       the controller and raises "'NoneType' object cannot be interpreted as
       an integer", and it doesn't keep inputs and outputs on their rows. So
       the ids are kept plain and the labels added at the end.
    2. Node Structure passes each node's scheduler condition on to
       ``Mechanism._show_structure``, which takes only a ``Condition``: a graph
       structure condition (EGO's ``BeforeNodes``) or a list of conditions
       raises a type error. The condition isn't in the picture (it is drawn
       only for CONDITIONS or ALL), so any other kind is left out.
    3. Until 0.21, show_graph took the first quoted text of a node's statement
       for its id, which for Node Structure is an attribute inside the label
       (``border="0"``): the rows were made of a node called 0, and Graphviz
       stopped with "trouble in init_rank". Single quotes, which mean the
       same there, leave the id to be found.
    4. The interface nodes of a nested composition drawn on its own have
       projections from the composition around it, which is looked up although
       there is none ("argument of type 'NoneType' is not iterable"). Those
       projections aren't in the picture, so they are out of sight while the
       interface nodes are drawn.
    """
    from psyneulink.core.components.mechanisms.mechanism import Mechanism_Base
    from psyneulink.core.compositions.showgraph import ShowGraph
    from psyneulink.core.scheduling.condition import Condition

    undo, labels = [], {}

    def replace(cls, name, make):
        original = cls.__dict__.get(name)
        if original is None:  # a PsyNeuLink without it: nothing to repair
            return
        setattr(cls, name, make(original))
        undo.append(lambda: setattr(cls, name, original))

    def plain_ids(original):
        def label(self, composition, item, show_types=None, show_dimensions=None):
            full = original(self, composition, item, show_types, show_dimensions)
            if isinstance(item, pnl.Projection):  # drawn on a line, never looked up
                return full
            plain = original(self, composition, item, False, False)
            if full != plain:
                labels[plain] = full
            return plain
        return label

    def only_a_condition(original):
        def structure(self, *args, condition=None, **kw):
            drawn = original(self, *args, condition=condition if isinstance(condition, Condition) else None, **kw)
            return _HTML_ATTRIBUTE.sub(r"='\1'", drawn) if isinstance(drawn, str) else drawn
        return structure

    def outside_out_of_sight(original):
        def assign(self, g, enclosing_comp, *args, **kw):
            hidden = []
            if enclosing_comp is None:
                c = self.composition
                outside = [p.path_afferents for cim in (c.input_CIM, c.parameter_CIM) for p in cim.input_ports]
                outside += [p.efferents for p in c.output_CIM.output_ports]
                hidden = [(ps, list(ps)) for ps in outside if ps]
            try:
                for ps, _ in hidden:
                    ps[:] = []
                return original(self, g, enclosing_comp, *args, **kw)
            finally:
                for ps, was in hidden:
                    ps[:] = was
        return assign

    def finish(dot):
        if not labels or kwargs.get("show_node_structure"):
            return dot
        from graphviz.quoting import quote
        # A second statement for a node adds to the first.
        body, end, rest = dot.rpartition("}")
        return body + "".join(f"\t{quote(i)} [label={quote(text)}]\n" for i, text in labels.items()) + end + rest

    try:
        replace(ShowGraph, "_get_graph_node_label", plain_ids)
        replace(Mechanism_Base, "_show_structure", only_a_condition)
        replace(ShowGraph, "_assign_cim_components", outside_out_of_sight)
        yield finish
    finally:
        for put_back in undo:
            put_back()
