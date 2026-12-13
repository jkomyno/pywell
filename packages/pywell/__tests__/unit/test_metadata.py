import importlib.util
import pickle
import sys
import unittest
from importlib.metadata import PackagePath
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("runtime", Path(__file__).parents[2] / "src/runtime.py")
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)


class Metadata(unittest.TestCase):
    def test_pep723(self):
        source = """# /// script
# requires-python = ">=3.14"
# dependencies = [
#   "humanize==4.12.3", # pin
#   "numpy",
# ]
# ///
print('test')"""
        for text in [source, source.replace("\n", "\r\n")]:
            self.assertEqual(
                runtime.metadata(text),
                {
                    "requires-python": ">=3.14",
                    "dependencies": ["humanize==4.12.3", "numpy"],
                },
            )

    def test_other_metadata(self):
        self.assertEqual(runtime.metadata("# /// example\n# other\n# ///\n"), {})
        self.assertEqual(runtime.metadata("print('hello')"), {})

    def test_invalid_metadata(self):
        for data in ["5", '[""]', "[{}]", '["oops"', '"numpy"']:
            with self.assertRaises(ValueError):
                runtime.metadata(f"# /// script\n# dependencies = {data}\n# ///")
        with self.assertRaises(ValueError):
            runtime.metadata("# /// script\n# ///\n" * 2)

    def test_project(self):
        table = runtime.project('[project]\nname = "demo"\nrequires-python = ">=3.14"\ndependencies = ["numpy==2.4.3"]')
        self.assertEqual(table["dependencies"], ["numpy==2.4.3"])
        self.assertEqual(runtime.project('[project]\nname = "demo"'), {"name": "demo"})
        for source in [
            "",
            "project = 1",
            "[project",
            '[project]\ndependencies = "numpy"',
            '[project]\ndynamic = ["dependencies"]',
        ]:
            with self.assertRaises(ValueError):
                runtime.project(source)


class Namespace(unittest.TestCase):
    def test_fresh_main(self):
        with patch.dict(sys.modules):
            first = runtime.fresh_main()
            exec("class Item: pass\nvalue = 1\ndef read(): return value", first)
            self.assertIs(type(pickle.loads(pickle.dumps(first["Item"]()))), first["Item"])
            second = runtime.fresh_main()
            self.assertEqual(second["__name__"], "__main__")
            self.assertNotIn("value", second)
            self.assertIs(sys.modules["__main__"].__dict__, second)
            # Callbacks kept by a library must survive the reset.
            self.assertEqual(first["read"](), 1)


class EditorFiles(unittest.TestCase):
    def test_limits_and_paths(self):
        with TemporaryDirectory() as directory, patch("importlib.metadata.distribution") as lookup:
            dist = lookup.return_value
            dist.locate_file.side_effect = lambda name: Path(directory, name)
            dist.files = []
            for name in [
                "demo/a.py",
                "demo/b.pyi",
                "demo/py.typed",
                "demo/tests/test.py",
                "extra/u.py",
                "main.py",
            ]:
                path = PackagePath(name)
                path.dist = dist
                path.locate().parent.mkdir(parents=True, exist_ok=True)
                path.locate().write_text("x: int")
                dist.files.append(path)
            self.assertEqual(runtime.package_files(["demo"]), {"demo/a.py": "x: int", "demo/b.pyi": "x: int"})
            self.assertEqual(runtime.package_files(["demo"], file_limit=1), {"demo/b.pyi": "x: int"})
            self.assertEqual(runtime.package_files(["demo"], limit=5), {})
            for name in [
                "demo/__init__.py",
                "demo/__init__.pyi",
                "second/__init__.pyi",
                "untyped/__init__.py",
                "untyped/_libs/a.pyi",
                "matplotlib/py.typed",
                "matplotlib/pyplot.py",
            ]:
                path = PackagePath(name)
                path.dist = dist
                path.locate().parent.mkdir(parents=True, exist_ok=True)
                path.locate().write_text("x: int")
                dist.files.append(path)
            self.assertEqual(
                set(runtime.package_files(["demo"], file_limit=2)),
                {"demo/__init__.pyi", "second/__init__.pyi"},
            )
            self.assertIn("matplotlib/pyplot.py", runtime.package_files(["demo"], file_limit=3))
            self.assertNotIn("untyped/_libs/a.pyi", runtime.package_files(["demo"]))


if __name__ == "__main__":
    unittest.main()
