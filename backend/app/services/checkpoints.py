"""Checkpoints: automatic versions of each model that never overwrite anything (#722).

Save writes the user's real ``.py``. A checkpoint is a separate thing: a
snapshot PsyNeuView keeps for the user, **never written into the project
folder**. Each model has a folder of its own under the store's root::

    ~/.psyneuview/checkpoints/
        <stem>-<12 hex of the path's hash>/
            index.json              the list: time, reason, name, built, size,
                                    and the path the model had
            blobs/<sha256>.gz       the content, compressed, stored once

The folder is keyed by the file's path, and the path is recorded in the index
so a move can be followed: a project-folder move rewrites the recorded paths
(:func:`follow_folder_move`), and a model whose folder has no checkpoints yet
adopts the checkpoints of a model that disappeared from its old path when its
content matches that model's newest checkpoint (:func:`_adopt_moved`).

**When one is taken.** The page asks for one while editing (every N minutes,
if the code changed since the last), on Save a version… (named), and before
it replaces the editor's code (Restore, reloading a file that changed on
disk, Revert to a save). And every write that replaces a model's file goes
through ``file_writer.write_model_source``, which calls
:func:`before_replace` first, so the file's previous content is kept whatever
replaced it: Save and autosave, structural edits from the graph, the
assistant's changes, a reset to the original, and the rest.

**How many are kept** (Time Machine's rules, all settings): everything from
the last hour, one per hour for a day, one per day for 30 days, and at most
100 MB per model, the oldest going first. Named versions are never pruned,
nor one a diary session links to (#616), and neither is the newest
checkpoint, so a model always keeps its last one.
Pruning runs after a checkpoint is added, on a background thread, one model
at a time.

**Safety.** Off unless the user turned it on. Writes are atomic (a temporary
file, then a rename). Protected PsyNeuLink library files are never stored. A
failure never stops a save: it is remembered (:func:`last_error`) and the
page reports it once.

Times are seconds since the epoch; the clock is a module function
(:func:`_now`) so tests can fix it.
"""

from __future__ import annotations

import difflib
import gzip
import hashlib
import json
import os
import queue
import re
import secrets
import shutil
import threading
import time
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Callable, Iterable, Optional

from app.services import app_settings
from app.services.app_config import CONFIG_ENV, app_config_path

#: Overrides where the store lives (tests and the e2e harness).
CHECKPOINTS_DIR_ENV = "PSYNEUVIEW_CHECKPOINTS_DIR"

INDEX_NAME = "index.json"
INDEX_VERSION = 1

#: Why a checkpoint was taken. The page words them; these are the stored codes.
REASONS = (
    "editing",  # while editing, every N minutes
    "named",  # File ▸ Save a version…
    "save",  # just before Save or autosave wrote the file
    "graph",  # before a change made from the graph or the Inspector
    "assistant",  # before the AI assistant's change
    "restore",  # before Restore put an older version in the editor
    "reload",  # before reloading a file that changed on disk
    "revert",  # before Revert to a save / Undo to a save
    "reset",  # before a demo or reference model was put back to its original
    "convert",  # before the star-import conversion, or its undo
    "write",  # any other write that replaced the file
    "closing",  # the page was closed with unsaved changes
    "diary",  # a save recorded in a diary session (#616); kept like a named one
)

#: Sidecars bigger than this are not kept with a checkpoint (trained weights
#: can be large; the code is what matters).
MAX_EXTRA_BYTES = 5 * 1024 * 1024

_lock = threading.RLock()
_last_error: Optional[str] = None


def _now() -> float:
    return time.time()


# ── Where it lives ─────────────────────────────────────────────────────


def root_dir() -> Path:
    """The store's folder: ``~/.psyneuview/checkpoints``, or beside a
    redirected preferences file (the e2e harness and tests), or the override."""
    env = os.environ.get(CHECKPOINTS_DIR_ENV, "").strip()
    if env:
        return Path(env).expanduser()
    if os.environ.get(CONFIG_ENV, "").strip():
        return app_config_path().parent / "checkpoints"
    return Path.home() / ".psyneuview" / "checkpoints"


