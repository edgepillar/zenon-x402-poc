"""Check the reviewed runtime lock and compare npm trees without loading packages.

The source check needs no installation. The diagnostic can inspect another
checkout. The fresh-install check only accepts this checkout. Neither uses
the installed lock to choose file paths.
"""
from collections import deque
import json
from pathlib import Path, PurePosixPath
import re
import runpy
import stat
import sys


HERE = Path(__file__).resolve().parent
HARNESS = runpy.run_path(str(HERE / "api-credit-linux-acceptance.py"))
require, encode = HARNESS["require"], HARNESS["canonical_line"]
HIDDEN = "node_modules/.package-lock.json"


def decode(raw):
    return json.loads(raw.decode("utf-8-sig"), object_pairs_hook=HARNESS["unique_json_members"],
                      parse_constant=HARNESS["reject_json_constant"])


def lock_rows(raw):
    lock = decode(raw)
    require(type(lock) is dict and type(lock.get("lockfileVersion")) is int and lock["lockfileVersion"] == 3)
    rows = lock.get("packages")
    require(type(rows) is dict and 0 < len(rows) <= 512)
    return rows


def package_root(name):
    # The last dependency boundary also handles nested copies. Inner ESM
    # scope manifests do not identify separate npm packages.
    prefix, boundary, tail = name.rpartition("node_modules/")
    parts = tail.split("/")
    count = 2 if tail.startswith("@") else 1
    require(boundary and (not prefix or prefix.endswith("/")) and len(parts) > count)
    return prefix + boundary + "/".join(parts[:count])


def locked_dependency(rows, parent, name):
    # Location lookup in this project's npm v3 lock, never a filesystem walk.
    # A nearer record shadows its ancestors even when that record is invalid.
    require(re.fullmatch(r"(?:@[a-z0-9_][a-z0-9_.-]*/)?[a-z0-9_][a-z0-9_.-]*", name))
    require("node_modules" not in name.split("/"))
    while True:
        candidate = (parent + "/" if parent else "") + "node_modules/" + name
        if candidate in rows:
            return candidate
        require(parent)
        parent = parent.rpartition("node_modules/")[0].rstrip("/")


def check_declarations(manifest, record):
    require(type(manifest) is dict and type(record) is dict)
    for field in ("dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta"):
        declared = manifest.get(field, {})
        require(type(declared) is dict and encode(declared) == encode(record.get(field, {})))


def source_lock_coverage(project, rows, files, mark):
    mark("SOURCE_LOCK_PROJECT")
    check_declarations(project, rows.get(""))
    positions = {name: i for i, name in enumerate(sorted(rows))}
    pending, reached, edges = deque([""]), set(), 0
    while pending:
        parent = pending.popleft()
        stage = f"SOURCE_LOCK_{positions[parent]:03d}"
        mark(stage)
        row = rows[parent]
        required, optional = row.get("dependencies", {}), row.get("optionalDependencies", {})
        require(type(required) is dict and type(optional) is dict)
        # Optional overrides and peer-only edges cannot prove that a package
        # belongs to the mandatory runtime graph.
        for index, name in enumerate(sorted(required.keys() - optional.keys()), 1):
            mark(f"{stage}_EDGE_{index:03d}")
            require(type(required[name]) is str and required[name].strip())
            target = locked_dependency(rows, parent, name)
            edges += 1
            if target in reached:
                continue
            record = rows[target]
            require(type(record) is dict)
            for field in ("version", "resolved", "integrity"):
                require(type(record.get(field)) is str and record[field].strip())
            for flag in ("dev", "devOptional", "optional", "link"):
                require(record.get(flag, False) is False)
            reached.add(target)
            pending.append(target)

    roots = set()
    for index, name in enumerate(files, 1):
        mark(f"PACKAGE_{index:03d}_RUNTIME")
        package = package_root(name)
        require(package in reached and package + "/package.json" in files)
        roots.add(package)
    return dict(runtimeLockEntries=len(reached), runtimeEdgesChecked=edges, packageRootsCovered=len(roots),
                nestedPackageRoots=sum(name.count("node_modules/") > 1 for name in roots),
                packageFilesPlanned=len(files))


