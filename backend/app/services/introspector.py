"""Execute a PsyNeuLink .py file and introspect the resulting objects.

This is the core of the Python → GUI direction. Instead of parsing the AST,
we run the script and ask PsyNeuLink what it built.

Supports two modes:
- Sandboxed (default): runs in a subprocess for isolation
- In-process: faster, used for tests and when sandbox is not needed
"""

import importlib.util
import sys
import numpy as np
from pathlib import Path

from app.services import model_folder, worker_crashes
from app.services.fresh_source import module_spec

from app.services.open_limits import OpenStopped
from app.services.sandbox import run_in_sandbox
from app.services.assistant import review as assistant_review
from app.services.assistant.review import require_runnable
from app.services.show_graph_guard import suppress_show_graph
from app.services.execution_modes import composition_execution_modes
from app.services.value_labels import labels_dicts


class ModelBuildFailed(RuntimeError):
    """The worker could not build the model at all. ``error_id`` names its full
    traceback in :mod:`recent_errors`, for "Show details" (#633)."""

    def __init__(self, message: str, error_id: str | None = None):
        super().__init__(message)
        self.error_id = error_id


def load_and_introspect(
    file_path: str,
    use_sandbox: bool = True,
    developer_mode: bool = False,
    flat: bool = False,
    pytorch: bool = False,
    show_graph: dict | None = None,
) -> dict:
    """Execute a .py file and introspect all PsyNeuLink Compositions.

    Args:
        file_path: Path to the .py model file.
        use_sandbox: If True (default), run in a subprocess for isolation.
        developer_mode: If True, don't patch Composition.run/execute/learn —
            let the script's calls into PNL execution actually run. Used for
            extracted pytest tests (#273 / #249) so a loaded test can produce
            real results, not just a graph snapshot. Default False matches
            the existing "open a model file, see the graph" behavior.
        flat: If True, inline every nested composition into a single flat
            node/edge set (#658). Only honored on the sandbox path — the
            in-process serializer keeps the per-composition (nested) view.
        pytorch: If True, serialize the autodiff-flattened (PyTorch) view for
            an AutodiffComposition (#230); ignored for non-autodiff comps.
            Sandbox path only.
        show_graph: If given, also ask show_graph about the model while it is
            loaded, for the "Like show_graph" layout (#27); the answers come
            back under ``showGraph``. Sandbox path only.

    Returns a JSON-serializable dict describing the full model graph.
    """
    if use_sandbox:
        result = run_in_sandbox(
            "introspect",
            {"file_path": file_path, "developer_mode": developer_mode, "flat": flat, "pytorch": pytorch,
             "show_graph": show_graph},
        )
        # Return the full result even if it contains an error — the error
        # message, diagnostics, and any partial data are all useful to the
        # frontend. Only raise if the result has no compositions key at all
        # (indicating a catastrophic sandbox failure).
        if result.get("open_stopped"):
            # The time limit or the person's Cancel stopped the build (#509):
            # the app answers with the reason, never a server error.
            raise OpenStopped(result["open_stopped"], result["error"])
        if "compositions" not in result and "error" in result:
            # A worker that crashed is said in plain words (#684).
            worker_crashes.raise_if_crashed(result)
            raise ModelBuildFailed(result["error"], result.get("errorId"))
        return result
    with assistant_review.guard_imports():
        return _load_and_introspect_inprocess(file_path, developer_mode=developer_mode)

# Parameters to skip — these are internal/computed, not user-facing
_SKIP_MECH_PARAMS = {
    "variable", "value", "execution_count", "num_executions",
    "num_executions_before_finished", "is_finished_flag",
    "has_initializers", "input_ports", "output_ports", "function",
    "integrator_function", "integrator_function_value",
    "initial_value", "termination_measure", "termination_measure_value",
    # Shown in their own per-port form as "labelsDicts" (#459), not as params.
    "input_labels_dict", "output_labels_dict",
}

_SKIP_FUNC_PARAMS = {
    "variable", "value", "execution_count", "num_executions",
    "num_executions_before_finished", "is_finished_flag",
    "has_initializers", "changes_shape", "enable_output_type_conversion",
    "max_executions_before_finished", "output_type",
    "multiplicative_param", "additive_param",
}

