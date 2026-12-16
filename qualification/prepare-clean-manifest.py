"""Assemble a private v11 manifest from reviewed, bounded text inputs.

This preparation tool has no task writer, credential reader or launch mode.
The separate staging owner must review the manifest before using its digest.
"""
import json
from pathlib import Path
import re
import runpy
import sys


RUNNER = Path(__file__).resolve().with_name("api-credit-linux-acceptance.py")
SELECTION_LIMIT = 4 * 1024 * 1024


def _assemble(stream, selection_sha256, runner):
    require, pin = runner["require"], runner["pin"]
    require(type(selection_sha256) is str and re.fullmatch(r"[0-9a-f]{64}", selection_sha256) is not None)
    raw = stream.readline(SELECTION_LIMIT + 1)
    require(0 < len(raw) <= SELECTION_LIMIT and raw.endswith(b"\n") and pin(raw)["sha256"] == selection_sha256)
    selection = json.loads(raw.decode("utf-8"), object_pairs_hook=runner["unique_json_members"],
                           parse_constant=runner["reject_json_constant"])
    base = {"version", "node", "bootstrapMs", "totalMs", "sourcePinsSha256"}
    require(type(selection) is dict and set(selection) == base | {
        "profiles", "preparedPin", "observerPin", "privatePins"})
    require(type(selection["version"]) is int and selection["version"] == 1)
    private = selection["privatePins"]
    require(type(private) is dict and set(private) == set(runner["PRIVATE_FIXTURE_SIZES"]))
    for key, (low, high) in runner["PRIVATE_FIXTURE_SIZES"].items():
        runner["require_pin"](private[key], low, high)

    def selected_frame(name, limit):
        expected = selection[name]
        runner["require_pin"](expected, 1, limit)
        frame = stream.read(expected["bytes"])
        require(pin(frame) == expected)
        return frame

    prepared = selected_frame("preparedPin", runner["PREFLIGHT_INPUT_CAP"])
    observer = selected_frame("observerPin", runner["CAPS"]["observerPreparation"])
    require(stream.read(1) == b"")
    receipt = runner["read_clean_receipt"](prepared)
    pins = {**receipt["fixturePins"], "observerPreparation": selection["observerPin"], **private}
    runner["require_fixture_pins"](pins)
    runner["prepared_fixture_bytes"](selection["profiles"], receipt, pins, selection["totalMs"], observer)
    reviewed = {key: selection[key] for key in base}
    manifest = runner["prepare_candidate_manifest"](RUNNER.parents[1], {**reviewed, "fixturePins": pins})
    return manifest, dict(profiles=selection["profiles"], prepared=prepared, observer_preparation=observer)


def build_manifest(stream, selection_sha256, runner):
    manifest, _ = _assemble(stream, selection_sha256, runner)
    return manifest


def reviewed_staging_inputs(stream, *, selection_sha256, manifest_sha256, runner):
    """Recover the exact text inputs for stage_clean_fixtures after independent review."""
    require = runner["require"]
    require(type(manifest_sha256) is str and re.fullmatch(r"[0-9a-f]{64}", manifest_sha256) is not None)
    manifest, inputs = _assemble(stream, selection_sha256, runner)
    # The fixture pins alone cannot detect a changed runtime or launch budget.
    require(runner["pin"](manifest)["sha256"] == manifest_sha256)
    return dict(manifest_sha256=manifest_sha256, **inputs)


def main():
    try:
        if len(sys.argv) != 3 or sys.argv[1] != "--selection-sha256":
            raise ValueError()
        result = build_manifest(sys.stdin.buffer, sys.argv[2], runpy.run_path(str(RUNNER)))
        if sys.stdout.buffer.write(result) != len(result):
            raise OSError()
        sys.stdout.buffer.flush()
    except Exception:
        print("CLEAN_MANIFEST_PREPARATION_UNKNOWN", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
