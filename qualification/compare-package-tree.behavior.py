"""Read the checkout's source plan and exercise package reads in memory."""
from contextlib import redirect_stderr, redirect_stdout
import io
from pathlib import Path
import runpy
import stat
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


tool = runpy.run_path(str(Path(__file__).with_name("compare-package-tree.py")))
harness = tool["HARNESS"]
encode = tool["encode"]
TREE = Path("/model/installation")
OUTER = "node_modules/@scope/example"
INNER = OUTER + "/node_modules/example"


class PackageTree(unittest.TestCase):
    def setUp(self):
        self.files = {
            OUTER + "/esm/index.js": b"export default 1",
            OUTER + "/esm/package.json": b'{"type":"module"}',
            OUTER + "/package.json": b'{"name":"@scope/example","version":"2"}',
            INNER + "/index.js": b"module.exports = 1",
            INNER + "/package.json": b'{"name":"example","version":"1"}',
        }
        self.pins = {name: harness["pin"](raw) for name, raw in self.files.items()}
        self.formats = {k: "json" if k.endswith(".json") else "commonjs" for k in self.files}
        self.formats[OUTER + "/esm/index.js"] = "module"
        self.expected = {k: dict(version=v, resolved="registry/" + v, integrity="digest-" + v)
                         for k, v in ((OUTER, "2"), (INNER, "1"))}
        self.observed = {k: row.copy() for k, row in self.expected.items()}
        self.scopes = {}
        self.stages = []
        self.identities = [1, 1]
        self.hidden = None

    def read(self, path, cap):
        key = str(path.relative_to(TREE))
        if key == tool["HIDDEN"]:
            return self.hidden or encode(dict(lockfileVersion=3, packages=self.observed))
        if key not in self.files:
            raise FileNotFoundError(str(path))
        return self.files[key]

    def compare(self):
        check = tool["compare_tree"]
        with patch.dict(check.__globals__, installation_identity=lambda _: self.identities.pop(0)), \
                patch.dict(harness, checked=self.read, optional_lstat=self.scopes.get), \
                patch.dict(harness["read_pinned_source"].__globals__, checked=self.read):
            return check(TREE, self.pins, self.formats, self.expected, self.stages.append)

    def refused(self, stage):
        with self.assertRaises((ValueError, OSError)):
            self.compare()
        self.assertEqual(self.stages[-1], stage)

    def test_nested_copy_and_inner_scope(self):
        result = self.compare()
        self.assertEqual(result["packageRootsCompared"], 2)
        self.assertEqual(result["manifestsChecked"], 3)
        self.assertEqual(result["devFlagDifferences"], [])

    def test_dev_difference_reports_only_the_manifest_position(self):
        self.observed[INNER]["dev"] = True
        self.assertEqual(self.compare()["devFlagDifferences"], [5])

    def test_unselected_hidden_records_never_choose_files(self):
        self.observed["node_modules/unselected"] = dict(version="1")
        self.assertEqual(self.compare()["packageFilesChecked"], len(self.pins))

    def test_selected_versions_and_artifacts_must_match(self):
        for field in ("version", "resolved", "integrity", "link", "dev"):
            with self.subTest(field=field):
                self.identities = [1]
                self.observed[INNER] = dict(self.expected[INNER], **{field: "wrong"})
                self.refused("PACKAGE_005_LOCK")

    def test_ancestors_cannot_supply_the_nested_lock_row(self):
        del self.observed[INNER]
        self.refused("PACKAGE_005_LOCK")

    def test_installed_manifest_and_lock_must_agree(self):
        self.observed[OUTER]["version"] = self.expected[OUTER]["version"] = "3"
        self.refused("PACKAGE_003_LOCK")

    def test_duplicate_hidden_lock_member(self):
        self.hidden = b'{"lockfileVersion":3,"packages":{},"packages":{"unused":{}}}'
        self.refused("INSTALLATION_LOCK")

    def test_changed_file_despite_matching_lock(self):
        self.files[OUTER + "/esm/index.js"] = b"export default 2"
        self.refused("PACKAGE_001_DIGEST")

    def test_missing_file(self):
        del self.files[INNER + "/index.js"]
        self.refused("PACKAGE_004_MISSING")

    def test_wrong_nearest_scope(self):
        self.formats[OUTER + "/esm/index.js"] = "commonjs"
        self.refused("PACKAGE_001_FORMAT")

    def test_unexpected_scope(self):
        self.scopes[TREE / "node_modules/package.json"] = object()
        # Two unexpected locations under @scope sort before the top level.
        self.refused("PACKAGE_SCOPE_003")

    def test_hidden_lock_changed_between_reads(self):
        read = self.read

        def replace_after_read(path, cap):
            raw = read(path, cap)
            if path == TREE / tool["HIDDEN"]:
                self.hidden = raw + b"\n"
            return raw

        self.read = replace_after_read
        self.refused("INSTALLATION_RECHECK")

    def test_tree_replaced_during_comparison(self):
        self.identities = [1, 2]
        self.refused("INSTALLATION_RECHECK")

    def test_symlink_parent_stops_before_reading_children(self):
        directory = SimpleNamespace(st_mode=stat.S_IFDIR)
        link = SimpleNamespace(st_mode=stat.S_IFLNK)
        with patch.object(Path, "lstat", side_effect=[directory, link]) as inspect:
            with self.assertRaises(ValueError):
                tool["installation_identity"](TREE)
        self.assertEqual(inspect.call_count, 2)

    def test_wrong_source_digest_stops_before_installation_and_redacts_paths(self):
        out, err = io.StringIO(), io.StringIO()
        inspect = Mock()
        with redirect_stdout(out), redirect_stderr(err), \
                patch.dict(tool["compare"].__globals__, installation_identity=inspect):
            code = tool["cli"](["--source-pins-sha256", "0" * 64, "--installation-root", str(TREE)])
        inspect.assert_not_called()
        self.assertEqual((code, out.getvalue()), (1, ""))
        self.assertEqual(err.getvalue(), "PACKAGE_TREE_COMPARISON_UNKNOWN\nstage=SOURCE_PLAN\n")

    def test_installation_error_does_not_print_the_path(self):
        out, err = io.StringIO(), io.StringIO()
        digest = harness["pin"](encode(harness["source_pin_plan"](tool["HERE"].parent)))["sha256"]
        unavailable = Mock(side_effect=FileNotFoundError(str(TREE)))
        with redirect_stdout(out), redirect_stderr(err), \
                patch.dict(tool["compare"].__globals__, installation_identity=unavailable):
            code = tool["cli"](["--source-pins-sha256", digest, "--installation-root", str(TREE)])
        unavailable.assert_called_once_with(TREE)
        self.assertEqual((code, out.getvalue()), (1, ""))
        self.assertEqual(err.getvalue(), "PACKAGE_TREE_COMPARISON_UNKNOWN\nstage=INSTALLATION\n")


if __name__ == "__main__":
    unittest.main()