def compare_record(root, manifest, expected, observed):
    require(type(expected) is dict and type(observed) is dict)
    check_declarations(manifest, expected)
    require(manifest.get("name") == root.rsplit("node_modules/", 1)[1])
    require(manifest.get("version") == expected.get("version"))
    for field in ("version", "resolved", "integrity"):
        require(type(expected.get(field)) is str and expected[field])
    # Keep a development-only installation visible even when npm selected
    # exactly the same artifacts. Compare every other field including types.
    source, installed = expected.copy(), observed.copy()
    source_dev = source.pop("dev", False)
    installed_dev = installed.pop("dev", False)
    require(type(source_dev) is bool and type(installed_dev) is bool and encode(source) == encode(installed))
    return source_dev != installed_dev


def installation_identity(tree):
    for directory in (*reversed(tree.parents), tree):
        require(stat.S_ISDIR(directory.lstat().st_mode))
    info = (tree / "node_modules").lstat()
    require(stat.S_ISDIR(info.st_mode))
    return HARNESS["identity"](info), info.st_ctime_ns


def file_identity(path, limit):
    info = HARNESS["checked_stat"](path, limit, False)
    return (*HARNESS["identity"](info), info.st_ctime_ns)


def check_fresh_lock(expected, installed, roots, mark):
    # An npm v3 hidden lock omits the project itself. Reject unreviewed
    # locations before looking at their values. Never walk the installed tree.
    mark("INSTALLATION_LOCK_LAYOUT")
    dependencies = sorted(expected.keys() - {""})
    require("" in expected and roots <= expected.keys() and installed.keys() <= set(dependencies))
    omitted = []
    for index, name in enumerate(dependencies, 1):
        mark(f"INSTALLATION_LOCK_{index:03d}")
        source = expected[name]
        require(type(source) is dict)
        if name not in installed:
            require(name not in roots and source.get("optional") is True)
            omitted.append(index)
            continue
        row = installed[name]
        require(type(row) is dict)
        for field in ("version", "resolved", "integrity"):
            require(type(source.get(field)) is str and source[field] and row.get(field) == source[field])
        for flag in ("dev", "devOptional", "optional", "link"):
            value = source.get(flag, False)
            require(type(value) is bool and row.get(flag, False) is value)
    return dict(lockEntriesCompared=len(installed), omittedOptionalEntries=omitted)


def compare_tree(tree, files, formats, expected_lock, mark, *, fresh=False):
    mark("INSTALLATION")
    before = installation_identity(tree)
    mark("INSTALLATION_LOCK")
    if fresh:
        lock_id = file_identity(tree / HIDDEN, 2097152)
    hidden = HARNESS["checked"](tree / HIDDEN, 2097152)
    installed = lock_rows(hidden)
    positions = {name: i for i, name in enumerate(files, 1)}
    roots = {package_root(name) for name in files}
    require(all(root + "/package.json" in files for root in roots))
    extra = {}
    if fresh:
        extra = check_fresh_lock(expected_lock, installed, roots, mark)
        extra["installedLockSha256"] = HARNESS["pin"](hidden)["sha256"]

    def selected_identity(name):
        index = positions[name]
        mark(f"PACKAGE_{index:03d}_IDENTITY")
        try:
            return file_identity(tree / name, HARNESS["source_cap"](name))
        except FileNotFoundError:
            mark(f"PACKAGE_{index:03d}_MISSING")
            raise

    types, changed, identities = {}, [], {}
    for name, details in files.items():
        index = positions[name]
        if fresh:
            identities[name] = selected_identity(name)
        raw = HARNESS["read_pinned_source"](tree, name, details, index, mark)
        if name.endswith("/package.json"):
            mark(f"PACKAGE_{index:03d}_MANIFEST")
            types[name] = HARNESS["package_manifest_type"](raw)
            root = name.removesuffix("/package.json")
            if root in roots:
                mark(f"PACKAGE_{index:03d}_LOCK")
                if compare_record(root, decode(raw), expected_lock.get(root), installed.get(root)):
                    changed.append(index)
    HARNESS["check_js_formats"](formats, types, positions, mark)
    scopes = {str(p / "package.json") for name in files for p in PurePosixPath(name).parents if p.parts}
    absent = sorted(scopes - files.keys())
    for index, name in enumerate(absent, 1):
        mark(f"PACKAGE_SCOPE_{index:03d}")
        require(HARNESS["optional_lstat"](tree / name) is None)
    if fresh:
        # The same lock and selected bytes can occur in two different installs.
        # Keep machine-local details out of the report and exclude access times.
        for name, original in identities.items():
            require(selected_identity(name) == original)
        mark("INSTALLATION_LOCK_IDENTITY")
        require(file_identity(tree / HIDDEN, 2097152) == lock_id)
        extra["installationSnapshotSha256"] = HARNESS["pin"](encode([before, lock_id, identities]))["sha256"]
    mark("INSTALLATION_RECHECK")
    require(installation_identity(tree) == before and HARNESS["checked"](tree / HIDDEN, 2097152) == hidden)
    return dict(packageFilesChecked=len(files), packageBytesChecked=sum(row["bytes"] for row in files.values()),
                manifestsChecked=len(types), packageRootsCompared=len(roots), devFlagDifferences=changed,
                absentScopesChecked=len(absent), **extra)