def _real(path: str | Path) -> str:
    return os.path.realpath(os.path.expanduser(str(path)))


def model_key(path: str | Path) -> str:
    """The folder name for the model at ``path``: its file name, for people
    looking in the folder, and a hash of its full path, so two models with the
    same name in different folders never share."""
    real = _real(path)
    stem = re.sub(r"[^A-Za-z0-9_.-]+", "_", Path(real).stem)[:40] or "model"
    digest = hashlib.sha256(real.encode("utf-8")).hexdigest()[:12]
    return f"{stem}-{digest}"


def model_dir(path: str | Path) -> Path:
    return root_dir() / model_key(path)


# ── Settings and errors ────────────────────────────────────────────────


def settings() -> dict:
    return app_settings.get_checkpoints()


def available() -> bool:
    """False on the shared hosted PsyNeuView (#722, owner decision 6): one
    server for several people, so versions are off there and the one-time
    question is never asked."""
    try:
        from app.services import deployment_mode

        return deployment_mode.current_mode() != deployment_mode.HOSTED
    except Exception:  # noqa: BLE001 — unknown means: a local install
        return True


def enabled() -> bool:
    return available() and bool(settings()["enabled"])


def last_error() -> Optional[str]:
    return _last_error


def clear_error() -> None:
    global _last_error
    _last_error = None


def _note_error(e: BaseException) -> None:
    global _last_error
    _last_error = f"{type(e).__name__}: {e}"


def is_protected(path: str | Path) -> bool:
    """A file of a PsyNeuLink PsyNeuView manages (or a checkout the user
    protected): never stored, as it is never edited here."""
    try:
        from app.services import pnl_source_guard

        owned = pnl_source_guard.ownership(path)
    except Exception:  # noqa: BLE001 — unknown means: not protected
        return False
    return owned is not None and not owned["editable"]


# ── Atomic writes ──────────────────────────────────────────────────────


def _write_atomic(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.parent / f".{target.name}.{secrets.token_hex(6)}.tmp"
    try:
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, target)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


# ── The index ──────────────────────────────────────────────────────────


def _empty_index(path: str) -> dict:
    return {"version": INDEX_VERSION, "source_path": path, "previous_paths": [], "checkpoints": []}


def _read_index(d: Path) -> Optional[dict]:
    try:
        data = json.loads((d / INDEX_NAME).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict) or not isinstance(data.get("checkpoints"), list):
        return None
    return data


def _write_index(d: Path, index: dict) -> None:
    _write_atomic(d / INDEX_NAME, json.dumps(index, indent=1).encode("utf-8"))


def _blob_path(d: Path, digest: str) -> Path:
    return d / "blobs" / f"{digest}.gz"


def _store_blob(d: Path, data: bytes) -> tuple[str, int]:
    """Store ``data`` once; returns its hash and the bytes it added on disk
    (0 when it was already there)."""
    digest = hashlib.sha256(data).hexdigest()
    target = _blob_path(d, digest)
    if target.exists():
        return digest, 0
    # Level 6: nearly the size of 9, a fraction of the time.
    packed = gzip.compress(data, compresslevel=6, mtime=0)
    _write_atomic(target, packed)
    return digest, len(packed)


def read_blob(d: Path, digest: str) -> bytes:
    return gzip.decompress(_blob_path(d, digest).read_bytes())


def _index_for(path: str | Path, *, create: bool) -> tuple[Path, Optional[dict]]:
    real = _real(path)
    d = model_dir(real)
    index = _read_index(d)
    if index is None:
        index = _adopt_moved(real, d)
    if index is None and create:
        index = _empty_index(real)
    return d, index


# ── Taking a checkpoint ────────────────────────────────────────────────


@dataclass
class Created:
    entry: dict
    #: False when the content was the same as the newest checkpoint's and no
    #: new one was added (a named version is always added).
    added: bool