_SKIP_PROJ_PARAMS = {
    "variable", "value", "execution_count", "num_executions",
    "num_executions_before_finished", "is_finished_flag",
    "has_initializers", "sender", "receiver", "function",
    "input_ports", "output_ports",
}


def _to_json_value(val):
    """Convert a Python value to something JSON-serializable."""
    if val is None or isinstance(val, (bool, str)):
        return val
    if isinstance(val, (int, float)):
        if isinstance(val, float) and (np.isnan(val) or np.isinf(val)):
            return str(val)
        return val
    if isinstance(val, np.integer):
        return int(val)
    if isinstance(val, np.floating):
        return float(val)
    if isinstance(val, np.ndarray):
        return val.tolist()
    if isinstance(val, (list, tuple)):
        return [_to_json_value(v) for v in val]
    if isinstance(val, dict):
        return {k: _to_json_value(v) for k, v in val.items()}
    # Fall back to string repr for complex objects
    return None


def _load_and_introspect_inprocess(
    file_path: str,
    developer_mode: bool = False,
) -> dict:
    """In-process introspection (used as fallback and in tests).

    See ``load_and_introspect`` for the meaning of ``developer_mode``.
    """
    # Assistant-written content runs only once reviewed (#179).
    require_runnable(file_path)
    import psyneulink as pnl

    # Read source for line mapping and header metadata
    source = Path(file_path).read_text()
    line_map = _build_declaration_index(source)
    header = _parse_header(source)

    # Check for PsyNeuLink version mismatch (compare base version only,
    # ignoring dev/local suffixes like +227.ge814fc5aad)
    warnings = []
    if header.get("psyneulink_version"):
        current_version = getattr(pnl, "__version__", "unknown")
        file_version = header["psyneulink_version"]
        file_base = file_version.split("+")[0].split(".dev")[0]
        current_base = current_version.split("+")[0].split(".dev")[0]
        if file_base != current_base:
            warnings.append(
                f"Model was written for PsyNeuLink {file_version}, "
                f"but you are running {current_version}. "
                f"Some features may behave differently."
            )

    # Record existing Compositions before loading, so we can detect new ones
    # created inside functions (gc fallback for function-scoped Compositions).
    # The snapshot holds the objects, not just their ids: an id-only snapshot
    # let a freed earlier Composition lend its id to the one this load builds,
    # which was then skipped as pre-existing (#1382).
    from app.services.sandbox_worker import _composition_snapshot
    comps_before = _composition_snapshot()

    # Load and execute the script as a module.
    # - Clears sys.argv so argparse scripts use defaults
    # - Patches Composition.run/execute to no-ops (skips simulations)
    # - Suppresses matplotlib plotting
    spec = module_spec("user_model", file_path)  # from source, never a stale .pyc (#481)
    module = importlib.util.module_from_spec(spec)
    sys.modules["user_model"] = module

    saved_argv = sys.argv
    sys.argv = [file_path]

    # Patch PNL execution and matplotlib to no-ops during introspection.
    # This lets us load library models that run simulations and plot at
    # module level without waiting for execution or opening windows.
    # Execution patches are skipped under developer_mode (#273 / #249) so
    # extracted pytest tests can actually execute their .run/.learn calls —
    # but show_graph is suppressed unconditionally: a module-level
    # comp.show_graph() must never render a graphviz PDF that the OS opens in
    # Preview during a load, in any mode (#608).
    restore_fns = []
    noop = lambda self, *a, **kw: None
    # Across the whole hierarchy, not just the root: AutodiffComposition
    # defines its own show_graph, so patching Composition alone left EM models
    # still rendering a PDF over the app (#1090).
    restore_fns.extend(suppress_show_graph(pnl.Composition))
    if not developer_mode:
        for method_name in ('run', 'execute', 'learn'):
            orig = getattr(pnl.Composition, method_name)
            setattr(pnl.Composition, method_name, noop)
            restore_fns.append(
                (lambda name, fn: lambda: setattr(pnl.Composition, name, fn))(method_name, orig)
            )
        if hasattr(pnl, 'Mechanism'):
            orig_reset = pnl.Mechanism.reset
            setattr(pnl.Mechanism, 'reset', noop)
            restore_fns.append(lambda: setattr(pnl.Mechanism, 'reset', orig_reset))

        try:
            import matplotlib
            matplotlib.use('Agg')
            import matplotlib.pyplot as plt
            _orig_plt = {}
            for fn_name in ('show', 'plot', 'xlabel', 'ylabel', 'title',
                             'legend', 'xlim', 'ylim', 'xticks', 'yticks',
                             'figure', 'subplot', 'subplots', 'savefig'):
                if hasattr(plt, fn_name):
                    _orig_plt[fn_name] = getattr(plt, fn_name)
                    setattr(plt, fn_name, lambda *a, **kw: None)
            restore_fns.append(lambda: [setattr(plt, n, f) for n, f in _orig_plt.items()])
        except ImportError:
            pass

    # Clear the process-global PNL registry before executing, so re-loading a
    # model in this long-lived backend doesn't re-register names and suffix
    # them ('STATE' -> 'STATE-1'), which would surface as numbered nodes on the
    # canvas (#642). Mirrors sandbox_worker.py before its resilient load.
    from app.services import pnl_registry

    pnl_registry.clear_registries(pnl)  # survives an empty name (#632)

    execution_error = None
    try:
        # Helper files next to the model import, as with `python model.py` (#494).
        with model_folder.on_path(file_path):
            spec.loader.exec_module(module)
            # Factory-only library models (e.g. Giallanza2024 EGO) build nothing at
            # import — construct_model() runs only under __main__. Materialize its
            # Composition now, while the no-op patches are still active so the build
            # can't fire a train/run (#855). Shared with the sandbox worker path.
            from app.services.sandbox_worker import _materialize_factory_composition
            _materialize_factory_composition(module)
    except Exception as e:
        # Post-execution errors (e.g. accessing run results after no-op'd run)
        # are expected for library models. The model definition is still valid.
        execution_error = str(e)
    finally:
        sys.argv = saved_argv
        for fn in restore_fns:
            fn()

    # Resolve PNL names → local vars now that the module has executed, so
    # function-scoped nodes get stable editable handles (#422).
    name_to_var = _build_name_index(source, vars(module))

    # Find all Composition instances in the module's namespace
    all_comps = {}
    for name, obj in vars(module).items():
        if isinstance(obj, pnl.Composition) and not name.startswith("_"):
            all_comps[name] = obj

    # Fallback: if no module-level Compositions found, search via gc.
    # This catches Compositions created inside functions (e.g. library models
    # that define Compositions in helper functions called at module level).
    if not all_comps:
        import gc
        gc.collect()
        for obj in gc.get_objects():
            if isinstance(obj, pnl.Composition) and id(obj) not in comps_before:
                # Use the Composition's name as the variable name
                var_name = obj.name.replace(" ", "_").replace("-", "_")
                all_comps[var_name] = obj

    # Identify top-level compositions (not nested inside another)
    nested_ids = set()
    for comp in all_comps.values():
        for node in comp.nodes:
            if isinstance(node, pnl.Composition):
                nested_ids.add(id(node))

    compositions = []
    for name, obj in all_comps.items():
        if id(obj) not in nested_ids:
            compositions.append(_serialize_composition(name, obj, line_map, name_to_var))

    from app.services.schedule_reader import read_schedules

    # #770: each composition's schedule, nested ones included.
    schedules = read_schedules(pnl, module, all_comps, source, line_map, name_to_var)

    # Clean up
    del sys.modules["user_model"]

    result = {
        "compositions": compositions,
        "schedules": schedules,
        "lineMap": line_map,
        "header": header,
    }
    if warnings:
        result["warnings"] = warnings
    if execution_error:
        if compositions:
            # #796: the model's definition loaded fine (compositions found).
            # This error is from the model's own module-level driver running
            # *after* the no-op'd .run() — e.g. accessing run results / log data
            # that don't exist (the exact "post-execution error, definition
            # still valid" case noted above). Common in raw upstream library
            # models. Surface it via the calm "notices" channel (not a warning)
            # so the graph loads cleanly and the model is accommodated as-is
            # (#848), instead of a hard `error` the frontend reads as failure.
            result.setdefault("notices", []).append(
                "Non-fatal: model definition loaded, but its module-level driver "
                f"raised after the no-op'd run: {execution_error}"
            )
        else:
            # No compositions found — the error is a genuine load failure.
            result["error"] = execution_error
    return result


