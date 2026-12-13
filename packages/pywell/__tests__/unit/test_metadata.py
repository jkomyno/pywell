import importlib.util
from pathlib import Path
import unittest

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
            self.assertEqual(runtime.metadata(text), {
                "requires-python": ">=3.14",
                "dependencies": ["humanize==4.12.3", "numpy"],
            })

    def test_other_metadata(self):
        self.assertEqual(runtime.metadata("# /// example\n# other\n# ///\n"), {})
        self.assertEqual(runtime.metadata("print('hello')"), {})

    def test_invalid_metadata(self):
        for data in ["5", '[""]', "[{}]", '["oops"', '"numpy"']:
            with self.assertRaises(ValueError):
                runtime.metadata(f"# /// script\n# dependencies = {data}\n# ///")
        with self.assertRaises(ValueError):
            runtime.metadata("# /// script\n# ///\n" * 2)


if __name__ == "__main__":
    unittest.main()