#: The kinds of sidecar a version keeps, by suffix. Restore brings back the
#: layout and the element names; trained weights only when asked (#722,
#: owner decision 1). The variant index is kept but not restored.
SIDECAR_KINDS: dict[str, tuple[str, ...]] = {
    "layout": (".pnlview.json",),
    "names": (".elements.yaml", ".labels.yaml"),
    "weights": (".weights.yaml", ".weights.npz"),
}


def sidecar_kind(rel: str) -> Optional[str]:
    for kind, suffixes in SIDECAR_KINDS.items():
        if rel.endswith(suffixes):
            return kind
    return None


def _extras(model_path: str) -> dict[str, bytes]:
    """The model's sidecars as they are now: layout, element names, trained
    weights, the variant index, keyed by their path relative to the model's
    folder (``my_model.pnlview.json``, ``.psyneuview/my_model.elements.yaml``).
    Read best-effort; a missing one, or one outside the model's folder (a
    redirected layout), is skipped."""
    out: dict[str, bytes] = {}
    try:
        from app.services import sidecar_placement

        files = sidecar_placement.model_sidecar_files(model_path)
    except Exception:  # noqa: BLE001
        return out
    base = Path(model_path).parent
    for f in files:
        try:
            rel = Path(os.path.realpath(f)).relative_to(base).as_posix()
        except ValueError:
            continue
        try:
            if f.stat().st_size <= MAX_EXTRA_BYTES:
                out[rel] = f.read_bytes()
        except OSError:
            continue
    return out


def create(
    path: str | Path,
    source: str,
    *,
    reason: str,
    name: Optional[str] = None,
    built: Optional[bool] = None,
    detail: Optional[str] = None,
    include_extras: bool = True,
    schedule_prune: bool = True,
    at: Optional[float] = None,
) -> Optional[Created]:
    """Keep ``source`` as a checkpoint of the model at ``path``.

    Not taken (None) for a protected PsyNeuLink file. Not added when the
    content is the same as the newest checkpoint's, unless it is named — the
    newest is returned instead, so asking twice is harmless. Raises on a disk
    error; :func:`before_replace` is the caller that must never raise.
    """
    if reason not in REASONS:
        raise ValueError(f"unknown reason: {reason}")
    real = _real(path)
    if is_protected(real):
        return None
    name = (name or "").strip() or None
    if name is not None and len(name) > 120:
        raise ValueError("A version's name can be at most 120 characters.")
    data = source.encode("utf-8")
    extras = _extras(real) if include_extras else {}
    with _lock:
        d, index = _index_for(real, create=True)
        assert index is not None
        entries: list[dict] = index["checkpoints"]
        digest = hashlib.sha256(data).hexdigest()
        if name is None and entries and entries[-1]["hash"] == digest:
            newest = entries[-1]
            if reason == "diary" and not newest.get("diary"):
                # A diary links to it now (#616): pruning must keep it.
                newest["diary"] = True
                _write_index(d, index)
            return Created(entry=newest, added=False)
        digest, stored = _store_blob(d, data)
        extra_hashes: dict[str, str] = {}
        for fname, content in extras.items():
            h, s = _store_blob(d, content)
            extra_hashes[fname] = h
            stored += s
        at = _now() if at is None else at
        entry = {
            "id": f"{int(at * 1000):x}-{secrets.token_hex(3)}",
            "at": at,
            "reason": reason,
            "name": name,
            "built": built,
            "size": len(data),
            "hash": digest,
        }
        if detail:
            entry["detail"] = detail[:200]
        if reason == "diary":
            entry["diary"] = True
        if extra_hashes:
            entry["extras"] = extra_hashes
        entries.append(entry)
        index["source_path"] = real
        _write_index(d, index)
    if schedule_prune:
        _schedule_prune(real)
    return Created(entry=entry, added=True)


