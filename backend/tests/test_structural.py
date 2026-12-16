"""Tests for structural changes — add/remove nodes and projections."""

import pytest
import tempfile
from pathlib import Path
from app.services.file_writer import apply_structural_change
from app.services.introspector import load_and_introspect
from tests.conftest import clean_name, find_node, find_projection

TEST_MODEL = str(Path(__file__).parent.parent / "test_model.py")


@pytest.fixture
def tmp_model():
    with tempfile.NamedTemporaryFile(suffix=".py", delete=False, mode="w") as f:
        f.write(Path(TEST_MODEL).read_text())
        f.flush()
        yield f.name
    Path(f.name).unlink(missing_ok=True)


def test_add_node(tmp_model):
    result = apply_structural_change(tmp_model, {
        "action": "add_node",
        "var_name": "new_mech",
        "type": "TransferMechanism",
        "params": {"input_shapes": "[2]"},
        "composition": "stroop_model",
    })
    assert "new_mech = pnl.TransferMechanism(" in result
    assert "stroop_model.add_node(new_mech)" in result


def test_add_node_valid_model(tmp_model):
    apply_structural_change(tmp_model, {
        "action": "add_node",
        "var_name": "new_mech",
        "type": "TransferMechanism",
        "params": {"input_shapes": "[2]"},
        "composition": "stroop_model",
    })
    model = load_and_introspect(tmp_model, use_sandbox=False)
    names = [clean_name(n["name"]) for n in model["compositions"][0]["nodes"]]
    assert "new_mech" in names
    assert len(names) == 4  # original 3 + new one


def test_remove_node(tmp_model):
    result = apply_structural_change(tmp_model, {
        "action": "remove_node",
        "var_name": "words_input",
    })
    assert "words_input = pnl.TransferMechanism(" not in result
    assert "stroop_model.add_node(words_input)" not in result


def test_remove_nodes_removes_a_selection_in_one_write(tmp_model, monkeypatch):
    """#261: deleting a multi-selection is one change to the file, so one Undo."""
    import app.services.file_writer as fw

    writes = []
    real = fw.write_generated_source
    monkeypatch.setattr(fw, "write_generated_source", lambda *a, **k: (writes.append(a), real(*a, **k))[1])
    result = apply_structural_change(tmp_model, {
        "action": "remove_nodes",
        "var_names": ["colors_input", "words_input"],
    })
    for name in ("colors_input", "words_input"):
        assert f"{name} = pnl.TransferMechanism(" not in result
        assert f"stroop_model.add_node({name})" not in result
    assert "response = pnl.TransferMechanism(" in result
    assert len(writes) == 1


def test_remove_node_valid_model(tmp_model):
    # First remove the projection that depends on words_input
    apply_structural_change(tmp_model, {
        "action": "remove_projection",
        "var_name": "words_to_response",
    })
    apply_structural_change(tmp_model, {
        "action": "remove_node",
        "var_name": "words_input",
    })
    model = load_and_introspect(tmp_model, use_sandbox=False)
    names = [clean_name(n["name"]) for n in model["compositions"][0]["nodes"]]
    assert "words_input" not in names
    assert len(names) == 2


def test_add_projection(tmp_model):
    # First add a new node to project from
    apply_structural_change(tmp_model, {
        "action": "add_node",
        "var_name": "extra",
        "type": "TransferMechanism",
        "params": {"input_shapes": "[1]"},
        "composition": "stroop_model",
    })
    result = apply_structural_change(tmp_model, {
        "action": "add_projection",
        "var_name": "extra_to_response",
        "sender": "extra",
        "receiver": "response",
        "composition": "stroop_model",
    })
    assert "extra_to_response = pnl.MappingProjection(" in result
    assert "stroop_model.add_projection(extra_to_response)" in result


def test_add_projection_valid_model(tmp_model):
    apply_structural_change(tmp_model, {
        "action": "add_node",
        "var_name": "extra",
        "type": "TransferMechanism",
        "params": {"input_shapes": "[1]"},
        "composition": "stroop_model",
    })
    apply_structural_change(tmp_model, {
        "action": "add_projection",
        "var_name": "extra_to_response",
        "sender": "extra",
        "receiver": "response",
        "composition": "stroop_model",
    })
    model = load_and_introspect(tmp_model, use_sandbox=False)
    projs = [clean_name(p["name"]) for p in model["compositions"][0]["projections"]]
    assert "extra_to_response" in projs
    assert len(projs) == 3  # original 2 + new one