def _parse_header(source: str) -> dict:
    """Parse the standardized header comments from a model file.

    Looks for lines like:
        # Format Version: 1.0
        # PsyNeuLink: 0.18.0
        # Model: my_model
    """
    import re
    header = {}
    for line in source.splitlines():
        line = line.strip()
        if not line.startswith("#"):
            if line:  # Non-comment, non-empty line — end of header
                break
            continue
        m = re.match(r"#\s*Format Version:\s*(.+)", line)
        if m:
            header["format_version"] = m.group(1).strip()
        m = re.match(r"#\s*PsyNeuLink:\s*(.+)", line)
        if m:
            header["psyneulink_version"] = m.group(1).strip()
        m = re.match(r"#\s*Model:\s*(.+)", line)
        if m:
            header["model_name"] = m.group(1).strip()
    return header


def _build_declaration_index(source: str) -> dict:
    """Map local variable names to their declaration line (#422).

    Returns ``{var_name: line_number}`` (1-indexed) for every
    ``<var> = pnl.<Class>(`` declaration, including indented
    (function-scoped) ones. Also records ``scheduler.add_condition`` lines.
    """
    import re
    line_map = {}
    for i, line in enumerate(source.splitlines(), 1):
        # Accepts any dotted path to a capitalized callable, so `pnl.Thing(`,
        # bare `Thing(`, `psyneulink.Thing(` and `pnl.core.Thing(` all count.
        # The writer has always matched all four; indexing only the `pnl.`
        # form meant nodes it could edit were reported as uneditable (#1140).
        # Capitalized, not any callable, so `x = compute(...)` is not indexed
        # as a declaration. Kept byte-identical to the copy in sandbox_worker.py —
        # test_declaration_pattern_shared.py fails if they drift.
        match = re.match(r"^\s*(\w+)\s*=\s*(?:\w+\.)*(?:[A-Z]\w*)\(", line)
        if match and match.group(1) not in line_map:
            line_map[match.group(1)] = i
        match = re.match(r"^\s*\w+\.scheduler\.add_condition\(\s*(\w+)", line)
        if match:
            line_map[f"_sched_{match.group(1)}_{i}"] = i
    return line_map


