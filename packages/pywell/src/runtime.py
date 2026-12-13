"""Helpers evaluated once in a private namespace in the execution worker."""
import io
import json
import re
import sys
import tomllib

# PEP 723 uses a full line for each delimiter. The spec permits other block types.
_BLOCK = re.compile(
    r"^# /// (?P<type>[a-zA-Z0-9-]+)$\s*?\n(?P<body>(?:^#(?: .*)?$\n)*)^# ///$",
    re.MULTILINE,
)


def metadata(source):
    blocks = [m for m in _BLOCK.finditer(source.replace("\r\n", "\n")) if m["type"] == "script"]
    if not blocks:
        return {}
    if len(blocks) > 1:
        raise ValueError("Only one inline script metadata block is allowed")
    script = tomllib.loads("\n".join(line[2:] for line in blocks[0]["body"].splitlines()))
    requirements = script.get("dependencies", [])
    if not isinstance(requirements, list) or not all(isinstance(r, str) and r.strip() for r in requirements):
        raise ValueError("dependencies must be a list of nonempty package requirements")
    if "requires-python" in script and not isinstance(script["requires-python"], str):
        raise ValueError("requires-python must be a version specifier string")
    return script


async def install(requirements, python):
    from pyodide_js import loadPackage
    if python:
        await loadPackage("packaging")
        from packaging.specifiers import SpecifierSet
        version = ".".join(map(str, sys.version_info[:3]))
        if not SpecifierSet(python).contains(version):
            raise RuntimeError(f"Script requires Python {python}. Current runtime is {version}.")
    if requirements:
        await loadPackage("micropip")
        import micropip
        await micropip.install(requirements)


async def prepare(source, requirements_json):
    script = metadata(source)
    await install(script.get("dependencies", json.loads(requirements_json)), script.get("requires-python"))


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
