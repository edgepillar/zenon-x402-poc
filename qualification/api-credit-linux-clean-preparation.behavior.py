"""Exercise the real DATA producer, manifest builder and owner with a memory-only task."""
from base64 import b64decode, b64encode, urlsafe_b64decode, urlsafe_b64encode
from contextlib import ExitStack, contextmanager, redirect_stderr, redirect_stdout
import io
from functools import partial
import json
import os
from pathlib import Path
import runpy
import stat
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


HERE = Path(__file__).resolve().parent
package_bytes = runpy.run_path(str(HERE / "package-scope.fixture.py"))["package_bytes"]
RUNNER = runpy.run_path(str(HERE / "api-credit-linux-acceptance.py"))
BUILDER = runpy.run_path(str(HERE / "prepare-clean-manifest.py"))
GENERATOR = runpy.run_path(str(HERE / "generate-clean-fixtures.py"))
CANDIDATE = GENERATOR["CANDIDATE"]
encode, pin = RUNNER["canonical_line"], RUNNER["pin"]


def prepare_fresh_cli(raw=None, *, schedule=False):
    example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
    cmd = (example["sys"].executable, "-I", "-S", "-B", "qualification/prepare-fresh-inputs.py")
    mode = "--schedule-sha256" if schedule else "--document-sha256"
    args = ("--template",) if raw is None else (mode, pin(raw)["sha256"])
    return example["_capture"]((*cmd, *args), b"ignored" if raw is None else raw, 2 * GENERATOR["LIMIT"])


def public_template_inputs():
    # Inert repeated bytes. The address encodes the zero prefix and the
    # first 19 bytes of SHA3-256 over 32 copies of 42. No key or TLS operation.
    return dict(version=1, payerAddress="z1qrg50pxpgvxg63p6npns4ehp63ejpa47e2zuph",
                payerPublicKey=b64encode(bytes([42]) * 32).decode(),
                capabilityPublicKey=urlsafe_b64encode(bytes([249]) * 32).rstrip(b"=").decode(),
                observerPublicKey=urlsafe_b64encode(bytes([245]) * 32).rstrip(b"=").decode(),
                publicCaPem="-----BEGIN CERTIFICATE-----\nREFUQQ==\n-----END CERTIFICATE-----\n",
                firstStartMs=1800000000000, lastStartMs=1800000064499)


def public_limits_inputs():
    limits = dict(reservedBytes="8388608", maxDatabaseBytes=2097152, bootstrapMs=7500, totalMs=60000,
                  fundingDeadlineMs=2500, serviceDeadlineMs=2000, recoveryDeadlineMs=3000,
                  journalOperationBudgetMs=1800)
    return dict(public_template_inputs(), version=4, lastStartMs=1800000062499,
                ports=dict(https=30443, buyerRpc=30444, providerRpc=30445), batchSize=13,
                workload=dict(firstRequestId="limits.0", remainingIdPrefix="limits.", maxCostUnits=2),
                limits=limits)


def public_confirmation_inputs():
    inputs = public_limits_inputs()
    inputs["limits"].update(fundingDeadlineMs=3000, serviceDeadlineMs=3000)
    return dict(inputs, lastStartMs=1800000060000, confirmation=dict(
        beforeConfirmation=["MISSING", "PENDING"], requestDeadlineMs=2500,
        requestResponseDeadlineMs=2300, idleSocketDeadlineMs=2400, closeGraceMs=3000))


def public_template_cli(raw, *, rehearse=False):
    example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
    cmd = (sys.executable, "-I", "-S", "-B", "qualification/prepare-fresh-inputs.py",
           "--rehearse-public-sha256" if rehearse else "--public-template-sha256", pin(raw)["sha256"])
    return example["_capture"](cmd, raw, 2 * GENERATOR["LIMIT"])


def lookup_ca_at_limit():
    # Inert PEM-shaped DATA. One extra LF changes only the wrapped size.
    payload = b64encode(bytes(4497)).decode()
    lines = [payload[i:i + 64] for i in range(0, len(payload), 64)]
    return "\n".join(["-----BEGIN CERTIFICATE-----", *lines, "-----END CERTIFICATE-----", ""])


def allow_two_poll_waits(timing):
    timing.update(fundingDeadlineMs=3000, serviceDeadlineMs=3000)
    timing["client"]["requestDeadlineMs"] = 2500
    timing["ingress"].update(requestResponseDeadlineMs=2300, idleSocketDeadlineMs=2400, closeGraceMs=3000)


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
                     privatePins=RUNNER["synthetic_fixture_pins"](example["example_binary_parts"]()))
    fixture = """
import { cleanBundleFixture, rpcObservationsExample } from './qualification/api-credit-linux-offer-refusal.behavior.mjs';
import { closeApiCreditOperatorDataFixtures } from './qualification/api-credit-operator.behavior.mjs';
try {
  const { input } = await cleanBundleFixture();
  input.rpcCycle = rpcObservationsExample(input.rpcCycle);
  process.stdout.write(JSON.stringify(input) + '\\n');
} finally {
  await closeApiCreditOperatorDataFixtures();
}
"""
    compact = json.loads(node(("--input-type=module", "--eval", fixture), b"", limit))
    compact["providerProfile"] = inputs["providerProfile"]
    bundle = node(("qualification/api-credit-linux-acceptance-preflight.mjs", "--prepare-clean-bundle"),
                  encode(compact), limit)
    return selection, prepared, observer, plan, bundle, compact


class WorkloadExample(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.example = runpy.run_path(str(HERE / "check-clean-preparation.py"))

    def test_all_named_files_match_and_use_the_selected_order(self):
        rows = [dict(requestId=f"job:{(i + 71) % 100:02d}", maxCostUnits=i + 2) for i in range(100)]
        rows[0]["requestId"] = "acceptance.tampered"
        rows[1]["requestId"] = "acceptance.tampered.1"
        rows[-1] = dict(requestId="x" * 128, maxCostUnits=2**53 - 1)
        report, files = self.example["build_example_fixtures"](dict(originals=rows))
        self.assertEqual(set(files), {"manifest.private.json", *RUNNER["FILES"].values()})
        self.assertEqual(list(files)[-3:], ["provider-tls.bin", "rpc-tls.bin", "credential.bin"])
        self.assertEqual(report["stagingBytes"], sum(map(len, files.values())))
        manifest = json.loads(files["manifest.private.json"])
        self.assertEqual(manifest["version"], 11)
        self.assertEqual(manifest["fixturePins"], {k: pin(files[name]) for k, name in RUNNER["FILES"].items()})
        self.assertEqual(files["credential.bin"], bytes(32))
        for role in ("provider", "rpc"):
            binary = files[role + "-tls.bin"]
            self.assertEqual(binary[:8], RUNNER["TLS_LENGTHS"].pack(len(role), len(role + " placeholder")))
            self.assertEqual(binary[8:], (role + role + " placeholder").encode())
        commands = [json.loads(line) for line in files["run-commands.jsonl"].splitlines()]
        originals = [call["input"] for call in commands if call["operation"] == "submitService"]
        self.assertEqual(len(originals), 100)
        for expected, original in zip(rows, originals, strict=True):
            descriptor = json.loads(original["originalRequestJson"])
            self.assertEqual({k: descriptor[k] for k in expected}, expected)
            token = original["authorizationHeader"].removeprefix("ServiceCredit ")
            data = json.loads(urlsafe_b64decode(token + "=" * (-len(token) % 4)))
            self.assertEqual(data, dict(expected, grantId=original["grantId"], proofVersion=1,
                                        publicKey="." * 43, signature="." * 86))
        self.assertEqual(commands[104]["input"], originals[0])
        recovery = json.loads(files["recovery-profile.json"])
        self.assertEqual(recovery["requestKey"]["requestId"], rows[0]["requestId"])
        self.assertEqual(recovery["authorizationHeader"], originals[0]["authorizationHeader"])
        negative = json.loads(files["negative-profile.json"])
        self.assertEqual((negative["changedRequestId"], negative["changedMaxCostUnits"]), ("acceptance.tampered.2", 1))
        sent, received = files["run-commands.jsonl"], files["run-replies.jsonl"]
        self.assertEqual(report["buyerChannelBytes"], dict(
            input=len(sent), output=len(received), longestLine=max(map(len, sent.splitlines() + received.splitlines()))))

    def test_compact_cli_prints_only_the_simulated_summary(self):
        spec = dict(firstRequestId="private.first", remainingIdPrefix="private.job.", maxCostUnits=4)
        raw = json.dumps(spec, indent=1).encode() + b"\n"
        cmd = (self.example["sys"].executable, "-I", "-S", "-B", "qualification/check-clean-preparation.py",
               "--candidate", "--workload-sha256", pin(raw)["sha256"])
        status, output = self.example["_capture"](cmd, raw, 2048)
        self.assertEqual((status, output.count(b"\n")), (0, 1))
        report = json.loads(output)
        self.assertEqual((report["status"], report["host"], report["G1"]),
                         ("CLEAN_CANDIDATE_DATA_MATCHED", "SIMULATED", "OPEN"))
        self.assertEqual((report["originals"], report["exactReplays"], report["plannedWrites"]), (100, 1, 18))
        for key in ("nativeExecutions", "signaturesVerified", "stagedFiles", "installedPackagesChecked"):
            self.assertEqual(report[key], 0)
        for value in (b"private.", b"ServiceCredit", b"manifest.private", b"credential", b"/"):
            self.assertNotIn(value, output)

    def test_public_template_binds_the_payer_both_selections_and_authority_without_changing_terms(self):
        inputs = public_template_inputs()
        status, raw = public_template_cli(encode(inputs))
        self.assertEqual(status, 0)
        document = json.loads(raw)
        original = json.loads(prepare_fresh_cli()[1])
        scenario = document["selection"]["scenario"]
        buyer, provider = scenario["buyer"], scenario["provider"]
        expectation = buyer["purchaseExpectation"]
        self.assertEqual(buyer["expectedPublicKey"], inputs["payerPublicKey"])
        self.assertEqual(buyer["publicCaPem"], inputs["publicCaPem"])
        observations = document["selection"]["observations"]
        for address in (buyer["expectedAddress"], buyer["policy"]["accountId"], expectation["selection"]["holderId"],
                        provider["selection"]["holderId"], observations["frontierAccountBlock"]["address"],
                        observations["buyer"]["accountInfo"]["address"],
                        document["options"]["observations"]["provider"]["accountInfo"]["address"]):
            self.assertEqual(address, inputs["payerAddress"])
        commitment = pin(b"zenon-x402-service-credit-capability-key-v1\0" + bytes([249]) * 32)["sha256"]
        for party in (expectation, provider):
            self.assertEqual(party["selection"]["capabilityCommitment"], "sha256:" + commitment)
        record = provider["authorityRecord"]
        digest = pin(b"zenon-x402:funding-provider-attestation-authority-v1\0" + record.encode())["sha256"]
        self.assertEqual(json.loads(record)["publicKey"], inputs["observerPublicKey"])
        self.assertEqual(expectation["authorityProfile"]["recordDigest"], "sha256:" + digest)
        self.assertEqual(document["options"]["issuedAt"], 1800000004)
        self.assertEqual(observations["frontierMomentum"], original["selection"]["observations"]["frontierMomentum"])
        self.assertEqual(provider["terms"], original["selection"]["scenario"]["provider"]["terms"])
        self.assertNotIn(inputs["capabilityPublicKey"].encode(), raw)

    def test_public_template_default_ports_preserve_the_entire_v1_document(self):
        inputs = public_template_inputs()
        status, original = public_template_cli(encode(inputs))
        self.assertEqual(status, 0)
        ports = dict(https=4443, buyerRpc=4444, providerRpc=35997)
        self.assertEqual(public_template_cli(encode(dict(inputs, version=2, ports=ports))), (0, original))

    def test_public_rehearsal_returns_only_the_original_pair_and_a_separate_counts_report(self):
        inputs = public_template_inputs()
        inputs["capabilityPublicKey"] = urlsafe_b64encode(bytes([96]) * 32).rstrip(b"=").decode()
        raw = encode(inputs)
        status, document = public_template_cli(raw)
        self.assertEqual(status, 0)
        status, expected = prepare_fresh_cli(document)
        self.assertEqual(status, 0)
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        output, errors = io.BytesIO(), io.StringIO()
        with redirect_stderr(errors):
            self.assertEqual(main(["--rehearse-public-sha256", pin(raw)["sha256"]], io.BytesIO(raw), output), 0)
        self.assertEqual(output.getvalue(), expected)
        report = json.loads(errors.getvalue())
        self.assertEqual((report["status"], report["example"]), ("FRESH_REHEARSAL_DATA_MATCHED", False))
        self.assertEqual((report["manifestVersion"], report["plannedWrites"], report["textFiles"],
                          report["placeholderPrivatePins"]), (11, 18, 14, 3))
        self.assertEqual((report["originals"], report["exactReplays"], report["commands"], report["replies"]),
                         (100, 1, 106, 105))
        self.assertEqual((report["host"], report["authority"], report["G1"]), ("SIMULATED", "NONE", "OPEN"))
        for name in ("stagedFiles", "responsesCollected", "signaturesVerified", "installedPackagesChecked",
                     "nativeExecutions"):
            self.assertEqual(report[name], 0)
        for value in (inputs["payerAddress"], inputs["payerPublicKey"], inputs["observerPublicKey"],
                      inputs["capabilityPublicKey"], "CERTIFICATE", "sha256", "ServiceCredit", "/"):
            self.assertNotIn(value, errors.getvalue())

    def test_public_workload_rehearses_the_selected_order_and_returns_the_owner_pair(self):
        ports = dict(https=30443, buyerRpc=30444, providerRpc=30445)
        base = dict(public_template_inputs(), version=2, ports=ports)
        status, template = public_template_cli(encode(base))
        self.assertEqual(status, 0)
        expected = json.loads(template)
        rows = [dict(requestId=f"selected.{100 - i}", maxCostUnits=i + 1) for i in range(100)]
        chosen = dict(workload=dict(originals=rows), batchSize=11)
        expected["options"].update(chosen)
        raw = encode(dict(base, version=3, **chosen))
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        output, errors = io.BytesIO(), io.StringIO()
        with redirect_stderr(errors):
            self.assertEqual(main(["--rehearse-public-sha256", pin(raw)["sha256"]], io.BytesIO(raw), output), 0)
        line, selection = output.getvalue().splitlines(keepends=True)
        self.assertEqual((line, selection), (encode(expected["options"]), encode(expected["selection"])))
        owner = GENERATOR["read_fresh_inputs"](io.BytesIO(line + selection), inputs_sha256=pin(line)["sha256"],
                                                selection_sha256=pin(selection)["sha256"])
        self.assertEqual((owner["batch_size"], owner["workload"]["originals"]), (11, rows))
        report = json.loads(errors.getvalue())
        self.assertEqual((report["originals"], report["exactReplays"], report["serviceBatches"]), (100, 1, 10))
        self.assertEqual((report["commands"], report["replies"], report["plannedWrites"]), (106, 105, 18))
        self.assertNotIn("selected.", errors.getvalue())

    def test_public_refusal_rehearses_the_same_pinned_pair_as_the_fresh_reader(self):
        inputs = dict(public_template_inputs(), version=3, ports=dict(https=30443, buyerRpc=30444, providerRpc=30445),
                      workload=dict(originals=[dict(requestId=f"private.{i}", maxCostUnits=2) for i in range(100)]),
                      batchSize=23)
        raw = encode(inputs)
        status, expected = public_template_cli(raw, rehearse=True)
        self.assertEqual(status, 0)
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        output, errors = io.BytesIO(), io.StringIO()
        with redirect_stderr(errors):
            self.assertEqual(main(["--rehearse-public-refusal-sha256", pin(raw)["sha256"]], io.BytesIO(raw), output), 0)
        self.assertEqual(output.getvalue(), expected)
        line, selection = expected.splitlines(keepends=True)
        key = inputs["capabilityPublicKey"].encode()
        command = (sys.executable, "-I", "-S", "-B", "qualification/check-clean-preparation.py",
                   "--rehearse-fresh-refusal", "--fresh-inputs-sha256", pin(line)["sha256"],
                   "--selection-sha256", pin(selection)["sha256"])
        status, report = self.example["_capture"](command, key + b"\n" + expected, 2048)
        self.assertEqual(status, 0)
        result = json.loads(report)
        self.assertEqual(json.loads(errors.getvalue()), result)
        self.assertEqual((result["status"], result["example"], result["manifestVersion"]),
                         ("FRESH_HANDOFF_REFUSAL_DATA_MATCHED", False, 12))
        self.assertEqual(result["expectedHandoff"], dict(commands=4, replies=4, outcome="INPUT_REFUSED",
                         reason="PAYMENT_HASH_MISMATCH", providerActivationCommands=0))
        reference = result["reference"]
        self.assertEqual((reference["manifestVersion"], reference["originals"], reference["exactReplays"],
                          reference["serviceBatches"]), (11, 100, 1, 5))
        self.assertGreater(result["stagingBytes"], reference["stagingBytes"])
        for row in (result, reference):
            self.assertEqual((row["plannedWrites"], row["stagedFiles"], row["responsesCollected"],
                              row["nativeExecutions"], row["authority"], row["G1"]), (18, 0, 0, 0, "NONE", "OPEN"))
        for value in (key, inputs["payerAddress"].encode(), b"private.", b"ServiceCredit", b"sha256", b"/"):
            self.assertNotIn(value, report)

    def test_public_refusal_rejects_drift_in_the_v11_reference_before_releasing_either_line(self):
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        candidate = main.__globals__["GENERATOR"]["CANDIDATE"]
        planner = candidate["_channel_plan"]

        def changed(*args, **kwargs):
            manifest, plan = planner(*args, **kwargs)
            if kwargs["refusal"]:
                plan["referenceManifestPin"] = pin(b"other")
            return manifest, plan

        raw = encode(public_template_inputs())
        output, errors = io.BytesIO(), io.StringIO()
        with patch.dict(candidate, _channel_plan=changed), redirect_stderr(errors):
            self.assertEqual(main(["--rehearse-public-refusal-sha256", pin(raw)["sha256"]], io.BytesIO(raw), output), 1)
        self.assertEqual(output.getvalue(), b"")
        self.assertEqual(errors.getvalue(), "FRESH_INPUT_PREPARATION_UNKNOWN stage=REHEARSAL_HANDOFF_REFUSAL\n")

    def test_public_template_preserves_the_compact_workload(self):
        workload = dict(firstRequestId="batch.0", remainingIdPrefix="batch.", maxCostUnits=3)
        raw = encode(dict(public_template_inputs(), version=3, ports=dict(https=4443, buyerRpc=4444, providerRpc=35997),
                          workload=workload, batchSize=100))
        status, template = public_template_cli(raw)
        self.assertEqual(status, 0)
        options = json.loads(template)["options"]
        self.assertEqual((options["workload"], options["batchSize"]), (workload, 100))

    def test_public_limits_rehearse_both_modes_and_preserve_the_reviewed_pair(self):
        inputs = public_limits_inputs()
        raw = encode(inputs)
        status, document = public_template_cli(raw)
        self.assertEqual(status, 0)
        status, pair = prepare_fresh_cli(document)
        self.assertEqual(status, 0)
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        for mode, version in (("--rehearse-public-sha256", 11), ("--rehearse-public-refusal-sha256", 12)):
            output, errors = io.BytesIO(), io.StringIO()
            with self.subTest(mode=mode), redirect_stderr(errors):
                self.assertEqual(main([mode, pin(raw)["sha256"]], io.BytesIO(raw), output), 0)
                self.assertEqual(output.getvalue(), pair)
                report = json.loads(errors.getvalue())
                self.assertEqual((report["manifestVersion"], report["nativeExecutions"]), (version, 0))
                for key in inputs["limits"]:
                    self.assertNotIn(key, report)

    def test_public_limits_refuse_incomplete_mixed_or_out_of_range_inputs_before_projection(self):
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        inputs = public_limits_inputs()
        limits = inputs["limits"]
        invalid = [dict(inputs, version=3), dict(inputs, limits=None), dict(inputs, limits=dict(limits, device=1))]
        plan = public_confirmation_inputs()["confirmation"]
        invalid.extend([dict(inputs, confirmation=None), dict(inputs, confirmation=dict(plan, extra=1)),
                        dict(inputs, confirmation=dict(plan, beforeConfirmation="PENDING")),
                        dict(inputs, confirmation=dict(plan, beforeConfirmation=["CONFIRMED"])),
                        dict(inputs, confirmation=dict(plan, requestDeadlineMs=True)),
                        dict(inputs, confirmation=dict(plan, idleSocketDeadlineMs=60001))])
        invalid.extend(dict(inputs, confirmation={k: v for k, v in plan.items() if k != field}) for field in plan)
        invalid.extend(dict(inputs, limits={k: n for k, n in limits.items() if k != field}) for field in limits)
        for field, values in (
                ("reservedBytes", (8192, "01", "-1", str(2**63 - 1))),
                ("maxDatabaseBytes", (True, 65535, 65537, 4194305)),
                ("bootstrapMs", (1001, 60001)), ("totalMs", (4552, 120001)),
                ("fundingDeadlineMs", (False, 0, 60001)), ("serviceDeadlineMs", ("500", 0, 60001)),
                ("recoveryDeadlineMs", (False, 60001)), ("journalOperationBudgetMs", (-1, 60001))):
            invalid.extend(dict(inputs, limits=dict(limits, **{field: value})) for value in values)
        with patch.object(runpy, "run_path", side_effect=AssertionError) as build:
            for record in invalid:
                raw, output, errors = encode(record), io.BytesIO(), io.StringIO()
                with self.subTest(limits=record["limits"]), redirect_stderr(errors):
                    self.assertEqual(main(["--public-template-sha256", pin(raw)["sha256"]], io.BytesIO(raw), output), 1)
                    self.assertEqual((output.getvalue(), errors.getvalue()),
                                     (b"", "FRESH_INPUT_PREPARATION_UNKNOWN stage=PUBLIC_INPUTS\n"))
            build.assert_not_called()

    def test_public_limits_rehearse_two_waits_and_refuse_a_reply_at_the_deadline(self):
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        inputs = public_confirmation_inputs()
        for mode in ("--rehearse-public-sha256", "--rehearse-public-refusal-sha256"):
            raw, output, errors = encode(inputs), io.BytesIO(), io.StringIO()
            with self.subTest(mode=mode), redirect_stderr(errors):
                self.assertEqual(main([mode, pin(raw)["sha256"]], io.BytesIO(raw), output), 0, errors.getvalue())
                options, selected = map(json.loads, output.getvalue().splitlines())
                plan = options["observations"]["provider"]["pollPlan"]
                self.assertEqual(plan["beforeConfirmation"], ["MISSING", "PENDING"])
                self.assertEqual(selected["scenario"]["timing"]["client"]["requestDeadlineMs"], 2500)
                self.assertEqual(json.loads(errors.getvalue())["nativeExecutions"], 0)
        inputs["confirmation"]["requestResponseDeadlineMs"] = 2000
        raw, output, errors = encode(inputs), io.BytesIO(), io.StringIO()
        with redirect_stderr(errors):
            self.assertEqual(main(["--public-template-sha256", pin(raw)["sha256"]], io.BytesIO(raw), output), 1)
        self.assertEqual(output.getvalue(), b"")
        self.assertEqual(errors.getvalue(), "FRESH_INPUT_PREPARATION_UNKNOWN stage=PROVIDER_OBSERVATIONS\n")

    def test_public_limits_withhold_the_pair_when_a_rebuilt_recovery_deadline_drifts(self):
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        candidate = main.__globals__["GENERATOR"]["CANDIDATE"]
        assemble = candidate["assemble_task_channel"]

        def changed(stream, channel_sha256, material_sha256, mark_stage):
            channel, material = stream.readline(), stream.readline()
            values = json.loads(material)
            values["profileLimits"]["recoveryDeadlineMs"] += 1
            revised = encode(values)
            return assemble(io.BytesIO(channel + revised + stream.read()), channel_sha256,
                            pin(revised)["sha256"], mark_stage)

        raw, output, errors = encode(public_limits_inputs()), io.BytesIO(), io.StringIO()
        with patch.dict(candidate, assemble_task_channel=changed), redirect_stderr(errors):
            self.assertEqual(main(["--rehearse-public-sha256", pin(raw)["sha256"]], io.BytesIO(raw), output), 1)
        self.assertEqual(output.getvalue(), b"")
        self.assertEqual(errors.getvalue(), "FRESH_INPUT_PREPARATION_UNKNOWN stage=REHEARSAL_READBACK\n")

    def test_public_limits_refuse_reordered_polls_even_with_the_same_count_and_confirmation(self):
        inputs = public_confirmation_inputs()
        status, document = public_template_cli(encode(inputs))
        self.assertEqual(status, 0)
        spec = json.loads(document)
        line, selected = encode(spec["options"]), encode(spec["selection"])
        options = GENERATOR["read_fresh_inputs"](io.BytesIO(line + selected), inputs_sha256=pin(line)["sha256"],
                                                 selection_sha256=pin(selected)["sha256"])
        rehearse = self.example["rehearse_fresh"]
        inspect = self.example["_inspect_candidate"]

        def swapped(*args):
            summary, files = inspect(*args)
            fixture = json.loads(files["rpc-fixture.json"])
            rows = fixture["transcript"]["/"]
            rows[-3], rows[-2] = rows[-2], rows[-3]
            files["rpc-fixture.json"] = encode(fixture)
            return summary, files

        stages = []
        with patch.dict(rehearse.__globals__, _inspect_candidate=swapped), self.assertRaises(ValueError):
            rehearse(GENERATOR, options, urlsafe_b64decode(inputs["capabilityPublicKey"] + "="), stages.append)
        self.assertEqual(stages[-1], "REHEARSAL_READBACK")

    def test_public_limits_schedule_uses_the_selected_funding_deadline_without_clipping(self):
        inputs = public_limits_inputs()
        # At 63,500 ms the new budget would require six seconds of skew. Only five are allowed.
        for offset, expected in ((63499, 0), (63500, 1)):
            status, output = public_template_cli(encode(dict(inputs, lastStartMs=inputs["firstStartMs"] + offset)))
            self.assertEqual(status, expected)
            if expected:
                self.assertEqual(output, b"")
            else:
                options = json.loads(output)["options"]
                self.assertEqual((options["issuedAt"], options["lastStartMs"]), (1800000005, 1800000063499))

    def test_public_workload_refuses_mixed_versions_or_invalid_batches_before_projection(self):
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        workload = dict(firstRequestId="batch.0", remainingIdPrefix="batch.", maxCostUnits=3)
        inputs = dict(public_template_inputs(), version=3, ports=dict(https=4443, buyerRpc=4444, providerRpc=35997),
                      workload=workload, batchSize=1)
        invalid = [{k: v for k, v in inputs.items() if k != field} for field in ("ports", "workload", "batchSize")]
        invalid.extend(dict(inputs, batchSize=size) for size in (True, 0, 101, "25"))
        invalid.extend([dict(inputs, version=2), dict(inputs, version=4), dict(inputs, workload=dict(originals=[])),
                        dict(inputs, workload=dict(workload, firstRequestId="batch.99")),
                        dict(inputs, workload=dict(workload, maxCostUnits=False)),
                        dict(inputs, workload=dict(workload, response="private.example"))])
        with patch.object(runpy, "run_path", side_effect=AssertionError) as build:
            for record in invalid:
                raw, output, errors = encode(record), io.BytesIO(), io.StringIO()
                with self.subTest(record=record), redirect_stderr(errors):
                    args = ["--rehearse-public-sha256", pin(raw)["sha256"]]
                    self.assertEqual(main(args, io.BytesIO(raw), output), 1)
                    self.assertEqual((output.getvalue(), errors.getvalue()),
                                     (b"", "FRESH_INPUT_PREPARATION_UNKNOWN stage=PUBLIC_INPUTS\n"))
            build.assert_not_called()

    def test_public_rehearsal_rejects_terminal_drift_and_extra_fields_before_building(self):
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        raw = encode(public_template_inputs())
        extra = encode(dict(public_template_inputs(), response="private.example"))
        with patch.object(runpy, "run_path", side_effect=AssertionError) as build:
            for data, digest, tty, flags, stage in (
                    (raw, pin(raw)["sha256"], True, [], "PRIVATE_OUTPUT"),
                    (raw + b" ", pin(raw)["sha256"], False, [], "PUBLIC_INPUTS"),
                    (extra, pin(extra)["sha256"], False, [], "PUBLIC_INPUTS"),
                    (raw, pin(raw)["sha256"], False, ["--template"], "ARGUMENTS")):
                output, errors = io.BytesIO(), io.StringIO()
                with patch.object(output, "isatty", return_value=tty), redirect_stderr(errors):
                    self.assertEqual(main(["--rehearse-public-sha256", digest, *flags], io.BytesIO(data), output), 1)
                self.assertEqual(output.getvalue(), b"")
                self.assertEqual(errors.getvalue(), "FRESH_INPUT_PREPARATION_UNKNOWN stage=" + stage + "\n")
            build.assert_not_called()

    def test_public_rehearsal_does_not_release_a_pair_if_the_staging_window_changes(self):
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        candidate = main.__globals__["GENERATOR"]["CANDIDATE"]
        assemble = candidate["assemble_task_channel"]

        def changed(*args):
            raw, staging, manifest = assemble(*args)
            review = json.loads(staging)
            review["fundingStartWindowMs"]["opensAt"] = "0"
            return raw, encode(review), manifest

        raw = encode(public_template_inputs())
        output, errors = io.BytesIO(), io.StringIO()
        with patch.dict(candidate, assemble_task_channel=changed), redirect_stderr(errors):
            self.assertEqual(main(["--rehearse-public-sha256", pin(raw)["sha256"]], io.BytesIO(raw), output), 1)
        self.assertEqual(output.getvalue(), b"")
        self.assertEqual(errors.getvalue(), "FRESH_INPUT_PREPARATION_UNKNOWN stage=REHEARSAL_READBACK\n")

    def test_public_rehearsal_withholds_success_if_the_private_pair_cannot_be_flushed(self):
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        raw = encode(public_template_inputs())
        output, errors = io.BytesIO(), io.StringIO()
        with patch.object(output, "flush", side_effect=OSError("private.example")), redirect_stderr(errors):
            self.assertEqual(main(["--rehearse-public-sha256", pin(raw)["sha256"]], io.BytesIO(raw), output), 1)
        self.assertEqual(output.getvalue().count(b"\n"), 2)
        self.assertEqual(errors.getvalue(), "FRESH_INPUT_PREPARATION_UNKNOWN stage=PRIVATE_OUTPUT\n")

    def test_public_template_checks_the_entire_port_selection_before_projection(self):
        inputs = public_template_inputs()
        ports = dict(https=30443, buyerRpc=30444, providerRpc=30445)
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        invalid = [dict(inputs, ports=ports), dict(inputs, version=2), dict(inputs, version=True),
                   dict(inputs, version=3, ports=ports)]
        for bad in (None, list(ports.values()), dict(https=30443, buyerRpc=30444), dict(ports, host="localhost"),
                    dict(ports, https=1023), dict(ports, providerRpc=65536), dict(ports, buyerRpc=True),
                    dict(ports, https="30443"), dict(ports, buyerRpc=30445), dict(ports, https=30444)):
            invalid.append(dict(inputs, version=2, ports=bad))
        with patch.object(runpy, "run_path", side_effect=AssertionError) as projection:
            for selection in invalid:
                raw, out, errors = encode(selection), io.BytesIO(), io.StringIO()
                with self.subTest(ports=selection.get("ports")), redirect_stderr(errors):
                    self.assertEqual(main(["--public-template-sha256", pin(raw)["sha256"]], io.BytesIO(raw), out), 1)
                    self.assertEqual(errors.getvalue(), "FRESH_INPUT_PREPARATION_UNKNOWN stage=PUBLIC_INPUTS\n")
                    self.assertEqual(out.getvalue(), b"")
            projection.assert_not_called()

    def test_public_template_never_rebinds_an_existing_document_after_a_port_edit(self):
        ports = dict(https=1024, buyerRpc=65535, providerRpc=30445)
        status, raw = public_template_cli(encode(dict(public_template_inputs(), version=2, ports=ports)))
        self.assertEqual(status, 0)
        document = json.loads(raw)
        scenario = document["selection"]["scenario"]
        offer = scenario["provider"]["offer"]
        resource = dict(resourceId=offer["resourceId"], resourceUrl="https://127.0.0.1:1024/funding")
        digest = pin(b"zenon-x402-service-credit-resource-binding-v1\0" + encode(resource)[:-1])["sha256"]
        self.assertEqual(offer["resourceBinding"], "sha256:" + digest)
        self.assertEqual(offer, scenario["buyer"]["purchaseExpectation"]["offer"])
        scenario["ports"]["https"] += 1
        self.assertEqual(prepare_fresh_cli(encode(document)), (1, b""))

    def test_public_template_refuses_mismatched_or_shared_public_bytes_and_impossible_timing(self):
        inputs = public_template_inputs()
        for changes in (dict(payerPublicKey=b64encode(bytes([43]) * 32).decode()),
                        dict(payerPublicKey=inputs["payerPublicKey"].rstrip("=")),
                        dict(observerPublicKey=inputs["capabilityPublicKey"]),
                        dict(capabilityPublicKey=inputs["payerPublicKey"].rstrip("=")),
                        dict(observerPublicKey=inputs["observerPublicKey"] + "="),
                        dict(lastStartMs=inputs["firstStartMs"] - 1)):
            with self.subTest(field=list(changes)):
                self.assertEqual(public_template_cli(encode(dict(inputs, **changes))), (1, b""))

    def test_public_template_fits_the_encoded_grant_query_ca_before_projection(self):
        pem = lookup_ca_at_limit()
        self.assertEqual((len(pem), len(b64encode(pem.encode()))), (6144, 8192))
        inputs = dict(public_template_inputs(), publicCaPem=pem)
        code, raw = public_template_cli(encode(inputs), rehearse=True)
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(raw.splitlines()[1])["scenario"]["buyer"]["publicCaPem"], pem)
        inputs["publicCaPem"] = pem.replace("AAAA", "AA\nAA", 1)
        self.assertEqual(len(b64encode(inputs["publicCaPem"].encode())), 8196)
        raw = encode(inputs)
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        with patch.object(runpy, "run_path", side_effect=AssertionError), redirect_stderr(io.StringIO()) as errors:
            out = io.BytesIO()
            self.assertEqual(main(["--rehearse-public-sha256", pin(raw)["sha256"]], io.BytesIO(raw), out), 1)
            self.assertEqual(out.getvalue(), b"")
            self.assertEqual(errors.getvalue(), "FRESH_INPUT_PREPARATION_UNKNOWN stage=PUBLIC_INPUTS\n")

    def test_public_template_requires_a_pinned_bounded_public_record_and_private_capture(self):
        inputs = public_template_inputs()
        raw = encode(inputs)
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        with patch.object(runpy, "run_path", side_effect=AssertionError) as projection:
            for data, tty, digest, stage in (
                (raw, True, pin(raw)["sha256"], "PRIVATE_OUTPUT"),
                (raw, False, "f" * 64, "PUBLIC_INPUTS"),
                (raw + b" " * 131072, False, None, "PUBLIC_INPUTS"),
                (raw.replace(b'"version":1', b'"version":1,"version":1'), False, None, "PUBLIC_INPUTS"),
                (encode(dict(inputs, credential="private.example")), False, None, "PUBLIC_INPUTS"),
                (encode(dict(inputs, payerAddress=inputs["payerAddress"][:-1])), False, None, "PUBLIC_INPUTS"),
                (encode(dict(inputs, payerPublicKey="A" * 45)), False, None, "PUBLIC_INPUTS"),
                (encode(dict(inputs, firstStartMs=True)), False, None, "PUBLIC_INPUTS"),
                (encode(dict(inputs, publicCaPem=inputs["publicCaPem"] * 2)), False, None, "PUBLIC_INPUTS"),
                (raw.replace(b"REFUQQ==", b"not-a-certificate"), False, None, "PUBLIC_INPUTS"),
            ):
                stream, out, errors = io.BytesIO(data), Mock(), io.StringIO()
                out.isatty.return_value = tty
                with redirect_stderr(errors):
                    self.assertEqual(main(["--public-template-sha256", digest or pin(data)["sha256"]], stream, out), 1)
                self.assertEqual(errors.getvalue(), "FRESH_INPUT_PREPARATION_UNKNOWN stage=" + stage + "\n")
                out.write.assert_not_called()
                if tty:
                    self.assertEqual(stream.tell(), 0)
            projection.assert_not_called()

    def test_editable_template_round_trips_and_applies_the_chosen_workload(self):
        status, raw = prepare_fresh_cli()
        self.assertEqual(status, 0)
        document = json.loads(raw)
        line, selection = self.example["example_fresh_inputs"](GENERATOR)
        self.assertEqual(document, dict(options=json.loads(line), selection=json.loads(selection)))
        self.assertEqual(prepare_fresh_cli(raw), (0, line + selection))
        document["options"].update(batchSize=23, workload=dict(originals=[
            dict(requestId=f"edited.{i}", maxCostUnits=i + 1) for i in range(100)]))
        edited = json.dumps(document, indent=1).encode()
        self.assertEqual(prepare_fresh_cli(edited), (0, encode(document["options"]) + selection))

    def test_schedule_retains_both_epoch_bounds_and_the_unchanged_unsigned_selection(self):
        line, selection = self.example["example_fresh_inputs"](GENERATOR)
        options = json.loads(line)
        del options["issuedAt"]
        first = 1_800_000_000_000
        options.update(firstStartMs=first, lastStartMs=first + 64499)
        raw = encode(dict(options=options, selection=json.loads(selection)))
        self.assertEqual(prepare_fresh_cli(raw), (1, b""))
        expected = encode(dict(options, issuedAt=1_800_000_004))
        status, pair = prepare_fresh_cli(raw, schedule=True)
        self.assertEqual((status, pair), (0, expected + selection))
        checked = GENERATOR["read_fresh_inputs"](io.BytesIO(pair), inputs_sha256=pin(expected)["sha256"],
                                                 selection_sha256=pin(selection)["sha256"])
        self.assertEqual(checked["start_range_ms"], (first, first + 64499))
        templates = CANDIDATE["task_profile_templates"](json.loads(checked["selection"])["scenario"])
        _, timing, window = CANDIDATE["plan_observer_window"](
            templates, checked["issued_at"], checked["start_range_ms"], lambda _: None)
        self.assertEqual(timing, dict(issuedAt=1_800_000_004, validUntil=1_800_000_065))
        self.assertEqual(window, dict(opensAt=str(first - 1000), closesBefore=str(first + 64500)))

    def test_schedule_agrees_with_the_runner_at_age_validity_and_skew_boundaries(self):
        schedule = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["scheduled_issue_time"]
        _, selection = self.example["example_fresh_inputs"](GENERATOR)
        scenario = json.loads(selection)["scenario"]
        # Enumerate every usable second for these small policies, independent
        # of the planner's arithmetic. The purchase outlives the entire test.
        for age, validity, skew in ((3, 1, 2), (1, 5, 2), (3, 3, 0)):
            scenario["provider"]["authorityRecord"] = encode(dict(
                maximumInitialAgeSeconds=age, maximumValiditySeconds=validity,
                maximumFutureSkewSeconds=skew)).decode()
            intervals = []
            for issue in range(16):
                window = dict(purchaseExpiresAtMs=100000, issuedAtSeconds=issue,
                              validUntilSeconds=issue + validity, maximumInitialAgeSeconds=age,
                              maximumFutureSkewSeconds=skew)
                intervals.append(RUNNER["funding_start_window"](window, 500, RUNNER["BUYER_SERVICE_PAUSE_MS"]))
            for first in (0, 10000, 10999):
                for delta in (0, 499, 500, 1499, 1500, 2499, 2500, 3499, 3500, 5000):
                    options = dict(firstStartMs=first, lastStartMs=first + delta)
                    feasible = [i for i, (start, stop) in enumerate(intervals)
                                if start <= first and first + delta < stop]
                    if feasible:
                        self.assertEqual(schedule(options, scenario),
                                         min(feasible, key=lambda i: abs(i - first // 1000)))
                    else:
                        with self.assertRaises(ValueError):
                            schedule(options, scenario)

    def test_schedule_never_replaces_explicit_times_or_clips_an_impossible_range(self):
        line, selection = self.example["example_fresh_inputs"](GENERATOR)
        options = json.loads(line)
        del options["issuedAt"]
        selected = json.loads(selection)
        expiry = selected["scenario"]["provider"]["terms"]["expiresAt"]
        for change in (dict(issuedAt=15), dict(validUntil=75), dict(firstStartMs=False), dict(lastStartMs=9999),
                       dict(lastStartMs=75500), dict(firstStartMs=expiry - 1000, lastStartMs=expiry - 500)):
            raw = encode(dict(options=dict(options, **change), selection=selected))
            self.assertEqual(prepare_fresh_cli(raw, schedule=True), (1, b""))

    def test_document_requires_exact_review_and_private_output_before_projection(self):
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        raw = b'{"options":{"requestId":"private.example"},"selection":{}}'
        args = ["--document-sha256", pin(raw)["sha256"]]
        with patch.dict(main.__globals__, DOCUMENT_LIMIT=len(raw),
                        GENERATOR=dict(GENERATOR, read_fresh_inputs=Mock(side_effect=AssertionError))) as env:
            for flags, data, tty, stage in (
                    (["--template", *args], raw, False, "ARGUMENTS"),
                    (["--template"], raw, True, "PRIVATE_OUTPUT"),
                    (["--schedule-sha256", args[1]], raw, True, "PRIVATE_OUTPUT"),
                    (["--schedule-sha256", args[1]], raw + b" ", False, "DOCUMENT"),
                    (args, raw, True, "PRIVATE_OUTPUT"),
                    (args, raw[:-1] + b" ", False, "DOCUMENT"),
                    (["--document-sha256", pin(raw + b" ")["sha256"]], raw + b" ", False, "DOCUMENT"),
                    (["--document-sha256", args[1].upper()], raw, False, "DOCUMENT")):
                stream, output, errors = io.BytesIO(data), io.BytesIO(), io.StringIO()
                with patch.object(output, "isatty", return_value=tty), redirect_stderr(errors):
                    self.assertEqual(main(flags, stream, output), 1)
                self.assertEqual(output.getvalue(), b"")
                self.assertEqual(errors.getvalue(), "FRESH_INPUT_PREPARATION_UNKNOWN stage=" + stage + "\n")
                if tty or stage == "ARGUMENTS":
                    self.assertEqual(stream.tell(), 0)
            env["GENERATOR"]["read_fresh_inputs"].assert_not_called()

    def test_partial_capture_cannot_report_success(self):
        main = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["main"]
        raw = encode(dict(options={}, selection={}))
        args = ["--document-sha256", pin(raw)["sha256"]]
        for failure in ("short", "flush"):
            output, errors = Mock(), io.StringIO()
            output.isatty.return_value = False
            output.write.side_effect = lambda payload: len(payload) - int(failure == "short")
            if failure == "flush":
                output.flush.side_effect = OSError("private.example")
            with patch.dict(main.__globals__["GENERATOR"], read_fresh_inputs=Mock()), redirect_stderr(errors):
                self.assertEqual(main(args, io.BytesIO(raw), output), 1)
            output.write.assert_called_once_with(b"{}\n{}\n")
            self.assertEqual(errors.getvalue(), "FRESH_INPUT_PREPARATION_UNKNOWN stage=PRIVATE_OUTPUT\n")

    def test_edited_document_rejects_ambiguity_missing_data_and_late_failure_without_output(self):
        line, selection = self.example["example_fresh_inputs"](GENERATOR)
        document = dict(options=json.loads(line), selection=json.loads(selection))
        raw = encode(document)
        for invalid in (raw + raw, b"\xff", encode(dict(document, response={})), encode(dict(options=document["options"])),
                        raw.replace(b'"batchSize":', b'"batchSize":25,"batchSize":', 1),
                        raw.replace(b'"batchSize":25', b'"batchSize":25.0', 1),
                        raw.replace(b'"batchSize":25', b'"batchSize":NaN', 1),
                        encode(dict(document, selection=dict(document["selection"], parts={})))):
            self.assertNotEqual(invalid, raw)
            self.assertEqual(prepare_fresh_cli(invalid), (1, b""))
        document["options"]["observations"]["inclusionPosition"]["momentumHeight"] = 1
        self.assertEqual(prepare_fresh_cli(encode(document)), (1, b""))

    def test_fresh_example_and_private_input_cli_expose_counts_only(self):
        cmd = (self.example["sys"].executable, "-I", "-S", "-B", "qualification/check-clean-preparation.py")
        run = self.example["_capture"]
        summary = dict(status="FRESH_INPUTS_DATA_MATCHED", originals=100, host="SIMULATED", authority="NONE",
                       responsesCollected=0, installedPackagesChecked=0, stagedFiles=0, nativeExecutions=0, G1="OPEN")
        status, output = run((*cmd, "--fresh-example"), b"", 1024)
        self.assertEqual((status, json.loads(output)), (0, dict(summary, example=True, serviceBatches=4)))
        line, selection = self.example["example_fresh_inputs"](GENERATOR)
        spec = json.loads(line)
        spec["observations"]["transport"].update(handshakeDeadlineMs=400, requestDeadlineMs=400, closeGraceMs=100)
        spec.update(batchSize=23, workload=dict(originals=[
            dict(requestId=f"private.{i}", maxCostUnits=i + 1) for i in range(100)]))
        line = encode(spec)
        args = (*cmd, "--fresh-inputs-sha256", pin(line)["sha256"], "--selection-sha256", pin(selection)["sha256"])
        status, output = run(args, line + selection, 1024)
        self.assertEqual((status, json.loads(output)), (0, dict(summary, example=False, serviceBatches=5)))
        for raw in (line + selection[:-1], line + selection + selection, line + b" " + selection, line + line):
            self.assertEqual(run(args, raw, 1024), (1, b""))
        self.assertEqual(run((*args, "--candidate"), line + selection, 1024), (1, b""))

    def test_fresh_rehearsal_example_checks_the_full_transcript_without_staging(self):
        cmd = (sys.executable, "-I", "-S", "-B", "qualification/check-clean-preparation.py")
        status, raw = self.example["_capture"]((*cmd, "--rehearse-fresh", "--fresh-example"), b"", 1024)
        self.assertEqual(status, 0)
        result = json.loads(raw)
        self.assertEqual((result["status"], result["example"]), ("FRESH_REHEARSAL_DATA_MATCHED", True))
        self.assertEqual((result["commands"], result["replies"], result["originals"], result["exactReplays"]),
                         (106, 105, 100, 1))
        self.assertEqual((result["manifestVersion"], result["plannedWrites"], result["serviceBatches"]), (11, 18, 4))
        self.assertEqual((result["host"], result["authority"], result["G1"]), ("SIMULATED", "NONE", "OPEN"))
        for key in ("stagedFiles", "responsesCollected", "signaturesVerified", "installedPackagesChecked",
                    "nativeExecutions"):
            self.assertEqual(result[key], 0)

    def test_fresh_rehearsal_respects_the_private_pair_and_partial_last_batch(self):
        public = public_template_inputs()
        status, document = public_template_cli(encode(public))
        self.assertEqual(status, 0)
        spec = json.loads(document)
        options = spec["options"]
        del options["firstStartMs"], options["lastStartMs"]
        options.update(batchSize=23, validUntil=options["issuedAt"] + 60, workload=dict(originals=[
            dict(requestId=f"private.{100 - i}", maxCostUnits=i + 1) for i in range(100)]))
        status, pair = prepare_fresh_cli(encode(spec))
        self.assertEqual(status, 0)
        line, selection = pair.splitlines(keepends=True)
        args = (sys.executable, "-I", "-S", "-B", "qualification/check-clean-preparation.py", "--rehearse-fresh",
                "--fresh-inputs-sha256", pin(line)["sha256"], "--selection-sha256", pin(selection)["sha256"])
        key = public["capabilityPublicKey"].encode()
        status, raw = self.example["_capture"](args, key + b"\n" + pair, 1024)
        self.assertEqual(status, 0)
        result = json.loads(raw)
        self.assertEqual((result["example"], result["serviceBatches"], result["originals"]), (False, 5, 100))
        self.assertGreater(result["stagingBytes"], result["buyerChannelBytes"]["input"])
        for value in (key, public["payerAddress"].encode(), b"private.", b"/", b"ServiceCredit", b"sha256"):
            self.assertNotIn(value, raw)

    def test_fresh_rehearsal_accounts_for_both_waits_before_collecting_responses(self):
        line, selection, public_key = self.example["_rehearsal_example"](GENERATOR)
        spec = json.loads(line)
        spec["observations"]["provider"]["pollPlan"]["beforeConfirmation"] = ["MISSING", "PENDING"]
        spec["lastStartMs"] = 70000
        line, stages = encode(spec), []

        def read(raw):
            return GENERATOR["read_fresh_inputs"](io.BytesIO(line + raw), inputs_sha256=pin(line)["sha256"],
                                                   selection_sha256=pin(raw)["sha256"], mark_stage=stages.append)

        with self.assertRaises(ValueError):
            read(selection)
        self.assertEqual(stages[-1], "PROVIDER_OBSERVATIONS")
        selected = json.loads(selection)
        allow_two_poll_waits(selected["scenario"]["timing"])
        result = self.example["rehearse_fresh"](GENERATOR, read(encode(selected)), public_key, stages.append)
        self.assertEqual((result["originals"], result["exactReplays"], result["plannedWrites"]), (100, 1, 18))
        self.assertEqual((result["responsesCollected"], result["nativeExecutions"], result["stagedFiles"]), (0, 0, 0))

    def test_fresh_rehearsal_requires_canonical_public_bytes_and_both_pins(self):
        public = public_template_inputs()
        status, document = public_template_cli(encode(public))
        self.assertEqual(status, 0)
        spec = json.loads(document)
        line, selection = encode(spec["options"]), encode(spec["selection"])
        args = ["--rehearse-fresh", "--fresh-inputs-sha256", pin(line)["sha256"],
                "--selection-sha256", pin(selection)["sha256"]]
        key = public["capabilityPublicKey"].encode()
        pair = line + selection
        for prefix, data in [(b"", pair), (key + b"=\n", pair), (key + b"\r\n", pair),
                             (b"A" * 43 + b"\n", pair), (key + b"\n", line + b" " + selection),
                             (key + b"\n", pair + b"\n"), (key + b"\n", b" " + pair)]:
            with self.assertRaises(ValueError):
                self.example["run_example"](args, io.BytesIO(prefix + data))
        with self.assertRaises(ValueError):
            self.example["run_example"](["--rehearse-fresh"], io.BytesIO(pair))

    def test_fresh_rehearsal_rejects_a_missing_write_on_readback_without_opening_a_task(self):
        stages = []
        assemble = CANDIDATE["assemble_task_channel"]

        def incomplete(*args):
            raw, staging, manifest = assemble(*args)
            report = json.loads(staging)
            report["writes"].pop(1)
            return raw, encode(report), manifest

        unavailable = Mock(side_effect=AssertionError("unexpected host or task access"))
        with patch.dict(CANDIDATE, assemble_task_channel=incomplete), patch.dict(
                GENERATOR["RUNNER"], check_installed_packages=unavailable, binary_pin=unavailable,
                private_store_directory=unavailable,
                spending_available_bytes=unavailable):
            line, selection, public_key = self.example["_rehearsal_example"](GENERATOR)
            options = GENERATOR["read_fresh_inputs"](io.BytesIO(line + selection), inputs_sha256=pin(line)["sha256"],
                                                     selection_sha256=pin(selection)["sha256"])
            with self.assertRaises(ValueError):
                self.example["rehearse_fresh"](GENERATOR, options, public_key, stages.append)
        unavailable.assert_not_called()
        self.assertEqual(stages[-1], "REHEARSAL_READBACK")

    def test_fresh_inputs_refuse_unreviewed_or_extra_fields_before_projection(self):
        line, selection = self.example["example_fresh_inputs"](GENERATOR)
        spec = json.loads(line)
        read = GENERATOR["read_fresh_inputs"]
        with patch.dict(CANDIDATE["task_profile_templates"].__globals__, node_line=Mock(side_effect=AssertionError)) as env:
            for raw in (b" " + line, line[:-1], b'{"version":1,' + line[1:],
                        encode(dict(spec, parts={})), encode(dict(spec, validUntil=75)),
                        encode(dict(spec, requestId="bad id")), encode(dict(spec, version=True)),
                        encode(dict(spec, batchSize=True)), encode(dict(spec, maxDatabaseBytes=65535)),
                        encode(dict(spec, workload=dict(originals=[])))):
                with self.assertRaises(ValueError):
                    read(io.BytesIO(raw + selection), inputs_sha256=pin(raw)["sha256"],
                         selection_sha256=pin(selection)["sha256"])
            with self.assertRaises(ValueError):
                read(io.BytesIO(line + selection), inputs_sha256=pin(line[:-1])["sha256"],
                     selection_sha256=pin(selection)["sha256"])
            env["node_line"].assert_not_called()

    def test_fresh_inputs_locate_inconsistent_observations_and_limits(self):
        line, selection = self.example["example_fresh_inputs"](GENERATOR)
        minimum = 500 + 1050 + 1003
        boundary = encode(dict(json.loads(line), totalMs=minimum))
        GENERATOR["read_fresh_inputs"](io.BytesIO(boundary + selection), inputs_sha256=pin(boundary)["sha256"],
                                       selection_sha256=pin(selection)["sha256"])
        for path, value, expected in (
                ("profileLimits.recoveryDeadlineMs", 60001, "PROFILE_LIMITS"),
                ("totalMs", minimum - 1, "PROFILE_LIMITS"),
                ("lastStartMs", 9999, "OBSERVER_RANGE"),
                ("observations.inclusionPosition.momentumHeight", 1, "OBSERVER_PLAN"),
                ("observations.provider.networkInfo.numPeers", 0, "PROVIDER_OBSERVATIONS"),
                ("observations.transport.handshakeDeadlineMs", 501, "LOOKUP_TRANSPORT")):
            spec = json.loads(line)
            target = spec
            *prefix, name = path.split(".")
            for key in prefix:
                target = target[key]
            target[name] = value
            raw, stages = encode(spec), []
            with self.subTest(path=path), self.assertRaises(ValueError):
                GENERATOR["read_fresh_inputs"](io.BytesIO(raw + selection), inputs_sha256=pin(raw)["sha256"],
                    selection_sha256=pin(selection)["sha256"], mark_stage=stages.append)
            self.assertEqual(stages[-1], expected)

    def test_handoff_example_keeps_the_same_positive_files_for_a_custom_workload(self):
        build = self.example["build_example_fixtures"]
        workload = dict(originals=[dict(requestId=f"row.{i}", maxCostUnits=i + 1) for i in range(100)])
        clean, original = build(workload)
        report, refusal = build(workload, handoff_refusal=True)
        self.assertEqual(report["reference"], clean)
        self.assertEqual(report["stagingBytes"], sum(map(len, refusal.values())))
        self.assertGreater(report["stagingBytes"], clean["stagingBytes"])
        candidate = json.loads(refusal.pop("manifest.private.json"))
        reference = json.loads(original.pop("manifest.private.json"))
        self.assertRegex(candidate.pop("handoffRefusalSha256"), r"^[a-f0-9]{64}$")
        self.assertEqual(candidate, dict(reference, version=12))
        self.assertEqual(len(original), 17)
        self.assertEqual(refusal, original)
        self.assertEqual(len(refusal["run-commands.jsonl"].splitlines()), 106)
        self.assertEqual(len(refusal["run-replies.jsonl"].splitlines()), 105)

    def test_handoff_cli_separates_the_four_expected_pairs_from_the_reference(self):
        raw = encode(dict(firstRequestId="private.first", remainingIdPrefix="private.job.", maxCostUnits=3))
        cmd = (self.example["sys"].executable, "-I", "-S", "-B", "qualification/check-clean-preparation.py",
               "--handoff-refusal", "--workload-sha256", pin(raw)["sha256"])
        status, output = self.example["_capture"](cmd, raw, 2048)
        self.assertEqual((status, output.count(b"\n")), (0, 1))
        report = json.loads(output)
        self.assertEqual(report["status"], "HANDOFF_REFUSAL_CANDIDATE_DATA_MATCHED")
        self.assertEqual((report["manifestVersion"], report["reference"]["manifestVersion"]), (12, 11))
        self.assertEqual(report["expectedHandoff"], dict(commands=4, replies=4, outcome="INPUT_REFUSED",
                         reason="PAYMENT_HASH_MISMATCH", providerActivationCommands=0))
        reference = report["reference"]
        self.assertEqual((reference["originals"], reference["exactReplays"]), (100, 1))
        self.assertIn("buyerChannelBytes", reference)
        for row in (reference, report):
            self.assertEqual((row["plannedWrites"], row["stagedFiles"], row["nativeExecutions"]), (18, 0, 0))
            self.assertEqual((row["host"], row["G1"]), ("SIMULATED", "OPEN"))
        for value in (b"private.", b"ServiceCredit", b"manifest.private", b"credential", b"/", b"Sha256"):
            self.assertNotIn(value, output)

    def test_handoff_example_rejects_mixed_modes_and_unreviewed_workloads_before_assembly(self):
        run = self.example["run_example"]
        raw = encode(dict(firstRequestId="one", remainingIdPrefix="r.", maxCostUnits=1))
        with patch.dict(run.__globals__, _capture=Mock(side_effect=AssertionError)) as env:
            for args in (["--candidate", "--handoff-refusal"], ["--handoff-refusal", "--candidate"],
                         ["--handoff-refusal", "--workload-sha256", pin(raw[:-1])["sha256"]]):
                with self.subTest(args=args), self.assertRaises(ValueError):
                    run(args, io.BytesIO(raw))
            with self.assertRaises(ValueError):
                self.example["build_example_fixtures"](handoff_refusal=1)
            env["_capture"].assert_not_called()

    def test_invalid_workloads_stop_before_starting_any_producer(self):
        run = self.example["run_example"]
        valid = encode(dict(firstRequestId="one", remainingIdPrefix="item.", maxCostUnits=1))
        with patch.dict(run.__globals__, _capture=Mock(side_effect=AssertionError)) as env:
            def invoke(raw, digest=None):
                return run(["--candidate", "--workload-sha256", digest or pin(raw)["sha256"]], io.BytesIO(raw))

            for raw in (b"", b"null", b'{"originals":[]}', valid.replace(b"{", b'{"firstRequestId":"two",'),
                        valid.replace(b'"one"', b'"item.1"'), valid.replace(b":1", b":true"),
                        valid.replace(b"{", b'{"credential":"private",'), valid.ljust(65537)):
                with self.subTest(length=len(raw)), self.assertRaises(ValueError):
                    invoke(raw)
            with self.assertRaises(ValueError):
                invoke(valid, pin(valid.rstrip())["sha256"])
            with self.assertRaises(ValueError):
                run(["--workload-sha256", pin(valid)["sha256"]], io.BytesIO(valid))
            env["_capture"].assert_not_called()

    def test_custom_cli_refuses_truncated_or_repinned_invalid_selections_without_output(self):
        cmd = (self.example["sys"].executable, "-I", "-S", "-B", "qualification/check-clean-preparation.py",
               "--candidate", "--workload-sha256")
        raw = encode(dict(firstRequestId="one", remainingIdPrefix="r.", maxCostUnits=1))
        digest = pin(raw)["sha256"]
        for data, selected in ((raw[:-1], digest), (b"null", pin(b"null")["sha256"]), (raw, digest.upper())):
            self.assertEqual(self.example["_capture"]((*cmd, selected), data, 2048), (1, b""))


class CleanPreparation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.selection, cls.prepared, cls.observer, cls.plan, cls.bundle, cls.compact = declared_example()
        cls.line = encode(cls.selection)
        cls.frames = cls.line + cls.prepared + cls.observer
        cls.manifest = BUILDER["build_manifest"](io.BytesIO(cls.frames), pin(cls.line)["sha256"], RUNNER)
        example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
        cls.recorded = example["example_selection"](RUNNER)
        cls.template = example["example_selection"](RUNNER,
            task_host=partial(CANDIDATE["task_host_selection"], Path("/synthetic")))
        cls.request_input = example["example_request_selection"](cls.template, encode)
        raw = encode(cls.request_input)
        cls.projected = CANDIDATE["plan_service_requests"](io.BytesIO(raw), pin(raw)["sha256"])
        cls.planned = example["example_planned_candidate"](cls.template, raw, cls.projected, CANDIDATE)
        cls.channel_input = example["example_request_selection"](cls.template, encode, channel=True)
        cls.scenario_input = example["example_scenario_input"](cls.channel_input["bundleInput"])
        scenario = example["example_scenario_input"](cls.channel_input["bundleInput"], derive_purchase=True)["scenario"]
        cls.payment_input = encode(example["example_payment_selection"](scenario, cls.channel_input["channelInput"], encode))
        raw = encode(cls.channel_input)
        cls.channel = CANDIDATE["plan_service_requests"](io.BytesIO(raw), pin(raw)["sha256"], channel=True)
        cls.channel_candidate = example["example_planned_candidate"](cls.template, raw, cls.channel, CANDIDATE)
        cls.parts = example["example_binary_parts"]()
        source = dict(cls.recorded["observerInput"], providerProfile=cls.recorded["bundleInput"]["providerProfile"])
        cls.report = json.loads(example["node_line"]((RUNNER["PREFLIGHT"], "--prepare-observer-fixture"),
                                                      encode(source), RUNNER["PREFLIGHT_INPUT_CAP"]))

    def setUp(self):
        self.task = SimpleNamespace(scratch=Path("/synthetic"), write=Mock(side_effect=self.write))
        self.files = {}
        self.info = SimpleNamespace(st_uid=os.getuid(), st_mode=stat.S_IFDIR | 0o700, st_dev=123)
        self.ports = dict(checked=Mock(side_effect=self.read), checked_stat=Mock(side_effect=self.binary_stat),
                          optional_lstat=Mock(side_effect=self.lookup),
                          spending_available_bytes=Mock(return_value=2**40), source_pin_plan=Mock(return_value=self.plan),
                          binary_pin=Mock(), bounded_stage=Mock())
        self.digest = pin(self.manifest)["sha256"]

    def lookup(self, path):
        return self.info if str(path.relative_to(self.task.scratch)) in (
            ".", "funding", "budget", "provider", "provider/observers") else None

    def write(self, name, raw, *, disposable):
        self.assertIs(disposable, False)
        self.assertNotIn(name, self.files)
        self.files[name] = raw
        return self.task.scratch / name

    def read(self, path, limit, private):
        self.assertTrue(private)
        self.assertEqual(path.parent, self.task.scratch)
        self.assertNotIn(path.name, {RUNNER["FILES"][role] for role in RUNNER["PRIVATE_FIXTURE_SIZES"]})
        if path.name == "manifest.private.json" and path.name not in self.files:
            raw = self.manifest
        else:
            raw = self.files[path.name]
        self.assertLessEqual(len(raw), limit)
        return raw

    def binary_stat(self, path, limit, private):
        self.assertTrue(private)
        self.assertEqual(path.parent, self.task.scratch)
        size = len(self.files[path.name])
        self.assertLessEqual(size, limit)
        return SimpleNamespace(st_dev=self.info.st_dev, st_size=size, st_mode=stat.S_IFREG | 0o600)

    def stage(self, **changes):
        inputs = BUILDER["reviewed_staging_inputs"](io.BytesIO(self.frames), runner=RUNNER,
            selection_sha256=pin(self.line)["sha256"], manifest_sha256=self.digest)
        return self.stage_inputs({**inputs, **changes})

    def stage_inputs(self, inputs, *, writer="stage_clean_fixtures"):
        operation = RUNNER[writer]
        self.task.write.assert_not_called()
        with patch.dict(operation.__globals__, self.ports), patch.object(Path, "stat", return_value=self.info), \
                patch.object(Path, "lstat", return_value=self.info), patch.object(Path, "iterdir", side_effect=lambda: iter(())):
            return operation(self.task, **inputs)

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
        self.assertEqual(self.ports["checked"].call_count, 16)
        self.ports["bounded_stage"].assert_not_called()
        self.ports["binary_pin"].assert_not_called()

    def test_funding_frame_cli_matches_the_four_independent_exchanges(self):
        node = runpy.run_path(str(HERE / "check-clean-preparation.py"))["node_line"]
        fields = {k: v for k, v in self.compact.items() if k not in ("serviceAuthorizations", "rpcCycle", "profilePlan")}
        self.assertEqual(len(fields), 8)
        result = json.loads(node(("qualification/api-credit-linux-acceptance-preflight.mjs", "--prepare-funding-frames"),
                                 encode(fields), RUNNER["PREFLIGHT_INPUT_CAP"]))
        self.assertEqual(result["status"], "FUNDING_FRAMES_PREPARED")
        self.assertIs(result["expectationsOnly"], True)
        self.assertEqual((result["nativeExecutions"], result["authority"], result["grantActivation"]),
                         (0, "NONE", "NOT_ESTABLISHED"))
        expected = json.loads(self.prepared)
        self.assertEqual(len(result["originalRequests"]), 100)
        for key, other in (("fundingCommands", "commands"), ("fundingReplies", "runReplies")):
            self.assertEqual(result[key], "".join(expected[other].splitlines(keepends=True)[:4]))

    def with_funding_plan(self, inputs):
        example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
        plan = example["example_funding_plan"](inputs, encode)
        return dict({k: v for k, v in inputs.items() if k not in ("prepareInput", "commitInput")}, fundingPlan=plan)

    def test_funding_plan_matches_the_independent_frames_and_complete_bundle(self):
        node = CANDIDATE["node_line"]
        inputs = self.with_funding_plan(self.compact)
        limit = RUNNER["PREFLIGHT_INPUT_CAP"]
        result = node((RUNNER["PREFLIGHT"], "--prepare-clean-bundle"), encode(inputs), limit)
        self.assertEqual(result, self.bundle)
        extras = {"serviceAuthorizations", "rpcCycle", "profilePlan"}
        def project(fields):
            selected = {k: v for k, v in fields.items() if k not in extras}
            return node((RUNNER["PREFLIGHT"], "--prepare-funding-frames"), encode(selected), limit)

        self.assertEqual(project(inputs), project(self.compact))
        for key in ("prepareInput", "commitInput"):
            mixed = {**inputs, key: self.compact[key]}
            with self.assertRaises(ValueError):
                project(mixed)
            with self.assertRaises(ValueError):
                node((RUNNER["PREFLIGHT"], "--prepare-clean-bundle"), encode(mixed), limit)

    def test_funding_plan_rebuilds_the_exact_candidate_and_requires_a_new_review(self):
        def build(selection):
            data = encode(selection)
            return CANDIDATE["prepare_candidate"](io.BytesIO(data), pin(data)["sha256"])

        fields = self.with_funding_plan(self.channel_input["channelInput"])
        raw = encode(dict(self.channel_input, channelInput=fields))
        plan = self.plan_cli(raw, "--plan-task-channel")
        self.assertEqual(plan, dict(self.channel, selectionSha256=pin(raw)["sha256"]))
        for key in (b"serializedCheckpoint", b"fundingPlan", b"originalGrantQueryProfile", b"expectedPins"):
            self.assertNotIn(key, encode(plan))
        old = dict(self.channel_candidate, requestInput=raw.decode())
        self.plan_cli(encode(old), "--staging-plan", failure="SERVICE_PLAN")
        selected = dict(old, servicePlanSha256=pin(encode(plan))["sha256"])
        reference = build(self.template)
        self.assertEqual(build(selected), reference)
        self.assertEqual(build(dict(self.planned, bundleInput=self.with_funding_plan(self.planned["bundleInput"]))),
                         reference)
        texts, _ = self.stage_and_read_candidate(selected)
        self.assertEqual(pin(b"".join(texts["commands"].splitlines(keepends=True)[:4])), plan["fundingCommandsPin"])

    def test_funding_plan_rejects_conflicting_fields_before_projection(self):
        original = self.channel_input["channelInput"]
        fields = self.with_funding_plan(original)
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            for key in ("prepareInput", "commitInput"):
                mixed = {**fields, key: original[key]}
                self.plan_cli(encode(dict(self.channel_input, channelInput=mixed)), "--plan-task-channel",
                              failure="SELECTION")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_funding_plan_checks_pins_request_lookup_and_policy_before_returning_frames(self):
        fields = self.with_funding_plan(self.channel_input["channelInput"])
        for path, value in (
            ("version", True), ("expectedPins", None), ("expectedPins.binding.paymentHash", "0" * 64),
            ("expectedPins.digests.paymentPayload", "0" * 64), ("originalRequest.requestId", "different"),
            ("originalRequest.contextBase64", "YQ=="), ("query.proof", None), ("query.requestId", "different"),
            ("query.expectedQueryDigest", "sha256:" + "0" * 64), ("transport.caBase64", "YQ=="),
            ("transport.requestDeadlineMs", 60000), ("policy.maxFusedPlasma", -1), ("runtimeContextDigest", ""),
        ):
            with self.subTest(path=path):
                plan = json.loads(fields["fundingPlan"])
                target = plan
                *parents, name = path.split(".")
                for key in parents:
                    target = target[key]
                target[name] = value
                changed = dict(fields, fundingPlan=encode(plan)[:-1].decode())
                self.plan_cli(encode(dict(self.channel_input, channelInput=changed)), "--plan-task-channel",
                              failure="FUNDING_FRAMES")
        for text in (fields["fundingPlan"] + " ", " " * 262145):
            self.plan_cli(encode(dict(self.channel_input, channelInput=dict(fields, fundingPlan=text))),
                          "--plan-task-channel", failure="FUNDING_FRAMES")
        self.task.write.assert_not_called()

    def test_bundle_recreates_the_same_reviewed_manifest_and_staging_inputs(self):
        self.assertEqual(json.loads(self.compact["rpcCycle"])["version"], 2)
        self.assertEqual(json.loads(json.loads(self.prepared)["rpcFixture"])["version"], 1)
        selection = self.bundle_selection()
        line = encode(selection)
        frames = line + self.bundle + self.observer
        digest = pin(line)["sha256"]
        self.assertEqual(BUILDER["build_manifest"](io.BytesIO(frames), digest, RUNNER), self.manifest)
        inputs = BUILDER["reviewed_staging_inputs"](io.BytesIO(frames), runner=RUNNER,
            selection_sha256=digest, manifest_sha256=self.digest)
        self.assertEqual(inputs, dict(profiles=self.selection["profiles"], prepared=self.prepared,
                                     observer_preparation=self.observer, manifest_sha256=self.digest))
        self.line, self.frames = line, frames
        self.assertEqual(self.stage()["files"], 14)

    def bundle_selection(self):
        selection = dict(self.selection, version=2, bundlePin=pin(self.bundle))
        del selection["profiles"], selection["preparedPin"]
        return selection

    def candidate_selection(self):
        buyer = json.loads(self.compact["runProfile"])
        spending = buyer["spendingFile"]
        policy = spending.pop("filePolicy")
        journal = json.loads(self.compact["providerProfile"])["journal"]
        host = encode(dict(version=1, nodePath=self.selection["node"]["path"], spendingRoot=spending["allowedRoot"],
                           journalRoot=journal["allowedRoot"], reservedBytes=policy["reservedBytes"],
                           maxDatabaseBytes=policy["maxDatabaseBytes"]))
        required = RUNNER["spending_required_bytes"](policy)
        text_bytes = sum(row["bytes"] for k, row in json.loads(self.manifest)["fixturePins"].items()
                         if k in RUNNER["CAPS"])
        receipt = dict(version=1, status="HOST_INPUTS_PREPARED", selectionSha256=pin(host)["sha256"],
                       runtimeBinaryPin=pin(bytes(120)), filePolicy=policy, requiredFreeBytes=str(required),
                       availableBytes=str(required + text_bytes), applicationProgramsExecuted=0,
                       nativeAcceptance="NOT_ESTABLISHED")
        fields = {key: self.selection[key] for key in ("bootstrapMs", "totalMs", "privatePins", "sourcePinsSha256")}
        inputs = dict(self.compact, runProfile=encode(buyer)[:-1].decode())
        return dict(version=1, hostSelection=host.decode(), hostReceipt=encode(receipt).decode(),
                    bundleInput=inputs, observerPreparation=self.observer.decode(), **fields)

    def test_single_selection_matches_independent_manifest_and_all_staged_texts(self):
        data = encode(self.candidate_selection())
        manifest, frames = CANDIDATE["prepare_candidate"](io.BytesIO(data), pin(data)["sha256"])
        # The old example pins a four-byte placeholder. Use a runtime-sized pin here.
        expected = json.loads(self.manifest)
        expected["node"].update(pin(bytes(120)))
        self.assertEqual(manifest, encode(expected))
        self.assertEqual(frames, encode(dict(self.bundle_selection(), node=expected["node"])) + self.bundle + self.observer)
        self.line, self.frames = frames.splitlines(keepends=True)[0], frames
        self.manifest, self.digest = manifest, pin(manifest)["sha256"]
        self.assertEqual(self.stage()["files"], 14)

    def candidate_cli(self, raw, digest=None, *, stage="SELECTION", bundle=None):
        output, errors = io.BytesIO(), io.StringIO()
        args = ["prepare-clean-candidate.py", "--selection-sha256", digest or pin(raw)["sha256"]]
        system = SimpleNamespace(argv=args, stdin=SimpleNamespace(buffer=io.BytesIO(raw)),
                                 stdout=SimpleNamespace(buffer=output), stderr=errors)
        producer = Mock(return_value=bundle)
        main = CANDIDATE["main"]
        with patch.dict(main.__globals__, sys=system, node_line=producer):
            self.assertEqual(main(), 0 if stage is None else 1)
        if stage is None:
            self.assertEqual(json.loads(output.getvalue())["fixturePins"], json.loads(self.manifest)["fixturePins"])
            self.assertEqual(errors.getvalue(), "")
        else:
            self.assertEqual(output.getvalue(), b"")
            self.assertEqual(errors.getvalue(), f"CLEAN_CANDIDATE_PREPARATION_UNKNOWN\nstage={stage}\n")
        if bundle is None:
            producer.assert_not_called()
        else:
            producer.assert_called_once_with((RUNNER["PREFLIGHT"], "--prepare-clean-bundle"), encode(self.compact),
                                             RUNNER["PREFLIGHT_INPUT_CAP"])
        self.task.write.assert_not_called()

    def test_compact_input_digest_size_and_field_boundaries_before_node(self):
        candidate = self.candidate_selection()
        raw = encode(candidate)
        self.candidate_cli(raw, "0" * 64)
        self.candidate_cli(raw + b"{}")
        self.candidate_cli(b'{"version":1,' + raw[1:])
        self.candidate_cli(raw + b" " * (CANDIDATE["LIMIT"] + 1 - len(raw)))
        replaced = dict(candidate["bundleInput"])
        replaced["credential"] = replaced.pop("profilePlan")
        self.candidate_cli(encode(dict(candidate, version=True)))
        self.candidate_cli(encode(dict(candidate, credential="extra")))
        self.candidate_cli(encode(dict(candidate, observerPreparation="{}")), stage="OBSERVER")
        self.candidate_cli(encode(dict(candidate, privatePins={})), stage="PRIVATE_PINS")
        self.candidate_cli(encode(dict(candidate, sourcePinsSha256="0" * 64)), stage="SOURCE_PLAN")
        for inputs in (replaced, self.compact, dict(candidate["bundleInput"], providerTls="extra")):
            self.candidate_cli(encode(dict(candidate, bundleInput=inputs)), stage="HOST_INPUTS")

    def test_compact_input_requires_exact_host_receipt_and_original_limits(self):
        candidate = self.candidate_selection()
        original = json.loads(candidate["hostReceipt"])
        for name in ("hostSelection", "hostReceipt"):
            self.candidate_cli(encode({**candidate, name: candidate[name].rstrip()}), stage="HOST_INPUTS")
        for change in (dict(status="UNKNOWN"), dict(applicationProgramsExecuted=False),
                       dict(nativeAcceptance="PASS"), dict(runtimeBinaryPin=pin(b"short")),
                       dict(requiredFreeBytes="0"), dict(availableBytes="0"), dict(extra=1),
                       dict(filePolicy=dict(original["filePolicy"], reservedBytes="87654")),
                       dict(filePolicy=dict(original["filePolicy"], expectedDevice="01"))):
            receipt = encode({**original, **change}).decode()
            self.candidate_cli(encode(dict(candidate, hostReceipt=receipt)), stage="HOST_INPUTS")

    def test_compact_input_checks_both_profile_roots_even_with_a_new_host_digest(self):
        candidate = self.candidate_selection()
        for key in ("spendingRoot", "journalRoot"):
            host = encode({**json.loads(candidate["hostSelection"]), key: "/other/store"})
            receipt = encode(dict(json.loads(candidate["hostReceipt"]), selectionSha256=pin(host)["sha256"]))
            raw = encode(dict(candidate, hostSelection=host.decode(), hostReceipt=receipt.decode()))
            self.candidate_cli(raw, stage="HOST_INPUTS")

    def test_compact_input_checks_room_for_all_texts_and_observer_before_output(self):
        candidate = self.candidate_selection()
        self.candidate_cli(encode(candidate), bundle=self.bundle, stage=None)
        receipt = json.loads(candidate["hostReceipt"])
        receipt["availableBytes"] = str(int(receipt["availableBytes"]) - 1)
        raw = encode(dict(candidate, hostReceipt=encode(receipt).decode()))
        self.candidate_cli(raw, bundle=self.bundle, stage="STAGING_CAPACITY")
        observer = json.loads(self.observer)
        observer["attestation"]["request"]["recordKey"] = "sha256:" + "0" * 64
        raw = encode(dict(candidate, observerPreparation=encode(observer).decode()))
        self.candidate_cli(raw, bundle=self.bundle, stage="MANIFEST")
        self.candidate_cli(encode(candidate), bundle=self.bundle[:-1], stage="MANIFEST")

    def test_compact_input_rejects_an_unrelated_bundle_even_with_its_own_valid_receipt(self):
        candidate = self.candidate_selection()
        host = json.loads(candidate["hostReceipt"])
        host["filePolicy"]["expectedDevice"] = "9876"
        raw = encode(dict(candidate, hostReceipt=encode(host).decode()))
        operation = CANDIDATE["prepare_candidate"]
        producer = Mock(return_value=self.bundle)
        with patch.dict(operation.__globals__, node_line=producer):
            with self.assertRaises(ValueError):
                operation(io.BytesIO(raw), pin(raw)["sha256"])
        producer.assert_called_once()
        sent = json.loads(producer.call_args.args[1])
        self.assertEqual(json.loads(sent["runProfile"])["spendingFile"]["filePolicy"], host["filePolicy"])
        self.task.write.assert_not_called()

    def test_recorded_replies_match_independent_selection_and_all_fourteen_staged_files(self):
        # Construct version 1 explicitly from the separate observer CLI output.
        manual = dict(self.recorded, version=1, observerPreparation=self.report["observerPreparation"])
        del manual["observerInput"]
        bundle = manual["bundleInput"]
        plan = dict(json.loads(bundle["profilePlan"]), observerRecordKey=self.report["observerRecordKey"])
        manual["bundleInput"] = dict(bundle, inclusion=self.report["inclusion"], profilePlan=encode(plan)[:-1].decode())
        raw = encode(manual)
        expected = CANDIDATE["prepare_candidate"](io.BytesIO(raw), pin(raw)["sha256"])
        raw = encode(self.recorded)
        self.manifest, self.frames = CANDIDATE["prepare_candidate"](io.BytesIO(raw), pin(raw)["sha256"])
        self.assertEqual((self.manifest, self.frames), expected)
        self.line, self.digest = self.frames.splitlines(keepends=True)[0], pin(self.manifest)["sha256"]
        self.assertEqual(self.stage()["files"], 14)
        retained = self.files[RUNNER["FILES"]["observerPreparation"]]
        self.assertEqual(pin(retained), self.report["observerPreparationPin"])
        self.assertEqual([item["reply"] for item in json.loads(retained)["observations"]],
                         json.loads(self.recorded["observerInput"]["replies"]))
        self.assertEqual(RUNNER["read_fixture_attestation"](retained)["observerRevision"], 5)
        self.ports["binary_pin"].assert_not_called()
        self.ports["bounded_stage"].assert_not_called()

    def plan_cli(self, raw, flag, *, failure=None, digest=None, tty=False):
        args = ["prepare-clean-candidate.py", "--selection-sha256", digest or pin(raw)["sha256"], flag]
        return self.json_cli(args, raw, failure=failure, tty=tty)

    def json_cli(self, args, raw, *, failure=None, tty=False):
        output, errors = io.BytesIO(), io.StringIO()
        system = SimpleNamespace(argv=args,
                                 stdin=SimpleNamespace(buffer=io.BytesIO(raw)), stdout=SimpleNamespace(buffer=output),
                                 stderr=errors)
        main = CANDIDATE["main"]
        with patch.dict(main.__globals__, sys=system), patch.object(output, "isatty", return_value=tty):
            result = main()
        if failure:
            self.assertEqual(result, 1)
            self.assertEqual(output.getvalue(), b"")
            self.assertEqual(errors.getvalue(), f"CLEAN_CANDIDATE_PREPARATION_UNKNOWN\nstage={failure}\n")
            return
        self.assertEqual(result, 0, errors.getvalue())
        self.assertEqual(errors.getvalue(), "")
        plan = json.loads(output.getvalue())
        self.assertEqual(encode(plan), output.getvalue())
        return plan

    def test_plan_task_requests_before_observation_and_match_all_staged_originals(self):
        raw = encode(self.request_input)
        report = self.plan_cli(raw, "--plan-service-requests")
        self.assertEqual(report["status"], "TASK_SERVICE_REQUESTS_PLANNED")
        self.assertEqual(report["selectionSha256"], pin(raw)["sha256"])
        self.assertEqual((report["authority"], report["grantActivation"], report["nativeExecutions"]),
                         ("NONE", "NOT_ESTABLISHED", 0))
        self.assertEqual(report["requestPlan"], self.template["bundleInput"]["requestPlan"])
        self.assertNotIn(b"/synthetic", encode(report))
        self.assertNotIn(b"authorizationHeader", encode(report))
        self.assertEqual(pin(encode(report))["sha256"], self.planned["servicePlanSha256"])
        texts, _ = self.stage_and_read_candidate(self.planned)
        calls = [json.loads(line) for line in texts["commands"].splitlines()]
        originals = [call["input"] for call in calls if call["operation"] == "submitService"]
        self.assertEqual(len(originals), 100)
        self.assertEqual(report["originalRequests"], [item["originalRequestJson"] for item in originals])
        for item in originals:
            key = json.loads(item["originalRequestJson"])["requestId"]
            self.assertEqual(item["authorizationHeader"], self.planned["serviceHeadersById"][key])
        self.assertEqual([call["input"] for call in calls if call["operation"] == "replayService"], originals[:1])
        self.assertEqual(report["predictedGrantId"], calls[3]["input"]["selectedGrantId"])

    def test_task_channel_matches_staged_funding_and_rpc_before_headers(self):
        raw = encode(self.channel_input)
        report = self.plan_cli(raw, "--plan-task-channel")
        self.assertEqual(report, self.channel)
        self.assertEqual(report["status"], "TASK_CHANNEL_PLANNED")
        self.assertIs(report["expectationsOnly"], True)
        self.assertEqual(report["selectionSha256"], pin(raw)["sha256"])
        self.assertEqual((report["authority"], report["grantActivation"], report["nativeExecutions"]),
                         ("NONE", "NOT_ESTABLISHED", 0))
        self.assertEqual(report["originalRequests"], self.projected["originalRequests"])
        self.assertEqual(set(report["providerHeaderBytes"]), {"funding", "grantLookup", "largestService"})
        self.assertEqual(set(report) - set(self.projected), {"expectationsOnly", "buyerChannelBytes",
            "fundingCommandsPin", "fundingRepliesPin", "rpcFixturePin", "expectedRpcCalls", "minimumProviderJournalBytes"})
        for field in (b"serializedCheckpoint", b"originalGrantQueryProfile", b"/synthetic", b"authorizationHeader",
                      b"originalTransactionHash"):
            self.assertNotIn(field, encode(report))
        self.assertEqual(set(self.channel_candidate["bundleInput"]), {"profilePlan"})
        texts, _ = self.stage_and_read_candidate(self.channel_candidate)
        channel = report["buyerChannelBytes"]
        for role, name, direction in (("commands", "fundingCommandsPin", "input"),
                                      ("runReplies", "fundingRepliesPin", "output")):
            prefix = b"".join(texts[role].splitlines(keepends=True)[:4])
            self.assertEqual(pin(prefix), report[name])
            self.assertEqual(channel[direction], len(prefix) + report["buyerServiceBytes"][direction])
        self.assertEqual(len(texts["runReplies"]), channel["output"])
        self.assertLess(len(texts["commands"]), channel["input"])  # Inert headers.
        self.assertEqual(pin(texts["rpcFixture"]), report["rpcFixturePin"])
        routes = json.loads(texts["rpcFixture"])["transcript"]
        self.assertEqual({k: len(rows) for k, rows in routes.items()}, report["expectedRpcCalls"])

    def test_task_channel_rejects_short_output_before_collecting_headers(self):
        def selection(original, limit):
            fields = original["bundleInput"]
            profile = json.loads(fields["runProfile"])
            profile["limits"] = dict(maxLineBytes=8192, maxOutputBytes=limit)
            return encode(dict(original, bundleInput=dict(fields, runProfile=encode(profile)[:-1].decode())))

        exact = self.channel["buyerChannelBytes"]["output"]
        self.assertEqual(exact, 65627)
        self.plan_cli(selection(self.request_input, 65536), "--plan-service-requests")
        for limit in (65536, exact - 1):
            self.plan_cli(selection(self.channel_input, limit), "--plan-task-channel", failure="FUNDING_FRAMES")
        result = self.plan_cli(selection(self.channel_input, exact), "--plan-task-channel")
        self.assertEqual(result["buyerChannelBytes"]["output"], exact)
        self.task.write.assert_not_called()

    def test_scenario_matches_both_profiles_and_plans_before_proofs(self):
        templates = CANDIDATE["task_profile_templates"](self.scenario_input["scenario"])
        self.assertEqual(templates, {k: self.request_input["bundleInput"][k] for k in ("runProfile", "providerProfile")})
        _, profiles, _ = CANDIDATE["bind_host"](self.request_input, planning_requests=True)
        for request, flag, expected in ((self.request_input, "--plan-service-requests", self.projected),
                                        (self.channel_input, "--plan-task-channel", self.channel)):
            raw = encode(dict(request, bundleInput=self.scenario_input))
            report = self.plan_cli(raw, flag)
            pins = report.pop("taskProfilePins")
            self.assertEqual(report, dict(expected, selectionSha256=pin(raw)["sha256"]))
            self.assertEqual(pins, {k: pin(profiles[k].encode()) for k in templates})
            for value in (b"/synthetic", b"purchaseExpectationJson", b"publicCaPem", b"authorityRecord"):
                self.assertNotIn(value, encode(report))
        self.task.write.assert_not_called()

    def purchase_scenario(self):
        # Supply only the independently chosen terms, never the reference header.
        scenario = json.loads(encode(self.scenario_input["scenario"]))
        scenario["version"] = 2
        buyer = scenario["buyer"]
        del buyer["paymentRequiredHeader"]
        buyer["purchaseExpectation"] = json.loads(buyer.pop("purchaseExpectationJson"))
        return scenario

    def unsigned_selection(self):
        payment = json.loads(self.payment_input)
        cycle = json.loads(self.channel_input["channelInput"]["rpcCycle"])
        observations = {key: cycle[key] for key in ("frontierMomentum", "frontierAccountBlock", "buyer")}
        return dict(version=1, scenario=payment["scenario"], funding=payment["funding"], observations=observations)

    def test_unsigned_block_reproduces_the_retained_block_before_a_transaction_exists(self):
        raw = encode(self.unsigned_selection())
        payment = json.loads(self.payment_input)
        retained = payment.pop("originalUnsignedBlock")
        for field in (b'"expectedPins"', b'"accountBlock"', b'"originalPayment"', b'"paymentRequiredHeader"',
                      b'"originalTransactionHash"', b'"polls"', retained["hash"].encode()):
            self.assertNotIn(field, raw)
        with patch.dict(CANDIDATE["RUNNER"], prepare_host_inputs=Mock(side_effect=AssertionError)):
            result = self.plan_cli(raw, "--prepare-unsigned-block")
        self.assertEqual(result, dict(originalUnsignedBlock=retained, authority="NONE", keyAddressBinding="NOT_PERFORMED",
                                      chainAuthentication="NOT_ESTABLISHED", signingAuthorization="NOT_ESTABLISHED"))
        payment["originalUnsignedBlock"] = result["originalUnsignedBlock"]
        assembled = self.plan_cli(encode(payment), "--prepare-original-payment")
        self.assertEqual(assembled["originalPayment"], self.channel_input["channelInput"]["originalPayment"])
        self.task.write.assert_not_called()

    def test_unsigned_block_uses_selected_momentum_without_replacing_retained_payment(self):
        selected = self.unsigned_selection()
        momentum = selected["observations"]["frontierMomentum"]
        momentum.update(previousHash=momentum["hash"], height=101, hash="5" * 64)
        block = self.plan_cli(encode(selected), "--prepare-unsigned-block")["originalUnsignedBlock"]
        payment = json.loads(self.payment_input)
        self.assertEqual(block["momentumAcknowledged"], dict(height=101, hash="5" * 64))
        self.assertNotEqual(block["hash"], payment["originalUnsignedBlock"]["hash"])
        payment["originalUnsignedBlock"] = block
        self.plan_cli(encode(payment), "--prepare-original-payment", failure="ORIGINAL_PAYMENT")
        self.task.write.assert_not_called()

    def test_unsigned_block_requires_consistent_chain_account_plasma_and_funding(self):
        for path, value in (
            ("observations.frontierMomentum.chainIdentifier", 1),
            ("observations.frontierAccountBlock.height", 7),
            ("observations.buyer.heightTwo.list.0.previousHash", "a" * 64),
            ("observations.buyer.accountInfo.balanceInfoMap.zts1znnxxxxxxxxxxxxx9z4ulx.balance", "4"),
            ("observations.buyer.sporks.list.1.activated", True),
            ("observations.buyer.sporks.count", 129),
            ("observations.buyer.plasma.requiredDifficulty", 1),
            ("observations.buyer.plasma.availablePlasma", 1),
            ("observations.buyer.polls", []), ("observations.originalTransactionHash", "1" * 64),
            ("observations.provider", {}), ("funding.policy.maxFusedPlasma", 1),
            ("funding.originalRequest.requestBodyBase64", "YQ=="), ("funding.query", {}),
            ("scenario.buyer.expectedPublicKey", "short"), ("scenario.buyer.expectedAddress", "other"),
            ("scenario.provider.selection.offerVersion", 2),
        ):
            selected = self.unsigned_selection()
            target = selected
            *parents, key = path.split(".")
            for name in parents:
                target = target[int(name) if isinstance(target, list) else name]
            target[key] = value
            with self.subTest(path=path):
                self.plan_cli(encode(selected), "--prepare-unsigned-block", failure="UNSIGNED_BLOCK")
        self.task.write.assert_not_called()

    def test_unsigned_block_refuses_unreviewed_mixed_or_public_output_before_node(self):
        selected, flag = self.unsigned_selection(), "--prepare-unsigned-block"
        raw = encode(selected)
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            self.plan_cli(raw, flag, tty=True, failure="PRIVATE_OUTPUT")
            self.plan_cli(raw, flag, digest="0" * 64, failure="SELECTION")
            self.plan_cli(b'{"version":1,' + raw[1:], flag, failure="SELECTION")
            for change in (dict(expectedPins={}), dict(accountBlock={}), dict(originalUnsignedBlock={}),
                           dict(observations="x" * 524288), dict(scenario=self.scenario_input["scenario"])):
                self.plan_cli(encode(dict(selected, **change)), flag, failure="UNSIGNED_BLOCK")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_unsigned_block_checks_projection_before_releasing_private_output(self):
        raw, flag = encode(self.unsigned_selection()), "--prepare-unsigned-block"
        result = self.plan_cli(raw, flag)
        block = result["originalUnsignedBlock"]
        for change in (dict(authority="OTHER"), dict(chainAuthentication="OTHER"), dict(extra=True),
                       dict(keyAddressBinding="OTHER"), dict(signingAuthorization="OTHER"),
                       *(dict(originalUnsignedBlock=dict(block, **edit)) for edit in (
                           dict(unknown=True), dict(signature="anything"), dict(nonce="1" * 16), dict(height=8),
                           dict(amount="4"), dict(difficulty=False), dict(hash="missing"), dict(data="YQ==")))):
            line = encode(dict(result, **change))
            with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(return_value=line)):
                self.plan_cli(raw, flag, failure="UNSIGNED_BLOCK")
        self.task.write.assert_not_called()

    def test_original_payment_reproduces_the_exact_checkpoint_and_feeds_the_lookup(self):
        selected = json.loads(self.payment_input)
        self.assertEqual(set(selected), {"version", "scenario", "funding", "originalUnsignedBlock",
                                         "accountBlock", "expectedPins"})
        for field in (b'"originalPayment"', b'"serializedCheckpoint"', b'"proof"', b'"paymentRequiredHeader"'):
            self.assertNotIn(field, self.payment_input)
        with patch.dict(CANDIDATE["RUNNER"], prepare_host_inputs=Mock(side_effect=AssertionError)):
            result = self.plan_cli(self.payment_input, "--prepare-original-payment")
        self.assertEqual(result, dict(originalPayment=self.channel_input["channelInput"]["originalPayment"],
                                      authority="NONE", signatureValidation="NOT_PERFORMED"))
        payment = json.loads(result["originalPayment"])
        self.assertEqual(payment["expectedPins"], selected["expectedPins"])
        checkpoint = json.loads(payment["serializedCheckpoint"])
        payload = json.loads(b64decode(checkpoint["originalBytes"]["paymentPayload"]))
        self.assertEqual(payload["payload"]["transaction"], selected["accountBlock"])
        lookup, query = self.grant_query_selection()
        lookup["originalPayment"] = result["originalPayment"]
        prepared = self.plan_cli(encode(lookup), "--prepare-grant-query")
        self.assertEqual(prepared["originalFunding"], self.channel_input["bundleInput"]["originalFunding"])
        self.assertEqual(prepared["request"]["canonicalBodyDigest"], query["expectedQueryDigest"])
        self.task.write.assert_not_called()

    def test_original_payment_preserves_independently_selected_context_bytes(self):
        selected = json.loads(self.payment_input)
        request = selected["funding"]["originalRequest"]
        context = b"\x00synthetic context\n\xff"
        request.update(requestId="alternate.post", contextId="alternate.context", contextBase64=b64encode(context).decode())
        pins = selected["expectedPins"]
        pins["binding"].update(requestId=request["requestId"], contextId=request["contextId"])
        pins["digests"]["context"] = pin(context)["sha256"]
        result = self.plan_cli(encode(selected), "--prepare-original-payment")
        checkpoint = json.loads(json.loads(result["originalPayment"])["serializedCheckpoint"])
        self.assertEqual(checkpoint["binding"], pins["binding"])
        self.assertEqual(b64decode(checkpoint["originalBytes"]["context"]), context)
        self.assertEqual(checkpoint["digests"], pins["digests"])
        self.task.write.assert_not_called()

    def test_original_payment_refuses_different_block_terms_or_commit_pins(self):
        for path, value in (("originalUnsignedBlock.amount", "9"), ("accountBlock.height", 99),
                            ("accountBlock.signature", ""), ("originalUnsignedBlock.difficulty", 1),
                            ("accountBlock.nonce", "1" * 16), ("funding.policy.maxFusedPlasma", 1),
                            ("funding.originalRequest.requestBodyBase64", "YQ=="),
                            ("funding.originalRequest.contextId", "another-id"),
                            ("funding.originalRequest.contextBase64", "YQ=="),
                            ("funding.runtimeContextDigest", "unknown"), ("funding.query", {}),
                            ("expectedPins.binding.paymentHash", "0" * 64),
                            ("expectedPins.binding.origin", "https://127.0.0.1:4444"),
                            ("expectedPins.digests.paymentPayload", "0" * 64),
                            ("expectedPins.digests.paymentRequirements", "0" * 64),
                            ("scenario.buyer.expectedPublicKey", "A" * 43 + "="),
                            ("scenario.buyer.expectedAddress", "other"),
                            ("scenario.provider.selection.offerVersion", 2)):
            selected = json.loads(self.payment_input)
            target = selected
            *parents, key = path.split(".")
            for name in parents:
                target = target[name]
            target[key] = value
            with self.subTest(path=path):
                self.plan_cli(encode(selected), "--prepare-original-payment", failure="ORIGINAL_PAYMENT")
        self.task.write.assert_not_called()

    def test_original_payment_refuses_unreviewed_or_mixed_input_before_node(self):
        selected = json.loads(self.payment_input)
        flag = "--prepare-original-payment"
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            self.plan_cli(self.payment_input, flag, tty=True, failure="PRIVATE_OUTPUT")
            self.plan_cli(self.payment_input, flag, digest="0" * 64, failure="SELECTION")
            self.plan_cli(b'{"version":1,' + self.payment_input[1:], flag, failure="SELECTION")
            for change in (dict(version=2), dict(scenario=self.scenario_input["scenario"]),
                           dict(originalPayment="{}"), dict(accountBlock="x" * 524288)):
                self.plan_cli(encode(dict(selected, **change)), flag, failure="ORIGINAL_PAYMENT")
            for key in ("expectedPins", "originalUnsignedBlock", "accountBlock"):
                self.plan_cli(encode({k: v for k, v in selected.items() if k != key}), flag, failure="ORIGINAL_PAYMENT")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_original_payment_checks_retained_bytes_before_private_output(self):
        flag = "--prepare-original-payment"
        result = self.plan_cli(self.payment_input, flag)
        payment = json.loads(result["originalPayment"])
        checkpoint = json.loads(payment["serializedCheckpoint"])
        checkpoint["originalBytes"]["paymentPayload"] = "YQ=="
        payment["serializedCheckpoint"] = json.dumps(checkpoint, separators=(",", ":"))
        for change in (dict(originalPayment=encode(payment)[:-1].decode()), dict(signatureValidation="VERIFIED"),
                       dict(authority="OTHER"), dict(extra=True)):
            with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(return_value=encode(dict(result, **change)))):
                self.plan_cli(self.payment_input, flag, failure="ORIGINAL_PAYMENT")
        self.task.write.assert_not_called()

    def grant_query_selection(self):
        inputs = self.channel_input["channelInput"]
        commit = json.loads(inputs["commitInput"])
        query = json.loads(commit["originalGrantQueryProfile"])["query"]
        return dict(version=1, scenario=self.purchase_scenario(), originalPayment=inputs["originalPayment"],
                    expectedPins=commit["expectedPins"], requestId=query["requestId"]), query

    def lookup_inputs(self):
        raw = json.dumps(self.unsigned_selection(), indent=1).encode()
        payment = json.loads(self.payment_input)
        unsigned = encode(self.plan_cli(raw, "--prepare-unsigned-block"))
        lookup, _ = self.grant_query_selection()
        material = dict(version=1, unsignedBlockPin=pin(unsigned), accountBlock=payment["accountBlock"],
                        expectedPins=lookup["expectedPins"], requestId=lookup["requestId"])
        return raw, material

    def lookup_cli(self, raw, line, *, selection_pin=None, material_pin=None, **kwargs):
        args = ["prepare-clean-candidate.py", "--prepare-purchase-lookup",
                "--selection-sha256", selection_pin or pin(raw)["sha256"],
                "--material-sha256", material_pin or pin(line)["sha256"]]
        return self.json_cli(args, line + raw, **kwargs)

    def pin_plan_cli(self, raw, line, *, selection_pin=None, material_pin=None, **kwargs):
        args = ["prepare-clean-candidate.py", "--plan-commit-pins",
                "--selection-sha256", selection_pin or pin(raw)["sha256"],
                "--material-sha256", material_pin or pin(line)["sha256"]]
        return self.json_cli(args, line + raw, **kwargs)

    def pin_inputs(self):
        raw, material = self.lookup_inputs()
        return raw, {k: material[k] for k in ("version", "unsignedBlockPin", "accountBlock")}

    def test_fixture_funding_matches_the_separate_commands_with_binary_response_and_exact_selection(self):
        raw, material = self.pin_inputs()
        projection = encode(self.plan_cli(raw, "--prepare-unsigned-block"))
        block = material["accountBlock"]
        block_hash = bytes.fromhex(block["hash"])
        response = bytes(range(192, 256))
        block["signature"] = b64encode(response).decode("ascii")
        returned = encode(material)
        expected = encode(self.pin_plan_cli(raw, returned))
        responses = {block_hash: response}
        stages = []

        def review_unsigned(line):
            self.assertEqual(line, projection)
            self.assertEqual(json.loads(line)["originalUnsignedBlock"], dict(block, signature=""))
            responses.clear()
            return material["unsignedBlockPin"]["sha256"]

        review_return = Mock(return_value=pin(returned)["sha256"])
        with patch.dict(CANDIDATE["plan_commit_pins"].__globals__,
                        prepare_original_payment=Mock(side_effect=AssertionError)):
            result = GENERATOR["prepare_fixture_funding"](
                raw, selection_sha256=pin(raw)["sha256"], block_responses=responses,
                review_unsigned=review_unsigned, review_block_return=review_return, mark_stage=stages.append)
        review_return.assert_called_once_with(returned)
        self.assertEqual(result, (returned, expected))
        self.assertEqual(stages.count("UNSIGNED_REVIEW"), 1)
        self.assertLess(stages.index("UNSIGNED_REVIEW"), stages.index("BLOCK_RETURN_REVIEW"))
        self.assertLess(stages.index("BLOCK_RETURN_REVIEW"), stages.index("COMMIT_PINS"))
        self.task.write.assert_not_called()

    def test_fixture_funding_requires_exact_review_and_one_response_for_this_block_before_planning(self):
        raw, material = self.pin_inputs()
        block = material["accountBlock"]
        key = bytes.fromhex(block["hash"])
        value = b64decode(block["signature"])
        other = bytes([key[0] ^ 1]) + key[1:]
        projection = encode(self.plan_cli(raw, "--prepare-unsigned-block"))
        returned = encode(material)
        stages = []
        refused = Mock(side_effect=AssertionError)
        unsigned = Mock(return_value=pin(projection)["sha256"])
        options = dict(selection_sha256=pin(raw)["sha256"], block_responses={key: value},
                       review_unsigned=unsigned, review_block_return=refused, mark_stage=stages.append)
        with patch.dict(CANDIDATE, plan_commit_pins=refused):
            for changes, stage in (
                    (dict(selection_sha256=pin(raw + b"\n")["sha256"], review_unsigned=refused), "SELECTION"),
                    (dict(block_responses={}, review_unsigned=refused), "FIXTURE_FUNDING"),
                    (dict(block_responses={key: value, other: value}, review_unsigned=refused), "FIXTURE_FUNDING"),
                    (dict(review_unsigned=lambda _: pin(projection[:-1])["sha256"]), "UNSIGNED_REVIEW"),
                    (dict(review_unsigned=lambda _: True), "UNSIGNED_REVIEW"),
                    (dict(block_responses={other: value}), "BLOCK_RESPONSE"),
                    (dict(block_responses={key.hex(): value}), "BLOCK_RESPONSE"),
                    (dict(block_responses={key: value[:-1]}), "BLOCK_RESPONSE"),
                    (dict(block_responses={key: bytearray(value)}), "BLOCK_RESPONSE"),
                    (dict(review_block_return=lambda _: pin(returned[:-1])["sha256"]), "BLOCK_RETURN_REVIEW"),
                    (dict(review_block_return=lambda _: True), "BLOCK_RETURN_REVIEW")):
                with self.subTest(stage=stage), self.assertRaises(ValueError):
                    GENERATOR["prepare_fixture_funding"](raw, **dict(options, **changes))
                self.assertEqual(stages[-1], stage)
        refused.assert_not_called()
        self.task.write.assert_not_called()

    def test_commit_pins_match_the_independent_fixture_without_encoder_or_checkpoint_input(self):
        raw, material = self.pin_inputs()
        line = encode(material)
        for field in (b'"expectedPins"', b'"paymentPayload"', b'"serializedCheckpoint"', b'"originalPayment"'):
            self.assertNotIn(field, line + raw)
        scope = CANDIDATE["main"].__globals__
        with patch.dict(scope, prepare_original_payment=Mock(side_effect=AssertionError),
                        node_line=Mock(wraps=scope["node_line"])):
            report = self.pin_plan_cli(raw, line)
            scope["prepare_original_payment"].assert_not_called()
            calls = scope["node_line"].call_args_list
            self.assertEqual([c.args[0][-1] for c in calls], ["--unsigned-block", "qualification/prepare-clean-purchase.mjs"])
            for call in calls:
                self.assertNotIn(b'"accountBlock"', call.args[1])
        reference = json.loads(self.payment_input)["expectedPins"]
        self.assertEqual(report, dict(version=1, status="COMMIT_PINS_PLANNED", authority="NONE",
                                      signatureValidation="NOT_PERFORMED", selectionSha256=pin(raw)["sha256"],
                                      materialSha256=pin(line)["sha256"], candidatePins=reference))
        self.task.write.assert_not_called()

    def test_commit_pins_use_wire_order_and_binary_context_with_separate_generated_frames(self):
        raw, material = self.pin_inputs()
        selected = json.loads(raw)
        request = selected["funding"]["originalRequest"]
        context = b"\0changed\n\xff"
        request.update(requestId="post.two", contextId="context.two", contextBase64=b64encode(context).decode())
        block = material["accountBlock"]
        # Deliberately inert bytes. Neither producer verifies a signature.
        block["signature"] = b64encode(b"." * 64).decode()
        block["momentumAcknowledged"] = dict(reversed(list(block["momentumAcknowledged"].items())))
        material["accountBlock"] = dict(reversed(list(block.items())))
        line = (json.dumps(material) + "\n").encode()
        pins = self.pin_plan_cli(encode(selected), line)["candidatePins"]
        reference = json.loads(self.payment_input)
        expected = reference["expectedPins"]
        self.assertEqual(pins["binding"], dict(expected["binding"], requestId="post.two", contextId="context.two"))
        self.assertNotEqual(pins["digests"]["paymentPayload"], expected["digests"]["paymentPayload"])
        self.assertEqual(pins["digests"], dict(expected["digests"], context=pin(context)["sha256"],
                                                paymentPayload=pins["digests"]["paymentPayload"]))
        # Cross-check the alternative DATA vector with the application encoder.
        changed = dict(reference, accountBlock=block, funding=selected["funding"], expectedPins=pins)
        original = self.plan_cli(encode(changed), "--prepare-original-payment")
        checkpoint = json.loads(json.loads(original["originalPayment"])["serializedCheckpoint"])
        self.assertEqual(pins["digests"], {k: pin(b64decode(v))["sha256"] for k, v in checkpoint["originalBytes"].items()})
        self.assertEqual(json.loads(b64decode(checkpoint["originalBytes"]["paymentPayload"]))["payload"]["transaction"], block)
        self.task.write.assert_not_called()

    def test_commit_pins_require_private_output_and_two_exact_inputs_before_projection(self):
        raw, material = self.pin_inputs()
        line = encode(material)
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            self.pin_plan_cli(raw, line, tty=True, failure="PRIVATE_OUTPUT")
            self.pin_plan_cli(raw, line, selection_pin=pin(raw.rstrip() + b"\n")["sha256"], failure="SELECTION")
            self.pin_plan_cli(raw, line, material_pin=pin(line[:-1])["sha256"], failure="PURCHASE_MATERIAL")
            for changed in (line[:-1], line.replace(b'"version":1', b'"version":1,"version":1'),
                            encode(dict(material, expectedPins=json.loads(self.payment_input)["expectedPins"])),
                            encode(dict(material, requestId="read")), encode(dict(material, unsignedBlockPin=None))):
                self.pin_plan_cli(raw, changed, failure="PURCHASE_MATERIAL")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_commit_pins_refuse_drift_in_the_reviewed_unsigned_line_or_returned_fields(self):
        raw, material = self.pin_inputs()
        self.pin_plan_cli(raw, encode(dict(material, unsignedBlockPin=pin(b"other\n"))), failure="UNSIGNED_BLOCK")
        block = material["accountBlock"]
        for change in (dict(amount="9"), dict(version=True), dict(hash="5" * 64), dict(extra=True),
                       dict(signature=""), dict(signature="A" * 85 + "B=="), dict(signature=b64encode(bytes(63)).decode())):
            with self.subTest(field=next(iter(change))):
                self.pin_plan_cli(raw, encode(dict(material, accountBlock=dict(block, **change))), failure="COMMIT_PINS")
        self.task.write.assert_not_called()

    def test_purchase_lookup_matches_separate_steps_without_disclosing_checkpoint_or_proof(self):
        raw, material = self.lookup_inputs()
        selected, _ = self.grant_query_selection()
        expected = self.plan_cli(encode(selected), "--prepare-grant-query")
        original = CANDIDATE["main"].__globals__["node_line"]
        with patch.dict(CANDIDATE["RUNNER"], prepare_host_inputs=Mock(side_effect=AssertionError)), \
                patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(wraps=original)) as ports:
            result = self.lookup_cli(raw, encode(material))
            calls = ports["node_line"].call_args_list
        self.assertEqual([c.args[0][-1] for c in calls], ["--unsigned-block", "--original-payment", "--grant-query"])
        self.assertNotIn(b'"accountBlock"', calls[0].args[1])
        self.assertNotIn(b'"expectedPins"', calls[0].args[1])
        self.assertEqual(result, expected)
        for field in (b'"originalUnsignedBlock"', b'"originalPayment"', b'"proof"', b'"serializedCheckpoint"'):
            self.assertNotIn(field, encode(result))
        self.task.write.assert_not_called()

    def test_purchase_lookup_rejects_mixed_unreviewed_or_oversized_inputs_before_projection(self):
        raw, material = self.lookup_inputs()
        line = encode(material)
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            for options, stage in ((dict(tty=True), "PRIVATE_OUTPUT"), (dict(material_pin="invalid"), "ARGUMENTS"),
                                   (dict(material_pin="0" * 64), "PURCHASE_MATERIAL"),
                                   (dict(selection_pin=pin(raw + b"\n")["sha256"]), "SELECTION")):
                self.lookup_cli(raw, line, failure=stage, **options)
            for changed in (b'{"version":1,' + line[1:], line[:-1], b"\xff\n", encode(dict(material, version=True)),
                            encode(dict(material, proof={})), encode(dict(material, originalPayment="unused")),
                            encode(dict(material, unsignedBlockPin=None)),
                            encode(dict(material, unsignedBlockPin=dict(material["unsignedBlockPin"], bytes=True)))):
                self.lookup_cli(raw, changed, failure="PURCHASE_MATERIAL")
            self.lookup_cli(raw + b"{}", line, failure="SELECTION")
            self.lookup_cli(encode(dict(self.unsigned_selection(), accountBlock={})), line, failure="UNSIGNED_BLOCK")
            with patch.dict(CANDIDATE["main"].__globals__, LIMIT=len(line)):
                self.lookup_cli(raw, b" " + line, failure="PURCHASE_MATERIAL")
                self.lookup_cli(b"x" * (len(line) + 1), line, failure="SELECTION")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_purchase_lookup_never_repairs_a_changed_block_or_independent_pins(self):
        raw, material = self.lookup_inputs()
        block_pin, pins = material["unsignedBlockPin"], material["expectedPins"]
        for change in (dict(sha256="0" * 64), dict(bytes=block_pin["bytes"] - 1)):
            changed = dict(material, unsignedBlockPin=dict(block_pin, **change))
            with patch.dict(CANDIDATE["main"].__globals__, prepare_original_payment=Mock()) as ports:
                self.lookup_cli(raw, encode(changed), failure="UNSIGNED_BLOCK")
                ports["prepare_original_payment"].assert_not_called()
        for changed in (dict(material, accountBlock=dict(material["accountBlock"], amount="6")),
                        dict(material, expectedPins=dict(pins, digests=dict(pins["digests"], paymentPayload="0" * 64)))):
            self.lookup_cli(raw, encode(changed), failure="ORIGINAL_PAYMENT")
        self.task.write.assert_not_called()

    def test_grant_query_matches_original_before_proof_or_inclusion(self):
        selected, query = self.grant_query_selection()
        raw = encode(selected)
        for key in (b'"originalFunding"', b'"proof"', b'"inclusion"', b'"expectedQueryDigest"'):
            self.assertNotIn(key, raw)
        with patch.dict(CANDIDATE["RUNNER"], prepare_host_inputs=Mock(side_effect=AssertionError)):
            result = self.plan_cli(raw, "--prepare-grant-query")
        original = self.channel_input["bundleInput"]["originalFunding"]
        scope = query["proof"]["grantId"]
        self.assertEqual(result, dict(
            originalFunding=original,
            grant=dict(grantId=scope, capabilityCommitment=json.loads(original)["capabilityCommitment"]),
            request=dict(modelVersion=1, grantId=scope, requestId=query["requestId"], method="GET",
                         routeId="original-funding-grant-read-v1", canonicalBodyDigest=query["expectedQueryDigest"],
                         selectedContentType="application/json", maxCostUnits=1)))
        other = self.plan_cli(encode(dict(selected, requestId="second-read")), "--prepare-grant-query")
        self.assertNotEqual(result["request"]["canonicalBodyDigest"], other["request"]["canonicalBodyDigest"])
        self.assertEqual(other, dict(result, request=dict(result["request"], requestId="second-read",
                                                        canonicalBodyDigest=other["request"]["canonicalBodyDigest"])))
        self.task.write.assert_not_called()

    def test_grant_query_refuses_drift_in_checkpoint_pins_buyer_or_offer(self):
        selected, _ = self.grant_query_selection()
        original = json.loads(selected["originalPayment"])
        for payment in (selected["originalPayment"] + " ", encode(dict(original, serializedCheckpoint="{}"))[:-1].decode(),
                        encode(dict(original, resourceUrl="https://127.0.0.1:4444/funding"))[:-1].decode()):
            self.plan_cli(encode(dict(selected, originalPayment=payment)), "--prepare-grant-query", failure="GRANT_QUERY")
        for path, value in ((("expectedPins", "binding", "paymentHash"), "0" * 64),
                            (("expectedPins", "digests", "context"), "0" * 64),
                            (("scenario", "buyer", "expectedPublicKey"), "A" * 43 + "="),
                            (("scenario", "buyer", "expectedAddress"), "other"),
                            (("scenario", "provider", "offer", "offerVersion"), 2),
                            (("requestId",), "")):
            changed = json.loads(encode(selected))
            target = changed
            for key in path[:-1]:
                target = target[key]
            target[path[-1]] = value
            with self.subTest(path=path):
                self.plan_cli(encode(changed), "--prepare-grant-query", failure="GRANT_QUERY")
        # Agreement between supplied copies of a pin cannot override the retained bytes.
        selected["expectedPins"]["digests"]["requestBody"] = "1" * 64
        original["expectedPins"] = selected["expectedPins"]
        selected["originalPayment"] = encode(original)[:-1].decode()
        self.plan_cli(encode(selected), "--prepare-grant-query", failure="GRANT_QUERY")
        self.task.write.assert_not_called()

    def test_grant_query_refuses_mixed_or_unreviewed_inputs_before_node(self):
        selected, query = self.grant_query_selection()
        raw = encode(selected)
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            self.plan_cli(raw, "--prepare-grant-query", digest="0" * 64, failure="SELECTION")
            self.plan_cli(raw, "--prepare-grant-query", tty=True, failure="PRIVATE_OUTPUT")
            self.plan_cli(b'{"version":1,' + raw[1:], "--prepare-grant-query", failure="SELECTION")
            for change in (dict(version=2), dict(scenario=self.scenario_input["scenario"]), dict(proof=query["proof"]),
                           dict(originalFunding="{}"), dict(originalPayment="x" * 65537)):
                self.plan_cli(encode(dict(selected, **change)), "--prepare-grant-query", failure="GRANT_QUERY")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_grant_query_checks_builder_reply_before_forwarding(self):
        selected, _ = self.grant_query_selection()
        raw = encode(selected)
        valid = self.plan_cli(raw, "--prepare-grant-query")
        extra = dict(json.loads(valid["originalFunding"]), serializedCheckpoint="{}")
        for drift in (dict(originalFunding=encode(extra)[:-1].decode()), dict(grant=dict(valid["grant"], grantId="other")),
                      dict(request=dict(valid["request"], maxCostUnits=True)),
                      dict(request=dict(valid["request"], canonicalBodyDigest="other")),
                      dict(request=dict(valid["request"], requestId="unrelated")),
                      dict(request=dict(valid["request"], proof={})), dict(originalPayment="{}")):
            with patch.dict(CANDIDATE["main"].__globals__,
                            node_line=Mock(return_value=encode(dict(valid, **drift)))):
                self.plan_cli(raw, "--prepare-grant-query", failure="GRANT_QUERY")
        self.task.write.assert_not_called()

    def test_purchase_scenario_reproduces_the_checkpoint_header_before_funding(self):
        scenario = self.purchase_scenario()
        raw = json.dumps(scenario, indent=1).encode()
        self.assertNotIn(b"paymentRequiredHeader", raw)
        with patch.dict(CANDIDATE["RUNNER"], prepare_host_inputs=Mock(side_effect=AssertionError)):
            pair = self.plan_cli(raw, "--prepare-task-profiles")
        self.assertEqual(pair, {k: self.channel_input["bundleInput"][k] for k in ("runProfile", "providerProfile")})
        header = json.loads(pair["runProfile"])["paymentRequiredHeader"]
        prepare = json.loads(self.channel_input["channelInput"]["prepareInput"])
        self.assertEqual(header, prepare["challenge"]["paymentRequiredHeader"])
        # Sorting the decoded JSON gives the same terms but different retained wire bytes.
        provider_header = b64encode(encode(json.loads(b64decode(header)))[:-1]).decode()
        self.assertNotEqual(header, provider_header)
        self.assertEqual(json.loads(b64decode(header)), json.loads(b64decode(provider_header)))
        self.task.write.assert_not_called()

    def test_purchase_scenario_binds_both_parties_and_the_loopback_resource(self):
        for path, value in ((("buyer", "purchaseExpectation", "terms", "totalUnits"), 101),
                            (("buyer", "purchaseExpectation", "authorityProfile", "recordDigest"), "sha256:" + "1" * 64),
                            (("provider", "offer", "offerVersion"), 2),
                            (("provider", "selection", "holderId"), "changed"),
                            (("provider", "terms", "totalUnits"), 101),
                            (("ports", "https"), 8443)):
            scenario = self.purchase_scenario()
            target = scenario
            for key in path[:-1]:
                target = target[key]
            with self.subTest(path=path):
                target[path[-1]] = value
                self.plan_cli(encode(scenario), "--prepare-task-profiles", failure="TASK_PROFILES")
        scenario = self.purchase_scenario()
        authority = json.loads(scenario["provider"]["authorityRecord"])
        authority["generationVersion"] += 1
        scenario["provider"]["authorityRecord"] = encode(authority)[:-1].decode()
        self.plan_cli(encode(scenario), "--prepare-task-profiles", failure="TASK_PROFILES")
        # Even matching declarations must meet the buyer's minimum for this workload.
        scenario = self.purchase_scenario()
        for party in (scenario["provider"], scenario["buyer"]["purchaseExpectation"]):
            party["terms"]["totalUnits"] = 99
        self.plan_cli(encode(scenario), "--prepare-task-profiles", failure="TASK_PROFILES")
        self.task.write.assert_not_called()

    def test_purchase_scenario_refuses_unreviewed_mixed_or_terminal_input_before_node(self):
        scenario = self.purchase_scenario()
        raw = encode(scenario)
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            self.plan_cli(raw, "--prepare-task-profiles", digest="0" * 64, failure="SELECTION")
            self.plan_cli(raw, "--prepare-task-profiles", tty=True, failure="PRIVATE_OUTPUT")
            self.plan_cli(encode(self.scenario_input["scenario"]), "--prepare-task-profiles", failure="TASK_PROFILES")
            for key in ("paymentRequiredHeader", "purchaseExpectationJson"):
                buyer = dict(scenario["buyer"], **{key: self.scenario_input["scenario"]["buyer"][key]})
                self.plan_cli(encode(dict(scenario, buyer=buyer)), "--prepare-task-profiles", failure="TASK_PROFILES")
            scenario["provider"]["authorityRecord"] = "x" * 131072
            self.plan_cli(encode(scenario), "--prepare-task-profiles", failure="TASK_PROFILES")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_purchase_scenario_limits_profiles_and_sends_only_public_terms_to_the_builder(self):
        scenario = self.purchase_scenario()
        original = CANDIDATE["node_line"]
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(wraps=original)) as ports:
            self.plan_cli(encode(scenario), "--prepare-task-profiles")
            ports["node_line"].assert_called_once()
            command, sent, limit = ports["node_line"].call_args.args
            self.assertEqual((command, limit), (("qualification/prepare-clean-purchase.mjs",), 32768))
            public = {k: scenario["provider"][k] for k in ("offer", "selection", "terms", "authorityRecord")}
            self.assertEqual(sent, encode(dict(public, purchaseExpectation=scenario["buyer"]["purchaseExpectation"],
                                                httpsPort=scenario["ports"]["https"])))
        for party, key, role in (("buyer", "publicCaPem", "runProfile"), ("provider", "ledgerDomain", "providerProfile")):
            scenario = self.purchase_scenario()
            scenario[party][key] = "x" * RUNNER["CAPS"][role]
            self.plan_cli(encode(scenario), "--prepare-task-profiles", failure="TASK_PROFILES")
        self.task.write.assert_not_called()

    def test_purchase_scenario_rebuilds_the_same_funding_channel_and_manifest(self):
        request = self.planned_poll_channel()
        old = encode(request)
        old_line = encode(self.plan_cli(old, "--plan-task-channel"))
        old_frames = self.channel_cli(old_line, self.response_line(old_line), old)
        request["bundleInput"] = dict(request["bundleInput"], scenario=self.purchase_scenario())
        raw = encode(request)
        planned = self.plan_cli(raw, "--plan-task-channel")
        self.assertNotEqual(pin(raw), pin(old))
        self.assertEqual(planned, dict(json.loads(old_line), selectionSha256=pin(raw)["sha256"]))
        line = encode(planned)
        self.channel_cli(old_line, self.response_line(old_line), raw, failure="SELECTION")
        selected, staged, manifest = self.channel_cli(line, self.response_line(line), raw)
        self.assertEqual(manifest, old_frames[2])
        self.assertEqual(json.loads(staged), dict(json.loads(old_frames[1]), selectionSha256=pin(selected)["sha256"]))
        self.task.write.assert_not_called()

    def test_scenario_rechecks_expanded_profiles_before_the_observer(self):
        raw = encode(dict(self.request_input, bundleInput=self.scenario_input))
        report = self.plan_cli(raw, "--plan-service-requests")
        selected = dict(self.planned, requestInput=raw.decode(), servicePlanSha256=pin(encode(report))["sha256"])
        make = CANDIDATE["task_profile_templates"]
        original = self.scenario_input["scenario"]
        changed = dict(original, ports=dict(original["ports"], buyerRpc=5444))
        with patch.dict(make.__globals__, task_profile_templates=Mock(side_effect=[make(original), make(changed)]),
                        prepare_observer=Mock(side_effect=AssertionError)) as ports:
            self.plan_cli(encode(selected), "--synthetic-staging-plan", failure="PLANNED_PROFILES")
            ports["prepare_observer"].assert_not_called()
        self.task.write.assert_not_called()

    def test_scenario_uses_only_the_three_reviewed_ports_and_independent_selections(self):
        fields = json.loads(encode(self.scenario_input))
        scenario = fields["scenario"]
        scenario["ports"].update(buyerRpc=1024, providerRpc=65535)
        scenario["timing"]["client"]["closeGraceMs"] = 101
        raw = encode(dict(self.channel_input, bundleInput=fields))
        report = self.plan_cli(raw, "--plan-task-channel")
        self.assertEqual(report["originalRequests"], self.channel["originalRequests"])
        self.assertNotEqual(report["rpcFixturePin"], self.channel["rpcFixturePin"])
        original = self.channel_candidate
        reviewed = dict(original, requestInput=raw.decode(), servicePlanSha256=pin(encode(report))["sha256"])
        self.plan_cli(encode(dict(reviewed, servicePlanSha256=original["servicePlanSha256"])),
                      "--staging-plan", failure="SERVICE_PLAN")
        texts, _ = self.stage_and_read_candidate(reviewed)
        buyer = json.loads(texts["runProfile"])
        provider = json.loads(texts["providerProfile"])
        self.assertEqual(buyer["loopbackRead"]["port"], 1024)
        self.assertEqual(provider["chain"]["rpcUrl"], "ws://127.0.0.1:65535/")
        self.assertEqual(provider["transport"]["origin"], "https://127.0.0.1:4443")
        reads = buyer["configuration"]["fundingOptions"]["readSessionOptions"]
        for endpoint in [*reads["endpoints"], reads["accountEndpoint"]]:
            self.assertEqual(endpoint["closeGraceMs"], 101)
        self.assertEqual(report["taskProfilePins"], {k: pin(texts[k]) for k in ("runProfile", "providerProfile")})

    def test_scenario_refuses_mixed_templates_overrides_or_invalid_ports_before_node(self):
        fields = self.scenario_input
        scenario = fields["scenario"]
        variants = [dict(fields, **{k: v}) for k, v in self.channel_input["bundleInput"].items()
                    if k in ("runProfile", "providerProfile")]
        for key, change in (("ports", dict(https=4444)), ("ports", dict(buyerRpc=35997)),
                            ("ports", dict(buyerRpc=1023)), ("ports", dict(providerRpc=65536)),
                            ("ports", dict(https=4443.0)), ("ports", dict(host="localhost")),
                            ("buyer", dict(credential="unused")), ("provider", dict(journal={})),
                            ("timing", dict(closeWaitMs=True)), ("timing", dict(client={"origin": "other"}))):
            variants.append(dict(fields, scenario={**scenario, key: {**scenario[key], **change}}))
        variants.append(dict(fields, scenario=dict(scenario, version=True)))
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            for variant in variants:
                self.plan_cli(encode(dict(self.channel_input, bundleInput=variant)),
                              "--plan-task-channel", failure="TASK_PROFILES")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_scenario_does_not_rewrite_the_purchase_spending_or_chain_selection(self):
        for path, value in ((("provider", "terms", "totalUnits"), 101),
                            (("buyer", "policy", "maxPayment"), "1"),
                            (("ports", "https"), 8443),
                            (("provider", "chainSelection", "operatorTrustAcknowledgement"), ""),
                            (("timing", "busyTimeoutMs"), 5001)):
            fields = json.loads(encode(self.scenario_input))
            target = fields["scenario"]
            for key in path[:-1]:
                target = target[key]
            target[path[-1]] = value
            with self.subTest(path=path):
                self.plan_cli(encode(dict(self.request_input, bundleInput=fields)),
                              "--plan-service-requests", failure="GRANT_PROJECTION")
        self.task.write.assert_not_called()

    def observer_channel(self):
        channel = dict(self.channel_input["channelInput"], observerReplies=self.template["observerInput"]["replies"])
        return dict(self.channel_input, channelInput=channel, bundleInput=self.scenario_input)

    def page_channel(self):
        example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
        pages = example["example_observer_pages"](self.template, encode)
        channel = dict(self.channel_input["channelInput"], observerPages=pages)
        return dict(self.channel_input, channelInput=channel, bundleInput=self.scenario_input)

    def planned_poll_channel(self):
        request = self.page_channel()
        channel = self.with_funding_plan(request["channelInput"])
        example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
        channel["rpcCycle"] = example["example_poll_cycle"](channel["rpcCycle"], encode)
        return dict(request, channelInput=channel)

    def purchase_channel(self):
        expanded = self.planned_poll_channel()
        expanded["bundleInput"] = dict(expanded["bundleInput"], scenario=self.purchase_scenario())
        example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
        compact = example["example_purchase_request"](expanded, json.loads(self.payment_input)["accountBlock"])
        return compact, expanded

    def test_purchase_channel_rebuilds_all_fixtures_and_preserves_the_exact_selection(self):
        compact, expanded = self.purchase_channel()
        raw, reference = json.dumps(compact, indent=1).encode() + b"\n", encode(expanded)
        for field in (b'"originalPayment"', b'"originalFunding"', b'"originalUnsignedBlock"', b'"rpcCycle"',
                      b'"fundingPlan"', b'"originalTransactionHash"', b'"paymentRequiredHeader"'):
            self.assertNotIn(field, raw)
        report = self.plan_cli(raw, "--plan-task-channel")
        expected = self.plan_cli(reference, "--plan-task-channel")
        self.assertEqual(report, dict(expected, selectionSha256=pin(raw)["sha256"]))
        line, other = encode(report), encode(expected)
        self.assertNotEqual(pin(line), pin(other))
        self.channel_cli(line, self.response_line(line), encode(compact), failure="SELECTION")
        self.channel_cli(other, self.response_line(other), raw, failure="SELECTION")
        candidate, staging, manifest = self.channel_cli(line, self.response_line(line), raw)
        _, previous, control = self.channel_cli(other, self.response_line(other), reference)
        self.assertEqual(json.loads(candidate)["requestInput"].encode(), raw)
        self.assertEqual(json.loads(candidate)["servicePlanSha256"], pin(line)["sha256"])
        self.assertEqual(manifest, control)
        self.assertEqual(len(json.loads(manifest)["fixturePins"]), 17)
        self.assertEqual(json.loads(staging), dict(json.loads(previous), selectionSha256=pin(candidate)["sha256"]))
        self.task.write.assert_not_called()

    def test_purchase_channel_refuses_ambiguous_inputs_before_any_data_producer(self):
        selected, expanded = self.purchase_channel()
        purchase = selected["purchaseInput"]
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            for key in ("bundleInput", "channelInput"):
                self.plan_cli(encode(dict(selected, **{key: expanded[key]})), "--plan-task-channel", failure="PURCHASE_INPUT")
            for key in purchase:
                incomplete = {k: v for k, v in purchase.items() if k != key}
                self.plan_cli(encode(dict(selected, purchaseInput=incomplete)), "--plan-task-channel", failure="PURCHASE_INPUT")
            for edit in (dict(originalPayment="{}"), dict(originalUnsignedBlock={}), dict(observerReplies="[]"),
                         dict(query=dict(purchase["query"], expectedQueryDigest="x")),
                         dict(funding=dict(purchase["funding"], expectedPins={})),
                         dict(provider=dict(purchase["provider"], polls=[])),
                         dict(observations=dict(purchase["observations"], provider={}))):
                changed = dict(selected, purchaseInput=dict(purchase, **edit))
                self.plan_cli(encode(changed), "--plan-task-channel", failure="PURCHASE_INPUT")
            self.plan_cli(encode(selected), "--plan-service-requests", failure="SELECTION")
            self.plan_cli(encode(dict(selected, sourcePinsSha256="0" * 64)), "--plan-task-channel", failure="SOURCE_PLAN")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_purchase_channel_checks_independent_payment_lookup_and_observations(self):
        for path, value, stage in (
            ("observations.buyer.plasma.requiredDifficulty", 1, "UNSIGNED_BLOCK"),
            ("observations.frontierMomentum.hash", "5" * 64, "ORIGINAL_PAYMENT"),
            ("accountBlock.amount", "6", "ORIGINAL_PAYMENT"),
            ("expectedPins.digests.paymentPayload", "0" * 64, "ORIGINAL_PAYMENT"),
            ("inclusion.transactionHash", "1" * 64, "ORIGINAL_PAYMENT"),
            ("query.proof.grantId", "other", "GRANT_QUERY"),
            ("query.proof.maxCostUnits", True, "GRANT_QUERY"),
            ("query.requestId", "other", "GRANT_QUERY"),
            ("provider.pollPlan.confirmationDetail.momentumHash", "1" * 64, "RPC_CYCLE"),
            ("observerPages.pages", [], "OBSERVER_PAGES"),
        ):
            selected, _ = self.purchase_channel()
            target = selected["purchaseInput"]
            *parents, key = path.split(".")
            for name in parents:
                target = target[name]
            target[key] = value
            with self.subTest(path=path):
                self.plan_cli(encode(selected), "--plan-task-channel", failure=stage)
        self.task.write.assert_not_called()

    def test_purchase_lookup_owner_binds_returned_proof_to_the_reviewed_line_and_inclusion(self):
        raw, material = self.lookup_inputs()
        line = encode(material)
        lookup = encode(self.lookup_cli(raw, line))
        selected, _ = self.purchase_channel()
        expected = selected["purchaseInput"]
        inputs = dict(selection_sha256=pin(raw)["sha256"], material_sha256=pin(line)["sha256"],
                      lookup_sha256=pin(lookup)["sha256"], proof=expected["query"]["proof"],
                      transport=expected["transport"], inclusion=expected["inclusion"],
                      provider=expected["provider"], observer_pages=expected["observerPages"])
        join = CANDIDATE["purchase_input_from_lookup"]
        purchase = join(io.BytesIO(line + raw), **inputs)
        self.assertEqual(encode(purchase), encode(expected))
        for change, stage in ((dict(lookup_sha256=pin(lookup[:-1])["sha256"]), "LOOKUP_REVIEW"),
                              (dict(proof=dict(inputs["proof"], requestId="other")), "LOOKUP_REVIEW"),
                              (dict(proof=dict(inputs["proof"], maxCostUnits=True)), "LOOKUP_REVIEW"),
                              (dict(inclusion=dict(inputs["inclusion"], transactionHash="0" * 64)), "PURCHASE_INPUT")):
            stages = []
            with self.assertRaises(ValueError):
                join(io.BytesIO(line + raw), mark_stage=stages.append, **dict(inputs, **change))
            self.assertEqual(stages[-1], stage)
        inputs["proof"]["requestId"] = "changed-after-return"
        self.assertEqual(purchase["query"]["proof"]["requestId"], material["requestId"])
        self.task.write.assert_not_called()

    def compact_observations(self, purchase):
        raw, material = self.lookup_inputs()
        line = encode(material)
        lookup = encode(self.lookup_cli(raw, line))
        example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
        return raw, line, example["example_purchase_observations"](purchase, pin(lookup)["sha256"])

    def purchase_cli(self, raw, line, observations, *, observations_pin=None, material_pin=None,
                     selection_pin=None, **kwargs):
        args = ["prepare-clean-candidate.py", "--assemble-purchase-input",
                "--selection-sha256", selection_pin or pin(raw)["sha256"],
                "--material-sha256", material_pin or pin(line)["sha256"],
                "--observations-sha256", observations_pin or pin(observations)["sha256"]]
        return self.json_cli(args, observations + line + raw, **kwargs)

    def test_purchase_observations_generate_membership_once_across_page_breaks(self):
        expected = self.purchase_channel()[0]["purchaseInput"]
        raw, line, compact = self.compact_observations(expected)
        plan = compact["observerPlan"]
        self.assertNotIn(b'"content"', encode(plan))
        self.assertNotIn(b'"height"', encode(plan))
        self.assertEqual(self.purchase_cli(raw, line, encode(compact)), expected)
        pages = expected["observerPages"]["pages"]
        plan["pages"] = [sum(plan["pages"], [])]
        purchase = self.purchase_cli(raw, line, encode(compact))
        self.assertEqual(purchase["observerPages"]["pages"], [sum(pages, [])])
        self.assertEqual(purchase["provider"], expected["provider"])
        selected = self.purchase_channel()[0]
        report = self.plan_cli(encode(dict(selected, purchaseInput=purchase)), "--plan-task-channel")
        self.assertEqual(report["observerRevision"], 3)
        self.assertEqual(report["predictedGrantId"], self.channel["predictedGrantId"])
        self.task.write.assert_not_called()

    def test_synthetic_observer_handles_later_inclusion_and_checks_every_link(self):
        purchase = self.purchase_channel()[0]["purchaseInput"]
        provider, block = purchase["provider"], purchase["accountBlock"]
        position = dict(purchase["inclusion"], momentumHeight=105)
        provider["pollPlan"]["confirmationDetail"].update(momentumHeight=105, momentumTimestamp=106)
        labels = ["41" * 32, position["momentumHash"], "42" * 32]
        plan = dict(version=1, checkpointTimestamp=103, checkpointPreviousHash="00" * 32,
                    pages=[[dict(hash=digest, timestamp=104 + 2 * i)] for i, digest in enumerate(labels)])
        result = CANDIDATE["synthetic_observer_pages"](plan, purchase["scenario"], block, position, provider)
        rows = [p[0] for p in result["pages"]]
        self.assertEqual([r["previousHash"] for r in rows], [result["checkpoint"]["hash"], *labels[:2]])
        self.assertEqual([r["height"] for r in rows], [104, 105, 106])
        self.assertEqual([r["content"] for r in rows], [[], [{k: block[k] for k in ("address", "height", "hash")}], []])
        self.task.write.assert_not_called()

    def test_purchase_observations_check_all_three_inputs_before_projection(self):
        raw, line, compact = self.compact_observations(self.purchase_channel()[0]["purchaseInput"])
        observations = encode(compact)
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            for options, stage in ((dict(tty=True), "PRIVATE_OUTPUT"), (dict(observations_pin="bad"), "ARGUMENTS"),
                                   (dict(observations_pin=pin(observations[:-1])["sha256"]), "PURCHASE_OBSERVATIONS"),
                                   (dict(material_pin=pin(line[:-1])["sha256"]), "PURCHASE_MATERIAL"),
                                   (dict(selection_pin=pin(raw + b"\n")["sha256"]), "SELECTION")):
                self.purchase_cli(raw, line, observations, failure=stage, **options)
            for bad in (b'{"version":1,' + observations[1:], observations[:-1],
                        b" " * CANDIDATE["LIMIT"] + b"\n", encode(dict(compact, version=True)),
                        encode(dict(compact, observerPages={})), encode(dict(compact, proof=dict(compact["proof"], extra=1))),
                        encode(dict(compact, provider=dict(compact["provider"], polls=[])))):
                self.purchase_cli(raw, line, bad, failure="PURCHASE_OBSERVATIONS")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_purchase_observations_refuse_conflicting_reviews_without_partial_output(self):
        expected = self.purchase_channel()[0]["purchaseInput"]
        raw, line, compact = self.compact_observations(expected)
        for changed in (dict(lookupSha256="0" * 64), dict(proof=dict(compact["proof"], requestId="another"))):
            self.purchase_cli(raw, line, encode(dict(compact, **changed)), failure="LOOKUP_REVIEW")
        for path, value in (
            (("inclusion", "transactionHash"), "0" * 64), (("inclusion", "momentumHeight"), 103),
            (("inclusion", "momentumHash"), "a" * 64), (("observerPlan", "version"), True),
            (("observerPlan", "checkpointTimestamp"), 104), (("observerPlan", "checkpointPreviousHash"), "bad"),
            (("observerPlan", "pages", 0, 0, "content"), []), (("observerPlan", "pages", 1, 0, "timestamp"), 104),
            (("observerPlan", "pages", 1, 0, "hash"), compact["inclusion"]["momentumHash"]),
            (("provider", "pollPlan", "confirmationDetail", "numConfirmations"), 2.0),
            (("provider", "pollPlan", "confirmationDetail", "momentumTimestamp"), 105),
        ):
            changed = json.loads(encode(compact))
            target = changed
            for part in path[:-1]:
                target = target[part]
            target[path[-1]] = value
            with self.subTest(path=path):
                self.purchase_cli(raw, line, encode(changed), failure="OBSERVER_PLAN")
        self.task.write.assert_not_called()

    def test_synthetic_pages_respect_catch_up_limits_and_confirmation_policy(self):
        purchase = self.purchase_channel()[0]["purchaseInput"]
        plan = self.compact_observations(purchase)[2]["observerPlan"]
        first, last = plan["pages"]
        provider = purchase["provider"]
        provider["pollPlan"]["confirmationDetail"]["numConfirmations"] = 1
        for pages in ([], [first, []], [first] * 5, [first + last + last], [first]):
            with self.subTest(count=len(pages)), self.assertRaises(ValueError):
                CANDIDATE["synthetic_observer_pages"](dict(plan, pages=pages), purchase["scenario"],
                                                       purchase["accountBlock"], purchase["inclusion"], provider)
        self.task.write.assert_not_called()

    def test_purchase_owner_accepts_exactly_one_source_of_observer_pages(self):
        expected = self.purchase_channel()[0]["purchaseInput"]
        raw, material, compact = self.compact_observations(expected)
        options = dict(selection_sha256=pin(raw)["sha256"], material_sha256=pin(material)["sha256"],
                       lookup_sha256=compact["lookupSha256"], proof=compact["proof"], transport=expected["transport"],
                       inclusion=expected["inclusion"], provider=expected["provider"])
        for inputs in ({}, dict(observer_pages=expected["observerPages"], observer_plan=compact["observerPlan"])):
            stages = []
            with self.assertRaises(ValueError):
                CANDIDATE["purchase_input_from_lookup"](io.BytesIO(material + raw), **options, **inputs,
                                                        mark_stage=stages.append)
            self.assertEqual(stages[-1], "OBSERVER_PLAN")
        self.task.write.assert_not_called()

    def test_purchase_channel_installed_owner_reuses_the_pinned_request_through_readback(self):
        selected, _ = self.purchase_channel()
        raw, material, compact = self.compact_observations(selected["purchaseInput"])
        purchase = self.purchase_cli(raw, material, encode(compact))
        self.assertEqual(encode(purchase), encode(selected["purchaseInput"]))
        with self.installed_task() as obs:
            with self.assertRaises(ValueError):
                self.fresh_channel(purchase_input=purchase)
            self.assertEqual(obs.stages[-1], "PURCHASE_INPUT")
            self.assertFalse(obs.packages)
            args = {k: v for k, v in self.channel_args.items() if k not in ("bundle_input", "channel_input")}
            request, line = CANDIDATE["plan_installed_channel"](self.task, **args, purchase_input=purchase)
            self.assertEqual(request, encode(selected))
            self.assertEqual(line, encode(self.plan_cli(request, "--plan-task-channel")))
            raw, staging = CANDIDATE["plan_installed_from_channel"](self.task, request, line, **self.channel_material(line))
            self.task.write.assert_not_called()
            obs.now = int(json.loads(staging)["fundingStartWindowMs"]["opensAt"])
            with self.staged_files(obs):
                receipt, report = CANDIDATE["stage_and_check_installation"](
                    self.task, raw, staging, staging_sha256=pin(staging)["sha256"], parts=self.parts)
        self.assertEqual(len(self.files), 18)
        self.assertEqual(report["manifestPin"], pin(self.files["manifest.private.json"]))
        self.assertEqual((receipt["files"], report["buyerCommandFrames"], report["buyerReplyFrames"],
                          report["applicationProgramsExecuted"]), (18, 106, 105, 0))

    def test_planned_poll_reproduces_all_fixtures_and_observer_pages_from_the_retained_transaction(self):
        request = self.planned_poll_channel()
        raw = encode(request)
        plan = self.plan_cli(raw, "--plan-task-channel")
        reference = self.page_channel()
        baseline = self.plan_cli(encode(reference), "--plan-task-channel")
        self.assertEqual(plan, dict(baseline, selectionSha256=pin(raw)["sha256"]))
        self.assertNotIn("polls", json.loads(request["channelInput"]["rpcCycle"])["provider"])
        self.assertLess(len(request["channelInput"]["rpcCycle"]), len(reference["channelInput"]["rpcCycle"]))
        observer = {k: self.template["observerInput"][k] for k in ("request", "envelope")}

        def candidate(source, report):
            return dict(self.channel_candidate, requestInput=source.decode(), observerInput=observer,
                        servicePlanSha256=pin(encode(report))["sha256"])

        expected = self.plan_cli(encode(candidate(encode(reference), baseline)), "--synthetic-staging-plan")
        texts, _ = self.stage_and_read_candidate(candidate(raw, plan))
        self.assertEqual(pin(self.files["manifest.private.json"]), expected["manifestPin"])
        self.assertEqual([pin(value) for value in self.files.values()],
                         [{k: row[k] for k in ("bytes", "sha256")} for row in expected["writes"]])
        poll = json.loads(texts["rpcFixture"])["transcript"]["/"][-1]["result"]
        last = json.loads(texts["observerPreparation"])["observations"][-1]["reply"]
        self.assertEqual(encode(json.loads(last)["accountBlock"]), encode(poll))

    def test_planned_poll_preserves_the_observer_across_earlier_misses_and_pending_lookups(self):
        request = json.loads(encode(self.planned_poll_channel()))
        channel = request["channelInput"]
        cycle = json.loads(channel["rpcCycle"])
        cycle["provider"]["pollPlan"]["beforeConfirmation"] = ["MISSING", "PENDING"]
        delayed = encode(cycle)[:-1].decode()
        self.plan_cli(encode(dict(request, channelInput=dict(channel, rpcCycle=delayed))),
                      "--plan-task-channel", failure="RPC_CYCLE")
        allow_two_poll_waits(request["bundleInput"]["scenario"]["timing"])
        first = self.plan_cli(encode(request), "--plan-task-channel")
        channel["rpcCycle"] = delayed
        changed = self.plan_cli(encode(request), "--plan-task-channel")
        self.assertEqual(changed["expectedRpcCalls"]["/"], first["expectedRpcCalls"]["/"] + 2)
        self.assertNotEqual(changed["rpcFixturePin"], first["rpcFixturePin"])
        for key in ("observerRequest", "observerRepliesPin", "observerRevision", "predictedGrantId", "originalRequests"):
            self.assertEqual(changed[key], first[key])
        self.task.write.assert_not_called()

    def test_planned_poll_requires_matching_independent_inclusion_and_page_history(self):
        request = self.planned_poll_channel()
        channel = request["channelInput"]
        for change, stage in ((dict(momentumHash="ab" * 32), "RPC_CYCLE"),
                              (dict(momentumTimestamp=1), "OBSERVER_PAGES"),
                              (dict(numConfirmations=3), "OBSERVER_PAGES")):
            cycle = json.loads(channel["rpcCycle"])
            cycle["provider"]["pollPlan"]["confirmationDetail"].update(change)
            selected = dict(request, channelInput=dict(channel, rpcCycle=encode(cycle)[:-1].decode()))
            self.plan_cli(encode(selected), "--plan-task-channel", failure=stage)
        self.task.write.assert_not_called()

    def test_planned_poll_requires_the_same_grant_after_observer_projection(self):
        request = encode(self.planned_poll_channel())
        producer = CANDIDATE["node_line"]

        def disagree(args, payload, limit):
            line = producer(args, payload, limit)
            if args[-1] == "--plan-observer-request":
                record = json.loads(line)
                record["predictedGrantId"] = "grant_" + "0" * 64
                return encode(record)
            return line

        with patch.dict(CANDIDATE["main"].__globals__, node_line=disagree):
            self.plan_cli(request, "--plan-task-channel", failure="OBSERVER_REQUEST")
        self.task.write.assert_not_called()

    def test_observer_pages_rebuild_and_stage_the_selected_poll_without_copying_replies(self):
        request = self.page_channel()
        raw = encode(request)
        plan = self.plan_cli(raw, "--plan-task-channel")
        original = self.template["observerInput"]
        self.assertEqual(plan["observerRequest"], original["request"])
        self.assertEqual((plan["observerRevision"], plan["attestationVerification"]), (5, "NOT_ESTABLISHED"))
        self.assertTrue(set(plan).isdisjoint(("observerPages", "observerReplies", "accountBlock", "envelope")))
        selected = dict(self.channel_candidate, requestInput=raw.decode(), servicePlanSha256=pin(encode(plan))["sha256"],
                        observerInput={key: original[key] for key in ("request", "envelope")})
        texts, _ = self.stage_and_read_candidate(selected)
        observer = json.loads(texts["observerPreparation"])
        replies = [item["reply"] for item in observer["observations"]]
        self.assertEqual(pin(encode(replies)[:-1]), plan["observerRepliesPin"])
        self.assertEqual([item["expectedRevision"] for item in observer["observations"]], [0, 3])
        poll = json.loads(texts["rpcFixture"])["transcript"]["/"][-1]["result"]
        self.assertEqual(json.loads(replies[-1])["accountBlock"], poll)
        for raw_reply, reference in zip(replies, json.loads(original["replies"]), strict=True):
            expected = json.loads(reference)
            expected["accountBlock"] = dict(poll, confirmationDetail=expected["accountBlock"]["confirmationDetail"])
            self.assertEqual(raw_reply, encode(expected)[:-1].decode())

    def test_observer_pages_do_not_expose_the_poll_before_inclusion(self):
        channel = self.page_channel()["channelInput"]
        fields = json.loads(channel["observerPages"])
        first = fields["checkpoint"]
        fields["pages"].insert(0, [first])
        fields["checkpoint"] = dict(first, height=first["height"] - 1, hash=first["previousHash"])
        channel["observerPages"] = encode(fields)[:-1].decode()
        replies = CANDIDATE["expand_observer_pages"](channel, self.scenario_input["inclusion"])
        before, included, end = map(json.loads, json.loads(replies))
        self.assertIsNone(before["accountBlock"])
        self.assertIsNone(before["inclusionMomentum"])
        self.assertEqual(included["checkpoint"], before["frontier"])
        self.assertEqual([item["accountBlock"]["confirmationDetail"]["numConfirmations"]
                          for item in (included, end)], [1, 2])

    def test_observer_pages_refuse_ambiguous_or_inconsistent_history_before_projection(self):
        request = self.page_channel()
        channel = request["channelInput"]
        fields = json.loads(channel["observerPages"])
        first, end = fields["pages"]
        invalid = [dict(fields, pages=pages) for pages in (
            [], [[]], [first], [end], [end, first], [first, first], [first] * 5,
            [first, [dict(end[0], previousHash="ab" * 32)]], [[dict(first[0], timestamp=1)], end],
            [[dict(first[0], data="x" * 100000)], end])]
        invalid.extend([dict(fields, version=True), dict(fields, accountBlock={})])
        with patch.dict(CANDIDATE["expand_observer_pages"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            for value in [encode(item)[:-1].decode() for item in invalid] + [channel["observerPages"] + " "]:
                changed = dict(channel, observerPages=value)
                self.plan_cli(encode(dict(request, channelInput=changed)), "--plan-task-channel", failure="OBSERVER_PAGES")
            for change in (dict(numConfirmations=3), dict(numConfirmations=2.0), dict(momentumHash="0" * 64)):
                cycle = json.loads(channel["rpcCycle"])
                cycle["provider"]["polls"][-1]["confirmationDetail"].update(change)
                changed = dict(channel, rpcCycle=encode(cycle)[:-1].decode())
                self.plan_cli(encode(dict(request, channelInput=changed)), "--plan-task-channel", failure="OBSERVER_PAGES")
            duplicated = dict(channel, observerReplies=self.template["observerInput"]["replies"])
            self.plan_cli(encode(dict(request, channelInput=duplicated)), "--plan-task-channel", failure="SELECTION")
            for change in (dict(version=1), dict(provider=dict(polls=[])), dict(originalTransactionHash="0" * 64)):
                cycle = dict(json.loads(channel["rpcCycle"]), **change)
                changed = dict(channel, rpcCycle=encode(cycle)[:-1].decode())
                self.plan_cli(encode(dict(request, channelInput=changed)), "--plan-task-channel", failure="OBSERVER_PAGES")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_observer_pages_recheck_membership_poll_and_independent_envelope(self):
        request = self.page_channel()
        channel = request["channelInput"]
        fields = json.loads(channel["observerPages"])
        fields["pages"][0][0]["content"] = []
        changed = dict(channel, observerPages=encode(fields)[:-1].decode())
        self.plan_cli(encode(dict(request, channelInput=changed)), "--plan-task-channel", failure="OBSERVER_REQUEST")
        cycle = json.loads(channel["rpcCycle"])
        cycle["provider"]["polls"][-1]["signature"] = "AAAA"
        changed = dict(channel, rpcCycle=encode(cycle)[:-1].decode())
        self.plan_cli(encode(dict(request, channelInput=changed)), "--plan-task-channel", failure="RPC_CYCLE")
        raw = encode(request)
        plan = self.plan_cli(raw, "--plan-task-channel")
        selected = dict(self.channel_candidate, requestInput=raw.decode(), servicePlanSha256=pin(encode(plan))["sha256"])
        retained = selected["observerInput"]
        for data in (retained, dict(request=retained["request"]), dict(request="{}", envelope=retained["envelope"])):
            self.plan_cli(encode(dict(selected, observerInput=data)), "--staging-plan", failure="PLANNED_OBSERVER")
        invalid = dict(request=retained["request"], envelope="{}")
        self.plan_cli(encode(dict(selected, observerInput=invalid)), "--staging-plan", failure="OBSERVER_REPLIES")
        self.task.write.assert_not_called()

    def test_unsigned_observer_request_matches_independent_data_for_both_page_shapes(self):
        example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
        source = """
import { observerPreparationExample } from './qualification/api-credit-linux-provider.behavior.mjs';
import { closeApiCreditOperatorDataFixtures } from './qualification/api-credit-operator.behavior.mjs';
try {
  process.stdout.write(JSON.stringify(await observerPreparationExample(false)) + '\\n');
} finally {
  await closeApiCreditOperatorDataFixtures();
}
"""
        node, limit = example["node_line"], RUNNER["PREFLIGHT_INPUT_CAP"]
        single = json.loads(node(("--input-type=module", "--eval", source), b"", limit))
        _, grant, _ = CANDIDATE["bind_host"](self.request_input, planning_requests=True)
        split = self.recorded["observerInput"]
        self.assertNotEqual(single["request"], split["request"])
        channel = self.page_channel()["channelInput"]
        fields = json.loads(channel["observerPages"])
        fields["pages"] = [fields["pages"][0] + fields["pages"][1]]
        channel["observerPages"] = encode(fields)[:-1].decode()
        generated = CANDIDATE["expand_observer_pages"](channel, grant["inclusion"])
        self.assertEqual(len(json.loads(generated)), 1)
        generated_plan = json.loads(node((RUNNER["PREFLIGHT"], "--plan-observer-request"),
                                         encode(dict(grant, replies=generated)), limit))
        self.assertEqual((generated_plan["observerRequest"], generated_plan["observerRevision"]), (single["request"], 3))
        for observed, revision in ((single, 3), (split, 5)):
            raw = encode(dict(grant, replies=observed["replies"]))
            plan = json.loads(node((RUNNER["PREFLIGHT"], "--plan-observer-request"), raw, limit))
            self.assertEqual(plan["status"], "OBSERVER_REQUEST_PLANNED")
            self.assertEqual(plan["observerRequest"], observed["request"])
            self.assertEqual(plan["observerRevision"], revision)
            self.assertEqual(plan["predictedGrantId"], self.channel["predictedGrantId"])
            self.assertEqual((plan["authority"], plan["nativeExecutions"], plan["attestationVerification"]),
                             ("NONE", 0, "NOT_ESTABLISHED"))
            self.assertTrue(set(plan).isdisjoint(("envelope", "replies", "signature")))

    def test_observer_request_rejects_incomplete_reordered_or_oversized_replies(self):
        request = self.observer_channel()
        channel = request["channelInput"]
        replies = json.loads(channel["observerReplies"])
        for invalid in ([], replies[:1], replies[::-1], replies * 3, [None], [" " * 262144]):
            changed = dict(channel, observerReplies=encode(invalid)[:-1].decode())
            self.plan_cli(encode(dict(request, channelInput=changed)), "--plan-task-channel", failure="OBSERVER_REQUEST")
        for name in ("request", "envelope"):
            changed = dict(channel, **{name: self.template["observerInput"][name]})
            self.plan_cli(encode(dict(request, channelInput=changed)), "--plan-task-channel", failure="SELECTION")
        self.task.write.assert_not_called()

    def test_observer_request_requires_the_independent_inclusion_and_authority(self):
        request = self.observer_channel()
        for key, value in (("momentumHeight", 105), ("momentumHash", "42" * 32), ("transactionHash", "65" * 32)):
            position = dict(json.loads(self.scenario_input["inclusion"]), **{key: value})
            fields = dict(self.scenario_input, inclusion=encode(position)[:-1].decode())
            self.plan_cli(encode(dict(request, bundleInput=fields)), "--plan-task-channel", failure="OBSERVER_REQUEST")
        fields = json.loads(encode(self.scenario_input))
        provider = fields["scenario"]["provider"]
        authority = json.loads(provider["authorityRecord"])
        authority["maximumInitialAgeSeconds"] += 1
        provider["authorityRecord"] = encode(authority)[:-1].decode()
        self.plan_cli(encode(dict(request, bundleInput=fields)), "--plan-task-channel", failure="OBSERVER_REQUEST")
        self.task.write.assert_not_called()

    def test_planned_observer_binds_the_exact_retained_pages_and_request_before_assembly(self):
        raw = encode(self.observer_channel())
        plan = self.plan_cli(raw, "--plan-task-channel")
        selected = dict(self.channel_candidate, requestInput=raw.decode(), servicePlanSha256=pin(encode(plan))["sha256"])
        retained = selected["observerInput"]
        self.assertEqual(plan["observerRequest"], retained["request"])
        self.assertEqual(plan["observerRevision"], 5)
        replies = json.loads(retained["replies"])
        replies[0] += " "
        for change in (dict(request="{}"), dict(replies=encode(replies)[:-1].decode())):
            drift = dict(selected, observerInput=dict(retained, **change))
            self.plan_cli(encode(drift), "--staging-plan", failure="PLANNED_OBSERVER")
        wrong = dict(selected, servicePlanSha256=pin(encode(self.channel))["sha256"])
        self.plan_cli(encode(wrong), "--staging-plan", failure="SERVICE_PLAN")
        envelope = dict(json.loads(retained["envelope"]), attestationId="sha256:" + "9" * 64)
        changed = dict(selected, observerInput=dict(retained, envelope=encode(envelope)[:-1].decode()))
        self.plan_cli(encode(changed), "--staging-plan", failure="OBSERVER_REPLIES")
        self.task.write.assert_not_called()

    def test_task_channel_rejects_ambiguous_and_duplicated_sources(self):
        request = self.channel_input
        fields = request["channelInput"]
        selected = self.channel_candidate
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            self.plan_cli(encode(request), "--plan-service-requests", failure="SELECTION")
            self.plan_cli(encode(self.request_input), "--plan-task-channel", failure="SELECTION")
            for change in (dict(serviceAuthorizations="[]"), dict(rpcFixture="{}"), dict(prepareInput=None)):
                bad = dict(request, channelInput={**fields, **change})
                self.plan_cli(encode(bad), "--plan-task-channel", failure="SELECTION")
            for key, value in fields.items():
                duplicate = {**selected["bundleInput"], key: value}
                self.plan_cli(encode(dict(selected, bundleInput=duplicate)), "--staging-plan", failure="SERVICE_PLAN")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_task_channel_rejects_broken_funding_cycle_or_different_review(self):
        for key, stage in (("originalPayment", "FUNDING_FRAMES"), ("rpcCycle", "RPC_CYCLE")):
            fields = {**self.channel_input["channelInput"], key: "{}"}
            self.plan_cli(encode(dict(self.channel_input, channelInput=fields)), "--plan-task-channel", failure=stage)
        fields = dict(self.channel_input["channelInput"])
        cycle = json.loads(fields["rpcCycle"])
        cycle["provider"]["polls"][0]["confirmationDetail"]["momentumHeight"] += 1
        fields["rpcCycle"] = encode(cycle)[:-1].decode()
        self.plan_cli(encode(dict(self.channel_input, channelInput=fields)), "--plan-task-channel", failure="RPC_CYCLE")
        selected = dict(self.channel_candidate, servicePlanSha256=self.planned["servicePlanSha256"])
        self.plan_cli(encode(selected), "--staging-plan", failure="SERVICE_PLAN")
        self.task.write.assert_not_called()

    def test_task_channel_matches_v3_and_rechecks_emitted_bytes(self):
        def prepare(selected):
            raw = encode(selected)
            return CANDIDATE["prepare_candidate"](io.BytesIO(raw), pin(raw)["sha256"])

        manifest, frames = prepare(self.channel_candidate)
        self.assertEqual(prepare(self.template), (manifest, frames))
        headers = self.channel_candidate["serviceHeadersById"]
        calls = [(text, headers[json.loads(text)["requestId"]]) for text in self.channel["originalRequests"]]
        bundle = frames.splitlines(keepends=True)[1]
        for name in ("fundingCommandsPin", "fundingRepliesPin", "rpcFixturePin", "expectedRpcCalls",
                     "minimumProviderJournalBytes"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                CANDIDATE["check_planned_calls"](bundle, calls, {**self.channel, name: None})
        for key in ("input", "output", "longestLine"):
            budget = {**self.channel["buyerChannelBytes"], key: 1}
            with self.subTest(key=key), self.assertRaises(ValueError):
                CANDIDATE["check_planned_calls"](bundle, calls, dict(self.channel, buyerChannelBytes=budget))

    def test_reviewed_plan_preserves_v3_frames_regardless_of_header_order(self):
        def prepare(raw):
            return CANDIDATE["prepare_candidate"](io.BytesIO(raw), pin(raw)["sha256"])

        headers = self.planned["serviceHeadersById"]
        reverse = dict(self.planned, serviceHeadersById=dict(reversed(headers.items())))
        raw = json.dumps(reverse).encode()
        manifest, frames = prepare(encode(self.template))
        self.assertEqual(prepare(raw), (manifest, frames))
        calls = [(text, headers[json.loads(text)["requestId"]]) for text in self.projected["originalRequests"]]
        bundle = frames.splitlines(keepends=True)[1]
        CANDIDATE["check_planned_calls"](bundle, calls)
        for index in (0, 1):
            changed = list(calls)
            pair = list(changed[-1])
            pair[index] = calls[0][index]
            changed[-1] = tuple(pair)
            with self.assertRaises(ValueError):
                CANDIDATE["check_planned_calls"](bundle, changed)

    def test_reviewed_plan_rejects_duplicate_or_override_inputs_before_projection(self):
        selected = self.planned
        raw = encode(selected)
        headers = dict(selected["serviceHeadersById"])
        headers.pop("request.1")
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            self.plan_cli(b'{"serviceHeadersById":{},' + raw[1:], "--staging-plan", failure="SELECTION")
            duplicate = raw.replace(b'"serviceHeadersById":{', b'"serviceHeadersById":{"item.1":"extra",', 1)
            self.plan_cli(duplicate, "--staging-plan", failure="SELECTION")
            self.plan_cli(encode(dict(selected, hostSelection="extra")), "--staging-plan", failure="SELECTION")
            for key in ("runProfile", "providerProfile", "originalFunding", "requestPlan", "inclusion",
                        "serviceAuthorizations"):
                extra = {**selected["bundleInput"], key: "extra"}
                self.plan_cli(encode(dict(selected, bundleInput=extra)), "--staging-plan", failure="SERVICE_PLAN")
            for change in (dict(serviceHeadersById=headers), dict(servicePlanSha256=None),
                           dict(serviceHeadersById={**headers, "request.1": "invalid"})):
                self.plan_cli(encode({**selected, **change}), "--staging-plan", failure="SERVICE_PLAN")
            self.task.scratch = Path("/other")
            with self.assertRaises(ValueError):
                CANDIDATE["stage_synthetic_candidate"](self.task, io.BytesIO(raw), parts=self.parts,
                    selection_sha256=pin(raw)["sha256"], header_sha256="0" * 64, manifest_sha256="0" * 64)
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_reviewed_plan_requires_exact_input_digest_and_header_bindings(self):
        selected = self.planned
        headers = dict(selected["serviceHeadersById"])
        headers["foreign"] = headers.pop("item.99")
        workload = dict(self.request_input["workload"], maxCostUnits=2)
        updated = encode(dict(self.request_input, workload=workload)).decode()
        for change in (dict(servicePlanSha256="0" * 64), dict(requestInput=selected["requestInput"] + " "),
                       dict(requestInput=updated), dict(serviceHeadersById=headers)):
            self.plan_cli(encode({**selected, **change}), "--synthetic-staging-plan", failure="SERVICE_PLAN")
        headers["item.99"] = headers.pop("foreign")
        headers["item.99"], headers["request.1"] = headers["request.1"], headers["item.99"]
        self.plan_cli(encode(dict(selected, serviceHeadersById=headers)), "--staging-plan", failure="BUNDLE")

    def test_reviewed_inclusion_must_match_independent_observation(self):
        request = json.loads(self.planned["requestInput"])
        inputs = request["bundleInput"]
        position = json.loads(inputs["inclusion"])
        position["momentumHeight"] += 1
        inputs["inclusion"] = encode(position)[:-1].decode()
        raw = encode(request)
        report = self.plan_cli(raw, "--plan-service-requests")
        selected = dict(self.planned, requestInput=raw.decode(), servicePlanSha256=pin(encode(report))["sha256"])
        self.plan_cli(encode(selected), "--staging-plan", failure="PLANNED_INCLUSION")

    def test_plan_service_requests_uses_the_selected_ids_and_ceiling(self):
        workload = dict(firstRequestId="start", remainingIdPrefix="order-", maxCostUnits=17)
        report = self.plan_cli(encode(dict(self.request_input, workload=workload)), "--plan-service-requests")
        expected = ["start"] + [f"order-{i}" for i in range(1, 100)]
        requests = [json.loads(text) for text in report["originalRequests"]]
        self.assertEqual([row["requestId"] for row in requests], expected)
        self.assertTrue(all(row["maxCostUnits"] == 17 and row["grantId"] == report["predictedGrantId"] for row in requests))
        self.assertEqual(json.loads(report["requestPlan"])["originals"],
                         [dict(requestId=key, maxCostUnits=17) for key in expected])

    def test_explicit_workload_matches_compact_output_but_requires_its_own_review(self):
        rows = json.loads(self.channel["requestPlan"])["originals"]

        def compare(source, expected, flag):
            raw = encode(dict(source, workload=dict(originals=rows)))
            report = self.plan_cli(raw, flag)
            self.assertNotEqual(report["selectionSha256"], expected["selectionSha256"])
            self.assertEqual(report, dict(expected, selectionSha256=pin(raw)["sha256"]))
            return raw, report

        compare(self.request_input, self.projected, "--plan-service-requests")
        raw, report = compare(self.channel_input, self.channel, "--plan-task-channel")
        selected = dict(self.channel_candidate, requestInput=raw.decode())
        self.plan_cli(encode(selected), "--synthetic-staging-plan", failure="SERVICE_PLAN")
        selected["servicePlanSha256"] = pin(encode(report))["sha256"]
        staged = self.plan_cli(encode(selected), "--synthetic-staging-plan")
        compact = self.plan_cli(encode(self.channel_candidate), "--synthetic-staging-plan")
        self.assertEqual(staged["manifestPin"], compact["manifestPin"])
        reordered = encode(dict(self.channel_input, workload=dict(originals=rows[::-1])))
        self.plan_cli(encode(dict(selected, requestInput=reordered.decode())),
                      "--synthetic-staging-plan", failure="SERVICE_PLAN")

        # Re-reviewing a changed plan cannot make an old header match a new ceiling.
        rows[-1]["maxCostUnits"] += 1
        raw = encode(dict(self.channel_input, workload=dict(originals=rows)))
        selected["requestInput"] = raw.decode()
        self.plan_cli(encode(selected), "--synthetic-staging-plan", failure="SERVICE_PLAN")
        changed = self.plan_cli(raw, "--plan-task-channel")
        selected["servicePlanSha256"] = pin(encode(changed))["sha256"]
        self.plan_cli(encode(selected), "--synthetic-staging-plan", failure="BUNDLE")

    def test_invalid_explicit_workload_stops_before_layout_or_projection(self):
        rows = json.loads(self.channel["requestPlan"])["originals"]
        bad = [None, {}, rows[:-1], rows + [rows[0]]]
        for last in (None, rows[0], dict(maxCostUnits=1), dict(requestId="last"),
                     dict(rows[-1], grantId="other"), dict(rows[-1], requestId="a" * 129),
                     dict(rows[-1], requestId="bad id"), dict(rows[-1], requestId=123),
                     *(dict(rows[-1], maxCostUnits=n) for n in (0, True, 1.0, 2**53))):
            bad.append(rows[:-1] + [last])
        workloads = [dict(originals=items) for items in bad]
        workloads.append(dict(self.channel_input["workload"], originals=rows))
        with self.installed_task() as obs, self.fresh_layout() as layout, \
                patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            for index, workload in enumerate(workloads):
                with self.subTest(index=index):
                    for source, flag in ((self.request_input, "--plan-service-requests"),
                                         (self.channel_input, "--plan-task-channel")):
                        self.plan_cli(encode(dict(source, workload=workload)), flag, failure="SELECTION")
                    with self.assertRaises(ValueError):
                        self.fresh_channel(workload=workload)
                    self.assertEqual(obs.stages[-1], "WORKLOAD")
            ports["node_line"].assert_not_called()
            self.assertEqual((obs.packages, layout.objects, layout.files), ([], {}, {}))
            self.task.write.assert_not_called()
            self.task.preserve.assert_not_called()

    def test_explicit_workload_projects_capacity_for_the_selected_originals(self):
        rows = json.loads(self.channel["requestPlan"])["originals"]
        rows[-1] = dict(requestId="X" * 128, maxCostUnits=2**53 - 1)
        source = dict(self.request_input, workload=dict(originals=rows))
        report = self.plan_cli(encode(source), "--plan-service-requests")
        minimum = report["minimumProviderStateBytes"]
        self.assertGreater(minimum, self.projected["minimumProviderStateBytes"])
        fields = source["bundleInput"]
        provider = json.loads(fields["providerProfile"])
        provider["serviceStore"]["maxStateBytes"] = minimum - 1
        source["bundleInput"] = dict(fields, providerProfile=encode(provider)[:-1].decode())
        self.plan_cli(encode(source), "--plan-service-requests", failure="REQUEST_PROJECTION")

    def test_request_plan_rejects_ambiguous_inputs_before_projection(self):
        main = CANDIDATE["main"]
        selection = self.request_input
        fields = selection["bundleInput"]
        with patch.dict(main.__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            for change in (dict(firstRequestId="item.99"), dict(firstRequestId=""), dict(remainingIdPrefix="bad "),
                           dict(remainingIdPrefix="a" * 127), dict(firstRequestId="a" * 129), dict(maxCostUnits=True),
                           dict(maxCostUnits=0), dict(maxCostUnits=2**53), dict(maxCostUnits=1.0), dict(count=99)):
                workload = {**selection["workload"], **change}
                self.plan_cli(encode(dict(selection, workload=workload)), "--plan-service-requests", failure="SELECTION")
            for change in (dict(version=2), dict(privatePins={}), dict(observerInput={}), dict(credential="extra")):
                self.plan_cli(encode({**selection, **change}), "--plan-service-requests", failure="SELECTION")
            for name in ("originalPayment", "requestPlan", "serviceAuthorizations", "commitInput", "prepareInput"):
                selected = dict(selection, bundleInput={**fields, name: "extra"})
                self.plan_cli(encode(selected), "--plan-service-requests", failure="HOST_INPUTS")
            self.plan_cli(encode(dict(selection, sourcePinsSha256="0" * 64)), "--plan-service-requests",
                          failure="SOURCE_PLAN")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_request_planners_refuse_different_funding_or_insufficient_provider_capacity(self):
        fields = self.request_input["bundleInput"]
        inclusion = dict(json.loads(fields["inclusion"]), transactionHash="0" * 64)
        provider = json.loads(fields["providerProfile"])
        # Stay above the provider startup minimum and miss the selected workload by one byte.
        plan = self.plan_cli(encode(self.request_input), "--plan-service-requests")
        provider["serviceStore"]["maxStateBytes"] = plan["minimumProviderStateBytes"] - 1
        for key, value, failure in (("inclusion", inclusion, "GRANT_PROJECTION"),
                                    ("providerProfile", provider, "REQUEST_PROJECTION")):
            inputs = {**fields, key: encode(value)[:-1].decode()}
            self.plan_cli(encode(dict(self.request_input, bundleInput=inputs)), "--plan-service-requests",
                          failure=failure)

    def test_plan_rechecks_projection_order_wire_bytes_and_source_before_output(self):
        main = CANDIDATE["main"]
        raw = encode(self.request_input)
        frames = []

        def capture(*args):
            frame = CANDIDATE["node_line"](*args)
            frames.append(frame)
            return frame

        with patch.dict(main.__globals__, node_line=capture):
            self.plan_cli(raw, "--plan-service-requests")
        grant, requests = frames
        for change in ("order", "wire", "grant", "authority", "count"):
            result = json.loads(requests)
            rows = result["originalRequests"]
            if change == "order":
                rows[-2:] = rows[-2:][::-1]
            elif change == "wire":
                rows[0] = encode(json.loads(rows[0]))[:-1].decode()
            elif change == "grant":
                result["predictedGrantId"] = "grant_" + "a" * 64
            elif change == "authority":
                result["nativeExecutions"] = False
            else:
                rows.pop()
            with patch.dict(main.__globals__, node_line=Mock(side_effect=[grant, encode(result)])):
                self.plan_cli(raw, "--plan-service-requests", failure="REQUEST_PROJECTION")
        with patch.dict(main.__globals__, node_line=Mock(side_effect=frames)), \
                patch.dict(CANDIDATE["RUNNER"], source_pin_plan=Mock(side_effect=[self.plan, []])):
            self.plan_cli(raw, "--plan-service-requests", failure="SOURCE_PLAN")

    def test_reviewed_compact_selection_stages_manifest_and_texts_at_exact_capacity(self):
        raw = encode(self.recorded)
        digest = pin(raw)["sha256"]
        manifest, frames = CANDIDATE["prepare_candidate"](io.BytesIO(raw), digest)
        header = io.BytesIO(frames).readline()
        plan = self.plan_cli(raw, "--staging-plan")
        floor = int(json.loads(self.recorded["hostReceipt"])["requiredFreeBytes"])
        inputs = CANDIDATE["reviewed_candidate_inputs"](io.BytesIO(raw), selection_sha256=digest,
            header_sha256=pin(header)["sha256"], manifest_sha256=pin(manifest)["sha256"])
        self.ports["spending_available_bytes"].side_effect = (floor + plan["stagingBytes"], floor)
        summary = self.stage_inputs(inputs)
        self.assertEqual(list(self.files)[0], "manifest.private.json")
        self.assertEqual(self.files["manifest.private.json"], manifest)
        self.assertEqual(self.ports["checked"].call_count, 16)
        self.assertEqual(plan, dict(version=1, status="CLEAN_STAGING_PLANNED", selectionSha256=digest,
            headerPin=pin(header), manifestPin=pin(manifest), stagingFiles=15, stagingBytes=sum(map(len, self.files.values())),
            separateFiles=3, separateBytes=sum(v["bytes"] for v in self.recorded["privatePins"].values()),
            applicationProgramsExecuted=0, nativeAcceptance="NOT_ESTABLISHED"))
        self.assertEqual(summary, dict(version=1, status="CLEAN_CANDIDATE_STAGED", manifestPin=pin(manifest),
            files=15, bytes=plan["stagingBytes"], applicationProgramsExecuted=0, nativeAcceptance="NOT_ESTABLISHED"))
        self.assertEqual(set(self.files), {"manifest.private.json", *(RUNNER["FILES"][k] for k in RUNNER["CAPS"])})
        self.ports["binary_pin"].assert_not_called()
        self.ports["bounded_stage"].assert_not_called()

    def test_all_three_review_digests_are_independent(self):
        raw = encode(self.recorded)
        digest = pin(raw)["sha256"]
        manifest, frames = CANDIDATE["prepare_candidate"](io.BytesIO(raw), digest)
        pins = dict(selection_sha256=digest, header_sha256=pin(io.BytesIO(frames).readline())["sha256"],
                    manifest_sha256=pin(manifest)["sha256"])
        operation = CANDIDATE["reviewed_candidate_inputs"]
        with patch.dict(operation.__globals__, node_line=Mock(side_effect=AssertionError)):
            for field in pins:
                with self.subTest(field=field), self.assertRaises(ValueError):
                    operation(io.BytesIO(raw), **{**pins, field: None})
        with patch.dict(operation.__globals__, prepare_candidate=Mock(return_value=(manifest, frames))):
            for field in ("header_sha256", "manifest_sha256"):
                with self.subTest(field=field), self.assertRaises(ValueError):
                    operation(io.BytesIO(raw), **{**pins, field: "0" * 64})
        self.task.write.assert_not_called()

    def test_full_synthetic_selection_stages_all_seventeen_inputs_and_manifest(self):
        self.stage_and_read_candidate(self.recorded)

    def stage_and_read_candidate(self, selection):
        raw = encode(selection)
        digest = pin(raw)["sha256"]
        plan = self.plan_cli(raw, "--synthetic-staging-plan")
        self.assertEqual(plan["status"], "SYNTHETIC_STAGING_PLANNED")
        self.assertEqual((plan["stagingFiles"], plan["separateFiles"], plan["separateBytes"]), (18, 0, 0))
        source = json.loads(selection["requestInput"]) if selection["version"] == 4 else selection
        floor = int(json.loads(source["hostReceipt"])["requiredFreeBytes"])
        private_bytes = sum(p["bytes"] for p in selection["privatePins"].values())
        self.ports["spending_available_bytes"].side_effect = (floor + plan["stagingBytes"], floor + private_bytes, floor)

        def stage(task, **inputs):
            self.assertIs(task, self.task)
            return self.stage_inputs(inputs)

        with patch.dict(CANDIDATE["RUNNER"], stage_clean_fixtures=stage):
            summary = CANDIDATE["stage_synthetic_candidate"](self.task, io.BytesIO(raw), parts=self.parts,
                selection_sha256=digest, header_sha256=plan["headerPin"]["sha256"],
                manifest_sha256=plan["manifestPin"]["sha256"])
        self.assertEqual(summary, dict(version=1, status="SYNTHETIC_CANDIDATE_STAGED", files=18,
            bytes=plan["stagingBytes"], manifestPin=plan["manifestPin"], applicationProgramsExecuted=0,
            nativeAcceptance="NOT_ESTABLISHED"))
        self.assertEqual(set(self.files), {"manifest.private.json", *RUNNER["FILES"].values()})
        self.assertEqual(list(self.files)[-3:], ["provider-tls.bin", "rpc-tls.bin", "credential.bin"])
        self.assertEqual(plan["version"], 2)
        self.assertEqual(plan["writes"], [
            dict(name=name, role=role, **pin(self.files[name]))
            for name, role in self.expected_writes()
        ])
        self.assertEqual(sum(map(len, self.files.values())), summary["bytes"])
        manifest = self.files["manifest.private.json"]
        self.assertEqual(pin(manifest), plan["manifestPin"])
        for role, row in json.loads(manifest)["fixturePins"].items():
            self.assertEqual(pin(self.files[RUNNER["FILES"][role]]), row)
        self.assertEqual(self.ports["checked_stat"].call_count, 3)
        reader = RUNNER["read_fixture_inputs"]
        with patch.dict(reader.__globals__, self.ports), patch.object(Path, "lstat", return_value=self.info), \
                patch.object(Path, "iterdir", side_effect=lambda: iter(())):
            texts, databases = reader(self.task.scratch, json.loads(manifest)["fixturePins"])
        self.assertEqual(texts, {k: self.files[RUNNER["FILES"][k]] for k in RUNNER["CAPS"]})
        self.assertEqual(len(databases), 5)
        self.ports["binary_pin"].assert_not_called()
        self.ports["bounded_stage"].assert_not_called()
        return texts, databases

    def test_task_layout_matches_explicit_profiles_byte_for_byte(self):
        self.assertEqual(self.template["version"], 3)
        self.assertNotIn(b"/synthetic", encode(self.template["bundleInput"]))
        self.assertEqual(self.template["hostSelection"], self.recorded["hostSelection"])

        def project(selection):
            raw = encode(selection)
            return CANDIDATE["prepare_candidate"](io.BytesIO(raw), pin(raw)["sha256"])

        self.assertEqual(project(self.template), project(self.recorded))

    def test_task_layout_relocates_all_stores_and_journal_before_staging(self):
        root = self.task.scratch = Path("/simulated/other task/slot-03")
        make_host = partial(CANDIDATE["task_host_selection"], root)
        example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
        selected = example["example_selection"](RUNNER, task_host=make_host)
        self.assertEqual(selected["bundleInput"], self.template["bundleInput"])
        texts, databases = self.stage_and_read_candidate(selected)
        self.assertFalse(any(b"/synthetic" in raw for raw in self.files.values()))
        observer = json.loads(texts["providerActivation"])["argument"]["observerFileName"]
        self.assertEqual(databases, (root / "funding/checkpoint.sqlite", root / "budget/account.sqlite",
            root / "funding/backend.sqlite", root / "provider/intake.sqlite", root / "provider/observers" / observer))
        journal = json.loads(texts["providerJournalProfile"])["journal"]
        self.assertEqual(journal["directory"], str(root / "provider/journal"))
        self.assertEqual(json.loads(texts["recoveryProfile"])["backendOptions"]["databasePath"], str(databases[2]))
        self.assertEqual(json.loads(texts["signerProfile"])["spendingFile"]["filePolicy"],
                         json.loads(selected["hostReceipt"])["filePolicy"])

    def test_task_host_selection_round_trips_through_host_reader_with_simulated_ports(self):
        root = Path("/simulated/unrelated-task")
        host = CANDIDATE["task_host_selection"](root, node_path="/declared/node",
            reserved_bytes="321", max_database_bytes=131072)
        read = RUNNER["prepare_host_inputs"]
        directories = {path: SimpleNamespace(st_dev=456, st_ino=i)
                       for i, path in enumerate((root, root / "budget", root / "provider"), 1)}
        ports = dict(sys=SimpleNamespace(platform="linux"), os=SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(root)}),
                     private_store_directory=directories.__getitem__, binary_pin=Mock(return_value=pin(bytes(121))),
                     spending_available_bytes=Mock(return_value=2**40))
        with patch.dict(read.__globals__, ports), patch.object(Path, "iterdir", side_effect=lambda: iter(())):
            receipt = read(json.loads(host), pin(host)["sha256"], lambda _: None)
            with self.assertRaises(ValueError):
                read(json.loads(host), pin(host)["sha256"], lambda _: None, task_scratch=Path("/simulated"))
            ports["os"].environ.clear()
            self.assertEqual(read(json.loads(host), pin(host)["sha256"], lambda _: None, task_scratch=root), receipt)
            with self.assertRaises(KeyError):
                read(json.loads(host), pin(host)["sha256"], lambda _: None)
        selected = dict(self.template, hostSelection=host.decode(), hostReceipt=encode(receipt).decode())
        runtime, inputs, room = CANDIDATE["bind_host"](selected, root)
        self.assertEqual(runtime, dict(path="/declared/node", **pin(bytes(121))))
        self.assertEqual(room, 2**40 - int(receipt["requiredFreeBytes"]))
        spending = json.loads(inputs["runProfile"])["spendingFile"]
        self.assertEqual(spending["filePolicy"], dict(expectedDevice="456", reservedBytes="321", maxDatabaseBytes=131072))
        self.assertEqual(spending["allowedRoot"], str(root / "budget"))
        self.assertEqual(json.loads(inputs["providerProfile"])["journal"]["allowedRoot"], str(root / "provider"))
        self.candidate_cli(encode(dict(self.template, hostReceipt=selected["hostReceipt"])), stage="HOST_INPUTS")

    @contextmanager
    def installed_task(self, *, package_source=package_bytes):
        # Simulate the machine-specific reads only. Both application catalogs
        # and all non-package sources still come from this checkout.
        runner = CANDIDATE["RUNNER"]
        env = runner["prepare_host_inputs"].__globals__
        host, receipt = (json.loads(self.template[k]) for k in ("hostSelection", "hostReceipt"))
        read = runner["read_pinned_source"]
        packages = []
        self.observed = SimpleNamespace(available=int(receipt["availableBytes"]), device=123,
            runtime=receipt["runtimeBinaryPin"], missing=None, packages=packages, stages=[], now=0, occupied=False,
            scratch_inode=1, layout_inodes={"budget": 2, "funding": 3, "provider": 4, "provider/observers": 5})
        obs = self.observed
        self.channel_args = dict(node_path=host["nodePath"], runtime_pin=receipt["runtimeBinaryPin"],
            reserved_bytes=host["reservedBytes"], max_database_bytes=host["maxDatabaseBytes"],
            source_pins_sha256=self.template["sourcePinsSha256"], workload=self.channel_input["workload"],
            bundle_input=self.channel_input["bundleInput"], channel_input=self.channel_input["channelInput"],
            mark_stage=obs.stages.append)

        def source(repo, name, details, index, mark):
            if index is None:
                return read(repo, name, details, index, mark)
            packages.append(name)
            if index == obs.missing:
                mark(f"PACKAGE_{index:03d}_MISSING")
                raise FileNotFoundError()
            return package_source(name, details["bytes"])

        def stage(task, *, writer="stage_clean_fixtures", **inputs):
            self.assertIs(task, self.task)
            return self.stage_inputs(inputs, writer=writer)

        def directory(root):
            self.assertIsNotNone(self.lookup(root))
            inode = (obs.scratch_inode if root == self.task.scratch
                     else obs.layout_inodes[str(root.relative_to(self.task.scratch))])
            return SimpleNamespace(st_dev=obs.device, st_ino=inode)

        clock = SimpleNamespace(time_ns=lambda: obs.now * 1000000)
        with patch.dict(env, sys=SimpleNamespace(platform="linux"), read_pinned_source=source,
                        private_store_directory=directory, binary_pin=lambda path: obs.runtime,
                        spending_available_bytes=lambda spending: obs.available), \
                patch.dict(os.environ, SPV_TASK_SCRATCH=str(self.task.scratch)), \
                patch.object(Path, "iterdir", lambda p: iter(["busy"] if obs.occupied and p.name == "observers" else [])), \
                patch.dict(runner, stage_clean_fixtures=stage,
                           stage_handoff_refusal_fixtures=partial(stage, writer="stage_handoff_refusal_fixtures"),
                           spending_available_bytes=lambda spending: obs.available,
                           private_store_directory=directory), \
                patch.dict(CANDIDATE["stage_installed_candidate"].__globals__, time=clock), \
                patch.dict(GENERATOR["generate_clean_fixtures"].__globals__, time=clock):
            yield obs

    def generator_inputs(self):
        compact, _ = self.purchase_channel()
        original, material, observations = self.compact_observations(compact["purchaseInput"])
        line = encode(observations)
        inputs = {k: v for k, v in self.channel_args.items() if k not in ("bundle_input", "channel_input")}
        limits = self.channel_material(b"unused")["profile_limits"]
        inputs.update(selection_sha256=pin(original)["sha256"], material_sha256=pin(material)["sha256"],
                      observations_sha256=pin(line)["sha256"], batch_size=33, issued_at=15, valid_until=75,
                      profile_limits=limits, bootstrap_ms=self.template["bootstrapMs"], total_ms=self.template["totalMs"],
                      parts=dict(self.parts))
        return line + material + original, inputs, encode(compact)

    def channel_stub(self, request, channel):
        def plan(task, *, include_layout, **_inputs):
            self.assertTrue(include_layout)
            return request, channel, CANDIDATE["task_layout"](task, task.scratch)

        return plan

    def test_fixture_generator_stages_all_files_from_a_compact_purchase_in_one_fresh_task(self):
        self.check_managed_generation(refusal=False)

    def test_fixture_generator_stages_only_the_separately_reviewed_handoff_refusal_in_a_fresh_task(self):
        self.check_managed_generation(refusal=True)

    def check_managed_generation(self, *, refusal):
        with self.installed_task() as obs, ExitStack() as reads, ExitStack() as registration:
            raw, args, request = self.generator_inputs()
            channel = encode(self.plan_cli(request, "--plan-task-channel"))
            reference = self.channel_cli(channel, self.response_line(channel), request, refusal=refusal)
            expected = self.service_batch_cli(channel, request, 33, messages=True)
            expected_observer = encode(self.observer_message_cli(channel, request))
            layout = registration.enter_context(self.fresh_layout())
            calls = []

            def review_channel(selected, line):
                calls.append("channel")
                self.assertEqual((selected, line), (request, channel))
                self.assertEqual((len(layout.objects), len(layout.files), self.task.preserve.call_count), (1, 0, 3))
                # Switch from the empty-directory simulation to the installed layout at the same inode.
                registration.close()
                return pin(channel)["sha256"]

            def responses(groups, observer):
                calls.append("responses")
                self.task.write.assert_not_called()
                self.assertEqual((groups, observer), (tuple(expected), expected_observer))
                originals = json.loads(self.template["bundleInput"]["serviceAuthorizations"])
                proofs = []
                for header in originals:
                    token = header.removeprefix("ServiceCredit ")
                    proofs.append(json.loads(urlsafe_b64decode(token + "=" * (-len(token) % 4))))
                replies = []
                for index, group in enumerate(groups):
                    subset = proofs[index * 33:(index + 1) * 33]
                    replies.append(dict(batchSha256=json.loads(group)["batchSha256"], proofs=subset[::-1]))
                reply = dict(issuedAt=15, validUntil=75, messageSha256=pin(observer)["sha256"],
                             signature=json.loads(self.template["observerInput"]["envelope"])["signature"])
                return dict(batchSize=33, replies=replies[::-1]), reply

            def review_staging(selection, staging):
                calls.append("staging")
                self.task.write.assert_not_called()
                self.assertEqual((selection, staging), tuple(reference[:2]))
                obs.now = int(json.loads(staging)["fundingStartWindowMs"]["opensAt"])
                reads.enter_context(self.staged_files(obs))
                return pin(reference[1])["sha256"]

            def review_handoff(selector):
                calls.append("handoff")
                self.task.write.assert_not_called()
                self.assertEqual(selector, encode(json.loads(reference[1])["handoffRefusal"])[:-1])
                return json.loads(reference[2])["handoffRefusalSha256"]

            generate = GENERATOR["generate_clean_fixtures"]
            if refusal:
                generate = GENERATOR["generate_handoff_refusal_fixtures"]
                args["review_handoff_refusal"] = review_handoff
            receipt, report = generate(
                self.task, io.BytesIO(raw), **args, provision_layout=True, review_channel=review_channel,
                read_responses=responses, review_staging=review_staging)
            self.assertEqual(calls, ["channel", "responses", "staging"] + (["handoff"] if refusal else []))
            self.assertEqual(self.files["manifest.private.json"], reference[2])
            self.assertEqual((receipt["files"], self.task.write.call_count), (18, 18))
            self.assertEqual((len(self.files), report["buyerCommandFrames"], report["buyerReplyFrames"],
                              report["applicationProgramsExecuted"]), (18, 106, 105, 0))
            self.assertEqual(json.loads(reference[2])["fixturePins"],
                             {k: pin(self.files[name]) for k, name in RUNNER["FILES"].items()})
            if refusal:
                self.check_staged_refusal(reference, receipt, report)
            else:
                self.assertEqual(report["manifestVersion"], 11)
                self.assertNotIn("handoffRefusalSha256", report)

    def check_staged_refusal(self, reference, receipt, report):
        selected = json.loads(reference[1])["handoffRefusal"]
        digest = json.loads(reference[2])["handoffRefusalSha256"]
        self.assertEqual((receipt["status"], report["manifestVersion"], report["executionMode"]),
                         ("HANDOFF_REFUSAL_CANDIDATE_STAGED", 12, RUNNER["REFUSAL_MODE"]))
        self.assertEqual(report["handoffRefusalSha256"], digest)
        self.assertNotIn("recordedHistoryInputPin", report)
        inputs = [self.files[RUNNER["FILES"][k]] for k in ("runProfile", "commands", "runReplies")]
        alternate, expected = RUNNER["check_prepared_handoff_refusal"](*inputs, selected, digest)
        self.assertEqual((len(alternate), len(expected), selected["providerActivationCommands"]), (4, 4, 0))
        self.assertEqual(json.loads(expected[3])["result"]["reason"], "PAYMENT_HASH_MISMATCH")

    def test_fixture_generator_requires_a_distinct_handoff_review_before_any_fixture_write(self):
        with self.installed_task() as obs:
            raw, args, request = self.generator_inputs()
            generate = GENERATOR["generate_handoff_refusal_fixtures"]
            stopped = Mock(side_effect=AssertionError)
            args.update(review_channel=stopped, read_responses=stopped, review_staging=stopped)
            with self.assertRaises(ValueError):
                generate(self.task, io.BytesIO(raw), **args, review_handoff_refusal=None)
            with self.assertRaises(TypeError):
                GENERATOR["generate_clean_fixtures"](self.task, io.BytesIO(raw), **args, review_handoff_refusal=stopped)
            self.assertFalse(obs.packages)
            stopped.assert_not_called()

            channel = encode(self.plan_cli(request, "--plan-task-channel"))
            selection, staging, _ = self.channel_cli(channel, self.response_line(channel), request, refusal=True)
            plan = json.loads(staging)
            selector = encode(plan["handoffRefusal"])[:-1]
            observer = encode(self.observer_message_cli(channel, request))
            args.update(review_channel=lambda *_: pin(channel)["sha256"],
                        read_responses=lambda *_: (dict(batchSize=33), dict(messageSha256=pin(observer)["sha256"])),
                        review_staging=lambda *_: pin(staging)["sha256"])

            def change_owner(_):
                obs.device += 1
                return plan["handoffRefusalSha256"]

            def expire(_):
                obs.now = int(plan["fundingStartWindowMs"]["closesBefore"])
                return plan["handoffRefusalSha256"]

            with patch.dict(CANDIDATE, plan_installed_channel=self.channel_stub(request, channel),
                            prepare_channel_messages=Mock(return_value=((), observer)),
                            plan_installed_from_channel=Mock(return_value=(selection, staging)),
                            stage_and_check_installation=stopped):
                with self.assertRaises(ValueError):
                    generate(self.task, io.BytesIO(raw), **dict(args, review_staging=lambda *_: None),
                             review_handoff_refusal=stopped)
                self.assertEqual(obs.stages[-1], "STAGING_REVIEW")
                for review, stage in ((lambda _: None, "HANDOFF_REVIEW"),
                                      (lambda _: pin(selector + b"\n")["sha256"], "HANDOFF_REVIEW"),
                                      (lambda _: pin(staging)["sha256"], "HANDOFF_REVIEW"),
                                      (change_owner, "FIXTURE_TASK"), (expire, "FUNDING_WINDOW")):
                    callback = Mock(side_effect=review)
                    with self.subTest(stage=stage), self.assertRaises(ValueError):
                        generate(self.task, io.BytesIO(raw), **args, review_handoff_refusal=callback)
                    callback.assert_called_once_with(selector)
                    self.assertEqual(obs.stages[-1], stage)
            self.task.write.assert_not_called()
            stopped.assert_not_called()

    def message_inputs(self):
        # Select a different synthetic purchase. The all-zero bytes, including
        # the raw public key field, are inert data and never reach a verifier.
        raw, args, request = self.generator_inputs()
        obs, material, unsigned = map(json.loads, raw.split(b"\n", 2))
        scenario = unsigned["scenario"]
        projection = """
import { deriveServiceCreditCapabilityCommitment } from './src/service-credit-capability.js';
const digest = deriveServiceCreditCapabilityCommitment({ publicKey: 'A'.repeat(43) });
process.stdout.write(JSON.stringify(digest) + '\\n');
"""
        commitment = json.loads(CANDIDATE["node_line"](
            ("--input-type=module", "--eval", projection), b"", 128))
        scenario["buyer"]["purchaseExpectation"]["selection"]["capabilityCommitment"] = commitment
        scenario["provider"]["selection"]["capabilityCommitment"] = commitment
        original = encode(unsigned)
        projected = self.plan_cli(original, "--prepare-unsigned-block")
        block = dict(projected["originalUnsignedBlock"], signature=material["accountBlock"]["signature"])
        returned = dict(version=1, unsignedBlockPin=pin(encode(projected)), accountBlock=block)
        pins = self.pin_plan_cli(original, encode(returned))["candidatePins"]
        line = encode(dict(returned, expectedPins=pins, requestId=material["requestId"]))
        lookup = self.lookup_cli(original, line)
        obs["lookupSha256"] = pin(encode(lookup))["sha256"]
        obs["proof"] = dict(self.expected_message(lookup["request"])["proofFields"],
                            publicKey="A" * 43, signature="A" * 86)
        obs["inclusion"]["transactionHash"] = block["hash"]
        observations = encode(obs)
        purchase = self.purchase_cli(original, line, observations)
        args.update(observations_sha256=pin(observations)["sha256"], material_sha256=pin(line)["sha256"],
                    selection_sha256=pin(original)["sha256"])
        return observations + line + original, args, encode(dict(json.loads(request), purchaseInput=purchase))

    def fixture_purchase_inputs(self, raw):
        line, material, original = raw.split(b"\n", 2)
        parsed = json.loads(material)
        returned = encode({k: parsed[k] for k in ("version", "unsignedBlockPin", "accountBlock")})
        observed = json.loads(line)
        observations = {k: observed[k] for k in ("transport", "inclusion", "provider", "observerPlan")}
        plan = encode(self.pin_plan_cli(original, returned))
        lookup = self.lookup_cli(original, material + b"\n")
        expected = b"zenon-x402-service-credit-request-v1\0" + encode(lookup["request"])[:-1]
        args = dict(selection_sha256=pin(original)["sha256"], block_return_sha256=pin(returned)["sha256"],
                    commit_plan_sha256=pin(plan)["sha256"], request_id=parsed["requestId"], observations=observations)
        return original, returned, args, encode(lookup), expected

    def retained_channel_case(self, request):
        plan = self.plan_cli(request, "--plan-task-channel")
        self.assertNotEqual(plan["predictedGrantId"], self.channel["predictedGrantId"])
        channel = encode(plan)
        originals = list(map(json.loads, plan["originalRequests"]))
        messages = tuple(b"zenon-x402-service-credit-request-v1\0" + encode(row)[:-1] for row in originals)
        retained = {messages[i]: bytes([i]) * 64 for i in reversed(range(100))}
        observer = encode(self.observer_message_cli(channel, request))
        observer_message = b64decode(json.loads(observer)["messageBase64"])
        response = bytes(range(192, 256))
        reference = []
        for original, message in zip(originals, messages, strict=True):
            proof = dict(self.expected_message(original)["proofFields"], publicKey="A" * 43,
                         signature=urlsafe_b64encode(retained[message]).rstrip(b"=").decode())
            token = urlsafe_b64encode(encode(proof)[:-1]).rstrip(b"=").decode()
            reference.append("ServiceCredit " + token)
        envelope = dict(json.loads(observer)["envelopeFields"],
                        signature=urlsafe_b64encode(response).rstrip(b"=").decode())
        material = self.response_line(channel, serviceHeaders=reference, observerEnvelope=encode(envelope)[:-1].decode())
        expected = self.channel_cli(channel, material, request)
        return channel, messages, observer, retained, {observer_message: response}, reference, expected, material

    @staticmethod
    def message_plan_options(options):
        return {k: v for k, v in options.items() if k not in ("parts", "node_path", "runtime_pin")}

    def test_purchase_messages_match_the_independent_channel_without_an_installation(self):
        with self.installed_task() as obs:
            raw, args, request = self.message_inputs()
            plan = GENERATOR["prepare_fixture_messages"]
            options = self.message_plan_options(args)
            no_host = Mock(side_effect=AssertionError)
            with patch.dict(CANDIDATE["RUNNER"], prepare_host_inputs=no_host, private_store_directory=no_host,
                            binary_pin=no_host, check_installed_packages=no_host, spending_available_bytes=no_host):
                line = plan(io.BytesIO(raw), **options)
                del options["valid_until"]
                self.assertEqual(plan(io.BytesIO(raw), **options, start_range_ms=(10000, 74499)), line)
            no_host.assert_not_called()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()
            channel = encode(self.plan_cli(request, "--plan-task-channel"))
            observer = self.observer_message_cli(channel, request)
            self.assertEqual(observer.pop("version"), 1)
            self.assertEqual(observer.pop("channelSha256"), pin(channel)["sha256"])
            grant = json.loads(channel)["predictedGrantId"]
            selection = json.loads(request)["purchaseInput"]["scenario"]["provider"]["selection"]
            batches = list(map(json.loads, self.service_batch_cli(channel, request, 33, messages=True)))
            self.assertEqual([len(batch["messages"]) for batch in batches], [33, 33, 33, 1])
            self.assertEqual(line, encode(dict(
                version=1, status="PURCHASE_MESSAGES_PLANNED", authority="NONE", nativeExecutions=0,
                selectionSha256=args["selection_sha256"], materialSha256=args["material_sha256"],
                observationsSha256=args["observations_sha256"], sourcePinsSha256=args["source_pins_sha256"],
                predictedGrantId=grant, capabilityCommitment=selection["capabilityCommitment"], batchSize=33,
                serviceBatches=[batch["messages"] for batch in batches], observer=observer)))

    def test_purchase_messages_require_reviewed_inputs_and_both_application_codecs(self):
        with self.installed_task() as obs:
            raw, args, _ = self.message_inputs()
            plan = GENERATOR["prepare_fixture_messages"]
            options = self.message_plan_options(args)
            stream = io.BytesIO(raw)
            with self.assertRaises(ValueError):
                plan(stream, **dict(options, source_pins_sha256="f" * 64))
            self.assertEqual((stream.tell(), obs.stages[-1]), (0, "SOURCE_PLAN"))
            for name in ("observations_sha256", "material_sha256", "selection_sha256"):
                with self.subTest(name=name), self.assertRaises(ValueError):
                    plan(io.BytesIO(raw), **dict(options, **{name: "f" * 64}))
            lines = raw.split(b"\n", 1)
            observed = json.loads(lines[0])
            observed["proof"]["publicKey"] = "B" + "A" * 42
            changed = encode(observed)
            with self.assertRaises(ValueError):
                plan(io.BytesIO(changed + lines[1]), **dict(options, observations_sha256=pin(changed)["sha256"]))
            self.assertEqual(obs.stages[-1], "LOOKUP_CAPABILITY")
            call = CANDIDATE["node_line"]
            for flag, stage in (("--capability-messages", "CAPABILITY_MESSAGES"),
                                ("--observer-message", "OBSERVER_MESSAGE")):
                def disagree(args, payload, limit):
                    if args[-1] == flag:
                        return encode([] if flag == "--capability-messages" else "mismatch")
                    return call(args, payload, limit)

                with patch.dict(CANDIDATE["project_purchase_messages"].__globals__, node_line=disagree), \
                        self.assertRaises(ValueError):
                    plan(io.BytesIO(raw), **options)
                self.assertEqual(obs.stages[-1], stage)
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def planned_clean_case(self):
        raw, args, request = self.message_inputs()
        options = self.message_plan_options(args)
        line = GENERATOR["prepare_fixture_messages"](io.BytesIO(raw), **options)
        channel, _, observer, services, responses, _, expected, _ = self.retained_channel_case(request)
        options.update(messages_sha256=pin(line)["sha256"], service_responses=services, observer_responses=responses,
                       review_observer=Mock(return_value=pin(observer)["sha256"]))
        host = {key: args[key] for key in ("node_path", "runtime_pin", "parts")}
        return raw, options, host, request, channel, observer, expected

    def test_planned_clean_purchase_stages_the_same_v11_manifest_once(self):
        with self.installed_task() as obs:
            raw, options, host, request, channel, observer, expected = self.planned_clean_case()
            del options["valid_until"]
            options["workload"] = json.loads(encode(options["workload"]))
            stage = GENERATOR["prepare_planned_clean_fixtures"](raw, **options, start_range_ms=(10000, 74499))
            for name in ("workload", "profile_limits", "service_responses", "observer_responses"):
                options[name].clear()
            self.check_planned_stage(obs, stage, host, request, channel, observer, options["review_observer"], expected)

    def test_planned_store_handoff_rechecks_the_original_candidate_without_launch(self):
        with self.installed_task() as obs, ExitStack() as registration, ExitStack() as reads:
            raw, options, host, request, channel, observer, expected = self.planned_clean_case()
            stage = GENERATOR["prepare_planned_clean_fixtures"](raw, **options)
            plan = json.loads(expected[1])
            opens = int(plan["fundingStartWindowMs"]["opensAt"])
            registration.enter_context(self.fresh_layout())

            def channel_review(actual, line):
                self.assertEqual((actual, line), (request, channel))
                registration.close()
                return pin(line)["sha256"]

            def stage_review(selection, line):
                self.assertEqual((selection, line), tuple(expected[:2]))
                obs.now = opens - 1
                reads.enter_context(self.staged_files(obs))
                return pin(line)["sha256"]

            self.task.exchange_registered = self.task.run = Mock(side_effect=AssertionError("unexpected launch"))
            prepare = Mock(return_value=object())
            receipt, report, reserve = stage(self.task, **host, review_channel=channel_review,
                                             review_staging=stage_review, prepare_stores=prepare)
            self.assertFalse(report["fundingWindowFitsAtCheck"])
            prepare.assert_not_called()
            receipt["manifestPin"].clear()
            report.clear()
            obs.now = opens
            packages = len(obs.packages)
            self.assertIs(reserve(), prepare.return_value)
            self.assertEqual(len(obs.packages) - packages, 404)
            with self.assertRaises(ValueError):
                reserve()
            prepare.assert_called_once_with(self.task, manifest_sha256=pin(expected[2])["sha256"])
            self.task.run.assert_not_called()
            options["review_observer"].assert_called_once_with(observer)
            self.assertEqual(self.task.write.call_count, 18)

    def test_missing_exchange_stops_the_planned_handoff_before_layout_writes(self):
        with self.installed_task() as obs:
            raw, options, host, *_ = self.planned_clean_case()
            stage = GENERATOR["prepare_planned_clean_fixtures"](raw, **options)
            forbidden = Mock(side_effect=AssertionError("unexpected review or reservation"))
            with self.assertRaises(ValueError):
                stage(self.task, **host, review_channel=forbidden, review_staging=forbidden, prepare_stores=forbidden)
            self.assertEqual(obs.stages[-1], "STORE_OWNER")
            self.task.write.assert_not_called()
            forbidden.assert_not_called()

    def check_planned_stage(self, obs, stage, host, request, channel, observer, review_observer, expected, setup=None):
        with ExitStack() as registration, ExitStack() as reads:
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()
            if setup:
                unused = Mock(side_effect=AssertionError("unexpected execution or promotion"))
                self.task.run = self.task.record = self.task.preserve = unused
                self.task.store = SimpleNamespace(object=unused)
                if setup == "owner-stores":
                    self.task.exchange_registered = unused
            layout = registration.enter_context(self.fresh_layout())

            def review_channel(actual, line):
                self.assertEqual((actual, line), (request, channel))
                self.assertEqual(len(layout.objects), 1)
                self.assertLess(obs.stages.index("RETAINED_OBSERVER"), obs.stages.index("LAYOUT_WRITE"))
                review_observer.assert_not_called()
                registration.close()
                return pin(channel)["sha256"]

            def review_staging(selection, line):
                review_observer.assert_called_once_with(observer)
                self.assertEqual((selection, line), tuple(expected[:2]))
                obs.now = int(json.loads(line)["fundingStartWindowMs"]["opensAt"])
                reads.enter_context(self.staged_files(obs))
                return pin(expected[1])["sha256"]

            receipt, report, *handoff = stage(self.task, **host, review_channel=review_channel,
                                              review_staging=review_staging, prepare_stores=setup)
            self.assertEqual(self.files["manifest.private.json"], expected[2])
            self.assertEqual((len(self.files), receipt["files"], report["manifestVersion"],
                              report["applicationProgramsExecuted"]), (18, 18, 11, 0))
            if setup:
                reserve, = handoff
                self.check_managed_reservation(obs, setup, reserve, expected)
                unused.assert_not_called()
            else:
                self.assertEqual(handoff, [])
            with self.assertRaises(ValueError):
                stage(None, **host, review_channel=review_channel, review_staging=review_staging)

    def check_managed_reservation(self, obs, setup, reserve, expected):
        # Exercise the actual reservation and its first launch check on memory ports.
        env = GENERATOR["RUNNER"]["prepare_candidate_payer_setup"].__globals__
        root = self.task.scratch
        folder = root / "linux-cli-acceptance"
        read, metadata, directory = (env[k] for k in ("checked", "checked_stat", "private_store_directory"))
        children = Path.iterdir

        def name(path):
            return str(path.relative_to(root))

        def checked(path, cap, private=False):
            if path.parent != folder:
                return read(path, cap, private)
            raw = self.files[name(path)]
            self.assertLessEqual(len(raw), cap)
            return raw

        def info(path, cap, private):
            if path.parent != folder:
                return metadata(path, cap, private)
            return SimpleNamespace(st_dev=obs.device, st_ino=100 + list(self.files).index(name(path)),
                                   st_mode=stat.S_IFREG | 0o600, st_nlink=1, st_uid=os.getuid(),
                                   st_size=len(checked(path, cap, private)), st_mtime_ns=10, st_ctime_ns=11)

        def listing(path):
            if path == folder:
                return (root / key for key in self.files if (root / key).parent == folder)
            return children(path)

        def owner(path):
            return SimpleNamespace(st_dev=obs.device, st_ino=99) if path == folder else directory(path)

        plan = json.loads(expected[1])
        stopped = Mock(side_effect=AssertionError("late supervisor start"))
        with patch.dict(env, checked=checked, checked_stat=info, private_store_directory=owner,
                        threading=SimpleNamespace(Event=Mock(), Thread=stopped)), \
                patch.object(env["time"], "monotonic", return_value=0, create=True), \
                patch.object(Path, "iterdir", listing):
            command, run_once = reserve(python="/reviewed/python")
            mode = "owner-stores" if setup == "owner-stores" else "payer-only"
            self.assertEqual(command[5], RUNNER["EXECUTION_MODES"][mode])
            self.assertEqual(len(list(listing(folder))), 57 if mode == "owner-stores" else 16)
            selection = self.files[name(folder / "selection.private.json")]
            self.assertEqual(json.loads(selection)["manifestPin"], pin(expected[2]))
            self.assertEqual(command[7], pin(selection)["sha256"])
            with self.assertRaises(ValueError):
                reserve(python="/reviewed/python")
            obs.now = int(plan["fundingStartWindowMs"]["closesBefore"])
            with self.assertRaisesRegex(ValueError, "MANAGED_STORE_START_WINDOW"):
                run_once(timeout=10)
            with self.assertRaises(ValueError):
                run_once(timeout=10)
            stopped.assert_not_called()

    def test_planned_clean_purchase_refuses_drift_before_task_acquisition(self):
        no_host = Mock(side_effect=AssertionError("host access during message review"))
        with self.installed_task() as obs, patch.dict(
                CANDIDATE["RUNNER"], prepare_host_inputs=no_host, private_store_directory=no_host,
                binary_pin=no_host, check_installed_packages=no_host, spending_available_bytes=no_host):
            raw, options, *_ = self.planned_clean_case()
            reordered = CANDIDATE["service_workload"](options["workload"])
            reordered[0], reordered[1] = reordered[1], reordered[0]
            services = options["service_responses"].copy()
            services[b"different"] = services.pop(next(iter(services)))
            for change, failure in (
                (dict(workload=dict(originals=reordered)), "MESSAGES_REVIEW"),
                (dict(batch_size=34), "MESSAGES_REVIEW"),
                (dict(valid_until=74), "MESSAGES_REVIEW"),
                (dict(service_responses=services), "PLANNED_SERVICES"),
                (dict(observer_responses={b"different": bytes(64)}), "PLANNED_OBSERVER"),
            ):
                with self.subTest(change=list(change)), self.assertRaises(ValueError):
                    GENERATOR["prepare_planned_clean_fixtures"](raw, **dict(options, **change))
                self.assertEqual(obs.stages[-1], failure)
            options["review_observer"].assert_not_called()
            self.assertFalse(obs.packages)
            self.assertNotIn("FIXTURE_TASK", obs.stages)
            self.task.write.assert_not_called()
            no_host.assert_not_called()

    def test_planned_clean_purchase_refuses_reordered_channel_before_releasing_responses(self):
        with self.installed_task(), ExitStack() as registration:
            raw, options, host, _, channel, *_ = self.planned_clean_case()
            stage = GENERATOR["prepare_planned_clean_fixtures"](raw, **options)
            registration.enter_context(self.fresh_layout())
            export = CANDIDATE["prepare_channel_messages"]

            def reordered(*args, **kwargs):
                services, observer = export(*args, **kwargs)
                first = json.loads(services[0])
                rows = first["messages"]
                rows[0], rows[1] = rows[1], rows[0]
                return (encode(first), *services[1:]), observer

            def review_channel(actual, line):
                self.assertEqual(line, channel)
                registration.close()
                return pin(channel)["sha256"]

            host.update(review_channel=review_channel, review_staging=Mock(side_effect=AssertionError))
            with patch.dict(CANDIDATE, prepare_channel_messages=reordered), self.assertRaises(ValueError):
                stage(self.task, **host)
            self.assertEqual(self.observed.stages[-1], "PLANNED_SERVICES")
            options["review_observer"].assert_not_called()
            host["review_staging"].assert_not_called()
            self.task.write.assert_not_called()
            with self.assertRaises(ValueError):
                stage(None, **host)

    def test_fixture_generator_matches_reordered_message_responses_to_every_staged_original(self):
        with self.installed_task() as obs, ExitStack() as reads:
            reference_input, args, request = self.message_inputs()
            original, returned, purchase, lookup, message = self.fixture_purchase_inputs(reference_input)
            fields = json.loads(returned)
            block = fields["accountBlock"]
            prepared, plan = GENERATOR["prepare_fixture_funding"](
                original, selection_sha256=purchase["selection_sha256"],
                block_responses={bytes.fromhex(block["hash"]): b64decode(block["signature"])},
                review_unsigned=Mock(return_value=fields["unsignedBlockPin"]["sha256"]),
                review_block_return=Mock(return_value=purchase["block_return_sha256"]))
            self.assertEqual(prepared, returned)
            self.assertEqual(pin(plan)["sha256"], purchase["commit_plan_sha256"])
            lookup_reader = Mock(return_value=(bytes(32), {message: bytes(64)}))
            observed, material = reference_input.split(b"\n", 2)[:2]

            def review_lookup(line, query):
                self.assertEqual((line, query), (material + b"\n", lookup))
                lookup_reader.assert_not_called()
                # A later change to the caller's objects cannot relabel these observations.
                purchase["observations"]["inclusion"].clear()
                return args["material_sha256"], json.loads(observed)["lookupSha256"]

            line, selected = GENERATOR["prepare_fixture_purchase"](
                original, prepared, **purchase, review_lookup=review_lookup, read_lookup=lookup_reader)
            lookup_reader.assert_called_once_with(message)
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()
            raw = line + selected + original
            self.assertEqual(raw, reference_input)
            args["workload"] = dict(originals=[
                dict(requestId=f"job.{i:02d}", maxCostUnits=i + 1) for i in reversed(range(100))])
            projection = json.loads(GENERATOR["prepare_fixture_messages"](
                io.BytesIO(raw), **self.message_plan_options(args)))
            keys = [b64decode(item["messageBase64"]) for batch in projection["serviceBatches"] for item in batch]
            retained = {keys[i]: bytes([i]) * 64 for i in reversed(range(100))}
            responses = {b64decode(projection["observer"]["messageBase64"]): bytes(range(192, 256))}
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()
            request = encode(dict(json.loads(request), workload=args["workload"]))
            channel, messages, observer, _, _, reference, expected, _ = self.retained_channel_case(request)
            review_observer = Mock(return_value=pin(observer)["sha256"])
            reader = Mock(wraps=GENERATOR["retained_message_reader"](service_responses=retained,
                observer_responses=responses, review_observer=review_observer))

            def review_staging(selection, staging):
                self.task.write.assert_not_called()
                self.assertEqual((selection, staging), tuple(expected[:2]))
                obs.now = int(json.loads(staging)["fundingStartWindowMs"]["opensAt"])
                reads.enter_context(self.staged_files(obs))
                return pin(expected[1])["sha256"]

            _, result = GENERATOR["generate_clean_fixtures"](
                self.task, io.BytesIO(raw), **args, review_channel=Mock(return_value=pin(channel)["sha256"]),
                read_signatures=reader, review_staging=review_staging)
            reader.assert_called_once_with(messages, observer)
            review_observer.assert_called_once_with(observer)
            self.assertEqual((len(retained), len(self.files), result["applicationProgramsExecuted"]), (100, 18, 0))
            self.assertEqual(self.files["manifest.private.json"], expected[2])
            commands = list(map(json.loads, self.files["run-commands.jsonl"].splitlines()))
            calls = [c["input"] for c in commands if c["operation"] == "submitService"]
            self.assertEqual([c["authorizationHeader"] for c in calls], reference)
            self.assertEqual([c["input"] for c in commands if c["operation"] == "replayService"], calls[:1])

    def retained_owner_inputs(self, case=None):
        raw, stage, request = case or self.message_inputs()
        original, returned, purchase, lookup, message = self.fixture_purchase_inputs(raw)
        fields = json.loads(returned)
        block = fields["accountBlock"]
        prepare = dict(
            selection_sha256=stage.pop("selection_sha256"), mark_stage=stage.pop("mark_stage"),
            request_id=purchase["request_id"], observations=purchase["observations"],
            block_responses={bytes.fromhex(block["hash"]): b64decode(block["signature"])},
            lookup_public_key=bytes(32), lookup_responses={message: bytes(64)},
            review_unsigned=Mock(return_value=fields["unsignedBlockPin"]["sha256"]),
            review_block_return=Mock(return_value=purchase["block_return_sha256"]),
            review_commit_plan=Mock(return_value=purchase["commit_plan_sha256"]),
            review_lookup=Mock(return_value=(stage.pop("material_sha256"), pin(lookup)["sha256"])),
            review_observations=Mock(return_value=stage.pop("observations_sha256")))
        return original, prepare, stage, request

    def flow_inputs(self, case=None):
        original, inputs, options, request = self.retained_owner_inputs(case)
        block = inputs.pop("block_responses")
        lookup = inputs.pop("lookup_responses")
        key = inputs.pop("lookup_public_key")

        def messages(originals, observer):
            # No table exists before this call. Distinct inert values expose
            # order errors, including at the last, single-item batch.
            services = {originals[i]: bytes([i]) * 64 for i in reversed(range(len(originals)))}
            return services, {observer: bytes(range(192, 256))}

        inputs.update(read_block=Mock(return_value=block), read_lookup=Mock(return_value=(key, lookup)),
                      read_messages=Mock(side_effect=messages), review_observer=Mock())
        return original, inputs, options, request

    def before_task_pair(self, *, schedule=False):
        raw, args, request = self.message_inputs()
        plan = GENERATOR["prepare_fixture_messages"](io.BytesIO(raw), **self.message_plan_options(args))
        original, inputs, options, _ = self.flow_inputs((raw, args, request))
        observations = inputs.pop("observations")
        spec = dict(version=1, observations=observations, requestId=inputs.pop("request_id"),
                    workload=options["workload"], batchSize=options["batch_size"], profileLimits=options["profile_limits"],
                    bootstrapMs=options["bootstrap_ms"], totalMs=options["total_ms"],
                    reservedBytes=options["reserved_bytes"], maxDatabaseBytes=options["max_database_bytes"])
        if schedule:
            position = observations.pop("inclusion")
            del position["transactionHash"]
            observations["inclusionPosition"] = position
            spec.update(firstStartMs=15000, lastStartMs=74499)
        else:
            spec.update(issuedAt=options["issued_at"], validUntil=options["valid_until"])
        status, pair = prepare_fresh_cli(encode(dict(options=spec, selection=json.loads(original))), schedule=schedule)
        self.assertEqual(status, 0)
        line, selection = pair.split(b"\n", 1)
        self.assertEqual(selection, original)
        del inputs["read_messages"]
        inputs.update(inputs_sha256=pin(line + b"\n")["sha256"], source_pins_sha256=options["source_pins_sha256"],
                      review_messages=Mock(return_value=pin(plan)["sha256"]), read_service_batch=Mock(),
                      read_observer=Mock())
        host = {key: options[key] for key in ("node_path", "runtime_pin", "parts")}
        return pair, inputs, host, request, plan

    def test_public_template_reaches_all_v11_files_and_first_request_replay_on_memory_ports(self):
        self.stage_public_template(public_template_inputs())

    def test_public_template_custom_ports_reach_rpc_funding_service_replay_and_recovery(self):
        ports = dict(https=30443, buyerRpc=30444, providerRpc=30445)
        self.stage_public_template(dict(public_template_inputs(), version=2, ports=ports))
        buyer = json.loads(self.files["run-profile.json"])
        provider = json.loads(self.files["provider-profile.json"])
        rpc = json.loads(self.files["rpc-fixture.json"])
        recovery = json.loads(self.files["recovery-profile.json"])
        self.assertEqual((buyer["loopbackRead"]["port"], rpc["buyerPort"]), (30444, 30444))
        self.assertEqual((provider["chain"]["rpcUrl"], rpc["providerPort"]), ("ws://127.0.0.1:30445/", 30445))
        self.assertEqual(provider["transport"]["bind"]["port"], 30443)
        origin = "https://127.0.0.1:30443"
        funding = origin + "/funding"
        service = origin + "/service-credit/v1/execute"
        self.assertEqual(provider["funding"]["resourceUrl"], funding)
        self.assertEqual(buyer["configuration"]["storeOptions"]["resourceUrl"], funding)
        self.assertEqual(recovery["payerOptions"]["fundingResourceUrl"], funding)
        self.assertEqual(recovery["payerOptions"]["custodyPolicy"]["serviceResourceUrl"], service)
        commands = map(json.loads, self.files["run-commands.jsonl"].splitlines())
        self.assertEqual([c["input"]["serviceResourceUrl"] for c in commands
                          if c["operation"] in ("submitService", "replayService")], [service] * 101)

    def test_public_limits_reach_all_managed_profiles_manifest_and_readback(self):
        report = self.stage_public_template(public_limits_inputs())
        buyer = json.loads(self.files["run-profile.json"])
        signer = json.loads(self.files["signer-profile.json"])
        policy = dict(expectedDevice="123", reservedBytes="8388608", maxDatabaseBytes=2097152)
        for profile in (buyer, signer):
            self.assertEqual(profile["spendingFile"]["filePolicy"], policy)
        config = buyer["configuration"]
        self.assertEqual((config["fundingOptions"]["deadlineMs"], config["serviceOptions"]["deadlineMs"]),
                         (2500, 2000))
        recovery = json.loads(self.files["recovery-profile.json"])
        journal = json.loads(self.files["provider-journal-profile.json"])
        self.assertEqual((recovery["payerOptions"]["deadlineMs"], journal["operationBudgetMs"]), (3000, 1800))
        manifest = json.loads(self.files["manifest.private.json"])
        self.assertEqual((manifest["bootstrapMs"], manifest["totalMs"]), (7500, 60000))
        self.assertEqual(report["spendingRequiredFreeBytes"], str(10 * 1024**3 + 8388608 + 2 * 2097152 + 65536))
        self.assertEqual(report["startupDeadlineAllowanceMs"], 60000 - 2500 - 1050 - 1002)
        self.assertEqual(report["fundingStartWindowMs"]["closesIn"], "62500")
        self.assertEqual((report["buyerCommandFrames"], report["buyerReplyFrames"]), (106, 105))

    def test_public_limits_preserve_the_confirmation_sequence_in_the_rpc_transcript(self):
        self.stage_public_template(public_confirmation_inputs())
        rows = json.loads(self.files["rpc-fixture.json"])["transcript"]["/"]
        self.assertEqual(rows[-4]["method"], "ledger.publishRawTransaction")
        self.assertEqual([r["method"] for r in rows[-3:]], ["ledger.getAccountBlockByHash"] * 3)
        missing, pending, confirmed = [r["result"] for r in rows[-3:]]
        self.assertIsNone(missing)
        self.assertIsNotNone(confirmed["confirmationDetail"])
        self.assertEqual(pending, dict(confirmed, confirmationDetail=None))
        limits = json.loads(self.files["provider-profile.json"])["transport"]["limits"]
        self.assertEqual((limits["requestResponseDeadlineMs"], limits["idleSocketDeadlineMs"],
                          limits["closeGraceMs"]), (2300, 2400, 3000))

    def stage_public_template(self, inputs):
        status, document = public_template_cli(encode(inputs))
        self.assertEqual(status, 0)
        status, pair = prepare_fresh_cli(document)
        self.assertEqual(status, 0)
        if inputs["version"] == 2:
            status, rehearsed = public_template_cli(encode(inputs), rehearse=True)
            self.assertEqual((status, rehearsed), (0, pair))
            pair = rehearsed
        line, selection = pair.split(b"\n", 1)
        source = self.template["sourcePinsSha256"]
        capability = urlsafe_b64decode(inputs["capabilityPublicKey"] + "=")
        received = []

        def table(messages):
            received.extend(messages)
            return dict.fromkeys(messages, bytes(64))

        def digest(value):
            return pin(value)["sha256"]

        with self.installed_task() as obs, ExitStack() as registration, ExitStack() as reads:
            # Simulate review callbacks only for the inert fixture. Collect
            # before the window opens and stage at the chosen start.
            stage = GENERATOR["prepare_clean_from_fresh_inputs"](
                io.BytesIO(pair), inputs_sha256=digest(line + b"\n"), selection_sha256=digest(selection),
                source_pins_sha256=source, read_block=lambda message: table([message]),
                read_lookup=lambda message: (capability, table([message])), read_service_batch=table,
                read_observer=lambda message: table([message]), review_unsigned=digest, review_block_return=digest,
                review_commit_plan=digest, review_lookup=lambda material, lookup: (digest(material), digest(lookup)),
                review_observations=digest, review_messages=digest, review_observer=digest)
            self.assertEqual((len(received), len(set(received))), (103, 103))
            registration.enter_context(self.fresh_layout())

            def channel(_, line):
                registration.close()
                return digest(line)

            def staging(_, line):
                window = json.loads(line)["fundingStartWindowMs"]
                self.assertLessEqual(int(window["opensAt"]), inputs["firstStartMs"])
                self.assertGreater(int(window["closesBefore"]), inputs["lastStartMs"])
                obs.now = inputs["firstStartMs"]
                reads.enter_context(self.staged_files(obs))
                return digest(line)

            receipt, report = stage(self.task, node_path=self.channel_args["node_path"],
                                    runtime_pin=obs.runtime, parts=self.parts,
                                    review_channel=channel, review_staging=staging)
        self.assertEqual((receipt["files"], len(self.files), report["manifestVersion"],
                          report["applicationProgramsExecuted"], len(received)), (18, 18, 11, 0, 103))
        buyer = json.loads(self.files["run-profile.json"])
        self.assertEqual(buyer["publicCaPem"], inputs["publicCaPem"])
        self.assertEqual(buyer["configuration"]["fundingOptions"]["expectedAddress"], inputs["payerAddress"])
        commands = list(map(json.loads, self.files["run-commands.jsonl"].splitlines()))
        original = [row["input"] for row in commands if row["operation"] == "submitService"]
        self.assertEqual(len(original), 100)
        self.assertEqual([row["input"] for row in commands if row["operation"] == "replayService"], original[:1])
        return report

    def public_owner(self, obs, raw, callback):
        generate = runpy.run_path(str(HERE / "prepare-fresh-inputs.py"))["generate_public_clean_fixtures"]
        # Use the very same generator whose host, package and task ports are simulated here.
        generate.__globals__["GENERATOR"] = GENERATOR
        options = dict(public_sha256=pin(raw)["sha256"], inputs_sha256="0" * 64, selection_sha256="0" * 64,
                       node_path=self.channel_args["node_path"], runtime_pin=obs.runtime, parts=self.parts,
                       source_pins_sha256=self.template["sourcePinsSha256"], mark_stage=obs.stages.append)
        options.update(dict.fromkeys((
            "read_block", "read_capability_batch", "read_observer", "review_unsigned", "review_block_return",
            "review_commit_plan", "review_lookup", "review_observations", "review_channel", "review_observer",
            "review_staging"), callback))
        return generate, options

    def test_public_owner_reproduces_every_precollected_byte_on_the_checked_host(self):
        self.check_public_owner(public_confirmation_inputs(), [1] + [13] * 7 + [9])

    def test_public_owner_binds_payer_only_to_the_rehearsed_manifest_without_exchange(self):
        self.check_public_owner(dict(public_limits_inputs(), batchSize=25), [1, 25, 25, 25, 25], setup="payer-only")

    def check_public_owner(self, inputs, expected_groups, setup=None):
        self.stage_public_template(inputs)
        previous, self.files = self.files, {}
        self.task.write.reset_mock()
        raw = encode(inputs)
        status, pair = public_template_cli(raw, rehearse=True)
        self.assertEqual(status, 0)
        line, selection = pair.splitlines(keepends=True)
        received, groups, reviewed = [], [], []

        def digest(value):
            return pin(value)["sha256"]

        with self.installed_task() as obs, ExitStack() as registration, ExitStack() as reads:
            generate, options = self.public_owner(obs, raw, digest)
            unused = Mock(side_effect=AssertionError("unexpected execution or promotion"))
            if setup:
                self.task.run = self.task.record = self.task.preserve = unused
                self.task.store = SimpleNamespace(object=unused)
            registration.enter_context(self.fresh_layout())

            def table(messages):
                self.assertGreaterEqual(len(obs.packages), 404)
                received.extend(messages)
                return dict.fromkeys(messages, bytes(64))

            def batch(messages):
                self.assertIsInstance(messages, tuple)
                groups.append(len(messages))
                return table(messages)

            def channel(_, line):
                self.assertEqual(len(received), 2)
                registration.close()
                return digest(line)

            def staging(selected, line):
                reviewed.extend((selected, line, previous["manifest.private.json"]))
                obs.now = inputs["firstStartMs"]
                reads.enter_context(self.staged_files(obs))
                return digest(line)

            options.update(inputs_sha256=digest(line), selection_sha256=digest(selection),
                           read_block=lambda message: table([message]), read_capability_batch=batch,
                           read_observer=lambda message: table([message]), review_channel=channel,
                           review_lookup=lambda material, lookup: (digest(material), digest(lookup)),
                           review_staging=staging)
            receipt, report, *handoff = generate(self.task, io.BytesIO(raw), **options, prepare_stores=setup)
            self.assertEqual(self.files, previous)
            if setup:
                reserve, = handoff
                self.check_managed_reservation(obs, setup, reserve, reviewed)
                unused.assert_not_called()
            else:
                self.assertEqual(handoff, [])
        self.assertEqual(groups, expected_groups)
        self.assertEqual((len(received), len(set(received))), (103, 103))
        self.assertEqual((receipt["files"], report["manifestVersion"], report["applicationProgramsExecuted"]),
                         (18, 11, 0))

    def test_public_owner_refuses_unsupported_reservations_before_reading_the_stream(self):
        stopped = Mock(side_effect=AssertionError("unexpected input, review, response or write"))
        with self.installed_task() as obs:
            generate, options = self.public_owner(obs, b"", stopped)
            self.task.run = self.task.record = self.task.preserve = stopped
            self.task.store = SimpleNamespace(object=stopped)
            for mode, check, stage in (("owner-stores", None, "STORE_OWNER"),
                                       ("payer-only", "preflight", "CHECK_SELECTION")):
                with self.assertRaises(ValueError):
                    generate(self.task, SimpleNamespace(read=stopped), **options, prepare_stores=mode, staged_check=check)
                self.assertEqual(obs.stages[-1], stage)
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()
            stopped.assert_not_called()

    def test_public_owner_checks_all_three_pins_and_host_before_any_response(self):
        raw = encode(public_limits_inputs())
        status, pair = public_template_cli(raw)
        self.assertEqual(status, 0)
        status, pair = prepare_fresh_cli(pair)
        self.assertEqual(status, 0)
        line, selection = pair.splitlines(keepends=True)
        stopped = Mock(side_effect=AssertionError("unexpected review or response"))
        with self.installed_task() as obs, self.fresh_layout():
            generate, options = self.public_owner(obs, raw, stopped)
            options.update(inputs_sha256=pin(line)["sha256"], selection_sha256=pin(selection)["sha256"])
            for key, stage in (("public_sha256", "PUBLIC_INPUTS"), ("inputs_sha256", "FRESH_INPUTS"),
                               ("selection_sha256", "SELECTION")):
                with self.assertRaises(ValueError):
                    generate(self.task, io.BytesIO(raw), **{**options, key: "0" * 64})
                self.assertEqual(obs.stages[-1], stage)
                self.assertFalse(obs.packages)
            obs.missing = 1
            with self.assertRaises(FileNotFoundError):
                generate(self.task, io.BytesIO(raw), **options)
            self.assertEqual(obs.stages[-1], "PACKAGE_001_MISSING")
            self.task.write.assert_not_called()
            stopped.assert_not_called()

    def test_before_task_pair_collects_scheduled_batches_and_reproduces_v11_without_an_earlier_task(self):
        self.check_scheduled_pair()

    def test_generated_payer_setup_reserves_without_journal_exchange(self):
        self.check_scheduled_pair("payer-only")

    def test_generated_journal_setup_reserves_without_journal_exchange(self):
        self.check_scheduled_pair("journal-setup")

    def test_generated_full_store_reservation_preserves_the_selected_manifest(self):
        self.check_scheduled_pair("owner-stores")

    def check_scheduled_pair(self, setup=None):
        with self.installed_task() as obs:
            pair, inputs, host, request, plan = self.before_task_pair(schedule=True)
            channel, messages, observer, table, response, _, expected, _ = self.retained_channel_case(request)
            buffer = {}

            def read_batch(group):
                inputs["review_messages"].assert_called_once_with(plan)
                buffer.clear()
                buffer.update((message, table[message]) for message in reversed(group))
                return buffer

            inputs["read_service_batch"].side_effect = read_batch
            inputs["read_observer"].return_value = response
            inputs["review_observer"].return_value = pin(observer)["sha256"]
            no_host = Mock(side_effect=AssertionError("host read before task acquisition"))
            with patch.dict(CANDIDATE["RUNNER"], private_store_directory=no_host, binary_pin=no_host,
                            check_installed_packages=no_host, spending_available_bytes=no_host):
                stage = GENERATOR["prepare_clean_from_fresh_inputs"](io.BytesIO(pair), **inputs)
            no_host.assert_not_called()
            self.assertNotIn("FIXTURE_TASK", obs.stages)
            self.assertEqual([call.args[0] for call in inputs["read_service_batch"].call_args_list],
                             [messages[i:i+33] for i in range(0, 100, 33)])
            inputs["read_observer"].assert_called_once_with(*response)
            inputs["review_observer"].assert_not_called()
            buffer.clear()
            response.clear()
            self.check_planned_stage(obs, stage, host, request, channel, observer, inputs["review_observer"], expected,
                                     setup=setup)
            for name, callback in inputs.items():
                if name.startswith(("read_", "review_")):
                    self.assertEqual(callback.call_count, 4 if name == "read_service_batch" else 1, name)

    def test_before_task_refusal_binds_both_reviews_before_collecting_any_response(self):
        prepare = GENERATOR["prepare_handoff_refusal_from_fresh_inputs"]
        with self.installed_task() as obs:
            pair, inputs, *_ = self.before_task_pair()
            reviews = dict(review_reference=Mock(), review_handoff_refusal=Mock())
            for name in reviews:
                stream = io.BytesIO(pair)
                with self.assertRaises(ValueError):
                    prepare(stream, **inputs, **dict(reviews, **{name: None}))
                with self.assertRaises(TypeError):
                    GENERATOR["prepare_clean_from_fresh_inputs"](stream, **inputs, **{name: reviews[name]})
                self.assertEqual(stream.tell(), 0)
            self.assertFalse(obs.packages)
            inputs["read_block"].assert_not_called()
            inputs["review_unsigned"].assert_not_called()
            self.task.write.assert_not_called()

    def test_before_task_refusal_reads_back_only_v12_with_all_reference_files(self):
        self.check_before_task_refusal(reject=False)

    def test_before_task_refusal_binds_the_offer_check_to_v12_without_stores(self):
        self.check_before_task_refusal(reject=False, staged_check="offer-refusal")

    def test_before_task_refusal_consumes_the_call_on_wrong_selector_without_writing_fixtures(self):
        self.check_before_task_refusal(reject=True)

    def check_before_task_refusal(self, *, reject, staged_check=None):
        with self.installed_task() as obs, ExitStack() as registration, ExitStack() as reads:
            pair, inputs, host, request, plan = self.before_task_pair(schedule=not reject)
            channel, messages, observer, table, response, _, clean, material = self.retained_channel_case(request)
            expected = self.channel_cli(channel, material, request, refusal=True)
            decision = json.loads(expected[1])
            self.assertEqual(decision["referenceManifestPin"], pin(clean[2]))
            inputs["read_service_batch"].side_effect = lambda batch: {msg: table[msg] for msg in reversed(batch)}
            inputs["read_observer"].return_value = response
            inputs["review_observer"].return_value = pin(observer)["sha256"]
            reviews = []

            def reference(manifest):
                inputs["review_observer"].assert_called_once_with(observer)
                self.assertEqual(manifest, clean[2])
                reviews.append("reference")
                return pin(clean[2])["sha256"]

            def selector(raw):
                self.assertEqual(raw, encode(decision["handoffRefusal"])[:-1])
                self.task.write.assert_not_called()
                reviews.append("selector")
                return pin(raw + b"\n")["sha256"] if reject else decision["handoffRefusalSha256"]

            stage = GENERATOR["prepare_handoff_refusal_from_fresh_inputs"](
                io.BytesIO(pair), **inputs, review_reference=reference, review_handoff_refusal=selector)
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()
            self.assertEqual(reviews, [])
            inputs["review_messages"].assert_called_once_with(plan)
            inputs["review_observer"].assert_not_called()
            self.assertEqual([call.args[0] for call in inputs["read_service_batch"].call_args_list],
                             [messages[i:i+33] for i in range(0, 100, 33)])
            inputs["read_observer"].assert_called_once_with(*response)
            response.clear()
            table.clear()
            registration.enter_context(self.fresh_layout())

            def check_channel(actual, line):
                self.assertEqual((actual, line), (request, channel))
                registration.close()
                reviews.append("channel")
                return pin(channel)["sha256"]

            def check_staging(selection, line):
                self.assertEqual((selection, line), tuple(expected[:2]))
                reviews.append("staging")
                obs.now = int(decision["fundingStartWindowMs"]["opensAt"])
                reads.enter_context(self.staged_files(obs))
                return pin(expected[1])["sha256"]

            run = partial(stage, self.task, **host, review_channel=check_channel, review_staging=check_staging,
                          staged_check=staged_check)
            if reject:
                with self.assertRaises(ValueError):
                    run()
                self.task.write.assert_not_called()
            else:
                receipt, report, *handoff = run()
                self.check_staged_refusal(expected, receipt, report)
                if staged_check:
                    self.check_staged_command(obs, staged_check, expected, handoff)
                else:
                    self.assertEqual(handoff, [])
                self.assertEqual(self.files["manifest.private.json"], expected[2])
                self.assertEqual((receipt["files"], len(self.files), report["applicationProgramsExecuted"]), (18, 18, 0))
                self.assertEqual(json.loads(clean[2])["fixturePins"],
                                 {key: pin(self.files[name]) for key, name in RUNNER["FILES"].items()})
            with self.assertRaises(ValueError):
                run()
            self.assertEqual(reviews, ["channel", "reference", "staging", "selector"])
            for name, callback in inputs.items():
                if name.startswith(("read_", "review_")):
                    self.assertEqual(callback.call_count, 4 if name == "read_service_batch" else 1, name)

    def test_before_task_pair_requires_both_pins_source_and_readers_before_collecting_a_block(self):
        with self.installed_task() as obs:
            pair, inputs, *_ = self.before_task_pair()
            for change in (dict(selection_sha256="f" * 64), dict(inputs_sha256="f" * 64),
                           dict(source_pins_sha256="f" * 64), dict(read_observer=None), dict(review_messages=None)):
                with self.subTest(change=list(change)), self.assertRaises(ValueError):
                    GENERATOR["prepare_clean_from_fresh_inputs"](io.BytesIO(pair), **dict(inputs, **change))
            inputs["review_unsigned"].assert_not_called()
            inputs["read_block"].assert_not_called()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_before_task_pair_rejects_expiry_and_age_cutoffs_before_the_first_review(self):
        with self.installed_task() as obs:
            pair, inputs, *_ = self.before_task_pair()
            line, selection = pair.split(b"\n", 1)
            # With a later expiry, the inclusive last age second (15 + 60)
            # determines the cutoff. Reserve the 500 ms funding budget in both.
            for until, cutoff in ((75, 74500), (300, 75500)):
                with self.subTest(until=until):
                    spec = encode(dict(json.loads(line), validUntil=until))
                    obs.now = cutoff
                    options = dict(inputs, inputs_sha256=pin(spec)["sha256"])
                    with self.assertRaises(ValueError):
                        GENERATOR["prepare_clean_from_fresh_inputs"](io.BytesIO(spec + selection), **options)
                    self.assertEqual(obs.stages[-1], "FUNDING_WINDOW")
            inputs["review_unsigned"].assert_not_called()
            inputs["read_block"].assert_not_called()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_before_task_pair_rechecks_the_cutoff_around_funding_readers_and_after_review(self):
        with self.installed_task() as obs:
            pair, inputs, *_ = self.before_task_pair(schedule=True)
            for step, calls in (("review_unsigned", (0, 0)), ("read_block", (1, 0)),
                                ("review_lookup", (1, 0)), ("read_lookup", (1, 1)),
                                ("review_messages", (1, 1))):
                with self.subTest(step=step):
                    obs.now = 74499
                    for name, port in inputs.items():
                        if name.startswith(("read_", "review_")):
                            port.reset_mock(side_effect=True)

                    def expire(*_):
                        obs.now = 74500
                        return inputs[step].return_value

                    inputs[step].side_effect = expire
                    with self.assertRaises(ValueError):
                        GENERATOR["prepare_clean_from_fresh_inputs"](io.BytesIO(pair), **inputs)
                    self.assertEqual(obs.stages[-1], "FUNDING_WINDOW")
                    inputs[step].assert_called_once()
                    self.assertEqual((inputs["read_block"].call_count, inputs["read_lookup"].call_count), calls)
                    if step == "read_block":
                        inputs["review_block_return"].assert_not_called()
                    if step == "read_lookup":
                        inputs["review_observations"].assert_not_called()
                    inputs["read_service_batch"].assert_not_called()
                    inputs["read_observer"].assert_not_called()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_before_task_pair_rechecks_time_after_recording_each_response_stage(self):
        with self.installed_task() as obs:
            pair, inputs, *_ = self.before_task_pair(schedule=True)
            names = ("read_block", "read_lookup", "read_service_batch", "read_observer")
            inputs["read_service_batch"].side_effect = lambda group: dict.fromkeys(group, bytes(64))
            inputs["read_observer"].side_effect = lambda message: {message: bytes(64)}

            def record(stage):
                if stage == stop and obs.stages[-1:] == ["FUNDING_WINDOW"]:
                    obs.now = 74500
                obs.stages.append(stage)

            inputs["mark_stage"] = record
            for stop, expected in (("BLOCK_RESPONSE", (0, 0, 0, 0)), ("LOOKUP_RESPONSE", (1, 0, 0, 0)),
                                   ("SERVICE_RESPONSES_002", (1, 1, 1, 0)), ("OBSERVER_RESPONSE", (1, 1, 4, 0))):
                with self.subTest(stop=stop):
                    obs.now = 74499
                    obs.stages.clear()
                    for name in names:
                        inputs[name].reset_mock()
                    with self.assertRaises(ValueError):
                        GENERATOR["prepare_clean_from_fresh_inputs"](io.BytesIO(pair), **inputs)
                    self.assertEqual(tuple(inputs[name].call_count for name in names), expected)
                    self.assertEqual(obs.stages[-2:], [stop, "FUNDING_WINDOW"])
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_before_task_pair_rejects_a_reversed_clock_on_transfer_without_reusing_responses(self):
        with self.installed_task() as obs:
            pair, inputs, host, *_ = self.before_task_pair(schedule=True)
            obs.now = 17001
            inputs["read_service_batch"].side_effect = lambda group: dict.fromkeys(group, bytes(64))
            inputs["read_observer"].side_effect = lambda message: {message: bytes(64)}
            stage = GENERATOR["prepare_clean_from_fresh_inputs"](io.BytesIO(pair), **inputs)
            obs.now -= 1
            stopped = Mock(side_effect=AssertionError("unexpected review"))
            for attempt in range(2):
                with self.assertRaises(ValueError):
                    stage(self.task, **host, review_channel=stopped, review_staging=stopped)
                if attempt == 0:
                    self.assertEqual(obs.stages[-1], "FUNDING_WINDOW")
                    obs.now += 2
            self.assertEqual(inputs["read_service_batch"].call_count, 4)
            inputs["read_observer"].assert_called_once()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()
            stopped.assert_not_called()

    def test_before_task_pair_stops_between_batches_and_after_the_final_response(self):
        with self.installed_task() as obs:
            pair, inputs, *_ = self.before_task_pair(schedule=True)
            calls = []

            def collect(group):
                calls.append(len(group))
                if len(calls) == expire_at:
                    obs.now = 74500
                return dict.fromkeys(group, bytes(64))

            inputs["read_service_batch"].side_effect = collect
            inputs["read_observer"].side_effect = lambda message: collect([message])
            for expire_at in (1, 4, 5, None):
                with self.subTest(expire_at=expire_at):
                    obs.now = 74499
                    calls.clear()
                    if expire_at is None:
                        stage = GENERATOR["prepare_clean_from_fresh_inputs"](io.BytesIO(pair), **inputs)
                        self.assertTrue(callable(stage))
                    else:
                        with self.assertRaises(ValueError):
                            GENERATOR["prepare_clean_from_fresh_inputs"](io.BytesIO(pair), **inputs)
                        self.assertEqual(obs.stages[-1], "FUNDING_WINDOW")
                    self.assertEqual(calls, [33, 33, 33, 1, 1][:expire_at])
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_before_task_pair_stops_at_refused_review_partial_batch_or_different_observer(self):
        with self.installed_task() as obs:
            pair, inputs, _, _, plan = self.before_task_pair()
            prepare = GENERATOR["prepare_clean_from_fresh_inputs"]
            with self.assertRaises(ValueError):
                prepare(io.BytesIO(pair), **dict(inputs, review_messages=lambda _: pin(plan[:-1])["sha256"]))
            self.assertEqual(obs.stages[-1], "MESSAGES_REVIEW")
            inputs["read_service_batch"].assert_not_called()
            batches = inputs["read_service_batch"]
            batches.side_effect = lambda group: dict.fromkeys(group if batches.call_count == 1 else group[:-1], bytes(64))
            with self.assertRaises(ValueError):
                prepare(io.BytesIO(pair), **inputs)
            self.assertEqual((obs.stages[-1], batches.call_count), ("SERVICE_RESPONSES_002", 2))
            inputs["read_observer"].assert_not_called()
            batches.side_effect = lambda group: dict.fromkeys(group, bytes(64))
            inputs["read_observer"].return_value = {b"other": bytes(64)}
            with self.assertRaises(ValueError):
                prepare(io.BytesIO(pair), **inputs)
            self.assertEqual(obs.stages[-1], "OBSERVER_RESPONSE")
            inputs["review_observer"].assert_not_called()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_fixture_flow_collects_each_response_once_after_review_and_reproduces_the_independent_v11_set(self):
        self.check_fixture_flow(position_only=False)

    def test_fixture_flow_builds_the_same_v11_set_without_a_precomputed_transaction_hash(self):
        self.check_fixture_flow(position_only=True)

    def test_fresh_generation_checks_one_task_before_reviews_and_reads_back_the_independent_v11_set(self):
        self.check_fixture_flow(position_only=True, in_task=True)

    def test_fresh_handoff_reviews_the_v11_reference_and_reads_back_only_the_v12_set(self):
        self.check_fixture_flow(position_only=True, in_task=True, refusal=True)

    def test_observer_range_reproduces_the_independently_timed_v11_fixture_set(self):
        self.check_fixture_flow(position_only=True, in_task=True, plan_timing=True)

    def test_observer_range_reproduces_the_independently_timed_v12_fixture_set(self):
        self.check_fixture_flow(position_only=True, in_task=True, refusal=True, plan_timing=True)

    def test_fresh_inputs_preserve_the_selected_inclusion_and_expiry_through_v11_readback(self):
        self.check_fixture_flow(position_only=False, in_task=True, preflight=True)

    def test_fresh_inputs_preserve_the_position_and_start_range_through_v12_readback(self):
        self.check_fixture_flow(position_only=True, in_task=True, refusal=True, plan_timing=True, preflight=True)

    def test_scheduled_pair_reproduces_the_independently_timed_v11_manifest_and_files(self):
        self.check_fixture_flow(position_only=True, in_task=True, plan_timing=True, preflight=True, schedule=True)

    def test_separate_batch_readers_reproduce_all_scheduled_v11_files(self):
        self.check_fixture_flow(position_only=True, in_task=True, plan_timing=True, preflight=True, schedule=True,
                                separate=True)

    def test_separate_batch_readers_reproduce_the_v12_reference_and_refusal(self):
        self.check_fixture_flow(position_only=True, in_task=True, refusal=True, separate=True)

    def test_fresh_store_handoff_collects_once_in_the_verified_task(self):
        self.check_fixture_flow(position_only=True, in_task=True, stores=True)

    def test_fresh_store_handoff_with_scheduled_batches(self):
        self.check_fixture_flow(position_only=True, in_task=True, plan_timing=True, preflight=True, schedule=True,
                                separate=True, stores=True)

    def test_fresh_generation_defers_preflight_until_the_first_valid_millisecond(self):
        self.check_fixture_flow(position_only=True, in_task=True, separate=True, staged_check="preflight")

    def check_staged_command(self, obs, mode, expected, handoff):
        # Use the real runner up to the registration boundary. No task files or processes.
        reserve, = handoff
        self.assertFalse(hasattr(self.task, "exchange_registered"))
        self.task.run = Mock(side_effect=AssertionError("unexpected launch"))
        manifest = json.loads(expected[2])
        plan = json.loads(expected[1])
        selected = dict(version=1, manifestVersion=manifest["version"], manifestPin=pin(expected[2]),
                        sourcePinsSha256=plan["sourcePinsSha256"], runtimeBinaryPin=plan["runtimeBinaryPin"])
        if manifest["version"] == 12:
            selected.update(executionMode=RUNNER["REFUSAL_MODE"], handoffRefusalSha256=plan["handoffRefusalSha256"])
        if mode == "offer-refusal":
            pair = {role: self.files[RUNNER["FILES"][role]] for role in ("runProfile", "offerRefusalProfile")}
            selected.update(check="PUBLIC_OFFER_REFUSAL_ONLY", changedProfilePin=pin(RUNNER["offer_refusal_plan"](pair)))
        raw = encode(selected)
        digest = pin(raw)["sha256"]
        files = SimpleNamespace(root=self.task.scratch, owner=(obs.device, obs.scratch_inode), digest="b" * 64)
        register = Mock(return_value=(files, ()))
        env = GENERATOR["RUNNER"]["prepare_candidate_preflight"].__globals__
        packages = len(obs.packages)
        with patch.dict(env, _reserve_outputs=register):
            command, finish = reserve(python="/reviewed/python")
            with self.assertRaises(ValueError):
                reserve(python="/reviewed/python")
        register.assert_called_once_with(self.task, mode, raw, digest)
        self.assertEqual(len(obs.packages) - packages, 404)
        self.assertEqual(command, ["/reviewed/python", "-I", "-S", "-B", str(HERE / "api-credit-linux-acceptance.py"),
                                   RUNNER["STAGED_CHECKS"][mode], "--selection-sha256", digest,
                                   "--reservation-sha256", files.digest])
        self.assertTrue(callable(finish))
        self.task.run.assert_not_called()
        self.assertEqual(self.task.write.call_count, 18)

    def check_fixture_flow(self, *, position_only, in_task=False, refusal=False, plan_timing=False, preflight=False,
                           schedule=False, separate=False, stores=False, staged_check=None):
        with self.installed_task() as obs, ExitStack() as registration, ExitStack() as reads:
            original, inputs, options, request = self.flow_inputs()
            if plan_timing:
                self.assertEqual(options.pop("valid_until"), 75)
                options["start_range_ms"] = (15000 if schedule else 10000, 74499)
            observations = inputs["observations"]
            inclusion = observations["inclusion"]
            if position_only:
                position = dict(observations.pop("inclusion"))
                tx = position.pop("transactionHash")
                observations["inclusionPosition"] = position
                self.assertNotIn(tx.encode(), original + encode(observations))
            initial = encode(observations)
            if preflight:
                timing = (dict(zip(("firstStartMs", "lastStartMs"), options.pop("start_range_ms")))
                          if plan_timing else dict(validUntil=options.pop("valid_until")))
                line = encode(dict(version=1, observations=inputs.pop("observations"), requestId=inputs.pop("request_id"),
                    workload=options.pop("workload"), batchSize=options.pop("batch_size"),
                    profileLimits=options.pop("profile_limits"), bootstrapMs=options.pop("bootstrap_ms"),
                    totalMs=options.pop("total_ms"), issuedAt=options.pop("issued_at"),
                    reservedBytes=options.pop("reserved_bytes"), maxDatabaseBytes=options.pop("max_database_bytes"),
                    **timing))
                document = dict(options=json.loads(line), selection=json.loads(original))
                if schedule:
                    del document["options"]["issuedAt"]
                status, pair = prepare_fresh_cli(json.dumps(document, indent=2).encode(), schedule=schedule)
                self.assertEqual((status, pair), (0, line + original))
                with patch.dict(CANDIDATE, bind_fresh_task=Mock(side_effect=AssertionError)):
                    checked = GENERATOR["read_fresh_inputs"](io.BytesIO(pair),
                        inputs_sha256=pin(line)["sha256"], selection_sha256=inputs.pop("selection_sha256"))
                    CANDIDATE["bind_fresh_task"].assert_not_called()
                self.assertEqual(checked["observations"], observations)
                self.assertEqual(checked["selection"], original)
                self.assertFalse(obs.packages)
                self.task.write.assert_not_called()
                original = checked.pop("selection")
                options.update(checked)
            channel, messages, observer, table, response, headers, expected, material = self.retained_channel_case(request)
            if separate:
                del inputs["read_messages"]
                # Reuse a single mutable response buffer. Each previous batch
                # must have been copied and matched before accepting the next.
                scratch = {}

                def read_group(group):
                    scratch.clear()
                    scratch.update((message, table[message]) for message in reversed(group))
                    return scratch

                inputs.update(read_service_batch=Mock(side_effect=read_group), read_observer=Mock(return_value=response))
            if refusal:
                reference = expected[2]
                expected = self.channel_cli(channel, material, request, refusal=True)
                plan = json.loads(expected[1])
                self.assertEqual(plan["referenceManifestPin"], pin(reference))
            inputs["review_observer"].return_value = pin(observer)["sha256"]
            visits = Mock()
            for name, callback in inputs.items():
                if name.startswith(("read_", "review_")):
                    visits.attach_mock(callback, name)
            if in_task:
                def before_responses(_line):
                    self.assertEqual(len(obs.packages), 404)
                    self.assertIn("RUNTIME_MATCH", obs.stages)
                    self.assertIn("LAYOUT_CAPACITY", obs.stages)
                    self.task.write.assert_not_called()
                    return inputs["review_unsigned"].return_value

                inputs["review_unsigned"].side_effect = before_responses
            else:
                stage = GENERATOR["prepare_clean_fixture_flow"](original, **inputs)
                self.assertFalse(obs.packages)
                self.task.write.assert_not_called()
            registration.enter_context(self.fresh_layout())

            def review_channel(actual, line):
                self.assertEqual((actual, line), (request, channel))
                self.assertEqual(self.task.preserve.call_count, 3)
                registration.close()
                return pin(channel)["sha256"]

            def review_staging(selection, line):
                self.task.write.assert_not_called()
                self.assertEqual((selection, line), tuple(expected[:2]))
                obs.now = int(json.loads(line)["fundingStartWindowMs"]["opensAt"]) - int(stores or staged_check is not None)
                reads.enter_context(self.staged_files(obs))
                return pin(expected[1])["sha256"]

            visits.review_channel.side_effect = review_channel
            visits.review_staging.side_effect = review_staging
            options.update(review_channel=visits.review_channel, review_staging=visits.review_staging)
            if refusal:
                def review_reference(manifest):
                    self.task.write.assert_not_called()
                    self.assertEqual(manifest, reference)
                    self.assertEqual(json.loads(manifest)["version"], 11)
                    return pin(reference)["sha256"]

                def review_selector(selector):
                    self.task.write.assert_not_called()
                    self.assertEqual(selector, encode(plan["handoffRefusal"])[:-1])
                    return plan["handoffRefusalSha256"]

                visits.review_reference.side_effect = review_reference
                visits.review_handoff_refusal.side_effect = review_selector
                receipt, report = GENERATOR["generate_fresh_handoff_refusal_fixtures"](
                    self.task, original, **inputs, **options, review_reference=visits.review_reference,
                    review_handoff_refusal=visits.review_handoff_refusal)
                self.check_staged_refusal(expected, receipt, report)
            elif stores:
                self.task.exchange_registered = self.task.run = Mock(side_effect=AssertionError("unexpected launch"))
                owner = Mock(return_value=object())
                receipt, report, reserve = GENERATOR["generate_fresh_clean_fixtures"](
                    self.task, original, **inputs, **options, prepare_stores=owner)
                self.assertFalse(report["fundingWindowFitsAtCheck"])
                self.assertEqual(self.task.write.call_count, 18)
                owner.assert_not_called()
                obs.now += 1
                packages = len(obs.packages)
                self.assertIs(reserve(), owner.return_value)
                self.assertEqual(len(obs.packages) - packages, 404)
                with self.assertRaises(ValueError):
                    reserve()
                owner.assert_called_once_with(self.task, manifest_sha256=pin(expected[2])["sha256"])
                self.task.run.assert_not_called()
            elif staged_check:
                receipt, report, *handoff = GENERATOR["generate_fresh_clean_fixtures"](
                    self.task, original, **inputs, **options, staged_check=staged_check)
                self.assertFalse(report["fundingWindowFitsAtCheck"])
                obs.now += 1
                self.check_staged_command(obs, staged_check, expected, handoff)
            elif in_task:
                receipt, report = GENERATOR["generate_fresh_clean_fixtures"](self.task, original, **inputs, **options)
            else:
                options["provision_layout"] = True
                receipt, report = stage(self.task, **options)
                with self.assertRaises(ValueError):
                    stage(self.task, **options)
            self.assertEqual(encode(observations), initial)
            reviewed = json.loads(inputs["review_observations"].call_args.args[0])
            self.assertEqual(reviewed["inclusion"], inclusion)
            self.assertNotIn("inclusionPosition", reviewed)
            self.assertLess(obs.stages.index("OBSERVER_PLAN"), obs.stages.index("BLOCK_RESPONSE"))
            self.assertLess(obs.stages.index("PROVIDER_OBSERVATIONS"), obs.stages.index("BLOCK_RESPONSE"))
            self.assertLess(obs.stages.index("LOOKUP_TRANSPORT"), obs.stages.index("BLOCK_RESPONSE"))
            self.assertEqual([call[0] for call in visits.mock_calls], [
                "review_unsigned", "read_block", "review_block_return", "review_commit_plan",
                "review_lookup", "read_lookup", "review_observations",
                "review_channel", "review_observer",
                *(["read_service_batch"] * 4 + ["read_observer"] if separate else ["read_messages"]),
                *(["review_reference"] if refusal else []), "review_staging",
                *(["review_handoff_refusal"] if refusal else [])])
            inputs["read_block"].assert_called_once_with(*inputs["read_block"].return_value)
            inputs["read_lookup"].assert_called_once_with(*inputs["read_lookup"].return_value[1])
            inputs["review_observer"].assert_called_once_with(observer)
            if separate:
                groups = inputs["read_service_batch"].call_args_list
                self.assertEqual([call.args for call in groups], [(messages[i:i+33],) for i in range(0, 100, 33)])
                inputs["read_observer"].assert_called_once_with(*response)
            else:
                inputs["read_messages"].assert_called_once_with(messages, *response)
            self.assertEqual((receipt["files"], len(self.files), report["manifestVersion"],
                              report["applicationProgramsExecuted"]), (18, 18, 12 if refusal else 11, 0))
            self.assertEqual(self.files["manifest.private.json"], expected[2])
            commands = list(map(json.loads, self.files["run-commands.jsonl"].splitlines()))
            calls = [row["input"] for row in commands if row["operation"] == "submitService"]
            self.assertEqual([item["authorizationHeader"] for item in calls], headers)
            self.assertEqual([row["input"] for row in commands if row["operation"] == "replayService"], calls[:1])

    def test_staged_checks_exclude_execution_modes_and_store_reservations_before_review(self):
        with self.installed_task() as obs:
            raw, inputs, options, _ = self.flow_inputs()
            stopped = Mock(side_effect=AssertionError("unexpected review or reservation"))
            self.task.exchange_registered = stopped
            options.update(review_channel=stopped, review_staging=stopped)
            for check, stores in (("preflight", stopped), ("offer-refusal", stopped), ("owner-stores", None),
                                  ("preflight", "payer-only"), ("offer-refusal", "journal-setup"),
                                  ("clean", None), ("handoff-refusal", None), (stopped, None), (False, None)):
                with self.subTest(check=check), self.assertRaises(ValueError):
                    GENERATOR["generate_fresh_clean_fixtures"](
                        self.task, raw, **inputs, **options, staged_check=check, prepare_stores=stores)
                self.assertEqual(obs.stages[-1], "CHECK_SELECTION")
            inputs["review_unsigned"].assert_not_called()
            inputs["read_block"].assert_not_called()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()
            stopped.assert_not_called()

    def test_fresh_store_handoff_rejects_missing_owner_support_and_v12_before_review(self):
        with self.installed_task() as obs:
            raw, inputs, options, _ = self.flow_inputs()
            stopped = Mock(side_effect=AssertionError("unexpected review or reservation"))
            options.update(review_channel=stopped, review_staging=stopped)
            self.task.run = self.task.record = self.task.preserve = stopped
            self.task.store = SimpleNamespace(object=stopped)
            for exchange, owner in ((None, stopped), (stopped, object()), (None, "owner-stores"), (stopped, "other")):
                self.task.exchange_registered = exchange
                with self.assertRaises(ValueError):
                    GENERATOR["generate_fresh_clean_fixtures"](self.task, raw, **inputs, **options, prepare_stores=owner)
                self.assertEqual(obs.stages[-1], "STORE_OWNER")
            for owner in (stopped, "payer-only", "journal-setup", "owner-stores"):
                with self.assertRaises(ValueError):
                    GENERATOR["generate_fresh_handoff_refusal_fixtures"](
                        self.task, raw, **inputs, **options, review_reference=stopped,
                        review_handoff_refusal=stopped, prepare_stores=owner)
                self.assertEqual(obs.stages[-1], "STORE_OWNER")
            self.assertFalse(obs.packages)
            inputs["review_unsigned"].assert_not_called()
            inputs["read_block"].assert_not_called()
            self.task.write.assert_not_called()
            stopped.assert_not_called()

    def test_fresh_store_handoff_stops_if_exchange_disappears_during_block_read(self):
        with self.installed_task() as obs, self.fresh_layout():
            raw, inputs, options, _ = self.flow_inputs()
            stopped = Mock(side_effect=AssertionError("unexpected review or reservation"))
            self.task.exchange_registered = stopped

            def block(message):
                self.task.exchange_registered = None
                return inputs["read_block"].return_value

            inputs["read_block"].side_effect = block
            with self.assertRaises(ValueError):
                GENERATOR["generate_fresh_clean_fixtures"](
                    self.task, raw, **inputs, **options, review_channel=stopped, review_staging=stopped,
                    prepare_stores=stopped)
            self.assertEqual(obs.stages[-1], "STORE_OWNER")
            inputs["read_block"].assert_called_once()
            inputs["review_block_return"].assert_not_called()
            inputs["read_lookup"].assert_not_called()
            self.task.preserve.assert_not_called()
            self.task.write.assert_not_called()
            stopped.assert_not_called()

    def test_fresh_store_handoff_rechecks_exchange_between_service_batches(self):
        self.check_store_batch_stop("read", "STORE_OWNER")

    def test_fresh_store_handoff_stops_if_recording_the_next_batch_consumes_the_window(self):
        self.check_store_batch_stop("record", "FUNDING_WINDOW")

    def test_fresh_store_handoff_stops_if_exchange_is_lost_while_recording_the_next_batch(self):
        self.check_store_batch_stop("record", "STORE_OWNER")

    def test_fresh_batch_without_a_reservation_rechecks_time_after_recording(self):
        self.check_store_batch_stop("record", "FUNDING_WINDOW", reserve=False)

    def check_store_batch_stop(self, when, expected_stage, *, reserve=True):
        with self.installed_task() as obs, ExitStack() as registration:
            raw, inputs, options, _ = self.flow_inputs()
            del inputs["read_messages"]
            stopped = Mock(side_effect=AssertionError("unexpected observer, review or reservation"))
            if reserve:
                self.task.exchange_registered = stopped
            registration.enter_context(self.fresh_layout())

            def channel(_request, line):
                self.assertEqual(self.task.preserve.call_count, 3)
                registration.close()
                return pin(line)["sha256"]

            def record(stage):
                obs.stages.append(stage)
                if when == "record" and stage == "SERVICE_RESPONSES_002":
                    if expected_stage == "FUNDING_WINDOW":
                        obs.now = 74500
                    else:
                        self.task.exchange_registered = None

            def batch(group):
                if when == "read":
                    self.task.exchange_registered = None
                return dict.fromkeys(group, bytes(64))

            inputs["mark_stage"] = record
            inputs["review_observer"].side_effect = lambda line: pin(line)["sha256"]
            reader = Mock(side_effect=batch)
            with self.assertRaises(ValueError):
                GENERATOR["generate_fresh_clean_fixtures"](
                    self.task, raw, **inputs, **options, read_service_batch=reader, read_observer=stopped,
                    review_channel=channel, review_staging=stopped, prepare_stores=stopped if reserve else None)
            self.assertEqual(obs.stages[-1], expected_stage)
            self.assertEqual("SERVICE_RESPONSES_002" in obs.stages, when == "record")
            self.assertEqual(reader.call_count, 1)
            self.task.write.assert_not_called()
            stopped.assert_not_called()

    def test_combined_reader_stops_on_clock_reversal_after_recording_without_a_reservation(self):
        with self.installed_task() as obs, ExitStack() as registration:
            raw, inputs, options, _ = self.flow_inputs()
            registration.enter_context(self.fresh_layout())
            obs.now = 17001

            def channel(_request, line):
                registration.close()
                return pin(line)["sha256"]

            def record(stage):
                if stage == "FIXTURE_RESPONSES" and obs.stages[-1:] == ["FUNDING_WINDOW"]:
                    obs.now = 17000
                obs.stages.append(stage)

            inputs["mark_stage"] = record
            inputs["review_observer"].side_effect = lambda line: pin(line)["sha256"]
            review = Mock(side_effect=AssertionError("unexpected staging"))
            with self.assertRaises(ValueError):
                GENERATOR["generate_fresh_clean_fixtures"](
                    self.task, raw, **inputs, **options, review_channel=channel, review_staging=review)
            self.assertEqual(obs.stages[-1], "FUNDING_WINDOW")
            inputs["review_observer"].assert_called_once()
            inputs["read_messages"].assert_not_called()
            self.task.write.assert_not_called()
            review.assert_not_called()

    def test_fresh_handoff_requires_both_reviews_and_does_not_change_the_clean_mode(self):
        with self.installed_task() as obs:
            raw, inputs, options, _ = self.flow_inputs()
            stopped = Mock(side_effect=AssertionError)
            options.update(review_channel=stopped, review_staging=stopped)
            for reference, selector in ((None, stopped), (stopped, None)):
                with self.assertRaises(ValueError):
                    GENERATOR["generate_fresh_handoff_refusal_fixtures"](
                        self.task, raw, **inputs, **options, review_reference=reference, review_handoff_refusal=selector)
            for key in ("review_reference", "review_refusal", "review_handoff_refusal"):
                with self.assertRaises(TypeError):
                    GENERATOR["generate_fresh_clean_fixtures"](self.task, raw, **inputs, **options, **{key: stopped})
            self.assertFalse(obs.packages)
            inputs["read_block"].assert_not_called()
            stopped.assert_not_called()
            self.task.write.assert_not_called()

    def test_fresh_handoff_stops_on_incomplete_review_expiry_or_changed_reference_pin(self):
        planner = CANDIDATE["plan_installed_from_channel"]
        for fault in ("missing_lf", "expired", "changed_pin"):
            with self.subTest(fault=fault), self.installed_task() as obs, ExitStack() as registration:
                raw, inputs, options, _ = self.flow_inputs()
                registration.enter_context(self.fresh_layout())

                def channel(_request, line):
                    registration.close()
                    return pin(line)["sha256"]

                def reference(line):
                    self.assertTrue(line.endswith(b"\n"))
                    if fault == "expired":
                        obs.now = 74500
                    return pin(line[:-1] if fault == "missing_lf" else line)["sha256"]

                def change_pin(*args, **kwargs):
                    selection, staging = planner(*args, **kwargs)
                    return selection, encode(dict(json.loads(staging), referenceManifestPin=pin(b"other")))

                inputs["review_observer"].side_effect = lambda line: pin(line)["sha256"]
                stopped = Mock(side_effect=AssertionError)
                with patch.dict(CANDIDATE, plan_installed_from_channel=change_pin), self.assertRaises(ValueError):
                    GENERATOR["generate_fresh_handoff_refusal_fixtures"](
                        self.task, raw, **inputs, **options, review_channel=channel, review_reference=reference,
                        review_staging=stopped, review_handoff_refusal=stopped)
                self.assertEqual(obs.stages[-1], "FUNDING_WINDOW" if fault == "expired" else "HANDOFF_REFERENCE_REVIEW")
                self.assertEqual("HANDOFF_REFUSAL" in obs.stages, fault == "changed_pin")
                stopped.assert_not_called()
                self.task.write.assert_not_called()

    def test_fresh_generation_refuses_bad_task_and_limits_before_reviews_or_readers(self):
        generate = GENERATOR["generate_fresh_clean_fixtures"]
        with self.installed_task() as obs, self.fresh_layout():
            raw, inputs, options, _ = self.flow_inputs()
            options.update(review_channel=Mock(), review_staging=Mock())
            obs.missing = 404
            with self.assertRaises(FileNotFoundError):
                generate(self.task, raw, **inputs, **options)
            self.assertEqual(obs.stages[-1], "PACKAGE_404_MISSING")
            obs.missing = None
            for changes, last in (
                    (dict(request_id="wrong id"), "FIXTURE_INPUTS"),
                    (dict(read_lookup=None), "FIXTURE_INPUTS"),
                    (dict(workload=dict(originals=[])), "FIXTURE_INPUTS"),
                    (dict(parts={}), "PRIVATE_PINS"),
                    (dict(runtime_pin=pin(bytes(122))), "RUNTIME_MATCH"),
                    (dict(total_ms=1), "PROFILE_LIMITS"),
                    (dict(valid_until=15), "OBSERVER_WINDOW"),
                    (dict(start_range_ms=(10000, 74499)), "OBSERVER_RANGE")):
                with self.subTest(changes=list(changes)), self.assertRaises(ValueError):
                    generate(self.task, raw, **{**inputs, **options, **changes})
                self.assertEqual(obs.stages[-1], last)
            obs.now = 74500
            with self.assertRaises(ValueError):
                generate(self.task, raw, **inputs, **options)
            self.assertEqual(obs.stages[-1], "FUNDING_WINDOW")
            for name, port in {**inputs, **options}.items():
                if name.startswith(("review_", "read_")):
                    port.assert_not_called()
            self.task.write.assert_not_called()
            self.task.preserve.assert_not_called()

    def test_observer_range_refuses_partial_coverage_before_any_response_or_registration(self):
        with self.installed_task() as obs, self.fresh_layout():
            raw, inputs, options, _ = self.flow_inputs()
            del options["valid_until"]
            options.update(review_channel=Mock(), review_staging=Mock())
            for bounds in ((9999, 74499), (10000, 75500), (10000, 9999), None):
                with self.subTest(bounds=bounds), self.assertRaises(ValueError):
                    GENERATOR["generate_fresh_clean_fixtures"](
                        self.task, raw, start_range_ms=bounds, **inputs, **options)
                self.assertEqual(obs.stages[-1], "OBSERVER_RANGE")
            for name, port in {**inputs, **options}.items():
                if name.startswith(("review_", "read_")):
                    port.assert_not_called()
            self.task.write.assert_not_called()
            self.task.preserve.assert_not_called()

    def test_fresh_profiles_stop_before_reviews_and_responses(self):
        with self.installed_task() as obs, self.fresh_layout():
            original, inputs, options, _ = self.flow_inputs()
            options.update(review_channel=Mock(), review_staging=Mock())
            # A late refusal by the owner must not masquerade as early validation.
            inputs["review_unsigned"].return_value = "0" * 64
            for field, value, stage in (
                    ("recoveryDeadlineMs", 60001, "PROFILE_LIMITS"),
                    ("journalOperationBudgetMs", 60001, "PROFILE_LIMITS"),
                    ("maximumUnresolvedAgeDays", 2**31, "PROFILE_LIMITS"),
                    ("busyTimeoutMs", 5001, "PROFILE_LIMITS"),
                    ("publicCaPem", "incomplete", "TASK_PROFILES"),
                    ("operationBudgetMs", 60001, "TASK_PROFILES")):
                selected = json.loads(original)
                limits = dict(options["profile_limits"])
                if field in limits:
                    limits[field] = value
                else:
                    section = "buyer" if field == "publicCaPem" else "timing"
                    selected["scenario"][section][field] = value
                raw = encode(selected)
                args = dict(**inputs, **options)
                args.update(selection_sha256=pin(raw)["sha256"], profile_limits=limits)
                for refusal in (False, True):
                    with self.subTest(field=field, refusal=refusal):
                        if refusal:
                            args.update(review_reference=Mock(), review_handoff_refusal=Mock())
                        name = "generate_fresh_handoff_refusal_fixtures" if refusal else "generate_fresh_clean_fixtures"
                        with self.assertRaises(ValueError):
                            GENERATOR[name](self.task, raw, **args)
                        self.assertEqual(obs.stages[-1], stage)
                        for key, callback in args.items():
                            if key.startswith(("read_", "review_")):
                                callback.assert_not_called()
                        self.task.write.assert_not_called()
                        self.task.preserve.assert_not_called()

    def test_task_profile_decoder_requires_one_matching_pair_and_emits_no_inputs(self):
        example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
        command = (*example["NODE"], "qualification/prepare-clean-purchase.mjs", "--task-profiles")
        profiles = self.selection["profiles"]
        buyer = encode(json.loads(profiles["runProfile"]))
        provider = encode(json.loads(profiles["providerProfile"]))
        self.assertEqual(example["_capture"](command, buyer + provider, 64),
                         (0, b"CLEAN_TASK_PROFILES_MATCHED\n"))
        # Each port is valid in isolation. The two roles cannot share it.
        collision = json.loads(buyer)
        collision["loopbackRead"]["port"] = json.loads(provider)["transport"]["bind"]["port"]
        for raw in (buyer, provider + buyer, buyer + provider[:-1], buyer + provider + b"\n",
                    encode(collision) + provider):
            self.assertEqual(example["_capture"](command, raw, 64), (1, b""))

    def test_fresh_purchase_needs_room_for_both_bound_profiles_and_all_private_frames(self):
        self.assertIs(GENERATOR["CapacityError"], GENERATOR["RUNNER"]["CapacityError"])
        with self.installed_task() as obs, self.fresh_layout():
            raw, inputs, options, request = self.flow_inputs()
            plan = self.plan_cli(request, "--plan-task-channel")
            floor = int(json.loads(json.loads(request)["hostReceipt"])["requiredFreeBytes"])
            fixed = [*plan["taskProfilePins"].values(), *RUNNER["synthetic_fixture_pins"](options["parts"]).values()]
            minimum = floor + sum(row["bytes"] for row in fixed)
            stopped = Mock(side_effect=AssertionError)
            options.update(review_channel=stopped, review_staging=stopped)
            obs.available = minimum - 1
            with self.assertRaises(GENERATOR["CapacityError"]) as initial:
                GENERATOR["generate_fresh_clean_fixtures"](self.task, raw, **inputs, **options)
            self.assertEqual(obs.stages[-1], "PURCHASE_CAPACITY")
            self.assertEqual((initial.exception.required_bytes, initial.exception.shortfall_bytes), (minimum, 1))
            inputs["review_unsigned"].assert_not_called()
            inputs["read_block"].assert_not_called()

            # At the exact boundary the first response fits. Lose one byte
            # during the next review, before the second reader can run.
            def review(*_):
                obs.available -= 1
                return inputs["review_lookup"].return_value

            obs.available = minimum
            inputs["review_lookup"].side_effect = review
            with self.assertRaises(GENERATOR["CapacityError"]) as changed:
                GENERATOR["generate_fresh_handoff_refusal_fixtures"](
                    self.task, raw, **inputs, **options, review_reference=stopped, review_handoff_refusal=stopped)
            self.assertEqual(obs.stages[-1], "PURCHASE_CAPACITY")
            self.assertEqual((changed.exception.required_bytes, changed.exception.shortfall_bytes), (minimum, 1))
            inputs["read_block"].assert_called_once()
            inputs["review_lookup"].assert_called_once()
            inputs["read_lookup"].assert_not_called()
            inputs["read_messages"].assert_not_called()
            stopped.assert_not_called()
            self.task.write.assert_not_called()
            self.task.preserve.assert_not_called()

    def test_fresh_generation_stops_between_responses_and_rechecks_installation_before_registration(self):
        with self.installed_task() as obs:
            raw, inputs, options, _ = self.flow_inputs()
            options.update(review_channel=Mock(), review_staging=Mock())
            available = obs.available
            for step, failure, calls in (
                    ("review_unsigned", "FUNDING_WINDOW", (0, 0)),
                    ("read_block", "PRIVATE_PINS", (1, 0)),
                    ("review_lookup", "FRESH_TASK_IDENTITY", (1, 0)),
                    ("read_lookup", "LAYOUT_CAPACITY", (1, 1)),
                    ("review_observations", "PACKAGE_404_MISSING", (1, 1))):
                with self.subTest(step=step), self.fresh_layout() as layout:
                    obs.now, obs.available, obs.missing = 0, available, None
                    parts = options["parts"].copy()
                    for name, port in inputs.items():
                        if name.startswith(("review_", "read_")):
                            port.reset_mock()

                    def change(*_):
                        if step == "review_unsigned":
                            obs.now = 74500
                        elif step == "read_block":
                            parts["credential"] = b"x" * 32
                        elif step == "review_lookup":
                            layout.dirs[self.task.scratch].st_ino += 1
                        elif step == "read_lookup":
                            obs.available = 0
                        else:
                            obs.missing = 404
                        return inputs[step].return_value

                    readers = {**inputs, step: Mock(side_effect=change)}
                    error = FileNotFoundError if step == "review_observations" else ValueError
                    with self.assertRaises(error):
                        GENERATOR["generate_fresh_clean_fixtures"](
                            self.task, raw, **readers, **dict(options, parts=parts))
                    self.assertEqual(obs.stages[-1], failure)
                    readers[step].assert_called_once()
                    self.assertEqual((readers["read_block"].call_count, readers["read_lookup"].call_count), calls)
                    if step == "read_block":
                        inputs["review_block_return"].assert_not_called()
                    if step == "read_lookup":
                        inputs["review_observations"].assert_not_called()
                    inputs["read_messages"].assert_not_called()
                    options["review_channel"].assert_not_called()
                    options["review_staging"].assert_not_called()
                    self.task.write.assert_not_called()
                    self.task.preserve.assert_not_called()

    def test_fresh_generation_cannot_adopt_another_empty_task_between_purchase_and_layout(self):
        with self.installed_task() as obs, self.fresh_layout() as layout:
            raw, inputs, options, _ = self.flow_inputs()

            def replace_before_scan(stage):
                # A new empty directory at the same path can pass a standalone scan.
                if stage == "FRESH_TASK" and "OBSERVATIONS_REVIEW" in obs.stages:
                    layout.dirs[self.task.scratch].st_ino += 1
                obs.stages.append(stage)

            inputs["mark_stage"] = replace_before_scan
            with self.assertRaises(ValueError):
                GENERATOR["generate_fresh_clean_fixtures"](self.task, raw, **inputs, **options,
                                                            review_channel=Mock(), review_staging=Mock())
            self.assertEqual(obs.stages[-1], "FRESH_TASK_IDENTITY")
            self.assertEqual(obs.stages.count("FRESH_TASK"), 2)
            inputs["read_block"].assert_called_once()
            inputs["read_lookup"].assert_called_once()
            inputs["read_messages"].assert_not_called()
            self.task.write.assert_not_called()
            self.task.preserve.assert_not_called()

    def test_fixture_flow_rejects_mixed_positions_and_never_infers_a_retained_identity(self):
        with self.installed_task() as obs:
            original, inputs, _, _ = self.flow_inputs()
            observed = inputs["observations"]
            complete = observed["inclusion"]
            position = {k: v for k, v in complete.items() if k != "transactionHash"}
            rest = {k: v for k, v in observed.items() if k != "inclusion"}
            for invalid in (dict(observed, inclusionPosition=position), dict(rest, inclusionPosition=complete),
                            dict(rest, inclusionPosition=None), dict(rest, inclusionPosition={}),
                            dict(rest, inclusionPosition=dict(position, transactionHash=None))):
                with self.subTest(fields=list(invalid)), self.assertRaises(ValueError):
                    GENERATOR["prepare_clean_fixture_flow"](original, **dict(inputs, observations=invalid))
                self.assertEqual(obs.stages[-1], "PURCHASE_OBSERVATIONS")
            inputs["review_unsigned"].assert_not_called()
            original, retained, _, _ = self.retained_owner_inputs()
            retained.update(service_responses={bytes([i]): bytes(64) for i in range(100)},
                            observer_responses={b"observer": bytes(64)}, review_observer=Mock(),
                            observations=dict(rest, inclusionPosition=position))
            with self.assertRaises(ValueError):
                GENERATOR["prepare_retained_clean_fixtures"](original, **retained)
            self.assertEqual(obs.stages[-1], "PURCHASE_OBSERVATIONS")
            retained["review_unsigned"].assert_not_called()
            self.task.write.assert_not_called()

    def test_fixture_flow_checks_independent_inclusion_before_the_first_response(self):
        with self.installed_task() as obs:
            original, inputs, _, _ = self.flow_inputs()
            observed = inputs["observations"]
            inclusion = observed["inclusion"]
            position = {k: v for k, v in inclusion.items() if k != "transactionHash"}
            rest = {k: v for k, v in observed.items() if k != "inclusion"}
            wrong_poll = json.loads(encode(dict(rest, inclusionPosition=position)))
            wrong_poll["provider"]["pollPlan"]["confirmationDetail"]["numConfirmations"] += 1
            for invalid in (dict(rest, inclusion=position),
                            dict(rest, inclusion=dict(inclusion, transactionHash="0" * 64)),
                            dict(rest, inclusionPosition=dict(position, momentumHeight=True)),
                            dict(rest, inclusionPosition=dict(position, momentumHash="0" * 64)),
                            wrong_poll):
                with self.subTest(inclusion=invalid.get("inclusion")), self.assertRaises(ValueError):
                    GENERATOR["prepare_clean_fixture_flow"](original, **dict(inputs, observations=invalid))
                self.assertEqual(obs.stages[-1], "OBSERVER_PLAN")
            for name in ("read_block", "read_lookup", "read_messages", "review_block_return", "review_observations"):
                inputs[name].assert_not_called()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_provider_observations_stop_both_fresh_paths_before_responses_and_layout(self):
        with self.installed_task() as obs, self.fresh_layout():
            original, inputs, options, _ = self.flow_inputs()
            options.update(review_channel=Mock(), review_staging=Mock())
            observed = inputs["observations"]
            host = observed["provider"]
            asset, = host["accountInfo"]["balanceInfoMap"]
            for path, value in (
                    ("networkInfo.numPeers", 0), ("syncInfo.state", 0), ("heightTwo.list", []),
                    ("unconfirmed.more", True), ("accountInfo.accountHeight", 0),
                    (f"accountInfo.balanceInfoMap.{asset}.balance", "0"),
                    ("token", {}), ("pollPlan.basePlasma", -1),
                    ("pollPlan.beforeConfirmation", ["CONFIRMED"]),
                    ("pollPlan.beforeConfirmation", ["MISSING"]),
                    ("pollPlan.beforeConfirmation", ["PENDING"]),
                    ("pollPlan.beforeConfirmation", ["MISSING"] * 109)):
                changed = json.loads(encode(host))
                target = changed
                *prefix, field = path.split(".")
                for key in prefix:
                    target = target[key]
                target[field] = value
                args = dict(inputs, **options, observations=dict(observed, provider=changed))
                for refusal in (False, True):
                    name = "generate_fresh_clean_fixtures"
                    if refusal:
                        name = "generate_fresh_handoff_refusal_fixtures"
                        args.update(review_reference=Mock(), review_handoff_refusal=Mock())
                    with self.subTest(path=path, refusal=refusal), self.assertRaises(ValueError):
                        GENERATOR[name](self.task, original, **args)
                    self.assertEqual(obs.stages[-1], "PROVIDER_OBSERVATIONS")
                    for key, callback in args.items():
                        if key.startswith(("read_", "review_")) and key != "review_unsigned":
                            callback.assert_not_called()
            self.task.write.assert_not_called()
            self.task.preserve.assert_not_called()

    def test_fresh_lookup_deadlines_are_rechecked_before_reading_a_block(self):
        with self.installed_task() as obs, self.fresh_layout():
            original, inputs, options, _ = self.flow_inputs()
            options.update(review_channel=Mock(), review_staging=Mock())
            deadline = json.loads(original)["scenario"]["timing"]["serviceDeadlineMs"]
            transport = inputs["observations"]["transport"]
            transport.update(requestDeadlineMs=deadline - 1, closeGraceMs=2)
            with self.assertRaises(ValueError):
                GENERATOR["generate_fresh_clean_fixtures"](self.task, original, **inputs, **options)
            self.assertEqual(obs.stages[-1], "LOOKUP_TRANSPORT")
            inputs["read_block"].assert_not_called()
            inputs["read_lookup"].assert_not_called()
            self.task.preserve.assert_not_called()
            self.task.write.assert_not_called()

    def test_provider_observations_check_poll_deadlines_and_closed_unsigned_input(self):
        with self.installed_task() as obs:
            raw, inputs, _, _ = self.flow_inputs()
            selected = json.loads(raw)
            unsigned = json.loads(CANDIDATE["prepare_unsigned_block"](selected))["originalUnsignedBlock"]
            observed = inputs["observations"]
            observed["provider"]["pollPlan"]["beforeConfirmation"] = ["MISSING", "PENDING"]
            allow_two_poll_waits(selected["scenario"]["timing"])
            check = CANDIDATE["check_provider_observations"]
            reader = Mock(wraps=CANDIDATE["node_line"])
            with patch.dict(check.__globals__, node_line=reader):
                check(selected, unsigned, observed, obs.stages.append)
            args, line, limit = reader.call_args.args
            data = json.loads(line)
            self.assertEqual(data["block"], unsigned)
            self.assertEqual(data["block"]["signature"], "")
            self.assertNotIn("buyer", data)
            self.assertNotIn("observerPlan", data)
            self.assertEqual(data["chain"], json.loads(self.selection["profiles"]["providerProfile"])["chain"])
            self.assertEqual(data["pollBudget"], dict(fundingDeadlineMs=3000, requestDeadlineMs=2500,
                                                      requestResponseDeadlineMs=2300, idleSocketDeadlineMs=2400))
            example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
            for key in data["pollBudget"]:
                short = dict(data["pollBudget"], **{key: 2000})
                with self.subTest(key=key):
                    self.assertEqual(example["_capture"]((*example["NODE"], *args),
                                     encode(dict(data, pollBudget=short)), limit), (1, b""))
            for invalid in (line[:-1], line + line, encode(dict(data, proof={})),
                            encode(dict(data, accepted=dict(data["accepted"], maxTimeoutSeconds=2))),
                            encode(dict(data, pollBudget=dict(data["pollBudget"], extra=3000))),
                            encode(dict(data, block=dict(unsigned, signature="unused"))),
                            encode(dict(data, providerPort=data["buyerPort"])),
                            encode(dict(data, inclusion=dict(data["inclusion"], momentumHeight=1)))):
                self.assertEqual(example["_capture"]((*example["NODE"], *args), invalid, limit), (1, b""))
            self.task.write.assert_not_called()

    def test_fixture_flow_keeps_the_position_selected_before_unsigned_review(self):
        with self.installed_task() as obs:
            original, inputs, _, _ = self.flow_inputs()
            observed = inputs["observations"]
            inclusion = observed.pop("inclusion")
            position = {k: v for k, v in inclusion.items() if k != "transactionHash"}
            observed["inclusionPosition"] = position
            review = inputs["review_unsigned"]

            def change_after_snapshot(line):
                position["momentumHeight"] += 1
                observed["provider"]["pollPlan"]["confirmationDetail"]["numConfirmations"] += 1
                return review(line)

            stage = GENERATOR["prepare_clean_fixture_flow"](original, **dict(inputs, review_unsigned=change_after_snapshot))
            self.assertTrue(callable(stage))
            result = json.loads(inputs["review_observations"].call_args.args[0])
            self.assertEqual(result["inclusion"], inclusion)
            self.assertNotEqual(result["provider"], observed["provider"])
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_fixture_flow_rejects_incomplete_readers_unapproved_requests_and_unrelated_block_before_task(self):
        with self.installed_task() as obs:
            original, inputs, _, _ = self.flow_inputs()
            for changes, failure, reads in (
                (dict(read_messages=None), "FIXTURE_READERS", 0),
                (dict(read_messages=None, read_service_batch=Mock()), "FIXTURE_READERS", 0),
                (dict(read_messages=None, read_observer=Mock()), "FIXTURE_READERS", 0),
                (dict(read_service_batch=Mock(), read_observer=Mock()), "FIXTURE_READERS", 0),
                (dict(read_observer=Mock()), "FIXTURE_READERS", 0),
                (dict(review_unsigned=lambda _: None), "UNSIGNED_REVIEW", 0),
                (dict(read_block=Mock(return_value={b"other": bytes(64)})), "BLOCK_RESPONSE", 1),
                (dict(review_commit_plan=lambda _: None), "COMMIT_REVIEW", 1),
                (dict(review_lookup=lambda *_: None), "LOOKUP_REVIEW", 1),
            ):
                inputs["read_block"].reset_mock()
                with self.subTest(stage=failure), self.assertRaises(ValueError):
                    GENERATOR["prepare_clean_fixture_flow"](original, **dict(inputs, **changes))
                reader = changes.get("read_block", inputs["read_block"])
                self.assertEqual((obs.stages[-1], reader.call_count), (failure, reads))
                inputs["read_lookup"].assert_not_called()
                inputs["read_messages"].assert_not_called()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_fixture_flow_rechecks_owner_and_time_after_observer_review_before_collecting_messages(self):
        with self.installed_task() as obs:
            original, inputs, options, request = self.flow_inputs()
            channel = encode(self.plan_cli(request, "--plan-task-channel"))
            observer = encode(self.observer_message_cli(channel, request))
            options.update(review_channel=Mock(return_value=pin(channel)["sha256"]), review_staging=Mock())
            for failure in ("OBSERVER_REVIEW", "FUNDING_WINDOW", "FIXTURE_TASK"):
                def review(line):
                    self.assertEqual(line, observer)
                    if failure == "FUNDING_WINDOW":
                        obs.now = int(json.loads(observer)["fundingStartWindowMs"]["closesBefore"])
                    elif failure == "FIXTURE_TASK":
                        obs.scratch_inode += 1
                    else:
                        return pin(observer[:-1])["sha256"]
                    return pin(observer)["sha256"]

                obs.now = 0
                stage = GENERATOR["prepare_clean_fixture_flow"](original, **dict(inputs, review_observer=review))
                with self.subTest(stage=failure), self.assertRaises(ValueError):
                    stage(self.task, **options)
                self.assertEqual(obs.stages[-1], failure)
                with self.assertRaises(ValueError):
                    stage(self.task, **options)
                inputs["read_messages"].assert_not_called()
                options["review_staging"].assert_not_called()
                self.task.write.assert_not_called()

    def test_service_groups_cover_every_width_and_refuse_bad_partitions_before_reading(self):
        messages = tuple(bytes([i]) for i in range(100))
        table = {message: message * 64 for message in reversed(messages)}

        def export(size, group):
            items = [dict(messageBase64=b64encode(m).decode(), proofFields=dict(requestId=m.hex())) for m in group]
            return encode(dict(batchSize=size, batchSha256=pin(encode(items))["sha256"], messages=items))

        collect = GENERATOR["_service_responses"]
        for size in range(1, 101):
            groups = [messages[i:i+size] for i in range(0, 100, size)]
            reader = Mock(return_value=(table, None))
            owner = Mock()
            lines = [export(size, group) for group in groups]
            result, _ = collect(lines, b"observer", "key", size, reader, owner)
            reader.assert_called_once_with(groups, b"observer", owner)
            proofs = [proof for batch in result["replies"] for proof in batch["proofs"]]
            self.assertEqual([(p["requestId"], p["signature"]) for p in proofs],
                             [(m.hex(), urlsafe_b64encode(table[m]).rstrip(b"=").decode()) for m in messages])

        first, last = export(50, messages[:50]), export(50, messages[50:])
        reader = Mock(side_effect=AssertionError)
        for malformed in ([first], [first, last, last], [first, first], [first, export(51, messages[50:])],
                          [export(50, messages[:49]), export(50, messages[49:])]):
            with self.assertRaises(ValueError):
                collect(malformed, b"observer", "key", 50, reader, Mock())
        reader.assert_not_called()

    def test_separate_batch_readers_stop_on_the_first_bad_table_or_task_change(self):
        with self.installed_task() as obs:
            original, inputs, options, request = self.flow_inputs()
            del inputs["read_messages"]
            channel = encode(self.plan_cli(request, "--plan-task-channel"))
            observer = encode(self.observer_message_cli(channel, request))
            inputs["review_observer"].return_value = pin(observer)["sha256"]
            options.update(review_channel=Mock(return_value=pin(channel)["sha256"]), review_staging=Mock())
            available = obs.available
            for fault, count, failure in (
                    ("foreign", 2, "SERVICE_RESPONSES_002"), ("partial", 4, "SERVICE_RESPONSES_004"),
                    ("capacity", 1, "FIXTURE_CAPACITY"), ("expired", 4, "FUNDING_WINDOW"),
                    ("replaced", 2, "FIXTURE_TASK"), ("observer", 4, "OBSERVER_RESPONSE")):
                obs.now, obs.available, obs.scratch_inode = 0, available, 1
                groups = []

                def read_group(group):
                    groups.append(group)
                    if len(groups) == count:
                        if fault == "foreign":
                            return dict.fromkeys(groups[0], bytes(64))
                        if fault == "partial":
                            return {}
                        if fault == "capacity":
                            obs.available = 0
                        if fault == "expired":
                            obs.now = int(json.loads(observer)["fundingStartWindowMs"]["closesBefore"])
                        if fault == "replaced":
                            obs.scratch_inode += 1
                    return dict.fromkeys(group, bytes(64))

                read_observer = Mock(return_value={b"unrelated": bytes(64)})
                stage = GENERATOR["prepare_clean_fixture_flow"](
                    original, **inputs, read_service_batch=read_group, read_observer=read_observer)
                with self.subTest(fault=fault), self.assertRaises(ValueError):
                    stage(self.task, **options)
                self.assertEqual(obs.stages[-1], failure)
                with self.assertRaises(ValueError):
                    stage(self.task, **options)
                self.assertEqual((len(groups), read_observer.call_count), (count, int(fault == "observer")))
                options["review_staging"].assert_not_called()
                self.task.write.assert_not_called()

    def test_fixture_flow_refuses_partial_services_or_different_observer_without_retry_or_staging(self):
        with self.installed_task() as obs:
            original, inputs, options, request = self.flow_inputs()
            channel = encode(self.plan_cli(request, "--plan-task-channel"))
            observer = encode(self.observer_message_cli(channel, request))
            inputs["review_observer"].return_value = pin(observer)["sha256"]
            options.update(review_channel=Mock(return_value=pin(channel)["sha256"]), review_staging=Mock())
            for partial_services in (True, False):
                def read(messages, attestation):
                    if partial_services:
                        return dict.fromkeys(messages[:-1], bytes(64)), {attestation: bytes(64)}
                    return dict.fromkeys(messages, bytes(64)), {attestation + b"\n": bytes(64)}

                reader = Mock(side_effect=read)
                stage = GENERATOR["prepare_clean_fixture_flow"](original, **dict(inputs, read_messages=reader))
                with self.subTest(partial_services=partial_services), self.assertRaises(ValueError):
                    stage(self.task, **options)
                self.assertEqual(obs.stages[-1], "FIXTURE_RESPONSES")
                with self.assertRaises(ValueError):
                    stage(self.task, **options)
                reader.assert_called_once()
                options["review_staging"].assert_not_called()
                self.task.write.assert_not_called()

    def test_retained_clean_owner_reproduces_the_whole_v11_manifest_in_a_fresh_task(self):
        with self.installed_task() as obs, ExitStack() as registration, ExitStack() as reads:
            original, inputs, options, request = self.retained_owner_inputs()
            channel, _, observer, services, responses, _, expected, _ = self.retained_channel_case(request)
            review_observer = Mock(return_value=pin(observer)["sha256"])

            def change_inputs(_):
                # The purchase and all four tables must be fixed before the first review.
                inputs["observations"]["inclusion"].clear()
                for table in (inputs["block_responses"], inputs["lookup_responses"], services, responses):
                    table.clear()
                return inputs["review_unsigned"].return_value

            inputs["review_unsigned"].side_effect = change_inputs
            stage = GENERATOR["prepare_retained_clean_fixtures"](
                original, **inputs, service_responses=services, observer_responses=responses,
                review_observer=review_observer)
            for name in ("unsigned", "block_return", "commit_plan", "lookup", "observations"):
                inputs["review_" + name].assert_called_once()
            review_observer.assert_not_called()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()
            layout = registration.enter_context(self.fresh_layout())

            def review_channel(actual, line):
                self.assertEqual((actual, line), (request, channel))
                self.assertEqual((len(layout.objects), self.task.preserve.call_count), (1, 3))
                self.assertLess(obs.stages.index("RETAINED_SERVICES"), obs.stages.index("RETAINED_OBSERVER"))
                self.assertLess(obs.stages.index("RETAINED_OBSERVER"), obs.stages.index("LAYOUT_WRITE"))
                review_observer.assert_not_called()
                registration.close()
                return pin(channel)["sha256"]

            def review_staging(selection, line):
                self.task.write.assert_not_called()
                review_observer.assert_called_once_with(observer)
                self.assertEqual((selection, line), tuple(expected[:2]))
                obs.now = int(json.loads(line)["fundingStartWindowMs"]["opensAt"])
                reads.enter_context(self.staged_files(obs))
                return pin(expected[1])["sha256"]

            options.update(review_channel=review_channel, review_staging=review_staging, provision_layout=True)
            receipt, report = stage(self.task, **options)
            self.assertEqual(self.files["manifest.private.json"], expected[2])
            self.assertEqual((len(self.files), report["manifestVersion"], report["buyerCommandFrames"],
                              report["buyerReplyFrames"], report["applicationProgramsExecuted"]), (18, 11, 106, 105, 0))
            self.assertEqual((receipt["status"], receipt["files"]), ("SYNTHETIC_CANDIDATE_STAGED", 18))
            with self.assertRaises(ValueError):
                stage(None, **options)

    def test_retained_clean_owner_checks_all_message_keys_before_registering_a_directory(self):
        with self.installed_task() as obs:
            original, inputs, options, request = self.retained_owner_inputs()
            _, messages, _, services, responses, _, _, _ = self.retained_channel_case(request)
            # Keep the count and request ID intact, but change the final request's cost ceiling.
            prefix, raw = messages[-1].split(b"\0", 1)
            last = json.loads(raw)
            last["maxCostUnits"] += 1
            changed = services.copy()
            changed[prefix + b"\0" + encode(last)[:-1]] = changed.pop(messages[-1])
            stopped = Mock(side_effect=AssertionError("review reached before message match"))
            options.update(provision_layout=True, review_channel=stopped, review_staging=stopped)
            for table, until, failure in (
                (changed, options["valid_until"], "RETAINED_SERVICES"),
                (services, options["valid_until"] - 1, "RETAINED_OBSERVER"),
            ):
                with self.subTest(stage=failure), self.fresh_layout() as layout:
                    obs.stages.clear()
                    obs.packages.clear()
                    stage = GENERATOR["prepare_retained_clean_fixtures"](
                        original, **inputs, service_responses=table, observer_responses=responses,
                        review_observer=stopped)
                    with self.assertRaises(ValueError):
                        stage(self.task, **dict(options, valid_until=until))
                    self.assertEqual((obs.stages[-1], len(obs.packages)), (failure, 404))
                    self.assertEqual(list(layout.dirs), [self.task.scratch])
                    self.assertFalse(layout.files or layout.objects or self.files)
                    self.task.write.assert_not_called()
                    self.task.preserve.assert_not_called()
                    stopped.assert_not_called()
                    with self.assertRaises(ValueError):
                        stage(self.task, **options)
                    self.assertEqual(len(obs.packages), 404)

    def test_retained_clean_owner_stops_at_the_first_unapproved_line_before_a_task(self):
        with self.installed_task() as obs:
            original, inputs, _, _ = self.retained_owner_inputs()
            inputs.update(service_responses={bytes([i]): bytes(64) for i in range(100)},
                          observer_responses={b"observer": bytes(64)}, review_observer=Mock())
            for changes, stage in (
                (dict(lookup_public_key=bytes(31)), "RETAINED_RESPONSES"),
                (dict(review_commit_plan=lambda _: None), "COMMIT_REVIEW"),
                (dict(review_commit_plan=lambda line: pin(line[:-1])["sha256"]), "COMMIT_REVIEW"),
                (dict(lookup_responses={b"other": bytes(64)}), "LOOKUP_RESPONSE"),
                (dict(review_observations=lambda line: pin(line[:-1])["sha256"]), "OBSERVATIONS_REVIEW"),
            ):
                with self.subTest(stage=stage), self.assertRaises(ValueError):
                    GENERATOR["prepare_retained_clean_fixtures"](original, **dict(inputs, **changes))
                self.assertEqual(obs.stages[-1], stage)
            inputs["review_observer"].assert_not_called()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_retained_clean_owner_consumes_the_staging_call_even_on_refusal(self):
        with self.installed_task() as obs:
            original, inputs, options, _ = self.retained_owner_inputs()
            review = Mock(side_effect=AssertionError)
            stage = GENERATOR["prepare_retained_clean_fixtures"](
                original, **inputs, service_responses={bytes([i]): bytes(64) for i in range(100)},
                observer_responses={b"observer": bytes(64)}, review_observer=review)
            refuse = Mock(return_value=None)
            options.update(review_channel=refuse, review_staging=review)
            with self.assertRaises(ValueError):
                stage(self.task, **options)
            self.assertEqual(obs.stages[-1], "CHANNEL_REVIEW")
            observed = len(obs.packages)
            with self.assertRaises(ValueError):
                stage(self.task, **options)
            self.assertEqual(len(obs.packages), observed)
            refuse.assert_called_once()
            review.assert_not_called()
            self.task.write.assert_not_called()

    def test_retained_message_reader_separates_observer_message_from_current_channel_approval(self):
        source = self.observer_channel()
        request = encode(source)
        channel = encode(self.plan_cli(request, "--plan-task-channel"))
        export = self.observer_message_cli(channel, request)
        line = encode(export)
        messages = tuple(b"zenon-x402-service-credit-request-v1\0" + encode(json.loads(item))[:-1]
                         for item in json.loads(channel)["originalRequests"])
        services = dict.fromkeys(messages, bytes(64))
        observer = {b64decode(export["messageBase64"]): bytes(64)}
        review = Mock(return_value=pin(line)["sha256"])
        reader = GENERATOR["retained_message_reader"](service_responses=services,
            observer_responses=observer, review_observer=review)
        services.clear()
        observer.clear()

        # Different host facts change the channel pin without changing the attestation bytes.
        receipt = json.loads(source["hostReceipt"])
        receipt["availableBytes"] = str(int(receipt["availableBytes"]) + 1)
        other = encode(dict(source, hostReceipt=encode(receipt).decode()))
        changed = encode(self.plan_cli(other, "--plan-task-channel"))
        current = self.observer_message_cli(changed, other)
        self.assertNotEqual(current["channelSha256"], export["channelSha256"])
        self.assertEqual(current["messageBase64"], export["messageBase64"])
        for stale in (pin(line)["sha256"], pin(encode(current)[:-1])["sha256"], True):
            review.return_value = stale
            with self.assertRaises(ValueError):
                reader(messages, encode(current))
        review.return_value = pin(encode(current))["sha256"]
        table, response = reader(messages, encode(current))
        self.assertEqual(table, dict.fromkeys(messages, bytes(64)))
        self.assertEqual(response, dict(issuedAt=15, validUntil=75, messageSha256=review.return_value,
                                        signature="A" * 86))
        review.reset_mock()
        later = self.observer_message_cli(changed, other, timing=encode(dict(version=1, issuedAt=16, validUntil=76)))
        for keys, output in ((messages, later), (messages[:-1] + (messages[0],), current)):
            with self.assertRaises(ValueError):
                reader(keys, encode(output))
        review.assert_not_called()
        self.task.write.assert_not_called()

    def test_retained_message_reader_checks_separate_response_tables_before_task_setup(self):
        never = Mock(side_effect=AssertionError)
        services = {bytes([i]): bytes(64) for i in range(100)}
        options = dict(service_responses=services, observer_responses={b"observer": bytes(64)}, review_observer=never)
        for change in (dict(review_observer=None), dict(service_responses={}), dict(observer_responses={}),
                       dict(observer_responses={bytes([1]): bytes(64)}),
                       dict(observer_responses={b"observer": bytes(64), b"extra": bytes(64)}),
                       dict(observer_responses={b"observer": bytearray(64)}),
                       dict(observer_responses={b"observer": bytes(63)}),
                       dict(observer_responses={"observer": bytes(64)})):
            with self.assertRaises(ValueError):
                GENERATOR["retained_message_reader"](**dict(options, **change))
        never.assert_not_called()
        self.task.write.assert_not_called()

    def test_fixture_purchase_stops_before_review_for_changed_plan_or_observations(self):
        with self.installed_task() as obs:
            raw, _, _ = self.message_inputs()
            original, returned, options, _, _ = self.fixture_purchase_inputs(raw)
            prepare = GENERATOR["prepare_fixture_purchase"]
            stopped = Mock(side_effect=AssertionError)
            options.update(review_lookup=stopped, read_lookup=stopped, mark_stage=obs.stages.append)
            seen = options["observations"]
            with patch.dict(CANDIDATE["plan_fixture_lookup"].__globals__, prepare_original_payment=stopped):
                for block, changes, stage in (
                        (returned[:-1], {}, "FIXTURE_LOOKUP"),
                        (returned + b"\n", {}, "FIXTURE_LOOKUP"),
                        (b" " + returned, {}, "PURCHASE_MATERIAL"),
                        (returned, dict(selection_sha256="0" * 64), "SELECTION"),
                        (returned, dict(commit_plan_sha256="0" * 64), "COMMIT_REVIEW"),
                        (returned, dict(observations=dict(seen, proof={})), "PURCHASE_OBSERVATIONS"),
                        (returned, dict(observations=dict(seen, lookupSha256="0" * 64)), "PURCHASE_OBSERVATIONS"),
                        (returned, dict(observations=dict(seen, provider=dict(seen["provider"], pollPlan={}))),
                         "PURCHASE_OBSERVATIONS")):
                    with self.subTest(stage=stage), self.assertRaises(ValueError):
                        prepare(original, block, **dict(options, **changes))
                    self.assertEqual(obs.stages[-1], stage)
            seen["inclusion"]["transactionHash"] = "0" * 64
            with self.assertRaises(ValueError):
                prepare(original, returned, **options)
            self.assertEqual(obs.stages[-1], "OBSERVER_PLAN")
            stopped.assert_not_called()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_fixture_purchase_checks_retained_reads_and_timing_before_lookup_review(self):
        with self.installed_task() as obs:
            raw, _, _ = self.message_inputs()
            original, returned, options, _, _ = self.fixture_purchase_inputs(raw)
            observed = options["observations"]
            host, transport = observed["provider"], observed["transport"]
            deadline = json.loads(original)["scenario"]["timing"]["serviceDeadlineMs"]
            review, reader = Mock(side_effect=AssertionError), Mock(side_effect=AssertionError)
            for key, value, stage in (
                    ("provider", dict(host, unconfirmed=dict(host["unconfirmed"], more=True)), "PROVIDER_OBSERVATIONS"),
                    ("provider", dict(host, pollPlan=dict(host["pollPlan"], beforeConfirmation=["PENDING"])),
                     "PROVIDER_OBSERVATIONS"),
                    ("transport", dict(transport, requestDeadlineMs=deadline, closeGraceMs=1), "LOOKUP_TRANSPORT"),
                    ("transport", dict(transport, handshakeDeadlineMs=transport["requestDeadlineMs"] + 1),
                     "LOOKUP_TRANSPORT")):
                changes = dict(options, observations=dict(observed, **{key: value}))
                with self.subTest(key=key, stage=stage):
                    with self.assertRaises(ValueError):
                        GENERATOR["prepare_fixture_purchase"](original, returned, **changes, review_lookup=review,
                                                               read_lookup=reader, mark_stage=obs.stages.append)
                    self.assertEqual(obs.stages[-1], stage)
            review.assert_not_called()
            reader.assert_not_called()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_fixture_purchase_counts_retained_pem_line_breaks_before_lookup_review(self):
        with self.installed_task() as obs:
            raw, _, _ = self.message_inputs()
            original, returned, options, _, message = self.fixture_purchase_inputs(raw)
            pem = lookup_ca_at_limit()
            selected = json.loads(original)
            for ca in (pem, pem.replace("AAAA", "AA\nAA", 1)):
                selected["scenario"]["buyer"]["publicCaPem"] = ca
                selection = encode(selected)
                plan = encode(self.pin_plan_cli(selection, returned))
                review = Mock(side_effect=lambda line, query: (pin(line)["sha256"], pin(query)["sha256"]))
                reader = Mock(return_value=(bytes(32), {message: bytes(64)}))
                prepare = partial(GENERATOR["prepare_fixture_purchase"], selection, returned,
                                  **dict(options, selection_sha256=pin(selection)["sha256"],
                                         commit_plan_sha256=pin(plan)["sha256"]),
                                  review_lookup=review, read_lookup=reader, mark_stage=obs.stages.append)
                if ca == pem:
                    line, material = prepare()
                    self.assertEqual(line + material + original, raw)
                    reader.assert_called_once_with(message)
                else:
                    with self.assertRaises(ValueError):
                        prepare()
                    self.assertEqual(obs.stages[-1], "LOOKUP_TRANSPORT")
                    review.assert_not_called()
                    reader.assert_not_called()
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_fixture_purchase_checks_both_approvals_and_exact_lookup_response(self):
        with self.installed_task() as obs:
            raw, args, _ = self.message_inputs()
            original, returned, options, lookup, message = self.fixture_purchase_inputs(raw)
            material = raw.split(b"\n", 2)[1] + b"\n"
            approval = (args["material_sha256"], pin(lookup)["sha256"])
            exported = CANDIDATE["prepare_lookup_message"](io.BytesIO(material + original),
                selection_sha256=options["selection_sha256"], material_sha256=approval[0], lookup_sha256=approval[1])
            review, reader = Mock(), Mock()
            prepare = partial(GENERATOR["prepare_fixture_purchase"], original, returned, **options,
                              review_lookup=review, read_lookup=reader, mark_stage=obs.stages.append)
            # Reuse the reviewed projections while varying only the two owner callbacks.
            with patch.dict(CANDIDATE, plan_fixture_lookup=Mock(return_value=(material, lookup)),
                            prepare_lookup_message=Mock(return_value=exported)):
                for decision in (None, ("0" * 64, approval[1]), (approval[0], "0" * 64)):
                    review.return_value = decision
                    with self.assertRaises(ValueError):
                        prepare()
                    self.assertEqual(obs.stages[-1], "LOOKUP_REVIEW")
                CANDIDATE["prepare_lookup_message"].assert_not_called()
                reader.assert_not_called()
                review.return_value = approval
                signatures = {message: bytes(64)}
                for label, response in (
                        ("absent", None), ("short key", (bytes(31), signatures)), ("empty", (bytes(32), {})),
                        ("foreign message", (bytes(32), {message + b"\n": bytes(64)})),
                        ("surplus", (bytes(32), {**signatures, b"other": bytes(64)})),
                        ("view", (bytes(32), {message: memoryview(bytes(64))})),
                        ("short", (bytes(32), {message: bytes(63)})), ("long", (bytes(32), {message: bytes(65)}))):
                    reader.return_value = response
                    with self.subTest(response=label), self.assertRaises(ValueError):
                        prepare()
                    self.assertEqual(obs.stages[-1], "LOOKUP_RESPONSE")
                    reader.assert_called_with(message)
                reader.return_value = (b"B" * 32, signatures)
                with self.assertRaises(ValueError):
                    prepare()
                self.assertEqual(obs.stages[-1], "LOOKUP_CAPABILITY")
            self.assertFalse(obs.packages)
            self.task.write.assert_not_called()

    def test_fixture_generator_rejects_unbound_lookup_bytes_before_registration(self):
        with self.installed_task() as obs, self.fresh_layout() as layout:
            raw, args, _ = self.message_inputs()
            line, tail = raw.split(b"\n", 1)
            selected = json.loads(line)
            port = Mock(side_effect=AssertionError)
            args.update(read_signatures=port, review_channel=port, review_staging=port, provision_layout=True)
            for change in (dict(publicKey="B" + "A" * 42), dict(publicKey="A" * 42 + "B"),
                           dict(publicKey="A" * 43 + "="), dict(signature="A" * 85 + "B"),
                           dict(signature="A" * 85)):
                edited = encode(dict(selected, proof=dict(selected["proof"], **change)))
                with self.subTest(field=next(iter(change))), self.assertRaises(ValueError):
                    GENERATOR["generate_clean_fixtures"](self.task, io.BytesIO(edited + tail),
                        **dict(args, observations_sha256=pin(edited)["sha256"]))
                self.assertEqual(obs.stages[-1], "LOOKUP_CAPABILITY")
            self.assertFalse(layout.files or layout.objects or obs.packages)
            self.task.write.assert_not_called()
            port.assert_not_called()

    def test_fixture_generator_refuses_wrong_message_sets_without_staging_or_fallback(self):
        with self.installed_task() as obs:
            raw, args, request = self.message_inputs()
            channel = encode(self.plan_cli(request, "--plan-task-channel"))
            digest = pin(channel)["sha256"]
            services = self.service_batch_cli(channel, request, 33, messages=True)
            observer = encode(self.observer_message_cli(channel, request))
            reply = dict(issuedAt=15, validUntil=75, messageSha256=pin(observer)["sha256"], signature="A" * 86)
            messages = [b64decode(item["messageBase64"]) for line in services for item in json.loads(line)["messages"]]
            complete = dict.fromkeys(messages, bytes(64))
            partial = dict(complete)
            del partial[messages[-1]]
            stopped = Mock(side_effect=AssertionError)
            args.update(review_channel=Mock(return_value=digest), review_staging=stopped)
            with patch.dict(CANDIDATE, plan_installed_channel=self.channel_stub(request, channel),
                            prepare_channel_messages=Mock(return_value=(services, observer)),
                            plan_installed_from_channel=stopped):
                for table in (partial, {**complete, b"extra": bytes(64)}, {**partial, b"foreign": bytes(64)},
                              {**partial, messages[-1]: bytes(63)}, {**partial, messages[-1]: bytes(65)},
                              {**partial, messages[-1]: bytearray(64)}, list(complete.items())):
                    reader = Mock(return_value=(table, reply))
                    with self.assertRaises(ValueError):
                        GENERATOR["generate_clean_fixtures"](self.task, io.BytesIO(raw), **args, read_signatures=reader)
                    reader.assert_called_once_with(tuple(messages), observer)
                    self.assertEqual(obs.stages[-1], "FIXTURE_RESPONSES")
            self.task.write.assert_not_called()
            stopped.assert_not_called()

    def test_fixture_generator_declines_invalid_inputs_before_layout_or_owner_calls(self):
        with self.installed_task() as obs, self.fresh_layout() as layout:
            raw, args, _ = self.generator_inputs()
            port = Mock(side_effect=AssertionError)
            args.update(provision_layout=True, review_channel=port, read_responses=port, review_staging=port)
            for change, stage in ((dict(read_signatures=port), "FIXTURE_INPUTS"),
                                  (dict(read_responses=None), "FIXTURE_INPUTS"),
                                  (dict(batch_size=True), "FIXTURE_INPUTS"), (dict(parts={}), "PRIVATE_PINS"),
                                  (dict(observations_sha256="0" * 64), "PURCHASE_OBSERVATIONS"),
                                  (dict(total_ms=1), "PROFILE_LIMITS"), (dict(profile_limits={}), "PROFILE_LIMITS"),
                                  (dict(valid_until=15), "OBSERVER_WINDOW"), (dict(issued_at=False), "OBSERVER_WINDOW")):
                with self.subTest(stage=stage), self.assertRaises(ValueError):
                    GENERATOR["generate_clean_fixtures"](self.task, io.BytesIO(raw), **dict(args, **change))
                self.assertEqual(obs.stages[-1], stage)
            obs.now = 74500
            with self.assertRaises(ValueError):
                GENERATOR["generate_clean_fixtures"](self.task, io.BytesIO(raw), **args)
            self.assertEqual(obs.stages[-1], "FUNDING_WINDOW")
            self.assertFalse(obs.packages or layout.files or layout.objects)
            self.task.write.assert_not_called()
            port.assert_not_called()

    def test_fixture_generator_stops_before_each_layout_write_when_funding_time_runs_out(self):
        for completed in range(3):
            with self.subTest(completed=completed), self.installed_task() as obs, self.fresh_layout() as layout:
                raw, args, _ = self.generator_inputs()
                stopped = Mock(side_effect=AssertionError)
                obs.now = 74499

                def mark(stage):
                    obs.stages.append(stage)
                    if (not completed and stage == "RPC_CYCLE") or (
                            completed and stage == "LAYOUT_PRESERVE" and self.task.write.call_count == completed):
                        obs.now = 74500

                args.update(provision_layout=True, mark_stage=mark, review_channel=stopped,
                            read_responses=stopped, review_staging=stopped)
                with self.assertRaises(ValueError):
                    GENERATOR["generate_clean_fixtures"](self.task, io.BytesIO(raw), **args)
                self.assertEqual(obs.stages[-1], "FUNDING_WINDOW")
                self.assertEqual((self.task.write.call_count, self.task.preserve.call_count), (completed, completed))
                self.assertEqual((len(layout.objects), len(layout.files)), (int(completed > 0), 0))
                stopped.assert_not_called()

    def test_fixture_generator_preserves_inventory_on_channel_refusal_without_fetching_responses(self):
        with self.installed_task() as obs, self.fresh_layout() as layout:
            raw, args, _ = self.generator_inputs()
            refused = Mock(return_value="0" * 64)
            port = Mock(side_effect=AssertionError)
            with self.assertRaises(ValueError):
                GENERATOR["generate_clean_fixtures"](self.task, io.BytesIO(raw), **args, provision_layout=True,
                    review_channel=refused, read_responses=port, review_staging=port)
            self.assertEqual(obs.stages[-1], "CHANNEL_REVIEW")
            self.assertEqual((len(layout.objects), len(layout.files), self.task.write.call_count), (1, 0, 3))
            refused.assert_called_once()
            port.assert_not_called()

    def test_channel_minimum_includes_private_frames_before_the_first_layout_write(self):
        with self.installed_task() as obs, self.fresh_layout() as layout:
            raw, args, request = self.generator_inputs()
            plan = self.plan_cli(request, "--plan-task-channel")
            floor = int(json.loads(json.loads(request)["hostReceipt"])["requiredFreeBytes"])
            fixed = [*plan["taskProfilePins"].values(), *RUNNER["synthetic_fixture_pins"](args["parts"]).values(),
                     plan["fundingCommandsPin"], plan["rpcFixturePin"]]
            minimum = floor + sum(row["bytes"] for row in fixed) + plan["buyerChannelBytes"]["output"]
            obs.available = minimum - 1
            stopped = Mock(side_effect=AssertionError)
            with self.assertRaises(GENERATOR["CapacityError"]) as refusal:
                GENERATOR["generate_clean_fixtures"](self.task, io.BytesIO(raw), **args, provision_layout=True,
                    review_channel=stopped, read_responses=stopped, review_staging=stopped)
            self.assertEqual(obs.stages[-1], "CHANNEL_CAPACITY")
            self.assertEqual((refusal.exception.required_bytes, refusal.exception.shortfall_bytes), (minimum, 1))
            stopped.assert_not_called()
            self.task.write.assert_not_called()
            self.task.preserve.assert_not_called()
            self.assertEqual(list(layout.dirs), [self.task.scratch])

    def test_fixture_space_loss_after_channel_review_stops_before_collecting_responses(self):
        with self.installed_task() as obs, self.fresh_layout() as layout:
            raw, args, _ = self.generator_inputs()
            stopped = Mock(side_effect=AssertionError("response reader entered"))

            def review(request, line):
                nonlocal required
                host = json.loads(json.loads(request)["hostReceipt"])
                planned = json.loads(line)
                # The full reply transcript includes its funding prefix. Only the
                # command prefix is fixed before service authorizations arrive.
                required = (int(host["requiredFreeBytes"]) + planned["buyerChannelBytes"]["output"]
                            + planned["fundingCommandsPin"]["bytes"] + planned["rpcFixturePin"]["bytes"]
                            + sum(item["bytes"] for item in planned["taskProfilePins"].values())
                            + sum(item["bytes"] for item in RUNNER["synthetic_fixture_pins"](args["parts"]).values()))
                obs.available = required - 1
                return pin(line)["sha256"]

            required = None
            with self.assertRaises(ValueError) as refusal:
                GENERATOR["generate_clean_fixtures"](self.task, io.BytesIO(raw), **args, provision_layout=True,
                    review_channel=review, read_responses=stopped, review_staging=stopped)
            stopped.assert_not_called()
            self.assertEqual(obs.stages[-1], "FIXTURE_CAPACITY")
            self.assertEqual((len(layout.objects), len(layout.files), self.task.write.call_count), (1, 0, 3))
            error = refusal.exception
            self.assertIsInstance(error, GENERATOR["CapacityError"])
            self.assertEqual((error.required_bytes, error.available_bytes, error.shortfall_bytes),
                             (required, required - 1, 1))

    def test_fixture_capacity_uses_the_known_bytes_then_the_complete_handoff_plan(self):
        with self.installed_task() as obs:
            raw, args, request = self.generator_inputs()
            channel = encode(self.plan_cli(request, "--plan-task-channel"))
            selection, staging, manifest = self.channel_cli(channel, self.response_line(channel), request, refusal=True)
            plan, pins = json.loads(staging), json.loads(manifest)["fixturePins"]
            full = int(plan["requiredBeforeStagingBytes"])
            known = ("runProfile", "providerProfile", "rpcFixture", "runReplies", "credential", "providerTls", "rpcTls")
            minimum = (int(plan["requiredAfterStagingBytes"]) + sum(pins[k]["bytes"] for k in known)
                       + json.loads(channel)["fundingCommandsPin"]["bytes"])
            self.assertLess(minimum, full - 1)
            stopped = Mock(side_effect=AssertionError)
            reader = Mock(return_value=(dict(batchSize=33), dict(messageSha256=pin(b"observer")["sha256"])))
            args.update(review_channel=Mock(return_value=pin(channel)["sha256"]), read_responses=reader,
                        review_handoff_refusal=stopped, review_staging=stopped)
            generate = GENERATOR["generate_handoff_refusal_fixtures"]
            with patch.dict(CANDIDATE, plan_installed_channel=self.channel_stub(request, channel),
                            prepare_channel_messages=Mock(return_value=((), b"observer")),
                            plan_installed_from_channel=Mock(return_value=(selection, staging))):
                # A rise in live capacity cannot change the reviewed host receipt.
                old = json.loads(request)
                old["hostReceipt"] = encode(dict(json.loads(old["hostReceipt"]),
                                                 availableBytes=str(minimum - 1))).decode()
                with patch.dict(CANDIDATE, plan_installed_channel=self.channel_stub(encode(old), channel)), \
                        self.assertRaises(GENERATOR["CapacityError"]) as stale:
                    generate(self.task, io.BytesIO(raw), **args)
                self.assertEqual((obs.stages[-1], stale.exception.shortfall_bytes), ("CHANNEL_CAPACITY", 1))
                with patch.dict(CANDIDATE["RUNNER"], spending_available_bytes=Mock(side_effect=OSError)), \
                        self.assertRaises(OSError):
                    generate(self.task, io.BytesIO(raw), **args)
                self.assertEqual(obs.stages[-1], "FIXTURE_SPACE_READ")
                args["review_channel"].assert_not_called()
                reader.assert_not_called()

                def lose_space(*_):
                    obs.available -= 1
                    return pin(staging)["sha256"]

                for available in (minimum, full - 1, full):
                    with self.subTest(available=available):
                        obs.available = available
                        reader.reset_mock()
                        review = Mock(side_effect=lose_space)
                        with self.assertRaises(GENERATOR["CapacityError"]) as refusal:
                            generate(self.task, io.BytesIO(raw), **dict(args, review_staging=review))
                        reader.assert_called_once()
                        self.assertEqual(obs.stages[-1], "FIXTURE_CAPACITY")
                        self.assertEqual(refusal.exception.required_bytes, full)
                        self.assertEqual(refusal.exception.shortfall_bytes, full - obs.available)
                        self.assertEqual(review.call_count, int(available == full))
            stopped.assert_not_called()
            self.task.write.assert_not_called()

    def test_fixture_generator_rechecks_registered_observers_before_reading_responses(self):
        with self.installed_task() as obs, self.fresh_layout() as layout:
            raw, args, _ = self.generator_inputs()
            reader, staging = Mock(side_effect=AssertionError), Mock(side_effect=AssertionError)

            def review(_request, channel):
                layout.dirs[self.task.scratch / "provider" / "observers"].st_ino += 50
                return pin(channel)["sha256"]

            with self.assertRaises(ValueError):
                GENERATOR["generate_clean_fixtures"](
                    self.task, io.BytesIO(raw), **args, provision_layout=True,
                    review_channel=review, read_responses=reader, review_staging=staging)
            self.assertEqual(obs.stages[-1], "FIXTURE_TASK")
            reader.assert_not_called()
            staging.assert_not_called()
            self.assertEqual((self.task.write.call_count, self.task.preserve.call_count), (3, 3))
            self.assertFalse(layout.files)

    def test_fixture_generator_rechecks_owner_across_reviews_and_never_retries(self):
        with self.installed_task() as obs:
            raw, args, request = self.generator_inputs()
            channel = encode(self.plan_cli(request, "--plan-task-channel"))
            digest = pin(channel)["sha256"]
            groups = self.service_batch_cli(channel, request, 33)
            proofs = self.inert_replies(groups, 33)
            observer = encode(self.observer_message_cli(channel, request))
            reply = dict(issuedAt=15, validUntil=75, messageSha256=pin(observer)["sha256"], signature="A" * 86)
            args.update(review_channel=Mock(return_value=digest), read_responses=Mock(return_value=(proofs, reply)),
                        review_staging=Mock(return_value=None))
            generate = GENERATOR["generate_clean_fixtures"]
            with self.assertRaises(ValueError):
                generate(self.task, io.BytesIO(raw), **args)
            self.assertEqual(obs.stages[-1], "STAGING_REVIEW")
            for key in ("review_channel", "read_responses", "review_staging"):
                args[key].assert_called_once()

            def replace_task(*_):
                obs.device += 1
                return digest

            def replace_parts(*_):
                args["parts"]["credential"] = b"x" * 32
                return digest

            def expire(*_):
                obs.now = 74500
                return proofs, reply

            with patch.dict(CANDIDATE, plan_installed_channel=self.channel_stub(request, channel),
                            prepare_channel_messages=Mock(return_value=((), observer)),
                            plan_installed_from_channel=Mock(side_effect=AssertionError)):
                for change, expected in (
                    (dict(review_channel=replace_task), "FIXTURE_TASK"),
                    (dict(read_responses=lambda *_: (dict(proofs, batchSize=25), reply)), "FIXTURE_RESPONSES"),
                    (dict(read_responses=lambda *_: (proofs, dict(reply, messageSha256="a" * 64))), "FIXTURE_RESPONSES"),
                    (dict(read_responses=expire), "FUNDING_WINDOW"),
                    (dict(review_channel=replace_parts), "PRIVATE_PINS"),
                ):
                    obs.now = 0
                    with self.subTest(stage=expected), self.assertRaises(ValueError):
                        generate(self.task, io.BytesIO(raw), **dict(args, **change))
                    self.assertEqual(obs.stages[-1], expected)
            self.task.write.assert_not_called()

    @contextmanager
    def fresh_layout(self):
        """Simulate registration and promotion without using an actual store or filesystem."""
        runner = CANDIDATE["RUNNER"]
        env = runner["prepare_host_inputs"].__globals__
        root = self.task.scratch
        layout = SimpleNamespace(dirs={root: SimpleNamespace(st_dev=123, st_ino=1)}, files={}, objects={})

        def write(name, raw, *, disposable):
            self.assertIs(disposable, False)
            target = root / name
            self.assertFalse(layout.files)
            for parent in reversed(target.parents):
                if root in parent.parents:
                    layout.dirs.setdefault(parent, SimpleNamespace(st_dev=123, st_ino=len(layout.dirs) + 1))
            layout.files[target] = raw
            return target

        def preserve(target, *, expected_sha, expected_bytes):
            raw = layout.files[target]
            self.assertEqual(pin(raw), dict(sha256=expected_sha, bytes=expected_bytes))
            layout.objects[expected_sha] = layout.files.pop(target)
            return pin(raw)

        def children(path):
            return (child for child in (*layout.dirs, *layout.files) if child.parent == path)

        ports = dict(private_store_directory=layout.dirs.__getitem__, binary_pin=env["binary_pin"],
                     spending_available_bytes=env["spending_available_bytes"])
        with patch.object(self.task, "write", Mock(side_effect=write)), \
                patch.object(self.task, "preserve", Mock(side_effect=preserve), create=True), \
                patch.object(Path, "iterdir", children), patch.dict(env, **ports), \
                patch.dict(runner, checked=lambda path, cap, private: layout.files[path], **ports), \
                patch.dict(CANDIDATE["main"].__globals__, sys=env["sys"]):
            yield layout

    def fresh_channel(self, **changes):
        args = {**self.channel_args, "provision_layout": True, **changes}
        return CANDIDATE["plan_installed_channel"](self.task, **args)

    def check_fresh(self, **changes):
        inputs = {k: v for k, v in self.channel_args.items() if k not in ("workload", "bundle_input", "channel_input")}
        return GENERATOR["check_fresh_task"](self.task, **{**inputs, **changes})

    def test_fresh_task_checks_the_layout_floor_without_a_purchase_or_writes(self):
        with self.installed_task() as obs, self.fresh_layout() as layout, \
                patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)):
            host = json.loads(self.template["hostReceipt"])
            required = int(host["requiredFreeBytes"]) + 2 * len(CANDIDATE["LAYOUT_BYTES"])
            obs.available = required
            report = self.check_fresh()
            self.assertEqual(report["status"], "FRESH_TASK_INPUTS_MATCHED")
            self.assertEqual(report["runtimeBinaryPin"], obs.runtime)
            self.assertEqual(report["filePolicy"], host["filePolicy"])
            self.assertEqual(report["layoutRequiredBytes"], str(required))
            self.assertEqual(report["availableBytes"], str(required))
            self.assertEqual(report["applicationProgramsExecuted"], 0)
            self.assertEqual(report["nativeAcceptance"], "NOT_ESTABLISHED")
            self.assertNotIn(str(self.task.scratch), encode(report).decode())
            self.assertNotIn(self.channel_args["node_path"], encode(report).decode())
            checked = report["installation"]
            self.assertEqual(checked["sourcePinsSha256"], self.channel_args["source_pins_sha256"])
            self.assertEqual(checked["moduleAdmission"], "NOT_ESTABLISHED")
            self.assertEqual((len(obs.packages), len(set(obs.packages)), checked["packageFilesChecked"],
                              checked["packageManifestsChecked"], checked["catalogsChecked"]), (404, 404, 404, 77, 2))
            self.assertEqual(list(layout.dirs), [self.task.scratch])
            self.task.write.assert_not_called()
            self.task.preserve.assert_not_called()

    def test_fresh_task_distinguishes_a_measured_shortfall_from_an_unreadable_device(self):
        with self.installed_task() as obs, self.fresh_layout():
            required = int(json.loads(self.template["hostReceipt"])["requiredFreeBytes"]) + 2 * len(
                CANDIDATE["LAYOUT_BYTES"])
            obs.available = required - 1
            with self.assertRaises(GENERATOR["LayoutCapacityError"]) as refusal:
                self.check_fresh()
            error = refusal.exception
            self.assertEqual(obs.stages[-1], "LAYOUT_CAPACITY")
            self.assertEqual((error.available_bytes, error.required_bytes, error.shortfall_bytes),
                             (required - 1, required, 1))
            with patch.dict(CANDIDATE["RUNNER"], spending_available_bytes=Mock(side_effect=OSError)), \
                    self.assertRaises(OSError):
                self.check_fresh()
            self.assertEqual(obs.stages[-1], "LAYOUT_SPACE_READ")
            self.task.write.assert_not_called()
            self.task.preserve.assert_not_called()

    def test_fresh_task_stops_before_any_layout_or_command_on_a_package_format_mismatch(self):
        def changed(name, size):
            if name == "node_modules/@noble/hashes/esm/package.json":
                return b'{}'.ljust(size)
            return package_bytes(name, size)

        for start in (self.check_fresh, self.fresh_channel):
            with self.subTest(start=start.__name__), self.installed_task(package_source=changed) as obs, \
                    self.fresh_layout() as layout, \
                    patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)):
                with self.assertRaises(ValueError):
                    start()
                self.assertEqual(obs.stages[-1], "PACKAGE_003_FORMAT")
                self.assertEqual(list(layout.dirs), [self.task.scratch])
                self.task.write.assert_not_called()
                self.task.preserve.assert_not_called()

    def test_fresh_task_rechecks_the_initial_root_across_installation_and_measurement(self):
        for step, fault in (("SOURCE_PINS", "inode"), ("RUNTIME_MATCH", "entry"),
                            ("LAYOUT_SPACE_READ", "device"), ("LAYOUT_CAPACITY", "binding")):
            for check in (self.check_fresh, self.fresh_channel):
                with self.subTest(step=step, check=check.__name__), self.installed_task() as obs, \
                        self.fresh_layout() as layout:
                    def mark(stage):
                        obs.stages.append(stage)
                        if stage == step:
                            root = self.task.scratch
                            if fault == "inode":
                                layout.dirs[root].st_ino += 1
                            elif fault == "entry":
                                layout.files[root / "other"] = b""
                            elif fault == "device":
                                layout.dirs[root].st_dev += 1
                            else:
                                os.environ["SPV_TASK_SCRATCH"] = "/other"

                    with self.assertRaises(ValueError):
                        check(mark_stage=mark)
                    self.assertEqual(obs.stages[-1], "FRESH_TASK_IDENTITY")
                    self.assertNotIn("LAYOUT_WRITE", obs.stages)
                    self.task.write.assert_not_called()
                    self.task.preserve.assert_not_called()

    def test_fresh_task_check_cannot_replace_live_installation_and_capacity_checks(self):
        with self.installed_task() as obs, self.fresh_layout():
            with self.assertRaises(ValueError):
                self.check_fresh(reserved_bytes="-1")
            self.assertFalse(obs.packages)
            with self.assertRaises(ValueError):
                self.check_fresh(source_pins_sha256="0" * 64)
            self.assertEqual(obs.stages[-1], "SOURCE_PLAN")
            with self.assertRaises(ValueError):
                self.check_fresh(runtime_pin=pin(bytes(122)))
            self.assertEqual(obs.stages[-1], "RUNTIME_MATCH")
            self.check_fresh()
            obs.missing = 404
            for check in (self.check_fresh, self.fresh_channel):
                with self.assertRaises(FileNotFoundError):
                    check()
                self.assertEqual(obs.stages[-1], "PACKAGE_404_MISSING")
            obs.missing = None
            obs.available = 0
            with self.assertRaises(GENERATOR["LayoutCapacityError"]):
                self.fresh_channel()
            self.task.write.assert_not_called()
            self.task.preserve.assert_not_called()

    def test_fresh_channel_refuses_bad_purchase_before_any_layout_write(self):
        for path, value, stage in (
            ("accountBlock.amount", "6", "ORIGINAL_PAYMENT"),
            ("query.proof.maxCostUnits", True, "GRANT_QUERY"),
            ("provider.pollPlan.confirmationDetail.momentumHash", "1" * 64, "RPC_CYCLE"),
            ("observerPages.pages", [], "OBSERVER_PAGES"),
        ):
            compact, _ = self.purchase_channel()
            purchase = target = compact["purchaseInput"]
            *parents, key = path.split(".")
            for name in parents:
                target = target[name]
            target[key] = value
            with self.subTest(path=path), self.installed_task() as obs, self.fresh_layout() as layout:
                with self.assertRaises(ValueError):
                    self.fresh_channel(bundle_input=None, channel_input=None, purchase_input=purchase)
                self.assertEqual(obs.stages[-1], stage)
                self.task.write.assert_not_called()
                self.task.preserve.assert_not_called()
                self.assertEqual((list(layout.dirs), layout.files, layout.objects), ([self.task.scratch], {}, {}))

    def test_fresh_channel_checks_expanded_profiles_and_frames_before_registration(self):
        bundle = self.channel_input["bundleInput"]
        channel = self.channel_input["channelInput"]
        buyer = json.loads(bundle["runProfile"])
        buyer["spendingFile"]["allowedRoot"] = "/other"
        for changes, stage in (
            (dict(bundle_input=dict(bundle, runProfile=encode(buyer)[:-1].decode())), "HOST_INPUTS"),
            (dict(channel_input=dict(channel, originalPayment="{}")), "FUNDING_FRAMES"),
            (dict(channel_input=dict(channel, rpcCycle="{}")), "RPC_CYCLE"),
        ):
            with self.subTest(stage=stage), self.installed_task() as obs, self.fresh_layout():
                with self.assertRaises(ValueError):
                    self.fresh_channel(**changes)
                self.assertEqual(obs.stages[-1], stage)
                self.task.write.assert_not_called()
                self.task.preserve.assert_not_called()

    def test_fresh_channel_projects_once_and_binds_only_the_post_layout_observation(self):
        compact, _ = self.purchase_channel()
        data = CANDIDATE["main"].__globals__["node_line"]
        calls = []
        with self.installed_task() as obs, self.fresh_layout():
            def project(*args):
                self.task.write.assert_not_called()
                calls.append(args[0][-1])
                return data(*args)

            def mark(stage):
                obs.stages.append(stage)
                if stage == "LAYOUT_WRITE":
                    obs.available -= 4096

            initial = obs.available
            with patch.dict(CANDIDATE["main"].__globals__, node_line=project):
                raw, line = self.fresh_channel(bundle_input=None, channel_input=None,
                    purchase_input=compact["purchaseInput"], mark_stage=mark)
            self.assertEqual(self.task.write.call_count, 3)
            self.assertEqual(self.task.preserve.call_count, 3)
            self.assertEqual(calls.count("--unsigned-block"), 1)
            self.assertEqual(calls.count("--prepare-funding-frames"), 1)
            self.assertEqual(calls.count("--prepare-rpc-fixture"), 1)
            self.assertEqual(calls.count("--plan-observer-request"), 1)
            receipt = json.loads(compact["hostReceipt"])
            receipt["availableBytes"] = str(initial - 3 * 4096)
            self.assertEqual(raw, encode(dict(compact, hostReceipt=encode(receipt).decode())))
            self.assertEqual(json.loads(line)["selectionSha256"], pin(raw)["sha256"])
            self.assertEqual(line, encode(self.plan_cli(raw, "--plan-task-channel")))

    def test_expanded_channel_rechecks_space_between_promotions_and_on_the_final_host(self):
        # Assemble the independent v3 template with this task's paths.
        source = encode(self.template)
        manifest, _ = CANDIDATE["prepare_candidate"](io.BytesIO(source), pin(source)["sha256"])
        pins = json.loads(manifest)["fixturePins"]
        floor = int(json.loads(self.template["hostReceipt"])["requiredFreeBytes"])
        minimum = (floor + self.channel["fundingCommandsPin"]["bytes"]
                   + sum(pins[key]["bytes"] for key in ("runProfile", "providerProfile", "rpcFixture", "runReplies")))
        for stop in (1, 2, 3, None):
            with self.subTest(stop=stop), self.installed_task() as obs, self.fresh_layout() as layout:
                obs.available = minimum
                preserve = self.task.preserve.side_effect

                def promote(*args, **kwargs):
                    result = preserve(*args, **kwargs)
                    if self.task.preserve.call_count == stop:
                        obs.available -= 1
                    return result

                self.task.preserve.side_effect = promote
                if stop is None:
                    raw, _ = self.fresh_channel()
                    self.assertEqual(json.loads(json.loads(raw)["hostReceipt"])["availableBytes"], str(minimum))
                else:
                    with self.assertRaises(GENERATOR["CapacityError"]) as refusal:
                        self.fresh_channel()
                    self.assertEqual(obs.stages[-1], "CHANNEL_CAPACITY")
                    self.assertEqual((refusal.exception.required_bytes, refusal.exception.shortfall_bytes), (minimum, 1))
                self.assertEqual(self.task.write.call_count, stop or 3)
                self.assertEqual(self.task.preserve.call_count, stop or 3)
                self.assertEqual((len(layout.objects), len(layout.files)), (1, 0))

    def test_fresh_channel_rechecks_prerequisites_between_projection_and_first_write(self):
        for change, stage in (("package", "PACKAGE_404_MISSING"), ("runtime", "RUNTIME_MATCH"),
                              ("capacity", "LAYOUT_CAPACITY"), ("identity", "LAYOUT_WRITE")):
            with self.subTest(change=change), self.installed_task() as obs, self.fresh_layout() as layout:
                def mark(name):
                    obs.stages.append(name)
                    if name == "RPC_CYCLE":
                        if change == "package":
                            obs.missing = 404
                        elif change == "runtime":
                            obs.runtime = pin(bytes(125))
                        elif change == "capacity":
                            obs.available = 0
                        else:
                            layout.dirs[self.task.scratch].st_ino += 1

                with self.assertRaises((ValueError, FileNotFoundError)):
                    self.fresh_channel(mark_stage=mark)
                self.assertEqual(obs.stages[-1], stage)
                self.task.write.assert_not_called()
                self.task.preserve.assert_not_called()

    def test_fresh_channel_reserves_space_for_the_final_host_line_before_writing(self):
        compact, expanded = self.purchase_channel()
        for source, args, expected in (
            (self.channel_input, {}, "SELECTION"),
            (expanded, dict(purchase_input=compact["purchaseInput"], bundle_input=None, channel_input=None),
             "PURCHASE_INPUT"),
        ):
            limit = len(encode(source)) - 1
            with self.subTest(expected=expected), self.installed_task() as obs, self.fresh_layout(), \
                    patch.dict(CANDIDATE["main"].__globals__, LIMIT=limit):
                with self.assertRaises(ValueError):
                    self.fresh_channel(**args)
                self.assertEqual(obs.stages[-1], expected)
                self.task.write.assert_not_called()
                self.task.preserve.assert_not_called()

    def test_fresh_channel_requires_the_observed_device_to_reproduce_the_projected_profiles(self):
        runner = CANDIDATE["RUNNER"]
        observe = runner["prepare_host_inputs"]

        def other_device(*args, **kwargs):
            receipt = observe(*args, **kwargs)
            receipt["filePolicy"]["expectedDevice"] = "456"
            return receipt

        with self.installed_task() as obs, self.fresh_layout() as layout, \
                patch.dict(runner, prepare_host_inputs=other_device):
            with self.assertRaises(ValueError):
                self.fresh_channel()
            self.assertEqual(obs.stages[-1], "HOST_INPUTS")
            self.assertEqual(self.task.write.call_count, 3)
            self.assertEqual((len(layout.objects), len(layout.files)), (1, 0))

    def test_fresh_layout_preserves_one_inventory_and_stages_the_original_candidate(self):
        with self.installed_task() as obs:
            with self.fresh_layout() as layout:
                request, line = self.fresh_channel()
                self.assertEqual((request, line), (encode(self.channel_input), encode(self.channel)))
                names = ["budget", "funding", "provider", "provider/observers"]
                inventory = encode(dict(version=1, directories=names))
                self.assertEqual(layout.objects, {pin(inventory)["sha256"]: inventory})
                self.assertEqual(layout.files, {})
                self.assertEqual(set(layout.dirs), {self.task.scratch / name for name in [".", *names]})
                self.assertEqual([call.args[0] for call in self.task.write.call_args_list],
                                 ["budget/layout.json", "funding/layout.json", "provider/observers/layout.json"])
                self.assertEqual(self.task.preserve.call_count, 3)
                self.assertEqual(len(obs.packages), 2 * 404)
            selected = self.channel_candidate
            raw, plan = CANDIDATE["plan_installed_candidate"](self.task, request, service_plan_sha256=pin(line)["sha256"],
                service_headers_by_id=selected["serviceHeadersById"], profile_plan=selected["bundleInput"]["profilePlan"],
                observer_input=selected["observerInput"], bootstrap_ms=selected["bootstrapMs"],
                total_ms=selected["totalMs"], parts=self.parts)
            self.assertEqual(raw, encode(selected))
            result = CANDIDATE["stage_reviewed_installation"](
                self.task, raw, plan, staging_sha256=pin(plan)["sha256"], parts=self.parts)
            self.assertEqual((len(obs.packages), len(self.files), result["files"]), (3 * 404, 18, 18))
            self.assertEqual(result["manifestPin"], json.loads(plan)["manifestPin"])

    def test_fresh_layout_refuses_before_writing_to_an_unqualified_or_nonempty_task(self):
        with self.installed_task() as obs, self.fresh_layout() as layout:
            for changes in (dict(provision_layout=1), dict(source_pins_sha256="0" * 64),
                            dict(layout_closes_before_ms=True), dict(layout_closes_before_ms=0),
                            dict(layout_closes_before_ms="74500"), dict(layout_closes_before_ms=1, provision_layout=False),
                            dict(runtime_pin=pin(bytes(122)))):
                with self.assertRaises(ValueError):
                    self.fresh_channel(**changes)
            with patch.dict(os.environ, SPV_TASK_SCRATCH="/other"), self.assertRaises(ValueError):
                self.fresh_channel()
            with patch.dict(CANDIDATE["main"].__globals__, sys=SimpleNamespace(platform="other")), \
                    self.assertRaises(ValueError):
                self.fresh_channel()
            with patch.object(self.task, "preserve", None), self.assertRaises(ValueError):
                self.fresh_channel()
            obs.missing = 404
            with self.assertRaises(FileNotFoundError):
                self.fresh_channel()
            obs.missing = None
            obs.available = int(json.loads(self.template["hostReceipt"])["requiredFreeBytes"]) + 2 * len(
                CANDIDATE["LAYOUT_BYTES"]) - 1
            with self.assertRaises(ValueError):
                self.fresh_channel()
            self.assertEqual(obs.stages[-1], "LAYOUT_CAPACITY")
            obs.available = 2**40
            layout.dirs[self.task.scratch / "budget"] = SimpleNamespace(st_dev=123, st_ino=2)
            with self.assertRaises(ValueError):
                self.fresh_channel()
            self.assertEqual(obs.stages[-1], "FRESH_TASK")
            self.task.write.assert_not_called()
            self.task.preserve.assert_not_called()

    def test_fresh_layout_rejects_changed_parent_device_identity_or_contents(self):
        for fault in ("device", "alias", "replacement", "extra", "wrong_path", "bytes"):
            with self.subTest(fault=fault), self.installed_task(), self.fresh_layout() as layout:
                original = self.task.write.side_effect

                def changed(*args, **kwargs):
                    path = original(*args, **kwargs)
                    if fault == "device":
                        layout.dirs[path.parent].st_dev += 1
                    elif fault == "alias":
                        layout.dirs[path.parent].st_ino = 1
                    elif fault == "replacement":
                        layout.dirs[self.task.scratch].st_ino += 10
                    elif fault == "extra":
                        layout.files[path.parent / "other"] = b"other"
                    elif fault == "wrong_path":
                        return self.task.scratch / "other"
                    else:
                        layout.files[path] = b"changed"
                    return path

                self.task.write.side_effect = changed
                with self.assertRaises(ValueError):
                    self.fresh_channel()
                self.task.write.assert_called_once()
                self.task.preserve.assert_not_called()
                self.assertTrue(layout.files)

    def test_fresh_layout_rechecks_the_registered_parents_after_host_observation(self):
        with self.installed_task() as obs, self.fresh_layout() as layout:
            def mark(stage):
                obs.stages.append(stage)
                if stage == "HOST_IDENTITY":
                    layout.dirs[self.task.scratch / "funding"].st_ino += 10

            with self.assertRaises(ValueError):
                self.fresh_channel(mark_stage=mark)
            self.assertEqual(obs.stages[-1], "TASK_LAYOUT")
            self.assertEqual((len(layout.objects), len(layout.files)), (1, 0))

    def test_fresh_layout_never_retries_or_adopts_a_partial_promotion(self):
        for fault in ("interrupted", "wrong_pin", "not_consumed", "capacity"):
            with self.subTest(fault=fault), self.installed_task() as obs, self.fresh_layout() as layout:
                original = self.task.preserve.side_effect

                def changed(path, **kwargs):
                    if fault == "interrupted":
                        raise OSError("interrupted")
                    if fault == "not_consumed":
                        return pin(layout.files[path])
                    receipt = original(path, **kwargs)
                    if fault == "capacity":
                        obs.available = 0
                        return receipt
                    return dict(receipt, sha256="0" * 64)

                self.task.preserve.side_effect = changed
                with self.assertRaises(OSError if fault == "interrupted" else ValueError):
                    self.fresh_channel()
                self.assertEqual(bool(layout.files), fault in ("interrupted", "not_consumed"))
                with self.assertRaises(ValueError):
                    self.fresh_channel()
                self.assertEqual(obs.stages[-1], "FRESH_TASK")
                self.task.write.assert_called_once()
                self.task.preserve.assert_called_once()

    def expected_writes(self):
        roles = {name: role for role, name in RUNNER["FILES"].items()}
        roles["manifest.private.json"] = "manifest"
        return [(name, roles[name]) for name in self.files]

    def installed_plan(self):
        request, line = CANDIDATE["plan_installed_channel"](self.task, **self.channel_args)
        self.assertEqual((request, line), (encode(self.channel_input), encode(self.channel)))
        selected = self.channel_candidate
        raw, plan = CANDIDATE["plan_installed_candidate"](self.task, request, service_plan_sha256=pin(line)["sha256"],
            service_headers_by_id=selected["serviceHeadersById"], profile_plan=selected["bundleInput"]["profilePlan"],
            observer_input=selected["observerInput"], bootstrap_ms=selected["bootstrapMs"],
            total_ms=selected["totalMs"], parts=self.parts)
        self.assertEqual(raw, encode(selected))
        self.assertNotIn(b"provider placeholder", raw)
        self.task.write.assert_not_called()
        return raw, json.loads(plan)

    def installed_stage(self, raw, plan, **changes):
        args = dict(selection_sha256=plan["selectionSha256"], header_sha256=plan["headerPin"]["sha256"],
                    manifest_sha256=plan["manifestPin"]["sha256"], parts=self.parts,
                    mark_stage=self.observed.stages.append)
        return CANDIDATE["stage_installed_candidate"](self.task, io.BytesIO(raw), **{**args, **changes})

    def test_installed_task_rebuilds_the_reviewed_candidate_after_two_package_checks(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            self.assertEqual(len(obs.packages), 404)
            obs.available = int(json.loads(self.template["hostReceipt"])["requiredFreeBytes"]) + plan["stagingBytes"]
            result = self.installed_stage(raw, plan)
        expected = [row["path"] for row in self.plan if row["path"].startswith("node_modules/")]
        self.assertEqual(obs.packages, expected * 2)
        self.assertEqual(obs.stages.count("RUNTIME_MATCH"), 2)
        self.assertEqual(result["manifestPin"], plan["manifestPin"])
        self.assertEqual(result["bytes"], plan["stagingBytes"])
        self.assertEqual((result["files"], result["applicationProgramsExecuted"], result["nativeAcceptance"]),
                         (18, 0, "NOT_ESTABLISHED"))
        self.assertEqual(len(self.files), 18)
        self.assertEqual(pin(self.files["manifest.private.json"]), plan["manifestPin"])

    @contextmanager
    def staged_files(self, obs):
        # Intercept task paths only. Keep the real source and catalog readers.
        env = CANDIDATE["RUNNER"]["check_staged_candidate"].__globals__
        root = self.task.scratch
        reads, stats = [], []
        checked, checked_stat, optional = (env[k] for k in ("checked", "checked_stat", "optional_lstat"))
        stat_method, lstat = Path.stat, Path.lstat

        def read(path, cap, private=False):
            if path.parent != root:
                return checked(path, cap, private)
            reads.append(path.name)
            if path.name not in self.files:
                raise FileNotFoundError()
            return self.read(path, cap, private)

        def metadata(path, cap, private):
            if path.parent != root:
                return checked_stat(path, cap, private)
            stats.append(path.name)
            return self.binary_stat(path, cap, private)

        def lookup(path):
            if root not in path.parents:
                return optional(path)
            return self.info if path.parent == root and path.name in self.files else self.lookup(path)

        clock = SimpleNamespace(time_ns=lambda: obs.now * 1000000)
        forbidden = Mock(side_effect=AssertionError("file check attempted execution or output"))
        with patch.dict(env, checked=read, checked_stat=metadata, optional_lstat=lookup, time=clock,
                        bounded_stage=forbidden, save=forbidden, exchange=forbidden), \
                patch.object(Path, "stat", lambda path, **kw: self.info if path == root else stat_method(path, **kw)), \
                patch.object(Path, "lstat", lambda path: self.info if path == root else lstat(path)):
            yield reads, stats
        forbidden.assert_not_called()

    def test_staged_files_match_cli_with_no_environment_override_or_binary_read(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            obs.now = int(plan["fundingStartWindowMs"]["opensAt"])
            line = encode(plan)
            runner = CANDIDATE["RUNNER"]
            with self.staged_files(obs) as (reads, stats), patch.dict(os.environ):
                del os.environ["SPV_TASK_SCRATCH"]
                with redirect_stdout(io.StringIO()) as silent:
                    receipt, report = CANDIDATE["stage_and_check_installation"](
                        self.task, raw, line, staging_sha256=pin(line)["sha256"], parts=self.parts,
                        mark_stage=obs.stages.append)
                self.assertEqual(silent.getvalue(), "")
                self.assertNotIn("SPV_TASK_SCRATCH", os.environ)
                self.assertEqual((obs.stages[-1], len(obs.packages)), ("STAGED_FILE_CHECK", 3 * 404))
                self.assertEqual(receipt["manifestPin"], report["manifestPin"])
                self.assertTrue(report["fundingWindowFitsAtCheck"] and report["spendingCapacityFitsAtCheck"])
                self.assertEqual(report["spendingFixtureDeviceObservation"], "MATCH")
                self.assertEqual((report["buyerCommandFrames"], report["buyerReplyFrames"]), (106, 105))
                self.assertEqual(report["checkedSourceFiles"], len(self.plan))
                self.assertEqual(report["checkedTextFixtures"], 14)
                self.assertFalse(report["privateFixtureContentsChecked"])
                self.assertEqual((report["applicationProgramsExecuted"], report["productAcceptance"]),
                                 (0, "NOT_ESTABLISHED"))
                private = {runner["FILES"][k] for k in runner["PRIVATE_FIXTURE_SIZES"]}
                self.assertEqual(set(reads), set(self.files) - private)
                self.assertTrue(private.issubset(stats))
                os.environ["SPV_TASK_SCRATCH"] = str(self.task.scratch)
                argv = ["runner", "--check-candidate", str(self.task.scratch / "manifest.private.json"),
                        "--manifest-sha256", plan["manifestPin"]["sha256"]]
                with patch.dict(runner["main"].__globals__, sys=SimpleNamespace(argv=argv)), \
                        redirect_stdout(io.StringIO()) as output:
                    runner["main"]()
                self.assertEqual(output.getvalue().encode(), encode(report))
            self.assertEqual(self.task.write.call_count, 18)

    def test_staged_files_refuse_changed_inputs_without_rewriting_or_opening_secrets(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            line = encode(plan)
            command_name = RUNNER["FILES"]["commands"]
            original = {}

            def change_after_writes(stage):
                obs.stages.append(stage)
                if stage == "STAGING_RECEIPT":
                    original.update(self.files)
                    self.files[command_name] += b" "

            with self.staged_files(obs), self.assertRaises(ValueError):
                CANDIDATE["stage_and_check_installation"](
                    self.task, raw, line, staging_sha256=pin(line)["sha256"], parts=self.parts,
                    mark_stage=change_after_writes)
            self.assertEqual(obs.stages[-1], "FIXTURE_COMMANDS_SIZE")
            self.assertEqual(self.files, {**original, command_name: original[command_name] + b" "})
            self.assertEqual((len(original), self.task.write.call_count), (18, 18))

    def test_staged_files_recheck_is_read_only_and_stops_at_the_failed_input(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            self.installed_stage(raw, plan)
            original = dict(self.files)
            check = CANDIDATE["RUNNER"]["check_staged_candidate"]
            pinned = partial(check, self.task.scratch, plan["manifestPin"]["sha256"], obs.stages.append)
            with self.staged_files(obs):
                for name, stage in (("manifest.private.json", "MANIFEST"), ("credential.bin", "FIXTURE_CREDENTIAL_METADATA"),
                                    ("provider-tls.bin", "FIXTURE_PROVIDER_TLS_METADATA"),
                                    ("rpc-tls.bin", "FIXTURE_RPC_TLS_METADATA"),
                                    ("rpc-fixture.json", "FIXTURE_RPC_FIXTURE_METADATA"),
                                    ("linux-cli-acceptance", "OUTPUT_RESERVATION")):
                    with self.subTest(name=name), patch.dict(self.files, {name: b""}):
                        with self.assertRaises(ValueError):
                            pinned()
                        self.assertEqual(obs.stages[-1], stage)
                with patch.dict(os.environ, SPV_TASK_SCRATCH="/other"), self.assertRaises(ValueError):
                    pinned()
                self.assertEqual(obs.stages[-1], "MANIFEST")
                with patch.object(obs, "runtime", pin(bytes(123))), self.assertRaises(ValueError):
                    pinned()
                self.assertEqual(obs.stages[-1], "RUNTIME_PIN")
                with patch.object(obs, "missing", 404), self.assertRaises(FileNotFoundError):
                    pinned()
                self.assertEqual(obs.stages[-1], "PACKAGE_404_MISSING")
            self.assertEqual(self.files, original)
            self.assertEqual(self.task.write.call_count, 18)

    def test_staged_files_separate_file_matches_from_current_capacity_and_time(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            line = encode(plan)
            window = plan["fundingStartWindowMs"]
            required = int(plan["requiredAfterStagingBytes"])

            def after_write(stage):
                if stage == "STAGING_RECEIPT":
                    obs.available = required - 1
                    obs.now = int(window["closesBefore"])

            with self.staged_files(obs):
                _, report = CANDIDATE["stage_and_check_installation"](
                    self.task, raw, line, staging_sha256=pin(line)["sha256"], parts=self.parts, mark_stage=after_write)
                self.assertEqual(report["status"], "CANDIDATE_FILE_CHECKS_MATCHED")
                self.assertFalse(report["spendingCapacityFitsAtCheck"])
                self.assertEqual(report["spendingShortfallBytes"], "1")
                self.assertFalse(report["fundingWindowFitsAtCheck"])
                self.assertEqual(report["fundingStartWindowMs"]["closesIn"], "0")
                obs.available = required
                obs.now = int(window["opensAt"]) - 1
                earlier = CANDIDATE["RUNNER"]["check_staged_candidate"](
                    self.task.scratch, plan["manifestPin"]["sha256"])
                self.assertTrue(earlier["spendingCapacityFitsAtCheck"])
                self.assertFalse(earlier["fundingWindowFitsAtCheck"])
                self.assertEqual(earlier["fundingStartWindowMs"]["opensIn"], "1")
                self.assertEqual(self.task.write.call_count, 18)

    def test_staged_files_owner_cannot_select_execution_or_an_unscoped_directory(self):
        runner = CANDIDATE["RUNNER"]
        root = self.task.scratch
        args = ["--execute-candidate", str(root / "manifest.private.json"), "--manifest-sha256", self.digest]
        refuse = Mock(side_effect=AssertionError("unexpected manifest access"))
        with patch.dict(runner["_candidate"].__globals__, sys=SimpleNamespace(platform="linux"), read_manifest=refuse):
            with self.assertRaises(ValueError):
                runner["_candidate"](args, lambda _: None, task_scratch=root)
            for path in (Path("/"), Path("relative"), Path("/first/../second")):
                with self.assertRaises(ValueError):
                    runner["check_staged_candidate"](path, self.digest)
        refuse.assert_not_called()

    def test_staged_files_reject_task_replacement_during_readback(self):
        self.check_readback_replacement(lambda obs: setattr(obs, "device", obs.device + 1))

    def test_staged_files_reject_funding_replacement_during_readback(self):
        self.check_readback_replacement(lambda obs: obs.layout_inodes.update(funding=61))

    def check_readback_replacement(self, replace):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            line = encode(plan)

            def replace_at_end(stage):
                obs.stages.append(stage)
                if stage == "STAGED_FILE_CHECK":
                    replace(obs)

            with self.staged_files(obs), self.assertRaises(ValueError):
                CANDIDATE["stage_and_check_installation"](
                    self.task, raw, line, staging_sha256=pin(line)["sha256"], parts=self.parts,
                    mark_stage=replace_at_end)
            self.assertEqual(obs.stages[-1], "STAGED_FILE_CHECK")
            self.assertEqual(len(self.files), 18)
            self.assertEqual(self.task.write.call_count, 18)

    def test_one_review_stages_the_exact_ordered_inventory_at_the_last_permitted_millisecond(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            self.assertEqual(self.plan_cli(raw, "--synthetic-staging-plan"), plan)
            self.assertEqual(plan["manifestVersion"], 11)
            self.assertEqual(plan["sourcePinsSha256"], self.channel_args["source_pins_sha256"])
            self.assertEqual(plan["runtimeBinaryPin"], obs.runtime)
            self.assertEqual(plan["expectedDevice"], str(obs.device))
            floor = int(json.loads(self.template["hostReceipt"])["requiredFreeBytes"])
            self.assertEqual(plan["requiredAfterStagingBytes"], str(floor))
            obs.available = floor + plan["stagingBytes"]
            self.assertEqual(plan["requiredBeforeStagingBytes"], str(obs.available))
            obs.now = int(plan["fundingStartWindowMs"]["closesBefore"]) - 1
            result = CANDIDATE["stage_reviewed_installation"](
                self.task, raw, encode(plan), staging_sha256=pin(encode(plan))["sha256"], parts=self.parts,
                mark_stage=obs.stages.append)
        self.assertEqual((result["files"], result["bytes"]), (18, plan["stagingBytes"]))
        self.assertEqual(plan["writes"], [dict(name=k, role=v, **pin(self.files[k])) for k, v in self.expected_writes()])
        self.assertEqual((len(obs.packages), obs.stages[-1]), (808, "STAGING_RECEIPT"))
        self.assertNotIn(b"/synthetic", encode(plan))
        self.assertNotIn(b"provider placeholder", encode(plan))
        buyer = json.loads(self.files["run-profile.json"])
        provider = json.loads(self.files["provider-profile.json"])
        terms = RUNNER["read_fixture_purchase_terms"](buyer)
        window = RUNNER["read_fixture_funding_window"](terms, provider, self.files["observer-preparation.json"])
        opens, closes = RUNNER["funding_start_window"](
            window, buyer["configuration"]["fundingOptions"]["deadlineMs"], RUNNER["BUYER_SERVICE_PAUSE_MS"])
        self.assertEqual(plan["fundingStartWindowMs"], dict(opensAt=str(opens), closesBefore=str(closes)))

    def test_one_review_rejects_changed_bytes_or_inventory_before_host_access(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            review = encode(plan)
            stage = CANDIDATE["stage_reviewed_installation"]
            with patch.dict(stage.__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
                for selection, line in ((raw, review[:-1]), (raw + b" ", review)):
                    with self.assertRaises(ValueError):
                        stage(self.task, selection, line, staging_sha256=pin(review)["sha256"],
                              parts=self.parts, mark_stage=obs.stages.append)
                    self.assertEqual(obs.stages[-1], "STAGING_REVIEW")
                ports["node_line"].assert_not_called()
            # A separately pinned but inconsistent inventory must also fail on reconstruction.
            wrong = encode(dict(plan, writes=plan["writes"][::-1]))
            with self.assertRaises(ValueError):
                stage(self.task, raw, wrong, staging_sha256=pin(wrong)["sha256"],
                      parts=self.parts, mark_stage=obs.stages.append)
            self.assertEqual(obs.stages[-1], "STAGING_REVIEW")
            self.assertEqual(len(obs.packages), 404)
        self.task.write.assert_not_called()

    def test_one_review_detects_expiry_on_both_sides_of_the_installation_check(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            closes = int(plan["fundingStartWindowMs"]["closesBefore"])
            for now, count in ((closes, 404), (closes - 1, 808)):
                obs.now = now

                def mark(stage):
                    obs.stages.append(stage)
                    if stage == "RUNTIME_MATCH":
                        obs.now = closes

                with self.assertRaises(ValueError):
                    CANDIDATE["stage_reviewed_installation"](self.task, raw, encode(plan),
                        staging_sha256=pin(encode(plan))["sha256"], parts=self.parts, mark_stage=mark)
                self.assertEqual((len(obs.packages), obs.stages[-1]), (count, "FUNDING_WINDOW"))
        self.task.write.assert_not_called()

    def test_installed_writes_stop_at_the_exclusive_deadline_and_preserve_the_prefix(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            closes = int(plan["fundingStartWindowMs"]["closesBefore"])
            for stop in (0, 1, 7, 15, 16, 17):
                with self.subTest(writes=stop):
                    obs.now = closes - 1
                    self.files = {}
                    self.task.write.reset_mock()

                    def mark(stage):
                        obs.stages.append(stage)
                        if stage == "STAGING" and len(self.files) == stop:
                            obs.now = closes

                    with self.assertRaises(ValueError):
                        self.installed_stage(raw, plan, mark_stage=mark)
                    self.assertEqual(obs.stages[-1], "FUNDING_WINDOW")
                    self.assertEqual(self.task.write.call_count, stop)
                    self.assertEqual([dict(name=k, role=v, **pin(self.files[k])) for k, v in self.expected_writes()],
                                     plan["writes"][:stop])
                    self.assertNotIn("credential.bin", self.files)

    def test_installed_writes_charge_only_the_unwritten_bytes_at_exact_capacity(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            obs.available = int(plan["requiredBeforeStagingBytes"])

            def write(name, data, *, disposable):
                obs.available -= len(data)
                return self.write(name, data, disposable=disposable)

            self.task.write.side_effect = write
            self.assertEqual(self.installed_stage(raw, plan)["files"], 18)
            self.assertEqual(obs.available, int(plan["requiredAfterStagingBytes"]))

    def test_installed_writes_stop_on_same_device_scratch_replacement(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()

            def write(name, data, *, disposable):
                obs.scratch_inode += 1
                return self.write(name, data, disposable=disposable)

            self.task.write.side_effect = write
            with self.assertRaises(ValueError):
                self.installed_stage(raw, plan)
            self.assertEqual(obs.stages[-1], "STAGED_TASK")
            self.assertEqual(list(self.files), ["manifest.private.json"])
            self.task.write.assert_called_once()

    def test_split_channel_rejects_a_changed_provider_before_rebuilding(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            request, line, layout = CANDIDATE["plan_installed_channel"](
                self.task, **self.channel_args, include_layout=True)
            self.assertEqual((request, line), (encode(self.channel_input), encode(self.channel)))
            obs.layout_inodes["provider"] += 50
            staging = encode(plan)
            stopped = Mock(side_effect=AssertionError)
            stage = CANDIDATE["stage_and_check_installation"]
            with patch.dict(stage.__globals__, prepare_candidate=stopped), self.assertRaises(ValueError):
                stage(self.task, raw, staging, staging_sha256=pin(staging)["sha256"],
                      parts=self.parts, expected_layout=layout, mark_stage=obs.stages.append)
            self.assertEqual(obs.stages[-1], "STAGED_TASK")
            stopped.assert_not_called()
            self.task.write.assert_not_called()

    def test_installed_layout_refuses_aliases_and_swapped_parents_before_writing(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            ids = obs.layout_inodes
            with patch.dict(ids, funding=ids["budget"]), self.assertRaises(ValueError):
                self.installed_stage(raw, plan)
            self.assertEqual(obs.stages[-1], "STAGED_TASK")

            def swap(stage):
                obs.stages.append(stage)
                if stage == "REVIEWED_PINS":
                    ids["budget"], ids["funding"] = ids["funding"], ids["budget"]

            with self.assertRaises(ValueError):
                self.installed_stage(raw, plan, mark_stage=swap)
            self.assertIn("REVIEWED_PINS", obs.stages)
            self.assertEqual(obs.stages[-1], "STAGED_TASK")
            self.task.write.assert_not_called()

    def test_installed_writes_stop_on_same_device_layout_replacement(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            for child, stop in (("budget", 1), ("funding", 7), ("provider", 15),
                                ("provider/observers", 17), ("provider/observers", 18)):
                with self.subTest(directory=child, after=stop):
                    self.files = {}
                    self.task.write.reset_mock()

                    def write(name, data, *, disposable):
                        result = self.write(name, data, disposable=disposable)
                        if len(self.files) == stop:
                            obs.layout_inodes[child] += 50
                        return result

                    self.task.write.side_effect = write
                    with self.assertRaises(ValueError):
                        self.installed_stage(raw, plan)
                    self.assertEqual(obs.stages[-1], "STAGED_TASK")
                    self.assertEqual((len(self.files), self.task.write.call_count), (stop, stop))

    def test_installed_writes_refuse_the_last_handoff_file_one_byte_below_capacity(self):
        request = encode(self.planned_poll_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        raw, staging, manifest = self.channel_cli(line, self.response_line(line), request, refusal=True)
        plan = json.loads(staging)
        with self.installed_task() as obs:
            obs.available = int(plan["requiredBeforeStagingBytes"])

            def write(name, data, *, disposable):
                obs.available -= len(data)
                if name == "rpc-tls.bin":
                    obs.available -= 1
                return self.write(name, data, disposable=disposable)

            self.task.write.side_effect = write
            with self.assertRaises(CANDIDATE["CapacityError"]) as failure:
                CANDIDATE["stage_assembled_handoff_refusal"](
                    self.task, raw + staging + manifest, assembly_exit=0, staging_sha256=pin(staging)["sha256"],
                    handoff_refusal_sha256=plan["handoffRefusalSha256"], parts=self.parts, mark_stage=obs.stages.append)
            self.assertEqual(obs.stages[-1], "STAGING_CAPACITY")
            self.assertEqual(failure.exception.shortfall_bytes, 1)
            self.assertEqual(failure.exception.required_bytes, int(plan["requiredAfterStagingBytes"]) + 32)
            self.assertEqual(self.task.write.call_count, 17)
            self.assertEqual(list(self.files), [row["name"] for row in plan["writes"][:-1]])
            self.assertNotIn("credential.bin", self.files)

    def test_one_review_preserves_writes_and_never_retries_a_mismatched_receipt(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            stage = CANDIDATE["RUNNER"]["stage_clean_fixtures"]
            once = Mock(side_effect=lambda *a, **kw: dict(stage(*a, **kw), bytes=plan["stagingBytes"] - 1))
            with patch.dict(CANDIDATE["RUNNER"], stage_clean_fixtures=once), self.assertRaises(ValueError):
                CANDIDATE["stage_reviewed_installation"](self.task, raw, encode(plan),
                    staging_sha256=pin(encode(plan))["sha256"], parts=self.parts, mark_stage=obs.stages.append)
            once.assert_called_once()
            self.assertEqual((len(self.files), obs.stages[-1]), (18, "STAGING_RECEIPT"))

    def channel_material(self, line):
        return dict(service_plan_sha256=pin(line)["sha256"],
                    service_headers=json.loads(self.template["bundleInput"]["serviceAuthorizations"]),
                    observer_envelope=self.template["observerInput"]["envelope"],
                    profile_limits=dict(recoveryDeadlineMs=500, journalOperationBudgetMs=1000,
                                        maximumUnresolvedAgeDays=1),
                    bootstrap_ms=self.template["bootstrapMs"], total_ms=self.template["totalMs"], parts=self.parts)

    def response_line(self, line, **changes):
        args = self.channel_material(line)
        fields = dict(version=1, serviceHeaders=args["service_headers"], observerEnvelope=args["observer_envelope"],
                      profileLimits=args["profile_limits"], bootstrapMs=args["bootstrap_ms"], totalMs=args["total_ms"],
                      privatePins=self.template["privatePins"])
        return encode(dict(fields, **changes))

    def channel_cli(self, line, material, request, *, channel_pin=None, material_pin=None, failure=None, tty=False,
                    refusal=False):
        main = CANDIDATE["main"]
        mode = "--assemble-handoff-refusal" if refusal else "--assemble-task-channel"
        args = ["prepare-clean-candidate.py", mode, "--channel-sha256",
                channel_pin or pin(line)["sha256"], "--material-sha256", material_pin or pin(material)["sha256"]]
        output, errors = io.BytesIO(), io.StringIO()
        source = io.BytesIO(line + material + request)
        system = SimpleNamespace(argv=args, stdin=SimpleNamespace(buffer=source),
                                 stdout=SimpleNamespace(buffer=output), stderr=errors)
        with patch.dict(main.__globals__, sys=system), patch.object(output, "isatty", return_value=tty):
            status = main()
        if failure:
            self.assertEqual((status, output.getvalue()), (1, b""))
            self.assertEqual(errors.getvalue(), f"CLEAN_CANDIDATE_PREPARATION_UNKNOWN\nstage={failure}\n")
            return
        self.assertEqual((status, errors.getvalue()), (0, ""))
        frames = output.getvalue().splitlines(keepends=True)
        self.assertEqual(len(frames), 3)
        for frame in frames:
            self.assertEqual(frame, encode(json.loads(frame)))
        return frames

    def test_channel_cli_reproduces_owner_bytes_and_stages_all_eighteen_files_in_memory(self):
        request = encode(self.planned_poll_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        expected = CANDIDATE["plan_installed_from_channel"](self.task, request, line, **self.channel_material(line))
        with patch.dict(CANDIDATE["RUNNER"], synthetic_fixture_pins=Mock(side_effect=AssertionError)):
            raw, staging, manifest = self.channel_cli(line, self.response_line(line), request)
        self.assertEqual((raw, staging), expected)
        for role in ("providerTls", "rpcTls"):
            self.assertNotIn(self.parts[role]["cert"], raw + staging + manifest)
        self.task.write.assert_not_called()
        plan = json.loads(staging)
        self.assertEqual((plan["selectionSha256"], plan["manifestPin"]), (pin(raw)["sha256"], pin(manifest)))
        self.assertEqual(len(json.loads(manifest)["fixturePins"]), 17)
        with self.installed_task() as obs:
            obs.now = int(plan["fundingStartWindowMs"]["opensAt"])
            with self.staged_files(obs), redirect_stdout(io.StringIO()) as silent:
                receipt, report = CANDIDATE["stage_assembled_channel"](
                    self.task, raw + staging + manifest, assembly_exit=0,
                    staging_sha256=pin(expected[1])["sha256"], parts=self.parts)
            self.assertEqual(silent.getvalue(), "")
        self.assertEqual(self.files["manifest.private.json"], manifest)
        self.assertEqual(plan["writes"], [dict(name=k, role=v, **pin(self.files[k])) for k, v in self.expected_writes()])
        self.assertEqual(report["manifestPin"], plan["manifestPin"])
        self.assertEqual((receipt["files"], report["buyerCommandFrames"], report["buyerReplyFrames"],
                          report["applicationProgramsExecuted"]), (18, 106, 105, 0))

    def test_handoff_refusal_preserves_all_reference_fixtures_and_stages_only_v12(self):
        request = encode(self.planned_poll_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        material = self.response_line(line)
        reference, clean_plan, clean_manifest = self.channel_cli(line, material, request)
        raw, staging, manifest = self.channel_cli(line, material, request, refusal=True)
        self.assertEqual(raw, reference)
        plan = json.loads(staging)
        selected = plan["handoffRefusal"]
        digest = pin(encode(selected)[:-1])["sha256"]
        self.assertEqual((plan["version"], plan["status"]), (3, "HANDOFF_REFUSAL_STAGING_PLANNED"))
        self.assertEqual((plan["handoffRefusalSha256"], plan["referenceManifestPin"]), (digest, pin(clean_manifest)))
        self.assertEqual(manifest, encode(dict(json.loads(clean_manifest), version=12, handoffRefusalSha256=digest)))
        self.assertEqual(plan["writes"][1:], json.loads(clean_plan)["writes"][1:])
        self.assertEqual(plan["stagingBytes"] - json.loads(clean_plan)["stagingBytes"], len(manifest) - len(clean_manifest))
        self.task.write.assert_not_called()
        with self.installed_task() as obs:
            obs.now = int(plan["fundingStartWindowMs"]["opensAt"])
            with self.staged_files(obs), redirect_stdout(io.StringIO()) as silent:
                receipt, report = CANDIDATE["stage_assembled_handoff_refusal"](
                    self.task, raw + staging + manifest, assembly_exit=0,
                    staging_sha256=pin(staging)["sha256"], handoff_refusal_sha256=digest, parts=self.parts)
            self.assertEqual(silent.getvalue(), "")
        self.assertEqual(self.files["manifest.private.json"], manifest)
        self.assertEqual(plan["writes"], [dict(name=k, role=v, **pin(self.files[k])) for k, v in self.expected_writes()])
        self.assertEqual((receipt["status"], receipt["files"], self.task.write.call_count),
                         ("HANDOFF_REFUSAL_CANDIDATE_STAGED", 18, 18))
        self.assertEqual((report["executionMode"], report["handoffRefusalSha256"]), ("--execute-handoff-refusal", digest))
        self.assertNotIn("recordedHistoryInputPin", report)
        self.assertEqual((report["buyerCommandFrames"], report["buyerReplyFrames"], report["applicationProgramsExecuted"]),
                         (106, 105, 0))
        profile, commands, replies = (self.files[RUNNER["FILES"][k]] for k in ("runProfile", "commands", "runReplies"))
        alternate, expected = RUNNER["check_prepared_handoff_refusal"](profile, commands, replies, selected, digest)
        self.assertEqual((len(alternate), len(expected), selected["providerActivationCommands"]), (4, 4, 0))
        self.assertEqual(alternate[:3], commands.splitlines(keepends=True)[:3])
        self.assertEqual(expected[:3], replies.splitlines(keepends=True)[:3])
        self.assertNotEqual(alternate[3], commands.splitlines(keepends=True)[3])
        self.assertEqual(json.loads(expected[3])["result"]["reason"], "PAYMENT_HASH_MISMATCH")

    def test_handoff_refusal_separates_both_review_paths_before_accessing_task(self):
        request = encode(self.observer_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        material = self.response_line(line)
        raw, staging, manifest = self.channel_cli(line, material, request, refusal=True)
        clean = self.channel_cli(line, material, request)
        plan = json.loads(staging)
        digest = plan["handoffRefusalSha256"]
        stage = CANDIDATE["stage_assembled_handoff_refusal"]
        opts = dict(parts=self.parts, assembly_exit=0)
        with patch.dict(stage.__globals__, node_line=Mock(side_effect=AssertionError)):
            with self.assertRaises(ValueError):
                CANDIDATE["stage_and_check_installation"](
                    None, raw, staging, parts=self.parts, staging_sha256=pin(staging)["sha256"])
            with self.assertRaises(ValueError):
                CANDIDATE["stage_and_check_handoff_refusal"](
                    None, *clean[:2], parts=self.parts, staging_sha256=pin(clean[1])["sha256"],
                    handoff_refusal_sha256=digest)
            with self.assertRaises(ValueError):
                CANDIDATE["stage_assembled_channel"](None, raw + staging + manifest, **opts,
                                                      staging_sha256=pin(staging)["sha256"])
            with self.assertRaises(ValueError):
                stage(None, b"".join(clean), **opts, staging_sha256=pin(clean[1])["sha256"],
                      handoff_refusal_sha256=digest)
            for review, candidate, reviewed in (
                    (staging, manifest, None), (staging, manifest, digest.upper()),
                    (staging, manifest, pin(encode(plan["handoffRefusal"]))["sha256"]),
                    (staging, clean[2], digest), (encode(dict(plan, referenceManifestPin=pin(manifest))), manifest, digest)):
                with self.assertRaises(ValueError):
                    stage(None, raw + review + candidate, **opts, staging_sha256=pin(review)["sha256"],
                          handoff_refusal_sha256=reviewed)
        self.task.write.assert_not_called()

    def test_handoff_refusal_rebuilds_rehashed_selector_before_any_write(self):
        request = encode(self.observer_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        raw, staging, manifest = self.channel_cli(line, self.response_line(line), request, refusal=True)
        plan = json.loads(staging)
        plan["handoffRefusal"]["startupPins"]["ledger"]["sha256"] = "1" * 64
        digest = pin(encode(plan["handoffRefusal"])[:-1])["sha256"]
        plan["handoffRefusalSha256"] = digest
        changed = encode(dict(json.loads(manifest), handoffRefusalSha256=digest))
        plan["manifestPin"] = pin(changed)
        plan["writes"][0].update(pin(changed))
        review = encode(plan)
        with self.installed_task() as obs, self.assertRaises(ValueError):
            CANDIDATE["stage_assembled_handoff_refusal"](
                self.task, raw + review + changed, assembly_exit=0, staging_sha256=pin(review)["sha256"],
                handoff_refusal_sha256=digest, parts=self.parts, mark_stage=obs.stages.append)
        self.assertIn("HANDOFF_REFUSAL", obs.stages)
        self.assertEqual(obs.stages[-1], "CHANNEL_MANIFEST")
        with self.installed_task() as obs, self.assertRaises(ValueError):
            CANDIDATE["stage_and_check_handoff_refusal"](
                self.task, raw, review, staging_sha256=pin(review)["sha256"],
                handoff_refusal_sha256=digest, parts=self.parts, mark_stage=obs.stages.append)
        self.assertIn("HANDOFF_REFUSAL", obs.stages)
        self.assertEqual(obs.stages[-1], "STAGING_REVIEW")
        self.task.write.assert_not_called()

    def test_handoff_refusal_writer_requires_complete_fresh_inputs_and_exact_selection(self):
        request = encode(self.observer_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        raw, staging, manifest = self.channel_cli(line, self.response_line(line), request, refusal=True)
        plan = json.loads(staging)
        reference, frames = CANDIDATE["prepare_candidate"](io.BytesIO(raw), pin(raw)["sha256"], include_manifest=True,
                                                           include_private=True, require_channel=True)
        clean = BUILDER["reviewed_staging_inputs"](io.BytesIO(frames), runner=RUNNER,
            selection_sha256=plan["headerPin"]["sha256"], manifest_sha256=pin(reference)["sha256"])
        refusal = dict(clean, new_manifest=manifest, synthetic_parts=self.parts, manifest_sha256=pin(manifest)["sha256"])
        with self.assertRaises(ValueError):
            self.stage_inputs(refusal)
        selected = plan["handoffRefusal"]
        for change in (dict(new_manifest=None), dict(synthetic_parts=None), dict(handoff_refusal=None),
                       dict(new_manifest=reference, manifest_sha256=pin(reference)["sha256"]),
                       dict(handoff_refusal=dict(selected, providerActivationCommands=1))):
            inputs = dict(refusal, handoff_refusal=selected)
            inputs.update(change)
            with self.assertRaises(ValueError):
                self.stage_inputs(inputs, writer="stage_handoff_refusal_fixtures")
        self.task.write.assert_not_called()

    def test_handoff_refusal_checks_alternate_transcript_and_output_boundary(self):
        request = encode(self.observer_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        material = self.response_line(line)
        self.channel_cli(line, material, request, refusal=True, failure="PRIVATE_OUTPUT", tty=True)

        def changed(args, payload, limit):
            raw = CANDIDATE["node_line"](args, payload, limit)
            if args[-1] != "--prepare-handoff-refusal":
                return raw
            result = json.loads(raw)
            selected = result["handoffRefusal"]
            selected["buyerPins"]["commands"]["sha256"] = "2" * 64
            result["handoffRefusalSha256"] = pin(encode(selected)[:-1])["sha256"]
            return encode(result)

        with patch.dict(CANDIDATE["main"].__globals__, node_line=changed):
            self.channel_cli(line, material, request, refusal=True, failure="HANDOFF_REFUSAL")
        self.task.write.assert_not_called()

    def test_handoff_refusal_charges_the_larger_manifest_before_emitting_a_plan(self):
        original = self.observer_channel()
        request = encode(original)
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        _, clean, _ = self.channel_cli(line, self.response_line(line), request)
        available = json.loads(clean)["requiredBeforeStagingBytes"]
        receipt = dict(json.loads(original["hostReceipt"]), availableBytes=available)
        request = encode(dict(original, hostReceipt=encode(receipt).decode()))
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        material = self.response_line(line)
        self.channel_cli(line, material, request)
        self.channel_cli(line, material, request, refusal=True, failure="STAGING_CAPACITY")
        self.task.write.assert_not_called()

    def channel_capture(self):
        request = encode(self.observer_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        return self.channel_cli(line, self.response_line(line), request)

    def test_channel_capture_checks_all_lines_and_private_parts_before_task_access(self):
        raw, staging, manifest = self.channel_capture()
        output = raw + staging + manifest
        stage = CANDIDATE["stage_assembled_channel"]
        options = dict(assembly_exit=0, staging_sha256=pin(staging)["sha256"], parts=self.parts)

        def refuse(data, expected, **changes):
            stages = []
            with self.assertRaises(ValueError):
                stage(None, data, **dict(options, **changes), mark_stage=stages.append)
            self.assertEqual(stages[-1], expected)

        with patch.dict(stage.__globals__, node_line=Mock(side_effect=AssertionError)):
            for code in (None, False, 1, -1, 0.0):
                refuse(output, "CHANNEL_CAPTURE", assembly_exit=code)
            for data in (b"", bytearray(output), output[:-1], output + b"\n", raw + staging,
                         raw + staging + manifest[:-1] + b"\r\n", output + output):
                refuse(data, "CHANNEL_CAPTURE")
            refuse(output, "STAGING_REVIEW", staging_sha256="0" * 64)
            refuse(staging + raw + manifest, "STAGING_REVIEW")
            refuse(b" " + output, "STAGING_REVIEW")
            refuse(raw + staging + b" " + manifest, "CHANNEL_MANIFEST")
            refuse(output, "PRIVATE_PINS", parts=dict(self.parts, credential=b"x" * 32))
            refuse(output, "PRIVATE_PINS", parts=dict(self.parts, providerTls=self.parts["rpcTls"]))
            with patch.dict(stage.__globals__, LIMIT=len(raw) - 1):
                refuse(output, "CHANNEL_CAPTURE")
            with patch.dict(CANDIDATE["RUNNER"], MANIFEST_CAP=len(manifest) - 1):
                refuse(output, "CHANNEL_CAPTURE")
        self.task.write.assert_not_called()

    def test_channel_capture_rebuilds_even_a_separately_pinned_manifest_before_writing(self):
        raw, staging, manifest = self.channel_capture()
        changed = encode(dict(json.loads(manifest), bootstrapMs=json.loads(manifest)["bootstrapMs"] + 1))
        plan = json.loads(staging)
        plan["manifestPin"] = pin(changed)
        plan["writes"][0].update(pin(changed))
        review = encode(plan)
        with self.installed_task() as obs, self.assertRaises(ValueError):
            CANDIDATE["stage_assembled_channel"](
                self.task, raw + review + changed, assembly_exit=0, staging_sha256=pin(review)["sha256"],
                parts=self.parts, mark_stage=obs.stages.append)
        self.assertIn("BUNDLE", obs.stages)
        self.assertEqual((obs.stages[-1], obs.packages), ("CHANNEL_MANIFEST", []))
        self.task.write.assert_not_called()

    def test_channel_capture_preserves_partial_staging_without_retry_or_readback(self):
        raw, staging, manifest = self.channel_capture()
        stop = RUNNER["FILES"]["rpcTls"]

        def interrupted(name, data, *, disposable):
            if name == stop:
                raise OSError("interrupted")
            return self.write(name, data, disposable=disposable)

        self.task.write.side_effect = interrupted
        readback = Mock(side_effect=AssertionError)
        with self.installed_task(), patch.dict(CANDIDATE["RUNNER"], check_staged_candidate=readback), \
                self.assertRaisesRegex(OSError, "interrupted"):
            CANDIDATE["stage_assembled_channel"](
                self.task, raw + staging + manifest, assembly_exit=0,
                staging_sha256=pin(staging)["sha256"], parts=self.parts)
        writes = json.loads(staging)["writes"]
        self.assertEqual(writes[16]["name"], stop)
        self.assertEqual(writes[:16], [dict(name=k, role=v, **pin(self.files[k])) for k, v in self.expected_writes()])
        self.assertNotIn(RUNNER["FILES"]["credential"], self.files)
        self.assertEqual(self.task.write.call_count, 17)
        readback.assert_not_called()

    def service_batch_cli(self, line, request, size, *, messages=False, failure=None, digest=None, tty=False):
        mode = "--prepare-service-messages" if messages else "--prepare-service-batches"
        args = ["prepare-clean-candidate.py", mode, "--channel-sha256",
                digest or pin(line)["sha256"], "--batch-size", str(size)]
        output, errors = io.BytesIO(), io.StringIO()
        system = SimpleNamespace(argv=args, stdin=SimpleNamespace(buffer=io.BytesIO(line + request)),
                                 stdout=SimpleNamespace(buffer=output), stderr=errors)
        main = CANDIDATE["main"]
        with patch.dict(main.__globals__, sys=system), patch.object(output, "isatty", return_value=tty):
            status = main()
        if failure:
            self.assertEqual((status, output.getvalue()), (1, b""))
            self.assertEqual(errors.getvalue(), f"CLEAN_CANDIDATE_PREPARATION_UNKNOWN\nstage={failure}\n")
            return
        self.assertEqual((status, errors.getvalue()), (0, ""))
        return output.getvalue().splitlines(keepends=True)

    @staticmethod
    def inert_replies(lines, size):
        replies = []
        for line in reversed(lines):
            proofs = []
            for text in reversed(json.loads(line)["originalRequests"]):
                call = json.loads(text)
                proofs.append(dict(proofVersion=1, requestId=call["requestId"], grantId=call["grantId"],
                                   maxCostUnits=call["maxCostUnits"], publicKey="placeholder", signature="placeholder"))
            replies.append(dict(batchSha256=pin(line)["sha256"], proofs=proofs))
        return dict(batchSize=size, replies=replies)

    @staticmethod
    def expected_message(request):
        content = b"zenon-x402-service-credit-request-v1\0" + encode(request)[:-1]
        fields = dict(proofVersion=1, grantId=request["grantId"], requestId=request["requestId"],
                      maxCostUnits=request["maxCostUnits"])
        return dict(messageBase64=b64encode(content).decode("ascii"), proofFields=fields)

    def test_capability_message_lookup_requires_the_exact_reviewed_query_and_private_output(self):
        raw, material = self.lookup_inputs()
        line = encode(material)
        lookup = self.lookup_cli(raw, line)
        digest = pin(encode(lookup))["sha256"]
        args = ["prepare-clean-candidate.py", "--prepare-lookup-message", "--selection-sha256", pin(raw)["sha256"],
                "--material-sha256", pin(line)["sha256"], "--lookup-sha256", digest]
        result = self.json_cli(args, line + raw)
        self.assertEqual(result, dict(version=1, authority="NONE", lookupSha256=digest,
                                     capabilityCommitment=lookup["grant"]["capabilityCommitment"],
                                     **self.expected_message(lookup["request"])))
        self.json_cli(args, line + raw, tty=True, failure="PRIVATE_OUTPUT")
        self.json_cli([*args[:-1], pin(encode(lookup)[:-1])["sha256"]], line + raw, failure="LOOKUP_REVIEW")
        changed = encode(dict(material, requestId="different"))
        self.json_cli([*args[:5], pin(changed)["sha256"], *args[6:]], changed + raw, failure="LOOKUP_REVIEW")
        self.task.write.assert_not_called()

    def test_capability_messages_bind_all_originals_to_descriptor_batches_without_a_replay(self):
        request = encode(self.purchase_channel()[0])
        plan = self.plan_cli(request, "--plan-task-channel")
        line = encode(plan)
        descriptors = self.service_batch_cli(line, request, 33)
        exported = self.service_batch_cli(line, request, 33, messages=True)
        self.assertEqual([len(json.loads(group)["messages"]) for group in exported], [33, 33, 33, 1])
        for batch, messages in zip(descriptors, exported, strict=True):
            common = json.loads(batch)
            original = common.pop("originalRequests")
            expected = [self.expected_message(json.loads(text)) for text in original]
            self.assertEqual(messages, encode(dict(common, batchSha256=pin(batch)["sha256"], messages=expected)))
            self.assertFalse(b64decode(expected[0]["messageBase64"]).endswith(original[0].encode()))
        self.service_batch_cli(line, request, 33, messages=True, tty=True, failure="PRIVATE_OUTPUT")
        plan["originalRequests"][-1] = plan["originalRequests"][0]
        self.service_batch_cli(encode(plan), request, 33, messages=True, failure="CHANNEL_REVIEW")
        self.task.write.assert_not_called()

    def test_capability_messages_reject_partial_reordered_or_altered_codec_output_before_first_batch(self):
        request = encode(self.page_channel())
        plan = self.plan_cli(request, "--plan-task-channel")
        line = encode(plan)
        groups = self.service_batch_cli(line, request, 10)
        requests = [json.loads(text) for text in plan["originalRequests"]]
        values = [self.expected_message(item)["messageBase64"] for item in requests]
        for wrong in (values[:-1], values[::-1], [*values[:-1], values[0]], [*values, values[0]]):
            codec = Mock(return_value=encode(wrong))
            with patch.dict(CANDIDATE["main"].__globals__, prepare_service_batches=Mock(return_value=groups),
                            node_line=codec):
                self.service_batch_cli(line, request, 10, messages=True, failure="CAPABILITY_MESSAGES")
            codec.assert_called_once_with(("qualification/prepare-clean-purchase.mjs", "--capability-messages"),
                                          encode(requests), 131072)
        self.task.write.assert_not_called()

    def test_capability_messages_worker_rejects_wrong_route_extra_fields_duplicates_and_mixed_grants(self):
        originals = [json.loads(text) for text in self.channel["originalRequests"]]
        last = originals[-1]
        other = "grant_" + ("a" if last["grantId"][-1] != "a" else "b") * 64
        for bad in (originals[:1], originals[:-1], originals + [last], originals[:-1] + [originals[0]],
                    originals[:-1] + [dict(last, method="GET")], originals[:-1] + [dict(last, routeId="other")],
                    originals[:-1] + [dict(last, proof="placeholder")], originals[:-1] + [dict(last, grantId=other)]):
            with self.assertRaises(ValueError):
                CANDIDATE["node_line"](("qualification/prepare-clean-purchase.mjs", "--capability-messages"),
                                       encode(bad), 131072)

    def test_service_batches_export_only_the_reviewed_originals_and_commitment(self):
        compact, expanded = self.purchase_channel()
        request = json.dumps(compact, indent=1).encode()
        plan = self.plan_cli(request, "--plan-task-channel")
        line = encode(plan)
        commitment = json.loads(expanded["bundleInput"]["originalFunding"])["capabilityCommitment"]
        batches = self.service_batch_cli(line, request, 33)
        self.assertEqual(len(batches), 4)
        for i, batch in enumerate(batches):
            self.assertEqual(batch, encode(dict(version=1, authority="NONE", batchSize=33,
                channelSha256=pin(line)["sha256"], capabilityCommitment=commitment,
                originalRequests=plan["originalRequests"][33 * i:33 * (i + 1)])))
        self.assertEqual(len(json.loads(batches[-1])["originalRequests"]), 1)
        self.task.write.assert_not_called()

    def test_service_batches_check_channel_selection_and_output_before_releasing_any_original(self):
        request = encode(self.page_channel())
        plan = self.plan_cli(request, "--plan-task-channel")
        line = encode(plan)
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            for size in ("0", "01", "-1", "1.0", 101):
                self.service_batch_cli(line, request, size, failure="ARGUMENTS")
            self.service_batch_cli(line, request, 1, tty=True, failure="PRIVATE_OUTPUT")
            self.service_batch_cli(line, request, 100, digest="e" * 64, failure="CHANNEL_REVIEW")
            self.service_batch_cli(line, request + b" ", 1, failure="SELECTION")
            self.service_batch_cli(line[:-1], b"", 1, failure="CHANNEL_REVIEW")
            self.service_batch_cli(line, b"", 1, failure="SELECTION")
            with patch.dict(CANDIDATE["main"].__globals__, LIMIT=len(line) - 1):
                self.service_batch_cli(line, request, 1, failure="CHANNEL_REVIEW")
            ports["node_line"].assert_not_called()
        # Even a newly pinned channel must match the regenerated plan in full.
        plan["originalRequests"][-1] = plan["originalRequests"][0]
        self.service_batch_cli(encode(plan), request, 1, failure="CHANNEL_REVIEW")
        self.task.write.assert_not_called()

    def observer_message_cli(self, line, request, *, timing=None, digest=None, **kwargs):
        if timing is None:
            timing = encode(dict(version=1, issuedAt=15, validUntil=75))
        args = ["prepare-clean-candidate.py", "--prepare-observer-message", "--channel-sha256",
                pin(line)["sha256"], "--material-sha256", digest or pin(timing)["sha256"]]
        return self.json_cli(args, line + timing + request, **kwargs)

    def test_observer_range_produces_the_private_timing_line_for_the_reviewed_channel(self):
        selected = dict(version=1, scenario=self.purchase_scenario(), issuedAt=15,
                        firstStartMs=10000, lastStartMs=74499)
        flag = "--prepare-observer-timing"
        raw = encode(selected)
        self.plan_cli(raw, flag, digest="0" * 64, failure="SELECTION")
        self.plan_cli(raw, flag, tty=True, failure="PRIVATE_OUTPUT")
        for change in (dict(version=2), dict(validUntil=75), dict(scenario=self.scenario_input["scenario"]),
                       dict(issuedAt=True), dict(firstStartMs=10000.0), dict(lastStartMs="74499")):
            self.plan_cli(encode(dict(selected, **change)), flag, failure="OBSERVER_RANGE")
        timing = self.plan_cli(raw, flag)
        self.assertEqual(timing, dict(version=1, issuedAt=15, validUntil=75))
        request = encode(self.purchase_channel()[0])
        channel = encode(self.plan_cli(request, "--plan-task-channel"))
        self.assertEqual(self.observer_message_cli(channel, request, timing=encode(timing)),
                         self.observer_message_cli(channel, request))
        self.task.write.assert_not_called()

    def test_observer_range_selects_the_first_valid_second_or_refuses_without_clipping(self):
        templates = CANDIDATE["task_profile_templates"](self.purchase_scenario())
        plan = CANDIDATE["plan_observer_window"]
        for first, last, until in ((10000, 10000, 16), (10000, 74499, 75),
                                   (74500, 74500, 76), (10000, 75499, 76)):
            _, timing, _ = plan(templates, 15, (first, last), lambda _: None)
            self.assertEqual(timing, dict(issuedAt=15, validUntil=until))
        for bounds in ((True, 10000), (0, 2**53), (-1, 10000), (10000,), [10000, 74499]):
            with self.assertRaises(ValueError):
                plan(templates, 15, bounds, lambda _: None)

        # A shorter authority limit cannot be extended to cover a later check.
        provider = json.loads(templates["providerProfile"])
        authority = json.loads(provider["funding"]["authorityRecord"])
        provider["funding"]["authorityRecord"] = encode(dict(authority, maximumValiditySeconds=60)).decode()
        limited = dict(templates, providerProfile=encode(provider).decode())
        self.assertEqual(plan(limited, 15, (10000, 74499), lambda _: None)[1]["validUntil"], 75)
        with self.assertRaises(ValueError):
            plan(limited, 15, (10000, 74500), lambda _: None)

        # The purchase alone must also cover the 1050 ms service pause.
        buyer = json.loads(templates["runProfile"])
        purchase = json.loads(buyer["purchaseExpectationJson"])
        purchase["terms"]["expiresAt"] = 23050
        buyer["purchaseExpectationJson"] = encode(purchase).decode()
        templates["runProfile"] = encode(buyer).decode()
        _, timing, window = plan(templates, 15, (10000, 21499), lambda _: None)
        self.assertEqual((timing["validUntil"], window["closesBefore"]), (22, "21500"))
        with self.assertRaises(ValueError):
            plan(templates, 15, (10000, 21500), lambda _: None)

    def test_observer_message_uses_the_application_bytes_and_reproduces_the_full_envelope_path(self):
        request = encode(self.purchase_channel()[0])
        plan = self.plan_cli(request, "--plan-task-channel")
        line = encode(plan)
        message = self.observer_message_cli(line, request)
        material = json.loads(self.response_line(line))
        del material["serviceHeaders"]
        replies = self.inert_replies(self.service_batch_cli(line, request, 30), 30)
        material.update(version=3, serviceProofBatches=replies)
        expected = self.channel_cli(line, encode(material), request)
        fields = json.loads(material.pop("observerEnvelope"))
        signature = fields.pop("signature")
        unsigned = dict(signaturePayloadVersion=1, algorithm="Ed25519", request=json.loads(plan["observerRequest"]),
                        issuedAt=15, validUntil=75)
        content = b"zenon-x402:funding-provider-attestation-signature-v1\0" + encode(unsigned)[:-1]
        window = dict(opensAt="10000", closesBefore="74500")
        self.assertEqual(message, dict(version=1, channelSha256=pin(line)["sha256"], observerRevision=5,
                                      envelopeFields=fields, messageBase64=b64encode(content).decode(),
                                      authority="NONE", attestationVerification="NOT_ESTABLISHED",
                                      fundingStartWindowMs=window))
        reply = dict(issuedAt=15, validUntil=75, messageSha256=pin(encode(message))["sha256"], signature=signature)
        material.update(version=4, observerResponse=reply)
        self.assertEqual(self.channel_cli(line, encode(material), request), expected)
        self.assertEqual(json.loads(expected[1])["fundingStartWindowMs"], window)
        args = self.channel_material(line)
        del args["service_headers"], args["observer_envelope"]
        self.assertEqual(CANDIDATE["plan_installed_from_channel"](
            self.task, request, line, service_proof_batches=replies, observer_response=reply, **args),
            tuple(expected[:2]))
        self.task.write.assert_not_called()

    def test_observer_message_binds_page_boundaries_even_when_the_grant_matches(self):
        split = self.page_channel()
        single = json.loads(encode(split))
        fields = json.loads(single["channelInput"]["observerPages"])
        fields["pages"] = [fields["pages"][0] + fields["pages"][1]]
        single["channelInput"]["observerPages"] = encode(fields)[:-1].decode()
        raw = encode(single)
        plan = self.plan_cli(raw, "--plan-task-channel")
        line = encode(plan)
        other = self.plan_cli(encode(split), "--plan-task-channel")
        self.assertEqual(plan["predictedGrantId"], other["predictedGrantId"])
        first = self.observer_message_cli(line, raw)
        second = self.observer_message_cli(encode(other), encode(split))
        self.assertEqual([first["observerRevision"], second["observerRevision"]], [3, 5])
        self.assertNotEqual(first["messageBase64"], second["messageBase64"])
        groups = self.service_batch_cli(line, raw, 25)
        material = json.loads(self.response_line(line))
        del material["serviceHeaders"], material["observerEnvelope"]
        stale = dict(issuedAt=15, validUntil=75, messageSha256=pin(encode(second))["sha256"], signature="A" * 86)
        material.update(version=4, serviceProofBatches=self.inert_replies(groups, 25), observerResponse=stale)
        self.channel_cli(line, encode(material), raw, failure="OBSERVER_RESPONSE")
        changed = encode(dict(plan, observerRequest=other["observerRequest"]))
        self.observer_message_cli(changed, raw, failure="CHANNEL_REVIEW")
        self.task.write.assert_not_called()

    def test_observer_message_checks_review_and_time_limits_before_emission(self):
        request = encode(self.observer_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        timing = dict(version=1, issuedAt=15, validUntil=75)
        self.observer_message_cli(line, request, tty=True, failure="PRIVATE_OUTPUT")
        self.observer_message_cli(line, request, digest="a" * 64, failure="CHANNEL_MATERIAL")
        self.observer_message_cli(line, request + b" ", failure="SELECTION")
        for change in (dict(version=True), dict(signature="unused"), dict(request={})):
            self.observer_message_cli(line, request, timing=encode(dict(timing, **change)), failure="CHANNEL_MATERIAL")
        # The inclusive maximum age expires earlier than the declared 300-second validity.
        result = self.observer_message_cli(line, request, timing=encode(dict(timing, validUntil=315)))
        self.assertEqual(result["fundingStartWindowMs"], dict(opensAt="10000", closesBefore="75500"))
        for change in (dict(issuedAt=True), dict(issuedAt=-1), dict(validUntil=15), dict(validUntil=316),
                       dict(issuedAt=2_000_000_020, validUntil=2_000_000_080)):
            self.observer_message_cli(line, request, timing=encode(dict(timing, **change)), failure="OBSERVER_WINDOW")
        self.task.write.assert_not_called()

    def test_observer_message_rejects_mixed_returns_or_changed_response_without_partial_assembly(self):
        request = encode(self.observer_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        message = encode(self.observer_message_cli(line, request))
        reply = dict(issuedAt=15, validUntil=75, messageSha256=pin(message)["sha256"], signature="A" * 86)
        material = json.loads(self.response_line(line))
        del material["serviceHeaders"], material["observerEnvelope"]
        groups = self.service_batch_cli(line, request, 25)
        material.update(version=4, serviceProofBatches=self.inert_replies(groups, 25), observerResponse=reply)
        for change in (dict(observerResponse=None), dict(observerEnvelope="{}"), dict(version=3)):
            self.channel_cli(line, encode(dict(material, **change)), request, failure="CHANNEL_MATERIAL")
        for change in (dict(signature="A" * 85 + "B"), dict(signature="A" * 86 + "=="), dict(keyId="other"),
                       dict(messageSha256=pin(message[:-1])["sha256"]), dict(validUntil=76), dict(issuedAt=14)):
            changed = dict(material, observerResponse=dict(reply, **change))
            self.channel_cli(line, encode(changed), request, failure="OBSERVER_RESPONSE")
        codec = CANDIDATE["node_line"]

        def changed_codec(args, payload, limit):
            if args[-1] == "--observer-message":
                return encode("changed")
            return codec(args, payload, limit)

        with patch.dict(CANDIDATE["main"].__globals__, node_line=changed_codec):
            self.observer_message_cli(line, request, failure="OBSERVER_MESSAGE")
            self.channel_cli(line, encode(material), request, failure="OBSERVER_MESSAGE")
        self.task.write.assert_not_called()

    def test_proof_batches_emit_the_same_selection_review_and_manifest_as_ordered_headers(self):
        request = encode(self.observer_channel())
        plan = self.plan_cli(request, "--plan-task-channel")
        line = encode(plan)
        headers = [self.inert_header(plan["predictedGrantId"], row) for row in json.loads(plan["requestPlan"])["originals"]]
        expected = self.channel_cli(line, self.response_line(line, serviceHeaders=headers), request)
        material = json.loads(self.response_line(line))
        del material["serviceHeaders"]
        for size in (1, 100):
            groups = self.service_batch_cli(line, request, size)
            self.assertEqual(len(groups), 100 // size)
            returned = self.inert_replies(groups, size)
            result = self.channel_cli(line, encode(dict(material, version=3, serviceProofBatches=returned)), request)
            self.assertEqual(result, expected)
        self.task.write.assert_not_called()

    def test_proof_batches_refuse_wrong_group_missing_duplicate_mixed_and_foreign_responses(self):
        request = encode(self.page_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        groups = self.service_batch_cli(line, request, 25)
        returned = self.inert_replies(groups, 25)
        replies = returned["replies"]
        material = json.loads(self.response_line(line))
        headers = material.pop("serviceHeaders")
        material.update(version=3, serviceProofBatches=returned)
        first, second = replies[0], replies[1]
        a, b = first["proofs"], second["proofs"]
        invalid = [dict(returned, batchSize=x) for x in (True, 0, 101, 24)]
        invalid += [dict(returned, extra=None), dict(returned, replies=replies[1:]),
                    dict(returned, replies=[second, *replies[1:]])]
        foreign = encode(dict(json.loads(groups[-1]), channelSha256="a" * 64))
        for changes in (dict(batchSha256=pin(foreign)["sha256"]),
                        dict(batchSha256=pin(groups[-1].rstrip())["sha256"]), dict(extra=True),
                        dict(proofs=a[1:]), dict(proofs=a[1:] + a[1:2])):
            invalid.append(dict(returned, replies=[dict(first, **changes), *replies[1:]]))
        # All IDs are present exactly once, but two proofs changed groups.
        invalid.append(dict(returned, replies=[dict(first, proofs=b), dict(second, proofs=a), *replies[2:]]))
        for change in (dict(grantId="grant_" + "0" * 64), dict(requestId="missing"), dict(maxCostUnits=True),
                       dict(publicKey="other"), dict(signature=""), dict(extra=None), dict(proofVersion=2)):
            changed = dict(first, proofs=[dict(a[0], **change), *a[1:]])
            invalid.append(dict(returned, replies=[changed, *replies[1:]]))
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            for changed in invalid:
                self.channel_cli(line, encode(dict(material, serviceProofBatches=changed)), request,
                                 failure="SERVICE_PROOF_BATCHES")
            for changed in (dict(material, serviceHeaders=headers), dict(material, serviceHeaderBatches=[headers]),
                            dict(material, serviceProofBatches=None), dict(material, version=2)):
                self.channel_cli(line, encode(changed), request, failure="CHANNEL_MATERIAL")
            with self.assertRaises(ValueError):
                CANDIDATE["plan_installed_from_channel"](
                    self.task, request, line, service_proof_batches=returned, **self.channel_material(line))
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_channel_header_batches_match_all_three_ordered_frames(self):
        request = json.dumps(self.observer_channel(), indent=2).encode()
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        ordered = self.response_line(line)
        expected = self.channel_cli(line, ordered, request)
        material = json.loads(ordered)
        headers = material.pop("serviceHeaders")
        material.update(version=2, serviceHeaderBatches=[[header] for header in reversed(headers)])
        self.assertEqual(self.channel_cli(line, encode(material), request), expected)
        # Group boundaries and arrival order do not change the selection or its pins.
        material["serviceHeaderBatches"] = [headers[1::2], headers[::2]]
        self.assertEqual(self.channel_cli(line, encode(material), request), expected)
        self.task.write.assert_not_called()

    def test_channel_header_batches_require_one_complete_unambiguous_set(self):
        request = encode(self.planned_poll_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        material = json.loads(self.response_line(line))
        headers = material.pop("serviceHeaders")
        material.update(version=2, serviceHeaderBatches=[headers])
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            for changed in (dict(material, version=1), dict(material, version=2.0), dict(material, version=3),
                            dict(material, serviceHeaders=headers), dict(material, serviceHeaderBatches=None)):
                self.channel_cli(line, encode(changed), request, failure="CHANNEL_MATERIAL")
            self.channel_cli(line, self.response_line(line, version=2), request, failure="CHANNEL_MATERIAL")
            for batches in ([], headers, [headers, []], [headers[:-1]], [headers, headers[:1]],
                            [headers[:50], headers[49:-1]], [headers[:-1] + headers[:1]],
                            [[x] for x in headers] + [headers[:1]], [headers[:-1], [None]]):
                self.channel_cli(line, encode(dict(material, serviceHeaderBatches=batches)), request,
                                 failure="SERVICE_HEADER_BATCHES")
            with self.assertRaises(ValueError):
                CANDIDATE["plan_installed_from_channel"](
                    self.task, request, line, service_header_batches=[headers], **self.channel_material(line))
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_channel_header_batches_refuse_changed_bindings_and_noncanonical_envelopes(self):
        request = encode(self.page_channel())
        plan = self.plan_cli(request, "--plan-task-channel")
        line = encode(plan)
        material = json.loads(self.response_line(line))
        headers = material.pop("serviceHeaders")
        row = json.loads(plan["requestPlan"])["originals"][0]
        proof = dict(row, grantId=plan["predictedGrantId"], proofVersion=1, publicKey="inert", signature="inert")

        def wrap(raw):
            return "ServiceCredit " + urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")

        raw = encode(proof)[:-1]
        invalid = [wrap(raw + b" "), wrap(b'{"proofVersion":1,' + raw[1:]), wrap(b"\xff"),
                   wrap(raw) + "=", "ServiceCredit A", "ServiceCredit " + "x" * 1011]
        for change in (dict(requestId="foreign"), dict(grantId="grant_" + "f" * 64),
                       dict(maxCostUnits=row["maxCostUnits"] + 1), dict(maxCostUnits=True),
                       dict(proofVersion=True), dict(proofVersion=2), dict(extra=0),
                       dict(signature=""), dict(publicKey="x" * 257)):
            invalid.append(wrap(encode(dict(proof, **change))[:-1]))
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)) as ports:
            for header in invalid:
                changed = dict(material, version=2, serviceHeaderBatches=[headers[1:], [header]])
                self.channel_cli(line, encode(changed), request, failure="SERVICE_HEADER_BATCHES")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_channel_cli_preserves_noncanonical_request_bytes_and_retained_replies(self):
        request = json.dumps(self.observer_channel(), indent=2).encode()
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        raw, staging, manifest = self.channel_cli(line, self.response_line(line), request)
        selected = json.loads(raw)
        self.assertEqual(selected["requestInput"].encode(), request)
        self.assertEqual(selected["observerInput"], self.template["observerInput"])
        self.assertEqual(json.loads(staging), self.plan_cli(raw, "--synthetic-staging-plan"))
        self.assertEqual(json.loads(manifest)["version"], 11)
        self.task.write.assert_not_called()

    def test_channel_cli_refuses_unreviewed_inputs_and_terminal_output_before_projection(self):
        request = encode(self.page_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        material = self.response_line(line)
        with patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)):
            for options, stage in ((dict(tty=True), "PRIVATE_OUTPUT"), (dict(channel_pin="invalid"), "ARGUMENTS"),
                                   (dict(channel_pin="0" * 64), "CHANNEL_REVIEW"),
                                   (dict(material_pin="0" * 64), "CHANNEL_MATERIAL")):
                self.channel_cli(line, material, request, failure=stage, **options)
            for changed in (request + b"\n", request[:-1], b""):
                self.channel_cli(line, material, changed, failure="SELECTION")
            for changed in (self.response_line(line, version=True), self.response_line(line, credential="unused"),
                            b'{"version":1,' + material[1:], material[:-1], b"\xff\n"):
                self.channel_cli(line, changed, request, failure="CHANNEL_MATERIAL")
            self.channel_cli(line, self.response_line(line, privatePins={}), request, failure="PRIVATE_PINS")
        self.task.write.assert_not_called()

    def test_channel_cli_bounds_each_input_before_assembly(self):
        material = self.response_line(b"unused")
        cap = len(material)
        oversized = b"x" * cap + b"\n"
        with patch.dict(CANDIDATE["main"].__globals__, LIMIT=cap, _channel_supplement=Mock(side_effect=AssertionError)):
            self.channel_cli(oversized, material, b"{}", failure="CHANNEL_REVIEW")
            self.channel_cli(b"{}\n", oversized, b"{}", failure="CHANNEL_MATERIAL")
            self.channel_cli(b"{}\n", material, oversized, failure="SELECTION")

    def test_channel_cli_never_emits_partial_output_for_inconsistent_reviewed_data(self):
        request = encode(self.page_channel())
        report = self.plan_cli(request, "--plan-task-channel")
        line = encode(report)
        changed = encode(dict(report, minimumProviderStateBytes=report["minimumProviderStateBytes"] + 1))
        self.channel_cli(changed, self.response_line(changed), request, failure="SERVICE_PLAN")
        material = json.loads(self.response_line(changed))
        material.update(version=2, serviceHeaderBatches=[material.pop("serviceHeaders")[::-1]])
        self.channel_cli(changed, encode(material), request, failure="SERVICE_PLAN")
        headers = self.channel_material(line)["service_headers"]
        self.channel_cli(line, self.response_line(line, serviceHeaders=headers[::-1]), request, failure="BUNDLE")
        self.channel_cli(line, self.response_line(line, totalMs=0), request, failure="MANIFEST")
        self.task.write.assert_not_called()

    def test_channel_assembly_matches_explicit_selection_for_pages_and_recorded_replies(self):
        example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
        recorded = dict(self.observer_channel(), bundleInput=self.channel_input["bundleInput"])
        writes = []
        for source in (self.planned_poll_channel(), recorded):
            with self.subTest(pages="observerPages" in source["channelInput"]), self.installed_task():
                inputs = dict(self.channel_args, bundle_input=source["bundleInput"], channel_input=source["channelInput"])
                request, line = CANDIDATE["plan_installed_channel"](self.task, **inputs)
                explicit = example["example_planned_candidate"](self.template, request, json.loads(line), CANDIDATE)
                raw, staging = CANDIDATE["plan_installed_from_channel"](
                    self.task, request, line, **self.channel_material(line))
                self.assertEqual(raw, encode(explicit))
                expected = self.plan_cli(encode(explicit), "--synthetic-staging-plan")
                self.assertEqual(staging, encode(expected))
                writes.append({row["role"]: row for row in expected["writes"]})
                self.task.write.assert_not_called()
        # Preserve the exact bytes of each observation source, even for the same inclusion.
        self.assertEqual({key for key in writes[0] if writes[0][key] != writes[1][key]},
                         {"manifest", "observerPreparation"})

    def test_channel_assembly_rejects_incomplete_inputs_before_private_pins_or_projection(self):
        request = encode(self.page_channel())
        line = encode(self.plan_cli(request, "--plan-task-channel"))
        args = self.channel_material(line)
        limits, headers = args["profile_limits"], args["service_headers"]
        with patch.dict(CANDIDATE["RUNNER"], synthetic_fixture_pins=Mock(side_effect=AssertionError)), \
                patch.dict(CANDIDATE["main"].__globals__, node_line=Mock(side_effect=AssertionError)):
            def refuse(raw, plan, stage, **changes):
                stages = []
                with self.assertRaises(ValueError):
                    CANDIDATE["plan_installed_from_channel"](
                        self.task, raw, plan, mark_stage=stages.append, **dict(args, **changes))
                self.assertEqual(stages[-1], stage)

            refuse(request, line, "CHANNEL_REVIEW", service_plan_sha256="0" * 64)
            refuse(request, line[:-1], "CHANNEL_REVIEW", service_plan_sha256=pin(line[:-1])["sha256"])
            refuse(request + b" ", line, "SELECTION")
            refuse(encode(self.channel_input), encode(self.channel), "PLANNED_OBSERVER",
                   service_plan_sha256=pin(encode(self.channel))["sha256"])
            refuse(request, line, "PLANNED_OBSERVER", observer_envelope="")
            for bad in (headers[:-1], headers + headers[:1], headers[:-1] + [None], {}):
                refuse(request, line, "SERVICE_HEADERS", service_headers=bad)
            for bad in ({}, dict(limits, expectedCostUnits=2), dict(limits, observerRecordKey="other"),
                        dict(limits, recoveryDeadlineMs=True), dict(limits, journalOperationBudgetMs=0),
                        dict(limits, maximumUnresolvedAgeDays=1.5)):
                refuse(request, line, "PROFILE_LIMITS", profile_limits=bad)
        self.task.write.assert_not_called()

    def test_channel_assembly_rechecks_the_plan_envelope_and_header_order(self):
        request = encode(self.planned_poll_channel())
        plan = self.plan_cli(request, "--plan-task-channel")
        line = encode(plan)
        changed = encode(dict(plan, minimumProviderStateBytes=plan["minimumProviderStateBytes"] + 1))
        args = self.channel_material(line)
        envelope = dict(json.loads(args["observer_envelope"]), attestationId="sha256:" + "8" * 64)
        headers = args["service_headers"]
        for supplied, changes, stage in (
                (changed, {}, "SERVICE_PLAN"),
                (line, dict(observer_envelope=encode(envelope)[:-1].decode()), "OBSERVER_REPLIES"),
                (line, dict(service_headers=headers[:-2] + headers[-2:][::-1]), "BUNDLE")):
            stages = []
            with self.subTest(stage=stage), self.assertRaises(ValueError):
                CANDIDATE["plan_installed_from_channel"](
                    self.task, request, supplied, mark_stage=stages.append,
                    **dict(self.channel_material(supplied), **changes))
            self.assertEqual(stages[-1], stage)
        self.task.write.assert_not_called()

    def test_channel_assembly_handles_collisions_and_preserves_independent_limits_through_readback(self):
        self.check_limit_readback(dict(recoveryDeadlineMs=750, journalOperationBudgetMs=700,
                                       maximumUnresolvedAgeDays=2))

    def test_channel_assembly_accepts_exact_recovery_journal_and_age_ceilings(self):
        self.check_limit_readback(dict(recoveryDeadlineMs=60000, journalOperationBudgetMs=60000,
                                       maximumUnresolvedAgeDays=2**31 - 1), busy=5000)

    def check_limit_readback(self, limits, *, busy=None):
        rows = [dict(requestId="acceptance.tampered" + (f".{i}" if i else ""), maxCostUnits=2**53 - 1)
                for i in range(100)]
        source = self.planned_poll_channel()
        if busy is not None:
            source = json.loads(encode(source))
            source["bundleInput"]["scenario"]["timing"]["busyTimeoutMs"] = busy
        with self.installed_task() as obs:
            with self.fresh_layout():
                request, line = self.fresh_channel(bundle_input=source["bundleInput"],
                    channel_input=source["channelInput"], workload=dict(originals=rows))
            args = self.channel_material(line)
            args["profile_limits"] = limits.copy()
            grant = json.loads(line)["predictedGrantId"]
            args["service_headers"] = [self.inert_header(grant, row) for row in rows]
            raw, staging = CANDIDATE["plan_installed_from_channel"](self.task, request, line, **args)
            obs.now = int(json.loads(staging)["fundingStartWindowMs"]["opensAt"])
            with self.staged_files(obs):
                receipt, report = CANDIDATE["stage_and_check_installation"](
                    self.task, raw, staging, staging_sha256=pin(staging)["sha256"], parts=self.parts)
        self.assertEqual((receipt["files"], report["applicationProgramsExecuted"]), (18, 0))

        def read(role):
            return json.loads(self.files[RUNNER["FILES"][role]])

        self.assertEqual(read("negativeProfile"), dict(negativeAcceptanceVersion=1, foreignGrantId="acceptance.foreign",
                         changedRequestId="acceptance.tampered.100", changedMaxCostUnits=1))
        self.assertEqual(read("offerRefusalProfile")["offerVersion"], 2)
        if busy is not None:
            self.assertEqual(read("recoveryProfile")["backendOptions"]["limits"]["busyTimeoutMs"], busy)
        self.assertEqual(read("recoveryProfile")["payerOptions"]["deadlineMs"], limits["recoveryDeadlineMs"])
        self.assertEqual(read("providerJournalProfile")["operationBudgetMs"], limits["journalOperationBudgetMs"])
        self.assertEqual(read("signerProfile")["uncertaintyAgeLimits"]["maximumUnresolvedAgeDays"],
                         limits["maximumUnresolvedAgeDays"])

    def test_channel_assembly_keeps_the_alternative_offer_distinct_at_the_integer_limit(self):
        buyer = json.loads(self.channel_input["bundleInput"]["runProfile"])
        purchase = json.loads(buyer["purchaseExpectationJson"])
        purchase["offer"]["offerVersion"] = 2**53 - 1
        buyer["purchaseExpectationJson"] = encode(purchase)[:-1].decode()
        originals = json.loads(self.channel["requestPlan"])["originals"]
        limits = self.channel_material(encode(self.channel))["profile_limits"]
        profile = json.loads(CANDIDATE["clean_profile_plan"](buyer, originals, limits))
        self.assertEqual(profile["refusedOfferVersion"], 1)
        self.assertEqual(profile["changedMaxCostUnits"], 2)
        self.assertNotIn("observerRecordKey", profile)

    @staticmethod
    def inert_header(grant, row):
        proof = dict(row, proofVersion=1, grantId=grant, publicKey="placeholder", signature="placeholder")
        return "ServiceCredit " + urlsafe_b64encode(encode(proof)[:-1]).rstrip(b"=").decode("ascii")

    def test_installed_header_batches_keep_individual_ceilings_replay_and_recovery(self):
        rows = [dict(requestId=f"job:{(i + 71) % 100}", maxCostUnits=i + 3) for i in range(100)]
        rows[-1]["maxCostUnits"] = 2**53 - 1
        source = self.planned_poll_channel()
        with self.installed_task() as obs:
            inputs = dict(self.channel_args, bundle_input=source["bundleInput"], channel_input=source["channelInput"],
                          workload=dict(originals=rows))
            request, line = CANDIDATE["plan_installed_channel"](self.task, **inputs)
            grant = json.loads(line)["predictedGrantId"]
            headers = [self.inert_header(grant, row) for row in rows]
            args = self.channel_material(line)
            del args["service_headers"]
            returned = tuple(reversed(headers))
            raw, staging = CANDIDATE["plan_installed_from_channel"](
                self.task, request, line, service_header_batches=(returned[:41], returned[41:]), **args)
            batches = CANDIDATE["prepare_service_batches"](request, line, service_plan_sha256=pin(line)["sha256"],
                                                           batch_size=41)
            rebuilt = CANDIDATE["plan_installed_from_channel"](
                self.task, request, line, service_proof_batches=self.inert_replies(batches, 41), **args)
            self.assertEqual(rebuilt, (raw, staging))
            self.task.write.assert_not_called()
            obs.now = int(json.loads(staging)["fundingStartWindowMs"]["opensAt"])
            with self.staged_files(obs):
                CANDIDATE["stage_and_check_installation"](
                    self.task, raw, staging, staging_sha256=pin(staging)["sha256"], parts=self.parts)
        calls = [json.loads(cmd) for cmd in self.files[RUNNER["FILES"]["commands"]].splitlines()]
        self.assertEqual([call["input"]["authorizationHeader"] for call in calls[4:104]], headers)
        self.assertEqual(calls[104]["input"], calls[4]["input"])
        recovery = json.loads(self.files[RUNNER["FILES"]["recoveryProfile"]])
        self.assertEqual(recovery["requestKey"], dict(grantId=grant, requestId=rows[0]["requestId"]))
        self.assertEqual(recovery["authorizationHeader"], headers[0])

    def test_installed_workload_preserves_order_ceilings_replay_and_history(self):
        rows = [dict(requestId=f"batch:{(i + 71) % 100:02d}", maxCostUnits=i + 3) for i in range(100)]
        rows[50]["requestId"] = "X" * 128
        rows[-1]["maxCostUnits"] = 2**53 - 1
        with self.installed_task() as obs:
            supplied = [dict(row) for row in rows]

            def change_after_selection(stage):
                if stage == "HOST_SELECTION":
                    supplied[0]["maxCostUnits"] += 1
                    supplied.reverse()

            self.channel_args.update(workload=dict(originals=supplied), mark_stage=change_after_selection)
            request, line = CANDIDATE["plan_installed_channel"](self.task, **self.channel_args)
            self.assertNotEqual(supplied, rows)
            self.assertEqual(json.loads(request)["workload"], dict(originals=rows))
            plan = json.loads(line)
            for key in ("predictedGrantId", "fundingCommandsPin", "rpcFixturePin"):
                self.assertEqual(plan[key], self.channel[key])
            grant = plan["predictedGrantId"]
            self.assertEqual(json.loads(plan["requestPlan"])["originals"], rows)

            # Inert DATA envelopes, deliberately supplied out of order.
            headers = {row["requestId"]: self.inert_header(grant, row) for row in reversed(rows)}
            selected = self.channel_candidate
            raw, staging = CANDIDATE["plan_installed_candidate"](
                self.task, request, service_plan_sha256=pin(line)["sha256"], service_headers_by_id=headers,
                profile_plan=selected["bundleInput"]["profilePlan"], observer_input=selected["observerInput"],
                bootstrap_ms=selected["bootstrapMs"], total_ms=selected["totalMs"], parts=self.parts)
            obs.now = int(json.loads(staging)["fundingStartWindowMs"]["opensAt"])
            with self.staged_files(obs):
                receipt, report = CANDIDATE["stage_and_check_installation"](
                    self.task, raw, staging, staging_sha256=pin(staging)["sha256"], parts=self.parts)
        self.assertEqual(receipt["files"], 18)
        data = {key: self.files[RUNNER["FILES"][key]]
                for key in ("commands", "runReplies", "recoveryProfile", "recoveryReply")}
        commands = data["commands"].splitlines(keepends=True)
        self.assertEqual((len(commands), len(data["runReplies"].splitlines())), (106, 105))
        self.assertEqual(plan["buyerChannelBytes"]["output"], len(data["runReplies"]))
        calls = [json.loads(line) for line in commands]
        expected = []
        for row, call in zip(rows, calls[4:104], strict=True):
            key = row["requestId"]
            original = call["input"]
            self.assertEqual(original["requestId"], key)
            self.assertEqual(original["originalRequestJson"],
                             RUNNER["service_request_text"](grant, key, row["maxCostUnits"]))
            self.assertEqual(original["authorizationHeader"], headers[key])
            expected.append(dict(requestId=key, authorizationHeader=headers[key]))
        self.assertEqual(calls[104]["operation"], "replayService")
        self.assertEqual(calls[104]["input"], calls[4]["input"])
        recovery = json.loads(data["recoveryProfile"])
        self.assertEqual(recovery["requestKey"], dict(grantId=grant, requestId=rows[0]["requestId"]))
        self.assertEqual(recovery["authorizationHeader"], headers[rows[0]["requestId"]])
        history, _ = RUNNER["recorded_history_plan"](data, commands)
        self.assertEqual(json.loads(history)["requests"], expected)
        self.assertEqual(pin(history), report["recordedHistoryInputPin"])

    def test_installed_scenario_reproduces_the_complete_reviewed_manifest(self):
        original = self.channel_candidate
        expected = self.plan_cli(encode(original), "--synthetic-staging-plan")
        with self.installed_task() as obs:
            self.channel_args["bundle_input"] = self.scenario_input
            self.channel_args["channel_input"] = self.observer_channel()["channelInput"]
            request, line = CANDIDATE["plan_installed_channel"](self.task, **self.channel_args)
            self.assertEqual(json.loads(request)["bundleInput"], self.scenario_input)
            self.assertEqual(json.loads(line)["observerRequest"], original["observerInput"]["request"])
            raw, plan = CANDIDATE["plan_installed_candidate"](
                self.task, request, service_plan_sha256=pin(line)["sha256"],
                service_headers_by_id=original["serviceHeadersById"], profile_plan=original["bundleInput"]["profilePlan"],
                observer_input=original["observerInput"], bootstrap_ms=original["bootstrapMs"],
                total_ms=original["totalMs"], parts=self.parts)
            plan = json.loads(plan)
            self.assertNotEqual(plan["selectionSha256"], expected["selectionSha256"])
            self.assertEqual(plan, dict(expected, selectionSha256=pin(raw)["sha256"]))
            self.task.write.assert_not_called()
            result = self.installed_stage(raw, plan)
        self.assertEqual((result["files"], len(obs.packages)), (18, 808))
        self.assertEqual(pin(self.files["manifest.private.json"]), expected["manifestPin"])
        for role, digest in json.loads(line)["taskProfilePins"].items():
            self.assertEqual(pin(self.files[RUNNER["FILES"][role]]), digest)

    def test_installed_task_refuses_before_projection(self):
        with self.installed_task() as obs, patch.dict(CANDIDATE["main"].__globals__,
                node_line=Mock(side_effect=AssertionError)) as ports:
            for change, stage in ((dict(source_pins_sha256="0" * 64), "SOURCE_PLAN"),
                                  (dict(runtime_pin=pin(bytes(122))), "RUNTIME_MATCH")):
                with self.assertRaises(ValueError):
                    CANDIDATE["plan_installed_channel"](self.task, **{**self.channel_args, **change})
                self.assertEqual(obs.stages[-1], stage)
            obs.missing = 404
            with self.assertRaises(FileNotFoundError):
                CANDIDATE["plan_installed_channel"](self.task, **self.channel_args)
            self.assertEqual(obs.stages[-1], "PACKAGE_404_MISSING")
            obs.missing = None
            obs.occupied = True
            with self.assertRaises(ValueError):
                CANDIDATE["plan_installed_channel"](self.task, **self.channel_args)
            self.assertEqual(obs.stages[-1], "TASK_LAYOUT")
            for selection in (self.template, self.planned):
                raw = encode(selection)
                with self.assertRaises(ValueError):
                    CANDIDATE["stage_installed_candidate"](self.task, io.BytesIO(raw), parts=self.parts,
                        selection_sha256=pin(raw)["sha256"], header_sha256="0" * 64, manifest_sha256="0" * 64,
                        mark_stage=obs.stages.append)
                self.assertEqual(obs.stages[-1], "SELECTION")
            ports["node_line"].assert_not_called()
        self.task.write.assert_not_called()

    def test_installed_task_stops_before_writes_when_the_host_or_selection_changes(self):
        with self.installed_task() as obs:
            raw, plan = self.installed_plan()
            floor = int(json.loads(self.template["hostReceipt"])["requiredFreeBytes"])
            with patch.object(obs, "available", floor - 1), self.assertRaises(CANDIDATE["CapacityError"]) as low:
                self.installed_stage(raw, plan)
            self.assertEqual((obs.stages[-1], low.exception.shortfall_bytes), ("SPENDING_CAPACITY", 1))
            self.task.write.assert_not_called()
            for changed, stage in ((dict(missing=404), "PACKAGE_404_MISSING"), (dict(device=456), "TASK_LAYOUT"),
                                   (dict(runtime=pin(bytes(121))), "RUNTIME_MATCH"),
                                   (dict(available=floor + plan["stagingBytes"] - 1), "STAGING_CAPACITY"),
                                   (dict(now=2**53), "FUNDING_WINDOW")):
                with self.subTest(stage=stage), patch.dict(vars(obs), changed):
                    with self.assertRaises((FileNotFoundError, ValueError)):
                        self.installed_stage(raw, plan)
                    self.assertEqual(obs.stages[-1], stage)
            for change, stage in ((dict(parts=None), "PRIVATE_PINS"),
                                  (dict(parts=dict(self.parts, credential=b"x" * 32)), "PRIVATE_PINS"),
                                  (dict(header_sha256="0" * 64), "REVIEWED_PINS")):
                with self.assertRaises(ValueError):
                    self.installed_stage(raw, plan, **change)
                self.assertEqual(obs.stages[-1], stage)
        self.task.write.assert_not_called()

    def test_task_layout_rejects_every_path_override_before_node(self):
        templates = self.template["bundleInput"]
        count = 0
        sections = dict(runProfile=["configuration.storeOptions", "spendingFile", "spendingFile.storageProfile"],
                        providerProfile=["serviceStore", "intakeStore", "journal", "funding"])
        for field, paths in sections.items():
            explicit = json.loads(self.recorded["bundleInput"][field])
            profile = json.loads(templates[field])
            for path in paths:
                original, target = explicit, profile
                for part in path.split("."):
                    original, target = original[part], target[part]
                for name in original.keys() - target.keys():
                    with self.subTest(section=path, name=name), patch.dict(target, {name: original[name]}):
                        inputs = {**templates, field: encode(profile)[:-1].decode()}
                        self.candidate_cli(encode(dict(self.template, bundleInput=inputs)), stage="HOST_INPUTS")
                        count += 1
            self.candidate_cli(encode(dict(self.template, bundleInput={**templates, field: templates[field] + " "})),
                               stage="HOST_INPUTS")
        self.assertEqual(count, 11)

    def test_task_layout_requires_the_exact_host_and_staging_task(self):
        selected = self.template
        for edits in (dict(spendingRoot="/synthetic/other"), dict(journalRoot="/another/provider"),
                      dict(spendingRoot="/budget", journalRoot="/provider"), dict(journalRoot="/synthetic//provider")):
            host = encode({**json.loads(selected["hostSelection"]), **edits})
            observed = encode(dict(json.loads(selected["hostReceipt"]), selectionSha256=pin(host)["sha256"]))
            self.candidate_cli(encode(dict(selected, hostSelection=host.decode(), hostReceipt=observed.decode())),
                               stage="HOST_INPUTS")
        raw = encode(selected)
        self.task.scratch = Path("/another")
        op = CANDIDATE["stage_synthetic_candidate"]
        with patch.dict(op.__globals__, node_line=Mock(side_effect=AssertionError)), self.assertRaises(ValueError):
            op(self.task, io.BytesIO(raw), parts=self.parts, selection_sha256=pin(raw)["sha256"],
               header_sha256="0" * 64, manifest_sha256="0" * 64)
        self.task.write.assert_not_called()

    def test_synthetic_frames_match_the_shared_node_decoder_at_both_limits(self):
        # Only inert test bytes enter the DATA decoder. No TLS context is constructed.
        decoder = """
import assert from 'node:assert/strict';
import { captureIssuedProviderTlsFrame } from './src/issued-provider-operator-bootstrap.js';
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const raw = Buffer.concat(chunks);
const part = captureIssuedProviderTlsFrame(raw);
try {
  assert.ok(part.material.key.every(b => b === 0xff) && part.material.cert.every(b => b === 0));
  console.log(JSON.stringify([part.material.key.length, part.material.cert.length]));
} finally { part.release(); }
"""
        for key, cert in ((1, 1), (257, 129), (65536, 65536)):
            parts = dict(self.parts, providerTls=dict(key=b"\xff" * key, cert=bytes(cert)))
            frame = RUNNER["_synthetic_binary_inputs"](parts)["providerTls"]
            self.assertEqual(len(frame), 8 + key + cert)
            sizes = CANDIDATE["node_line"](("--input-type=module", "--eval", decoder), frame, 64)
            self.assertEqual(json.loads(sizes), [key, cert])

    def test_synthetic_parts_are_bounded_and_never_accepted_as_selection_fields(self):
        for change in (dict(extra=b""), dict(credential=b"x" * 31), dict(credential=b"x" * 33),
                       dict(credential=bytearray(32)), dict(providerTls={}), dict(rpcTls="path")):
            with self.assertRaises(ValueError):
                RUNNER["synthetic_fixture_pins"]({**self.parts, **change})
        for role in ("providerTls", "rpcTls"):
            for name in ("key", "cert"):
                for value in (b"", bytes(65537), "text"):
                    pair = {**self.parts[role], name: value}
                    with self.assertRaises(ValueError):
                        RUNNER["synthetic_fixture_pins"]({**self.parts, role: pair})
            pins = {**self.recorded["privatePins"], role: pin(bytes(9))}
            self.candidate_cli(encode(dict(self.recorded, privatePins=pins)), stage="PRIVATE_PINS")
        self.candidate_cli(encode(dict(self.recorded, parts={})))

    def test_synthetic_registration_checks_role_pins_and_every_destination_before_writes(self):
        swapped = dict(self.parts, providerTls=self.parts["rpcTls"], rpcTls=self.parts["providerTls"])
        for parts in (swapped, dict(self.parts, credential=b"x" * 32), dict(self.parts, rpcTls=dict(key=b"", cert=b"x"))):
            with self.assertRaises(ValueError):
                self.stage(new_manifest=self.manifest, synthetic_parts=parts)
        with self.assertRaises(ValueError):
            self.stage(synthetic_parts=self.parts)
        for name in ("provider-tls.bin", "rpc-tls.bin", "credential.bin"):
            self.ports["optional_lstat"].side_effect = lambda path: self.info if path.name == name else self.lookup(path)
            with self.assertRaises(ValueError):
                self.stage(new_manifest=self.manifest, synthetic_parts=self.parts)
        self.task.write.assert_not_called()

    def test_synthetic_capacity_charges_all_inputs_and_rechecks_before_binary_writes(self):
        pins = json.loads(self.manifest)["fixturePins"]
        floor = int(json.loads(self.candidate_selection()["hostReceipt"])["requiredFreeBytes"])
        room = floor + len(self.manifest) + sum(row["bytes"] for row in pins.values())
        balance = floor + sum(pins[k]["bytes"] for k in RUNNER["PRIVATE_FIXTURE_SIZES"])
        stages = []
        self.ports["spending_available_bytes"].side_effect = (OSError(), room - 1, room, balance - 1)
        with self.assertRaises(OSError):
            self.stage(new_manifest=self.manifest, synthetic_parts=self.parts, mark_stage=stages.append)
        self.assertEqual(stages[-1], "STAGING_SPACE_READ")
        with self.assertRaises(RUNNER["CapacityError"]) as low:
            self.stage(new_manifest=self.manifest, synthetic_parts=self.parts, mark_stage=stages.append)
        self.assertEqual(stages[-1], "STAGING_CAPACITY")
        self.assertEqual((low.exception.required_bytes, low.exception.available_bytes, low.exception.shortfall_bytes),
                         (room, room - 1, 1))
        self.task.write.assert_not_called()
        with self.assertRaises(RUNNER["CapacityError"]) as low:
            self.stage(new_manifest=self.manifest, synthetic_parts=self.parts, mark_stage=stages.append)
        self.assertEqual(stages[-1], "STAGING_CAPACITY")
        self.assertEqual((low.exception.required_bytes, low.exception.available_bytes, low.exception.shortfall_bytes),
                         (balance, balance - 1, 1))
        self.assertEqual(len(self.files), 15)
        self.ports["checked_stat"].assert_not_called()

    def test_full_plan_refuses_a_host_receipt_short_by_one_binary_byte(self):
        candidate = self.candidate_selection()
        receipt = json.loads(candidate["hostReceipt"])
        expected = dict(json.loads(self.manifest), node=dict(self.selection["node"], **pin(bytes(120))))
        private = sum(p["bytes"] for p in candidate["privatePins"].values())
        receipt["availableBytes"] = str(int(receipt["availableBytes"]) + len(encode(expected)) + private - 1)
        raw = encode(dict(candidate, hostReceipt=encode(receipt).decode()))
        stages = []
        operation = CANDIDATE["staging_plan"]
        with patch.dict(operation.__globals__, node_line=Mock(return_value=self.bundle)):
            plan = operation(io.BytesIO(raw), pin(raw)["sha256"])
            self.assertEqual((plan["stagingFiles"], plan["separateBytes"]), (15, private))
            with self.assertRaises(ValueError):
                operation(io.BytesIO(raw), pin(raw)["sha256"], stages.append, complete=True)
        self.assertEqual(stages[-1], "STAGING_CAPACITY")
        self.task.write.assert_not_called()

    def test_partial_binary_registration_preserves_files_and_stops_before_credential(self):
        def changed(path, *args):
            info = self.binary_stat(path, *args)
            if path.name == "rpc-tls.bin":
                info.st_size -= 1
            return info

        self.ports["checked_stat"].side_effect = changed
        with self.assertRaises(ValueError):
            self.stage(new_manifest=self.manifest, synthetic_parts=self.parts)
        self.assertEqual((len(self.files), self.task.write.call_count), (17, 17))
        self.assertNotIn("credential.bin", self.files)

    def test_staging_plan_requires_space_for_the_manifest_before_output(self):
        raw = encode(self.candidate_selection())  # Space for exactly fourteen texts.
        main = CANDIDATE["main"]
        args = ["prepare-clean-candidate.py", "--selection-sha256", pin(raw)["sha256"], "--staging-plan"]
        output, errors = io.BytesIO(), io.StringIO()
        system = SimpleNamespace(argv=args, stdin=SimpleNamespace(buffer=io.BytesIO(raw)),
                                 stdout=SimpleNamespace(buffer=output), stderr=errors)
        with patch.dict(main.__globals__, sys=system, node_line=Mock(return_value=self.bundle)):
            self.assertEqual(main(), 1)
        self.assertEqual(output.getvalue(), b"")
        self.assertEqual(errors.getvalue(), "CLEAN_CANDIDATE_PREPARATION_UNKNOWN\nstage=STAGING_CAPACITY\n")
        self.task.write.assert_not_called()

    def test_recorded_replies_require_one_source_and_no_manual_overrides(self):
        selected = self.recorded
        inputs, source = selected["bundleInput"], selected["observerInput"]
        for change in (dict(version=1), dict(version=2.0), dict(observerPreparation=self.report["observerPreparation"])):
            self.candidate_cli(encode({**selected, **change}))
        self.candidate_cli(encode(dict(selected, sourcePinsSha256="0" * 64)), stage="SOURCE_PLAN")
        self.candidate_cli(encode(dict(selected, bundleInput=dict(inputs, inclusion=self.report["inclusion"]))),
                           stage="HOST_INPUTS")
        plan = dict(json.loads(inputs["profilePlan"]), observerRecordKey=self.report["observerRecordKey"])
        for text in (encode(plan)[:-1].decode(), inputs["profilePlan"] + " "):
            self.candidate_cli(encode(dict(selected, bundleInput=dict(inputs, profilePlan=text))), stage="OBSERVER_REPLIES")
        for replacement in (dict(source, providerProfile=inputs["providerProfile"]), dict(source, replies=[]),
                            dict(source, replies="x" * (CANDIDATE["OBSERVER_LIMIT"] + 1))):
            self.candidate_cli(encode(dict(selected, observerInput=replacement)), stage="OBSERVER_REPLIES")

    def test_recorded_replies_require_the_exact_observer_receipt(self):
        source, inputs = self.recorded["observerInput"], self.recorded["bundleInput"]
        observer = json.loads(self.report["observerPreparation"])
        observer["observations"].reverse()
        # Preserve a valid revision sequence while replacing both raw replies.
        for row, revision in zip(observer["observations"], (0, 3)):
            row["expectedRevision"] = revision
        swapped = encode(observer)
        for change in (dict(status="UNKNOWN"), dict(nativeExecutions=False), dict(attestationVerification="PASS"),
                       dict(inclusion="{}"), dict(observerRecordKey="sha256:" + "0" * 64),
                       dict(observerPreparationPin=pin(self.observer)),
                       dict(observerPreparation=swapped.decode(), observerPreparationPin=pin(swapped))):
            producer = Mock(return_value=encode({**self.report, **change}))
            operation = CANDIDATE["prepare_observer"]
            with patch.dict(operation.__globals__, node_line=producer), self.assertRaises(ValueError):
                operation(inputs, source)
            producer.assert_called_once()

    def test_recorded_replies_stop_before_bundle_on_inconsistent_original_or_page_order(self):
        source, inputs = self.recorded["observerInput"], self.recorded["bundleInput"]
        reversed_rows = encode(json.loads(source["replies"])[::-1])[:-1].decode()
        original = dict(json.loads(inputs["originalFunding"]), transactionId="zenontx:" + "0" * 64)
        for change in (dict(observerInput=dict(source, replies=reversed_rows)),
                       dict(bundleInput=dict(inputs, originalFunding=encode(original)[:-1].decode()))):
            payload = encode({**self.recorded, **change})
            operation = CANDIDATE["prepare_candidate"]
            producer = Mock(wraps=CANDIDATE["node_line"])
            stages = []
            with patch.dict(operation.__globals__, node_line=producer), self.assertRaises(ValueError):
                operation(io.BytesIO(payload), pin(payload)["sha256"], stages.append)
            self.assertEqual(stages[-1], "OBSERVER_REPLIES")
            producer.assert_called_once()
            self.assertEqual(producer.call_args.args[0], (RUNNER["PREFLIGHT"], "--prepare-observer-fixture"))
        self.task.write.assert_not_called()

    def test_recorded_candidate_requires_the_same_rpc_inclusion(self):
        inputs = self.recorded["bundleInput"]
        cycle = json.loads(inputs["rpcCycle"])
        cycle["provider"]["polls"][0]["confirmationDetail"]["momentumHeight"] += 1
        payload = encode(dict(self.recorded, bundleInput=dict(inputs, rpcCycle=encode(cycle)[:-1].decode())))
        stages = []
        with self.assertRaises(ValueError):
            CANDIDATE["prepare_candidate"](io.BytesIO(payload), pin(payload)["sha256"], stages.append)
        self.assertEqual(stages[-2:], ["OBSERVER_REPLIES", "BUNDLE"])
        self.task.write.assert_not_called()

    def test_bundle_input_has_one_format_and_no_fallback(self):
        selected = self.bundle_selection()
        for change in (dict(version=1), dict(version=2.0), dict(profiles=self.selection["profiles"]),
                       dict(preparedPin=pin(self.prepared)), dict(bundlePin=pin(self.prepared)),
                       dict(bundlePin=dict(bytes=RUNNER["PREFLIGHT_INPUT_CAP"] + 1, sha256="0" * 64))):
            line = encode({**selected, **change})
            with self.assertRaises(ValueError):
                BUILDER["build_manifest"](io.BytesIO(line + self.bundle + self.observer), pin(line)["sha256"], RUNNER)
        self.task.write.assert_not_called()

    def test_bundle_rechecks_nested_bytes_after_a_new_outer_pin(self):
        data = json.loads(self.bundle)
        profiles = data["profiles"]
        frames = [self.bundle[:-1], self.bundle + b"\n", b'{"version":1,' + self.bundle[1:]]
        for change in (dict(status="UNKNOWN"), dict(version=True), dict(nativeExecutions=False),
                       dict(prepared=data["prepared"][:-1]), dict(prepared={}), dict(unexpected=True),
                       dict(profiles={**profiles, "runProfile": profiles["runProfile"] + " "})):
            frames.append(encode({**data, **change}))
        for frame in frames:
            line = encode({**self.bundle_selection(), "bundlePin": pin(frame)})
            with self.assertRaises(ValueError):
                BUILDER["build_manifest"](io.BytesIO(line + frame + self.observer), pin(line)["sha256"], RUNNER)
        self.task.write.assert_not_called()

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
        buyer = json.loads(self.selection["profiles"]["runProfile"])
        minimum = buyer["configuration"]["fundingOptions"]["deadlineMs"] + 1050 + 1003
        for budget in (minimum - 1, minimum):
            line = encode(dict(self.selection, totalMs=budget))
            stream = io.BytesIO(line + self.prepared + self.observer)
            if budget < minimum:
                with self.assertRaises(ValueError):
                    BUILDER["build_manifest"](stream, pin(line)["sha256"], RUNNER)
            else:
                manifest = BUILDER["build_manifest"](stream, pin(line)["sha256"], RUNNER)
                self.assertEqual(json.loads(manifest)["totalMs"], minimum)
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

    def test_new_manifest_checks_all_destinations_device_and_full_cost_before_writing(self):
        for name in ("manifest.private.json", "observer-preparation.json", "linux-cli-acceptance"):
            self.ports["optional_lstat"].side_effect = lambda path: self.info if path.name == name else self.lookup(path)
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.stage(new_manifest=self.manifest)
        self.ports["optional_lstat"].side_effect = lambda path: (
            SimpleNamespace(**{**vars(self.info), "st_dev": 999}) if path == self.task.scratch else self.lookup(path))
        with self.assertRaises(ValueError):
            self.stage(new_manifest=self.manifest)
        self.ports["optional_lstat"].side_effect = self.lookup
        policy = json.loads(self.selection["profiles"]["runProfile"])["spendingFile"]["filePolicy"]
        pins = json.loads(self.manifest)["fixturePins"]
        total = len(self.manifest) + sum(pins[k]["bytes"] for k in RUNNER["CAPS"])
        self.ports["spending_available_bytes"].return_value = RUNNER["spending_required_bytes"](policy) + total - 1
        with self.assertRaises(ValueError):
            self.stage(new_manifest=self.manifest)
        self.task.write.assert_not_called()

    def test_new_manifest_refuses_changed_or_noncanonical_bytes_before_write(self):
        for raw in (self.manifest[:-1], self.manifest + b" ", b'{"version":11,' + self.manifest[1:]):
            with self.assertRaises(ValueError):
                self.stage(new_manifest=raw, manifest_sha256=pin(raw)["sha256"])
        with self.assertRaises(ValueError):
            self.stage(new_manifest=self.manifest, manifest_sha256="0" * 64)
        self.task.write.assert_not_called()

    def test_new_manifest_failed_registration_holds_only_the_manifest(self):
        self.ports["checked"].side_effect = lambda *_: b"changed"
        with self.assertRaises(ValueError):
            self.stage(new_manifest=self.manifest)
        self.assertEqual(self.files, {"manifest.private.json": self.manifest})
        self.task.write.assert_called_once()

    def test_new_manifest_unexpected_writer_path_stops_before_any_text(self):
        self.task.write.side_effect = None
        self.task.write.return_value = self.task.scratch / "other.json"
        with self.assertRaises(ValueError):
            self.stage(new_manifest=self.manifest)
        self.task.write.assert_called_once_with("manifest.private.json", self.manifest, disposable=False)
        self.ports["checked"].assert_not_called()

    def test_new_manifest_final_readback_failure_preserves_all_files(self):
        self.ports["checked"].side_effect = lambda path, limit, private: (
            b"changed" if path.name == "manifest.private.json" and len(self.files) == 15 else self.read(path, limit, private))
        with self.assertRaises(ValueError):
            self.stage(new_manifest=self.manifest)
        self.assertEqual((len(self.files), self.task.write.call_count), (15, 15))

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
        floor = int(json.loads(self.candidate_selection()["hostReceipt"])["requiredFreeBytes"])
        self.ports["spending_available_bytes"].side_effect = (2**40, 0)
        stages = []
        with self.assertRaises(RUNNER["CapacityError"]) as low:
            self.stage(mark_stage=stages.append)
        self.assertEqual(stages[-1], "STAGING_CAPACITY")
        self.assertEqual((low.exception.required_bytes, low.exception.available_bytes, low.exception.shortfall_bytes),
                         (floor, 0, floor))
        self.assertEqual((len(self.files), self.task.write.call_count), (14, 14))
        self.assertEqual(self.ports["checked"].call_count, 16)


class ResponseClock(unittest.TestCase):
    def test_equal_whole_milliseconds_allow_both_samples_up_to_the_exclusive_bound(self):
        clock = GENERATOR["_ResponseClock"](2)
        stages = []
        read = Mock(side_effect=[0, 0, 1_999_999, 1_999_000, 1_999_999, 2_000_000])
        with patch.dict(clock.check.__globals__, time=SimpleNamespace(time_ns=read)):
            clock.check(stages.append, "FIRST")
            clock.check(stages.append, "SECOND")
            with self.assertRaises(ValueError):
                clock.check(stages.append, "THIRD")
        self.assertEqual(stages, ["FUNDING_WINDOW", "FIRST", "FUNDING_WINDOW", "SECOND",
                                  "FUNDING_WINDOW", "THIRD", "FUNDING_WINDOW"])

    def test_missing_invalid_or_reversed_sample_stops_before_the_reader(self):
        for fault in (None, True, 1.0, -1, 999_999, OSError(), OverflowError()):
            with self.subTest(fault=fault):
                clock = GENERATOR["_ResponseClock"](2)
                stages = []
                read = Mock(side_effect=[1_000_000, fault])
                reader = Mock(side_effect=AssertionError("unexpected response"))
                guarded = GENERATOR["_guarded_reader"](
                    reader, "BLOCK_RESPONSE", lambda name=None: clock.check(stages.append, name), stages.append)
                with patch.dict(clock.check.__globals__, time=SimpleNamespace(time_ns=read)), self.assertRaises(ValueError):
                    guarded(b"message")
                self.assertEqual(stages, ["FUNDING_WINDOW", "BLOCK_RESPONSE", "FUNDING_WINDOW"])
                reader.assert_not_called()


class StoreHandoff(unittest.TestCase):
    """Observe the gap between staging, reservation and return without any real files or owner."""

    def setUp(self):
        self.root = Path("/synthetic")
        self.exchange = Mock()
        self.task = SimpleNamespace(scratch=self.root, exchange_registered=self.exchange)
        self.plan = dict(version=2, manifestVersion=11, manifestPin=pin(b"reviewed manifest"),
                         sourcePinsSha256="a" * 64, runtimeBinaryPin=pin(b"reviewed node"),
                         requiredAfterStagingBytes="10737483776",
                         fundingStartWindowMs=dict(opensAt="1000", closesBefore="2000"))
        self.required = int(self.plan["requiredAfterStagingBytes"])
        self.spending = dict(allowedRoot=str(self.root / "budget"))
        self.report = {key: self.plan[key] for key in
                       ("manifestVersion", "manifestPin", "sourcePinsSha256", "runtimeBinaryPin")}
        self.report.update(status="CANDIDATE_FILE_CHECKS_MATCHED", spendingFixtureDeviceObservation="MATCH",
                           spendingRequiredFreeBytes=str(self.required), spendingAvailableFreeBytes=str(self.required),
                           spendingCapacityFitsAtCheck=True, fundingWindowFitsAtCheck=True)
        self.prepare = Mock(return_value=object())
        self.read = Mock(return_value=self.report)
        self.available = Mock(return_value=self.required)
        self.now = 1000
        self.stages = []
        self.dirs = {self.root / name: SimpleNamespace(st_dev=7, st_ino=i)
                     for i, name in enumerate(("", *CANDIDATE["LAYOUT_NAMES"]), start=1)}
        clock = SimpleNamespace(time_ns=lambda: self.now * 1000000)
        ports = ExitStack()
        self.addCleanup(ports.close)
        ports.enter_context(patch.dict(os.environ, SPV_TASK_SCRATCH=str(self.root)))
        ports.enter_context(patch.dict(GENERATOR["_store_handoff"].__globals__, time=clock))
        ports.enter_context(patch.dict(GENERATOR["RUNNER"], private_store_directory=self.dirs.__getitem__,
                                       check_staged_candidate=self.read, spending_available_bytes=self.available))
        self.layout = CANDIDATE["task_layout"](self.task, self.root)

    def handoff(self):
        return GENERATOR["_store_handoff"](self.task, self.layout, self.plan, self.spending,
                                           self.prepare, self.stages.append)

    def check_handoff(self):
        del self.task.exchange_registered
        return GENERATOR["_checked_handoff"](self.task, self.layout, self.plan, self.spending,
                                             self.prepare, self.stages.append, stores=False)

    def test_changed_manifest_consumes_the_check_without_reserving(self):
        reserve = self.check_handoff()
        self.report["manifestPin"] = pin(b"other manifest")
        with self.assertRaises(ValueError):
            reserve(python="/reviewed/python")
        self.assertEqual(self.stages[-1], "STAGED_FILE_CHECK")
        self.report["manifestPin"] = self.plan["manifestPin"]
        with self.assertRaises(ValueError):
            reserve(python="/reviewed/python")
        self.read.assert_called_once()
        self.prepare.assert_not_called()

    def test_late_check_reservation_is_never_returned_or_repeated(self):
        reserve = self.check_handoff()
        self.prepare.side_effect = lambda *a, **kw: setattr(self, "now", 2000)
        with self.assertRaises(ValueError):
            reserve(python="/reviewed/python")
        self.assertEqual(self.stages[-1], "CHECK_WINDOW")
        with self.assertRaises(ValueError):
            reserve(python="/reviewed/python")
        self.prepare.assert_called_once_with(self.task, python="/reviewed/python",
                                             manifest_sha256=self.plan["manifestPin"]["sha256"])

    def test_check_rejects_space_loss_before_registration(self):
        reserve = self.check_handoff()
        self.available.return_value = self.required - 1
        with self.assertRaises(GENERATOR["CapacityError"]) as caught:
            reserve(python="/reviewed/python")
        self.assertEqual((self.stages[-1], caught.exception.shortfall_bytes), ("CHECK_CAPACITY", 1))
        self.prepare.assert_not_called()

    def refuse(self, stage, *, prepared=False, error=ValueError):
        reserve = self.handoff()
        with self.assertRaises(error) as refusal:
            reserve()
        self.assertEqual(self.stages[-1], stage)
        with self.assertRaises(ValueError):
            reserve()
        self.assertEqual(self.prepare.call_count, int(prepared))
        self.exchange.assert_not_called()
        return refusal.exception

    def test_last_permitted_millisecond_and_exact_capacity(self):
        reserve = self.handoff()
        self.now = 1999
        self.assertIs(reserve(), self.prepare.return_value)
        self.assertEqual(self.available.call_count, 2)
        self.prepare.assert_called_once_with(self.task, manifest_sha256=self.plan["manifestPin"]["sha256"])

    def test_replaced_directory_stops_before_readback(self):
        self.dirs[self.root / "provider/observers"].st_ino += 1
        self.refuse("STAGED_TASK")
        self.read.assert_not_called()

    def test_different_runtime_from_readback(self):
        self.report["runtimeBinaryPin"] = pin(b"other")
        self.refuse("STAGED_FILE_CHECK")

    def test_fixture_device_mismatch(self):
        self.report["spendingFixtureDeviceObservation"] = "FILE_DEVICE_DIFFERS"
        self.refuse("STORE_DEVICE")

    def test_exchange_support_lost_before_reservation(self):
        self.task.exchange_registered = None
        self.refuse("STORE_OWNER")

    def test_selected_setup_cannot_fall_back_when_an_owner_operation_disappears(self):
        unused = Mock(side_effect=AssertionError("unexpected owner call"))
        self.task.run = self.task.write = self.task.record = self.task.preserve = unused
        self.task.store = SimpleNamespace(object=unused)
        for mode, entry in (("payer-only", "prepare_candidate_payer_setup"),
                            ("journal-setup", "prepare_candidate_journal_setup"),
                            ("owner-stores", "prepare_candidate_store_evidence")):
            self.assertIs(GENERATOR["_STORE_RESERVATIONS"][mode], GENERATOR["RUNNER"][entry])
            for owner, operation in ((self.task, "run"), (self.task.store, "object")):
                reserve = GENERATOR["_store_handoff"](self.task, self.layout, self.plan, self.spending,
                                                       mode, self.stages.append)
                with self.subTest(mode=mode, operation=operation), patch.object(owner, operation, None), \
                        self.assertRaises(ValueError):
                    reserve(python="/reviewed/python")
                self.assertEqual(self.stages[-1], "STORE_OWNER")
                with self.assertRaises(ValueError):
                    reserve(python="/reviewed/python")
        unused.assert_not_called()
        self.exchange.assert_not_called()

    def test_short_readback_cannot_be_replaced_with_a_later_larger_measurement(self):
        self.report.update(spendingAvailableFreeBytes=str(self.required - 1), spendingCapacityFitsAtCheck=False)
        caught = self.refuse("STORE_CAPACITY", error=GENERATOR["CapacityError"])
        self.assertEqual(caught.shortfall_bytes, 1)
        self.available.assert_not_called()

    def test_space_falls_after_readback(self):
        self.available.return_value = self.required - 1
        self.refuse("STORE_CAPACITY", error=GENERATOR["CapacityError"])

    def test_space_falls_during_reservation(self):
        self.available.side_effect = [self.required, self.required - 1]
        self.refuse("STORE_CAPACITY", prepared=True, error=GENERATOR["CapacityError"])

    def test_early_readback_cannot_authorize_reservation(self):
        self.report["fundingWindowFitsAtCheck"] = False
        self.refuse("STORE_WINDOW")

    def test_clock_moves_before_open_after_readback(self):
        self.now = 999
        self.refuse("STORE_WINDOW")

    def test_exclusive_cutoff_reached_before_reservation(self):
        self.now = 2000
        self.refuse("STORE_WINDOW")

    def test_exclusive_cutoff_reached_during_reservation(self):
        self.prepare.side_effect = lambda *a, **kw: setattr(self, "now", 2000)
        self.refuse("STORE_WINDOW", prepared=True)

    def test_stage_recorder_cannot_carry_the_reservation_past_the_cutoff(self):
        def record(stage):
            if stage == "STORE_RESERVATION":
                self.now = 2000
        reserve = GENERATOR["_store_handoff"](self.task, self.layout, self.plan, self.spending, self.prepare, record)
        with self.assertRaises(ValueError):
            reserve()
        self.prepare.assert_not_called()

    def test_directory_changes_during_reservation(self):
        self.prepare.side_effect = lambda *a, **kw: setattr(self.dirs[self.root / "budget"], "st_ino", 9)
        self.refuse("STORE_OWNER", prepared=True)

    def test_directory_changes_during_the_final_measurement(self):
        def change_parent(_):
            self.dirs[self.root / "funding"].st_ino += 9
            return self.required
        self.available.side_effect = change_parent
        self.refuse("STORE_OWNER")

    def test_owner_failure_preserves_original_error_and_consumes_handoff(self):
        failure = OSError("reservation failed")
        self.prepare.side_effect = failure
        self.assertIs(self.refuse("STORE_RESERVATION", prepared=True, error=OSError), failure)

    def test_wrong_manifest_or_refusal_plan_cannot_produce_a_handoff(self):
        for version, manifest in ((3, 12), (2, 12), (3, 11)):
            self.plan.update(version=version, manifestVersion=manifest)
            with self.assertRaises(ValueError):
                self.handoff()
        self.read.assert_not_called()
        self.prepare.assert_not_called()


SHARDS = 4


def preparation_shards(suite):
    """Partition the same tests as the unfiltered runner, including new test classes."""
    def cases(group):
        for item in group:
            if isinstance(item, unittest.TestSuite):
                yield from cases(item)
            else:
                yield item

    ordered = sorted(cases(suite), key=lambda case: case.id())
    if len(ordered) < 360 or len({case.id() for case in ordered}) != len(ordered):
        raise ValueError("Incomplete or duplicate preparation selection")
    # Interleave neighboring tests so a group of expensive cases does not
    # consume one job's entire budget. Keep each class together within a job.
    return [ordered[offset::SHARDS] for offset in range(SHARDS)]


def run_preparation_shard(suite, args):
    if len(args) != 1 or args[0] not in {str(i) for i in range(1, SHARDS + 1)}:
        raise SystemExit("Expected one preparation shard number")
    selected = preparation_shards(suite)[int(args[0]) - 1]
    result = unittest.TextTestRunner().run(unittest.TestSuite(selected))
    if (not result.wasSuccessful() or result.testsRun != len(selected)
            or result.skipped or result.expectedFailures):
        return 1
    print(f"Preparation shard {args[0]}/{SHARDS} passed {result.testsRun} tests")
    return 0


if __name__ == "__main__":
    if sys.argv[1:2] == ["--shard"]:
        suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
        sys.exit(run_preparation_shard(suite, sys.argv[2:]))
    unittest.main()