def compare(tree, digest, retained, mark, *, fresh=False, source_only=False):
    require(not source_only or (tree is None and not fresh))
    mark("SOURCE_PLAN")
    repo = HERE.parent
    rows = HARNESS["source_pin_plan"](repo, retained_funding=retained)
    require(HARNESS["pin"](encode(rows))["sha256"] == digest)
    pins = dict(HARNESS["source_pin_details"](row) for row in rows)
    files = {k: v for k, v in pins.items() if k.startswith("node_modules/")}
    require(len(files) == 404 and sum(k.endswith("/package.json") for k in files) == 77)
    mark("CATALOGS")
    formats = None
    for path, (entry, _) in HARNESS["CATALOG_PROFILES"].items():
        raw = HARNESS["read_pinned_source"](repo, path, pins[path], None, mark)
        _, declared = HARNESS["catalog_selection"](raw, entry)
        require(list(declared) == list(files) and (formats is None or formats == declared))
        formats = declared
    mark("SOURCE_LOCK")
    lock = lock_rows(HARNESS["read_pinned_source"](repo, "package-lock.json", pins["package-lock.json"], None, mark))
    project = decode(HARNESS["read_pinned_source"](repo, "package.json", pins["package.json"], None, mark))
    coverage = source_lock_coverage(project, lock, files, mark)
    if source_only:
        result = dict(installedFilesChecked=0, **coverage)
        status = "SOURCE_PACKAGE_LOCK_MATCHED"
    else:
        result = compare_tree(repo if fresh else tree, files, formats, lock, mark, fresh=fresh)
        status = "FRESH_PACKAGE_TREE_COMPARED" if fresh else "PACKAGE_TREE_COMPARED"
    return dict(status=status, sourcePinsSha256=digest, retainedFunding=retained,
                moduleAdmission="NOT_ESTABLISHED", applicationProgramsExecuted=0, **result)


def cli(args):
    stage = "ARGUMENTS"

    def mark(value):
        nonlocal stage
        stage = value

    try:
        require(len(args) >= 3 and args[0] == "--source-pins-sha256")
        if args[2:] in (["--source-lock"], ["--source-lock", "--retained-funding"]):
            result = compare(None, args[1], len(args) == 4, mark, source_only=True)
        elif args[2:] == ["--fresh-install"]:
            result = compare(None, args[1], False, mark, fresh=True)
        else:
            require(len(args) in (4, 5) and args[2] == "--installation-root")
            require(len(args) == 4 or args[4] == "--retained-funding")
            tree = HARNESS["absolute_host_path"](args[3])
            require(tree != tree.parent)
            result = compare(tree, args[1], len(args) == 5, mark)
        print(encode(result).decode(), end="")
    except Exception:
        print(f"PACKAGE_TREE_COMPARISON_UNKNOWN\nstage={stage}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(cli(sys.argv[1:]))
