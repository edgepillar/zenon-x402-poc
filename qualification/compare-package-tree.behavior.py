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


class SourceLock(unittest.TestCase):
    def setUp(self):
        self.project = dict(dependencies={"@scope/example": "2"})
        self.rows = {
            "": self.project.copy(),
            OUTER: dict(version="2", resolved="registry/2", integrity="digest-2", dependencies={"example": "1"}),
            INNER: dict(version="1", resolved="registry/1", integrity="digest-1", dependencies={"@scope/example": "2"}),
        }
        self.files = {OUTER + "/package.json", INNER + "/package.json", INNER + "/esm/package.json"}
        self.stages = []

    def check(self):
        return tool["source_lock_coverage"](self.project, self.rows, sorted(self.files), self.stages.append)

    def refused(self, stage):
        with self.assertRaises(ValueError):
            self.check()
        self.assertEqual(self.stages[-1], stage)

    def test_nested_scope_hoisted_cycle_and_unused_rows(self):
        self.rows["node_modules/unused"] = dict(dev=True)
        self.assertEqual(self.check(), dict(runtimeLockEntries=2, runtimeEdgesChecked=3, packageRootsCovered=2,
                                            nestedPackageRoots=1, packageFilesPlanned=3))

    def test_nearest_copy_cannot_fall_through_to_a_usable_ancestor(self):
        self.rows["node_modules/example"] = self.rows[INNER]
        for changes in (dict(dev=True), dict(optional=True), dict(devOptional=True), dict(link=True),
                        dict(dev=0), dict(integrity=""), dict(resolved=None), dict(version=" ")):
            with self.subTest(changes=changes):
                self.rows[INNER] = dict(self.rows["node_modules/example"], **changes)
                self.refused("SOURCE_LOCK_001_EDGE_001")
        del self.rows[INNER]
        self.refused("PACKAGE_001_RUNTIME")

    def test_missing_required_edge_even_outside_selected_files(self):
        self.rows[INNER]["dependencies"]["not-in-lock"] = "1"
        self.refused("SOURCE_LOCK_002_EDGE_002")

    def test_optional_and_peer_only_edges_do_not_qualify(self):
        self.rows[OUTER]["optionalDependencies"] = {"example": "1"}
        self.refused("PACKAGE_001_RUNTIME")
        del self.rows[OUTER]["optionalDependencies"]
        self.rows[OUTER]["peerDependencies"] = self.rows[OUTER].pop("dependencies")
        self.refused("PACKAGE_001_RUNTIME")

    def test_project_declarations_must_match_the_lock(self):
        self.rows[""] = dict(dependencies={"@scope/example": "3"})
        self.refused("SOURCE_LOCK_PROJECT")

    def test_development_only_core_or_zod_stops_before_reading_an_installation(self):
        repo = tool["HERE"].parent
        digest = harness["pin"](encode(harness["source_pin_plan"](repo)))["sha256"]
        check = tool["compare"]
        decode_lock = tool["lock_rows"]
        for package in ("@x402/core", "zod"):
            def changed(raw):
                rows = decode_lock(raw)
                rows["node_modules/" + package]["dev"] = True
                return rows

            inspect = Mock()
            with self.subTest(package=package), patch.dict(check.__globals__, lock_rows=changed, compare_tree=inspect):
                with self.assertRaises(ValueError):
                    check(None, digest, False, self.stages.append, fresh=True)
                inspect.assert_not_called()
                self.assertRegex(self.stages[-1], r"^SOURCE_LOCK_\d{3}_EDGE_\d{3}$")

    def test_invalid_name_cannot_select_a_lock_location(self):
        for name in ("../other", "other/node_modules/example", "@scope/..", "node_modules", "a\\b", ""):
            with self.subTest(name=name):
                self.rows[OUTER]["dependencies"] = {name: "1"}
                self.refused("SOURCE_LOCK_001_EDGE_001")

    def test_current_plans_never_inspect_an_installation(self):
        original = Path.lstat

        def source_only(path):
            self.assertNotIn("node_modules", path.parts)
            return original(path)

        with patch.object(Path, "lstat", source_only):
            for retained in (False, True):
                rows = harness["source_pin_plan"](tool["HERE"].parent, retained_funding=retained)
                digest = harness["pin"](encode(rows))["sha256"]
                args = ["--source-pins-sha256", digest, "--source-lock"]
                out = io.StringIO()
                with redirect_stdout(out):
                    self.assertEqual(tool["cli"](args + (["--retained-funding"] if retained else [])), 0)
                self.assertEqual(tool["decode"](out.getvalue().encode()), dict(
                    status="SOURCE_PACKAGE_LOCK_MATCHED", sourcePinsSha256=digest, retainedFunding=retained,
                    moduleAdmission="NOT_ESTABLISHED", applicationProgramsExecuted=0, installedFilesChecked=0,
                    runtimeLockEntries=110, runtimeEdgesChecked=212, packageRootsCovered=74,
                    nestedPackageRoots=5, packageFilesPlanned=404))

    def test_cli_refuses_mixed_modes_and_wrong_plan_without_a_partial_receipt(self):
        args = ["--source-pins-sha256", "0" * 64, "--source-lock"]
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            self.assertEqual(tool["cli"](args + ["--fresh-install"]), 1)
            self.assertEqual(tool["cli"](args + ["--installation-root", str(TREE)]), 1)
            self.assertEqual(tool["cli"](args), 1)
        self.assertEqual(out.getvalue(), "")
        self.assertEqual(err.getvalue(), "PACKAGE_TREE_COMPARISON_UNKNOWN\nstage=ARGUMENTS\n" * 2
                         + "PACKAGE_TREE_COMPARISON_UNKNOWN\nstage=SOURCE_PLAN\n")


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
        self.inodes = {}

    def metadata(self, path, cap, private):
        self.assertFalse(private)
        name = str(path.relative_to(TREE))
        raw = self.read(path, cap)
        self.assertLessEqual(len(raw), cap)
        return SimpleNamespace(st_dev=1, st_ino=self.inodes.setdefault(name, 10 + len(self.inodes)),
                               st_uid=2, st_mode=stat.S_IFREG | 0o644, st_size=len(raw), st_mtime_ns=4, st_ctime_ns=5)

    def read(self, path, cap):
        key = str(path.relative_to(TREE))
        if key == tool["HIDDEN"]:
            return self.hidden or encode(dict(lockfileVersion=3, packages=self.observed))
        if key not in self.files:
            raise FileNotFoundError(str(path))
        return self.files[key]

    def compare(self, *, fresh=False):
        check = tool["compare_tree"]
        with patch.dict(check.__globals__, installation_identity=lambda _: self.identities.pop(0)), \
                patch.dict(harness, checked=self.read, optional_lstat=self.scopes.get, checked_stat=self.metadata), \
                patch.dict(harness["read_pinned_source"].__globals__, checked=self.read):
            return check(TREE, self.pins, self.formats, self.expected, self.stages.append, fresh=fresh)

    def refused(self, stage, *, fresh=False):
        with self.assertRaises((ValueError, OSError)):
            self.compare(fresh=fresh)
        self.assertEqual(self.stages[-1], stage)

    def test_nested_copy_and_inner_scope(self):
        result = self.compare()
        self.assertEqual(result["packageRootsCompared"], 2)
        self.assertEqual(result["manifestsChecked"], 3)
        self.assertEqual(result["devFlagDifferences"], [])

    def test_dev_difference_reports_only_the_manifest_position(self):
        self.observed[INNER]["dev"] = True
        self.assertEqual(self.compare()["devFlagDifferences"], [5])

    def test_matching_locks_cannot_override_the_selected_manifest(self):
        for field in ("dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta"):
            with self.subTest(field=field):
                self.identities = [1]
                self.expected[INNER] = dict(self.observed[INNER], **{field: {"other": "2"}})
                self.observed[INNER] = self.expected[INNER]
                self.refused("PACKAGE_005_LOCK")
                del self.expected[INNER][field]

    def test_unselected_hidden_records_never_choose_files(self):
        self.observed["node_modules/unselected"] = dict(version="1")
        self.assertEqual(self.compare()["packageFilesChecked"], len(self.pins))

    def test_fresh_install_reports_the_exact_hidden_bytes_across_checks(self):
        self.expected[""] = {}
        first = self.compare(fresh=True)
        self.identities = [1, 1]
        self.hidden = encode(dict(lockfileVersion=3, packages=self.observed)) + b" "
        second = self.compare(fresh=True)
        self.assertEqual(second["installedLockSha256"], harness["pin"](self.hidden)["sha256"])
        self.assertNotEqual(first.pop("installedLockSha256"), second.pop("installedLockSha256"))
        self.assertNotEqual(first.pop("installationSnapshotSha256"), second.pop("installationSnapshotSha256"))
        self.assertEqual(first, second)

    def test_same_bytes_in_another_installation_or_file_do_not_repeat_the_snapshot(self):
        self.expected[""] = {}
        self.identities = [1, 1, 1, 1, 2, 2]
        original = self.compare(fresh=True)
        self.assertEqual(original, self.compare(fresh=True))
        snapshot = original.pop("installationSnapshotSha256")
        self.assertRegex(snapshot, r"^[0-9a-f]{64}$")
        self.assertNotIn("node_modules", str(original))
        for name in (None, tool["HIDDEN"], *self.files):
            with self.subTest(replaced=name):
                if name is not None:
                    self.identities = [1, 1]
                    self.inodes[name] += 100
                current = self.compare(fresh=True)
                self.assertNotEqual(current.pop("installationSnapshotSha256"), snapshot)
                self.assertEqual(current, original)
                if name is not None:
                    self.inodes[name] -= 100

    def test_replacement_during_the_final_file_sweep_refuses_the_entire_comparison(self):
        self.expected[""] = {}
        metadata = self.metadata
        for name, stage in ((tool["HIDDEN"], "INSTALLATION_LOCK_IDENTITY"), (INNER + "/index.js", "PACKAGE_004_IDENTITY")):
            def replace(path, cap, private):
                info = metadata(path, cap, private)
                if path == TREE / name:
                    self.inodes[name] += 1
                return info

            with self.subTest(replaced=name):
                self.metadata = replace
                self.identities = [1, 1]
                self.refused(stage, fresh=True)

    def test_fresh_install_rejects_extra_locations_before_file_reads(self):
        self.expected[""] = {}
        self.observed["node_modules/other"] = self.observed[INNER]
        self.files.clear()
        self.refused("INSTALLATION_LOCK_LAYOUT", fresh=True)

    def test_fresh_install_cannot_omit_a_selected_optional_package(self):
        self.expected[""] = {}
        self.expected[INNER]["optional"] = True
        del self.observed[INNER]
        self.refused("INSTALLATION_LOCK_002", fresh=True)

    def test_fresh_install_rejects_dev_drift_even_for_matching_bytes(self):
        self.expected[""] = {}
        self.observed[OUTER]["dev"] = True
        self.refused("INSTALLATION_LOCK_001", fresh=True)

    def test_fresh_install_checks_dependencies_outside_both_catalogs(self):
        self.expected[""] = {}
        name = "node_modules/other"
        row = self.expected[name] = dict(version="3", resolved="registry/3", integrity="digest-3")
        for change in (None, dict(version="4"), dict(resolved="other"), dict(integrity="other"),
                       dict(dev=0), dict(devOptional=True), dict(optional=True), dict(link=True)):
            with self.subTest(change=change):
                self.identities = [1]
                if change is not None:
                    self.observed[name] = dict(row, **change)
                self.refused("INSTALLATION_LOCK_003", fresh=True)

    def test_fresh_install_still_checks_manifests_and_file_bytes(self):
        self.expected[""] = {}
        self.observed[OUTER]["version"] = self.expected[OUTER]["version"] = "3"
        self.refused("PACKAGE_003_LOCK", fresh=True)
        self.identities = [1]
        self.files[OUTER + "/esm/index.js"] = b"export default 2"
        self.refused("PACKAGE_001_DIGEST", fresh=True)

    def test_current_catalog_layout_with_and_without_optional_entries(self):
        # Use the current paths, types and lock. All installed bytes and
        # their comparison pins are synthetic, including the hidden lock.
        repo = tool["HERE"].parent
        self.expected = tool["lock_rows"]((repo / "package-lock.json").read_bytes())
        self.observed = {key: row for key, row in self.expected.items() if key}
        optional = {key for key, row in self.observed.items() if row.get("optional")}
        self.assertEqual(optional, {"node_modules/bufferutil", "node_modules/utf-8-validate"})
        positions = [i for i, name in enumerate(sorted(self.observed), 1) if name in optional]
        fixture = runpy.run_path(str(tool["HERE"] / "package-scope.fixture.py"))
        self.files = {}
        for path, (entry, _) in harness["CATALOG_PROFILES"].items():
            selected, formats = harness["catalog_selection"]((repo / path).read_bytes(), entry)
            if self.files:
                self.assertEqual(self.formats, formats)
                continue
            self.formats = formats
            for name in formats:
                raw = fixture["package_bytes"](name, selected[name]["bytes"])
                root = tool["package_root"](name)
                if name == root + "/package.json":
                    record = tool["decode"](raw)
                    record.update(name=root.rsplit("node_modules/", 1)[1], version=self.expected[root]["version"])
                    for field in ("dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta"):
                        if field in self.expected[root]:
                            record[field] = self.expected[root][field]
                    raw = encode(record).ljust(len(raw))
                    self.assertEqual(len(raw), selected[name]["bytes"])
                self.files[name] = raw
        self.pins = {name: harness["pin"](raw) for name, raw in self.files.items()}
        result = self.compare(fresh=True)
        self.assertEqual((result["packageFilesChecked"], result["manifestsChecked"], result["packageRootsCompared"],
                          result["absentScopesChecked"], result["lockEntriesCompared"]), (404, 77, 74, 66, 112))
        self.assertEqual(result["omittedOptionalEntries"], [])
        self.assertEqual(set(self.inodes), set(self.files) | {tool["HIDDEN"]})
        for key in optional:
            del self.observed[key]
        self.identities = [1, 1]
        result = self.compare(fresh=True)
        self.assertEqual((result["lockEntriesCompared"], result["omittedOptionalEntries"]), (110, positions))

    def test_fresh_cli_uses_only_the_source_checkout_and_refuses_mixed_arguments(self):
        out, err = io.StringIO(), io.StringIO()
        digest = harness["pin"](encode(harness["source_pin_plan"](tool["HERE"].parent)))["sha256"]
        inspect = Mock(side_effect=FileNotFoundError(str(TREE)))
        args = ["--source-pins-sha256", digest, "--fresh-install"]
        with redirect_stdout(out), redirect_stderr(err), \
                patch.dict(tool["compare"].__globals__, installation_identity=inspect):
            self.assertEqual(tool["cli"](args + ["--installation-root", str(TREE)]), 1)
            self.assertEqual(tool["cli"]([*args[:2], "--installation-root", str(TREE), "--fresh-install"]), 1)
            inspect.assert_not_called()
            self.assertEqual(tool["cli"](args), 1)
        inspect.assert_called_once_with(tool["HERE"].parent)
        self.assertEqual(out.getvalue(), "")
        self.assertEqual(err.getvalue(), "PACKAGE_TREE_COMPARISON_UNKNOWN\nstage=ARGUMENTS\n" * 2
                         + "PACKAGE_TREE_COMPARISON_UNKNOWN\nstage=INSTALLATION\n")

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
        self.expected[""] = {}
        self.identities = [1]
        self.refused("PACKAGE_004_MISSING", fresh=True)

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
