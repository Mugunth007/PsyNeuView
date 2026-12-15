"""Every option of the show_graph tab draws, or says in plain words why not (#773).

One test for each cause the sweep of every model found
(``scripts/show_graph_sweep.py``), through the request the tab makes.
"""

import re
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import show_graph_cache, show_graph_draw

pytestmark = pytest.mark.skipif(shutil.which("dot") is None, reason="needs the Graphviz programs")

client = TestClient(app, raise_server_exceptions=False)
BACKEND = Path(__file__).resolve().parent.parent

STROOP_CONTROL = ("demos/stroop_with_control.py", "Stroop Model - Conflict Monitoring")
EGO = "reference_models/Giallanza2024_ego_study2.py"
OWN = ["show_cim", "show_controller", "show_learning", "show_node_structure",
       "show_types", "show_dimensions", "show_projection_labels", "show_pytorch"]


@pytest.fixture(autouse=True)
def empty_cache():
    show_graph_cache.clear()
    yield
    show_graph_cache.clear()


def ask(model, composition, *on):
    """The tab's request: every option, true or false."""
    return client.post("/api/model/show-graph", json={
        "file_path": str(BACKEND / model), "composition_name": composition,
        "options": {o: o.removeprefix("show_") in on for o in OWN},
    })


def draw(model, composition, *on):
    resp = ask(model, composition, *on)
    assert resp.status_code == 200, resp.text
    return resp.json()


def nodes(answer):
    """The name of each box in the picture."""
    return sorted(re.findall(r'class="node">\s*<title>(.*?)</title>', answer["svg"], re.S))


def text(answer):
    return "\n".join(re.findall(r"<text[^>]*>(.*?)</text>", answer["svg"]))


def left_off(answer):
    return {x["option"]: x["reason"] for x in answer["leftOff"]}


def in_plain_words(sentence):
    assert sentence.endswith("."), sentence
    assert not re.search(r"Error|Traceback|object|None|<|stderr|\[", sentence), sentence


@pytest.mark.parametrize("option, words", [("types", "ControlMechanism"), ("dimensions", "in (")])
def test_types_and_dimensions_with_a_controller(option, words):
    # show_graph looked its controller up by plain name and raised
    # "'NoneType' object cannot be interpreted as an integer".
    plain = draw(*STROOP_CONTROL, "controller")
    with_it = draw(*STROOP_CONTROL, "controller", option)
    assert not with_it["leftOff"]
    assert words not in text(plain) and words in text(with_it)
    assert nodes(with_it) == nodes(plain), "the same boxes, with more written in them"


def test_dimensions_are_drawn():
    # show_dimensions=True draws nothing; show_graph only knows "all".
    model = "reference_models/stroop_reference_basic.py", "stroop_model"
    assert "in (" in text(draw(*model, "dimensions"))


@pytest.mark.parametrize("model, composition", [
    ("reference_models/stroop_reference_basic.py", "stroop_model"),  # Graphviz: "trouble in init_rank"
    (EGO, "EGO"),  # a condition that isn't a Condition
])
def test_node_structure(model, composition):
    plain = draw(model, composition)
    structured = draw(model, composition, "node_structure")
    assert not structured["leftOff"]
    assert "InputPorts" in text(structured)
    assert nodes(structured) == nodes(plain), "no node called 0"


def test_node_structure_with_pytorch_view():
    # Here the condition is a list of them.
    answer = draw(EGO, "EGO", "node_structure", "pytorch")
    assert not answer["leftOff"]
    assert "InputPorts" in text(answer)


def test_interface_nodes_of_a_nested_composition_on_its_own():
    nested = "demos/nested_compositions.py", "inner_comp"
    plain, with_cims = draw(*nested), draw(*nested, "cim")
    assert not with_cims["leftOff"]
    assert set(nodes(plain)) < set(nodes(with_cims))
    # Drawing them leaves the model as it was: the outer one is still whole.
    outer = "demos/nested_compositions.py", "outer_comp"
    assert draw(*outer, "cim")["svg"] == draw(*outer, "cim")["svg"]


def test_learning_of_an_autodiff_composition_points_to_pytorch_view():
    answer = draw(EGO, "EGO", "learning", "cim")
    assert answer["svg"] == draw(EGO, "EGO", "cim")["svg"], "the other options are still drawn"
    assert "PyTorch View" in left_off(answer)["show_learning"]
    in_plain_words(left_off(answer)["show_learning"])
    assert "show_learning" in answer["cannotApply"]

    pytorch = draw(EGO, "EGO", "learning", "pytorch")
    assert not pytorch["leftOff"]
    assert pytorch["alwaysShown"] == ["show_learning"]


def test_a_nested_composition_without_a_variable_is_found():
    # EGO's EM is made inside a function; the canvas can still enter it.
    assert "STATE [VALUE]" in " ".join(nodes(draw(EGO, "EM")))


def test_an_option_psyneulink_cannot_draw_is_named_and_the_rest_are_drawn():
    # An EMComposition's PyTorch picture.
    answer = draw(EGO, "EM", "pytorch", "cim")
    assert answer["svg"] == draw(EGO, "EM", "cim")["svg"]
    assert left_off(answer) == {"show_pytorch": "PsyNeuLink can't draw PyTorch View for this composition."}
    assert all(set(x) == {"option", "reason"} for x in answer["leftOff"]), "PsyNeuLink's own words stay in the log"