def _build_name_index(source: str, namespace: dict) -> dict:
    """Map each component's PNL name to its local variable (#422).

    Walks the AST for ``<var> = pnl.<Class>(...)`` assignments and evaluates
    the ``name=`` keyword against the executed module ``namespace`` — so a
    node whose PNL name comes from a constant/expression (e.g. ``name=STATE``
    in the EGO model) still resolves to a stable, writable handle. The source
    was already executed, so evaluating these kwargs adds no trust boundary.
    """
    import ast
    name_to_var = {}
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return name_to_var
    for node in ast.walk(tree):
        if not isinstance(node, ast.Assign):
            continue
        if len(node.targets) != 1 or not isinstance(node.targets[0], ast.Name):
            continue
        if not isinstance(node.value, ast.Call):
            continue
        var = node.targets[0].id
        for kw in node.value.keywords:
            if kw.arg != "name":
                continue
            try:
                code = compile(ast.Expression(kw.value), "<name>", "eval")
                resolved = eval(code, dict(namespace))  # noqa: S307 - trusted, already-exec'd source
            except Exception:
                resolved = None
            if isinstance(resolved, str) and resolved not in name_to_var:
                name_to_var[resolved] = var
            break
    return name_to_var


def _resolve_node_handle(node_name, line_map, name_to_var):
    """Resolve a node's PNL name to a stable local-var handle, or None."""
    import re
    clean = re.sub(r"-\d+$", "", node_name)
    for key in (node_name, clean):
        var = name_to_var.get(key)
        if var:
            return var
    if clean in line_map:
        return clean
    return None


def _build_line_map(source: str) -> dict:
    """Parse source to map variable names to their line numbers.

    Looks for patterns like: var_name = pnl.SomeClass(
    Returns {var_name: line_number} (1-indexed).
    """
    return _build_declaration_index(source)