def before_replace(path: str | Path, new_text: str, *, reason: str = "write", detail: Optional[str] = None) -> None:
    """Keep the file's current content before something replaces it.

    Called by ``file_writer.write_model_source`` for every write to a model.
    Nothing happens when checkpoints are off, the file is new, or the text is
    unchanged. The file is read here, before the write, so the old content is
    in hand; compressing and storing it is left to the background worker, so
    the save waits only for the read (``flush`` waits for the store).

    Never raises: a checkpoint that can't be taken must not stop the save,
    so the error is remembered for the page to report once.
    """
    try:
        if not enabled():
            return
        p = Path(path)
        if p.suffix != ".py":
            return  # a model is a .py; the assistant can write other files
        try:
            old = p.read_text(encoding="utf-8")
        except FileNotFoundError:
            return
        if old == new_text:
            return
        why = reason if reason in REASONS else "write"
        _submit(lambda: create(p, old, reason=why, detail=detail, at=_now()))
    except Exception as e:  # noqa: BLE001 — never stop a save
        _note_error(e)


# ── Reading them back ──────────────────────────────────────────────────


def _public(entry: dict) -> dict:
    out = {k: entry.get(k) for k in ("id", "at", "reason", "name", "built", "size", "detail")}
    out["diary"] = bool(entry.get("diary"))
    out["extras"] = sorted((entry.get("extras") or {}).keys())
    if "change" in entry:
        out["change"] = entry["change"]
    return out


def _change(d: Path, older: Optional[dict], entry: dict) -> dict:
    if older is None:
        # The oldest kept: there is nothing before it to measure against.
        return {"added": len(read_blob(d, entry["hash"]).splitlines()), "removed": 0, "first": True}
    if older["hash"] == entry["hash"]:
        return {"added": 0, "removed": 0}
    a = read_blob(d, older["hash"]).decode("utf-8", "replace").splitlines()
    b = read_blob(d, entry["hash"]).decode("utf-8", "replace").splitlines()
    added = removed = 0
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op in ("replace", "delete"):
            removed += i2 - i1
        if op in ("replace", "insert"):
            added += j2 - j1
    return {"added": added, "removed": removed}


def list_checkpoints(path: str | Path) -> dict:
    """The model's checkpoints, newest first, each with the size of its change
    from the one before (worked out once and kept in the index)."""
    flush()  # a checkpoint the worker is still storing counts
    real = _real(path)
    with _lock:
        d, index = _index_for(real, create=False)
        if index is None:
            return {"file_path": real, "folder": str(d), "checkpoints": [], "bytes": 0}
        entries = index["checkpoints"]
        dirty = False
        for i, e in enumerate(entries):
            if "change" not in e:
                try:
                    e["change"] = _change(d, entries[i - 1] if i else None, e)
                    dirty = True
                except (OSError, ValueError):
                    pass
        if dirty:
            try:
                _write_index(d, index)
            except OSError as err:
                _note_error(err)
        total = _bytes_on_disk(d)
        return {
            "file_path": real,
            "folder": str(d),
            "checkpoints": [_public(e) for e in reversed(entries)],
            "bytes": total,
        }


def _find(index: dict, checkpoint_id: str) -> dict:
    for e in index["checkpoints"]:
        if e["id"] == checkpoint_id:
            return e
    raise KeyError(checkpoint_id)


def get(path: str | Path, checkpoint_id: str) -> dict:
    """One checkpoint with its code. Raises KeyError when there is none."""
    flush()  # a checkpoint the worker is still storing counts
    with _lock:
        d, index = _index_for(path, create=False)
        if index is None:
            raise KeyError(checkpoint_id)
        entry = _find(index, checkpoint_id)
        source = read_blob(d, entry["hash"]).decode("utf-8")
    return {**_public(entry), "source": source}


def source_by_hash(digest: str) -> Optional[str]:
    """Kept code by its content's sha256, wherever it is in the store: for a
    diary's save entry (#616) whose model was moved or renamed since, and its
    versions with it. ``None`` when it is no longer kept."""
    if not re.fullmatch(r"[0-9a-f]{64}", digest or ""):
        return None
    flush()
    with _lock:
        for blob in root_dir().glob(f"*/blobs/{digest}.gz"):
            try:
                return gzip.decompress(blob.read_bytes()).decode("utf-8")
            except (OSError, EOFError, ValueError):
                continue
    return None


