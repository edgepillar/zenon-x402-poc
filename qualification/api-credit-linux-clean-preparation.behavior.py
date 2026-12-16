"""Exercise the real DATA producer, manifest builder and owner with a memory-only task."""
import io
import json
import os
from pathlib import Path
import runpy
import stat
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


HERE = Path(__file__).resolve().parent
RUNNER = runpy.run_path(str(HERE / "api-credit-linux-acceptance.py"))
BUILDER = runpy.run_path(str(HERE / "prepare-clean-manifest.py"))
encode, pin = RUNNER["canonical_line"], RUNNER["pin"]


def declared_example():
    example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
    node, limit = example["node_line"], RUNNER["PREFLIGHT_INPUT_CAP"]
    inputs = json.loads(node(("--input-type=module", "--eval", example["EXAMPLE"]), b"", limit))
    # The original DATA fixture has an opaque placeholder. Set only the
    # timing fields used by preparation. This cannot pass proof verification.
    provider = json.loads(inputs["providerProfile"])
    provider["funding"]["authorityRecord"] = encode(dict(
        maximumInitialAgeSeconds=15, maximumFutureSkewSeconds=1))[:-1].decode()
    inputs["providerProfile"] = encode(provider)[:-1].decode()
    prepared = node(("qualification/api-credit-linux-acceptance-preflight.mjs", "--prepare-clean-fixtures"),
                    encode(inputs), limit)
    receipt = json.loads(prepared)
    original = json.loads(receipt["commands"].splitlines()[3])["input"]["originalPayment"]
    tx = original["expectedPins"]["binding"]["paymentHash"]
    key = json.loads(inputs["providerActivation"])["argument"]["recordKey"]
    expires = RUNNER["read_fixture_purchase_terms"](json.loads(inputs["runProfile"]))["expiresAt"]
    issued = expires // 1000 - 10
    evidence = dict(transactionId="zenontx:" + tx, inclusionEvidence=dict(transactionHash=tx), expiresAt=expires)
    attestation_id = "sha256:" + "b" * 64
    observer = encode(dict(version=2, observations=[dict(expectedRevision=0, reply="declared")],
                           attestation=dict(observerRevision=1, outboxRevision=1,
                               request=dict(recordKey=key, attestationId=attestation_id, unsignedFundingEvidence=evidence),
                               envelope=dict(attestationId=attestation_id, issuedAt=issued, validUntil=issued + 7))))
    plan = RUNNER["source_pin_plan"](HERE.parent)
    selection = dict(version=1, profiles={name: inputs[name] for name in RUNNER["PREPARED_PROFILES"]},
                     sourcePinsSha256=pin(encode(plan))["sha256"], node=dict(path="/declared/node", **pin(b"node")),
                     bootstrapMs=5000, totalMs=15000, preparedPin=pin(prepared), observerPin=pin(observer),
                     privatePins={name: pin(bytes(low)) for name, (low, _) in RUNNER["PRIVATE_FIXTURE_SIZES"].items()})
    return selection, prepared, observer, plan


