"""Helpers evaluated once in a private namespace in the execution worker."""

import gc
import io
import json
import re
import sys
import tomllib
import types

# PEP 723 uses a full line for each delimiter. The spec permits other block types.
_BLOCK = re.compile(
    r"^# /// (?P<type>[a-zA-Z0-9-]+)$\s*?\n(?P<body>(?:^#(?: .*)?$\n)*)^# ///$",
    re.MULTILINE,
)


def fresh_main():
    """Replace __main__ itself, because pickle and typing look up user classes through sys.modules."""
    main = sys.modules["__main__"] = types.ModuleType("__main__")
    return main.__dict__


def check_requirements(table):
    requirements = table.get("dependencies", [])
    if not isinstance(requirements, list) or not all(isinstance(r, str) and r.strip() for r in requirements):
        raise ValueError("dependencies must be a list of nonempty package requirements")
    if "requires-python" in table and not isinstance(table["requires-python"], str):
        raise ValueError("requires-python must be a version specifier string")
    return table


def project(source):
    table = tomllib.loads(source).get("project")
    if not isinstance(table, dict):
        raise ValueError("pyproject.toml must contain a [project] table")
    if "dependencies" in table.get("dynamic", []):
        raise ValueError("Dynamic project dependencies require a build and are unsupported")
    return check_requirements(table)


def metadata(source):
    blocks = [m for m in _BLOCK.finditer(source.replace("\r\n", "\n")) if m["type"] == "script"]
    if not blocks:
        return {}
    if len(blocks) > 1:
        raise ValueError("Only one inline script metadata block is allowed")
    return check_requirements(tomllib.loads("\n".join(line[2:] for line in blocks[0]["body"].splitlines())))


async def install(requirements, python, load):
    if python:
        await load("packaging")
        from packaging.specifiers import SpecifierSet

        version = ".".join(map(str, sys.version_info[:3]))
        if not SpecifierSet(python).contains(version):
            raise RuntimeError(f"Script requires Python {python}. Current runtime is {version}.")
    if requirements:
        await load("micropip")
        import micropip

        await micropip.install(requirements)


async def prepare(source, requirements_json, load):
    script = metadata(source)
    await install(
        script.get("dependencies", json.loads(requirements_json)), script.get("requires-python"), load
    )


async def prepare_project(source, load):
    table = project(source)
    await install(table.get("dependencies", []), table.get("requires-python"), load)


def configure_plotting(emit):
    import matplotlib.pyplot as plt

    if plt.get_backend().lower() == "agg":
        plt.show = lambda *, block=None: render_figures(emit)


def close_figures():
    if plt := sys.modules.get("matplotlib.pyplot"):
        plt.close("all")


def render_figures(emit):
    # The plotting extension is optional. Plain scripts never import Matplotlib.
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is None:
        return
    try:
        for number in plt.get_fignums():
            with io.BytesIO() as buffer:
                plt.figure(number).savefig(buffer, format="png")
                emit(buffer.getvalue())
    finally:
        plt.close("all")


def package_files(names, limit=3_000_000, file_limit=256):
    """Copy declarations and small typed modules without importing packages."""
    from importlib.metadata import PackageNotFoundError, distribution

    candidates = {}
    for name in names:
        try:
            entries = distribution(name).files or ()
        except (PackageNotFoundError, ValueError, OSError):
            continue
        typed = {path.parts[0] for path in entries if path.name == "py.typed"}
        # Stubs for internal modules alone would turn an untyped package, such as
        # pandas, into a namespace package without its public names.
        inits = {str(path) for path in entries if path.stem == "__init__"}
        roots = {path.parts[0] for path in entries} - typed
        untyped = {root for root in roots if f"{root}/__init__.py" in inits and f"{root}/__init__.pyi" not in inits}
        for path in entries:
            if path.parts[0] in untyped:
                continue
            if path.suffix != ".pyi" and not (path.suffix == ".py" and path.parts[0] in typed):
                continue
            if path.is_absolute() or ".." in path.parts or {"test", "tests", "testing"} & set(path.parts):
                continue
            if str(path) in {"main.py", "main.pyi"} or "\\" in str(path):
                continue
            key = path.with_suffix("")
            if path.suffix == ".pyi" or key not in candidates:
                candidates[key] = path

    # An installed dependency such as NumPy can otherwise crowd out the
    # top-level declarations of the package that requested it.
    def priority(path):
        root = len(path.parts) == 1 or (len(path.parts) == 2 and path.stem == "__init__")
        # Torch re-exports its tensor factories from this generated stub. The
        # wheel also contains an identical _VF.pyi under a different name.
        public = str(path) in {
            "matplotlib/pyplot.py",
            "matplotlib/pyplot.pyi",
            "torch/_C/_VariableFunctions.pyi",
            "torch/_C/__init__.pyi",
            "torch/_tensor.py",
            "torch/optim/__init__.py",
            "torch/optim/sgd.py",
            "torch/optim/adamw.py",
            "torch/optim/adam.py",
            "torch/optim/optimizer.py",
        }
        return not root, not public, path.suffix != ".pyi", path.stem != "__init__", len(path.parts)

    files = {}
    for path in sorted(candidates.values(), key=priority):
        try:
            file = path.locate()
            if file.stat().st_size > limit:
                continue
            data = file.read_bytes()
            text = data.decode("utf-8")
        except (OSError, ValueError):
            continue
        files[str(path)] = text
        limit -= len(data)
        if len(files) >= file_limit:
            break
    return files
