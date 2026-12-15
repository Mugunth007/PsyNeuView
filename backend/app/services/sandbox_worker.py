"""Worker script that runs inside the sandbox subprocess.

Reads a JSON task from stdin, executes it, and prints the result to stdout.
This script is invoked by sandbox.py and should not be imported directly.
"""

import contextlib
import json
import sys
import importlib.util

if __name__ == "__main__":
    # The app's own modules import helpers from this file by its package
    # name (``from app.services.sandbox_worker import trial_array``; every
    # Learn of a plain Composition does, #997). In the worker, where this
    # file runs as ``__main__``, that import would run the whole file a
    # second time: a second import guard, installed over the worker's own,
    # which the worker then took for a model having changed its guard and
    # exited after answering. The next Run raced that exit and lost its
    # live progress to the cold fallback (#693). Under its package name
    # this file is the running one, never a second copy.
    sys.modules.setdefault("app.services.sandbox_worker", sys.modules[__name__])


def _load_os_sandbox():
    """The operating-system sandbox (#311), loaded by path like the import
    guard: ``app`` doesn't resolve in this script."""
    import os
    spec = importlib.util.spec_from_file_location(
        "psyneuview_os_sandbox_apply", os.path.join(os.path.dirname(os.path.abspath(__file__)), "os_sandbox_apply.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_os_sandbox = _load_os_sandbox()
if __name__ == "__main__":
    # A worker started for one task (a pool worker, a Learn job, the cold
    # fallback) with a sandbox policy applies it before anything else is
    # imported and before any thread starts (Landlock binds the thread that
    # applies it and the threads it starts). If it can't be applied, the
    # task is refused, never run unsandboxed.
    try:
        if _os_sandbox.apply_from_env() is not None:
            # Linux: every orphan of this task's processes, whatever session
            # or environment it has, becomes this worker's child, and is
            # ended when the task is (#311, V3).
            _os_sandbox.become_subreaper()
    except _os_sandbox.SandboxUnavailable as _e:
        print("###PSYNEUVIEW_RESULT###", flush=True)
        print(json.dumps({"error": f"The model sandbox couldn't be applied, so nothing was run: {_e}",
                          "os_sandbox_refused": True}), flush=True)
        sys.exit(0)
    # A fast-path worker (no task policy) while the assistant is on: the
    # app's code, PsyNeuLink and Python can't be written by its models
    # (#560). Never in the fork server, whose children apply their own.
    if _os_sandbox.applied() is None and "--fork-server" not in sys.argv and "--fork-child" not in sys.argv:
        _protect = _os_sandbox.protect_install_from_env()
        if _protect is not None and not _protect.get("protected"):
            print(f"[guard] the install couldn't be write-protected: {_protect.get('reason')}", file=sys.stderr,
                  flush=True)
import re
import warnings

# Suppress noisy warnings
warnings.filterwarnings("ignore", category=FutureWarning)

import numpy as np

# Load the user's model, and the user's own modules, from their current text,
# never from a compiled copy in __pycache__ that a same-second, same-size edit
# leaves looking current (#481). Imported both as a package module and, in the
# sandbox subprocess, as a sibling script module.
try:
    from app.services import fresh_source
except ModuleNotFoundError:
    import fresh_source  # script context: sibling module
fresh_source.install()
# A model's own folder goes first on the import path for its task (#494).
# Imported after fresh_source.install(), which notes sys.path as it was
# before any model ran, so a model's folder always counts as the user's.
try:
    from app.services import model_folder
except ModuleNotFoundError:
    import model_folder  # script context: sibling module
# Clearing PsyNeuLink's name registries survives an empty name (#632).
try:
    from app.services import pnl_registry
except ModuleNotFoundError:
    import pnl_registry  # script context: sibling module
# Every error keeps its full traceback, each frame marked by whose code (#633).
try:
    from app.services import error_details
except ModuleNotFoundError:
    import error_details  # script context: sibling module

# #448: Stock-PsyNeuLink compatibility shim for EMComposition.
# Some upstream ``PrincetonUniversity/PsyNeuLink`` versions ship an
# ``EMComposition.assign_ShowGraph`` override that imports
# ``emshowgraph.EMCompositionShowGraph``, but the ``emshowgraph.py``
# file was never committed. Any reference model that constructs an
# EMComposition raises ``ModuleNotFoundError`` at instantiation.
#
# The jonhanke-nam fork sidesteps this by not overriding
# ``assign_ShowGraph`` at all (inherits the default ``ShowGraph``).
# We replicate that on stock PNL with a stub module that aliases
# ``ShowGraph`` → ``EMCompositionShowGraph``. The try-import guard
# means the shim is a no-op when (a) the real ``emshowgraph`` exists,
# (b) the fork is in use, or (c) any future upstream release ships
# the missing file — in all those cases the real module wins.
#
# Tracked upstream-side at jonhanke-nam/PsyNeuLink#24; retire this
# shim when that lands.
try:
    import psyneulink.library.compositions.emcomposition.emshowgraph  # noqa: F401
except ImportError:
    try:
        import types
        from psyneulink.core.compositions.showgraph import ShowGraph
        _emshowgraph_shim = types.ModuleType(
            "psyneulink.library.compositions.emcomposition.emshowgraph"
        )
        _emshowgraph_shim.EMCompositionShowGraph = ShowGraph
        sys.modules[
            "psyneulink.library.compositions.emcomposition.emshowgraph"
        ] = _emshowgraph_shim
    except ImportError:
        # PsyNeuLink isn't installed at all; let downstream code raise
        # a clearer error when it actually tries to import psyneulink.
        pass


# The import guard for assistant-written files (#179): loaded by path, since
# ``app`` doesn't resolve in this script, and installed before any task so a
# model's imports are vetted against the review state the server names.
import os as _os

_guard_spec = importlib.util.spec_from_file_location(
    "psyneuview_import_guard", _os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "assistant", "import_guard.py"),
)
_guard = importlib.util.module_from_spec(_guard_spec)
_guard_spec.loader.exec_module(_guard)
_guard.install()


def trial_array(value):
    """One trial's input for one node, as numbers for ``Composition.run``.

    A node with one input port takes one array (``[1, 0]``). A node with
    several takes one array per port (``[[1, 0], [0]]``), and when the ports
    differ in size those arrays can't form one numpy array: numpy refuses a
    ragged list. Each port's array is converted on its own instead, the list
    of arrays PsyNeuLink takes for a multi-port node (#332).

    A string is one of the port's PsyNeuLink labels (#459): it stands for
    the port's whole value and is passed through as is, so
    ``Composition.run`` swaps it for the value itself (``_parse_labels``).
    ``"red"`` for a one-port node, ``["left", [1]]`` for a node with two.
    """
    if isinstance(value, str):
        return value
    try:
        return np.array(value, dtype=float)
    except ValueError:
        if isinstance(value, (list, tuple)):
            return [trial_array(v) for v in value]
        raise



def input_port_shapes(node):
    """Each input port of ``node`` as ``{"name", "shape"}``, in order (#358).

    ``/api/model/input-nodes`` reported only the first port's shape; a node
    with several input ports takes one array per port, so callers need them all.
    """
    return [
        {"name": p.name, "shape": list(np.asarray(p.defaults.value).shape)}
        for p in node.input_ports
    ]


RESULT_MARKER = "###PSYNEUVIEW_RESULT###"

# Emitted on stdout *before* RESULT_MARKER by streaming-capable tasks
# (#535 job layer). Consumers that split on RESULT_MARKER (warm worker,
# cold-start fallback) are unaffected by these extra lines.
PROGRESS_MARKER = "###PSYNEUVIEW_PROGRESS###"

# Parameters to skip in introspection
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


def to_json(val):
    """Convert a value to JSON-serializable form."""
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
        # A ragged value (output ports of different lengths) is an object
        # array whose tolist() leaves the inner arrays as they are; those
        # reached the Run panel as text such as "[1. 0.]" (#459).
        if val.dtype == object:
            return [to_json(v) for v in val]
        return val.tolist()
    if isinstance(val, (list, tuple)):
        return [to_json(v) for v in val]
    if isinstance(val, dict):
        # JSON object keys must be strings. PsyNeuLink hands us dicts keyed by
        # Component objects (e.g. PARAMETER_SETTING values, per-node maps), so
        # coerce any non-primitive key to its name/str rather than letting the
        # downstream json.dumps blow up the whole run response.
        return {_json_key(k): to_json(v) for k, v in val.items()}
    return None


def _json_key(k):
    """Coerce a dict key to something JSON-serializable (a string)."""
    if isinstance(k, (str, int, float, bool)) or k is None:
        return k
    name = getattr(k, "name", None)
    return name if isinstance(name, str) else str(k)


def _materialize_factory_composition(module):
    """Bind a factory-only model's Composition onto the module namespace (#855).

    PsyNeuLink's newer library models (e.g. ``Giallanza2024_EGO_Study2``) don't
    assign a Composition at module scope. They follow the upstream convention of
    a parameterized ``construct_model()`` factory, invoked only under
    ``if __name__ == "__main__":`` — so after import there's nothing at module
    scope (and nothing in memory for the gc fallback to find). The composition
    itself is fine; our loader just never called the factory.

    When a model exposes no module-scope Composition but defines a callable
    ``construct_model()``, call it (build-only — the execution no-op patches are
    still active, so no train/run fires) and bind each returned Composition back
    onto the module under a stable attribute name. Both introspection
    (``vars(module)`` scan) and run (``getattr(module, varName)``) then resolve
    it exactly like any hand-assigned model, so it loads *and* runs directly
    from the live source with no maintained copy.
    """
    try:
        import psyneulink as pnl
    except Exception:
        return
    # Already exposes a module-scope Composition? Nothing to do.
    if any(isinstance(v, pnl.Composition) and not k.startswith("_")
           for k, v in vars(module).items()):
        return
    factory = getattr(module, "construct_model", None)
    if not callable(factory):
        return
    try:
        result = factory()
    except Exception:
        # A factory that needs real arguments, or that fails to build, is not a
        # model we can auto-materialize — leave the module untouched so the
        # caller reports the normal "no Composition found" load failure.
        return
    candidates = result if isinstance(result, (list, tuple)) else [result]
    for obj in candidates:
        if isinstance(obj, pnl.Composition):
            attr = re.sub(r"-\d+$", "", obj.name or "model").replace(" ", "_").replace(".", "_")
            # Bind unless a real Composition already holds that name. A same-named
            # NON-Composition must not block the run handle — e.g. the library EGO
            # (Giallanza2024_EGO_Study2) has a module-level ``EGO = 'EGO'`` string
            # constant, which shadowed the composition and left it unrunnable
            # ("Composition 'EGO' not found"). #886/#859 follow-up.
            if not isinstance(getattr(module, attr, None), pnl.Composition):
                setattr(module, attr, obj)


def _composition_snapshot():
    """Snapshot every Composition alive before a load (for #859).

    Returns ``{id: composition}``; test membership with ``id(obj) in snapshot``.

    The snapshot holds the Compositions themselves, not just their ids, and
    that matters (#1382). ``gc.get_objects()`` also returns garbage that has
    not been collected yet, such as the Compositions of a model loaded earlier
    in this process. If only the ids were kept, that garbage could be freed
    while the new model runs, and Python could put a Composition the new model
    builds at the same address. It would then have an id already in the
    snapshot and be skipped as pre-existing, so a function-built model such as
    MontagueDayanSejnowski96 loaded with "no composition found". Holding the
    references keeps the old objects alive until the load is done, so no new
    object can take their ids.
    """
    import gc
    try:
        import psyneulink as pnl
    except Exception:
        return {}
    return {id(o): o for o in gc.get_objects() if isinstance(o, pnl.Composition)}


def _materialize_gc_compositions(module, before_ids):
    """Give function-built Compositions a module handle so they can run (#859).

    Some library models (e.g. ``MontagueDayanSejnowski96``) build a Composition
    inside a helper — ``comp_5a = figure_5a()`` — whose module-level assignment
    then *fails* on a post-run driver error (the helper reads results after our
    no-op'd ``.run()``). The Composition was built before the error, so it
    survives in the PsyNeuLink registry and introspection finds it via the gc
    fallback — but the assignment never completed, so there's no module
    attribute and ``getattr(module, varName)`` on the run path can't resolve it.

    Bind each Composition created during *this* load (``before_ids`` excludes
    ones lingering from a prior load in the warm worker) onto the module under
    the same cleaned name introspection reports, so run/get-inputs resolve it
    like a module-scope model. Only acts when the model exposes no module-scope
    Composition, mirroring the introspector's gc fallback.
    """
    import gc
    try:
        import psyneulink as pnl
    except Exception:
        return
    if any(isinstance(v, pnl.Composition) and not k.startswith("_")
           for k, v in vars(module).items()):
        return
    gc.collect()
    for obj in gc.get_objects():
        if not isinstance(obj, pnl.Composition) or id(obj) in before_ids:
            continue
        attr = re.sub(r"-\d+$", "", obj.name or "model").replace(" ", "_")
        # Same as the factory path: only skip if a real Composition already holds
        # the name, so a same-named non-Composition doesn't block the run handle.
        if not isinstance(getattr(module, attr, None), pnl.Composition):
            setattr(module, attr, obj)


def load_module(file_path, run_user_code=False, reset_registry=False,
                tolerate_exec_error=False):
    """Load and execute a .py file as a module.

    Clears sys.argv before execution so that scripts using argparse
    (e.g. PsyNeuLink library models) don't crash or pick up stale args.

    Graphics side effects (``Composition.show_graph``, matplotlib plotting) are
    ALWAYS suppressed during load — a programmatic load must never render a
    graphviz PDF that the OS pops open, or open a plot window (#608). The app
    renders graphs explicitly via ``task_show_graph``.

    Execution side effects (``Composition.run/execute/learn`` at module level)
    are suppressed unless ``run_user_code`` is True. Every caller either
    introspects the definition or drives execution itself afterward on a clean
    object, so a module-level run/learn only pollutes ``comp.results`` and
    mutates trained parameters before that happens (#609). ``run_user_code`` is
    set only for developer-mode extracted pytest tests (#273 / #249), which
    intentionally execute the script's own run/learn calls.

    ``reset_registry`` clears the process-global PsyNeuLink name registry before
    executing, so re-loading a model in this long-lived worker doesn't
    re-register names and suffix them ('CONFLICT MONITORING_SYSTEM' ->
    '...-2'). ``task_introspect`` already does this (#642); the run/learn paths
    need it too, otherwise a run following a load produces ``-2`` node names.

    ``tolerate_exec_error`` swallows an exception raised *after* the module has
    finished defining its objects — the classic raw-library-model pattern where
    a module-level driver calls ``.run()`` (no-op'd above) and then reads the
    results/logs that never got produced, raising e.g. "Parameter X has no value
    for execution_id …" (#796). The Composition and mechanisms already exist in
    the module namespace, so a caller that drives its own run/learn can proceed;
    it detects a genuine load failure separately (target Composition is None).
    """
    if reset_registry:
        try:
            import psyneulink as pnl
            pnl_registry.clear_registries(pnl)
        except Exception:
            pass

    # Whatever started this worker, the model's own path is checked here
    # against the review state (#179, #187); the guard's hooks cover its imports.
    _guard.refresh()
    _guard.check_model_path(file_path)

    # Helper files next to the model import, as with `python model.py`; the
    # previous model's folder and its helpers are dropped first (#494).
    model_folder.switch_to(file_path)

    spec = fresh_source.module_spec("user_model", file_path)
    module = importlib.util.module_from_spec(spec)
    sys.modules["user_model"] = module

    saved_argv = sys.argv
    sys.argv = [file_path]

    patches = _apply_graphics_patches()
    patches += _apply_stdout_redirect()
    if not run_user_code:
        patches += _apply_execution_patches()

    # Snapshot pre-existing Compositions so we can bind ones this load builds
    # but leaves without a module handle (#859).
    comps_before = _composition_snapshot()

    try:
        try:
            spec.loader.exec_module(module)
        except Exception as e:
            if not tolerate_exec_error:
                raise
            # Post-definition driver error — non-fatal. The objects the caller
            # needs are already built; let it proceed and drive its own clean
            # run/learn. Kept, though: when the objects were *not* built, this
            # is the only account of why (#1235).
            module.__psyneuview_load_error__ = describe_load_error(e, file_path)
        # Factory-only library models (e.g. EGO) expose no module-scope
        # Composition; materialize it now, while the execution no-op patches are
        # still active so the build can't fire a train/run (#855).
        _materialize_factory_composition(module)
        # Function-built models (e.g. MontagueDayanSejnowski96) whose module-level
        # assignment failed on a post-run driver error leave a Composition with no
        # module handle; bind it so the run path can resolve it by name (#859).
        _materialize_gc_compositions(module, comps_before)
    finally:
        sys.argv = saved_argv
        for restore_fn in patches:
            restore_fn()

    try:
        _built_model_cache().loaded(module, file_path)  # #468, #476
    except Exception:
        pass
    return module


def load_module_resilient(file_path, run_user_code=False):
    """Execute a model file statement-by-statement, skipping ones that raise.

    A fallback for when a normal :func:`load_module` raises (#615): one broken
    top-level statement — e.g. a half-finished projection created mid-edit that
    references a not-yet-defined endpoint — otherwise aborts the rest of the
    script, so the ``Composition`` never gets built and the whole model
    collapses to "0 mechanisms". Running each top-level statement in its own
    ``exec`` lets the valid mechanisms and the Composition still render; the
    broken statement (and any later statement that references its now-undefined
    variable) is skipped. ``dangling_check`` flags the broken projection
    separately for the UI.

    Returns ``(module, skipped)`` where ``skipped`` is a list of
    ``{"line", "error"}`` for each statement that was skipped.

    The caller must clear the PsyNeuLink registry first when a prior partial
    ``load_module`` already registered objects, so re-created objects keep their
    original names instead of being ``-1`` suffixed.
    """
    import ast

    _guard.refresh()
    _guard.check_model_path(file_path)
    with open(file_path) as f:
        source = f.read()

    model_folder.switch_to(file_path)  # as in load_module (#494)

    spec = fresh_source.module_spec("user_model", file_path)
    module = importlib.util.module_from_spec(spec)
    sys.modules["user_model"] = module

    saved_argv = sys.argv
    sys.argv = [file_path]

    patches = _apply_graphics_patches()
    patches += _apply_stdout_redirect()
    if not run_user_code:
        patches += _apply_execution_patches()

    skipped = []
    try:
        tree = ast.parse(source, file_path)
        for node in tree.body:
            try:
                code = compile(
                    ast.Module(body=[node], type_ignores=[]), file_path, "exec"
                )
                exec(code, module.__dict__)
            except Exception as e:
                # Named when the exception has no text: a MemoryError says
                # nothing, and the run limits read the name (#179, B3).
                skipped.append({"line": getattr(node, "lineno", None), "error": str(e) or type(e).__name__})
    finally:
        sys.argv = saved_argv
        for restore_fn in patches:
            restore_fn()

    return module, skipped


def _apply_stdout_redirect():
    """Send a loaded model's stdout to stderr during exec (#865).

    The persistent sandbox worker returns task results over *stdout*
    (``###READY###`` / ``RESULT_MARKER`` + JSON). A model that ``print()``s at
    module level — ``_Leabra-Demo`` dumps large numpy arrays — floods that same
    channel during ``exec_module``. The parent only drains stdout while awaiting
    a result, so a model printing more than the ~64 KB OS pipe buffer stalls the
    worker on ``write()`` until its timeout fires (a fast model looks like a
    300 s hang). stderr *is* continuously drained (see sandbox ``_drain_stderr``),
    so route module prints there: they still land in the server logs and the
    result protocol stays clean. Restored before the worker writes its result,
    so the learn path's intentional stdout progress streaming is unaffected.

    Returns a list with a single restore callable (matches the other patch
    helpers so both loaders can splice it into their ``patches`` list).
    """
    saved_stdout = sys.stdout
    sys.stdout = sys.stderr
    return [lambda: setattr(sys, "stdout", saved_stdout)]


def _suppress_show_graph_fallback(root):
    """Stand-in for show_graph_guard.suppress_show_graph. (#1090)

    Kept deliberately duplicated rather than imported: this file runs as a
    script in a subprocess, and suppression failing open — silently letting a
    PDF open over the app — is worse than a few repeated lines.

    Walks the hierarchy and patches only classes that define ``show_graph``
    themselves, since those are the ones whose own method would shadow a
    patched ancestor.
    """
    seen, stack = {}, [root]
    while stack:
        for sub in stack.pop().__subclasses__():
            if id(sub) not in seen:
                seen[id(sub)] = sub
                stack.append(sub)

    def noop(self, *a, **kw):
        return None

    restore_fns = []
    for cls in [root] + list(seen.values()):
        if "show_graph" not in cls.__dict__:
            continue
        original = cls.__dict__["show_graph"]
        try:
            setattr(cls, "show_graph", noop)
        except (AttributeError, TypeError):
            continue
        restore_fns.append((lambda c, fn: lambda: setattr(c, "show_graph", fn))(cls, original))
    return restore_fns


def _apply_graphics_patches():
    """Suppress graphics side effects during module load (#608).

    Patches ``Composition.show_graph`` to a no-op and forces matplotlib into
    its non-interactive Agg backend with plotting functions no-op'd. Models
    routinely call ``comp.show_graph()`` and ``plt.show()`` at module level;
    during a programmatic load the former renders a graphviz PDF that macOS
    opens in Preview, and the latter pops a plot window. The app renders graphs
    on demand via ``task_show_graph`` (``output_fmt='source'`` → SVG) instead.

    Returns a list of callables that restore the original behavior.
    """
    restore_fns = []

    # Patch show_graph to a no-op across the whole Composition hierarchy, not
    # just the root: AutodiffComposition defines its own show_graph, so patching
    # Composition alone left EM models rendering a PDF over the app (#1090).
    #
    # This file runs as a script in a subprocess, so `app` resolves through
    # whatever install is on the path rather than the tree this file came from.
    # Suppression must not depend on that resolution succeeding: an ImportError
    # here previously meant no suppression at all, silently, which is the exact
    # failure it exists to prevent. Hence the local fallback.
    try:
        import psyneulink as pnl
    except ImportError:
        pnl = None
    if pnl is not None:
        try:
            from app.services.show_graph_guard import suppress_show_graph
        except ImportError:
            suppress_show_graph = _suppress_show_graph_fallback
        restore_fns.extend(suppress_show_graph(pnl.Composition))

    # Force a non-interactive backend and no-op the common plotting calls
    try:
        import matplotlib
        matplotlib.use('Agg')

        import matplotlib.pyplot as plt
        _orig_funcs = {}
        for fn_name in ('show', 'plot', 'xlabel', 'ylabel', 'title',
                         'legend', 'xlim', 'ylim', 'xticks', 'yticks',
                         'figure', 'subplot', 'subplots', 'savefig'):
            if hasattr(plt, fn_name):
                _orig_funcs[fn_name] = getattr(plt, fn_name)
                setattr(plt, fn_name, lambda *a, **kw: None)

        def restore_plt():
            for name, fn in _orig_funcs.items():
                setattr(plt, name, fn)
        restore_fns.append(restore_plt)
    except ImportError:
        pass

    return restore_fns


def _apply_execution_patches():
    """Suppress execution side effects during module load (#609).

    Patches ``Composition.run/execute/learn`` and ``Mechanism.reset`` to
    no-ops so module-level execution doesn't run simulations, accumulate
    ``comp.results``, or mutate trained parameters before the caller drives its
    own run/learn on a clean object. Many PNL example/library models call these
    at module level.

    Returns a list of callables that restore the original behavior.
    """
    restore_fns = []
    try:
        import psyneulink as pnl
        noop = lambda self, *args, **kwargs: None
        for method_name in ('run', 'execute', 'learn'):
            orig = getattr(pnl.Composition, method_name)
            setattr(pnl.Composition, method_name, noop)
            restore_fns.append(
                (lambda name, fn: lambda: setattr(pnl.Composition, name, fn))(method_name, orig)
            )
        # Patch Mechanism.reset (some models call reset after run)
        if hasattr(pnl, 'Mechanism'):
            orig_reset = pnl.Mechanism.reset
            setattr(pnl.Mechanism, 'reset', noop)
            restore_fns.append(lambda: setattr(pnl.Mechanism, 'reset', orig_reset))
    except ImportError:
        pass
    return restore_fns


# Node roles that mark a mechanism as generated by a learning pathway
# (add_*_learning_pathway creates the objective / target / learning mechanisms).
# Such nodes have no user `var = pnl.Type(...)` constructor to edit, so they are
# view-only *by design* rather than because the source is non-standard (#822).
_GENERATED_LEARNING_ROLE_NAMES = {
    "LEARNING",
    "LEARNING_OBJECTIVE",
    "TARGET",
    "TARGET_INPUT",
}


def _collect_composition_objects(module, pnl):
    """Every Composition reachable from the module (top-level + nested)."""
    seen = []
    stack = [
        obj for name, obj in vars(module).items()
        if isinstance(obj, pnl.Composition) and not name.startswith("_")
    ]
    while stack:
        comp = stack.pop()
        if any(comp is c for c in seen):
            continue
        seen.append(comp)
        try:
            for node in comp.nodes:
                if isinstance(node, pnl.Composition):
                    stack.append(node)
        except Exception:
            pass
    return seen


def _is_generated_learning_node(mech, comp_objs, pnl) -> bool:
    """True if ``mech`` is generated by a learning pathway (objective / target /
    learning mechanism) rather than authored via ``var = pnl.Type(...)`` — so it
    is view-only by design, not because the declaration is non-standard (#822).

    Detected by type (``LearningMechanism``) or by node role (LEARNING /
    LEARNING_OBJECTIVE / TARGET / TARGET_INPUT). Only meaningful for nodes that
    are already view-only; user-authored nodes are editable via the line map and
    never reach this check.
    """
    learning_mech_cls = getattr(pnl, "LearningMechanism", None)
    if learning_mech_cls is not None and isinstance(mech, learning_mech_cls):
        return True
    for comp in comp_objs:
        try:
            roles = comp.get_roles_by_node(mech)
        except Exception:
            continue
        for role in roles:
            if getattr(role, "name", str(role)).upper() in _GENERATED_LEARNING_ROLE_NAMES:
                return True
    return False


def _trials(values):
    """A PsyNeuLink per-node input list as one flat float vector per trial.

    PsyNeuLink accepts ``[2, 0, 0]`` (one number per trial), ``[[1, 0], [0, 1]]``
    (one vector per trial) and ``[[[1, 0]], [[0, 1]]]`` (one vector per input
    port, one port). Returns None for anything else (e.g. several input ports),
    so a set the Run/Learn grids can't show is skipped rather than mangled.
    """
    try:
        arr = np.asarray(values, dtype=float)
    except (TypeError, ValueError):
        return None
    if arr.ndim == 1:
        return [[float(v)] for v in arr]
    if arr.ndim == 2:
        return [[float(v) for v in row] for row in arr]
    if arr.ndim == 3 and arr.shape[1] == 1:
        return [[float(v) for v in row[0]] for row in arr]
    return None


def _labelled_trials(values):
    """A per-node input list written with PsyNeuLink labels (#539).

    ``['red', 'green']`` (one label per trial, as ``Composition.run`` takes
    them), with numbers allowed beside labels (``['red', [0, 1]]``) and a
    label wrapped for the node's one port (``[['red'], ['green']]``). Labels
    are kept as their text, so the Run tab shows ``red`` and turns it into
    its value itself; numbers become one flat vector per trial, as in
    ``_trials``. Returns None when no trial is a label, or a trial is neither.
    PsyNeuView doesn't check the label here: the Run tab flags a word that
    isn't one of the port's labels, and PsyNeuLink refuses it on a run.
    """
    if isinstance(values, str) or not isinstance(values, (list, tuple)):
        return None
    out, any_label = [], False
    for trial in values:
        if isinstance(trial, (list, tuple)) and len(trial) == 1 and isinstance(trial[0], str):
            trial = trial[0]
        if isinstance(trial, str):
            out.append(trial)
            any_label = True
            continue
        try:
            arr = np.asarray(trial, dtype=float)
        except (TypeError, ValueError):
            return None
        if arr.ndim == 0:
            out.append([float(arr)])
        elif arr.ndim == 1:
            out.append([float(v) for v in arr])
        elif arr.ndim == 2 and arr.shape[0] == 1:
            out.append([float(v) for v in arr[0]])
        else:
            return None
    return out if any_label else None


def _node_trials(mapping, nodes, labels=False):
    """``{Mechanism: trials}`` → ``{node name: trials}`` if every key is one of
    ``nodes`` and every value parses, else None. ``labels`` also accepts
    trials written as PsyNeuLink labels (#539): Run inputs only, since a
    Learn grid holds numbers."""
    if not isinstance(mapping, dict) or not mapping:
        return None
    out = {}
    for key, values in mapping.items():
        if not any(key is n for n in nodes):
            return None
        trials = _trials(values)
        if trials is None and labels:
            trials = _labelled_trials(values)
        if trials is None:
            trials = _port_trials(values, len(getattr(key, "input_ports", []) or []), labels)
        if trials is None:
            return None
        out[key.name] = trials
    lengths = {len(t) for t in out.values()}
    return out if len(lengths) == 1 else None


def _port_trials(values, n_ports, labels):
    """A per-node input list for a node with several input ports (#673): each
    trial one entry per port, each entry the port's numbers (or, for Run, a
    label's text). Returns one list of per-port entries per trial, or None."""
    if n_ports < 2 or isinstance(values, str) or not isinstance(values, (list, tuple)) or not values:
        return None
    out = []
    for trial in values:
        if not isinstance(trial, (list, tuple)) or len(trial) != n_ports:
            return None
        ports = []
        for entry in trial:
            if isinstance(entry, str):
                if not labels:
                    return None
                ports.append(entry)
                continue
            try:
                arr = np.asarray(entry, dtype=float)
            except (TypeError, ValueError):
                return None
            if arr.ndim > 1:
                return None
            ports.append([float(v) for v in np.atleast_1d(arr)])
        out.append(ports)
    return out


def _find_input_sets(module, all_comps):
    """Input and training sets a model declares, in PsyNeuLink's own shapes (#1216).

    No new format: a module-level dict is offered to the Run tab when it has the
    shape ``Composition.run`` takes (``{input_node: [trial, …]}``), and to the
    Learn tab when it has the shape ``Composition.learn`` takes
    (``{"inputs": {…}, "targets": {…}, "epochs": n}``; ``targets`` may be
    left out for a model that learns without them, #997). That's how the course
    notebooks already write their data. Each set is named by its variable and
    tied to the composition whose nodes it uses; declaration order is kept, and
    the first set of each kind is what the tab opens with.
    """
    found = []
    for var_name, value in vars(module).items():
        if var_name.startswith("_") or not isinstance(value, dict):
            continue
        for comp_var, comp in all_comps.items():
            nodes = list(comp.nodes)
            run = _node_trials(value, nodes, labels=True)
            if run is not None:
                found.append({"name": var_name, "kind": "run", "composition": comp_var, "inputs": run})
                break
            # A model that learns without targets (Hebbian, #997) declares
            # just {"inputs": {...}, "epochs": n}; "targets" is then absent.
            has_targets = isinstance(value.get("targets"), dict)
            if isinstance(value.get("inputs"), dict) and (has_targets or "targets" not in value):
                inputs = _node_trials(value["inputs"], nodes)
                targets = _node_trials(value["targets"], nodes) if has_targets else {}
                if inputs is not None and targets is not None:
                    entry = {"name": var_name, "kind": "learn", "composition": comp_var,
                             "inputs": inputs, "targets": targets}
                    epochs = value.get("epochs")
                    if isinstance(epochs, (int, np.integer)) and epochs > 0:
                        entry["epochs"] = int(epochs)
                    found.append(entry)
                    break
    return found


def _compute_diagnostics(module, compositions, line_map, pnl):
    """Compute diagnostics about the loaded model for the UI.

    Returns a dict with counts, editability info, and warnings.
    """
    # Detect import style and format from the source
    source = ""
    try:
        from pathlib import Path as _P
        if hasattr(module, '__file__'):
            source = _P(module.__file__).read_text()
    except Exception:
        pass

    import_style = "unknown"
    if "import psyneulink as pnl" in source:
        import_style = "standard"
    elif re.search(r"from\s+psyneulink\s+import\s+\*", source):
        import_style = "star"

    is_standardized = source.strip().startswith("# PsyNeuLink Model File")

    # Provenance of the loaded file, if it carries a vendored-from header (#835):
    # which upstream repo/file/commit this model was vendored from, + a GitHub
    # link. None for user files / raw scripts. Generic — works for any bundled
    # example/script that adopts the header, not just today's reference models.
    # sandbox_worker runs both as a package module (in-process) and as a spawned
    # script in the sandbox subprocess, where sys.path[0] is this directory and
    # there is no importable `app` package. Import lineage for both contexts.
    try:
        from app.services.lineage import parse_lineage
    except ModuleNotFoundError:
        from lineage import parse_lineage  # script context: sibling module
    lineage = parse_lineage(source)

    diagnostics = {
        "mechanismCount": 0,
        "projectionCount": 0,
        "compositionCount": len(compositions),
        "editableVars": [],
        "readOnlyVars": [],
        "generatedVars": [],
        # Nodes with no module-level variable at all — written inside another
        # constructor's arguments, so there is no line of their own to edit
        # (#1117). Distinct from readOnlyVars, which *do* have a variable.
        "inlineVars": [],
        "importStyle": import_style,
        "isStandardized": is_standardized,
        "pnlVersion": getattr(pnl, "__version__", "unknown"),
        "lineage": lineage,
        "warnings": [],
        "notices": [],
    }

    # Count mechanisms and projections across all compositions
    comp_names = []
    for comp_data in compositions:
        comp_names.append(comp_data.get("varName") or comp_data.get("name", ""))
        for node in comp_data.get("nodes", []):
            if node.get("kind") == "mechanism":
                diagnostics["mechanismCount"] += 1
        diagnostics["projectionCount"] += len(comp_data.get("projections", []))
    diagnostics["compositionNames"] = comp_names

    # Compute model complexity metrics
    total_params = 0
    max_fan_in = 0
    max_fan_out = 0
    nesting_depth = 0

    def _count_depth(nodes, depth=0):
        nonlocal nesting_depth
        nesting_depth = max(nesting_depth, depth)
        for n in nodes:
            if n.get("kind") == "composition":
                _count_depth(n.get("nodes", []), depth + 1)

    for comp_data in compositions:
        _count_depth(comp_data.get("nodes", []))
        # Count params across all nodes
        for node in comp_data.get("nodes", []):
            total_params += len(node.get("params", {}))
            if node.get("function"):
                total_params += len(node["function"].get("params", {}))
        # Compute fan-in/fan-out per node
        in_count: dict = {}
        out_count: dict = {}
        for proj in comp_data.get("projections", []):
            s = proj.get("sender", {}).get("mechanism", "")
            r = proj.get("receiver", {}).get("mechanism", "")
            out_count[s] = out_count.get(s, 0) + 1
            in_count[r] = in_count.get(r, 0) + 1
        if in_count:
            max_fan_in = max(max_fan_in, max(in_count.values()))
        if out_count:
            max_fan_out = max(max_fan_out, max(out_count.values()))

    diagnostics["complexity"] = {
        "totalParams": total_params,
        "maxFanIn": max_fan_in,
        "maxFanOut": max_fan_out,
        "nestingDepth": nesting_depth,
    }

    if len(compositions) > 1:
        diagnostics["warnings"].append(
            f"File has {len(compositions)} top-level compositions: {', '.join(comp_names)}. "
            f"Use the composition selector in the toolbar to switch between them."
        )

    # Composition objects for role-based classification below.
    comp_objs = _collect_composition_objects(module, pnl)

    # Classify variables as editable (in line_map) vs view-only. Split view-only
    # into framework-generated learning nodes (objective / target / learning
    # mechanisms from add_*_learning_pathway — no user constructor to edit, so
    # view-only by design) vs genuinely non-standard declarations. The former
    # get a calm notice, not a "not matching pattern" warning (#822).
    for attr_name, attr_obj in vars(module).items():
        if attr_name.startswith("_"):
            continue
        if isinstance(attr_obj, (pnl.Mechanism, pnl.Projection)):
            if attr_name in line_map:
                diagnostics["editableVars"].append(attr_name)
            elif isinstance(attr_obj, pnl.Mechanism) and _is_generated_learning_node(
                attr_obj, comp_objs, pnl
            ):
                diagnostics["generatedVars"].append(attr_name)
            else:
                diagnostics["readOnlyVars"].append(attr_name)

    # A node can be in a composition and have no module-level variable at all:
    #
    #     pnl.LCControlMechanism(
    #         objective_mechanism=pnl.ObjectiveMechanism(name='Combine values'),
    #     )
    #
    # The loop above walks `vars(module)`, so such a node lands in none of the
    # three buckets. That is why the panel could report "5 mechanisms — 4
    # editable" and never say what the fifth one was: the count exposed it, but
    # nothing named it (#1117).
    # Names the author typed as `name='...'`, read from the parse tree.
    #
    # Distinguishes a node the user wrote inside a constructor from one the
    # framework assembled: PsyNeuLink builds names like "TARGET for Action
    # Selection" that appear nowhere in the file. A text scan would count a
    # commented-out line, and the comment-blanked view blanks string contents —
    # which is exactly where these names live. The tree has neither problem.
    _named_in_source = set()
    try:
        import ast as _ast

        for _n in _ast.walk(_ast.parse(source)):
            if isinstance(_n, _ast.Call):
                for _kw in _n.keywords:
                    if _kw.arg == "name" and isinstance(_kw.value, _ast.Constant):
                        if isinstance(_kw.value.value, str):
                            _named_in_source.add(_kw.value.value)
    except (SyntaxError, ValueError):
        # Unparseable source means every such node reads as framework-built,
        # which is the safer way to be wrong: it avoids pointing someone at
        # source that may not exist.
        pass

    module_mech_names = set()
    for _obj in vars(module).values():
        if isinstance(_obj, pnl.Mechanism):
            module_mech_names.add(_obj.name)
            module_mech_names.add(re.sub(r"-\d+$", "", _obj.name))

    for _comp in comp_objs:
        for _node in getattr(_comp, "nodes", []):
            if not isinstance(_node, pnl.Mechanism):
                continue
            if isinstance(_node, pnl.CompositionInterfaceMechanism):
                continue
            _clean = re.sub(r"-\d+$", "", _node.name)
            if _node.name in module_mech_names or _clean in module_mech_names:
                continue
            if _node.name in diagnostics["inlineVars"] or _node.name in diagnostics["generatedVars"]:
                continue
            # Same split as above, and the honest thing to say differs: one the
            # user wrote and can edit in the code, the other the framework built
            # and there is no source for at all.
            if _is_generated_learning_node(_node, comp_objs, pnl) or _node.name not in _named_in_source:
                diagnostics["generatedVars"].append(_node.name)
            else:
                diagnostics["inlineVars"].append(_node.name)

    # Detect mechanisms not inside any composition
    all_comp_nodes = set()
    for comp_data in compositions:
        for node in comp_data.get("nodes", []):
            name = node.get("name", "")
            all_comp_nodes.add(name)
            all_comp_nodes.add(re.sub(r'-\d+$', '', name))

    # A composition's controller (and its objective mechanism) belongs to the
    # composition without being one of its nodes: add_controller puts it in
    # comp.controller, not comp.nodes. It is not an orphan (#658).
    controller_ids = set()
    for comp_obj in comp_objs:
        ctrl = getattr(comp_obj, "controller", None)
        if ctrl is not None:
            controller_ids.add(id(ctrl))
            objective = getattr(ctrl, "objective_mechanism", None)
            if objective is not None:
                controller_ids.add(id(objective))

    orphan_mechs = []
    for attr_name, attr_obj in vars(module).items():
        if attr_name.startswith("_") or id(attr_obj) in controller_ids:
            continue
        if isinstance(attr_obj, pnl.Mechanism) and not isinstance(attr_obj, pnl.CompositionInterfaceMechanism):
            clean = re.sub(r'-\d+$', '', attr_obj.name)
            if attr_obj.name not in all_comp_nodes and clean not in all_comp_nodes:
                orphan_mechs.append(attr_name)

    if orphan_mechs:
        # Find the composition variable name for the suggestion
        comp_var = None
        for attr_name, attr_obj in vars(module).items():
            if isinstance(attr_obj, pnl.Composition) and not attr_name.startswith("_"):
                comp_var = attr_name
                break
        suggestion = ""
        if comp_var and len(orphan_mechs) <= 3:
            adds = ", ".join(f"{comp_var}.add_node({m})" for m in orphan_mechs)
            suggestion = f" — try: {adds}"
        diagnostics["warnings"].append(
            f"{len(orphan_mechs)} mechanism(s) not in any composition: {', '.join(orphan_mechs)}{suggestion}"
        )

    if diagnostics["readOnlyVars"]:
        diagnostics["warnings"].append(
            f"{len(diagnostics['readOnlyVars'])} variable(s) are view-only "
            f"(not matching 'var = pnl.Type(' pattern): {', '.join(diagnostics['readOnlyVars'][:5])}"
        )

    if diagnostics["inlineVars"]:
        _n = len(diagnostics["inlineVars"])
        _names = ", ".join(diagnostics["inlineVars"][:5])
        _more = "" if _n <= 5 else f" and {_n - 5} more"
        diagnostics["notices"].append(
            (f"{_names}{_more} is written" if _n == 1 else f"{_n} nodes are written")
            + " inside another component's settings, so "
            + ("it has" if _n == 1 else "they have")
            + " no line of "
            + ("its" if _n == 1 else "their")
            + " own to edit from the graph"
            + ("" if _n == 1 else f": {_names}{_more}")
            + ". You can still edit "
            + ("it" if _n == 1 else "them")
            + " in the code editor."
        )

    if diagnostics["generatedVars"]:
        diagnostics["notices"].append(
            f"{len(diagnostics['generatedVars'])} node(s) are generated by a learning "
            f"pathway and are view-only by design: {', '.join(diagnostics['generatedVars'][:5])}"
        )

    # Detect duplicate mechanism names (can cause confusion)
    mech_names = {}
    for attr_name, attr_obj in vars(module).items():
        if attr_name.startswith("_"):
            continue
        if isinstance(attr_obj, pnl.Mechanism):
            clean = re.sub(r'-\d+$', '', attr_obj.name)
            if clean in mech_names:
                diagnostics["warnings"].append(
                    f"Duplicate mechanism name '{clean}': variables '{mech_names[clean]}' and '{attr_name}'"
                )
            mech_names[clean] = attr_name

    # Detect PNL class calls inside function definitions. These nodes are
    # shown and editable in place (#422), so this is an informational notice
    # (not a warning) — surfaced via the calm "notices" channel (#423 follow-up).
    try:
        import ast
        from pathlib import Path
        source = Path(module.__file__).read_text() if hasattr(module, '__file__') else ""
        if source:
            tree = ast.parse(source)
            func_names = []
            pnl_names = {"TransferMechanism", "ProcessingMechanism", "DDM",
                         "RecurrentTransferMechanism", "IntegratorMechanism",
                         "ObjectiveMechanism", "ControlMechanism", "LearningMechanism",
                         "MappingProjection", "Composition", "AutodiffComposition"}
            for node in ast.walk(tree):
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    for child in ast.walk(node):
                        if isinstance(child, ast.Call):
                            func = child.func
                            name = None
                            if isinstance(func, ast.Attribute):
                                name = func.attr
                            elif isinstance(func, ast.Name):
                                name = func.id
                            if name and name in pnl_names:
                                if node.name not in func_names:
                                    func_names.append(node.name)
                                break
            if func_names:
                where = ", ".join(func_names[:3])
                diagnostics["notices"].append(
                    f"This model builds some nodes inside a function ({where}). "
                    "They're shown and editable here. Heads up: \"Convert to "
                    "Standard Format\" isn't supported for this layout."
                )
    except Exception:
        pass

    return diagnostics


def _version_mismatch_warning(file_version: str, current_version: str) -> str | None:
    """Return a version-mismatch warning, or None when the versions are close
    enough not to matter (#879).

    Only warns on a **major.minor** difference (e.g. 0.18 vs 0.19). Patch/micro
    components and dev/local build suffixes are ignored, so a model written for
    0.19.1 no longer warns against a 0.19.1.0+10.gABC dev build or a 0.19.2 patch
    release — that noise fired for essentially every bundled model against a
    from-source install.
    """
    def _major_minor(v: str) -> str:
        base = v.split("+")[0].split(".dev")[0]
        return ".".join(base.split(".")[:2])

    if not file_version or current_version in ("", "unknown"):
        return None
    if _major_minor(file_version) != _major_minor(current_version):
        return (
            f"Model was written for PsyNeuLink {file_version}, "
            f"but you are running {current_version}."
        )
    return None


def task_introspect(params):
    """Execute a .py file and introspect PsyNeuLink objects."""
    import time
    timings = {}

    t0 = time.time()
    import psyneulink as pnl
    timings["import_pnl"] = time.time() - t0

    from pathlib import Path

    file_path = params["file_path"]
    source = Path(file_path).read_text()

    # Parse header
    header = {}
    for line in source.splitlines():
        line = line.strip()
        if not line.startswith("#"):
            if line:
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

    # Version warnings — major.minor only, ignoring patch/dev/local suffixes (#879).
    warnings_list = []
    if header.get("psyneulink_version"):
        _vw = _version_mismatch_warning(
            header["psyneulink_version"], getattr(pnl, "__version__", "unknown")
        )
        if _vw:
            warnings_list.append(_vw)

    # Line map (includes indented function-scoped declarations — #422).
    line_map = _build_declaration_index(source)

    # Record existing Compositions before loading, so we can detect new ones
    # created inside functions (gc fallback for function-scoped Compositions).
    # Holds the objects, not just ids, so a freed one can't lend its id to a
    # Composition this load builds (#1382).
    import gc
    comps_before = _composition_snapshot()

    # Pre-validate syntax before execution (gives precise line numbers)
    try:
        compile(source, file_path, "exec")
    except SyntaxError as e:
        return {
            "compositions": [], "lineMap": line_map, "header": header,
            "error": f"Syntax error: {e.msg}",
            "errorLine": e.lineno,
            "errorCol": e.offset,
        }

    # Execute (with partial introspection on failure).
    # load_module suppresses execution + graphics side effects so we get the
    # model definition quickly without running simulations or opening graph
    # PDFs. When developer_mode is requested (#273 / #249, extracted pytest
    # tests), run_user_code lets the script's .run/.learn calls actually run.
    developer_mode = bool(params.get("developer_mode", False))
    flat = bool(params.get("flat", False))
    pytorch = bool(params.get("pytorch", False))
    t1 = time.time()
    execution_error = None
    skipped_statements = None
    # The warm worker is a long-lived process, so names from a prior load are
    # still in PsyNeuLink's global registry. Re-loading would re-register them
    # and append '-N' suffixes ('STATE' -> 'STATE-1'), surfacing as numbered
    # nodes on the canvas (#642). Clear the registry before each load so names
    # stay clean across repeated opens/reloads.
    pnl_registry.clear_registries(pnl)
    load_details = None
    try:
        module = load_module(file_path, run_user_code=developer_mode)
    except Exception as e:
        execution_error = str(e) or type(e).__name__
        load_details = error_details.describe(e, file_path, "introspect")  # #633
        # Degrade gracefully (#615). A normal load aborts at the first failing
        # statement, so a single broken one — e.g. a half-finished projection
        # mid-edit referencing an undefined endpoint — stops the Composition
        # from being built and collapses the whole model to "0 mechanisms".
        # Re-run statement-by-statement, skipping only the failing statements,
        # so the valid mechanisms + Composition still render. Clear the
        # registry first: the aborted normal load already registered the
        # objects defined before the error, and re-creating them would -1
        # suffix their names.
        try:
            pnl_registry.clear_registries(pnl)
            module, skipped_statements = load_module_resilient(
                file_path, run_user_code=developer_mode
            )
        except Exception:
            module = sys.modules.get("user_model")
        if module is None:
            # Extract line number from traceback if possible
            import traceback
            error_line = None
            for frame in traceback.extract_tb(e.__traceback__):
                if "user_model" in frame.filename or frame.filename == file_path:
                    error_line = frame.lineno
            return {
                "compositions": [], "lineMap": line_map, "header": header,
                "error": execution_error,
                "errorLine": error_line,
                "errorDetails": load_details,
                "partialExecution": True,
            }
    timings["exec_module"] = time.time() - t1

    # Introspect
    t2 = time.time()

    # Build projection name lookup: maps (sender_clean, receiver_clean) → var_name
    # For cross-comp projections, also maps (sender, composition_containing_receiver)
    def _clean(name):
        return re.sub(r'-\d+$', '', name) if name else name

    proj_name_lookup = {}
    all_comps = {}  # module-attr name → Composition object
    # Key by module attribute name (the Python variable), NOT comp.name —
    # the route's export endpoint does ``getattr(module, varName)`` to find
    # the live Composition, so the reported varName must be a real attr.
    # The in-process introspector (introspector.py) keys the same way; this
    # branch had drifted to using ``_clean(comp.name)``, which broke export
    # whenever the user's var name differed from comp.name (issue #106).
    for attr_name, attr_obj in vars(module).items():
        if isinstance(attr_obj, pnl.Composition) and not attr_name.startswith("_"):
            all_comps[attr_name] = attr_obj

    # Fallback: if no module-level Compositions found, search via gc.
    # Catches Compositions created inside functions (e.g. library models).
    if not all_comps:
        gc.collect()
        for obj in gc.get_objects():
            if isinstance(obj, pnl.Composition) and id(obj) not in comps_before:
                var_name = _clean(obj.name).replace(" ", "_")
                all_comps[var_name] = obj

    for attr_name, attr_obj in vars(module).items():
        if isinstance(attr_obj, pnl.MappingProjection) and not attr_name.startswith("_"):
            # Use getattr to tolerate projections whose .sender/.receiver
            # attributes haven't been resolved yet — some library models
            # (e.g. Cohen_Huston1994_horse_race, #165) construct projections
            # in a state where attribute access on .sender raises
            # AttributeError. Skip those for the name lookup; they'll still
            # show up under their auto-generated names in the graph.
            sender = getattr(attr_obj, "sender", None)
            receiver = getattr(attr_obj, "receiver", None)
            s = _clean(sender.owner.name) if sender and getattr(sender, "owner", None) else None
            r = _clean(receiver.owner.name) if receiver and getattr(receiver, "owner", None) else None
            if s and r:
                proj_name_lookup[(s, r)] = attr_name
                # Also map (sender, composition_containing_receiver)
                for comp_name, comp_obj in all_comps.items():
                    for node in comp_obj.nodes:
                        if _clean(node.name) == r:
                            proj_name_lookup[(s, comp_name)] = attr_name
                        # And reverse: (composition_containing_sender, receiver)
                        if _clean(node.name) == s:
                            proj_name_lookup[(comp_name, r)] = attr_name

    # Resolve PNL names → local vars now that the module has executed, so
    # function-scoped nodes get stable editable handles (#422).
    name_to_var = _build_name_index(source, vars(module))

    compositions = []
    for name, obj in all_comps.items():
        compositions.append(serialize_composition(name, obj, line_map, proj_name_lookup, name_to_var, flat=flat, pytorch=pytorch))
    timings["introspect"] = time.time() - t2
    timings["total"] = time.time() - t0

    # Print timings to stderr for server logs
    import sys as _sys
    _sys.stderr.write(f"[perf] sandbox introspect: import={timings['import_pnl']:.2f}s "
                      f"exec={timings['exec_module']:.2f}s "
                      f"introspect={timings['introspect']:.2f}s "
                      f"total={timings['total']:.2f}s\n")

    # Compute diagnostics for the UI
    diagnostics = _compute_diagnostics(module, compositions, line_map, pnl)

    result = {"compositions": compositions, "lineMap": line_map, "header": header, "diagnostics": diagnostics}
    if params.get("show_graph") and compositions and not developer_mode:
        try:
            result["showGraph"] = _show_graph_while_loaded(
                module, compositions, params["show_graph"], pnl
            )
        except Exception:  # an extra; never let it break loading the model
            pass
    if compositions and not developer_mode:
        # #385: the shape show_graph draws each node in, so the canvas draws
        # the same one (a circle where show_graph draws a circle); #425: and
        # how it draws each projection.
        try:
            t_shapes = time.time()
            shapes, edges, asked = _show_graph_looks(module, compositions, pnl, result.get("showGraph"))
            _sys.stderr.write(f"[perf] show_graph shapes: {time.time() - t_shapes:.3f}s "
                              f"({'asked' if asked else 'reused'})\n")
            if shapes:
                result["showGraphShapes"] = shapes
            if edges:
                # #425: each projection's arrowhead, line and colour, as
                # show_graph draws it.
                result["showGraphEdges"] = edges
            if asked:
                # Kept like the layout's answers, so "Like show_graph" with
                # these options needn't ask again.
                result.setdefault("showGraph", []).append(asked)
            # #469: with learning shown, show_graph draws each projection that
            # learns as a diamond of its own; the canvas draws the same.
            t_learning = time.time()
            learning, asked = _show_graph_learning_look(module, compositions, pnl, result.get("showGraph"))
            if learning:
                _sys.stderr.write(f"[perf] show_graph learning: {time.time() - t_learning:.3f}s "
                                  f"({'asked' if asked else 'reused'})\n")
                result["showGraphLearning"] = learning
            if asked:
                result.setdefault("showGraph", []).append(asked)
        except Exception:  # an extra; never let it break loading the model
            pass
    try:
        input_sets = _find_input_sets(module, all_comps)
    except Exception:  # never let an optional extra break loading the model
        input_sets = []
    if input_sets:
        result["inputSets"] = input_sets
    if warnings_list:
        result["warnings"] = warnings_list
    if execution_error:
        result["partialExecution"] = True
        # Lines the resilient re-run skipped (#615) — the broken statement(s)
        # that would otherwise have collapsed the whole model.
        if skipped_statements:
            result["skippedStatements"] = skipped_statements
            # #1235: a skipped projection is a connection PsyNeuLink refused to
            # make; say which, between what, and why, so the graph can show it.
            from pathlib import Path as _Path
            try:
                from app.services.dangling_check import find_broken_projections
            except ModuleNotFoundError:
                from dangling_check import find_broken_projections  # script context
            try:
                broken = find_broken_projections(_Path(file_path).read_text(), skipped_statements)
            except OSError:
                broken = []
            if broken:
                result["brokenProjections"] = broken
            # #254: a skipped statement that *defines* the model (a scheduler
            # condition, an add_* call, a mechanism) is a real error even
            # though the rest built. Reported as the load's error, with its
            # line, every time; the graph still shows what did build.
            try:
                from app.services.dangling_check import find_skipped_definitions
            except ModuleNotFoundError:
                from dangling_check import find_skipped_definitions  # script context
            try:
                definitions = find_skipped_definitions(
                    _Path(file_path).read_text(), skipped_statements)
            except OSError:
                definitions = []
            if definitions and compositions:
                result["error"] = definitions[0]["error"]
                result["errorLine"] = definitions[0]["line"]
                result["definitionErrors"] = definitions
        if compositions and "error" in result:
            pass  # a definition error, set above (#254): not a driver notice
        elif compositions:
            # #796: the model's definition loaded (compositions present). The
            # error is from a skipped module-level driver statement — e.g.
            # accessing run results / log data after the introspector's no-op'd
            # .run() (Kalanthroff_PCTC_2018, Cohen_Huston1994_horse_race). Not a
            # load failure — surface via the calm "notices" channel (not a
            # warning), since a module-level driver is normal for verbatim
            # PsyNeuLink scripts and the model loaded fine (#848). Keeps the
            # partial-execution diagnostics above.
            result.setdefault("notices", []).append(
                "Non-fatal: model definition loaded, but its module-level driver "
                f"raised after the no-op'd run: {execution_error}"
            )
        else:
            result["error"] = execution_error
            result["errorDetails"] = load_details
    if not compositions:
        if not execution_error:
            result["error"] = (
                "No PsyNeuLink Composition found at module scope. "
                "Define one with: comp = pnl.Composition(name='my_model')"
            )
    return result


# At most this many compositions are asked about per load: the outermost, and
# the one the page has open if that is a different one.
_SHOW_GRAPH_MAX_COMPOSITIONS = 2


def _outermost_composition(compositions):
    """The page's rule (modelStore): the first composition whose name isn't a
    node inside another composition."""
    def clean(n):
        return re.sub(r'-\d+$', '', n) if n else n

    nested = set()
    for c in compositions:
        for node in c.get("nodes") or []:
            if node.get("kind") == "composition":
                n = node.get("varName") or node.get("name")
                nested.update({n, clean(n)})
        # The flattened view inlines nested compositions out of `nodes` and
        # names them here (#48), as the page reads them. Without this the
        # flattened view took a nested composition for the outermost one, and
        # asked show_graph about it (#482).
        for n in c.get("childCompositions") or []:
            nested.update({n, clean(n)})
    names = [c["varName"] for c in compositions if c.get("varName")]
    return next((n for n in names if n not in nested and clean(n) not in nested),
                names[0] if names else None)


# A node statement in show_graph's Graphviz source: its name, then its
# attributes. An edge ("a" -> "b" [...]) has an arrow after the name, so it
# doesn't match.
_DOT_NODE = re.compile(r'^\s*("(?:[^"\\]|\\.)*"|[A-Za-z_][\w.]*)\s*\[(.*)\]\s*;?\s*$')
_DOT_SHAPE = re.compile(r'(?:^|[\s,])shape="?(\w+)"?')


def show_graph_node_shapes(dot):
    """The Graphviz shape show_graph gives each node, by node name (#385).

    Read from show_graph's own description, so the canvas draws what show_graph
    draws: ``doublecircle`` for a node on a cycle, ``octagon`` for a feedback
    sender, and so on, including any shape a model sets on show_graph itself.
    The ``node [...]`` default line and nodes with no shape of their own are
    skipped. A label comes before ``shape`` in Graphviz's sorted attributes,
    so the last ``shape=`` on the line is the node's own.
    """
    shapes = {}
    for line in (dot or "").splitlines():
        m = _DOT_NODE.match(line)
        if not m:
            continue
        name = m.group(1)
        if name.startswith('"'):
            name = re.sub(r'\\(.)', r'\1', name[1:-1])
        if name in ("node", "edge", "graph"):
            continue
        found = _DOT_SHAPE.findall(m.group(2))
        if found:
            shapes[name] = found[-1]
    return shapes


# An edge statement: its two ends (each a name, maybe with a :port), then its
# attributes.
_DOT_NAME = r'(?:"(?:[^"\\]|\\.)*"|[A-Za-z_][\w.]*)'
_DOT_EDGE = re.compile(
    rf'^\s*({_DOT_NAME})(?::{_DOT_NAME})*\s*->\s*({_DOT_NAME})(?::{_DOT_NAME})*\s*\[(.*)\]\s*;?\s*$'
)
_DOT_ATTR = re.compile(r'(\w+)=("(?:[^"\\]|\\.)*"|[^\s\]]+)')


def _dot_unquote(text):
    if text.startswith('"'):
        return re.sub(r'\\(.)', r'\1', text[1:-1])
    return text


def show_graph_edge_looks(dot):
    """How show_graph draws each projection, from its own description (#425).

    One entry per drawn edge, in show_graph's order: the two nodes it joins
    (by name) and the edge's ``arrowhead`` (``normal``, or ``box`` for a
    control projection), ``color``, ``style`` and ``penwidth`` as show_graph
    gave them. The invisible edges show_graph adds to rank its nodes are
    left out, and so are attributes it didn't set.
    """
    looks = []
    for line in (dot or "").splitlines():
        m = _DOT_EDGE.match(line)
        if not m:
            continue
        attrs = {k: _dot_unquote(v) for k, v in _DOT_ATTR.findall(m.group(3))}
        if attrs.get("style") == "invis":
            continue
        look = {"sender": _dot_unquote(m.group(1)), "receiver": _dot_unquote(m.group(2))}
        for key in ("arrowhead", "color", "style", "penwidth"):
            if attrs.get(key):
                look[key] = attrs[key]
        looks.append(look)
    return looks


def show_graph_learned_projections(dot):
    """The projections show_graph draws as nodes of their own, with learning
    shown (#469).

    show_graph (``_render_projection_as_node``) draws each projection that
    has a learning projection as a node in ``learning_projection_shape``, a
    diamond by default, named after the projection, between its two ends: a
    line with no arrowhead from the sender to it, an arrow from it to the
    receiver, and the learning projection from its learning mechanism to it.
    One entry per such node, in show_graph's order: its name, its ``shape``,
    ``color`` and ``penwidth`` as show_graph gave them, its ``sender`` and
    ``receiver``, and the nodes whose ``learning`` projections reach it.
    """
    nodes = {}
    order = []
    for line in (dot or "").splitlines():
        m = _DOT_NODE.match(line)
        if not m:
            continue
        name = _dot_unquote(m.group(1))
        if name in ("node", "edge", "graph"):
            continue
        attrs = {k: _dot_unquote(v) for k, v in _DOT_ATTR.findall(m.group(2))}
        if attrs.get("shape") in _PROJECTION_NODE_SHAPES:
            if name not in nodes:
                order.append(name)
            nodes[name] = attrs
    if not nodes:
        return []
    found = {name: {"name": name, "shape": nodes[name]["shape"], "sender": None,
                    "receiver": None, "learning": []} for name in order}
    for name in order:
        for key in ("color", "penwidth"):
            if nodes[name].get(key):
                found[name][key] = nodes[name][key]
    for e in show_graph_edge_looks(dot):
        if e["receiver"] in found and e["sender"] not in found:
            entry = found[e["receiver"]]
            if e.get("arrowhead") == "none" and entry["sender"] is None:
                entry["sender"] = e["sender"]
            else:
                entry["learning"].append(e["sender"])
        elif e["sender"] in found and found[e["sender"]]["receiver"] is None:
            found[e["sender"]]["receiver"] = e["receiver"]
    return [found[name] for name in order]


# The shapes show_graph's learning_projection_shape can take for a projection
# drawn as a node: its default, and the polygons a model might set instead.
_PROJECTION_NODE_SHAPES = {"diamond", "Mdiamond"}


def _show_graph_learning_look(module, compositions, pnl, answers=None):
    """show_graph's picture with learning shown (#469), for a model that learns.

    Its node shapes, its edges and the projections it draws as diamonds
    (show_graph_learned_projections), for the canvas to draw when Learning is
    shown. An answer this load already has with learning shown is reused;
    otherwise show_graph is asked once, only for a model with learning. A
    PyTorch picture (#72) draws the model differently, so it isn't used.
    Returns the look, or None, and the answer when it asked.
    """
    outer = _outermost_composition(compositions)
    if not outer:
        return None, None
    if not any(c.get("hasLearning") for c in compositions):
        return None, None
    answer = next((a["answer"] for a in answers or []
                   if a.get("composition") == outer
                   and (a.get("options") or {}).get("show_nested") == "nested"
                   and (a.get("options") or {}).get("show_learning")
                   and not (a.get("options") or {}).get("show_cim")
                   and "dot" in (a.get("answer") or {})
                   and not (a.get("answer") or {}).get("note")), None)
    asked = None
    if answer is None:
        comp = _resolve_composition(module, outer)
        if comp is None or not isinstance(comp, pnl.Composition):
            return None, None
        options = {
            "show_controller": True,
            "show_learning": True,
            "show_cim": False,
            "show_nested": "nested",
        }
        answer = _show_graph_source(pnl, comp, options)
        if "dot" not in answer:
            return None, None
        asked = {"composition": outer, "options": options, "answer": answer}
        if answer.get("note"):
            return None, asked
    dot = answer["dot"]
    look = {
        "shapes": show_graph_node_shapes(dot),
        "edges": show_graph_edge_looks(dot),
        "projections": show_graph_learned_projections(dot),
    }
    return look, asked


def _show_graph_looks(module, compositions, pnl, answers=None):
    """show_graph's shape for each node of the model (#385), and how it draws
    each projection (#425).

    Uses show_graph's description of the outermost composition with nested
    compositions open, which names every node. An answer this load already
    has (the "Like show_graph" layout's) is reused; otherwise show_graph is
    asked once, about 0.04-0.09 s. Returns the shapes, the edges (see
    show_graph_edge_looks) and, when it asked, the answer, for the route to
    keep.
    """
    outer = _outermost_composition(compositions)
    if not outer:
        return {}, [], None
    shapes = {}
    edges = None
    # The plain picture first; one with learning shown only adds its learning
    # nodes, and draws a projection that learns as a node of its own, so its
    # edges aren't used. A PyTorch picture (an answer with a note, #72) draws
    # the model differently, so it isn't used.
    usable = [a for a in answers or []
              if a.get("composition") == outer
              and (a.get("options") or {}).get("show_nested") == "nested"
              and "dot" in (a.get("answer") or {})
              and not (a.get("answer") or {}).get("note")]
    for a in sorted(usable, key=lambda a: bool(a["options"].get("show_learning"))):
        for name, shape in show_graph_node_shapes(a["answer"]["dot"]).items():
            shapes.setdefault(name, shape)
        if edges is None and not a["options"].get("show_learning"):
            edges = show_graph_edge_looks(a["answer"]["dot"])
    if shapes and edges is not None:
        return shapes, edges, None
    comp = _resolve_composition(module, outer)
    if comp is None or not isinstance(comp, pnl.Composition):
        return shapes, edges or [], None
    options = {
        "show_controller": True,
        "show_learning": False,
        "show_cim": False,
        "show_nested": "nested",
    }
    answer = _show_graph_source(pnl, comp, options)
    if "dot" not in answer:
        return shapes, edges or [], None
    for name, shape in show_graph_node_shapes(answer["dot"]).items():
        shapes.setdefault(name, shape)
    return shapes, show_graph_edge_looks(answer["dot"]), {"composition": outer, "options": options, "answer": answer}


def _show_graph_while_loaded(module, compositions, request, pnl):
    """Ask show_graph about the model this load just built (#27).

    The "Like show_graph" layout asks show_graph for the model's arrangement
    right after it loads. Asked separately, that loads the model a second time
    (about 2 s for EGO); asked here, from the model already built, it costs
    about 0.07 s per answer. The route keeps these answers in the show_graph
    cache, so the layout's own request is answered at once.

    The layout's options depend on the graph as drawn, which is only known
    after this load: whether nested compositions are shown open or folded
    (``show_nested``), and, when show_graph misses nodes, a retry with
    ``show_learning``. So each variant is asked for; an answer nobody uses
    costs little. ``request`` carries the options the page will ask with
    (``show_controller``, ``show_learning``) and, optionally, the composition
    it has open (``composition``).

    Never fails the load: a failure is recorded as show_graph's own refusal,
    which is what asking separately would have returned.
    """
    names = [c["varName"] for c in compositions if c.get("varName")]
    outermost = _outermost_composition(compositions)
    wanted = []
    for name in (outermost, request.get("composition")):
        if name and name in names and name not in wanted:
            wanted.append(name)
    wanted = wanted[:_SHOW_GRAPH_MAX_COMPOSITIONS]

    show_controller = bool(request.get("show_controller", True))
    show_learning = bool(request.get("show_learning", False))
    answers = []
    for name in wanted:
        comp = _resolve_composition(module, name)
        if comp is None or not isinstance(comp, pnl.Composition):
            continue
        for learning in sorted({show_learning, True}):
            for show_nested in ("nested", False):
                # The same options, in the same form, the page sends
                # (useShowGraphLayout.ts), so the cached answer is the one
                # it asks for.
                options = {
                    "show_controller": show_controller,
                    "show_learning": learning,
                    "show_cim": False,
                    "show_nested": show_nested,
                }
                answer = _show_graph_source(pnl, comp, options)
                answers.append({"composition": name, "options": options, "answer": answer})
    return answers


def describe_load_error(exc, file_path):
    """What went wrong while a model file ran, and where in it (#1235).

    The line is the deepest frame in the model file itself, not in PsyNeuLink,
    so it points at the user's statement that failed.
    """
    import traceback

    frames = [f for f in traceback.extract_tb(exc.__traceback__) if f.filename == file_path]
    where = frames[-1] if frames else None
    return {
        "type": type(exc).__name__,
        "message": str(exc),
        "line": where.lineno if where else None,
        "code": (where.line or "").strip() if where else "",
    }


def exception_text(exc, file_path=None):
    """An exception as a person can read it (#165).

    ``str()`` alone loses the type, and for some exceptions it is all there
    is: a KeyError's text is just the key, so the page showed nothing but
    ``'TD_Learning_Figure_5A'``. Name the type, and when the model file
    itself raised it, the line.
    """
    message = str(exc)
    text = f"{type(exc).__name__}: {message}" if message else type(exc).__name__
    if file_path:
        line = describe_load_error(exc, file_path)["line"]
        if line:
            return f"The model file raised {text} (line {line})"
    return text


def missing_composition_error(module, comp_name):
    """The error for a Composition that isn't there, saying why when we know.

    It used to be only "Composition 'X' not found", which is also what a model
    with a shape mismatch said: the file raised while building the Composition,
    the error was tolerated (#796), and the real cause, PsyNeuLink's own
    message naming the projection and the sizes, was thrown away (#1235).
    """
    load_error = getattr(module, "__psyneuview_load_error__", None)
    if not load_error:
        return {"error": f"Composition '{comp_name}' not found"}
    where = f" at line {load_error['line']}" if load_error["line"] else ""
    code = f" ({load_error['code']})" if load_error["code"] else ""
    return {
        "error": (
            f"The model file stopped{where}{code} before building '{comp_name}', "
            f"so there is nothing to run. {load_error['type']}: {load_error['message']}"
        ),
        "errorLine": load_error["line"],
    }


def _resolve_composition(module, comp_name):
    """Find the Composition the client asked to run/learn/graph/inspect.

    The client sends the composition's *display name* (its ``name=`` attribute),
    but a model may store it in a differently-named module variable — e.g. EGO's
    ``EGO_comp = construct_model()[0]`` yields a composition named "EGO" bound to
    the variable ``EGO_comp``. A bare ``getattr(module, comp_name)`` then misses
    it ("Composition 'EGO' not found", a #859-class gap #863 didn't cover). Try
    the attribute first, then fall back to matching any module-scope Composition
    by its ``.name``. Returns the Composition or None.
    """
    import psyneulink as pnl

    comp = getattr(module, comp_name, None)
    if isinstance(comp, pnl.Composition):
        return comp
    for obj in vars(module).values():
        if isinstance(obj, pnl.Composition) and getattr(obj, "name", None) == comp_name:
            return obj
    return None


def task_run(params):
    """Execute a composition with inputs."""
    import psyneulink as pnl

    file_path = params["file_path"]
    comp_name = params["composition_name"]
    inputs = params["inputs"]
    requested_mode = params.get("execution_mode")  # #764

    # Reset the registry so the run's names match the model's real names (not
    # '-2' suffixed by a prior load in this worker), and tolerate a raw library
    # model's post-run driver error so we still reach our own clean run (#796).
    def _load():
        return load_module(file_path, reset_registry=True, tolerate_exec_error=True)

    # #468: reuse the model this worker built for an earlier run of the same
    # content, in a fresh copy of its just-built state.
    module, comp, build_info = _built_for_execution(
        "run", file_path, comp_name, requested_mode, _load, fresh=params.get("fresh"))
    if comp is None or not isinstance(comp, pnl.Composition):
        return missing_composition_error(module, comp_name)
    # #672: a Run after a Learn uses the learned weights, as in PsyNeuLink.
    weights_report = _apply_session_weights(comp, params)

    # Resolve inputs
    pnl_inputs = {}
    for var_name, values in inputs.items():
        mech = _resolve_input_node(comp, module, var_name)
        if mech is None:
            return {"error": f"Input mechanism '{var_name}' not found"}
        pnl_inputs[mech] = [trial_array(v) for v in values]

    # AutodiffComposition (e.g. the Giallanza EGO model) only behaves correctly
    # under .learn() in PyTorch mode; plain .run() fails inside the nested EM
    # machinery (#363). The torch autograd path bypasses PsyNeuLink's scheduler,
    # so node.log / the _debugger hook capture nothing. Instead we instrument the
    # PyTorch wrappers to synthesize the same observability contract the normal
    # path produces, lighting up the stepper / Run State / value pills (#629).
    from app.services.execution_modes import stepping_support
    from app.services.executor import _resolve_run_execution_mode, format_pnl_call

    exec_mode, effective_mode, mode_reason = _resolve_run_execution_mode(pnl, requested_mode)

    if _is_autodiff(comp):
        # devel synthesizes the PyTorch-path observability contract here.
        # #475: still report whether the build exposes the `_debugger` hook so
        # the run panel / trace bar can explain degraded support (the autodiff
        # path never populates snapshots, but hook availability is build-level).
        result = _autodiff_observability(comp, pnl_inputs)
        result["debuggerHookAvailable"] = _debugger_hook_available()
        # This path goes through the torch wrappers regardless of what was
        # asked for, so report PyTorch and say why if it differs (#764).
        result["pnlCall"] = format_pnl_call(
            "run", comp.name, {"inputs": pnl_inputs, "execution_mode": pnl.ExecutionMode.PyTorch}
        )
        result["steppingSupport"] = stepping_support(effective_mode="PyTorch", is_autodiff=True)
        # #768: this path reports capture too, or the Run panel shows "?/?" for
        # every autodiff model. The numbers mean something slightly different
        # here: values are *synthesized* from the torch wrappers rather than
        # logged by the scheduler, and the snapshot caps never apply because
        # the capping listener only runs on the scheduler path — so nothing is
        # dropped, and saying so is the honest answer rather than omitting it.
        _synth_logs = result.get("logs") or {}

        def _loggable(c):
            """Count recursively — the torch wrappers expose nested EM internals
            ("CONTEXT [QUERY]", "STATE [RETRIEVED]"), so a top-level-only
            denominator reads as 16 of 8."""
            total = 0
            for n in getattr(c, "nodes", []) or []:
                if isinstance(n, pnl.Composition):
                    total += _loggable(n)
                elif hasattr(n, "log"):
                    total += 1
            return total

        result["capture"] = {
            "nodesLogged": len(_synth_logs),
            "nodesAvailable": max(len(_synth_logs), _loggable(comp)),
            "nodeNames": sorted(_synth_logs),
            "snapshots": len(result.get("debuggerSnapshots") or []),
            "snapshotsDropped": {"parameterSetting": 0, "global": 0},
            "truncated": False,
            "synthesized": True,
            "caps": {
                "parameterSetting": _MAX_PARAMETER_SETTING_SNAPSHOTS,
                "global": _MAX_DEBUGGER_SNAPSHOTS,
            },
        }
        result["executionMode"] = "PyTorch"
        result["executionModeReason"] = (
            None
            if effective_mode == "PyTorch"
            else f"AutodiffComposition runs under PyTorch; the {effective_mode} selection does not apply."
        )
        result["build"] = build_info
        result["weightsApplied"] = weights_report
        return result

    # Enable logging
    # #768: log every node's value by default — that is what the debugger,
    # value pills and Run State all read. `log_nodes` narrows it when a big
    # model makes full capture expensive; None keeps today's behaviour.
    wanted = params.get("log_nodes")
    logged_nodes = []
    for node in comp.nodes:
        if not hasattr(node, "log"):
            continue
        if wanted is not None and node.name not in wanted:
            continue
        node.log.set_log_conditions("value")
        logged_nodes.append(node.name)

    # Run, capturing debugger snapshots if the _debugger hook is available
    # in this PsyNeuLink build. Phase 2A of #247: backend-only wire-up of
    # `_debugger.set_listener` — UI doesn't consume the snapshots yet, but
    # surfacing them in the response unblocks the next iteration.
    # #766: describe the call from the same kwargs the runner uses, so the
    # displayed source and the executed call cannot disagree.
    run_kwargs = {"inputs": pnl_inputs, "execution_mode": exec_mode}
    pnl_call = format_pnl_call("run", comp.name, run_kwargs)
    # #459: each trial's output labels, read in the run's own context.
    from app.services.output_labels import attach_output_labels, watch_output_labels

    label_recorder = watch_output_labels(comp, run_kwargs)
    # #334: time each trial inside the run (added after pnl_call so the shown
    # call stays the user's own).
    # #658: the controller's chosen values, per trial (before the timing hook
    # so the timing still measures only the trial itself).
    control_signals, control_per_trial = watch_control_allocations(comp, run_kwargs)
    on_trial = None
    if params.get("stream_progress"):
        # #681: name the nodes that run until they reach something, so a run
        # stopped at its time limit can say why it may never have ended; and
        # carry each trial's output, so a stopped run keeps what finished.
        _emit_progress({"waits": _waiting_nodes(comp)})

        def on_trial(count, seconds):
            _emit_trial_progress(count, seconds, _trial_output(comp, count))
    trial_seconds = add_trial_timing(run_kwargs, on_trial=on_trial)

    debugger_snapshots, execution_trial_boundaries, snapshots_dropped = _run_capturing_debugger_snapshots(
        comp, pnl_inputs, run_kwargs=run_kwargs
    )

    # Collect results
    trial_results = []
    for i, r in enumerate(comp.results):
        trial_results.append({"trial": i, "output": to_json(r)})
    output_labels = attach_output_labels(comp, trial_results, label_recorder, list(comp.results))

    node_logs = {}
    for node in comp.nodes:
        if hasattr(node, "log"):
            try:
                context_data = run_log_entry(node.log.nparray_dictionary(), comp.default_execution_id)
                if context_data is not None:
                    node_logs[node.name] = {
                        "trials": [int(t[0]) for t in context_data.get("Trial", [])],
                        "values": to_json(context_data.get("value", np.array([]))),
                    }
            except Exception:
                pass

    # Capture execution trace from scheduler
    execution_trace = []
    execution_counts = {}
    try:
        eid = comp.default_execution_id
        exec_list = comp.scheduler.execution_list.get(eid, [])
        for step in exec_list:
            step_nodes = []
            for n in step:
                name = re.sub(r'-\d+$', '', n.name) if hasattr(n, 'name') else str(n)
                step_nodes.append(name)
                execution_counts[name] = execution_counts.get(name, 0) + 1
            execution_trace.append(step_nodes)
    except Exception:
        pass

    return {
        "results": trial_results,
        # #334: seconds per trial, aligned with `results`. Empty when the mode
        # runs trials in compiled code (no per-trial hooks) or counts disagree.
        "trial_seconds": (
            [round(t, 6) for t in trial_seconds]
            if len(trial_seconds) == len(trial_results) else []
        ),
        "executionMode": effective_mode,
        "executionModeReason": mode_reason,
        "pnlCall": pnl_call,
        # #767: the trace has to say which mode produced it — stepping means
        # different things under each, and a trace that doesn't say is a trap.
        "steppingSupport": stepping_support(
            effective_mode=effective_mode, is_autodiff=_is_autodiff(comp)
        ),
        # #768: what this run actually captured, including what the caps threw
        # away. A truncated trace that doesn't say so reads as a complete one.
        "capture": {
            "nodesLogged": len(logged_nodes),
            "nodesAvailable": sum(1 for n in comp.nodes if hasattr(n, "log")),
            "nodeNames": logged_nodes,
            "snapshots": len(debugger_snapshots),
            "snapshotsDropped": snapshots_dropped,
            "truncated": any(snapshots_dropped.values()),
            "caps": {
                "parameterSetting": _MAX_PARAMETER_SETTING_SNAPSHOTS,
                "global": _MAX_DEBUGGER_SNAPSHOTS,
            },
        },
        "outputNames": _output_names(comp),
        **output_labels,
        "logs": node_logs,
        "numTrials": len(trial_results),
        "controlAllocations": control_allocations_result(
            control_signals, control_per_trial, len(trial_results)
        ),
        "controllerSearch": controller_search(comp),
        "executionTrace": execution_trace,
        "executionTrialBoundaries": execution_trial_boundaries,
        "executionCounts": execution_counts,
        "debuggerSnapshots": debugger_snapshots,
        "debuggerHookAvailable": _debugger_hook_available(),
        # #468: how long building the model took, and whether a kept build
        # was reused ("hit"), so build and trial time are reported apart.
        "build": build_info,
        # #672: which weights the run used (None: the code's own).
        "weightsApplied": weights_report,
    }


def _built_for_execution(task, file_path, comp_name, execution_mode, load, fresh=False):
    """The module and Composition to run or train, and how they were got.

    A kept build of the same content (#468) is reused when it can be put back
    exactly as a fresh build would leave it; otherwise the model is built as
    before. Returns ``(module, comp, build_info)``; ``comp`` is None when the
    module has no such Composition.
    """
    # The model's folder first on the path for this task (#494), on a kept
    # build too, which skips the load that would do it: code the model runs
    # imports its own folder's helpers, never the last model's. The task's
    # end takes it off again (``leave_current``).
    model_folder.switch_to(file_path)
    return _built_model_cache().acquire(
        task, file_path, execution_mode, load,
        lambda module: _resolve_composition(module, comp_name),
        fresh=bool(fresh),
    )


def run_log_entry(log_dict, execution_id):
    """A node's log for the run just made: the entry for the run's own
    context (#514).

    PsyNeuLink's log holds an entry for every context the node was logged in,
    and the run's is not always the last: a context left by building or
    opening the model can follow it, with no trials and a value of None. The
    reply used to take the last entry, and the page crashed reading it. With
    no entry for the run's context, the last entry that has trials stands in;
    with none, the node logged nothing in this run (None).
    """
    if not log_dict:
        return None
    for key in (execution_id, str(execution_id)):
        if key in log_dict:
            return log_dict[key]
    with_trials = [d for d in log_dict.values() if len(d.get("Trial", [])) > 0]
    return with_trials[-1] if with_trials else None


def task_learn(params):
    """Train a learning-capable composition (#534 L1; non-autodiff #997)."""
    import psyneulink as pnl

    file_path = params["file_path"]
    comp_name = params["composition_name"]
    requested_mode = params.get("execution_mode")

    # A model file's own driver code may raise once its runs are no-op'd;
    # the Composition is built by then (#796, #161). The registry is reset as
    # for a run, so the projections keep their real names: learned weights
    # are kept by name (#672), and a warm worker that loaded the model before
    # would otherwise call them "Input Weights-1".
    def _load():
        return load_module(file_path, reset_registry=True, tolerate_exec_error=True)

    module, comp, build_info = _built_for_execution(
        "learn", file_path, comp_name, requested_mode, _load, fresh=params.get("fresh"))
    if comp is None or not isinstance(comp, pnl.Composition):
        return missing_composition_error(module, comp_name)
    # #672: continue from the weights this model learned earlier in the
    # session (or the saved ones the user chose), as PsyNeuLink does.
    weights_report = _apply_session_weights(comp, params)
    result = _task_learn_composition(comp, module, params, pnl)
    if isinstance(result, dict) and "error" not in result:
        result["build"] = build_info
        result["compositionName"] = comp_name
        result["weightsApplied"] = weights_report
        from app.services import trained_weights

        result["trainedWeights"] = trained_weights.to_lists(trained_weights.extract(comp))
    return result


def task_weights_shapes(params):
    """The shape of each projection a Learn changes, to match saved weights
    against (#672)."""
    import psyneulink as pnl
    from app.services import trained_weights

    file_path = params["file_path"]
    comp_name = params["composition_name"]

    def _load():
        return load_module(file_path, reset_registry=True, tolerate_exec_error=True)

    module, comp, _ = _built_for_execution("run", file_path, comp_name, None, _load)
    if comp is None or not isinstance(comp, pnl.Composition):
        return missing_composition_error(module, comp_name)
    return {"shapes": trained_weights.shapes(comp)}


def _apply_session_weights(comp, params):
    """Put the session's weights for this model on ``comp`` (#672).

    Returns what was applied and skipped, or None when the run uses the
    code's own weights."""
    weights = params.get("initial_weights")
    if not weights:
        return None
    from app.services import trained_weights

    return trained_weights.apply(comp, weights)


def _task_learn_composition(comp, module, params, pnl):
    from app.services.pathway_learning import METRICS, mean_trial_seconds

    inputs = params["inputs"]
    targets = params.get("targets") or {}
    epochs = int(params.get("epochs", 10))
    learning_rate = params.get("learning_rate")
    requested_mode = params.get("execution_mode")
    if not _is_autodiff(comp):
        # #997: a plain Composition trains through its learning pathways under
        # Python. One implementation, shared with the in-process executor. In
        # job mode each epoch is its own learn() call and its own progress
        # line, so streaming and cancel work exactly as on the autodiff path.
        from app.services.pathway_learning import learn_pathway_composition

        on_epoch = None
        if params.get("stream_progress"):
            def on_epoch(epoch, value, extra):
                # "loss" keeps its name for old clients; "metric" (in extra)
                # says what it actually measures.
                print(
                    PROGRESS_MARKER
                    + json.dumps({"epoch": epoch, "epochs": epochs, "loss": value, **extra}),
                    flush=True,
                )

        result = learn_pathway_composition(
            comp, module, inputs, targets,
            epochs=epochs, learning_rate=learning_rate,
            requested_mode=requested_mode,
            resolve_node=_resolve_input_node, serialize=to_json,
            on_epoch=on_epoch,
        )
        return result
    if epochs < 1:
        return {"error": "epochs must be >= 1"}

    pnl_inputs = {}
    for var_name, values in inputs.items():
        mech = _resolve_input_node(comp, module, var_name)
        if mech is None:
            return {"error": f"Input mechanism '{var_name}' not found"}
        pnl_inputs[mech] = [trial_array(v) for v in values]

    pnl_targets = {}
    for var_name, values in targets.items():
        mech = _resolve_input_node(comp, module, var_name)
        if mech is None:
            return {"error": f"Target mechanism '{var_name}' not found"}
        pnl_targets[mech] = [np.array(v, dtype=float) for v in values]

    if not pnl_inputs or not pnl_targets:
        return {"error": "Learning requires at least one input and one target"}

    trial_counts = {len(v) for v in pnl_inputs.values()}
    trial_counts |= {len(v) for v in pnl_targets.values()}
    if len(trial_counts) != 1:
        return {"error": "All inputs and targets must supply the same number of trials"}
    num_trials = trial_counts.pop()

    # #765: one implementation, imported — this file used to carry its own copy
    # that silently returned PyTorch for everything, so the two could drift.
    from app.services.executor import _resolve_learn_execution_mode

    exec_mode, effective_mode, mode_reason = _resolve_learn_execution_mode(pnl, requested_mode)
    learn_base = {
        "execution_mode": exec_mode,
        "minibatch_size": 1,
    }
    if learning_rate is not None:
        learn_base["learning_rate"] = float(learning_rate)

    # #766: same principle as the run path — render what we actually pass.
    from app.services.executor import format_pnl_call

    pnl_call = format_pnl_call(
        "learn",
        comp.name,
        {
            "inputs": {"inputs": pnl_inputs, "targets": pnl_targets, "epochs": epochs},
            **learn_base,
        },
    )
    # #357: per-trial times for the Learn panel, added after pnl_call so the
    # shown call stays the user's own.
    learn_trial_seconds = add_trial_timing(learn_base)

    if params.get("stream_progress"):
        # Job mode (#535): drive learn() one epoch at a time — weights and
        # torch_losses persist on the comp across calls — and emit a
        # progress line after each epoch for the job layer to stream.
        epoch_losses = []
        seen_losses = 0
        for e in range(epochs):
            comp.learn(
                inputs={"inputs": pnl_inputs, "targets": pnl_targets, "epochs": 1},
                **learn_base,
            )
            raw = np.asarray(comp.torch_losses, dtype=float).flatten()
            chunk = raw[seen_losses:]
            seen_losses = len(raw)
            loss = float(chunk.mean()) if len(chunk) else None
            epoch_losses.append(loss)
            print(
                PROGRESS_MARKER
                + json.dumps({"epoch": e + 1, "epochs": epochs, "loss": loss, "metric": "loss"}),
                flush=True,
            )
            if loss is not None and not np.isfinite(loss):
                # Diverged (#683): later epochs can only stay NaN or infinite,
                # so stop here; the job layer reports the epoch.
                break
        epoch_losses = [l for l in epoch_losses if l is not None]
    else:
        comp.learn(
            inputs={"inputs": pnl_inputs, "targets": pnl_targets, "epochs": epochs},
            **learn_base,
        )
        # torch_losses holds one entry per optimization step (retained by
        # default); average each epoch's chunk to report a per-epoch loss.
        raw_losses = np.asarray(comp.torch_losses, dtype=float).flatten()
        epoch_losses = []
        if len(raw_losses):
            steps = max(1, len(raw_losses) // epochs)
            for i in range(epochs):
                chunk = raw_losses[i * steps:(i + 1) * steps]
                if len(chunk):
                    epoch_losses.append(float(chunk.mean()))
    final_loss = epoch_losses[-1] if epoch_losses else None

    # comp.results accumulates across all epochs; the last num_trials entries
    # (after the optimization-step stride) are the final-epoch outputs.
    stride = _optimizations_per_minibatch(comp)
    all_results = list(comp.results)[::stride]
    final_results = all_results[-num_trials:]
    trial_results = [
        {"trial": i, "output": to_json(r)} for i, r in enumerate(final_results)
    ]

    return {
        "finalLoss": final_loss,
        "epochLosses": epoch_losses,
        "epochs": epochs,
        "learningRate": learning_rate,
        "numTrials": num_trials,
        "results": trial_results,
        "executionMode": effective_mode,
        "executionModeReason": mode_reason,
        "pnlCall": pnl_call,
        # #997: name what epochLosses measure, so the UI labels it honestly.
        "learningKind": "autodiff",
        "metric": METRICS["loss"],
        # #357: each trial's mean time over the epochs, aligned with `results`.
        "trial_seconds": mean_trial_seconds(learn_trial_seconds, num_trials, epochs),
    }


# Cap snapshot list size to bound memory on pathological runs.
_MAX_DEBUGGER_SNAPSHOTS = 10000

# PARAMETER_SETTING fires on every internal parameter write during execution.
# These names are per-execution bookkeeping with no analytical value to the
# UI; dropping them turns ~500 firings in a trivial 2-trial run into a handful
# of meaningful ones (weights, user-set params). First-pass denylist — the
# UI-consumer contract (#464) will refine it.
# Even after the denylist, PARAMETER_SETTING dwarfs every other category
# (~1000+ kept writes in a 2-trial Stroop run). Cap it on its own so it can't
# consume the global snapshot budget and starve the low-volume categories that
# trace stepping depends on (EXECUTION_SET / NODE_EXECUTION / run+trial
# boundaries). #464 will replace this coarse cap with real relevance filtering.
_MAX_PARAMETER_SETTING_SNAPSHOTS = 500

_PARAMETER_SETTING_DENYLIST = frozenset({
    "value",
    "variable",
    "previous_value",
    "execution_count",
    "num_executions",
    "num_executions_before_finished",
    "is_finished_flag",
})


def _debugger_hook_available() -> bool:
    """True when this PsyNeuLink build ships the `_debugger` hook.

    The run response carries this so the frontend can explain *why* per-node
    values / snapshots are missing on stock builds (#475) rather than looking
    silently broken. Mirrors the import guard in
    ``_run_capturing_debugger_snapshots``.
    """
    try:
        import psyneulink._debugger  # noqa: F401
    except Exception:
        return False
    return True


def _emit_progress(event: dict) -> None:
    """One progress line, for the parent to relay (#357).

    Written to the real stdout: a model's own prints are routed to stderr
    while it loads (#865), and this line is for the parent, not the model.
    """
    out = sys.__stdout__
    out.write(PROGRESS_MARKER + json.dumps(event) + "\n")
    out.flush()


def _emit_trial_progress(count, seconds, output=None):
    """One progress line per finished trial (#357), with its output when it
    is small enough to carry (#681)."""
    event = {"trial": count, "seconds": round(seconds, 6)}
    if output is not None:
        event["output"] = output
    _emit_progress(event)


#: A trial's output larger than this (as JSON) isn't carried in its progress line.
_MAX_TRIAL_OUTPUT_CHARS = 20_000


def _trial_output(comp, count):
    """The output of trial ``count`` (1-based) of the run in flight, or None."""
    try:
        results = comp.results
        if len(results) < count:
            return None
        out = to_json(results[count - 1])
        return out if len(json.dumps(out)) <= _MAX_TRIAL_OUTPUT_CHARS else None
    except Exception:
        return None


def _waiting_nodes(comp) -> list:
    """The nodes that run until they reach something (#681): a DDM, or any
    node executed until finished whose function has a threshold. Each with
    its threshold and noise when they are plain numbers."""
    waits = []
    for node in getattr(comp, "nodes", []) or []:
        try:
            if not getattr(node, "execute_until_finished", False):
                continue
            fn = getattr(node, "function", None)
            threshold = _plain_number(getattr(getattr(fn, "defaults", None), "threshold", None))
            if threshold is None and type(node).__name__ != "DDM":
                continue
            waits.append({
                "name": node.name,
                "kind": type(node).__name__,
                "threshold": threshold,
                "noise": _plain_number(getattr(getattr(fn, "defaults", None), "noise", None)),
            })
        except Exception:
            continue
    return waits


def _plain_number(value):
    try:
        if value is None:
            return None
        arr = np.asarray(value, dtype=float)
        number = float(arr.reshape(-1)[0]) if arr.size == 1 else None
        return number if number is not None and np.isfinite(number) else None
    except Exception:
        return None


def add_trial_timing(run_kwargs, on_trial=None):
    """Time each trial of a ``Composition.run`` call (#334).

    ``on_trial(count, seconds)``, when given, is called after each trial with
    how many trials have finished and how long the last one took: the live
    "Trial 3 of 10" progress (#357).

    Wraps ``call_before_trial`` / ``call_after_trial`` in ``run_kwargs`` (in
    place), chaining any callbacks already there, and returns the list that
    fills with one duration in seconds per trial as the run proceeds. The
    timing sits where the work happens, so it excludes worker start-up, model
    load and response building.

    Compiled execution modes run the trial loop outside Python and never call
    the hooks; the list then stays empty and the UI shows no per-trial time.
    """
    import time
    from psyneulink.core.globals.utilities import call_with_pruned_args

    seconds = []
    started = [None]
    before = run_kwargs.get("call_before_trial")
    after = run_kwargs.get("call_after_trial")

    def _before(context=None):
        if before is not None:
            call_with_pruned_args(before, context=context)
        started[0] = time.perf_counter()

    def _after(context=None):
        if started[0] is not None:
            seconds.append(time.perf_counter() - started[0])
            started[0] = None
            if on_trial is not None:
                try:
                    on_trial(len(seconds), seconds[-1])
                except Exception:
                    pass  # progress is a courtesy; it must never fail a run
        if after is not None:
            call_with_pruned_args(after, context=context)

    run_kwargs["call_before_trial"] = _before
    run_kwargs["call_after_trial"] = _after
    return seconds


def watch_control_allocations(comp, run_kwargs):
    """Record the controller's chosen values on each trial (#658).

    Chains a ``call_after_trial`` hook into ``run_kwargs`` (in place) that
    reads every control signal's value in the run's own context, and returns
    ``(signals, per_trial)``: one entry per signal (its name, the node and the
    parameter it sets) and, per trial, the value each one chose. Both stay
    empty when the composition has no controller, or when a compiled mode
    runs the trials without calling the hook, so nothing is ever shown that
    the run did not produce.
    """
    from psyneulink.core.globals.utilities import call_with_pruned_args

    ctrl = getattr(comp, "controller", None)
    signals_out, per_trial = [], []
    if ctrl is None or not getattr(comp, "enable_controller", True):
        return signals_out, per_trial
    signals = list(getattr(ctrl, "control_signals", []) or [])
    if not signals:
        return signals_out, per_trial
    for sig in signals:
        targets = [
            (p.receiver.owner.name, p.receiver.name)
            for p in getattr(sig, "efferents", []) or []
            if getattr(p, "receiver", None) is not None and getattr(p.receiver, "owner", None) is not None
        ]
        node, param = targets[0] if targets else (None, None)
        signals_out.append({"name": sig.name, "node": node, "parameter": param})

    after = run_kwargs.get("call_after_trial")

    def _after(context=None):
        row = []
        for sig in signals:
            try:
                value = np.asarray(sig.parameters.value.get(context), dtype=float).ravel()
                row.append(float(value[0]) if value.size == 1 else [float(v) for v in value])
            except Exception:
                row.append(None)
        per_trial.append(row)
        if after is not None:
            call_with_pruned_args(after, context=context)

    run_kwargs["call_after_trial"] = _after
    return signals_out, per_trial


def controller_search(comp):
    """The composition's controller and its search function's name, or None
    (#658): the run route needs both to recognise PsyNeuLink's known-harmless
    GridSearch notice for a controller PsyNeuView wrote."""
    ctrl = getattr(comp, "controller", None)
    function = getattr(ctrl, "function", None)
    if ctrl is None or function is None:
        return None
    return {"controller": ctrl.name, "function": getattr(function, "name", "")}


def control_allocations_result(signals, per_trial, num_trials):
    """The ``controlAllocations`` block of a run result, or None (#658).

    Only when there is one row per trial: a partial record would be shown
    against the wrong trials."""
    if not signals or len(per_trial) != num_trials or num_trials == 0:
        return None
    return {"signals": signals, "values": per_trial}


def _run_capturing_debugger_snapshots(comp, pnl_inputs, execution_mode=None, run_kwargs=None):
    """Run ``comp`` with a ``_debugger`` listener attached.

    Returns ``(snapshots, trial_boundaries)`` where ``trial_boundaries`` is a
    list of step indices into ``executionTrace`` at which a new trial starts
    (``[0, n0, n0+n1, ...]``). Falls back to ``([], [0])`` if the PsyNeuLink
    build doesn't ship the ``_debugger`` module yet — that keeps older PNL
    pinnings working unchanged; the frontend treats a single-element list as
    "no per-trial nav available" and hides the trial-step buttons.

    Snapshots are intentionally small dicts: one per fired category, JSON-clean,
    tagged with the current trial number. ``trial_num`` is threaded through a
    closure variable because ``EXECUTION_SET`` / ``NODE_EXECUTION`` don't carry
    it in their locals (only ``BEGINNING_OF_TRIAL`` / ``END_OF_TRIAL`` do).
    """
    if run_kwargs is None:
        run_kwargs = {"inputs": pnl_inputs}
        if execution_mode is not None:
            run_kwargs["execution_mode"] = execution_mode

    # #768: both caps below drop snapshots silently. Count what they discard so
    # the response can say the trace is truncated rather than letting a partial
    # capture read as a complete one.
    dropped = {"parameterSetting": 0, "global": 0}

    try:
        from psyneulink import _debugger
    except ImportError:
        comp.run(**run_kwargs)
        return [], [0], dropped

    snapshots = []
    current_trial = [None]
    # EXECUTION_SET firings map 1:1 to executionTrace steps (Phase 2C, #308),
    # so counting them gives us the step index that a BEGINNING_OF_TRIAL
    # introduces.
    step_count = [0]
    trial_boundaries = []
    param_setting_count = [0]

    def listener(category, locals_provider):
        if category is _debugger.BreakpointCategory.BEGINNING_OF_TRIAL:
            trial_boundaries.append(step_count[0])
        elif category is _debugger.BreakpointCategory.EXECUTION_SET:
            step_count[0] += 1

        # Stop building PARAMETER_SETTING snapshots once its own cap is hit,
        # before the (relatively expensive) build — protects the global budget.
        if (category is _debugger.BreakpointCategory.PARAMETER_SETTING
                and param_setting_count[0] >= _MAX_PARAMETER_SETTING_SNAPSHOTS):
            dropped["parameterSetting"] += 1
            return
        if len(snapshots) >= _MAX_DEBUGGER_SNAPSHOTS:
            dropped["global"] += 1
            return
        try:
            snap = _build_snapshot(category, locals_provider, current_trial)
        except Exception:
            # A buggy locals build must not poison the run.
            return
        if snap is not None:
            snapshots.append(snap)
            # Count only kept (non-denylisted) writes toward the cap.
            if category is _debugger.BreakpointCategory.PARAMETER_SETTING:
                param_setting_count[0] += 1

    _debugger.set_listener(listener)
    try:
        comp.run(**run_kwargs)
    finally:
        _debugger.set_listener(None)
    # If the hook is installed but no BEGINNING_OF_TRIAL fired (e.g. a build
    # that only emits the leaf categories), still return a sane single-trial
    # boundary so the frontend sees a consistent shape.
    if not trial_boundaries:
        trial_boundaries = [0]
    return snapshots, trial_boundaries, dropped


def _build_snapshot(category, locals_provider, current_trial):
    """Build one snapshot dict for a fired category, or ``None`` to skip."""
    from psyneulink import _debugger

    name = category.name  # stable enum identifier, e.g. "NODE_EXECUTION"

    if category is _debugger.BreakpointCategory.BEGINNING_OF_TRIAL:
        locs = locals_provider()
        current_trial[0] = locs.get("trial_num")
        return {"category": name, "trial_num": current_trial[0]}

    if category is _debugger.BreakpointCategory.END_OF_TRIAL:
        locs = locals_provider()
        outputs = locs.get("outputs")
        # PsyNeuLink builds disagree on the shape of ``outputs`` here:
        # current jonhanke-dev passes ``get_output_values()`` (an ndarray),
        # the expanded-categories branch (#250 follow-up) passes a
        # ``{node: value}`` dict. Handle both so this works across pinnings.
        if hasattr(outputs, "items"):
            serialized = {_node_name(n): to_json(v) for n, v in outputs.items()}
        else:
            serialized = to_json(outputs)
        return {
            "category": name,
            "trial_num": locs.get("trial_num"),
            "outputs": serialized,
        }

    if category is _debugger.BreakpointCategory.EXECUTION_SET:
        locs = locals_provider()
        return {
            "category": name,
            "trial_num": current_trial[0],
            "execution_set": [_node_name(n) for n in (locs.get("execution_set") or ())],
        }

    if category is _debugger.BreakpointCategory.NODE_EXECUTION:
        locs = locals_provider()
        node = locs.get("node")
        context = locs.get("context")
        return {
            "category": name,
            "trial_num": current_trial[0],
            "node": _node_name(node) if node is not None else None,
            "output": _safe_node_value(node, context),
        }

    # --- Categories below were dropped by the original spike (#247) and are
    #     restored here (#460). The frontend snapshot table renders all of
    #     these generically: `node` / `execution_set` feed the "node" column,
    #     `output` / `outputs` feed the "output" column, and `trial_num` feeds
    #     the "trial" column. Keep every payload JSON-clean (via `to_json`)
    #     and small.

    if category is _debugger.BreakpointCategory.INPUTS_TO_NODE:
        # Fires once per node, just before `node.execute`, carrying the inputs
        # the node is about to receive. locals: {node, execution_set,
        # scheduler, context}.
        locs = locals_provider()
        node = locs.get("node")
        context = locs.get("context")
        return {
            "category": name,
            "trial_num": current_trial[0],
            "node": _node_name(node) if node is not None else None,
            "output": _safe_node_input(node, context),
        }

    if category is _debugger.BreakpointCategory.END_OF_EXECUTION_SET:
        # locals: {execution_set, scheduler, context,
        #          outputs: {node: get_output_values(context)}}.
        locs = locals_provider()
        outputs = locs.get("outputs") or {}
        return {
            "category": name,
            "trial_num": current_trial[0],
            "execution_set": [_node_name(n) for n in (locs.get("execution_set") or ())],
            "outputs": {_node_name(n): to_json(v) for n, v in outputs.items()},
        }

    if category is _debugger.BreakpointCategory.PARAMETER_SETTING:
        # The highest-volume category by far (~500 firings in a trivial
        # 2-trial run). Most are internal per-execution bookkeeping the UI
        # can't use; we drop those via `_PARAMETER_SETTING_DENYLIST` and keep
        # the meaningful ones (weights/`matrix`, user-set params, etc.).
        # locals: {parameter, owner, value, context}. `parameter` is a
        # Parameter (has `.name`); `owner` is its Parameters container whose
        # `_owner` is the component. NOTE: this denylist is a first-pass
        # filter and is the contract #464 (UI consumer) builds on — revisit
        # the exact list there.
        locs = locals_provider()
        param = locs.get("parameter")
        pname = getattr(param, "name", None)
        if pname in _PARAMETER_SETTING_DENYLIST:
            return None
        owner = locs.get("owner")
        component = getattr(owner, "_owner", None)
        cname = _node_name(component) if component is not None else None
        label = f"{cname}.{pname}" if cname and pname else (pname or cname)
        return {
            "category": name,
            "trial_num": current_trial[0],
            "node": label,
            "parameter": pname,
            "output": to_json(locs.get("value")),
        }

    if category is _debugger.BreakpointCategory.BEGINNING_OF_RUN:
        # Fires before the first trial, so `current_trial` isn't set yet.
        # locals: {scheduler, context, num_trials}.
        locs = locals_provider()
        return {
            "category": name,
            "trial_num": None,
            "output": {"num_trials": to_json(locs.get("num_trials"))},
        }

    if category is _debugger.BreakpointCategory.END_OF_RUN:
        # locals: {scheduler, context, results}. `results` is the full nested
        # run output; the table truncates the preview and keeps the rest on
        # hover.
        locs = locals_provider()
        return {
            "category": name,
            "trial_num": current_trial[0],
            "output": to_json(locs.get("results")),
        }

    if category is _debugger.BreakpointCategory.EXCEPTION:
        # locals: {exception, scheduler, context, trial_num}.
        locs = locals_provider()
        return {
            "category": name,
            "trial_num": locs.get("trial_num"),
            "output": str(locs.get("exception")),
        }

    if category is _debugger.BreakpointCategory.END_OF_INIT:
        # Fires at the end of every `Component.__init__`. During a run this is
        # rare (components are already built), but capture it for the cases
        # that do construct components mid-run (e.g. learning machinery).
        # locals: {component}.
        locs = locals_provider()
        component = locs.get("component")
        return {
            "category": name,
            "trial_num": current_trial[0],
            "node": _node_name(component) if component is not None else None,
        }

    if category is _debugger.BreakpointCategory.PYTORCH_STEP:
        # Only fires for AutodiffComposition (PyTorch backend).
        # locals: {wrapper, composition}.
        locs = locals_provider()
        comp = locs.get("composition")
        return {
            "category": name,
            "trial_num": current_trial[0],
            "node": _node_name(comp) if comp is not None else None,
        }

    # Any future category we don't recognize yet: skip rather than guess.
    return None


def _node_name(node):
    """Match the executionTrace normalization: strip trailing ``-N`` suffix."""
    if node is None:
        return None
    raw = node.name if hasattr(node, "name") else str(node)
    return re.sub(r"-\d+$", "", raw)


def _safe_node_input(node, context):
    """Return the inputs a node is about to receive, JSON-clean, or ``None``.

    Used by INPUTS_TO_NODE, which fires just before ``node.execute``. Prefers
    the public ``get_input_values`` API and falls back to the raw ``variable``
    parameter for builds/nodes that don't expose it.
    """
    if node is None:
        return None
    try:
        val = node.get_input_values(context)
    except Exception:
        try:
            val = node.parameters.variable._get(context)
        except Exception:
            return None
    return to_json(val)


def _safe_node_value(node, context):
    """Return the node's most recent value, JSON-clean, or ``None`` on failure."""
    if node is None:
        return None
    try:
        val = node.parameters.value._get(context)
    except Exception:
        try:
            val = node.value
        except Exception:
            return None
    return to_json(val)


def _output_names(comp):
    """Friendly name for each composition output vector (#632; was ``outputLabels``, renamed for #459).

    Each row of ``comp.results`` is the ``output_CIM`` port values in port order;
    this returns a parallel list naming each vector by its source node, prefixed
    with the containing composition when the source lives in a nested one (e.g.
    EGO's EM retrievals -> ``EM: CONTEXT [RETRIEVED]``). Falls back to a cleaned
    port name, then to ``output[i]`` — a labeling failure must never break a run.
    """
    try:
        cim = comp.output_CIM
        ports = list(cim.output_ports)
    except Exception:
        return []
    labels = []
    for i, port in enumerate(ports):
        label = None
        try:
            # (source_port, source_node, source_comp); traces nested CIMs.
            _src_port, src_node, src_comp = cim._get_source_info_from_output_CIM(port)
            node_name = _node_name(src_node)
            if src_comp is not None and src_comp is not comp:
                label = f"{_node_name(src_comp)}: {node_name}"
            else:
                label = node_name
        except Exception:
            raw = getattr(port, "name", "") or ""
            raw = re.sub(r"^OUTPUT_CIM_", "", raw)
            raw = re.sub(r"_OutputPort-\d+$", "", raw)
            label = raw or None
        labels.append(label or f"output[{i}]")
    return labels


def _var_name_of(module, obj):
    """The model's variable name for ``obj``, or None."""
    for name, value in vars(module).items():
        if value is obj and not name.startswith("_"):
            return name
    return None


def _composition_holding(pnl, module, *nodes):
    """Variable name of the composition that has all of ``nodes`` as its own
    nodes (the one a projection between them is added to), or None."""
    for name, value in vars(module).items():
        if isinstance(value, pnl.Composition) and not name.startswith("_"):
            try:
                if all(n in value.nodes for n in nodes):
                    return name
            except Exception:
                continue
    return None


def _model_nodes(pnl, module):
    """Every node of every composition the module names, nested ones too."""
    seen, out = set(), []
    stack = [v for k, v in vars(module).items() if not k.startswith("_") and isinstance(v, pnl.Composition)]
    while stack:
        comp = stack.pop()
        if id(comp) in seen:
            continue
        seen.add(id(comp))
        try:
            nodes = list(comp.nodes)
        except Exception:
            continue
        for node in nodes:
            if id(node) not in seen:
                out.append(node)
                if isinstance(node, pnl.Composition):
                    stack.append(node)
                else:
                    seen.add(id(node))
    return out


def _made_by_learning_pathway(pnl, module, node):
    """True when a learning pathway made ``node`` (its learning mechanism,
    comparator or TARGET), in any composition the module names."""
    from app.services.pathway_learning import is_generated_learning_node

    if isinstance(node, getattr(pnl, "LearningMechanism", ())):
        return True
    if module is None:
        return False
    for value in list(vars(module).values()):
        if isinstance(value, pnl.Composition):
            try:
                if node in value.nodes and is_generated_learning_node(value, node):
                    return True
            except Exception:
                continue
    return False


def _unnamed_reason(node, module=None):
    import psyneulink as pnl

    # A learning pathway's own nodes have no variable either, but they
    # aren't made inside a function: say what does make them.
    if _made_by_learning_pathway(pnl, module, node):
        return (f"{node.name} is made by a learning pathway, so the file has no name "
                "to connect it by; add the connection in the code.")
    return (f"{node.name} is made inside a function, so the file has no name to "
            "connect it by; add the connection in the code.")


def _canvas_keys(node, name_to_var):
    """The keys the canvas may know ``node`` by: its cleaned name and, for a
    node built inside a function, the local variable it was assigned to (the
    handle #422 gives it)."""
    clean = re.sub(r"-\d+$", "", node.name)
    keys = {node.name, clean}
    for k in (node.name, clean):
        if name_to_var.get(k):
            keys.add(name_to_var[k])
    return keys


def _function_handles(params, module):
    """PNL name -> local variable, for nodes declared inside functions."""
    try:
        with open(params["file_path"]) as f:
            return _build_name_index(f.read(), vars(module))
    except Exception:
        return {}


def _resolve_end(pnl, module, key, name_to_var):
    """The node a dragged end names: ``(node, None)``, or ``(None, reason)``
    for a node the model builds inside a function (EGO's), which has no
    variable in the file to write a projection with, or ``(None, None)``."""
    obj = getattr(module, key, None) if key else None
    # An arrow (a MappingProjection the file names) is a drop target too: a
    # learning mechanism trains its matrix (#253, stage 3).
    if isinstance(obj, (pnl.Mechanism, pnl.Composition, pnl.MappingProjection)):
        return obj, None
    for node in _model_nodes(pnl, module):
        if key and key in _canvas_keys(node, name_to_var):
            # Known on the canvas by its name, but the file names it too (a
            # learning pathway's learning mechanism, taken out into a
            # variable): that variable is what's written (#253, stage 3).
            if _var_name_of(module, node):
                return node, None
            return None, _unnamed_reason(node, module)
    return None, None


def _connection_options(pnl, module, sender, receiver):
    """What dragging ``sender`` onto ``receiver`` connects (#253): the
    shared rule behind ``connection_options`` and ``connection_targets``.

    The projection's type follows the sender, and the receiver gives the port:

    - a control mechanism: a ControlProjection into one of the receiver's
      parameters;
    - a gating mechanism: a GatingProjection into one of its input or output
      ports;
    - a learning mechanism, dropped on an arrow: a LearningProjection to that
      arrow's matrix;
    - any other mechanism: a MappingProjection into an input port (or, on a
      collapsed composition, into one of its input nodes).

    Returns ``{"options": [...]}`` or ``{"refused": "<plain reason>"}``.
    """
    if not isinstance(sender, pnl.Mechanism):
        return {"refused": "Drag from a mechanism to connect it."}
    learning_cls = getattr(pnl, "LearningMechanism", None)
    gating_cls = getattr(pnl, "GatingMechanism", None)
    control_cls = getattr(pnl, "ControlMechanism", None)
    # GatingMechanism is a kind of ControlMechanism, so it is asked first.
    if learning_cls is not None and isinstance(sender, learning_cls):
        return _learning_options(pnl, module, sender, receiver)
    if isinstance(receiver, pnl.MappingProjection):
        return {"refused": (
            "Only a learning mechanism connects to an arrow (to train its weights); "
            "drop on a mechanism to connect."
        )}
    if not isinstance(receiver, (pnl.Mechanism, pnl.Composition)):
        return {"refused": "Drop on a mechanism or a collapsed composition to connect."}
    if sender is receiver:
        return {"refused": "A mechanism can't be connected to itself by dragging."}
    if gating_cls is not None and isinstance(sender, gating_cls):
        return _gating_options(pnl, module, sender, receiver)
    if control_cls is not None and isinstance(sender, control_cls):
        return _control_options(pnl, module, sender, receiver)
    if not sender.output_ports:
        return {"refused": f"{sender.name} has no output to connect."}
    out = sender.output_ports[0].name
    if isinstance(receiver, pnl.Composition):
        return _options_into_composition(pnl, module, sender, receiver, out)
    for proj in getattr(receiver, "path_afferents", []):
        owner = getattr(getattr(proj, "sender", None), "owner", None)
        if owner is sender:
            return {"refused": f"{sender.name} is already connected to {receiver.name}."}
    if not receiver.input_ports:
        return {"refused": f"{receiver.name} has no input to connect."}
    # The composition holding both ends, so the projection is added there;
    # left out when none does (ends in different compositions).
    holder = _composition_holding(pnl, module, sender, receiver)
    extra = {"composition": holder} if holder else {}
    return {"options": [
        {"type": "MappingProjection", "sender_port": out, "receiver_port": port.name, **extra}
        for port in receiver.input_ports
    ]}


def _modulatory_holder(pnl, module, sender, receiver):
    """The composition a control or gating projection from ``sender`` to
    ``receiver`` is added to: the one holding both, or the one whose
    ``controller`` the sender is (a controller isn't one of its nodes)."""
    holder = _composition_holding(pnl, module, sender, receiver)
    if holder:
        return holder
    for name, value in vars(module).items():
        if isinstance(value, pnl.Composition) and not name.startswith("_"):
            try:
                if value.controller is sender and receiver in value.nodes:
                    return name
            except Exception:
                continue
    return None


def _projection_var(module, *parts):
    """A variable name for a new projection that the model doesn't use yet."""
    base = re.sub(r"\W+", "_", "_".join(p for p in parts if p)).strip("_") or "projection"
    name, n = base, 2
    while name in vars(module):
        name, n = f"{base}_{n}", n + 1
    return name


def _modulated_by(port, sender):
    """True when ``sender`` already sends a modulatory projection to ``port``."""
    for proj in getattr(port, "mod_afferents", []):
        if getattr(getattr(proj, "sender", None), "owner", None) is sender:
            return True
    return False


def _parameter_label(name):
    """``offset-function`` (PsyNeuLink's name for the function's ``offset``,
    when the mechanism has one too) reads as ``offset (function)``."""
    base, _, where = name.partition("-")
    return f"{base} ({where.replace('_', ' ')})" if where else name


def _control_options(pnl, module, sender, receiver):
    """A control mechanism dropped on a mechanism: a ControlProjection into
    one of the receiver's parameters, one option per ParameterPort it doesn't
    already control. Written as ``pnl.ControlProjection(sender=<control
    mechanism>, receiver=<mech>.parameter_ports['<name>'])``: PsyNeuLink adds
    a ControlSignal to the sender for it, as ``control=[...]`` would."""
    if isinstance(receiver, pnl.Composition):
        return {"refused": (
            f"A control projection needs a parameter to control: drop {sender.name} "
            "on a mechanism, not a composition."
        )}
    holder = _modulatory_holder(pnl, module, sender, receiver)
    if holder is None:
        return {"refused": f"{sender.name} and {receiver.name} aren't in the same composition."}
    sender_var = _var_name_of(module, sender) or sender.name
    receiver_var = _var_name_of(module, receiver) or receiver.name
    options = []
    for port in receiver.parameter_ports:
        if _modulated_by(port, sender):
            continue
        options.append({
            "type": "ControlProjection",
            "sender": sender_var,
            "receiver": receiver_var,
            "receiver_port": port.name,
            "receiver_port_kind": "parameter",
            "label": _parameter_label(port.name),
            "composition": holder,
            "var_name": _projection_var(module, sender_var, "controls", receiver_var, port.name),
        })
    if not options:
        if receiver.parameter_ports:
            return {"refused": f"{sender.name} already controls every parameter of {receiver.name}."}
        return {"refused": f"{receiver.name} has no parameter to control."}
    return {"options": options, "ask": "parameter"}


def _gating_options(pnl, module, sender, receiver):
    """A gating mechanism dropped on a mechanism: a GatingProjection into one
    of the receiver's input or output ports, one option per port it doesn't
    already gate. Written as ``pnl.GatingProjection(sender=<gating
    mechanism>, receiver=<mech>.input_ports['<name>'])`` (or
    ``output_ports``): PsyNeuLink adds a GatingSignal to the sender for it."""
    if isinstance(receiver, pnl.Composition):
        return {"refused": (
            f"A gating projection needs a port to gate: drop {sender.name} "
            "on a mechanism, not a composition."
        )}
    holder = _modulatory_holder(pnl, module, sender, receiver)
    if holder is None:
        return {"refused": f"{sender.name} and {receiver.name} aren't in the same composition."}
    sender_var = _var_name_of(module, sender) or sender.name
    receiver_var = _var_name_of(module, receiver) or receiver.name
    options = []
    for kind, ports in (("input", receiver.input_ports), ("output", receiver.output_ports)):
        for port in ports:
            if _modulated_by(port, sender):
                continue
            options.append({
                "type": "GatingProjection",
                "sender": sender_var,
                "receiver": receiver_var,
                "receiver_port": port.name,
                "receiver_port_kind": kind,
                "label": f"{kind}: {port.name}",
                "composition": holder,
                "var_name": _projection_var(module, sender_var, "gates", receiver_var, port.name),
            })
    if not options:
        return {"refused": f"{sender.name} already gates every port of {receiver.name}."}
    return {"options": options, "ask": "port"}


def _learning_options(pnl, module, sender, receiver):
    """A learning mechanism dropped on an arrow: a LearningProjection to that
    arrow's ``matrix``, from the mechanism's LearningSignal. Written as
    ``pnl.LearningProjection(sender=<lm>.output_ports['LearningSignal'],
    receiver=<arrow>.parameter_ports['matrix'])``: the arrow is then trained
    by the same learning signal as the mechanism's own arrow, so its matrix
    must have the same shape."""
    if not isinstance(receiver, pnl.MappingProjection):
        return {"refused": (
            f"A learning projection trains an arrow's weights: drop {sender.name} "
            "on an arrow (a mapping projection)."
        )}
    signals = list(getattr(sender, "learning_signals", []) or [])
    if not signals:
        return {"refused": f"{sender.name} has no learning signal to send."}
    try:
        matrix_port = receiver.parameter_ports["matrix"]
    except Exception:
        return {"refused": f"{receiver.name} has no matrix to learn."}
    if _modulated_by(matrix_port, sender):
        return {"refused": f"{sender.name} already trains {receiver.name}."}
    try:
        import numpy as np

        want = np.shape(signals[0].defaults.value)
        # ``defaults.matrix`` can still be a spec ("AUTO_ASSIGN_MATRIX"); the
        # built matrix has the shape.
        have = np.shape(receiver.matrix.base)
        if want and have and want != have:
            return {"refused": (
                f"{sender.name}'s learning signal is {want[0]}x{want[1] if len(want) > 1 else 1}, "
                f"but {receiver.name}'s matrix is {have[0]}x{have[1] if len(have) > 1 else 1}; "
                "a learning projection needs the same shape."
            )}
    except Exception:
        pass
    ends = (getattr(getattr(receiver, "sender", None), "owner", None),
            getattr(getattr(receiver, "receiver", None), "owner", None))
    holder = _composition_holding(pnl, module, *[e for e in ends if e is not None])
    if holder is None:
        return {"refused": f"{receiver.name} isn't in a composition the file names."}
    sender_var = _var_name_of(module, sender) or sender.name
    receiver_var = _var_name_of(module, receiver) or receiver.name
    return {"options": [{
        "type": "LearningProjection",
        "sender": sender_var,
        "sender_port": signals[0].name,
        "receiver_port": "matrix",
        "receiver_port_kind": "parameter",
        "label": f"{receiver.name}: matrix",
        "composition": holder,
        "var_name": _projection_var(module, sender_var, "learns", receiver_var),
    }]}


def _options_into_composition(pnl, module, sender, comp, out):
    """A mechanism dropped on a (collapsed) composition: a MappingProjection
    into one of the composition's INPUT nodes, as PsyNeuLink routes it through
    the composition's input interface. One option per input port of each
    input mechanism; nodes already fed by ``sender`` are left out."""
    try:
        if sender in comp.nodes:
            return {"refused": f"{sender.name} is inside {comp.name}; connect it to a node there."}
    except Exception:
        pass
    holder = _composition_holding(pnl, module, sender, comp)
    if holder is None:
        return {"refused": f"{sender.name} and {comp.name} aren't in the same composition."}
    _ensure_graph_analyzed(comp)
    from app.services.pathway_learning import is_generated_learning_node

    already = set()
    try:
        for cim_port in comp.input_CIM.input_ports:
            if any(getattr(getattr(p, "sender", None), "owner", None) is sender
                   for p in cim_port.path_afferents):
                _port, node, _c = comp.input_CIM._get_destination_info_from_input_CIM(cim_port)
                already.add(id(node))
    except Exception:
        pass

    options = []
    for node in comp.get_nodes_by_role(pnl.NodeRole.INPUT):
        # Mechanisms only: a composition nested deeper is connected inside it.
        if not isinstance(node, pnl.Mechanism) or is_generated_learning_node(comp, node):
            continue
        if id(node) in already:
            continue
        var = _var_name_of(module, node)
        if var is None:
            continue
        several = len(node.input_ports) > 1
        for port in node.input_ports:
            options.append({
                "type": "MappingProjection",
                "sender_port": out,
                "receiver": var,
                "receiver_port": port.name,
                "label": f"{node.name}: {port.name}" if several else node.name,
                "composition": holder,
            })
    if not options:
        if already:
            return {"refused": f"{sender.name} is already connected to {comp.name}."}
        return {"refused": f"{comp.name} has no input mechanism to connect into."}
    return {"options": options}


def task_connection_options(params):
    """What a drag from one node to another would connect (#253).

    Asks PsyNeuLink, on the model's own objects, rather than a table kept by
    hand: the sender must be a mechanism; the receiver a different mechanism,
    or a collapsed composition (then into one of its input nodes); a sender
    that is a control or gating mechanism goes into one of the receiver's
    parameters or ports, and a learning mechanism onto an arrow (a
    MappingProjection the file names), to train its matrix (#253, stage 3);
    an existing connection between the two is not made twice. Otherwise it
    is a MappingProjection from the sender's primary output port, with one
    option per input port of the receiver (or of each of the composition's
    input nodes).

    Returns ``{"options": [{type, sender_port, receiver_port, ...}]}`` or
    ``{"refused": "<plain reason>"}``. An option into a composition also
    names its ``receiver`` node, a ``label`` and the ``composition`` to add
    the projection to; a control, gating or learning option names the
    ``receiver_port_kind`` (parameter, input or output) and the
    ``var_name`` to declare it as.
    """
    import psyneulink as pnl

    module = load_module(params["file_path"], reset_registry=True, tolerate_exec_error=True)
    handles = _function_handles(params, module)
    sender, why = _resolve_end(pnl, module, params.get("sender"), handles)
    if why:
        return {"refused": why}
    receiver, why = _resolve_end(pnl, module, params.get("receiver"), handles)
    if why:
        return {"refused": why}
    if not isinstance(sender, pnl.Mechanism) or not isinstance(
            receiver, (pnl.Mechanism, pnl.Composition, pnl.MappingProjection)):
        return {"refused": "Drag from one mechanism to another to connect them."}
    return _connection_options(pnl, module, sender, receiver)


def task_palette_check(params):
    """Which Components-panel items this PsyNeuLink can't make (#620).

    Asked of the model runner, so the answer follows a switch of PsyNeuLink
    source (the server's own ``psyneulink`` import is the one it started
    with). Returns ``{"unavailable": {type: reason}}``; the panel hides each
    listed type greyed, its tooltip giving the reason, and makes it
    available again once PsyNeuLink can make it (a release whose
    KohonenMechanism constructor works, say).
    """
    import psyneulink as pnl

    version = getattr(pnl, "__version__", "?")
    major_minor = ".".join(version.split(".")[:2])
    out = {}
    # #708: LeabraMechanism (deprecated) is no longer in the panel, so its
    # optional leabra package isn't checked for here.
    # #620: KohonenMechanism's constructor passes on a ``params`` it never
    # takes (PsyNeuLink 0.20.2.0), so nothing makes one, with any arguments
    # (``pnl.KohonenMechanism()`` raises NameError). Not PsyNeuView's code
    # writing. A KohonenLearningMechanism is made by a KohonenMechanism with
    # learning, so it goes too. Tried each time, so both come back by
    # themselves once PsyNeuLink fixes it.
    try:
        pnl.KohonenMechanism(name="__psyneuview_palette_check_kohonen")
    except NameError as e:
        out["KohonenMechanism"] = f"Not available: a PsyNeuLink {major_minor} bug (KohonenMechanism's constructor fails: {e})."
        out["KohonenLearningMechanism"] = (
            f"Not available: a PsyNeuLink {major_minor} bug (a KohonenMechanism with learning makes it, "
            "and no KohonenMechanism can be made)."
        )
    except Exception:
        pass
    return {"unavailable": out, "pnl_version": version}


def task_connection_targets(params):
    """Every node a drag from ``sender`` could be dropped on, and why not for
    the rest (#253): lights up valid targets while the drag is in progress.

    Returns ``{"targets": {var_name: null | "<reason>"}}`` over the model's
    mechanisms and compositions; ``null`` means the drop connects.
    """
    import psyneulink as pnl

    module = load_module(params["file_path"], reset_registry=True, tolerate_exec_error=True)
    handles = _function_handles(params, module)
    sender, sender_why = _resolve_end(pnl, module, params.get("sender"), handles)
    targets = {}
    named = set()
    # Arrows are targets only for a learning mechanism (it trains one); for
    # any other sender they'd all just dim, so they're left out.
    learning_cls = getattr(pnl, "LearningMechanism", None)
    kinds = (pnl.Mechanism, pnl.Composition)
    if learning_cls is not None and isinstance(sender, learning_cls):
        kinds = kinds + (pnl.MappingProjection,)
    for name, obj in list(vars(module).items()):
        if name.startswith("_") or not isinstance(obj, kinds):
            continue
        named.add(id(obj))
        if not isinstance(sender, pnl.Mechanism):
            targets[name] = sender_why or "Drag from a mechanism to connect it."
            continue
        try:
            result = _connection_options(pnl, module, sender, obj)
        except Exception as e:  # one odd node never hides the others
            result = {"refused": f"Can't tell: {e}"}
        targets[name] = result.get("refused")
        # The canvas may key a named node by its PsyNeuLink name instead (a
        # learning pathway's learning mechanism, taken out into a variable):
        # give it the same answer under that key too.
        if isinstance(obj, pnl.Mechanism):
            for key in _canvas_keys(obj, handles):
                targets.setdefault(key, targets[name])
    # Nodes built inside a function, or made by a learning pathway, have no
    # variable; keyed by their name, as the canvas keys them, they say why
    # they can't be connected.
    for node in _model_nodes(pnl, module):
        if id(node) in named:
            continue
        for key in _canvas_keys(node, handles):
            if key not in targets:
                targets[key] = sender_why or _unnamed_reason(node, module)
    return {"targets": targets}


def task_get_input_nodes(params):
    """Get input nodes for a composition.

    Uses PsyNeuLink's own ``NodeRole.INPUT`` classification (after analyzing
    the graph) rather than counting incoming projections. The projection-count
    heuristic mis-handled models with BIAS or learning machinery — e.g. it
    surfaced the ``[BIAS]`` node and dropped the real input on the Giallanza
    EGO model (#363). Sub-compositions are never listed — only mechanisms.
    """
    import psyneulink as pnl

    file_path = params["file_path"]
    comp_name = params["composition_name"]

    # Same resilience as task_run: reset names to the model's real ones and
    # tolerate a raw library model's post-run driver error, so the Run panel
    # can list inputs for models that would otherwise fail to load here (#796).
    module = load_module(file_path, reset_registry=True, tolerate_exec_error=True)

    comp = _resolve_composition(module, comp_name)
    if comp is None or not isinstance(comp, pnl.Composition):
        return missing_composition_error(module, comp_name)

    # Node roles are computed lazily, so analyze the graph before querying.
    _ensure_graph_analyzed(comp)

    from app.services.pathway_learning import is_generated_learning_node

    input_nodes = []
    for node in comp.get_nodes_by_role(pnl.NodeRole.INPUT):
        # Skip sub-compositions — only list mechanisms as input nodes
        if isinstance(node, pnl.Composition):
            continue
        # #1383: a learning pathway's TARGET is an INPUT node to PsyNeuLink,
        # but a run takes no targets; PsyNeuLink fills it with its default.
        if is_generated_learning_node(comp, node):
            continue
        var_name = None
        for name, obj in vars(module).items():
            if obj is node:
                var_name = name
                break
        shape = list(node.input_ports[0].defaults.value.shape) if node.input_ports else []
        input_nodes.append({
            "name": node.name,
            "varName": var_name or node.name,
            "shape": shape,  # the first port's, as before
            # Every input port's name and shape, in order (#358).
            "ports": input_port_shapes(node),
        })

    return {"inputNodes": input_nodes}


@contextlib.contextmanager
def _no_dead_projections_left(pnl, comp):
    """Take back the dead projections show_graph leaves in the model (#489).

    show_graph analyses the composition's graph whatever its state, and each
    analysis leaves one more dead interface projection in a nested
    composition's list (see ``_ensure_graph_analyzed``). Asking show_graph
    must not change the model, so the projections it added that are no
    longer connected are removed from the lists again; nothing else is
    touched.
    """
    def tree(c, seen):
        if id(c) in seen:
            return
        seen.add(id(c))
        yield c
        for node in c.nodes:
            if isinstance(node, pnl.Composition):
                yield from tree(node, seen)

    try:
        before = {id(c): (c, {id(p) for p in c.projections}) for c in tree(comp, set())}
    except Exception:
        before = {}
    try:
        yield
    finally:
        for c, ids in before.values():
            try:
                attached = {id(p) for p in _attached_projections(c)}
                for proj in [p for p in c.projections
                             if id(p) not in ids and id(p) not in attached]:
                    c.projections.remove(proj)
            except Exception:
                pass


def _show_graph_source(pnl, comp, options):
    """show_graph's description of ``comp``, as ``{"dot"}`` or ``{"error"}``.

    show_graph refuses to show learning for an AutodiffComposition with a
    nested composition (EGO) except as its PyTorch picture, and says to ask
    with ``show_pytorch=True`` (#72). Then it is asked that way, and the
    answer says so in ``note``.
    """
    from app.services.show_graph_draw import show_graph_repaired
    try:
        with _no_dead_projections_left(pnl, comp), show_graph_repaired(pnl, options) as finish:
            return {"dot": finish(comp.show_graph(output_fmt='source', **options))}
    except Exception as e:
        refusal = e
    if (options.get("show_learning") and not options.get("show_pytorch")
            and isinstance(comp, pnl.AutodiffComposition)
            and "show_pytorch=True" in str(refusal)):
        try:
            with _no_dead_projections_left(pnl, comp):
                dot = comp.show_graph(output_fmt='source', **{**options, "show_pytorch": True})
        except Exception:
            pass
        else:
            return {
                "dot": dot,
                "note": (f"show_graph shows learning for '{comp.name}', which has a nested "
                         "composition, only as its PyTorch picture."),
            }
    return {"error": f"show_graph failed: {exception_text(refusal)}"}


def task_show_graph(params):
    """Render a composition's show_graph() output as SVG.

    Uses PsyNeuLink's built-in GraphViz visualization. Requires the
    ``graphviz`` Python package and the Graphviz system executables.
    """
    import psyneulink as pnl

    file_path = params["file_path"]
    comp_name = params["composition_name"]
    options = params.get("options", {})

    # A reload in this long-lived worker otherwise re-registers names with
    # suffixes, and show_graph of a model with a nested EMComposition (EGO)
    # then fails looking up its own nodes ("'STATE [VALUE]' is not in
    # Component"). Tolerate the file's own driver code raising once its runs
    # are no-op'd, as task_run does: the Botvinick model resets its layers
    # with context=its composition after a run that never happened (#161).
    module = load_module(file_path, reset_registry=True, tolerate_exec_error=True)

    from app.services import show_graph_draw

    # A nested composition entered on the canvas is asked for by name, and the
    # model needn't have a variable for it (EGO's EM, #773).
    def find(module):
        return _resolve_composition(module, comp_name) or show_graph_draw.find_nested(pnl, module, comp_name)

    comp = find(module)
    if comp is None and getattr(module, "__psyneuview_load_error__", None):
        # The file stopped before building this one. Opening it carries on past
        # a statement that raises (#615), so what it opened with is here too:
        # Montague in PsyNeuLink's Library plots each figure as it goes, and
        # only the first figure's composition was found (#773).
        pnl_registry.clear_registries(pnl)
        before = _composition_snapshot()
        carried_on, _ = load_module_resilient(file_path)
        _materialize_gc_compositions(carried_on, before)
        comp = find(carried_on)
    if comp is None or not isinstance(comp, pnl.Composition):
        return missing_composition_error(module, comp_name)

    # show_pytorch is an AutodiffComposition-only kwarg; a plain Composition's
    # show_graph rejects it outright (at any value), so drop it for non-autodiff
    # comps rather than forward an unrecognized argument (#437).
    if not isinstance(comp, pnl.AutodiffComposition):
        options.pop("show_pytorch", None)

    if params.get("format") == "dot":
        # The description only: no Graphviz programs needed, since the page
        # runs the layout itself (#19). When show_graph refuses learning
        # but offers show_pytorch=True, it is asked that way (#72).
        return _show_graph_source(pnl, comp, options)

    # The show_graph tab: the picture with every option that can be drawn, and
    # what was left off, with the reason (#773).
    from graphviz.backend import ExecutableNotFound

    def render(dot_source):
        import graphviz as gv
        from app.services.show_graph_picture import as_graphviz_draws_it
        # Graphviz keeps show_graph's colour names in the SVG, and a browser
        # reads "green" and "purple" darker than show_graph's own PDF draws them (#190).
        return as_graphviz_draws_it(gv.Source(dot_source).pipe(format='svg').decode('utf-8'))

    try:
        with _no_dead_projections_left(pnl, comp):
            # A node added after the learning pathways has no roles until then.
            # Only where it is needed: the first run uses this build, and
            # analyzing it here would leave those steps out of what it records.
            for c in show_graph_draw.composition_tree(pnl, comp):
                if not show_graph_draw.learning_is_known(c):
                    _ensure_graph_analyzed(c)
            drawn = show_graph_draw.draw(pnl, comp, options, render)
    except ExecutableNotFound:
        return {"error": GRAPHVIZ_MISSING}
    except show_graph_draw.NotDrawn as e:
        sys.stderr.write(f"[show_graph] {comp.name}: {e}\n")
        return {"error": f"show_graph failed: PsyNeuLink can't draw '{comp.name}', even with every option off."}
    for left in drawn["leftOff"]:
        if left.get("detail"):  # PsyNeuLink's own words are for the log, not the page
            sys.stderr.write(f"[show_graph] {comp.name}, {left['option']}: {left.pop('detail')}\n")
    return {"svg": drawn.pop("picture"), **drawn}


# Not one of show_graph's own failures, so it isn't remembered
# (show_graph_cache.put): after an install, Refresh draws the picture.
GRAPHVIZ_MISSING = ("This picture is drawn by the Graphviz programs, and they aren't installed on this computer. "
                    "Install Graphviz (graphviz.org/download), then press Refresh.")


def task_export_mdf(params):
    """Serialize a Composition as MDF JSON or YAML.

    Delegates to ``psyneulink.core.globals.mdf.get_mdf_serialized``, which
    accepts one or more disjoint Compositions and returns the MDF text.

    Note: PsyNeuView-specific metadata injection (issue #86) happens
    in-process in the route, not here, because the sandbox subprocess
    does not have ``app`` on its import path.
    """
    import psyneulink as pnl
    from psyneulink.core.globals.mdf import get_mdf_serialized

    file_path = params["file_path"]
    comp_name = params["composition_name"]
    fmt = params.get("fmt", "yaml")
    if fmt not in ("json", "yaml", "yml"):
        return {"error": f"Unsupported MDF format: {fmt!r}. Use 'json' or 'yaml'."}

    module = load_module(file_path, tolerate_exec_error=True)  # #161, as task_run
    comp = _resolve_composition(module, comp_name)
    if comp is None or not isinstance(comp, pnl.Composition):
        return missing_composition_error(module, comp_name)

    try:
        text = get_mdf_serialized(comp, fmt=fmt)
    except Exception as e:
        return {"error": f"MDF export failed: {e}"}
    return {"text": text, "fmt": fmt}



# Known MDF round-trip gaps, checked on the live Composition before an MDF
# export (#83, #84, #85, #87; #82 nested Compositions and PsyNeuLink#7
# graph-structure conditions are warned about from the graph data). Each gap
# is pinned in tests/mdf; the upstream issue says what a fix would need.
MDF_GAP_UPSTREAM = {
    83: "https://github.com/jonhanke-nam/PsyNeuLink/issues/4",
    84: "https://github.com/jonhanke-nam/PsyNeuLink/issues/5",
    85: "https://github.com/jonhanke-nam/PsyNeuLink/issues/6",
}

# Scheduler Conditions that break on an MDF round-trip, measured by exporting,
# regenerating and running each one (tests/mdf/test_condition_round_trip.py):
# a Python function can't be written to MDF (the regenerated script is a
# syntax error), and WhenFinishedAny/All crash the import. Timing, call-count,
# composite (All/Any/Not), JustRan, WhenFinished and termination conditions
# come back and run the same.
MDF_UNSAFE_CONDITIONS = {
    "Condition": "a Python function, which MDF can't hold; the imported script won't run",
    "While": "a Python function, which MDF can't hold; the imported script won't run",
    "WhileNot": "a Python function, which MDF can't hold; the imported script won't run",
    "When": "a Python function, which MDF can't hold; the imported script won't run",
    "NWhen": "a Python function, which MDF can't hold; the imported script won't run",
    "WhenFinishedAny": "the import fails",
    "WhenFinishedAll": "the import fails",
}


def _mdf_shared_nodes(module, comp):
    """#83: nodes of ``comp`` that another Composition in the model also holds.

    MDF writes each Composition on its own, so a node two Compositions share
    comes back as two separate copies and anything they shared is lost.
    """
    import psyneulink as pnl

    others = [
        v for v in vars(module).values()
        if isinstance(v, pnl.Composition) and v is not comp and comp not in v.nodes
    ]
    shared = []
    for node in comp.nodes:
        if isinstance(node, pnl.Composition):
            continue
        holders = [o.name for o in others if node in o.nodes]
        if holders:
            shared.append(f"{node.name} (also in {', '.join(sorted(holders))})")
    return shared


def _mdf_matrix_2d_variable_projections(comp):
    """#84: projections whose MatrixTransform has a 2D variable.

    PsyNeuLink's exporter keeps only the last row of such a variable
    (projection.py, "2d variable on MatrixTransform will be incorrect on
    import"), so the imported projection computes something else.
    """
    import numpy as np

    found = []
    for proj in getattr(comp, "projections", []):
        func = getattr(proj, "function", None)
        if func is None or type(func).__name__ != "MatrixTransform":
            continue
        try:
            if func._is_identity(defaults=True):
                continue
        except Exception:
            pass
        shape = np.shape(getattr(proj.defaults, "variable", None))
        if len(shape) >= 2 and shape[0] > 1:
            found.append(f"{proj.name} (variable {shape[0]}×{shape[1]})")
    return found


def _mdf_unsafe_condition_reasons(cond):
    """Why ``cond`` (or a condition inside it) won't survive MDF; [] when it will."""
    reasons = []
    name = type(cond).__name__
    if name in MDF_UNSAFE_CONDITIONS:
        reasons.append(f"{name}: {MDF_UNSAFE_CONDITIONS[name]}")
    elif name == "Threshold":
        dep = getattr(cond, "dependency", None)
        param = getattr(cond, "parameter", None)
        # Measured: a Threshold on a Port breaks the import. One on a node's
        # value breaks too when MDF has to rewrite the node's name into an
        # identifier ("my input" -> "my_input"), since the reference to the
        # value keeps the old name. One on a node's variable comes back.
        dep_name = str(getattr(dep, "name", dep))
        if not hasattr(dep, "input_ports"):
            reasons.append(f"Threshold on the port {dep_name}: the import fails")
        elif param != "variable" and not dep_name.isidentifier():
            reasons.append(
                f"Threshold on {dep_name}'s {param}: the imported script fails "
                f"(the name isn't a plain identifier, so MDF renames the node)"
            )
    for arg in getattr(cond, "args", ()) or ():
        if hasattr(arg, "is_satisfied"):
            reasons.extend(_mdf_unsafe_condition_reasons(arg))
    return reasons


def _mdf_unsafe_conditions(comp):
    """#85: scheduler conditions in ``comp`` that won't survive an MDF round-trip."""
    found = []
    sched = getattr(comp, "scheduler", None)
    if sched is None:
        return found
    conds = getattr(sched.conditions, "conditions", {}) or {}
    for node, cond in conds.items():
        for reason in _mdf_unsafe_condition_reasons(cond):
            found.append(f"{getattr(node, 'name', node)} — {reason}")
    for scale, cond in (getattr(sched, "termination_conds", None) or {}).items():
        for reason in _mdf_unsafe_condition_reasons(cond):
            found.append(f"end of {getattr(scale, 'name', scale).lower()} — {reason}")
    return found


def _mdf_random_noise_nodes(comp):
    """#87: stateful nodes whose noise is drawn at random.

    Measured against MDF's reference engine (modeci_mdf): deterministic
    stateful nodes — six integrator kinds, chains, constant noise — give the
    same numbers as PsyNeuLink, but random noise doesn't. The engine draws
    the noise once and adds that same value every step. PsyNeuLink itself
    re-imports the file and runs it the same, so this only matters to other
    MDF tools.
    """
    import psyneulink as pnl

    def is_random(noise):
        if isinstance(noise, (list, tuple)):
            return any(is_random(n) for n in noise)
        return isinstance(noise, pnl.Function) or callable(noise)

    found = []
    for node in comp.nodes:
        funcs = [getattr(node, "function", None), getattr(node, "integrator_function", None)]
        stateful = [f for f in funcs if isinstance(f, pnl.StatefulFunction)]
        noises = [getattr(f, "noise", None) for f in stateful] + [getattr(node, "noise", None)]
        if stateful and any(is_random(n) for n in noises if n is not None):
            found.append(node.name)
    return found


def find_mdf_gaps(module, comp):
    """Every known MDF round-trip gap in ``comp``, as warnings for the export dialog."""
    gaps = []
    shared = _mdf_shared_nodes(module, comp)
    if shared:
        gaps.append({
            "issue": 83, "upstream": MDF_GAP_UPSTREAM[83], "severity": "warning",
            "title": "Shared components come back as separate copies",
            "detail": "MDF writes each Composition on its own, so a component two Compositions share is re-created once per Composition on import; anything they shared (state, learned weights) is no longer shared.",
            "items": shared,
        })
    matrix2d = _mdf_matrix_2d_variable_projections(comp)
    if matrix2d:
        gaps.append({
            "issue": 84, "upstream": MDF_GAP_UPSTREAM[84], "severity": "warning",
            "title": "Some projections will compute something else after import",
            "detail": "PsyNeuLink's MDF export keeps only the last row of a projection's 2D variable, so these projections change on import.",
            "items": matrix2d,
        })
    unsafe = _mdf_unsafe_conditions(comp)
    if unsafe:
        gaps.append({
            "issue": 85, "upstream": MDF_GAP_UPSTREAM[85], "severity": "warning",
            "title": "Some scheduler conditions won't survive the round-trip",
            "detail": "These conditions can't be read back from MDF; the rest of this model's conditions come back and run the same.",
            "items": unsafe,
        })
    noisy = _mdf_random_noise_nodes(comp)
    if noisy:
        gaps.append({
            "issue": 87, "upstream": None, "severity": "info",
            "title": "Random noise: other MDF tools will give different numbers",
            "detail": "These components add random noise while they integrate. PsyNeuLink re-imports the file and runs it the same, but MDF's reference engine draws the noise once and reuses it, so a non-PsyNeuLink MDF tool won't match.",
            "items": noisy,
        })
    return gaps


def task_mdf_gaps(params):
    """The known MDF round-trip gaps in a model's Composition (#83-#87)."""
    import psyneulink as pnl

    # A fresh name registry, so the warnings name components as the model
    # does ("shared", not "shared-1" after an earlier load in this worker).
    module = load_module(params["file_path"], reset_registry=True, tolerate_exec_error=True)  # #161
    comp = _resolve_composition(module, params["composition_name"])
    if comp is None or not isinstance(comp, pnl.Composition):
        return missing_composition_error(module, params["composition_name"])
    return {"gaps": find_mdf_gaps(module, comp)}


def _resolve_cim(mech, comp, direction):
    """Resolve a CompositionInterfaceMechanism to the visible node.

    For cross-composition projections, PsyNeuLink routes through CIM nodes.
    This function traces through them to find the actual visible mechanism.

    - If mech is an Input_CIM of a nested composition: return the composition name
      (the edge should point to the group node)
    - If mech is an Output_CIM of a nested composition: return the composition name
    - Otherwise: return the mechanism name as-is
    """
    import psyneulink as pnl

    if not hasattr(pnl, 'CompositionInterfaceMechanism'):
        return mech.name if mech else None

    if not isinstance(mech, pnl.CompositionInterfaceMechanism):
        return mech.name if mech else None

    # This CIM belongs to a nested composition — find which one
    for node in comp.nodes:
        if isinstance(node, pnl.Composition):
            if mech is node.input_CIM or mech is node.output_CIM:
                return node.name

    # Fallback: return the CIM name (shouldn't happen normally)
    return mech.name if mech else None


def _get_node_roles(comp, node):
    """Get the set of role names for a node in a composition.

    Adds ``CONTROL`` for a ControlMechanism that is one of the composition's
    nodes rather than its controller (an LCControlMechanism, #425):
    show_graph draws such a node in its ``control_color``, and PsyNeuLink has
    no node role that says so. The composition's controller is drawn apart,
    as ``CONTROLLER``.
    """
    try:
        roles = comp.get_roles_by_node(node)
        names = sorted(r.name for r in roles) if roles else []
    except Exception:
        names = []
    try:
        import psyneulink as pnl
        if (isinstance(node, pnl.ControlMechanism)
                and node is not getattr(comp, "controller", None)
                and "CONTROL" not in names):
            names = sorted(names + ["CONTROL"])
    except Exception:
        pass
    return names


def _ensure_graph_analyzed(comp):
    """Ensure composition graph has been analyzed so roles are populated.

    Only when PsyNeuLink says the graph has changed since it was last
    analysed (#489). Each analysis rebuilds the interface (CIM) ports, and
    for a nested composition whose output also feeds a node of its parent
    (EGO's EM) it makes the parent's output interface port and projection
    again and then removes them, leaving the dead projection in the nested
    composition's list. Analysing on every description made the model grow by
    one projection each time.
    """
    if getattr(comp, "needs_update_graph", True) is False:
        return
    try:
        comp._analyze_graph()
    except Exception:
        pass


def _attached_projections(comp):
    """``comp.projections`` without the ones no longer connected (#489).

    A projection whose sender port no longer lists it among its efferents was
    removed by PsyNeuLink (its receiving interface port was deleted) but left
    in a nested composition's list; it carries nothing and isn't part of the
    model. Projections with no sender yet are passed through for the caller's
    own checks.
    """
    out = []
    for proj in comp.projections:
        sender = getattr(proj, "sender", None)
        efferents = getattr(sender, "efferents", None) if sender is not None else None
        if efferents is not None and proj not in efferents:
            continue
        out.append(proj)
    return out


def _is_autodiff(comp) -> bool:
    """True if ``comp`` is an AutodiffComposition (learning via PyTorch).

    Imported lazily because AutodiffComposition lives in the library and is
    absent from older PsyNeuLink builds.
    """
    try:
        from psyneulink.library.compositions import AutodiffComposition
    except Exception:
        return False
    return isinstance(comp, AutodiffComposition)


def _optimizations_per_minibatch(comp) -> int:
    """How many optimization steps ``learn()`` runs per input trial (>= 1)."""
    try:
        n = int(comp.parameters.optimizations_per_minibatch.default_value)
        return n if n >= 1 else 1
    except Exception:
        return 1


def _autodiff_observability(comp, pnl_inputs):
    """Run an AutodiffComposition under PyTorch and synthesize the scheduler
    path's observability contract (#629).

    The model executes as a compiled PyTorch module, so ``node.log`` and the
    ``_debugger`` hook capture nothing. We wrap ``PytorchMechanismWrapper.execute``
    to record per-node output tensors during the single ``learn()`` call, then
    synthesize ``executionTrace`` / ``executionTrialBoundaries`` / ``logs`` /
    ``debuggerSnapshots`` from the wrapper's feedforward ``execution_sets``. The
    frontend stepper, Run State panel, value pills, and snapshot table consume
    this identically to a normal run — no frontend changes needed.

    Per-node values are aligned to trials by taking the FIRST optimization step
    of each trial, mirroring how ``comp.results`` is strided
    (``results[::optimizations_per_minibatch]``) so the stepper stays consistent
    with the displayed outputs.

    Any failure degrades to results-only — a run must never break.
    """
    import psyneulink as pnl

    stride = _optimizations_per_minibatch(comp)

    # Capture per-node outputs by wrapping the PyTorch wrapper's execute(). PNL
    # calls execute() directly (not __call__), so nn.Module forward hooks don't
    # fire — a method wrap does. Patch the class for the duration of the single
    # learn(), then restore.
    captures = {}  # node_name -> [squeezed value per execute() call]
    patched = None
    try:
        from psyneulink.library.compositions.pytorchwrappers import (
            PytorchMechanismWrapper,
        )

        orig_execute = PytorchMechanismWrapper.execute

        def _capturing_execute(self, *args, **kwargs):
            out = orig_execute(self, *args, **kwargs)
            try:
                mech = getattr(self, "mechanism", None) or getattr(self, "_mechanism", None)
                name = _node_name(mech) if mech is not None else None
                if name is not None and hasattr(out, "detach"):
                    captures.setdefault(name, []).append(np.squeeze(out.detach().cpu().numpy()))
            except Exception:
                pass
            return out

        PytorchMechanismWrapper.execute = _capturing_execute
        patched = (PytorchMechanismWrapper, orig_execute)
        comp.learn(inputs=pnl_inputs, execution_mode=pnl.ExecutionMode.PyTorch, minibatch_size=1)
    finally:
        if patched is not None:
            patched[0].execute = patched[1]

    # Results — identical to the prior results-only behavior.
    trial_results = [
        {"trial": i, "output": to_json(r)}
        for i, r in enumerate(list(comp.results)[::stride])
    ]
    num_trials = len(trial_results)
    output_names = _output_names(comp)
    # #459: no per-trial hook under PyTorch; match the results to the labels.
    from app.services.output_labels import attach_output_labels

    attach_output_labels(comp, trial_results, None, list(comp.results)[::stride])

    results_only = {
        "results": trial_results,
        "outputNames": output_names,
        "logs": {},
        "numTrials": num_trials,
        "executionTrace": [],
        "executionTrialBoundaries": [0],
        "executionCounts": {},
        "debuggerSnapshots": [],
    }

    rep = getattr(comp, "pytorch_representation", None)
    exec_sets = getattr(rep, "execution_sets", None) if rep is not None else None
    if not exec_sets or num_trials == 0 or not captures:
        return results_only

    # Per-node, per-trial value: first optimization step of each trial (matches
    # results[::stride]). Nodes execute a different number of times per trial
    # (state nodes once, others once per optimization step), so derive the block
    # size per node rather than assuming the global stride.
    per_trial = {}  # node_name -> [JSON-clean value per trial]
    for name, vals in captures.items():
        if not vals:
            continue
        block = max(1, len(vals) // num_trials)
        per_trial[name] = [to_json(vals[min(t * block, len(vals) - 1)]) for t in range(num_trials)]

    # Ordered, non-empty execution sets -> per-step node-name lists (one trial's
    # worth). EMComposition internals are expanded here, giving a full feedforward
    # trace (match -> retrieve -> store -> predict).
    step_names = []
    for s in exec_sets:
        names = []
        for w in s:
            mech = getattr(w, "mechanism", None) or getattr(w, "_mechanism", None)
            nm = _node_name(mech) if mech is not None else None
            if nm:
                names.append(nm)
        if names:
            step_names.append(names)

    # PsyNeuLink 0.19 includes the LOSS node in the autodiff execution sets, so it
    # shows up as a trace step. But the loss runs in the loss/backward path, not the
    # forward `execute` we capture, so it has no forward-activation value. Its output
    # IS the per-trial loss, which PsyNeuLink records in `comp.torch_losses` (one
    # entry per trial for this minibatch_size=1 run). Populate the single loss node's
    # value so the LOSS step carries its loss in the stepper instead of None (#840).
    try:
        torch_losses = np.asarray(getattr(comp, "torch_losses", None) or [], dtype=float).flatten()
    except Exception:
        torch_losses = np.asarray([])
    if len(torch_losses) == num_trials:
        loss_nodes = [
            nm
            for nm in {n for step in step_names for n in step}
            if nm.startswith("LOSS for ") and nm not in per_trial
        ]
        if len(loss_nodes) == 1:
            per_trial[loss_nodes[0]] = [
                to_json(float(torch_losses[t])) for t in range(num_trials)
            ]

    if not step_names:
        return results_only

    execution_trace = []
    execution_counts = {}
    snapshots = []
    trial_boundaries = []
    capped = False
    for t in range(num_trials):
        trial_boundaries.append(len(execution_trace))
        snapshots.append({"category": "BEGINNING_OF_TRIAL", "trial_num": t, "source": "pytorch"})
        for names in step_names:
            execution_trace.append(names)
            for nm in names:
                execution_counts[nm] = execution_counts.get(nm, 0) + 1
            snapshots.append(
                {"category": "EXECUTION_SET", "trial_num": t, "execution_set": names, "source": "pytorch"}
            )
            for nm in names:
                vals = per_trial.get(nm)
                snapshots.append(
                    {
                        "category": "NODE_EXECUTION",
                        "trial_num": t,
                        "node": nm,
                        "output": vals[t] if vals is not None and t < len(vals) else None,
                        "source": "pytorch",
                    }
                )
            if len(snapshots) >= _MAX_DEBUGGER_SNAPSHOTS:
                capped = True
                break
        snapshots.append(
            {"category": "END_OF_TRIAL", "trial_num": t, "outputs": trial_results[t]["output"], "source": "pytorch"}
        )
        if capped:
            break

    logs = {name: {"trials": list(range(num_trials)), "values": vals} for name, vals in per_trial.items()}

    return {
        "results": trial_results,
        "outputNames": output_names,
        "logs": logs,
        "numTrials": num_trials,
        "executionTrace": execution_trace,
        "executionTrialBoundaries": trial_boundaries,
        "executionCounts": execution_counts,
        "debuggerSnapshots": snapshots,
    }


def _resolve_input_node(comp, module, var_name):
    """Find the composition node an input key refers to.

    A module attribute is trusted only when it is itself a graph node — some
    models also define string name-constants (e.g. ``STATE = 'STATE'``) that
    would otherwise shadow the mechanism. Falls back to matching node names,
    tolerating the ``-N`` suffix PsyNeuLink appends when a name is re-registered.
    """
    obj = getattr(module, var_name, None)
    if obj is not None and obj in comp.nodes:
        return obj
    for node in comp.nodes:
        if node.name == var_name:
            return node
    base = re.sub(r"-\d+$", "", var_name)
    for node in comp.nodes:
        if re.sub(r"-\d+$", "", node.name) == base:
            return node
    # The Run panel keys inputs by the introspector's varName handle, which for
    # a node whose PNL name comes from a function-local var + name= kwarg (e.g.
    # EGO's ``state_input_layer = ProcessingMechanism(name=STATE)``) is the local
    # var, not the node name. Resolve that handle back to the node's PNL name.
    pnl_name = _handle_to_pnl_name(module, var_name)
    if pnl_name:
        for node in comp.nodes:
            if node.name == pnl_name:
                return node
        nbase = re.sub(r"-\d+$", "", pnl_name)
        for node in comp.nodes:
            if re.sub(r"-\d+$", "", node.name) == nbase:
                return node
    return None


def _handle_to_pnl_name(module, var_name):
    """Map an introspector varName handle back to the node's PNL ``name=``.

    Mirrors the AST scan the graph serializer uses to mint handles (#572): finds
    the ``<var_name> = pnl.<Class>(name=...)`` assignment and evaluates its
    ``name=`` kwarg against the already-executed module namespace. Returns the
    resolved PNL name, or None.
    """
    import ast
    from pathlib import Path
    try:
        source = Path(module.__file__).read_text()
        tree = ast.parse(source)
    except Exception:
        return None
    namespace = dict(vars(module))
    for node in ast.walk(tree):
        if not isinstance(node, ast.Assign):
            continue
        if len(node.targets) != 1 or not isinstance(node.targets[0], ast.Name):
            continue
        if node.targets[0].id != var_name or not isinstance(node.value, ast.Call):
            continue
        for kw in node.value.keywords:
            if kw.arg != "name":
                continue
            try:
                code = compile(ast.Expression(kw.value), "<name>", "eval")
                resolved = eval(code, namespace)  # noqa: S307 - trusted, already-exec'd source
            except Exception:
                resolved = None
            return resolved if isinstance(resolved, str) else None
    return None


def _build_declaration_index(source):
    """Map local variable names to their declaration line (#422).

    Returns ``{var_name: 1-indexed line}`` for every ``<var> = pnl.<Class>(``
    declaration, **including indented (function-scoped) ones** so they can be
    located and edited. Also records ``scheduler.add_condition`` lines
    (unchanged behavior).
    """
    line_map = {}
    for i, line in enumerate(source.splitlines(), 1):
        # Accepts any dotted path to a capitalized callable, so `pnl.Thing(`,
        # bare `Thing(`, `psyneulink.Thing(` and `pnl.core.Thing(` all count.
        # The writer has always matched all four; indexing only the `pnl.`
        # form meant nodes it could edit were reported as uneditable (#1140).
        # Capitalized, not any callable, so `x = compute(...)` is not indexed
        # as a declaration. Kept byte-identical to the copy in introspector.py —
        # test_declaration_pattern_shared.py fails if they drift.
        m = re.match(r"^\s*(\w+)\s*=\s*(?:\w+\.)*(?:[A-Z]\w*)\(", line)
        if m and m.group(1) not in line_map:
            line_map[m.group(1)] = i
        m = re.match(r"^\s*\w+\.scheduler\.add_condition\(\s*(\w+)", line)
        if m:
            line_map[f"_sched_{m.group(1)}_{i}"] = i
    return line_map


def _build_name_index(source, namespace):
    """Map each component's PNL name to its local variable (#422).

    Walks the AST for ``<var> = pnl.<Class>(...)`` assignments and evaluates
    the ``name=`` keyword against the executed module ``namespace`` — so a
    node whose PNL name comes from a module constant or expression (e.g.
    ``name=STATE`` / ``name=CONTEXT + ' [BIAS]'`` in the EGO model) still
    resolves to a stable, writable handle. The source was already executed,
    so evaluating these kwargs introduces no new trust boundary.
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


def _controller_settings(ctrl, comp, pnl, line_map, name_to_var):
    """What a composition's controller monitors, controls and searches for (#658).

    Read from the built PsyNeuLink objects, so it describes any controller,
    written by PsyNeuView or by hand. Each part is best effort: a part that
    can't be read is left out rather than guessed.
    """
    def handle(name):
        return _resolve_node_handle(name, line_map, name_to_var)

    def owner_name(port):
        owner = port.owner
        if isinstance(owner, pnl.CompositionInterfaceMechanism):
            return _resolve_cim(owner, comp, "sender") or owner.name
        return owner.name

    settings = {"type": type(ctrl).__name__}
    monitored = []
    try:
        obj = getattr(ctrl, "objective_mechanism", None)
        afferents = (
            [p for ip in obj.input_ports for p in ip.path_afferents] if obj is not None
            else [p for ip in getattr(ctrl, "outcome_input_ports", []) or [] for p in ip.path_afferents]
        )
        for proj in afferents:
            sender = getattr(proj, "sender", None)
            if sender is None or sender.owner is None:
                continue
            node = owner_name(sender)
            monitored.append({"node": node, "nodeVar": handle(node), "port": sender.name})
        if obj is None:
            settings["objective"] = "default"
        else:
            fn = obj.function
            settings["objectiveFunction"] = type(fn).__name__
            operation = str(getattr(fn, "operation", "")).lower()
            if type(fn).__name__ in ("Reduce", "LinearCombination") and operation == "sum":
                settings["objective"] = "sum"
            elif type(fn).__name__ == "LinearCombination" and operation == "product" and len(monitored) == 2:
                settings["objective"] = "ratio"
            else:
                settings["objective"] = "other"
    except Exception:
        pass
    settings["monitored"] = monitored

    signals = []
    try:
        for sig in getattr(ctrl, "control_signals", []) or []:
            for proj in getattr(sig, "efferents", []) or []:
                receiver = getattr(proj, "receiver", None)
                if receiver is None or receiver.owner is None:
                    continue
                node = receiver.owner.name
                entry = {"node": node, "nodeVar": handle(node), "parameter": receiver.name}
                samples = getattr(sig, "allocation_samples", None)
                if samples is not None and getattr(samples, "generator", None) is not None:
                    entry["values"] = [float(v) for v in samples.generator]
                elif samples is not None and getattr(samples, "step", None) is not None:
                    entry["range"] = {
                        "start": float(samples.start), "stop": float(samples.stop), "step": float(samples.step),
                    }
                signals.append(entry)
    except Exception:
        pass
    settings["controlSignals"] = signals

    function = getattr(ctrl, "function", None)
    if function is not None:
        settings["search"] = type(function).__name__
        direction = getattr(function, "direction", None)
        if direction in ("maximize", "minimize"):
            settings["direction"] = direction
    return settings


def _resolve_node_handle(node_name, line_map, name_to_var):
    """Resolve a node's PNL name to a stable local-var handle, or None."""
    clean = re.sub(r"-\d+$", "", node_name)
    for key in (node_name, clean):
        var = name_to_var.get(key)
        if var:
            return var
    if clean in line_map:
        return clean
    return None


# Names PsyNeuLink gives to the identity pass-through projections inside a
# CIM, e.g. "(INPUT_CIM_inner_a_InputPort-0) to (inner_a-InputPort-0)". The
# user's real MappingProjection in a stitched chain never matches this, so we
# use it to pick the projection that actually carries the matrix/function.
_CIM_PASSTHROUGH_RE = re.compile(r"^\(.*\) to \(.*\)$")


def _pick_primary_projection(chain):
    """Choose the projection in a CIM-stitched chain that carries the real
    matrix/function — the user's MappingProjection — over the CIM's identity
    pass-throughs. Falls back to the first link if every link looks internal."""
    for proj in chain:
        if not _CIM_PASSTHROUGH_RE.match(getattr(proj, "name", "") or ""):
            return proj
    return chain[0]


def _flat_root_cim(comp, cim_info, flat_nodes, pnl):
    """The outer composition's CIMs for the flat view (#257).

    Keeps the outer composition's interface nodes and connects them to the
    nodes the flat graph shows, following each line on through any nested
    composition's own CIM to the mechanism it ends at. ``None`` when there are
    no CIMs or nothing in the flat graph connects to them.
    """
    if not cim_info:
        return None
    visible = {n.get("name") for n in flat_nodes}
    roots = [c for c in (getattr(comp, "input_CIM", None), getattr(comp, "output_CIM", None),
                         getattr(comp, "parameter_CIM", None)) if c is not None]
    root_ids = {id(c) for c in roots}

    def ends(mech, downstream, depth=0):
        """The mechanisms a line reaches, passing through nested CIMs."""
        if depth > 20 or mech is None:
            return []
        if not isinstance(mech, pnl.CompositionInterfaceMechanism) or id(mech) in root_ids:
            return [mech]
        found = []
        ports = mech.output_ports if downstream else mech.input_ports
        for port in ports:
            for proj in (port.efferents if downstream else port.path_afferents):
                nxt = (proj.receiver.owner if downstream else proj.sender.owner) if (
                    proj.receiver if downstream else proj.sender) else None
                found.extend(ends(nxt, downstream, depth + 1))
        return found

    projections = []
    for cim in roots:
        downstream = cim is not getattr(comp, "output_CIM", None)
        ports = cim.output_ports if downstream else cim.input_ports
        for port in ports:
            for proj in (port.efferents if downstream else port.path_afferents):
                other_port = proj.receiver if downstream else proj.sender
                if other_port is None:
                    continue
                for mech in ends(other_port.owner, downstream):
                    if mech.name not in visible:
                        continue
                    cim_end = {"mechanism": cim.name, "port": port.name}
                    mech_end = {"mechanism": mech.name, "port": None}
                    projections.append({
                        "name": proj.name,
                        "type": type(proj).__name__,
                        "sender": cim_end if downstream else mech_end,
                        "receiver": mech_end if downstream else cim_end,
                    })
    if not projections:
        return None
    return {"nodes": cim_info["nodes"], "projections": projections}


def _serialize_flat_projection(sender_mech, receiver_mech, chain, proj_name_lookup, via_cim=None):
    """Serialize one CIM-stitched edge between two real mechanisms (#657).

    ``chain`` is the list of projections traversed from sender to receiver
    (length 1 for a direct edge, longer when it crossed CIM boundaries). The
    matrix/function come from the chain's primary (non-pass-through) link.
    ``via_cim`` overrides the boundary-crossing flag (#704: a single projection
    can still cross a CIM when one endpoint was resolved through a port_map).
    """
    primary = _pick_primary_projection(chain)
    if via_cim is None:
        via_cim = len(chain) > 1
    direct = not via_cim
    sender_name = sender_mech.name
    receiver_name = receiver_mech.name

    s_clean = re.sub(r"-\d+$", "", sender_name)
    r_clean = re.sub(r"-\d+$", "", receiver_name)
    proj_var = proj_name_lookup.get((s_clean, r_clean))

    proj_type = type(primary).__name__
    proj_params = _serialize_params(primary, _SKIP_PROJ_PARAMS, proj_type)

    proj_func_info = None
    if hasattr(primary, "function") and primary.function is not None:
        func = primary.function
        func_type = type(func).__name__
        proj_func_info = {
            "type": func_type,
            "params": _serialize_params(func, _SKIP_FUNC_PARAMS, func_type),
        }

    matrix_shape = None
    try:
        if hasattr(primary, "parameters") and hasattr(primary.parameters, "matrix"):
            matrix = primary.parameters.matrix.get()
            if hasattr(matrix, "shape"):
                matrix_shape = list(matrix.shape)
    except Exception:
        pass

    # Ports are only meaningful for a direct edge; across a CIM the primary's
    # ports belong to the CIM, not to the real endpoints, so omit them.
    return {
        "name": primary.name,
        "varName": proj_var,
        "type": proj_type,
        "sender": {
            "mechanism": sender_name,
            "port": primary.sender.name if (direct and primary.sender) else None,
        },
        "receiver": {
            "mechanism": receiver_name,
            "port": primary.receiver.name if (direct and primary.receiver) else None,
        },
        "params": proj_params,
        "function": proj_func_info,
        "matrixShape": matrix_shape,
        "viaCim": not direct,
    }


def _flatten_graph(comp, line_map, proj_name_lookup, name_to_var):
    """Inline every nested composition into a single flat node/edge set (#657).

    Walks ``comp`` and all descendant compositions, hoisting their real
    mechanism nodes to one level and re-resolving CIM-bridged projections to
    their true inner sender/receiver by contracting CompositionInterfaceMechanism
    nodes out of the graph. Purely structural — nothing is dropped or reordered
    (the autodiff-specific flatten layers on top of this in #661).

    Returns ``(flat_nodes, flat_projections)``.
    """
    import psyneulink as pnl
    from collections import defaultdict

    def is_cim(mech):
        return isinstance(mech, pnl.CompositionInterfaceMechanism)

    # 1. Real mechanism nodes, recursively, each tagged with its enclosing
    #    sub-composition path (outermost-first, excluding the root comp).
    flat_nodes = []
    real_ids = set()

    def walk_nodes(c, path):
        _ensure_graph_analyzed(c)
        for node in c.nodes:
            if isinstance(node, pnl.Composition):
                walk_nodes(node, path + [node.name])
            elif is_cim(node):
                continue
            elif id(node) not in real_ids:
                real_ids.add(id(node))
                node_data = serialize_mechanism(node)
                node_data["kind"] = "mechanism"
                node_data["roles"] = _get_node_roles(c, node)
                handle = _resolve_node_handle(node.name, line_map, name_to_var)
                if handle:
                    node_data["varName"] = handle
                    node_data["line"] = line_map.get(handle)
                node_data["compPath"] = path
                flat_nodes.append(node_data)

    walk_nodes(comp, [])

    # 2. Every projection across the whole tree, de-duplicated by identity,
    #    indexed as a forward adjacency keyed by sender-owner id.
    all_projs = {}

    def walk_projs(c):
        for proj in _attached_projections(c):
            all_projs[id(proj)] = proj
        for node in c.nodes:
            if isinstance(node, pnl.Composition):
                walk_projs(node)

    walk_projs(comp)

    efferent = defaultdict(list)
    for proj in all_projs.values():
        sender = proj.sender.owner if getattr(proj, "sender", None) else None
        if sender is not None:
            efferent[id(sender)].append(proj)

    # 3. Contract CIM nodes: from each real source, walk forward through
    #    CIM-only nodes until reaching real receivers, accumulating the chain
    #    of projections crossing each boundary, then emit a stitched edge.
    flat_projections = []
    seen_edges = set()

    for start in all_projs.values():
        sender = start.sender.owner if getattr(start, "sender", None) else None
        if sender is None or is_cim(sender) or id(sender) not in real_ids:
            continue
        stack = [(start, [start])]
        visited_cims = set()
        while stack:
            proj, chain = stack.pop()
            receiver = proj.receiver.owner if getattr(proj, "receiver", None) else None
            if receiver is None:
                continue
            if is_cim(receiver):
                # #33: follow only the CIM port this projection arrives on. A
                # CIM's input port i relays to its output port i, so walking
                # every efferent of the CIM would join each outer node to
                # every inner node behind the interface.
                port = proj.receiver
                if id(port) in visited_cims:
                    continue
                visited_cims.add(id(port))
                for nxt in _cim_relay(receiver, port, efferent):
                    stack.append((nxt, chain + [nxt]))
                continue
            if id(receiver) not in real_ids:
                continue
            # #66: one edge per pair of real ports, not per pair of nodes. A
            # node can send two projections to one receiver, on different
            # ports (EGO's COMBINED SCORES to each FIELD_MEMORY), and
            # show_graph draws both; the same projection reached twice
            # through the interfaces is still one edge.
            edge_key = (id(start.sender), id(proj.receiver))
            if edge_key in seen_edges:
                continue
            # A node's own recurrent projection is a self-loop show_graph
            # draws (#425); one that only comes back through an interface is not.
            if id(sender) == id(receiver) and len(chain) > 1:
                continue
            seen_edges.add(edge_key)
            flat_projections.append(
                _serialize_flat_projection(sender, receiver, chain, proj_name_lookup)
            )

    return flat_nodes, flat_projections


def _cim_relay(cim, in_port, efferent):
    """Projections leaving ``cim`` from the output port paired with ``in_port``.

    A CompositionInterfaceMechanism pairs its input and output ports by
    position. When that pairing can't be read (a port the CIM doesn't list,
    or uneven port counts), fall back to every efferent of the CIM.
    """
    everything = efferent.get(id(cim), [])
    try:
        inputs = list(cim.input_ports)
        outputs = list(cim.output_ports)
        if len(inputs) != len(outputs):
            return everything
        out_port = outputs[inputs.index(in_port)]
    except (ValueError, AttributeError, TypeError):
        return everything
    return [p for p in everything if getattr(p, "sender", None) is out_port]


def _pytorch_flatten(comp, line_map, proj_name_lookup, name_to_var):
    """Serialize the autodiff (PyTorch) flattened view of an AutodiffComposition (#230).

    Walks ``comp``'s ``PytorchCompositionWrapper`` — PsyNeuLink's authoritative
    flattened graph for gradient computation: nested compositions are inlined,
    ``exclude_in_autodiff`` projections are already absent, and
    ``exclude_from_gradient_calc`` nodes are tagged. Reuses the #657 CIM
    contraction to stitch any wrapper projection that still crosses a
    CompositionInterfaceMechanism to its real endpoints.

    Nodes carry ``excludeFromGradientCalc`` and an ``executionOrder`` rank (from
    the wrapper's consideration-set sequence) on top of the usual mechanism
    serialization. Returns ``(nodes, projections)``, or ``None`` if ``comp`` is
    not an AutodiffComposition or the representation can't be built.
    """
    import psyneulink as pnl

    try:
        from psyneulink.library.compositions import AutodiffComposition
    except Exception:
        return None
    if not isinstance(comp, AutodiffComposition):
        return None
    try:
        rep = comp._build_pytorch_representation(context=None)
    except Exception:
        return None
    nodes_map = getattr(rep, "nodes_map", None) if rep is not None else None
    if not nodes_map:
        return None

    def is_cim(mech):
        return isinstance(mech, pnl.CompositionInterfaceMechanism)

    # Execution order: rank each node by its consideration-set index in the
    # wrapper's feedforward sequence.
    wrapper_to_mech = {id(w): m for m, w in nodes_map.items()}
    rank = {}
    for i, exec_set in enumerate(getattr(rep, "execution_sets", []) or []):
        for w in exec_set:
            mech = wrapper_to_mech.get(id(w))
            if mech is not None:
                rank[id(mech)] = i

    # Provenance: the nested-composition path each mechanism was inlined from,
    # and where it is declared, walking the compositions in their node order.
    comp_path = {}
    declared = {}

    def walk_paths(c, path):
        for node in c.nodes:
            if isinstance(node, pnl.Composition):
                walk_paths(node, path + [node.name])
            elif not is_cim(node):
                comp_path[id(node)] = path
                declared.setdefault(id(node), len(declared))

    walk_paths(comp, [])

    # #432: the wrapper fills nodes_map from a set of the composition's nodes,
    # so its order follows memory addresses and changes from one run to the
    # next. The layered layout places nodes by the order it is given them, so
    # the same model came out laid out differently each time it was opened.
    # Give the nodes, and the edges below, in the order the model declares them.
    def node_order(mech):
        return (declared.get(id(mech), len(declared)), getattr(mech, "name", ""))

    node_ids = set(id(m) for m in nodes_map.keys())
    nodes = []
    for mech, wrapper in sorted(nodes_map.items(), key=lambda kv: node_order(kv[0])):
        node_data = serialize_mechanism(mech)
        node_data["kind"] = "mechanism"
        node_data["roles"] = _get_node_roles(comp, mech)
        handle = _resolve_node_handle(mech.name, line_map, name_to_var)
        if handle:
            node_data["varName"] = handle
            node_data["line"] = line_map.get(handle)
        node_data["compPath"] = comp_path.get(id(mech), [])
        node_data["excludeFromGradientCalc"] = bool(
            getattr(wrapper, "exclude_from_gradient_calc", False)
        )
        if id(mech) in rank:
            node_data["executionOrder"] = rank[id(mech)]
        nodes.append(node_data)

    # Edges: one per wrapper projection, with CIM endpoints resolved to their
    # real inner mechanism via the CIM's port_map (#704). A projection can have
    # a CIM as its sender (EM Output_CIM -> PREDICTION) or receiver
    # (STATE -> EM Input_CIM); the forward-only contraction used before dropped
    # the former, leaving PREDICTION isolated. Resolving both sides matches
    # PsyNeuLink's own show_pytorch edge set.
    def resolve_cim_endpoint(cim, port, as_sender):
        # as_sender: the CIM is the projection's sender, so `port` is one of its
        # output ports (pair[1]); else it's the receiver and `port` is an input
        # port (pair[0]). The port_map key is the real inner mechanism's port,
        # returned with its owner.
        idx = 1 if as_sender else 0
        port_map = getattr(cim, "port_map", None) or {}
        for inner_port, pair in port_map.items():
            try:
                if pair[idx] is port:
                    return getattr(inner_port, "owner", None), inner_port
            except (IndexError, TypeError):
                continue
        return None, None

    projections = []
    seen_edges = set()
    for w in getattr(rep, "projection_wrappers", []) or []:
        proj = getattr(w, "projection", None)
        if proj is None:
            continue
        s_port = getattr(proj, "sender", None)
        r_port = getattr(proj, "receiver", None)
        sender = s_port.owner if s_port else None
        receiver = r_port.owner if r_port else None
        if sender is None or receiver is None:
            continue

        via_cim = is_cim(sender) or is_cim(receiver)
        if is_cim(sender):
            sender, s_port = resolve_cim_endpoint(sender, s_port, as_sender=True)
        if is_cim(receiver):
            receiver, r_port = resolve_cim_endpoint(receiver, r_port, as_sender=False)
        if sender is None or receiver is None:
            continue
        if id(sender) not in node_ids or id(receiver) not in node_ids:
            continue
        # #66: one edge per pair of real ports (see _flatten_graph). Through
        # a CIM, the port is the real inner one it stands for, so the
        # projections on either side of an interface are still one edge.
        edge_key = (id(s_port), id(r_port))
        if edge_key in seen_edges or id(sender) == id(receiver):
            continue
        seen_edges.add(edge_key)
        projections.append((
            (node_order(sender), node_order(receiver),
             getattr(s_port, "name", ""), getattr(r_port, "name", "")),
            _serialize_flat_projection(sender, receiver, [proj], proj_name_lookup, via_cim=via_cim),
        ))

    # In declared order too (#432): nested projections are added in the
    # wrapper's set order.
    projections.sort(key=lambda kp: kp[0])
    return nodes, [p for _, p in projections]


def serialize_composition(var_name, comp, line_map, proj_name_lookup=None, name_to_var=None, flat=False, pytorch=False):
    import psyneulink as pnl
    # AutodiffComposition is in the library; absent in older PNL builds.
    try:
        from psyneulink.library.compositions import AutodiffComposition
        is_autodiff = isinstance(comp, AutodiffComposition)
    except ImportError:
        is_autodiff = False

    if proj_name_lookup is None:
        proj_name_lookup = {}
    if name_to_var is None:
        name_to_var = {}

    # Ensure graph is analyzed so node roles (INPUT, OUTPUT, etc.) are populated
    _ensure_graph_analyzed(comp)

    nodes = []
    for node in comp.nodes:
        if isinstance(node, pnl.Composition):
            node_data = serialize_composition(node.name, node, line_map, proj_name_lookup, name_to_var)
            node_data["kind"] = "composition"
        else:
            node_data = serialize_mechanism(node)
            node_data["kind"] = "mechanism"
            # Synthesize a stable editable handle for this node (#422). For
            # module-scope models the local var equals the cleaned name; for
            # function-scoped models the var is recovered from the source
            # `name=` kwarg via name_to_var.
            handle = _resolve_node_handle(node.name, line_map, name_to_var)
            if handle:
                node_data["varName"] = handle
                node_data["line"] = line_map.get(handle)
        node_data["roles"] = _get_node_roles(comp, node)
        nodes.append(node_data)

    # Build set of visible node names for filtering
    visible_names = set()
    for node in comp.nodes:
        visible_names.add(node.name)

    projections = []
    seen_edges = set()  # deduplicate resolved edges
    attached = _attached_projections(comp)
    for proj in attached:
        # Tolerate projections whose .sender/.receiver hasn't been resolved
        # — same defensive pattern as the module-scope lookup above (#165).
        proj_sender = getattr(proj, "sender", None)
        proj_receiver = getattr(proj, "receiver", None)
        sender_mech = proj_sender.owner if proj_sender and getattr(proj_sender, "owner", None) else None
        receiver_mech = proj_receiver.owner if proj_receiver and getattr(proj_receiver, "owner", None) else None
        if sender_mech is None or receiver_mech is None:
            continue

        # Resolve CIMs to visible composition group nodes
        sender_name = _resolve_cim(sender_mech, comp, "sender")
        receiver_name = _resolve_cim(receiver_mech, comp, "receiver")

        # Skip projections where sender or receiver isn't a visible node
        if sender_name not in visible_names or receiver_name not in visible_names:
            continue

        # A projection from a node to itself (a RecurrentTransferMechanism's
        # or an LCA's recurrent projection) is a self-loop show_graph draws
        # (#425). Two different ends that resolve to one name (a nested
        # composition's own interfaces) are not, and are skipped.
        if sender_name == receiver_name and sender_mech is not receiver_mech:
            continue

        # Deduplicate (multiple CIM projections can resolve to the same edge),
        # by port as well (#66): two projections between the same two nodes
        # on different ports are two edges, drawn to two handles.
        edge_key = (sender_name, id(proj_sender), receiver_name, id(proj_receiver))
        if edge_key in seen_edges:
            continue
        seen_edges.add(edge_key)

        # Find the variable name by matching (sender, receiver) in the lookup
        s_clean = re.sub(r'-\d+$', '', sender_name) if sender_name else None
        r_clean = re.sub(r'-\d+$', '', receiver_name) if receiver_name else None
        proj_var = proj_name_lookup.get((s_clean, r_clean))

        # Extract projection parameters and function
        proj_type = type(proj).__name__
        proj_params = _serialize_params(proj, _SKIP_PROJ_PARAMS, proj_type)

        proj_func_info = None
        if hasattr(proj, "function") and proj.function is not None:
            func = proj.function
            func_type = type(func).__name__
            func_params = _serialize_params(func, _SKIP_FUNC_PARAMS, func_type)
            proj_func_info = {"type": func_type, "params": func_params}

        # Get matrix shape for MappingProjections
        matrix_shape = None
        try:
            if hasattr(proj, 'parameters') and hasattr(proj.parameters, 'matrix'):
                matrix = proj.parameters.matrix.get()
                if hasattr(matrix, 'shape'):
                    matrix_shape = list(matrix.shape)
        except Exception:
            pass

        projections.append({
            "name": proj.name,
            "varName": proj_var,
            "type": proj_type,
            "sender": {
                "mechanism": sender_name,
                "port": proj_sender.name if proj_sender else None,
            },
            "receiver": {
                "mechanism": receiver_name,
                "port": proj_receiver.name if proj_receiver else None,
            },
            "params": proj_params,
            "function": proj_func_info,
            "matrixShape": matrix_shape,
        })

    # Collect inactive projections (exist on nodes but not in composition)
    inactive_projections = []
    try:
        active_proj_ids = set(id(p) for p in attached)
        seen_inactive = set()
        for node in comp.nodes:
            if isinstance(node, pnl.Composition):
                continue
            for proj in getattr(node, 'efferents', []):
                if id(proj) in active_proj_ids or id(proj) in seen_inactive:
                    continue
                seen_inactive.add(id(proj))
                s = proj.sender.owner.name if proj.sender and proj.sender.owner else None
                r = proj.receiver.owner.name if proj.receiver and proj.receiver.owner else None
                if s and r and s in visible_names and r in visible_names and s != r:
                    inactive_projections.append({
                        "name": proj.name,
                        "type": type(proj).__name__,
                        "sender": {"mechanism": s, "port": proj.sender.name if proj.sender else None},
                        "receiver": {"mechanism": r, "port": proj.receiver.name if proj.receiver else None},
                        "active": False,
                    })
    except Exception:
        pass

    # Serialize CIM (CompositionInterfaceMechanism) data
    cim_info = None
    try:
        cim_nodes = []
        cim_projections = []

        for cim_type, cim_obj, cim_role in [
            ("input_CIM", getattr(comp, 'input_CIM', None), "INPUT_CIM"),
            ("output_CIM", getattr(comp, 'output_CIM', None), "OUTPUT_CIM"),
            ("parameter_CIM", getattr(comp, 'parameter_CIM', None), "PARAMETER_CIM"),
        ]:
            if cim_obj is None:
                continue
            cim_data = serialize_mechanism(cim_obj)
            cim_data["kind"] = "mechanism"
            cim_data["roles"] = [cim_role]
            cim_data["cimType"] = cim_type
            cim_nodes.append(cim_data)

        # CIM projections: all projections that involve a CIM
        for proj in attached:
            sender_mech = proj.sender.owner if proj.sender else None
            receiver_mech = proj.receiver.owner if proj.receiver else None
            if sender_mech is None or receiver_mech is None:
                continue
            sender_is_cim = isinstance(sender_mech, pnl.CompositionInterfaceMechanism)
            receiver_is_cim = isinstance(receiver_mech, pnl.CompositionInterfaceMechanism)
            if not sender_is_cim and not receiver_is_cim:
                continue
            cim_projections.append({
                "name": proj.name,
                "type": type(proj).__name__,
                "sender": {
                    "mechanism": sender_mech.name,
                    "port": proj.sender.name if proj.sender else None,
                },
                "receiver": {
                    "mechanism": receiver_mech.name,
                    "port": proj.receiver.name if proj.receiver else None,
                },
            })

        if cim_nodes:
            # In a fixed order: comp.projections lists these in the order the
            # build made them, which varies between builds of EGO (#476).
            cim_projections.sort(key=lambda p: (
                p["sender"]["mechanism"] or "", p["sender"]["port"] or "",
                p["receiver"]["mechanism"] or "", p["receiver"]["port"] or "", p["name"] or "",
            ))
            cim_info = {
                "nodes": cim_nodes,
                "projections": cim_projections,
            }
    except Exception:
        pass

    # #657: flat view replaces the per-composition node/edge set with the
    # whole tree inlined into one level (CIMs contracted out). Controller /
    # learning / scheduling below stay at the root composition's level.
    if flat:
        nodes, projections = _flatten_graph(comp, line_map, proj_name_lookup, name_to_var)
        inactive_projections = []
        # #257: flattening removes the *inner* compositions' CIMs, but the
        # outer one's are the model's real inputs and outputs. Dropping them
        # too meant "Interface nodes (CIMs)" showed nothing in this view (the
        # default), and appeared only after a load that happened to be nested.
        cim_info = _flat_root_cim(comp, cim_info, nodes, pnl)

    # #230: PyTorch view — the autodiff-flattened graph PNL builds for gradient
    # computation. Specialization of the flat view; falls back to whatever was
    # built above if comp isn't an AutodiffComposition or the rep can't build.
    pytorch_applied = False
    if pytorch:
        pt = _pytorch_flatten(comp, line_map, proj_name_lookup, name_to_var)
        if pt is not None:
            nodes, projections = pt
            inactive_projections = []
            cim_info = None
            pytorch_applied = True

    # Serialize controller if present
    controller_info = None
    if hasattr(comp, 'controller') and comp.controller is not None:
        ctrl = comp.controller
        ctrl_data = serialize_mechanism(ctrl)
        ctrl_data["kind"] = "mechanism"
        ctrl_data["roles"] = ["CONTROLLER"]

        # Objective mechanism
        obj_mech_data = None
        if hasattr(ctrl, 'objective_mechanism') and ctrl.objective_mechanism is not None:
            obj = ctrl.objective_mechanism
            obj_mech_data = serialize_mechanism(obj)
            obj_mech_data["kind"] = "mechanism"
            obj_mech_data["roles"] = ["CONTROLLER_OBJECTIVE"]

        # Control projections (from controller to controlled nodes)
        control_projections = []
        try:
            for proj in ctrl.efferents:
                if hasattr(proj, 'receiver') and proj.receiver and proj.receiver.owner:
                    receiver_name = proj.receiver.owner.name
                    # Resolve CIM if needed
                    if isinstance(proj.receiver.owner, pnl.CompositionInterfaceMechanism):
                        receiver_name = _resolve_cim(proj.receiver.owner, comp, "receiver") or receiver_name
                    control_projections.append({
                        "name": proj.name,
                        "type": type(proj).__name__,
                        "sender": {"mechanism": ctrl.name, "port": proj.sender.name if proj.sender else None},
                        "receiver": {"mechanism": receiver_name, "port": proj.receiver.name if proj.receiver else None},
                    })
        except Exception:
            pass

        # Monitoring projections (from monitored nodes to objective mechanism)
        monitor_projections = []
        if obj_mech_data is None:
            # #658: no objective mechanism (an OptimizationControlMechanism's
            # monitor_for_control): the monitored outputs go straight into the
            # controller's outcome input ports, and show_graph draws them so.
            try:
                for port in getattr(ctrl, "outcome_input_ports", []) or []:
                    for proj in port.path_afferents:
                        if not (getattr(proj, "sender", None) and proj.sender.owner):
                            continue
                        sender_name = proj.sender.owner.name
                        if isinstance(proj.sender.owner, pnl.CompositionInterfaceMechanism):
                            sender_name = _resolve_cim(proj.sender.owner, comp, "sender") or sender_name
                        monitor_projections.append({
                            "name": proj.name,
                            "type": type(proj).__name__,
                            "sender": {"mechanism": sender_name, "port": proj.sender.name},
                            "receiver": {"mechanism": ctrl.name, "port": port.name},
                        })
            except Exception:
                pass
        if obj_mech_data is not None:
            try:
                obj = ctrl.objective_mechanism
                for proj in obj.afferents:
                    if hasattr(proj, 'sender') and proj.sender and proj.sender.owner:
                        sender_name = proj.sender.owner.name
                        if isinstance(proj.sender.owner, pnl.CompositionInterfaceMechanism):
                            sender_name = _resolve_cim(proj.sender.owner, comp, "sender") or sender_name
                        monitor_projections.append({
                            "name": proj.name,
                            "type": type(proj).__name__,
                            "sender": {"mechanism": sender_name, "port": proj.sender.name if proj.sender else None},
                            "receiver": {"mechanism": obj.name, "port": proj.receiver.name if proj.receiver else None},
                        })
            except Exception:
                pass

        # #658: the controller's own handle and settings, so "Edit
        # controller…" opens on what the model has, and "Remove controller"
        # knows which declaration to take out.
        ctrl_handle = _resolve_node_handle(ctrl.name, line_map, name_to_var)
        if ctrl_handle:
            ctrl_data["varName"] = ctrl_handle
        controller_info = {
            "settings": _controller_settings(ctrl, comp, pnl, line_map, name_to_var),
            "mechanism": ctrl_data,
            "objectiveMechanism": obj_mech_data,
            "controlProjections": control_projections,
            "monitorProjections": monitor_projections,
        }

    # Serialize learning components if present
    learning_info = None
    try:
        learning_comps = getattr(comp, 'learning_components', None)
        if learning_comps:
            learning_mechs = []
            learning_projections = []

            for lcomp in learning_comps:
                if isinstance(lcomp, pnl.Mechanism):
                    mech_data = serialize_mechanism(lcomp)
                    mech_data["kind"] = "mechanism"
                    mech_data["roles"] = _get_node_roles(comp, lcomp)
                    if not mech_data["roles"]:
                        mech_data["roles"] = ["LEARNING"]
                    learning_mechs.append(mech_data)
                elif isinstance(lcomp, pnl.Projection):
                    sender_name = lcomp.sender.owner.name if lcomp.sender and lcomp.sender.owner else None
                    receiver_name = lcomp.receiver.owner.name if lcomp.receiver and lcomp.receiver.owner else None
                    if sender_name and receiver_name:
                        learning_projections.append({
                            "name": lcomp.name,
                            "type": type(lcomp).__name__,
                            "sender": {"mechanism": sender_name, "port": lcomp.sender.name if lcomp.sender else None},
                            "receiver": {"mechanism": receiver_name, "port": lcomp.receiver.name if lcomp.receiver else None},
                        })

            # #469: the learning projections themselves. Each ends on the
            # matrix of the projection it changes, not on a node, so the
            # composition doesn't list it; show_graph, with learning shown,
            # draws it from its learning mechanism to that projection's diamond.
            seen = {p["name"] for p in learning_projections}
            for proj in getattr(comp, "projections", []) or []:
                try:
                    matrix = proj.parameter_ports["matrix"]
                except Exception:
                    continue
                for lp in getattr(matrix, "mod_afferents", None) or []:
                    if not isinstance(lp, pnl.LearningProjection) or lp.name in seen:
                        continue
                    sender = getattr(lp, "sender", None)
                    owner = getattr(sender, "owner", None)
                    if owner is None:
                        continue
                    seen.add(lp.name)
                    learning_projections.append({
                        "name": lp.name,
                        "type": type(lp).__name__,
                        "sender": {"mechanism": owner.name, "port": sender.name},
                        "receiver": {"mechanism": proj.name, "port": matrix.name},
                    })

            if learning_mechs or learning_projections:
                learning_info = {
                    "mechanisms": learning_mechs,
                    "projections": learning_projections,
                }
    except Exception:
        pass

    # --- Serialize scheduling conditions ---
    scheduling = _serialize_gsc_conditions(comp)
    basic_conditions = _serialize_basic_conditions(comp)
    termination_conds = _serialize_termination_conditions(comp)
    scheduler_config = _serialize_scheduler_config(comp)

    # #763: learning pathways make a plain Composition trainable under Python.
    # Autodiff comps are learnable by construction, so this decides only the
    # non-autodiff case. Same computation as introspector.py's in-process
    # serializer; the matrix itself lives once, in execution_modes.py.
    try:
        has_learning = bool(getattr(comp, "learning_components", None))
    except Exception:
        has_learning = False

    from app.services.execution_modes import composition_execution_modes

    return {
        "varName": var_name,
        "name": comp.name,
        "kind": "composition",
        "compositionType": type(comp).__name__,
        "isAutodiff": is_autodiff,
        "hasLearning": has_learning,
        "executionModes": composition_execution_modes(
            is_autodiff=is_autodiff, has_learning=has_learning
        ),
        # #997: how this composition learns (autodiff / learning pathway /
        # not at all), which nodes take targets, and what each epoch reports.
        "learningProfile": _learning_profile(comp, is_autodiff),
        "flattened": flat or pytorch_applied,
        # #48: the compositions nested directly inside this one, by name. The
        # flat view inlines them out of `nodes`, so this is how the frontend
        # still knows the nesting (which composition is outermost, and whether
        # there is anything to flatten).
        "childCompositions": [
            n.name for n in comp.nodes if isinstance(n, pnl.Composition)
        ],
        "pytorchView": pytorch_applied,
        "nodes": nodes,
        "projections": projections,
        "inactiveProjections": inactive_projections,
        "cim": cim_info,
        "controller": controller_info,
        "learning": learning_info,
        "scheduling": scheduling,
        "basicConditions": basic_conditions,
        "terminationConditions": termination_conds,
        "schedulerConfig": scheduler_config,
        "line": line_map.get(var_name),
    }


def _operation_to_name(val):
    """Convert a graph_scheduler Operation value to a readable name.

    On Python 3.13+, Operation enum members degrade to functools.partial
    objects, so we reverse-lookup by matching the partial's function.
    """
    import functools
    if hasattr(val, 'name') and isinstance(val.name, str):
        return val.name  # Normal enum member

    if isinstance(val, functools.partial):
        try:
            from graph_scheduler.condition import Operation
            for name in ['KEEP', 'REPLACE', 'DISCARD', 'MERGE', 'UNION',
                         'INTERSECTION', 'DIFFERENCE', 'INVERSE_DIFFERENCE',
                         'SYMMETRIC_DIFFERENCE']:
                member = getattr(Operation, name, None)
                if member is not None and isinstance(member, functools.partial):
                    if member.func is val.func:
                        return name
        except ImportError:
            pass

    return str(val)


def _serialize_gsc_conditions(comp):
    """Extract GraphStructureConditions from a Composition's scheduler.

    Returns a list of GSCInfo-shaped dicts.
    """
    try:
        from graph_scheduler.condition import GraphStructureCondition  # noqa: F401
    except ImportError:
        return []

    scheduler = getattr(comp, 'scheduler', None)
    if scheduler is None:
        return []

    cond_set = getattr(scheduler, 'conditions', None)
    if cond_set is None:
        return []

    structural = getattr(cond_set, 'conditions_structural', {})
    if not structural:
        return []

    def _clean_name(name):
        return re.sub(r'-\d+$', '', name) if name else name

    gsc_list = []
    for owner_node, conditions in structural.items():
        owner_name = _clean_name(
            owner_node.name if hasattr(owner_node, 'name') else str(owner_node)
        )
        for idx, gsc in enumerate(conditions):
            gsc_type = type(gsc).__name__

            # Extract target nodes
            target_nodes = []
            if hasattr(gsc, 'nodes') and gsc.nodes:
                for n in gsc.nodes:
                    target_nodes.append(
                        _clean_name(n.name if hasattr(n, 'name') else str(n))
                    )

            # Extract operation params for _GSCWithOperations subclasses
            params = {}
            for attr in (
                'owner_senders', 'owner_receivers',
                'subject_senders', 'subject_receivers',
            ):
                val = getattr(gsc, attr, None)
                if val is not None:
                    if isinstance(val, dict):
                        params[attr] = {
                            (_clean_name(k.name) if hasattr(k, 'name') else str(k)):
                            _operation_to_name(v)
                            for k, v in val.items()
                        }
                    else:
                        params[attr] = _operation_to_name(val)

            for attr in (
                'reconnect_non_subject_receivers',
                'remove_new_self_referential_edges',
                'prune_cycles', 'ignore_conflicts',
            ):
                val = getattr(gsc, attr, None)
                if val is not None and isinstance(val, bool):
                    params[attr] = val

            gsc_list.append({
                "id": f"gsc_{owner_name}_{idx}",
                "type": gsc_type,
                "owner": owner_name,
                "nodes": target_nodes,
                "params": params,
            })

    return gsc_list


def _serialize_condition(cond):
    """Recursively serialize a Condition to a JSON-friendly dict.

    Handles composites (All/Any/Not) by recursing into child conditions.
    Node references are resolved to cleaned name strings.
    """
    def _clean_name(name):
        return re.sub(r'-\d+$', '', name) if name else name

    def _arg_to_json(arg):
        """Convert a condition argument to JSON-serializable form."""
        if hasattr(arg, 'name') and hasattr(arg, 'parameters'):
            # PsyNeuLink Component (Mechanism, Composition, etc.)
            return {"_node": _clean_name(arg.name)}
        if isinstance(arg, (int, float, bool, str)):
            return arg
        if isinstance(arg, (list, tuple)):
            return [_arg_to_json(a) for a in arg]
        # Check if it's a nested Condition
        try:
            from graph_scheduler.condition import ConditionBase
            if isinstance(arg, ConditionBase):
                return _serialize_condition(arg)
        except ImportError:
            pass
        return str(arg)

    cond_type = type(cond).__name__

    # Composite conditions: All/And, Any/Or, Not, NWhen
    if cond_type in ('All', 'Any', 'Not', 'NWhen', 'And', 'Or'):
        children = []
        for arg in (cond.args or []):
            children.append(_arg_to_json(arg))
        result = {"type": cond_type, "children": children}
        # NWhen has an 'n' parameter
        if cond_type == 'NWhen' and hasattr(cond, 'kwargs'):
            n = cond.kwargs.get('n')
            if n is not None:
                result["n"] = n
        return result

    # Regular conditions: extract args as readable values
    result = {"type": cond_type, "args": {}}

    # Map common condition arg patterns to readable keys
    args = cond.args or ()
    kwargs = cond.kwargs or {}

    # Most conditions have (dependency_node, n) or just (n,) patterns
    parsed_args = []
    for arg in args:
        parsed_args.append(_arg_to_json(arg))

    if parsed_args:
        result["args"]["positional"] = parsed_args

    for k, v in kwargs.items():
        if k in ('_owner',):
            continue
        result["args"][k] = _arg_to_json(v)

    # Clean up empty args
    if not result["args"]:
        del result["args"]

    return result


def _serialize_basic_conditions(comp):
    """Extract basic (non-graph-structure) conditions from the scheduler.

    Returns a list of {owner, condition} dicts.
    """
    scheduler = getattr(comp, 'scheduler', None)
    if scheduler is None:
        return []

    cond_set = getattr(scheduler, 'conditions', None)
    if cond_set is None:
        return []

    basic = getattr(cond_set, 'conditions_basic', {})
    if not basic:
        return []

    def _clean_name(name):
        return re.sub(r'-\d+$', '', name) if name else name

    result = []
    for node, cond in basic.items():
        node_name = _clean_name(
            node.name if hasattr(node, 'name') else str(node)
        )
        result.append({
            "owner": node_name,
            "condition": _serialize_condition(cond),
        })
    return result


def _serialize_termination_conditions(comp):
    """Extract termination conditions from the scheduler.

    Returns a dict of {timeScale: condition}.
    """
    scheduler = getattr(comp, 'scheduler', None)
    if scheduler is None:
        return {}

    term_conds = getattr(scheduler, 'termination_conds', None)
    if not term_conds:
        return {}

    result = {}
    for time_scale, cond in term_conds.items():
        key = time_scale.name if hasattr(time_scale, 'name') else str(time_scale)
        result[key] = _serialize_condition(cond)
    return result


def _serialize_scheduler_config(comp):
    """Extract scheduler configuration metadata."""
    scheduler = getattr(comp, 'scheduler', None)
    if scheduler is None:
        return {}

    result = {}

    mode = getattr(scheduler, 'mode', None)
    if mode is not None:
        result["mode"] = mode.name if hasattr(mode, 'name') else str(mode)

    # Consideration queue: the actual execution order
    cq = getattr(scheduler, 'consideration_queue', None)
    if cq:
        def _clean_name(name):
            return re.sub(r'-\d+$', '', name) if name else name
        # Each step is a set: sorted, so two builds of a model describe it
        # alike (#476; the order a set comes out in varies between builds).
        result["considerationQueue"] = [
            sorted(_clean_name(n.name) if hasattr(n, 'name') else str(n) for n in step)
            for step in cq
        ]

    return result


def _get_constructor_kwargs(cls):
    """Get the set of parameter names accepted by a class's __init__."""
    import inspect
    try:
        sig = inspect.signature(cls.__init__)
        skip = {'self', 'kwargs', 'params', 'owner', 'prefs', 'default_variable'}
        return {
            name for name, p in sig.parameters.items()
            if name not in skip and p.kind != inspect.Parameter.VAR_KEYWORD
        }
    except (ValueError, TypeError):
        return set()


def _get_class_default(cls, param_name):
    """Get the class-level default for a parameter (not the instance default)."""
    try:
        class_param = getattr(cls.Parameters, param_name, None)
        if class_param is not None and hasattr(class_param, 'default_value'):
            return to_json(class_param.default_value)
        # A Parameter declared as a plain value (RecurrentTransferMechanism's
        # ``enable_learning = False``) has that value as its default (#1385).
        if isinstance(class_param, (bool, int, float, str)):
            return to_json(class_param)
    except Exception:
        pass
    return None


def _values_equal(a, b):
    """Compare two values for equality, handling numpy arrays."""
    try:
        if a is None and b is None:
            return True
        if a is None or b is None:
            return False
        if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
            return list(a) == list(b)
        return a == b
    except Exception:
        return False


_FUNCTION_INTERMEDIATE_BASES = {
    "Function", "Function_Base", "TransferFunction",
    "DeterministicTransferFunction", "CombinationFunction",
    "TransformFunction", "SelectionFunction", "DistributionFunction",
    "ObjectiveFunction", "OptimizationFunction", "LearningFunction",
    "StatefulFunction", "IntegratorFunction", "MemoryFunction",
    "TimerFunction", "FitFunction",
}


# Mechanisms whose `function` slot accepts functions spanning more than one
# family, so the MRO-sibling walk gives the wrong list (it both omits the
# cross-family options and includes invalid same-family siblings). For these,
# the listed names replace the sibling walk entirely. Mirrors PNL's own
# validation set (e.g. DDM._validate_params accepts exactly these two).
_MECH_FUNCTION_ALLOWLIST = {
    "DDM": ["DriftDiffusionAnalytical", "DriftDiffusionIntegrator"],
}


def _valid_function_types(mech, func_instance):
    """Function class names to offer for `mech`'s function dropdown."""
    allow = _MECH_FUNCTION_ALLOWLIST.get(type(mech).__name__)
    if allow is not None:
        return sorted(allow)
    return _get_valid_function_classes(func_instance)


def _get_valid_function_classes(func_instance):
    """Return concrete sibling function class names for the given function instance.

    Walks the MRO to find the family base (e.g. TransferFunction for a Linear
    instance), then enumerates instantiable subclasses of that base. Intermediate
    bases (TransferFunction, DeterministicTransferFunction, etc.) are filtered
    out, but the currently-selected class is always included so the dropdown
    can show the present value even if it lives at an intermediate level.
    """
    import inspect

    cls = type(func_instance)
    family_base = None
    for ancestor in cls.__mro__:
        name = ancestor.__name__
        if name in ("Function_Base", "Function", "Component", "object"):
            break
        if name.endswith("Function"):
            family_base = ancestor
    if family_base is None:
        return [cls.__name__]

    def collect(c, out):
        for sub in c.__subclasses__():
            collect(sub, out)
            out.add(sub)

    candidates = {family_base}
    collect(family_base, candidates)

    result = set()
    for c in candidates:
        if inspect.isabstract(c):
            continue
        if c.__name__ in _FUNCTION_INTERMEDIATE_BASES and c is not cls:
            continue
        result.add(c.__name__)

    return sorted(result)


def _serialize_params(instance, skip_set, context_label):
    """Serialize parameters with rich metadata.

    Returns a dict of param_name -> {value, default, isDefault, editable, source}.
    """
    cls = type(instance)
    constructor_kwargs = _get_constructor_kwargs(cls)
    result = {}

    for param_name in instance.parameters.names():
        if param_name in skip_set:
            continue
        try:
            param_obj = getattr(instance.parameters, param_name)
            val = param_obj.get()
            json_val = to_json(val)
            if json_val is None:
                continue

            is_internal = getattr(param_obj, 'pnl_internal', False)
            is_constructor = param_name in constructor_kwargs
            class_default = _get_class_default(cls, param_name)
            is_default = _values_equal(json_val, class_default)

            result[param_name] = {
                "value": json_val,
                "default": class_default,
                "isDefault": is_default,
                "editable": is_constructor and not is_internal,
                "source": context_label if is_constructor else "inherited",
            }
        except Exception:
            pass

    return result


def _port_entry(p):
    """Serialize one port's display metadata.

    Includes #11's optional ``element_names`` when the port has them set
    via PsyNeuLink's model-intrinsic API (Layer 1). Omitted from the
    output when null so the frontend's resolver only fast-paths
    through model-side labels when they actually exist.
    """
    entry = {
        "name": p.name,
        "shape": list(p.defaults.value.shape) if hasattr(p.defaults.value, "shape") else [],
    }
    element_names = getattr(p, "element_names", None)
    if element_names:
        entry["element_names"] = list(element_names)
    return entry


def _apply_constructed_learning_flag(mech, params):
    """Show ``enable_learning`` as the mechanism was built, not as PsyNeuLink's
    never-updated Parameter reads (#1385; see ``constructed_learning_flag``)."""
    entry = params.get("enable_learning")
    if not isinstance(entry, dict):
        return
    try:
        from app.services.pathway_learning import constructed_learning_flag
    except Exception:
        return
    built = constructed_learning_flag(mech)
    if built is None:
        return
    entry["value"] = built
    entry["isDefault"] = _values_equal(built, entry.get("default"))


def serialize_mechanism(mech):
    input_ports = [_port_entry(p) for p in mech.input_ports]
    output_ports = [_port_entry(p) for p in mech.output_ports]
    parameter_ports = []
    if hasattr(mech, "parameter_ports") and mech.parameter_ports is not None:
        for p in mech.parameter_ports:
            try:
                shape = list(p.defaults.value.shape) if hasattr(p.defaults.value, "shape") else []
            except Exception:
                shape = []
            parameter_ports.append({"name": p.name, "shape": shape})

    mech_type = type(mech).__name__
    params = _serialize_params(mech, _SKIP_MECH_PARAMS, mech_type)
    _apply_constructed_learning_flag(mech, params)

    func_info = None
    if hasattr(mech, "function") and mech.function is not None:
        func = mech.function
        func_type = type(func).__name__
        func_params = _serialize_params(func, _SKIP_FUNC_PARAMS, func_type)
        func_info = {
            "type": func_type,
            "params": func_params,
            "validTypes": _valid_function_types(mech, func),
        }

    result = {
        "name": mech.name,
        "type": mech_type,
        "inputPorts": input_ports,
        "outputPorts": output_ports,
        "parameterPorts": parameter_ports,
        "params": params,
        "function": func_info,
    }
    _add_labels_dicts(mech, result)
    return result


def _add_labels_dicts(mech, result):
    """Add PsyNeuLink's input/output labels, per port, when the node has any (#459).

    ``input_labels_dict`` / ``output_labels_dict`` stay out of ``params``: they
    are shown in their own Inspector sections, in the per-port form built by
    ``app.services.value_labels``.
    """
    try:
        from app.services.value_labels import labels_dicts
    except Exception:
        return
    found = labels_dicts(mech)
    if found:
        result["labelsDicts"] = found


def _introspect_kept(params):
    """Introspection, answered from the kept answer when the model's content
    and the request are unchanged: a switch back to a model is instant (#468)."""
    return _built_model_cache().introspect(params, task_introspect)


def _show_graph_kept(params):
    """show_graph, whose build (the same as a run's) a first run can reuse
    (#476)."""
    return _built_model_cache().shared_build(params, task_show_graph)


def _built_model_cache():
    """The kept-build cache (#468), from the package or, when this file runs
    as a script, from its sibling module."""
    try:
        from app.services import built_model_cache
    except ModuleNotFoundError:
        import built_model_cache  # script context: sibling module
    return built_model_cache


def _handle_one_task(payload_str: str) -> str:
    """Parse a JSON task, execute it, return the JSON result string."""
    TASKS = {
        "introspect": _introspect_kept,
        "run": task_run,
        "learn": task_learn,
        "weights_shapes": task_weights_shapes,
        "get_input_nodes": task_get_input_nodes,
        "show_graph": _show_graph_kept,
        "export_mdf": task_export_mdf,
        "mdf_gaps": task_mdf_gaps,
        "connection_options": task_connection_options,
        "connection_targets": task_connection_targets,
        "palette_check": task_palette_check,
    }

    try:
        payload = json.loads(payload_str)
    except json.JSONDecodeError as e:
        return json.dumps({"error": f"Invalid JSON: {e}"}, default=str)

    task = payload.get("task")
    params = payload.get("params", {})

    # A task the server sent to be sandboxed (#311) runs only in a process
    # that applied that very policy: a worker started under another, or
    # none, refuses it rather than run it unsandboxed.
    # A pool worker on macOS applies the task's own policy when the task
    # comes (Seatbelt binds the whole process, threads and all), before
    # anything of the model's is read (#311).
    if payload.get("os_sandbox") and _os_sandbox.applied() is None and sys.platform == "darwin":
        try:
            _os_sandbox.apply(payload["os_sandbox"])
        except _os_sandbox.SandboxUnavailable as e:
            return json.dumps({"error": f"The model sandbox couldn't be applied, so nothing was run: {e}",
                               "os_sandbox_refused": True})
    required = payload.get("os_sandbox_key")
    if required and (_os_sandbox.applied() or {}).get("key") != required:
        return json.dumps({"error": "This task must run under the model sandbox, and this process isn't under "
                                    "its policy; nothing was run.", "os_sandbox_refused": True})

    # The run's memory, processor-time and process limits, before any model
    # code runs (#179, B3). Never fails the task: the server watches too.
    _os_sandbox.apply_run_limits(payload.get("run_limits"))

    handler = TASKS.get(task)
    if task == "__refused__":
        return json.dumps({"error": "The model sandbox couldn't be applied, so nothing was run: "
                                    f"{payload.get('os_sandbox_error')}", "os_sandbox_refused": True})
    if handler is None:
        result = {"error": f"Unknown task: {task}"}
    else:
        # Record warnings as objects rather than letting them go to stderr.
        # On the warm-worker path stderr is drained to a log with no task
        # boundaries, so a successful run had no way to report what it warned
        # about at all. Capturing here keeps the category, file and line, which
        # is what lets the UI point at the offending line (#1101).
        import warnings as _warnings

        with _warnings.catch_warnings(record=True) as caught:
            _warnings.simplefilter("always")
            try:
                # Clean up previous user module to avoid stale state
                for mod_name in list(sys.modules.keys()):
                    if mod_name.startswith("user_model"):
                        del sys.modules[mod_name]
                # The review state as it is now, for this task's imports (#179);
                # a tracked file cached by an earlier task is dropped here. The
                # guard's own state is put back first, so nothing an earlier
                # model set on it carries over to this one (#187).
                _guard.reset_for_task()
                _guard.refresh(payload.get("review_state"), payload.get("exempt_roots"), payload.get("settings_files"))
                result = handler(params)
            except _guard.UnreviewedImport as e:
                result = {"error": str(e), "unreviewed_import": e.path, "unreviewed_state": e.state_unreadable}
            except Exception as e:
                result = {
                    "error": exception_text(e, params.get("file_path")),
                    "errorDetails": error_details.describe(e, params.get("file_path"), task),
                }
                # Nothing kept from before a raise is used again (#634): a
                # build or run that raised may have left it half-made.
                try:
                    _built_model_cache().clear()
                except Exception:
                    pass
            finally:
                # The model's folder is on the import path for its own task
                # only; the next task's model must not find its helpers (#494).
                model_folder.leave_current()

        if isinstance(result, dict) and caught:
            # Serialise only. Deciding which of these are worth showing needs
            # app.services.model_warnings, and this file also runs as a script
            # in a subprocess where `app` does not resolve — routing the work
            # through that import would silently produce nothing, which is
            # exactly how the show_graph suppression failed in #1090. The route
            # classifies these in the backend process, where the import works.
            result["captured_warnings"] = [
                {
                    "category": getattr(w.category, "__name__", "Warning"),
                    "message": str(w.message),
                    "filename": w.filename or "",
                    "lineno": int(w.lineno or 0),
                }
                for w in caught
            ]

    if isinstance(result, dict):
        # The proof the server checks: the policy this process applied (#311).
        result["os_sandbox_applied"] = (_os_sandbox.applied() or {}).get("key")
    return json.dumps(result, default=str)


def _guard_was_replaced() -> bool:
    """True when a model replaced part of the guard (its functions, the
    loader wrapper) during the task just run (#187)."""
    try:
        return _guard.fingerprint() != _GUARD_FINGERPRINT
    except BaseException:
        return True


def _install_orphan_watchdog(interval: float = 1.0, use_signal_timer: bool = False) -> None:
    """Exit if the parent backend process dies, so a stuck/spinning worker can't
    linger as an orphan burning 100% CPU (#864).

    The task loop only notices a dead parent when it returns to read stdin — a
    runaway introspection that spins never does, so the worker gets reparented
    (``getppid()`` -> 1) and keeps a core pinned indefinitely. macOS has no
    ``PR_SET_PDEATHSIG``, so we watch ``getppid()`` two complementary ways:

      * a daemon thread (always) — catches idle workers and spins inside C
        extensions (numpy/torch) that release the GIL;
      * a ``SIGALRM`` interval timer (``use_signal_timer``) — catches pure-Python
        spins (``while True``), where the GIL-holding main thread never yields to
        the thread but the interpreter still services signals at eval-loop
        breakpoints.

    ``use_signal_timer`` is opt-in and only enabled for the **persistent**
    introspection worker, where pure-Python ``while True`` spins were the actual
    #864 concern. It must NOT be armed in the one-shot job workers
    (``jobs.py``): those run long PsyNeuLink/torch training where the periodic
    SIGALRM — left at ``SIG_DFL`` by the training path when the main-thread
    handler can't service it in time — terminates the worker mid-run with exit
    -14 (#870 regression). Job workers are short-lived and parent-driven, so the
    daemon-thread ``getppid()`` watch already covers them.

    Either firing calls ``os._exit()`` immediately: as an orphan a clean
    shutdown is impossible and could itself hang.
    """
    import os
    import signal
    import threading
    import time as _time

    original_ppid = os.getppid()

    def _orphaned() -> bool:
        # Parent gone -> reparented (pid changes; 1 on macOS/Linux).
        return os.getppid() != original_ppid

    def _thread_watch() -> None:
        while True:
            _time.sleep(interval)
            if _orphaned():
                os._exit(1)

    threading.Thread(target=_thread_watch, daemon=True, name="orphan-watchdog").start()

    # SIGALRM path — main thread only; opt-in (persistent worker) so it can't
    # kill long-running one-shot job workers (#870). No-op without SIGALRM.
    if use_signal_timer and hasattr(signal, "SIGALRM") and hasattr(signal, "setitimer"):
        def _on_alarm(_signum, _frame):
            if _orphaned():
                os._exit(1)

        try:
            signal.signal(signal.SIGALRM, _on_alarm)
            signal.setitimer(signal.ITIMER_REAL, interval, interval)
        except (ValueError, OSError):
            # setitimer/signal only work on the main thread; the daemon thread
            # still covers us if we were somehow started off it.
            pass


def _run_persistent():
    """Persistent mode: import PsyNeuLink once, then loop handling tasks.

    Protocol:
    1. Print "###READY###" when PsyNeuLink is imported and ready
    2. Read one JSON line from stdin per task
    3. Print "###PSYNEUVIEW_RESULT###" marker, then JSON result on next line
    4. Repeat until stdin closes
    """
    import time
    t0 = time.time()

    # Pre-import PsyNeuLink (the expensive part)
    import psyneulink as pnl  # noqa: F401
    elapsed = time.time() - t0
    sys.stderr.write(f"[perf] persistent worker: PNL import {elapsed:.2f}s\n")

    # Signal ready
    print("###READY###", flush=True)

    # Task loop
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue

        result_str = _handle_one_task(line)
        print(RESULT_MARKER, flush=True)
        print(result_str, flush=True)
        if _os_sandbox.applied() is not None:
            # After answering, so the server never waits on a survivor
            # (#311, V3): the task's orphans, adopted here, are ended.
            _os_sandbox.end_own_children(time_limit=1.0)
        if _guard_was_replaced():
            # The next task starts in a fresh worker, with a guard nobody
            # has touched; the server restarts a worker that has exited.
            sys.stderr.write("[guard] the import guard was changed by a model; restarting the worker\n")
            sys.stderr.flush()
            _os._exit(0)


def _read_line_unbuffered(fd: int) -> str | None:
    """One line from ``fd`` a byte at a time, so nothing after the newline is
    taken from the pipe (the fork server's parent must never read past its
    own command into the task meant for its child). None at end of input."""
    import os
    data = bytearray()
    while True:
        b = os.read(fd, 1)
        if not b:
            return None if not data else data.decode("utf-8", "replace")
        if b == b"\n":
            return data.decode("utf-8", "replace")
        data += b


def _control_fd() -> int | None:
    """The fd the server gave the fork server for its own messages."""
    for i, arg in enumerate(sys.argv):
        if arg == "--control-fd" and i + 1 < len(sys.argv):
            try:
                return int(sys.argv[i + 1])
            except ValueError:
                return None
    return None


def _say(fd: int, line: str) -> None:
    """A control message to the server, on the control pipe only. Nothing a
    child writes ever reaches this pipe."""
    import os
    data = (line + "\n").encode()
    while data:
        data = data[os.write(fd, data):]


def _run_fork_server():
    """Fork-server mode (#187): a clean parent that runs no model code.

    The parent imports PsyNeuLink and the guard, signals ready, and then
    reads only ``FORK <token>`` lines from the server. For each it makes a
    new pipe, forks a child whose output goes only to that pipe, and copies
    the child's output to the server's output pipe while the child runs.
    Its own messages (ready, the child's pid, the child's end) go on a
    separate control pipe the server gave it, which no child holds, so
    nothing a child or a process it started writes can be read as one. Once
    the child has exited, the parent copies for a fixed short time at most,
    however much is still coming, then closes the child's pipe and ends the
    child's process group. The child reads its task (the parent never reads
    it), runs it, and answers with the token, which the server checks. A
    process the model started that left the process group (``setsid``, a
    double fork) can outlive the task; containing it needs the operating
    system's sandbox (#311).
    """
    import os
    import signal

    fresh = _children_start_fresh()
    if not fresh:
        import psyneulink as pnl  # noqa: F401  (the expensive part, once)
    import shutil
    import time as _time

    # What a task left running is ended when it finishes (#311): on Linux
    # this parent adopts its children's orphans, whatever session they
    # moved to; on macOS they are found by being sandboxed and running one
    # of the only programs a task may start.
    _os_sandbox.become_subreaper()
    programs = [os.path.realpath(sys.executable), sys.base_prefix]
    programs += [shutil.which(n) for n in ("dot", "neato", "fdp", "sfdp", "circo", "twopi") if shutil.which(n)]

    control = _control_fd()
    if control is None:
        sys.stderr.write("[fork server] no control pipe given\n")
        os._exit(2)
    _say(control, "###READY###")
    stdin_fd = sys.stdin.fileno()
    while True:
        command = _read_line_unbuffered(stdin_fd)
        if command is None:
            os._exit(0)
        parts = command.split()
        if not parts or parts[0] != "FORK":
            continue  # nothing but FORK is ever acted on here
        token = parts[1] if len(parts) > 1 and parts[1].isalnum() else ""
        read_end, write_end = os.pipe()
        started = _time.time()
        if fresh:
            try:
                pid = _spawn_fresh_child(write_end, read_end, control, token)
            except OSError as e:
                # The server sees this parent end, and counts a failure.
                sys.stderr.write(f"[fork server] couldn't start a fresh child: {e}\n")
                os._exit(3)
        else:
            pid = os.fork()
            if pid == 0:
                os.close(read_end)
                os.close(control)  # the child never holds the control pipe
                _run_forked_child(stdin_fd, write_end, token)
        os.close(write_end)
        try:
            os.setpgid(pid, pid)
        except OSError:
            pass  # the child has done it already
        _say(control, f"###PSYNEUVIEW_CHILD### {pid}")
        status = _relay_child_output(pid, read_end)
        try:
            os.killpg(pid, signal.SIGKILL)
        except OSError:
            pass
        try:
            # Bounded, since the next task waits for this parent; what's still
            # there after is ended by the server's own sweep.
            _os_sandbox.end_own_children(time_limit=1.0)
        except Exception:  # noqa: BLE001 - never stop serving tasks over it
            pass
        _say(control, f"###PSYNEUVIEW_CHILD_DONE### {status}")


#: How long the parent goes on copying a child's output after the child has
#: exited (what it wrote just before), whatever else is still arriving.
RELAY_GRACE = 0.2


def _apply_task_sandbox(payload: str) -> str:
    """Apply the sandbox policy the task carries (#311), before anything of
    the model's is read. Each child applies its own, generated for its
    task: the files nobody approved as they are now, and its own folder.
    Returns the payload to run, or a refusal if the policy can't be applied."""
    try:
        policy = json.loads(payload).get("os_sandbox")
    except (ValueError, AttributeError):
        return payload
    if not policy:
        return payload
    try:
        _os_sandbox.apply(policy)
    except _os_sandbox.SandboxUnavailable as e:
        return json.dumps({"task": "__refused__", "os_sandbox_error": str(e)})
    return payload


def _relay_child_output(pid: int, read_end: int) -> int:
    """Copy the child's output to the server while the child runs, and for
    ``RELAY_GRACE`` seconds after it exits, however much is still coming;
    then close the pipe, so whatever the child left running can't keep the
    parent copying or write to the server through it. Returns the child's
    exit status."""
    import os
    import select
    import time as _time

    status = None
    stop_at = None
    out = sys.stdout.fileno()
    while True:
        if status is None:
            done, raw = os.waitpid(pid, os.WNOHANG)
            if done:
                status = raw
                stop_at = _time.monotonic() + RELAY_GRACE
        elif _time.monotonic() > stop_at:
            break
        ready, _, _ = select.select([read_end], [], [], 0.05)
        if not ready:
            continue
        data = os.read(read_end, 65536)
        if not data:
            break  # every writer has closed it; the child's exit is waited for below
        view = memoryview(data)
        while view:
            view = view[os.write(out, view):]
    os.close(read_end)
    if status is None:
        try:
            _, status = os.waitpid(pid, 0)
        except ChildProcessError:
            status = -1
    return status


def _children_start_fresh() -> bool:
    """Whether the fork server starts each child as a new interpreter
    rather than a copy of itself (#458).

    macOS doesn't support running library code in a forked child that
    hasn't started a new program: the Objective-C runtime aborts a child
    that sets up a class the parent hadn't (PyTorch's MPS device does, on
    a model's first backward pass), and libomp's fork handler can abort
    too. A parent that has imported PsyNeuLink has loaded both, and some
    of its imports (grpc) start threads, after which macOS treats every
    fork child as unsafe. The crash shows as "Python quit unexpectedly".
    So on macOS each child is a new interpreter, started by
    ``posix_spawn`` (no fork runs at all), that imports PsyNeuLink itself:
    slower per task, which is why the server uses the pool of fresh workers
    on macOS unless the fork server is asked for by name. Linux forks.
    """
    return sys.platform == "darwin"


def _spawn_fresh_child(write_end: int, read_end: int, control: int, token: str) -> int:
    """A new interpreter for one task (#458): its output is ``write_end``,
    its input the parent's (where its task comes next), it leads its own
    process group and holds neither the control pipe nor the reading end.
    It inherits the parent's environment, the allow-listed one (#179 B2)."""
    import os
    actions = [(os.POSIX_SPAWN_DUP2, write_end, sys.stdout.fileno()),
               (os.POSIX_SPAWN_CLOSE, read_end),
               (os.POSIX_SPAWN_CLOSE, control)]
    return os.posix_spawn(sys.executable, [sys.executable, os.path.abspath(__file__), "--fork-child", token],
                          dict(os.environ), file_actions=actions, setpgroup=0)


def _run_fresh_child(token: str):
    """A child the fork server started as a new interpreter (#458): import
    PsyNeuLink, as a forked child has it already, then run the task as one
    does. Its output is already its own pipe, and it leads its own group."""
    try:
        import psyneulink  # noqa: F401
    except Exception:
        pass  # the task reports it
    _run_forked_child(sys.stdin.fileno(), None, token)


def _run_forked_child(stdin_fd: int, write_end: int | None, token: str):
    import os
    try:
        if write_end is not None:
            os.setpgrp()
            # This child's output is its own pipe, never the server's.
            os.dup2(write_end, sys.stdout.fileno())
            os.close(write_end)
        payload = _apply_task_sandbox(_read_line_unbuffered(stdin_fd) or "")
        # After the sandbox, so the watchdog's thread is inside it too.
        _install_orphan_watchdog(use_signal_timer=False)
        # Nothing the model starts can read the next task from the parent's
        # input: the child's own input is closed before the task runs.
        devnull = os.open(os.devnull, os.O_RDONLY)
        os.dup2(devnull, stdin_fd)
        os.close(devnull)
        result_str = _handle_one_task(payload)
        print(f"{RESULT_MARKER} {token}", flush=True)
        print(result_str, flush=True)
    except BaseException:
        pass
    finally:
        try:
            sys.stdout.flush()
        except Exception:
            pass
        os._exit(0)


def _learning_profile(comp, is_autodiff):
    """The Learn tab's per-composition profile (#997); never fails a load."""
    try:
        from app.services.pathway_learning import learning_profile

        return learning_profile(comp, is_autodiff=is_autodiff)
    except Exception:
        return None


def _run_oneshot():
    """One-shot mode (original behavior): read one task, execute, exit."""
    import os

    # Nothing outlives this process, so there is nothing to keep (#468): a
    # job's Learn, and the cold fallback, build as they always have.
    os.environ["PSYNEUVIEW_BUILT_MODEL_CACHE"] = "0"
    os.environ["PSYNEUVIEW_INTROSPECT_CACHE"] = "0"
    # PsyNeuLink first, as the persistent worker does: the import guard's
    # audit hook is added when the task finds something tracked, and
    # PsyNeuLink's own import, a library's, needn't pass through it (#187).
    try:
        import psyneulink  # noqa: F401
    except Exception:
        pass  # the task reports it
    payload = sys.stdin.read()
    result_str = _handle_one_task(payload)
    print(RESULT_MARKER)
    print(result_str, flush=True)
    if _os_sandbox.applied() is not None:
        # After answering (#311, V3): the task's orphans, adopted here, are ended.
        _os_sandbox.end_own_children(time_limit=1.0)


def _arm_real_home_guard():
    """In an e2e run, refuse writes under the developer's real home (#738).
    Loaded by path, like the OS sandbox: ``app`` doesn't resolve here. Does
    nothing unless the harness set PSYNEUVIEW_TEST_FORBIDDEN_WRITES."""
    import os
    if not os.environ.get("PSYNEUVIEW_TEST_FORBIDDEN_WRITES"):
        return
    spec = importlib.util.spec_from_file_location(
        "psyneuview_real_home_guard", os.path.join(os.path.dirname(os.path.abspath(__file__)), "real_home_guard.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.install()


if __name__ == "__main__":
    _arm_real_home_guard()
    persistent = "--persistent" in sys.argv
    fork_server = "--fork-server" in sys.argv
    fresh_child = "--fork-child" in sys.argv
    # Die if orphaned (#864) — installed before any task work so even a spin
    # during the first task can't outlive the parent. The SIGALRM half is armed
    # only for the persistent introspection worker (where pure-Python `while
    # True` spins are the concern); one-shot job workers run long training that a
    # stray SIGALRM would kill (#870), and the daemon-thread watch covers them.
    # The fork server's parent starts no thread of its own (on Linux, where
    # it forks, #458); it notices the server has gone when its input ends,
    # and each child watches for its own parent.
    # A fresh child of the fork server (#458) installs its own, inside its
    # sandbox, as a forked child does.
    if not fork_server and not fresh_child:
        _install_orphan_watchdog(use_signal_timer=persistent)
    # Running as the worker, where model code runs: a tracked, unapproved
    # file is also refused when it is opened, compiled, executed, handed to a
    # new process, renamed or linked (#187). Not when a test imports this file.
    _guard.install_audit_hook(everywhere=True)
    _GUARD_FINGERPRINT = _guard.fingerprint()
    # The worker never writes compiled files: while something is tracked the
    # guard refuses writes under the app's code and the installed packages,
    # and a model mustn't be able to pass a forged one off as Python's own.
    sys.dont_write_bytecode = True
    if fork_server:
        _run_fork_server()
    elif fresh_child:
        _token_at = sys.argv.index("--fork-child") + 1
        _run_fresh_child(sys.argv[_token_at] if _token_at < len(sys.argv) else "")
    elif persistent:
        _run_persistent()
    else:
        _run_oneshot()