class CleanPreparation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.selection, cls.prepared, cls.observer, cls.plan = declared_example()
        cls.line = encode(cls.selection)
        cls.frames = cls.line + cls.prepared + cls.observer
        cls.manifest = BUILDER["build_manifest"](io.BytesIO(cls.frames), pin(cls.line)["sha256"], RUNNER)

    def setUp(self):
        self.task = SimpleNamespace(scratch=Path("/synthetic"), write=Mock(side_effect=self.write))
        self.files = {}
        self.info = SimpleNamespace(st_uid=os.getuid(), st_mode=stat.S_IFDIR | 0o700, st_dev=123)
        self.ports = dict(checked=Mock(side_effect=self.read), optional_lstat=Mock(side_effect=self.lookup),
                          spending_available_bytes=Mock(return_value=2**40), source_pin_plan=Mock(return_value=self.plan),
                          binary_pin=Mock(), bounded_stage=Mock())
        self.digest = pin(self.manifest)["sha256"]

    def lookup(self, path):
        return self.info if str(path.relative_to(self.task.scratch)) in (
            "funding", "budget", "provider", "provider/observers") else None

    def write(self, name, raw, *, disposable):
        self.assertIs(disposable, False)
        self.assertNotIn(name, self.files)
        self.files[name] = raw
        return self.task.scratch / name

    def read(self, path, limit, private):
        self.assertTrue(private)
        self.assertEqual(path.parent, self.task.scratch)
        raw = self.manifest if path.name == "manifest.private.json" else self.files[path.name]
        self.assertLessEqual(len(raw), limit)
        return raw

    def stage(self, **changes):
        operation = RUNNER["stage_clean_fixtures"]
        inputs = BUILDER["reviewed_staging_inputs"](io.BytesIO(self.frames), runner=RUNNER,
            selection_sha256=pin(self.line)["sha256"], manifest_sha256=self.digest)
        self.task.write.assert_not_called()
        with patch.dict(operation.__globals__, self.ports), patch.object(Path, "stat", return_value=self.info), \
                patch.object(Path, "lstat", return_value=self.info), patch.object(Path, "iterdir", side_effect=lambda: iter(())):
            return operation(self.task, **{**inputs, **changes})

    def test_round_trip(self):
        manifest = json.loads(self.manifest)
        self.assertEqual((manifest["version"], len(manifest["fixturePins"])), (11, 17))
        self.assertEqual(manifest["sourcePins"], self.plan)
        summary = self.stage()
        self.assertEqual(summary["status"], "CLEAN_TEXT_INPUTS_STAGED")
        self.assertEqual(summary["manifestPin"], pin(self.manifest))
        self.assertEqual(summary["files"], 14)
        self.assertEqual(summary["bytes"], sum(map(len, self.files.values())))
        self.assertEqual(set(self.files), {RUNNER["FILES"][name] for name in RUNNER["CAPS"]})
        for name in RUNNER["CAPS"]:
            self.assertEqual(pin(self.files[RUNNER["FILES"][name]]), manifest["fixturePins"][name])
        self.assertEqual(self.ports["checked"].call_count, 15)
        self.ports["bounded_stage"].assert_not_called()
        self.ports["binary_pin"].assert_not_called()

    def test_frame_boundaries_and_independent_review(self):
        for frames in (self.frames[:-1], self.frames + b"x", self.line + self.observer + self.prepared,
                       b'{"version":1,' + self.frames[1:]):
            with self.assertRaises(ValueError):
                BUILDER["build_manifest"](io.BytesIO(frames), pin(frames.splitlines(keepends=True)[0])["sha256"], RUNNER)
        for change in (dict(bootstrapMs=5001), dict(node=dict(path="/other/node", **pin(b"other")))):
            line = encode({**self.selection, **change})
            with self.assertRaises(ValueError):
                BUILDER["reviewed_staging_inputs"](io.BytesIO(line + self.prepared + self.observer), runner=RUNNER,
                    selection_sha256=pin(line)["sha256"], manifest_sha256=self.digest)
        self.task.write.assert_not_called()

    def test_cli_emits_only_a_complete_manifest_after_input_checks(self):
        main = BUILDER["main"]
        for frames, digest, valid in ((self.frames, pin(self.line)["sha256"], True),
                                      (self.frames, "0" * 64, False),
                                      (self.frames[:-1], pin(self.line)["sha256"], False),
                                      (self.frames + b"x", pin(self.line)["sha256"], False)):
            output, errors = io.BytesIO(), io.StringIO()
            system = SimpleNamespace(argv=["prepare-clean-manifest.py", "--selection-sha256", digest],
                                     stdin=SimpleNamespace(buffer=io.BytesIO(frames)),
                                     stdout=SimpleNamespace(buffer=output), stderr=errors)
            with patch.dict(main.__globals__, sys=system):
                self.assertEqual(main(), 0 if valid else 1)
            self.assertEqual(output.getvalue(), self.manifest if valid else b"")
            self.assertEqual(errors.getvalue(), "" if valid else "CLEAN_MANIFEST_PREPARATION_UNKNOWN\n")

    def test_manifest_requires_independent_binary_pins_and_source_plan(self):
        for change in (dict(privatePins={}), dict(sourcePinsSha256="0" * 64),
                       dict(privatePins={**self.selection["privatePins"], "credential": pin(b"short")}),
                       dict(privatePins={**self.selection["privatePins"], "unexpected": pin(b"extra")})):
            line = encode({**self.selection, **change})
            frames = io.BytesIO(line + self.prepared + self.observer)
            with self.assertRaises(ValueError):
                BUILDER["build_manifest"](frames, pin(line)["sha256"], RUNNER)

    def test_repinned_receipt_still_checks_history_replies_and_rpc(self):
        for name in ("version", "nativeExecutions", "recordedHistoryInputPin", "runReplies", "rpcFixture",
                     "expectedRpcCalls", "minimumProviderJournalBytes"):
            receipt = json.loads(self.prepared)
            if name == "runReplies":
                rows = receipt[name].splitlines(keepends=True)
                rows[-2], rows[-3] = rows[-3], rows[-2]
                receipt[name] = "".join(rows)
            elif name == "rpcFixture":
                rpc = json.loads(receipt[name])
                rpc["buyerPort"] = rpc["providerPort"]
                receipt[name] = encode(rpc)[:-1].decode()
            elif name == "recordedHistoryInputPin":
                receipt[name]["sha256"] = "0" * 64
            elif name == "expectedRpcCalls":
                receipt[name]["/"] += 1
            else:
                receipt[name] = {"version": 1, "nativeExecutions": False, "minimumProviderJournalBytes": 0}[name]
            if name in receipt["fixturePins"]:
                receipt["fixturePins"][name] = pin(receipt[name].encode())
            prepared = encode(receipt)
            line = encode({**self.selection, "preparedPin": pin(prepared)})
            with self.subTest(name=name), self.assertRaises(ValueError):
                BUILDER["build_manifest"](io.BytesIO(line + prepared + self.observer), pin(line)["sha256"], RUNNER)

    def test_observer_and_time_window(self):
        for name in ("transactionId", "recordKey", "validUntil"):
            observer = json.loads(self.observer)
            declared = observer["attestation"]
            if name == "transactionId":
                declared["request"]["unsignedFundingEvidence"][name] = "zenontx:" + "0" * 64
            elif name == "recordKey":
                declared["request"][name] = "sha256:" + "0" * 64
            else:
                declared["envelope"][name] = declared["envelope"]["issuedAt"]
            raw = encode(observer)
            line = encode({**self.selection, "observerPin": pin(raw)})
            with self.subTest(name=name), self.assertRaises(ValueError):
                BUILDER["build_manifest"](io.BytesIO(line + self.prepared + raw), pin(line)["sha256"], RUNNER)

    def test_changed_inputs_fail_before_first_write(self):
        for change in (dict(profiles={**self.selection["profiles"], "ledgerProfile": "{}"}),
                       dict(prepared=self.prepared[:-1]), dict(observer_preparation=self.observer + b" "),
                       dict(manifest_sha256="0" * 64)):
            with self.assertRaises(ValueError):
                self.stage(**change)
        self.ports["source_pin_plan"].return_value = self.plan[:-1]
        with self.assertRaises(ValueError):
            self.stage()
        self.task.write.assert_not_called()

    def test_room_for_every_file_and_no_collision(self):
        pins = json.loads(self.manifest)["fixturePins"]
        spending = json.loads(self.selection["profiles"]["runProfile"])["spendingFile"]
        floor = RUNNER["spending_required_bytes"](spending["filePolicy"])
        room = floor + sum(pins[k]["bytes"] for k in RUNNER["CAPS"])
        self.ports["spending_available_bytes"].return_value = room - 1
        with self.assertRaises(ValueError):
            self.stage()
        self.ports["spending_available_bytes"].return_value = room
        self.ports["optional_lstat"].side_effect = lambda path: (
            self.info if path.name == "observer-preparation.json" else self.lookup(path))
        with self.assertRaises(ValueError):
            self.stage()
        self.task.write.assert_not_called()
        self.ports["optional_lstat"].side_effect = self.lookup
        self.ports["spending_available_bytes"].side_effect = (room, floor)
        self.assertEqual(self.stage()["files"], 14)

    def test_failed_write_preserves_partial_output(self):
        def fail(name, raw, *, disposable):
            if len(self.files) == 2:
                raise OSError()
            return self.write(name, raw, disposable=disposable)

        self.task.write.side_effect = fail
        with self.assertRaises(OSError):
            self.stage()
        self.assertEqual((len(self.files), self.task.write.call_count), (2, 3))

    def test_readback_failure_does_not_rewrite(self):
        self.ports["checked"].side_effect = lambda path, limit, private: (
            b"changed" if path.name == "observer-preparation.json" else self.read(path, limit, private))
        with self.assertRaises(ValueError):
            self.stage()
        self.assertEqual((len(self.files), self.task.write.call_count), (14, 14))

    def test_post_write_capacity_failure_keeps_the_complete_set(self):
        self.ports["spending_available_bytes"].side_effect = (2**40, 0)
        with self.assertRaises(ValueError):
            self.stage()
        self.assertEqual((len(self.files), self.task.write.call_count), (14, 14))
        self.assertEqual(self.ports["checked"].call_count, 15)


if __name__ == "__main__":
    unittest.main()