def _serialize_composition(var_name: str, comp, line_map: dict, name_to_var: dict | None = None) -> dict:
    """Serialize a PsyNeuLink Composition to a JSON-serializable dict."""
    import psyneulink as pnl
    if name_to_var is None:
        name_to_var = {}
    # AutodiffComposition is in the library; absent in older PNL builds.
    try:
        from psyneulink.library.compositions import AutodiffComposition
        is_autodiff = isinstance(comp, AutodiffComposition)
    except ImportError:
        is_autodiff = False

    # #763: learning pathways make a plain Composition trainable under Python
    # (PsyNeuLink's own LearningMechanisms). Autodiff comps are learnable by
    # construction, so this only decides the non-autodiff case.
    try:
        has_learning = bool(getattr(comp, "learning_components", None))
    except Exception:
        has_learning = False

    nodes = []
    for node in comp.nodes:
        if isinstance(node, pnl.Composition):
            node_data = _serialize_composition(node.name, node, line_map, name_to_var)
            node_data["kind"] = "composition"
        else:
            node_data = _serialize_mechanism(node)
            node_data["kind"] = "mechanism"
            handle = _resolve_node_handle(node.name, line_map, name_to_var)
            if handle:
                node_data["varName"] = handle
                node_data["line"] = line_map.get(handle)
        nodes.append(node_data)

    projections = []
    for proj in comp.projections:
        proj_data = _serialize_projection_in_context(proj, comp)
        if proj_data:
            projections.append(proj_data)

    return {
        "varName": var_name,
        "name": comp.name,
        "kind": "composition",
        "compositionType": type(comp).__name__,
        "isAutodiff": is_autodiff,
        "hasLearning": has_learning,
        # #763: which backends this specific composition can run / train under,
        # already combined with install availability so the UI doesn't re-derive
        # the matrix. Computed here because the model is loaded anyway.
        "executionModes": composition_execution_modes(
            is_autodiff=is_autodiff, has_learning=has_learning
        ),
        # #997: how this composition learns (autodiff / learning pathway /
        # not at all), which nodes take targets, and what each epoch reports.
        "learningProfile": _learning_profile(comp, is_autodiff),
        "nodes": nodes,
        "projections": projections,
        "line": line_map.get(var_name),
    }


def _serialize_mechanism(mech) -> dict:
    """Serialize a Mechanism with its ports and parameters."""
    input_ports = [
        {
            "name": p.name,
            "shape": list(p.defaults.value.shape) if hasattr(p.defaults.value, "shape") else [],
        }
        for p in mech.input_ports
    ]
    output_ports = [
        {
            "name": p.name,
            "shape": list(p.defaults.value.shape) if hasattr(p.defaults.value, "shape") else [],
        }
        for p in mech.output_ports
    ]
    parameter_ports = []
    if hasattr(mech, "parameter_ports") and mech.parameter_ports is not None:
        for p in mech.parameter_ports:
            try:
                shape = list(p.defaults.value.shape) if hasattr(p.defaults.value, "shape") else []
            except Exception:
                shape = []
            parameter_ports.append({"name": p.name, "shape": shape})

    # Extract actual parameter values using .get()
    params = {}
    if hasattr(mech, "parameters"):
        for param_name in mech.parameters.names():
            if param_name in _SKIP_MECH_PARAMS:
                continue
            try:
                val = getattr(mech.parameters, param_name).get()
                json_val = _to_json_value(val)
                if json_val is not None:
                    params[param_name] = json_val
            except Exception:
                pass

    # #1385: RecurrentTransferMechanism's enable_learning Parameter never
    # takes the constructor's value; report whether it was built to learn.
    if "enable_learning" in params:
        try:
            from app.services.pathway_learning import constructed_learning_flag
            built = constructed_learning_flag(mech)
            if built is not None:
                params["enable_learning"] = built
        except Exception:
            pass

    # Function info with actual values
    func_info = None
    if hasattr(mech, "function") and mech.function is not None:
        func = mech.function
        func_params = {}
        if hasattr(func, "parameters"):
            for param_name in func.parameters.names():
                if param_name in _SKIP_FUNC_PARAMS:
                    continue
                try:
                    val = getattr(func.parameters, param_name).get()
                    json_val = _to_json_value(val)
                    if json_val is not None:
                        func_params[param_name] = json_val
                except Exception:
                    pass
        func_info = {
            "type": type(func).__name__,
            "params": func_params,
        }

    result = {
        "name": mech.name,
        "type": type(mech).__name__,
        "inputPorts": input_ports,
        "outputPorts": output_ports,
        "parameterPorts": parameter_ports,
        "params": params,
        "function": func_info,
    }
    # #459: PsyNeuLink's input/output labels, per port, in their own field
    # (kept out of params, which the Inspector shows as editable rows).
    found = labels_dicts(mech)
    if found:
        result["labelsDicts"] = found
    return result