def rename(path: str | Path, checkpoint_id: str, name: Optional[str]) -> dict:
    """Name a checkpoint (a named one is never pruned), or clear its name."""
    name = (name or "").strip() or None
    if name is not None and len(name) > 120:
        raise ValueError("A version's name can be at most 120 characters.")
    with _lock:
        d, index = _index_for(path, create=False)
        if index is None:
            raise KeyError(checkpoint_id)
        entry = _find(index, checkpoint_id)
        entry["name"] = name
        _write_index(d, index)
        return _public(entry)


def delete(path: str | Path, checkpoint_id: str) -> None:
    with _lock:
        d, index = _index_for(path, create=False)
        if index is None:
            raise KeyError(checkpoint_id)
        entry = _find(index, checkpoint_id)
        index["checkpoints"] = [e for e in index["checkpoints"] if e is not entry]
        # The next one's change was measured against this one.
        for e in index["checkpoints"]:
            if e["at"] > entry["at"]:
                e.pop("change", None)
                break
        _write_index(d, index)
        _collect_blobs(d, index)


def delete_all(path: str | Path) -> int:
    """Remove every checkpoint of the model, named ones too. Returns how many."""
    flush()  # a checkpoint the worker is still storing counts
    with _lock:
        d, index = _index_for(path, create=False)
        if index is None:
            return 0
        n = len(index["checkpoints"])
        shutil.rmtree(d, ignore_errors=True)
        return n


# ── Recovery ───────────────────────────────────────────────────────────


def recovery(path: str | Path) -> Optional[dict]:
    """What to offer when the model opens: the newest checkpoint, if it holds
    edits that were never saved — taken while editing (or as the page closed),
    newer than the file, different from it, and not already declined."""
    flush()  # a checkpoint the worker is still storing counts
    real = _real(path)
    try:
        mtime = os.stat(real).st_mtime
        current = Path(real).read_bytes()
    except OSError:
        return None
    with _lock:
        d, index = _index_for(real, create=False)
        if not index or not index["checkpoints"]:
            return None
        newest = index["checkpoints"][-1]
        if newest["reason"] not in ("editing", "closing"):
            return None
        if newest["at"] <= mtime or newest["id"] == index.get("recovery_declined"):
            return None
        if newest["hash"] == hashlib.sha256(current).hexdigest():
            return None
        return _public(newest)


def decline_recovery(path: str | Path, checkpoint_id: str) -> None:
    """"Keep the file as is": don't offer this checkpoint again."""
    with _lock:
        d, index = _index_for(path, create=False)
        if index is None:
            return
        index["recovery_declined"] = checkpoint_id
        _write_index(d, index)


# ── Following a move ───────────────────────────────────────────────────


def _adopt_moved(real: str, d: Path) -> Optional[dict]:
    """A model with no checkpoints yet, whose content matches the newest
    checkpoint of a model that is no longer at its recorded path: the same
    model, moved or renamed outside PsyNeuView. Its checkpoints follow it."""
    root = root_dir()
    if not root.is_dir():
        return None
    try:
        current = Path(real).read_bytes()
    except OSError:
        return None
    digest = hashlib.sha256(current).hexdigest()
    for other in root.iterdir():
        if other == d or not other.is_dir():
            continue
        index = _read_index(other)
        if not index or not index["checkpoints"]:
            continue
        old_path = index.get("source_path") or ""
        if not old_path or os.path.exists(old_path):
            continue
        if index["checkpoints"][-1]["hash"] != digest:
            continue
        index["previous_paths"] = [*index.get("previous_paths", []), old_path][-10:]
        index["source_path"] = real
        try:
            if d.exists():
                shutil.rmtree(d)
            other.rename(d)
            _write_index(d, index)
        except OSError as e:
            _note_error(e)
            return None
        return index
    return None


def follow_move(old_path: str | Path, new_path: str | Path) -> bool:
    """The model at ``old_path`` now lives at ``new_path``: its checkpoints follow."""
    old_real, new_real = _real(old_path), _real(new_path)
    with _lock:
        src, dst = model_dir(old_real), model_dir(new_real)
        index = _read_index(src)
        if index is None or src == dst or dst.exists():
            return False
        index["previous_paths"] = [*index.get("previous_paths", []), old_real][-10:]
        index["source_path"] = new_real
        src.rename(dst)
        _write_index(dst, index)
        return True


