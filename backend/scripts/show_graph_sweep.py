#!/usr/bin/env python3
"""Every show_graph option on every model: a sweep to run before a release (#773).

Asks for the show_graph tab's picture of every composition in every model,
through the same task the tab uses (``sandbox_worker``'s ``show_graph``, which
reloads the model each time), with

- no option, each option alone, every pair, and all of them;
- then no option again, and each option again after the others have been on:
  the picture must be exactly what it was.

Each picture is checked: it must be drawn and be well-formed; an option alone
must change it, unless the answer says why it doesn't; and the options that
only write more in the boxes must not add or lose any. Nothing is
written to the models (each is copied to a temporary folder first) or to the
real home folder (each model gets its own process, with a temporary home).

    backend/.venv/bin/python backend/scripts/show_graph_sweep.py --out sweep.json
    ... --models DIR [DIR ...]    other folders or files than the bundled ones
    ... --only stroop             just the models whose name contains this
    ... --quick                   no pairs

Run it with the Python of the install to test: that decides the PsyNeuLink.
Exits 1 when a picture failed or didn't come back the same. It takes minutes
(an EGO model is reloaded for each picture), so it isn't in CI;
``tests/test_show_graph_options.py`` covers each cause found, there.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import itertools
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
BUNDLED = [BACKEND / "reference_models", BACKEND / "demos"]
OPTIONS = ["show_cim", "show_controller", "show_learning", "show_node_structure",
           "show_types", "show_dimensions", "show_projection_labels", "show_pytorch"]
# These write more in the picture; the boxes in it stay the same ones.
WRITES_ONLY = {"show_node_structure", "show_types", "show_dimensions", "show_projection_labels"}
MARK = "###SWEEP### "


def combinations(quick: bool, autodiff: bool) -> list[tuple[str, ...]]:
    """What to ask for, in order. The repeats at the end are the on-and-off check."""
    names = [o for o in OPTIONS if autodiff or o != "show_pytorch"]
    singles = [(o,) for o in names]
    pairs = [] if quick else list(itertools.combinations(names, 2))
    return [(), *singles, *pairs, tuple(names), (), *reversed(singles), ()]


def label(combo) -> str:
    return "+".join(o.removeprefix("show_") for o in combo) or "none"


def nested_names(comp: dict) -> list[str]:
    """The compositions nested in an opened one, at any depth."""
    inner = [n for n in comp.get("nodes") or [] if n.get("kind") == "composition"]
    return [x for n in inner for x in (n["name"], *nested_names(n))]


def sweep_one(path: str, quick: bool) -> None:
    """One model, in this process. A line of JSON per picture."""
    sys.path.insert(0, str(BACKEND))
    from app.services import sandbox_worker as worker

    def ask(task, **params):
        payload = {"task": task, "params": {"file_path": path, **params}}
        return json.loads(worker._handle_one_task(json.dumps(payload)))

    def say(**row):
        print(MARK + json.dumps(row), file=sys.__stdout__, flush=True)

    opened = ask("introspect")
    comps = opened.get("compositions") or []
    if not comps:
        say(open_error=opened.get("error") or "no composition")
        return
    # The nested ones too, as the tab shows one that is entered on the canvas.
    names = {c["name"] for c in comps}
    comps += [{"name": n, "compositionType": "nested", "isAutodiff": None}
              for n in dict.fromkeys(n for c in comps for n in nested_names(c)) if n not in names]
    for comp in comps:
        autodiff = comp.get("isAutodiff") is not False  # PyTorch View is dropped for any other
        seen: dict[tuple, str] = {}
        boxes_in: dict[tuple, int] = {}
        for combo in combinations(quick, autodiff):
            # As the tab sends it: every option, true or false.
            options = {o: o in combo for o in OPTIONS if autodiff or o != "show_pytorch"}
            t0 = time.perf_counter()
            answer = ask("show_graph", composition_name=comp["name"], options=options, format="svg")
            row = {"composition": comp["name"], "type": comp.get("compositionType"), "autodiff": autodiff,
                   "options": label(combo), "seconds": round(time.perf_counter() - t0, 2)}
            if "svg" in answer:
                digest = hashlib.sha256(answer["svg"].encode()).hexdigest()[:16]
                said = {x["option"] for x in answer.get("leftOff") or []} | set(answer.get("cannotApply") or {})
                if len(combo) == 1 and seen.get(()) == digest and not said & set(combo):
                    row["error"] = "does nothing, without saying so"
                try:
                    boxes = [e for e in ET.fromstring(answer["svg"]).iter()
                             if e.tag.endswith("}g") and e.get("class") == "node"]
                    row["nodes"] = boxes_in[combo] = len(boxes)
                    without = boxes_in.get(tuple(o for o in combo if o not in WRITES_ONLY), len(boxes))
                    if without != len(boxes):
                        row["error"] = f"{len(boxes)} boxes, and {without} without the options that only write in them"
                except ET.ParseError as e:
                    row["error"] = f"not well-formed: {e}"
                row["picture"] = digest
                row["same_as_before"] = seen.setdefault(combo, digest) == digest
            else:
                row["error"] = answer.get("error") or "no picture and no error"
                if answer.get("errorDetails"):
                    row["traceback"] = answer["errorDetails"].get("traceback")
            row["left_off"] = answer.get("leftOff") or []
            row["cannot_apply"] = answer.get("cannotApply") or {}
            say(**row)


def run_one(path: Path, args) -> dict:
    """One model in its own process, with its own home and its own copy."""
    with tempfile.TemporaryDirectory(prefix="show-graph-sweep-") as tmp:
        home = Path(tmp) / "home"
        home.mkdir()
        # The whole folder: a model may import a helper beside it.
        folder = Path(tmp) / "models"
        shutil.copytree(path.parent, folder, ignore=shutil.ignore_patterns("__pycache__", "results", "upstream"))
        env = {**os.environ, "HOME": str(home), "PSYNEUVIEW_CONFIG_FILE": str(home / "prefs.json"),
               "PYTHONDONTWRITEBYTECODE": "1", "PYTHONPATH": str(BACKEND), "MPLBACKEND": "Agg"}
        cmd = [sys.executable, __file__, "--one", str(folder / path.name)] + (["--quick"] if args.quick else [])
        result = {"model": f"{path.parent.name}/{path.name}", "rows": []}
        try:
            done = subprocess.run(cmd, env=env, cwd=tmp, capture_output=True, text=True, timeout=args.timeout)
            out, err = done.stdout, done.stderr
            if done.returncode:
                result["open_error"] = f"exit {done.returncode}: {err[-600:]}"
        except subprocess.TimeoutExpired as e:
            out = (e.stdout or b"").decode() if isinstance(e.stdout, bytes) else (e.stdout or "")
            result["open_error"] = f"stopped after {args.timeout} s"
    for line in out.splitlines():
        if line.startswith(MARK):
            row = json.loads(line[len(MARK):])
            if "open_error" in row:
                result["open_error"] = row["open_error"]
            else:
                result["rows"].append(row)
    return result


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--models", nargs="+", type=Path, default=BUNDLED)
    ap.add_argument("--only", default="")
    ap.add_argument("--quick", action="store_true", help="no pairs")
    ap.add_argument("--jobs", type=int, default=3)
    ap.add_argument("--timeout", type=int, default=3600, help="seconds per model")
    ap.add_argument("--out", type=Path)
    ap.add_argument("--one", help=argparse.SUPPRESS)
    args = ap.parse_args()
    if args.one:
        sweep_one(args.one, args.quick)
        return 0

    files = [f for m in args.models for f in (sorted(m.glob("*.py")) if m.is_dir() else [m])
             if f.name != "__init__.py" and args.only.lower() in f.name.lower()]
    results = []
    with concurrent.futures.ThreadPoolExecutor(args.jobs) as pool:
        for r in pool.map(lambda f: run_one(f, args), files):
            results.append(r)
            bad = [x for x in r["rows"] if "error" in x]
            moved = [x for x in r["rows"] if x.get("same_as_before") is False]
            left = [x for x in r["rows"] if x.get("left_off")]
            print(f"{r['model']}: {len(r['rows'])} pictures, {len(bad)} failed, {len(left)} with an option left off, "
                  f"{len(moved)} didn't come back the same"
                  + (f" | {r['open_error']}" if r.get("open_error") else ""), flush=True)
            for text in sorted({f"{x['composition']} [{x['options']}] {x['error'][:200]}" for x in bad})[:6]:
                print(f"    {text}")
            if args.out:
                args.out.write_text(json.dumps(results, indent=1))
    rows = [x for r in results for x in r["rows"]]
    failed = sum("error" in x for x in rows)
    moved = sum(x.get("same_as_before") is False for x in rows)
    print(f"\n{len(files)} models, {len({(r['model'], x['composition']) for r in results for x in r['rows']})} "
          f"compositions, {len(rows)} pictures: {failed} failed, {moved} didn't come back the same")
    return 1 if failed or moved else 0


if __name__ == "__main__":
    sys.exit(main())