def test_options_with_nothing_to_show_say_so():
    why = draw("reference_models/stroop_reference_basic.py", "stroop_model")["cannotApply"]
    assert set(why) == {"show_controller", "show_learning", "show_pytorch"}
    for sentence in why.values():
        in_plain_words(sentence)
    assert "show_controller" not in draw(*STROOP_CONTROL)["cannotApply"]
    assert "show_learning" not in draw("demos/xor_learning.py", "XOR Composition")["cannotApply"]


def test_a_node_added_after_the_learning_pathways(tmp_path):
    # It has no roles until the graph is analyzed, and asking about them raised.
    model = tmp_path / "xor_learning.py"
    model.write_text((BACKEND / "demos/xor_learning.py").read_text()
                     + "\nextra = pnl.TransferMechanism(name='extra')\nxor_comp.add_node(extra)\n")
    for options in ([], ["learning"]):
        answer = draw(model, "XOR Composition", *options)
        assert "extra" in nodes(answer) and "show_learning" not in answer["cannotApply"]


def test_a_composition_built_after_a_statement_that_raises(tmp_path):
    # PsyNeuLink's own Montague model plots each figure as it builds it. With
    # runs left out there is nothing to plot, and the file stops at the first.
    model = tmp_path / "figures.py"
    model.write_text("""import psyneulink as pnl

def figure(name):
    comp = pnl.Composition(name=name)
    comp.add_node(pnl.TransferMechanism(name=f'{name} node'))
    comp.run(inputs=[[1]])
    comp.results[0][0]
    raise KeyError(name)

one = figure('One')
two = figure('Two')
""")
    opened = client.post("/api/model/load", json={"file_path": str(model)}).json()["model"]
    assert {c["name"] for c in opened["compositions"]} == {"One", "Two"}
    assert nodes(draw(model, "One")) == ["One node"]
    assert nodes(draw(model, "Two")) == ["Two node"]


def test_types_not_written_in_node_structure_are_mentioned():
    answer = draw("reference_models/stroop_reference_basic.py", "stroop_model", "node_structure", "types")
    in_plain_words(left_off(answer)["show_types"])


def test_on_and_off_again_is_the_same_picture():
    first = draw(*STROOP_CONTROL)["svg"]
    draw(*STROOP_CONTROL, *(o.removeprefix("show_") for o in OWN))
    show_graph_cache.clear()
    assert draw(*STROOP_CONTROL)["svg"] == first


@pytest.mark.parametrize("model, composition, inputs", [
    (*STROOP_CONTROL, {"COLOR INPUT": [[1, 0]], "WORD INPUT": [[0, 1]], "TASK INPUT": [[1, 0]]}),
    ("demos/autodiff_feedforward.py", "autodiff_comp", {"input_layer": [[1.0, 0.5]]}),
])
def test_a_run_after_the_pictures_is_the_same_run_and_the_pictures_after_it_too(model, composition, inputs):
    # The first run can reuse the model the picture's request built (#476).
    def run(fresh):
        resp = client.post("/api/model/run", json={"file_path": str(BACKEND / model), "composition_name": composition,
                                                   "inputs": inputs, "fresh": fresh})
        assert resp.status_code == 200, resp.text
        return resp.json()["results"]

    everything = [o.removeprefix("show_") for o in OWN]
    alone = run(fresh=True)
    pictures = [draw(model, composition)["svg"], draw(model, composition, *everything)["svg"]]
    assert run(fresh=False) == alone
    show_graph_cache.clear()
    assert [draw(model, composition)["svg"], draw(model, composition, *everything)["svg"]] == pictures


# The fallback itself, with a composition that refuses what we tell it to.

class FakeComp:
    name, nodes, controller, learning_components = "fake", [], object(), [1]

    def __init__(self, refuses):
        self.refuses = refuses

    def show_graph(self, output_fmt, **kw):
        on = {k for k, v in kw.items() if v}
        if any(r <= on for r in self.refuses):
            raise TypeError("'NoneType' object is not iterable")
        return "digraph {" + " ".join(sorted(on)) + "}"


def fallback(refuses, *on):
    import psyneulink as pnl
    return show_graph_draw.draw(pnl, FakeComp(refuses), dict.fromkeys(on, True), lambda dot: dot)


def test_two_options_that_clash_name_each_other():
    answer = fallback([{"show_cim", "show_projection_labels"}], "show_cim", "show_controller", "show_projection_labels")
    assert answer["picture"] == "digraph {show_cim show_controller}"
    (left,) = answer["leftOff"]
    assert left["reason"] == ("PsyNeuLink can't draw Projection Labels for this composition "
                              "together with CIMs and Controller.")


def test_a_composition_that_cannot_be_drawn_at_all():
    with pytest.raises(show_graph_draw.NotDrawn):
        fallback([set()], "show_cim")


def test_psyneulink_is_put_back_after_a_failure():
    from psyneulink.core.compositions.showgraph import ShowGraph
    before = dict(vars(ShowGraph))
    with pytest.raises(show_graph_draw.NotDrawn):
        fallback([set()], "show_types")
    assert dict(vars(ShowGraph)) == before


def test_missing_graphviz_is_said_plainly_and_not_remembered(monkeypatch):
    from app.services import sandbox, sandbox_worker
    monkeypatch.setattr(sandbox, "run_in_sandbox",
                        lambda task, params, timeout=None: {"error": sandbox_worker.GRAPHVIZ_MISSING})
    resp = ask("demos/stroop_basic.py", "stroop_model")
    assert resp.status_code == 400 and "Graphviz" in resp.json()["detail"]
    in_plain_words(resp.json()["detail"])
    monkeypatch.undo()
    assert ask("demos/stroop_basic.py", "stroop_model").status_code == 200
