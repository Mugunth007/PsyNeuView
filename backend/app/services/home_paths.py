"""Home folders in text, written as ``~`` (#741).

A path to a home folder holds a person's name. One can come from this
computer or from any other a model was written on, so this knows the shapes
of macOS, Linux and Windows homes, whatever machine it runs on:

- ``/Users/name`` and ``/home/name``, also below a mounted disk or a network
  folder (``/Volumes/Disk/Users/name``, ``/mnt/c/Users/name``,
  ``/export/home/name``);
- ``C:\\Users\\name`` and ``C:\\Documents and Settings\\name`` with either
  slash, doubled or not (as in code and tracebacks), in any case, and on a
  share (``\\\\server\\Users\\name``, ``\\\\wsl$\\Ubuntu\\home\\name``);
- ``file://`` addresses of those;
- and this computer's own home, wherever it is.

Left alone: web addresses (``https://example.org/home/page``), relative paths
(``src/home/page``), shared folders (``/Users/Shared``) and placeholders
(``/Users/{name}``). It can't find a name written any other way, such as a
path put together from pieces; the page says so.
"""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any

#: A folder or account name: no spaces, quotes or brackets, not a placeholder
#: ($USER, %USERNAME%), and without a sentence's closing dot.
_NAME = r"""(?![$%*])[^\\/\s"'`<>:;,()\[\]{}|]*[^\\/\s"'`<>:;,()\[\]{}|.]"""
#: On Windows a name may have spaces; taken whole only when a slash ends it.
_WIN_NAME = rf"""(?:(?![$%*])[^\\/\r\n"'`<>:;,()\[\]{{}}|]{{1,64}}(?=[\\/])|{_NAME})"""
_SHARED = r"(?!(?:Shared|Public|Default|All Users)(?![\w.-]))"

_ANY_HOME = re.compile(
    # macOS and Linux, from the start of an absolute path. The folders above
    # it go too: a disk is often named after its owner.
    rf"""(?:\bfile://[^/\s"']*|(?<![\w.~/\\-]))(?:/[^/\s"'`<>:;,()\[\]{{}}|\\]+){{0,5}}?"""
    rf"""/(?:(?:Users|home)/{_SHARED}{_NAME}|users/{_SHARED}{_NAME}(?=/))"""
    # Windows, on a drive.
    rf"""|(?:\bfile:/+)?(?<!\w)(?i:[A-Z]:[\\/]+(?:Users|Documents\ and\ Settings)[\\/]+{_SHARED}){_WIN_NAME}"""
    # Windows, on a share or in a Linux under Windows.
    rf"""|(?<![\w\\])\\\\+(?:[^\\/\s"'`<>|]+\\+){{1,3}}(?i:Users|home)\\+{_SHARED}{_WIN_NAME}""",
)


def _own_home() -> re.Pattern | None:
    homes = {h.rstrip("/\\") for h in (str(Path.home()), os.path.realpath(Path.home()))}
    homes = {h for h in homes if len(h) > 1}
    if not homes:
        return None
    # Longest first; and /Users/sam is not the start of /Users/samantha.
    names = "|".join(re.escape(h) for h in sorted(homes, key=len, reverse=True))
    return re.compile(rf"(?:{names})(?![\w-]|\.\w)", re.IGNORECASE)


def tilde(value: Any) -> Any:
    """``value`` with every home folder in its strings written as ``~``;
    lists and mappings (their keys too) are walked."""
    own = _own_home()

    def walk(v: Any) -> Any:
        if isinstance(v, str):
            return _ANY_HOME.sub("~", own.sub("~", v) if own else v)
        if isinstance(v, list):
            return [walk(x) for x in v]
        if isinstance(v, dict):
            return {walk(k): walk(x) for k, x in v.items()}
        return v

    return walk(value)


def lines_with_homes(text: str) -> list[int]:
    """The numbers (from 1) of the lines :func:`tilde` would change."""
    return [i for i, (a, b) in enumerate(zip(text.split("\n"), tilde(text.split("\n"))), 1) if a != b]
