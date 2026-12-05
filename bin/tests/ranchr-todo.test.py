"""Offline regression checks for the Todo card source."""
import importlib.machinery
import importlib.util
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

loader = importlib.machinery.SourceFileLoader("todo", str(pathlib.Path(__file__).parents[1] / "bin/ranchr-todo"))
spec = importlib.util.spec_from_loader(loader.name, loader)
assert spec is not None
todo = importlib.util.module_from_spec(spec)
loader.exec_module(todo)


class TodoTests(unittest.TestCase):
    def test_full_item_and_work_links(self):
        with tempfile.TemporaryDirectory() as folder:
            path = pathlib.Path(folder) / "TODO.md"
            path.write_text("""## P3: Essential
- [ ] A very long parent title [context: medium]
  - [x] Completed
  - [ ] [Child work](work/child/README.md)
    - [ ] Nested step
  - Evidence: supporting note

- [x] Not shown
  - [ ] Not attached
- [ ] [Parent work](work/parent/README.md)
## P4: Low
- [ ] Another item
""")
            cards = [todo.card(item, "TODO.md") for item in todo.parse(str(path))]
            self.assertEqual(len(cards), 3)
            card = cards[0]
            self.assertEqual(card["progress"], [1, 3])
            self.assertIn("  - [x] Completed", card["markdown"])
            self.assertIn("    - [ ] Nested step", card["markdown"])
            self.assertIn("Evidence: supporting note", card["markdown"])
            self.assertNotIn("Not shown", card["markdown"])
            self.assertEqual(card["index"], str(path))
            self.assertEqual(card["links"][0]["file"], str(path.parent / "work/child/README.md"))
            self.assertEqual(cards[1]["file"], str(path.parent / "work/parent/README.md"))

    def test_folder_override(self):
        with tempfile.TemporaryDirectory() as folder:
            root = pathlib.Path(folder) / "example"
            root.mkdir()
            subprocess.run(["git", "init", "-q", str(root)], check=True)
            (root / "todo").mkdir()
            (root / "todo/TODO.md").write_text("## P3: Essential\n- [ ] From the selected repo\n")
            output = subprocess.check_output(
                [sys.executable, loader.path],
                cwd=folder,
                env={**os.environ, "RANCHR_FOLDER": str(root)},
            )
            self.assertEqual(json.loads(output)["cards"][0]["title"], "From the selected repo")

    def test_empty_and_checked_items(self):
        with tempfile.TemporaryDirectory() as folder:
            path = pathlib.Path(folder) / "TODO.md"
            path.write_text("## P1: Rush\n- [x] Done\n")
            self.assertEqual(todo.parse(str(path)), [])


if __name__ == "__main__":
    unittest.main()