def follow_folder_move(old_dir: str | Path, new_dir: str | Path) -> int:
    """A whole folder moved (Move My Project Folder): every model recorded
    under it follows. Returns how many did. Never raises."""
    root = root_dir()
    if not root.is_dir():
        return 0
    old_real, new_real = _real(old_dir), _real(new_dir)
    moved = 0
    for d in list(root.iterdir()):
        index = _read_index(d) if d.is_dir() else None
        recorded = (index or {}).get("source_path") or ""
        if not recorded.startswith(old_real.rstrip("/") + "/"):
            continue
        try:
            if follow_move(recorded, new_real + recorded[len(old_real):]):
                moved += 1
        except OSError as e:
            _note_error(e)
    return moved


# ── Pruning ────────────────────────────────────────────────────────────


def _local_day(t: float) -> tuple[int, int, int]:
    lt = time.localtime(t)
    return (lt.tm_year, lt.tm_mon, lt.tm_mday)


def _pinned(e: dict) -> bool:
    """Never removed automatically: a named version, or one a diary session
    links to (#616), whose export shows its code."""
    return bool(e.get("name") or e.get("diary"))


def plan_prune(entries: list[dict], now: float, rules: dict) -> list[dict]:
    """Which unnamed checkpoints to keep, by Time Machine's rules (the size
    cap is applied after). ``entries`` oldest first; returns the kept ones,
    oldest first. Named versions and the newest checkpoint are always kept."""
    if not entries:
        return []
    keep_all = rules["keep_all_hours"] * 3600
    hourly = rules["keep_hourly_days"] * 86400
    daily = rules["keep_daily_days"] * 86400
    newest = entries[-1]
    kept_ids: set[str] = set()
    seen_hours: set[int] = set()
    seen_days: set[tuple[int, int, int]] = set()
    # Newest first, so each hour or day keeps its newest checkpoint.
    for e in reversed(entries):
        age = now - e["at"]
        if _pinned(e) or e is newest or age < keep_all:
            kept_ids.add(e["id"])
        elif age < keep_all + hourly:
            bucket = int(e["at"] // 3600)
            if bucket not in seen_hours:
                seen_hours.add(bucket)
                kept_ids.add(e["id"])
        elif age < keep_all + hourly + daily:
            day = _local_day(e["at"])
            if day not in seen_days:
                seen_days.add(day)
                kept_ids.add(e["id"])
    return [e for e in entries if e["id"] in kept_ids]


def _bytes_on_disk(d: Path) -> int:
    total = 0
    try:
        for f in (d / "blobs").iterdir():
            try:
                total += f.stat().st_size
            except OSError:
                pass
    except OSError:
        pass
    return total


def _referenced(index: dict) -> set[str]:
    refs: set[str] = set()
    for e in index["checkpoints"]:
        refs.add(e["hash"])
        refs.update((e.get("extras") or {}).values())
    for stash in (index.get("stashes") or {}).values():
        refs.update(h for h in stash["files"].values() if h)
    return refs


def _collect_blobs(d: Path, index: dict) -> None:
    """Delete blobs no checkpoint refers to any more."""
    refs = _referenced(index)
    try:
        for f in (d / "blobs").iterdir():
            if f.name.endswith(".gz") and f.name[:-3] not in refs:
                try:
                    f.unlink()
                except OSError:
                    pass
    except OSError:
        pass


def _cap(d: Path, entries: list[dict], max_bytes: int) -> list[dict]:
    """Drop the oldest unnamed checkpoints (never the newest) until the
    model's blobs fit in ``max_bytes``."""
    sizes: dict[str, int] = {}

    def blob_size(h: str) -> int:
        if h not in sizes:
            try:
                sizes[h] = _blob_path(d, h).stat().st_size
            except OSError:
                sizes[h] = 0
        return sizes[h]

    def total(es: Iterable[dict]) -> int:
        refs: set[str] = set()
        for e in es:
            refs.add(e["hash"])
            refs.update((e.get("extras") or {}).values())
        return sum(blob_size(h) for h in refs)

    kept = list(entries)
    while total(kept) > max_bytes:
        victim = next((e for e in kept[:-1] if not _pinned(e)), None)
        if victim is None:
            break
        kept.remove(victim)
    return kept


def prune(path: str | Path, *, now: Optional[float] = None) -> int:
    """Apply the keeping rules to one model. Returns how many were removed."""
    rules = settings()
    now = _now() if now is None else now
    with _lock:
        d, index = _index_for(path, create=False)
        if index is None:
            return 0
        before = index["checkpoints"]
        kept = plan_prune(before, now, rules)
        kept = _cap(d, kept, rules["max_mb"] * 1024 * 1024)
        removed = len(before) - len(kept)
        if removed:
            kept_ids = {e["id"] for e in kept}
            # A removed checkpoint's successor measured its change against it.
            prev_kept = True
            for e in before:
                if e["id"] in kept_ids:
                    if not prev_kept:
                        e.pop("change", None)
                    prev_kept = True
                else:
                    prev_kept = False
            index["checkpoints"] = kept
            _write_index(d, index)
            _collect_blobs(d, index)
        return removed


# ── The background worker ──────────────────────────────────────────

# One thread, started when first needed: it stores the checkpoints taken
# before a write (``before_replace``) and prunes the models that gained one,
# one model at a time, so neither a save nor typing waits for either.

_tasks: "queue.Queue[Callable[[], object]]" = queue.Queue()
_pending_prunes: set[str] = set()
_pending_lock = threading.Lock()
_worker: Optional[threading.Thread] = None
#: Tests may run everything at once, in the caller's thread.
run_in_background = True


def _ensure_worker() -> None:
    global _worker
    with _pending_lock:
        if _worker is None or not _worker.is_alive():
            _worker = threading.Thread(target=_work, name="checkpoints", daemon=True)
            _worker.start()


#: The worker waits this long after a task arrives before doing it, so the
#: request that handed it over (a save, and the model build after it) has
#: the interpreter to itself and finishes first.
START_DELAY_S = 0.25


def _work() -> None:
    while True:
        task = _tasks.get()
        time.sleep(START_DELAY_S)
        try:
            task()
        except Exception as e:  # noqa: BLE001 — remembered, reported once by the page
            _note_error(e)
        finally:
            _tasks.task_done()


def _submit(task: Callable[[], object]) -> None:
    if not run_in_background:
        task()
        return
    _ensure_worker()
    _tasks.put(task)


def _schedule_prune(real: str) -> None:
    with _pending_lock:
        if real in _pending_prunes:
            return  # already waiting: one prune covers both
        _pending_prunes.add(real)

    def task() -> None:
        with _pending_lock:
            _pending_prunes.discard(real)
        prune(real)

    _submit(task)


def flush(timeout: float = 10.0) -> None:
    """Wait until every checkpoint handed to the worker is stored and pruned
    (tests, and before a recovery check)."""
    if not run_in_background or _worker is None:
        return
    deadline = time.monotonic() + timeout
    while _tasks.unfinished_tasks and time.monotonic() < deadline:
        with _tasks.all_tasks_done:
            _tasks.all_tasks_done.wait(0.05)


# ── Open as a copy ─────────────────────────────────────────────────────


def copy_name(model_path: str | Path, entry: dict) -> Path:
    """``<stem>_version_2026_12_10_1542.py`` beside the model (a name Python
    can import, as a model's must be), with ``_2``, ``_3`` … when taken."""
    p = Path(_real(model_path))
    stamp = time.strftime("%Y_%m_%d_%H%M", time.localtime(entry["at"]))
    base = f"{p.stem}_version_{stamp}"
    candidate = p.with_name(base + p.suffix)
    n = 2
    while candidate.exists():
        candidate = p.with_name(f"{base}_{n}{p.suffix}")
        n += 1
    return candidate


def open_as_copy(
    path: str | Path,
    checkpoint_id: str,
    writer: Callable[[Path, str], None],
    *,
    weights: bool = False,
) -> Path:
    """Write a checkpoint's code as a new file beside the model, with its
    layout and element names (and trained weights, when asked) renamed to
    go with the copy; returns the copy's path."""
    cp = get(path, checkpoint_id)
    target = copy_name(path, cp)
    writer(target, cp["source"])
    real = _real(path)
    old_stem, new_stem = Path(real).stem, target.stem
    kinds = {"layout", "names"} | ({"weights"} if weights else set())
    with _lock:
        d, index = _index_for(real, create=False)
        entry = _find(index, checkpoint_id) if index else {}
        for rel, digest in (entry.get("extras") or {}).items():
            if sidecar_kind(rel) not in kinds:
                continue
            p = PurePosixPath(rel)
            if not p.name.startswith(old_stem + "."):
                continue
            new_rel = str(p.with_name(new_stem + p.name[len(old_stem):]))
            dest = _inside(target.parent, new_rel)
            if dest is None or dest.exists():
                continue
            _write_atomic(dest, read_blob(d, digest))
    return target


# ── Restoring the sidecars ─────────────────────────────────────────────

MAX_STASHES = 20


def _inside(base: Path, rel: str) -> Optional[Path]:
    """``base / rel``, or None when ``rel`` would leave ``base``."""
    if not rel or rel.startswith("/") or ".." in PurePosixPath(rel).parts:
        return None
    dest = base / rel
    try:
        Path(os.path.realpath(dest.parent)).relative_to(os.path.realpath(base))
    except ValueError:
        return None
    return dest


def _stash(d: Path, index: dict, base: Path, rels: Iterable[str]) -> str:
    """Keep the files at ``rels`` as they are now (None for one that isn't
    there), so the change about to be made can be undone."""
    files: dict[str, Optional[str]] = {}
    for rel in rels:
        dest = _inside(base, rel)
        if dest is None:
            continue
        try:
            files[rel] = _store_blob(d, dest.read_bytes())[0]
        except FileNotFoundError:
            files[rel] = None
    sid = f"s{int(_now() * 1000):x}-{secrets.token_hex(3)}"
    stashes = index.setdefault("stashes", {})
    stashes[sid] = {"at": _now(), "files": files}
    for old in sorted(stashes, key=lambda k: stashes[k]["at"])[:-MAX_STASHES]:
        stashes.pop(old, None)
    return sid


def restore_sidecars(
    path: str | Path,
    *,
    checkpoint_id: Optional[str] = None,
    stash_id: Optional[str] = None,
    weights: bool = False,
) -> dict:
    """Put a version's layout and element names (and trained weights, when
    asked) back beside the model, or put back a stash (Undo and Redo of a
    Restore). Returns ``{"undo", "redo", "written", "removed"}``: stashes of
    the files before and after, so one ⌘Z covers them.

    A file the version didn't have is left as it is; putting back a stash
    removes a file that wasn't there before.
    """
    real = _real(path)
    base = Path(real).parent
    flush()
    with _lock:
        d, index = _index_for(real, create=False)
        if index is None:
            raise KeyError(checkpoint_id or stash_id)
        if stash_id is not None:
            stash = (index.get("stashes") or {}).get(stash_id)
            if stash is None:
                raise KeyError(stash_id)
            plan: dict[str, Optional[str]] = dict(stash["files"])
        else:
            entry = _find(index, checkpoint_id or "")
            kinds = {"layout", "names"} | ({"weights"} if weights else set())
            plan = {rel: h for rel, h in (entry.get("extras") or {}).items() if sidecar_kind(rel) in kinds}
        undo = _stash(d, index, base, plan)
        written: list[str] = []
        removed: list[str] = []
        for rel, digest in plan.items():
            dest = _inside(base, rel)
            if dest is None:
                continue
            if digest is None:
                try:
                    dest.unlink()
                    removed.append(rel)
                except FileNotFoundError:
                    pass
                continue
            _write_atomic(dest, read_blob(d, digest))
            written.append(rel)
        redo = _stash(d, index, base, plan)
        _write_index(d, index)
    return {"undo": undo, "redo": redo, "written": written, "removed": removed}