def test_add_projection_with_ports(tmp_model):
    # Port-to-port drag (#314): the sender/receiver carry explicit port names.
    # Codegen must reference them via .output_ports/.input_ports, never by
    # subscripting the mechanism (`mech['port']` is a TypeError in PsyNeuLink).
    apply_structural_change(tmp_model, {
        "action": "add_node",
        "var_name": "extra",
        "type": "TransferMechanism",
        "params": {"input_shapes": "[2]"},
        "composition": "stroop_model",
    })
    result = apply_structural_change(tmp_model, {
        "action": "add_projection",
        "var_name": "extra_to_response",
        "sender": "extra",
        "receiver": "response",
        "sender_port": "RESULT",
        "receiver_port": "InputPort-0",
        "composition": "stroop_model",
    })
    assert "extra.output_ports['RESULT']" in result
    assert "response.input_ports['InputPort-0']" in result
    # The broken form that shipped in #314 must not reappear.
    assert "extra['RESULT']" not in result
    assert "response['InputPort-0']" not in result


def test_add_projection_with_ports_valid_model(tmp_model):
    # The original bug surfaced only on introspection — codegen looked fine but
    # the generated source raised "'...Mechanism' object is not subscriptable".
    # This asserts the port-qualified projection actually loads and runs.
    apply_structural_change(tmp_model, {
        "action": "add_node",
        "var_name": "extra",
        "type": "TransferMechanism",
        "params": {"input_shapes": "[2]"},
        "composition": "stroop_model",
    })
    apply_structural_change(tmp_model, {
        "action": "add_projection",
        "var_name": "extra_to_response",
        "sender": "extra",
        "receiver": "response",
        "sender_port": "RESULT",
        "receiver_port": "InputPort-0",
        "composition": "stroop_model",
    })
    model = load_and_introspect(tmp_model, use_sandbox=False)
    projs = [clean_name(p["name"]) for p in model["compositions"][0]["projections"]]
    assert "extra_to_response" in projs
    assert len(projs) == 3  # original 2 + new one


def test_remove_projection(tmp_model):
    result = apply_structural_change(tmp_model, {
        "action": "remove_projection",
        "var_name": "words_to_response",
    })
    assert "words_to_response = pnl.MappingProjection(" not in result
    assert "stroop_model.add_projection(words_to_response)" not in result


def test_remove_projection_valid_model(tmp_model):
    apply_structural_change(tmp_model, {
        "action": "remove_projection",
        "var_name": "words_to_response",
    })
    model = load_and_introspect(tmp_model, use_sandbox=False)
    projs = [clean_name(p["name"]) for p in model["compositions"][0]["projections"]]
    assert "words_to_response" not in projs
    assert len(projs) == 1


# The schedule (conditions, stopping rules, the mode): test_schedule_source.py
# and test_condition_catalog.py (#770).


def test_unknown_action(tmp_model):
    with pytest.raises(ValueError, match="Unknown structural action"):
        apply_structural_change(tmp_model, {"action": "invalid"})


# --- #1092: a removal that changes nothing must not report success -----------
#
# A tester deleted a node from the canvas and the file came back
# unchanged, with no error anywhere. _remove_node is line-based: it recognises
# `var = pnl.Thing(...)` at the start of a line. A mechanism written inline in a
# pathway matches nothing, and the function used to hand back the untouched
# source, which the API then reported as a successful edit.

FREE_FORM_MODEL = '''import psyneulink as pnl

comp = pnl.Composition(
    name="FreeForm",
    pathways=[[
        pnl.TransferMechanism(name="input_layer"),
        pnl.TransferMechanism(name="hidden"),
    ]],
)
'''


@pytest.fixture
def free_form_model():
    with tempfile.NamedTemporaryFile(suffix=".py", delete=False, mode="w") as f:
        f.write(FREE_FORM_MODEL)
        f.flush()
        yield f.name
    Path(f.name).unlink(missing_ok=True)


def test_remove_node_inline_in_pathway_raises(free_form_model):
    """The node exists, but not as a top-level assignment. Say so."""
    with pytest.raises(ValueError) as excinfo:
        apply_structural_change(free_form_model, {
            "action": "remove_node",
            "var_name": "input_layer",
        })
    assert "input_layer" in str(excinfo.value)


def test_refused_removal_leaves_the_file_alone(free_form_model):
    """A refusal must not half-write the file."""
    before = Path(free_form_model).read_text()
    with pytest.raises(ValueError):
        apply_structural_change(free_form_model, {
            "action": "remove_node",
            "var_name": "input_layer",
        })
    assert Path(free_form_model).read_text() == before


def test_remove_node_unknown_name_raises(tmp_model):
    """A name that is not in the file at all is also a failure, not a no-op."""
    with pytest.raises(ValueError):
        apply_structural_change(tmp_model, {
            "action": "remove_node",
            "var_name": "no_such_mechanism",
        })
