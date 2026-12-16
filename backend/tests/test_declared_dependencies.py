"""Ensure direct third-party imports in app/ are declared in pyproject.toml (#789)."""

import ast
import re
import sys
import tomllib
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
PYPROJECT = BACKEND_DIR / "pyproject.toml"
APP_DIR = BACKEND_DIR / "app"

# Transitive dependencies of declared packages (fastapi, psyneulink, mcp)
# or internal MCP helper modules already covered by existing requirements.
KNOWN_TRANSITIVE_OR_INTERNAL = frozenset({
    "anyio",
    "certifi",
    "mcp_types",
    "numpy",
    "packaging",
    "pydantic",
    "starlette",
    "yaml",
})

_PKG_NAME_RE = re.compile(r"^([A-Za-z0-9_.-]+)")


def _declared_packages() -> set[str]:
    data = tomllib.loads(PYPROJECT.read_text(encoding="utf-8"))
    deps = data["project"]["dependencies"]
    names = set()
    for spec in deps:
        match = _PKG_NAME_RE.match(spec.strip())
        if match:
            names.add(match.group(1).lower().replace("-", "_"))
    return names


def _top_level_external_imports() -> set[str]:
    local_stems = {p.stem for p in APP_DIR.rglob("*.py")}
    imports: set[str] = set()
    for path in APP_DIR.rglob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for stmt in tree.body:
            if isinstance(stmt, ast.Import):
                for alias in stmt.names:
                    imports.add(alias.name.split(".")[0])
            elif isinstance(stmt, ast.ImportFrom) and stmt.level == 0 and stmt.module:
                imports.add(stmt.module.split(".")[0])
    return {
        name
        for name in imports
        if name not in sys.stdlib_module_names
        and name != "app"
        and name not in local_stems
    }


def test_httpx_is_declared_in_pyproject() -> None:
    assert "httpx" in _declared_packages()


def test_all_top_level_app_imports_are_declared() -> None:
    declared = _declared_packages()
    undeclared = sorted(
        name
        for name in _top_level_external_imports()
        if name.lower().replace("-", "_") not in declared
        and name not in KNOWN_TRANSITIVE_OR_INTERNAL
    )
    assert undeclared == [], f"Undeclared top-level imports in app/: {undeclared}"