def _extract_projection_params(proj) -> tuple[dict, dict | None]:
    """Extract parameters and function info from a projection."""
    params = {}
    if hasattr(proj, "parameters"):
        for param_name in proj.parameters.names():
            if param_name in _SKIP_PROJ_PARAMS:
                continue
            try:
                val = getattr(proj.parameters, param_name).get()
                json_val = _to_json_value(val)
                if json_val is not None:
                    params[param_name] = json_val
            except Exception:
                pass

    func_info = None
    if hasattr(proj, "function") and proj.function is not None:
        func = proj.function
        func_params = {}
        if hasattr(func, "parameters"):
            for param_name in func.parameters.names():
                if param_name in _SKIP_FUNC_PARAMS:
                    continue
                try:
                    val = getattr(func.parameters, param_name).get()
                    json_val = _to_json_value(val)
                    if json_val is not None:
                        func_params[param_name] = json_val
                except Exception:
                    pass
        func_info = {
            "type": type(func).__name__,
            "params": func_params,
        }

    return params, func_info


def _serialize_projection(proj) -> dict:
    """Serialize a Projection."""
    params, func_info = _extract_projection_params(proj)
    return {
        "name": proj.name,
        "type": type(proj).__name__,
        "sender": {
            "mechanism": proj.sender.owner.name if proj.sender.owner else None,
            "port": proj.sender.name,
        },
        "receiver": {
            "mechanism": proj.receiver.owner.name if proj.receiver.owner else None,
            "port": proj.receiver.name,
        },
        "params": params,
        "function": func_info,
    }


def _serialize_projection_in_context(proj, comp) -> dict | None:
    """Serialize a projection, resolving CIM references to user-facing nodes.

    Cross-composition projections go through CIMs (CompositionInterfaceMechanisms).
    We map these back to the composition node they belong to. Purely internal
    CIM-to-CIM projections within nested compositions are filtered out.
    """
    sender_owner = proj.sender.owner
    receiver_owner = proj.receiver.owner

    if not sender_owner or not receiver_owner:
        return None

    sender_name = sender_owner.name
    receiver_name = receiver_owner.name

    # Resolve CIM references: "X Input_CIM" or "X Output_CIM" → the composition "X"
    if "Input_CIM" in sender_name:
        # Sender is an Input_CIM — this is an internal routing, skip
        return None
    if "Output_CIM" in receiver_name:
        # Receiver is an Output_CIM — internal routing, skip
        return None

    if "Output_CIM" in sender_name:
        # Sender is Output_CIM of a nested composition → resolve to that composition
        # "inner_comp Output_CIM" → "inner_comp"
        comp_name = sender_name.replace(" Output_CIM", "")
        sender_name = comp_name

    if "Input_CIM" in receiver_name:
        # Receiver is Input_CIM of a nested composition → resolve to that composition
        comp_name = receiver_name.replace(" Input_CIM", "")
        receiver_name = comp_name

    params, func_info = _extract_projection_params(proj)
    return {
        "name": proj.name,
        "type": type(proj).__name__,
        "sender": {
            "mechanism": sender_name,
            "port": proj.sender.name,
        },
        "receiver": {
            "mechanism": receiver_name,
            "port": proj.receiver.name,
        },
        "params": params,
        "function": func_info,
    }


def _learning_profile(comp, is_autodiff):
    """The Learn tab's per-composition profile (#997); never fails a load."""
    try:
        from app.services.pathway_learning import learning_profile

        return learning_profile(comp, is_autodiff=is_autodiff)
    except Exception:
        return None
