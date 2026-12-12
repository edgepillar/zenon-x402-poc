"""Exercise the acceptance runner's exchange with a fixed in-memory transcript."""

from collections import deque
import io
import json
import os
from pathlib import Path
import runpy
from selectors import EVENT_READ, EVENT_WRITE
import stat
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


HARNESS = Path(__file__).with_name("api-credit-linux-acceptance.py")
PROFILE = b"synthetic profile"
CREDENTIAL = b"synthetic input"
CLOSED = b"API_CREDIT_OPERATOR_CLOSED\n"
CLOSE_COMMAND = b'{"id":"close","input":{},"operation":"close","version":1}\n'
SUBMIT_COMMAND = b'{"id":"submit","input":{},"operation":"submitFunding","version":1}\n'
FUNDING_WINDOW = dict(purchaseExpiresAtMs=1010000, issuedAtSeconds=1000, validUntilSeconds=1006,
                      maximumFutureSkewSeconds=2, maximumInitialAgeSeconds=3)


def capture_file(files, name, *, incomplete=None):
    class EvidenceFile(io.BytesIO):
        def write(self, data):
            if incomplete == "blocked":
                raise BlockingIOError("declared evidence write refusal")
            return super().write(data[:-1] if incomplete == "short" else data)

        def close(self):
            if not self.closed:
                files[name] = self.getvalue()
            super().close()

    return EvidenceFile()


class Transcript:
    def __init__(self, steps, exit_code=0):
        self.steps = deque(steps)
        self.exit_code = exit_code
        self.child_exit = None
        self.pipe_writers = {}
        self.open_fds = set()
        self.registered = {}
        self.files_created = 0
        self.report = None
        self.activations = 0
        self.observer_preparations = 0
        self.now = 0
        self.wall_ms = 1001000

    def pipe(self):
        reader = 3 + 2 * len(self.pipe_writers)
        writer = reader + 1
        self.pipe_writers[reader] = writer
        self.open_fds.update((reader, writer))
        return reader, writer

    def spawn(self, args, **options):
        assert options["close_fds"] and not options["shell"]
        descriptors = dict(zip(args[2::2], args[3::2], strict=True))
        bootstrap = descriptors.pop("--bootstrap-ms")
        assert bootstrap == "100"
        assert set(map(int, descriptors.values())) == set(options["pass_fds"])
        flags = {
            "--profile-fd": "profile",
            "--initialize-journal-fd": "profile",
            "--recorded-result-fd": "profile",
            "--key-fd": "credential",
            "--input-fd": "command",
        }
        output_writer = int(descriptors.pop("--output-fd"))
        output_reader = next(reader for reader, writer in self.pipe_writers.items() if writer == output_writer)
        self.channels = {"output": (output_reader, EVENT_READ), "stdout": (100, EVENT_READ),
                         "stderr": (101, EVENT_READ)}
        for flag, reader in descriptors.items():
            self.channels[flags[flag]] = (self.pipe_writers[int(reader)], EVENT_WRITE)
        return SimpleNamespace(pid=1, stdout=SimpleNamespace(fileno=lambda: 100, close=lambda: None),
                               stderr=SimpleNamespace(fileno=lambda: 101, close=lambda: None),
                               wait=self.wait, poll=lambda: self.child_exit)

    def wait(self, *, timeout):
        assert timeout > 0 and not self.steps and not self.open_fds
        self.child_exit = self.exit_code
        return self.exit_code

    def open_file(self, _path):
        self.files_created += 1
        return io.BytesIO()

    def write_report(self, _stream, report):
        self.report = dict(report)

    def register(self, fd, events, data):
        assert (fd, events) in self.channels.values()
        assert fd in self.open_fds or fd in (100, 101)
        assert fd not in self.registered
        self.registered[fd] = SimpleNamespace(fd=fd, events=events, data=data)

    def select(self, _timeout):
        name, _payload = self.steps[0]
        fd, events = self.channels[name]
        key = self.registered[fd]
        assert key.events == events
        return [(key, events)]

    def transfer(self, fd, event):
        name, payload = self.steps.popleft()
        assert self.channels[name] == (fd, event)
        return payload

    def write(self, fd, data):
        payload = self.transfer(fd, EVENT_WRITE)
        assert bytes(data[:len(payload)]) == payload
        return len(payload)

    def read(self, fd, limit):
        payload = self.transfer(fd, EVENT_READ)
        assert len(payload) <= limit
        return payload

    def activate(self):
        assert self.steps.popleft() == ("activate", b"")
        self.activations += 1

    def prepare_observer(self):
        assert self.steps.popleft() == ("prepare-observer", b"")
        self.observer_preparations += 1

    def exchange(self, harness, commands, expected, *, phase="run", credential=CREDENTIAL, activate=False, receipts=None,
                 prepare_observer=None, service_commit_loss_pins=None, funding_ack_loss_pins=None,
                 handoff_refusal_transcript_pins=None):
        os_port = SimpleNamespace(pipe=self.pipe, fstat=lambda fd: SimpleNamespace(st_mode=stat.S_IFIFO),
                                  close=self.open_fds.remove, set_blocking=lambda fd, value: None,
                                  write=self.write, read=self.read)
        selector = SimpleNamespace(register=self.register, unregister=self.registered.pop,
                                   get_map=lambda: self.registered, select=self.select,
                                   close=self.registered.clear)
        process = SimpleNamespace(Popen=self.spawn, DEVNULL=object(), PIPE=object())
        peer = None
        if activate:
            peer = SimpleNamespace(activate=self.activate, require_running=lambda: None, watch=lambda _: None)
            if prepare_observer is None and funding_ack_loss_pins is None and handoff_refusal_transcript_pins is None:
                prepare_observer = self.prepare_observer
        with patch.dict(harness.__globals__, {
            "os": os_port, "selectors": SimpleNamespace(DefaultSelector=lambda: selector,
                                                        EVENT_READ=EVENT_READ, EVENT_WRITE=EVENT_WRITE),
            "subprocess": process,
            "time": SimpleNamespace(monotonic=lambda: self.now, time_ns=lambda: self.wall_ms * 1000000),
            "fresh_file": self.open_file, "write_json": self.write_report,
        }):
            return harness("node", Path("."), Path("."), phase, PROFILE, credential,
                           commands, expected, 100, 5, {}, peer, receipts, prepare_observer,
                           FUNDING_WINDOW if activate else None, 125 if activate else None,
                           service_commit_loss_pins=service_commit_loss_pins, funding_ack_loss_pins=funding_ack_loss_pins,
                           handoff_refusal_transcript_pins=handoff_refusal_transcript_pins)


def closed_streams(marker=CLOSED):
    return [("output", b""), ("stdout", b""), ("stderr", marker), ("stderr", b"")]


def dialogue(reply_count, activate=False, *, marker=CLOSED):
    commands = [f"command {index:03d}\n".encode() for index in range(reply_count)]
    if activate:
        commands[2] = SUBMIT_COMMAND
    expected = [f"reply {index:03d}\n".encode() for index in range(reply_count)]
    steps = [("profile", PROFILE), ("credential", CREDENTIAL)]
    for index, (command, reply) in enumerate(zip(commands, expected, strict=True)):
        steps.extend((("command", command[:3]), ("command", command[3:]),
                      ("output", reply[:-1]), ("output", reply[-1:])))
        if activate and index == 2:
            steps.extend((("prepare-observer", b""), ("activate", b"")))
    commands.append(CLOSE_COMMAND)
    steps.extend((("command", CLOSE_COMMAND[:3]), ("command", CLOSE_COMMAND[3:])))
    return Transcript(steps + closed_streams(marker)), commands, expected


def provider_intake_fixture(expectation):
    return dict(status="PROVIDER_ORIGINAL_INTAKE_MATCHED", originals=1, transactionHash=expectation["transactionHash"],
                boundRowDigest="sha256:" + "8" * 64, officialRecordSha256="9" * 64, officialPhase="SETTLED",
                purchaseRequirementsSha256=expectation["purchaseRequirementsSha256"],
                paymentPayloadSha256=expectation["paymentPayloadSha256"], atomicSnapshot=True,
                storeCloseReturned=True, authority="NONE")


def funding_loss_reply_fixture(command_id, transaction_hash):
    return dict(version=1, id=command_id, operation="submitFunding", outcome="CALLBACK_RETURNED",
                result=dict(phase="SUBMISSION_OUTCOME_UNKNOWN", fundingIntakeStatus="OUTCOME_UNKNOWN",
                            transactionHash=transaction_hash, authority="NONE", chainPublication="NOT_ESTABLISHED",
                            inclusion="NOT_ESTABLISHED", grant="NOT_ESTABLISHED", serviceDelivery="NOT_ESTABLISHED"))


def funding_loss_journal_fixture(original_sha256):
    return dict(status="FUNDING_ACK_LOSS_SETTLEMENT_JOURNAL_MATCHED", schemaVersion=1, revision=2, records=1,
                originalSha256=original_sha256, evidenceState="SUBMISSION_OUTCOME_UNKNOWN", recordSha256="b" * 64,
                authority="NONE", currentCanonicality="NOT_ESTABLISHED")


def service_loss_fixture(scope):
    expectation = dict(providerSelectionDigest="2" * 64, ledgerSelectionDigest="3" * 64, totalUnits=120,
                       grantId="declared-grant", requestId="declared-first-request", transactionHash="5" * 64,
                       purchaseRequirementsSha256="6" * 64, paymentPayloadSha256="7" * 64)
    code = "sha256:" + "a" * 64
    encode = scope["canonical_line"]
    reply = encode(dict(
        recordedResultInspectionVersion=1, grantId=expectation["grantId"], requestId=expectation["requestId"],
        status="CLIENT_RECONCILIATION_REQUIRED", backendStatus="CACHED_SUCCESS", resultAvailable=True,
        cachedResult=dict(statusCode=200, contentType="application/json", resultCode=code),
        responseJson=None, source="BACKEND_CACHE", originalCheckpointPinsMatched=True,
        localReconciliationRequired=True, authority="NONE", mayStartPayment=False, maySignPayment=False,
        mayDispatchService=False, deliveryConfirmed=False, serviceDelivery="NOT_ESTABLISHED",
        currentAuthority="NOT_ESTABLISHED", sameProcessObservationOnly=True, snapshotAtomicAcrossStores=False,
    ))
    observed = dict(
        version=1, status="SERVICE_COMMIT_LOSS_PROVIDER_SNAPSHOT_MATCHED",
        providerSelectionDigest=expectation["providerSelectionDigest"], recoveryReply=reply.decode(),
        snapshotAtomicAcrossStores=False, authority="NONE", G2Acceptance="NOT_ESTABLISHED",
        providerIntake=provider_intake_fixture(expectation),
        ledger=dict(ledgerAcceptanceVersion=1, status="SERVICE_COMMIT_LOSS_LEDGER_MATCHED", revision=5,
                    selectionDigest=expectation["ledgerSelectionDigest"], ledgerDigest="b" * 64, executionDigest="c" * 64,
                    receiptCodesDigest=scope["pin"](encode([code])[:-1])["sha256"], resultCode=code,
                    grants=1, requests=1, successfulExecutions=1, totalUnits=120, consumedUnits=1, heldUnits=0,
                    availableUnits=119, authority="NONE", mayDispatchService=False, serviceDelivery="NOT_ESTABLISHED",
                    atomicSnapshot=True, physicalRelease="NOT_ESTABLISHED", storeCloseReturned=True,
                    G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED"),
    )
    return expectation, observed, reply


def service_loss_evidence(scope, observed, buyer=None, transcript_pins=None):
    pin, encode = scope["pin"], scope["canonical_line"]
    selected = transcript_pins if transcript_pins is not None else dict(
        commands=pin(b"five command frames"), submitCommand=pin(b"first service command"),
        replies=pin(b"four reply frames"), marker=pin(scope["SERVICE_COMMIT_LOSS_MARKER"]),
    )
    buyer = buyer if buyer is not None else dict(
        phase=scope["SERVICE_COMMIT_LOSS_PHASE"], status=scope["SERVICE_COMMIT_LOSS_BUYER_STATUS"],
        commandsWritten=5, repliesMatched=4, childExit=4, childObservedLive=False, stdoutBytes=0,
        providerObserverPreparedBeforeActivation=True, providerActivationMatchedBeforeHandoff=True,
        serviceCommitLossTranscriptPins=selected, serviceSubmitBytesWritten=selected["submitCommand"]["bytes"],
        outputEOF=True, signalsSent=0, retries=0,
    )
    ledger = observed["ledger"]
    return dict(transcriptPins=selected, buyer=buyer,
                provider=dict(status="PROVIDER_PROCESS_PROTOCOL_PASS", closeMatched=True, childExit=0,
                              childObservedLive=False, outputEOF=True),
                cutpoint=dict(version=1, status="SERVICE_COMMIT_STOP_REQUESTED", commandPin=selected["submitCommand"],
                              ledgerSelectionDigest=ledger["selectionDigest"], revision=ledger["revision"],
                              ledgerDigest=ledger["ledgerDigest"], executionDigest=ledger["executionDigest"],
                              responsePin=pin(encode(dict(ok=True, resultCode=ledger["resultCode"]))[:-1]),
                              authority="NONE", nativeDeliveryLoss="NOT_ESTABLISHED"))


class ExchangeTests(unittest.TestCase):
    def test_recovery_checks_all_four_existing_file_identities_without_opening_them(self):
        sample = runpy.run_path(str(HARNESS))["recovery_file_identities"]
        root = Path("/synthetic")
        paths = tuple(root / name for name in ("payer", "service", "spending", "provider-intake"))
        directory = SimpleNamespace(st_mode=stat.S_IFDIR | 0o700)
        files = {
            path: SimpleNamespace(st_dev=1, st_ino=index, st_uid=os.getuid(),
                                  st_mode=stat.S_IFREG | 0o600, st_size=4096,
                                  st_mtime_ns=100, st_ctime_ns=200, st_nlink=1)
            for index, path in enumerate(paths, 10)
        }

        def lstat(path):
            if path in (root, root.parent):
                return directory
            if path not in files:
                raise FileNotFoundError
            return files[path]

        with patch.object(Path, "lstat", autospec=True, side_effect=lstat), patch.object(os, "open") as opened:
            selected = sample(paths)
            self.assertEqual(len(selected), 4)
            self.assertEqual(sample(paths), selected)
            for file in files.values():
                for field in ("st_ino", "st_ctime_ns"):
                    with self.subTest(inode=file.st_ino, field=field), patch.object(file, field, 300):
                        self.assertNotEqual(sample(paths), selected)
            for field, value in (("st_ino", selected[0][1]), ("st_nlink", 2), ("st_mode", stat.S_IFREG | 0o640)):
                with self.subTest(field=field), patch.object(files[paths[-1]], field, value), self.assertRaises(ValueError):
                    sample(paths)
            with patch.object(directory, "st_mode", stat.S_IFLNK | 0o777), self.assertRaises(ValueError):
                sample(paths)
            del files[paths[-1]]
            with self.assertRaises(FileNotFoundError):
                sample(paths)
            opened.assert_not_called()

    def test_ledger_observation_requires_complete_original_recovery_evidence(self):
        scope = runpy.run_path(str(HARNESS))
        validate, encode = scope["validate_ledger_observation"], scope["canonical_line"]
        expectation = dict(signerSelectionDigest="1" * 64, providerSelectionDigest="2" * 64, ledgerSelectionDigest="0" * 64,
                           budgetSelectionDigest="3" * 64, totalUnits=120, fundingCheckpointSha256="4" * 64,
                           transactionHash="5" * 64, purchaseRequirementsSha256="6" * 64, paymentPayloadSha256="7" * 64)
        observed = dict(
            version=6, status="LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED",
            selectionDigest=expectation["signerSelectionDigest"], providerSelectionDigest=expectation["providerSelectionDigest"],
            snapshotAtomicAcrossStores=False, authority="NONE", G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED",
            providerIntake=provider_intake_fixture(expectation),
            ledger=dict(status="LEDGER_OBSERVATION_MATCHED", storeCloseReturned=True, authority="NONE",
                        selectionDigest=expectation["ledgerSelectionDigest"],
                        atomicSnapshot=True, physicalRelease="NOT_ESTABLISHED", mayDispatchService=False,
                        grants=1, requests=100, successfulExecutions=100, revision=401,
                        totalUnits=120, availableUnits=20, consumedUnits=100, heldUnits=0,
                        ledgerDigest="a" * 64, executionDigest="b" * 64, receiptCodesDigest="c" * 64),
            payerHistory=dict(status="PAYER_REQUEST_HISTORY_MATCHED", requests=100, storeCloseReturned=True,
                              authority="NONE", ownerEpoch=1, fundingCheckpointSha256=expectation["fundingCheckpointSha256"],
                              historyDigest="sha256:" + "d" * 64),
            spending=dict(status="SPENDING_OBSERVATION_MATCHED", selectionDigest=expectation["signerSelectionDigest"],
                          budgetSelectionDigest=expectation["budgetSelectionDigest"], spendingDigest="e" * 64,
                          revision=2, storeCloseReturned=True, authority="NONE", records=1, spent=1, unresolved=0,
                          physicalRelease="NOT_ESTABLISHED", atomicSnapshot=False, daySource="RECORDED_HISTORY_ONLY",
                          mayPrepareFunding=False, mayDispatchService=False),
            signer=dict(status="SIGNED_HISTORY_OBSERVATION_MATCHED", sharedExistingFileOwner=True,
                        storeCloseReturned=True, existingFileProfile="GRANT_RECOVERY_V1", agePolicyCheckedByOwner=True,
                        authority="NONE", historyDigest="f" * 64, grantQueryRecordSha256="1" * 64,
                        mayStartPayment=False, automaticRetry=False, maySignPayment=False, mayDispatchFunding=False,
                        mayDispatchService=False, physicalRelease="NOT_ESTABLISHED",
                        signatureValidation="NOT_PERFORMED", signerResponseLoss="NOT_ESTABLISHED"),
        )
        raw = encode(observed)
        self.assertEqual(validate(raw, expectation), observed)
        for section, replacements in (
            ("ledger", {"totalUnits": 121, "availableUnits": 21}),
            ("ledger", {"selectionDigest": "1" * 64}),
            ("ledger", {"heldUnits": False}),
            ("ledger", {"executionDigest": "unavailable"}),
            ("providerIntake", {"paymentPayloadSha256": "4" * 64}),
            ("payerHistory", {"fundingCheckpointSha256": "5" * 64}),
            ("signer", {"grantQueryRecordSha256": None}),
        ):
            with self.subTest(section=section, replacements=replacements), self.assertRaises(ValueError):
                changed = json.loads(raw)
                changed[section].update(replacements)
                validate(encode(changed), expectation)
        with self.assertRaises(ValueError):
            validate(b'{"version":6,' + raw[1:], expectation)

    def test_service_loss_requires_a_single_committed_original_and_closed_provider_stores(self):
        scope = runpy.run_path(str(HARNESS))
        expectation, observed, _ = service_loss_fixture(scope)
        encode, validate = scope["canonical_line"], scope["validate_service_loss_ledger_observation"]
        raw = encode(observed)
        self.assertEqual(validate(raw, expectation), observed)
        for section, patch_data in (
            ("ledger", {"consumedUnits": True}), ("ledger", {"requests": 2}),
            ("ledger", {"revision": 0}), ("ledger", {"heldUnits": 1}),
            ("ledger", {"selectionDigest": "4" * 64}), ("ledger", {"receiptCodesDigest": "4" * 64}),
            ("ledger", {"storeCloseReturned": False}), ("providerIntake", {"officialPhase": "PENDING"}),
            ("providerIntake", {"paymentPayloadSha256": "4" * 64}),
        ):
            with self.subTest(section=section, patch_data=patch_data), self.assertRaises(ValueError):
                changed = json.loads(raw)
                changed[section].update(patch_data)
                validate(encode(changed), expectation)
        with self.assertRaises(ValueError):
            validate(b'{"version":1,' + raw[1:], expectation)

    def test_funding_ack_loss_probe_preserves_original_exposure_and_proves_no_grant_or_service(self):
        scope = runpy.run_path(str(HARNESS))
        encode, validate = scope["canonical_line"], scope["validate_funding_ack_loss_observation"]
        expectation = dict(signerSelectionDigest="1" * 64, providerSelectionDigest="2" * 64, ledgerSelectionDigest="3" * 64,
                           budgetSelectionDigest="4" * 64, transactionHash="5" * 64, purchaseRequirementsSha256="6" * 64,
                           paymentPayloadSha256="7" * 64, fundingCheckpointSha256="8" * 64, fundingAmount="200",
                           fundingJournalOriginalSha256="a" * 64)
        observed = dict(version=1, status="FUNDING_ACK_LOSS_STOPPED_ORIGINAL_OBSERVATIONS_MATCHED",
                        selectionDigest=expectation["signerSelectionDigest"], providerSelectionDigest=expectation["providerSelectionDigest"],
                        snapshotAtomicAcrossStores=False, authority="NONE", maySubmitFunding=False, mayActivateGrant=False,
                        mayDispatchService=False, G2Acceptance="NOT_ESTABLISHED",
                        providerIntake={**provider_intake_fixture(expectation), "officialObservations": 0, "officialPhase": "PENDING"},
                        settlementJournal=funding_loss_journal_fixture(expectation["fundingJournalOriginalSha256"]),
                        payerFunding=dict(status="FUNDING_ACK_LOSS_PAYER_ORIGINAL_MATCHED", localStatus="OUTCOME_UNKNOWN",
                                          revision=3, paymentHash=expectation["transactionHash"],
                                          fundingCheckpointSha256=expectation["fundingCheckpointSha256"],
                                          serviceRecordsAbsent=True, ambiguityLatched=True, storeCloseObserved=True, authority="NONE"),
                        ledger=dict(version=1, status="FUNDING_ACK_LOSS_PROVIDER_LEDGER_MATCHED", revision=2,
                                    selectionDigest=expectation["ledgerSelectionDigest"], ledgerDigest="a" * 64,
                                    executionDigest="b" * 64, offers=1, grants=0, requests=0, executions=0, atomicSnapshot=True,
                                    authority="NONE", physicalRelease="NOT_ESTABLISHED", storeCloseReturned=True),
                        spending=dict(spendingAcceptanceVersion=1, status="FUNDING_ACK_LOSS_SPENDING_MATCHED",
                                      selectionDigest=expectation["signerSelectionDigest"], budgetSelectionDigest=expectation["budgetSelectionDigest"],
                                      revision=2, records=1, spent=0, unresolved=1, totalExposure="200", dailyExposure="200",
                                      daySource="RECORDED_HISTORY_ONLY", authority="NONE", mayPrepareFunding=False, mayDispatchService=False,
                                      atomicSnapshot=False, physicalRelease="NOT_ESTABLISHED", storeCloseReturned=True,
                                      G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED", observationDay=11, spendingDigest="c" * 64),
                        signer=dict(signerAcceptanceVersion=1, status="SIGNED_HISTORY_OBSERVATION_MATCHED", historyDigest="d" * 64,
                                    grantQueryRecordSha256="e" * 64, existingFileProfile="GRANT_RECOVERY_V1", sharedExistingFileOwner=True,
                                    agePolicyCheckedByOwner=True, storeCloseReturned=True, authority="NONE", mayStartPayment=False,
                                    maySignPayment=False, mayDispatchFunding=False, mayDispatchService=False, automaticRetry=False,
                                    signatureValidation="NOT_PERFORMED", physicalRelease="NOT_ESTABLISHED", signerResponseLoss="NOT_ESTABLISHED"))
        raw = encode(observed)
        self.assertEqual(validate(raw, expectation), observed)
        for name, changes in (
            ("ledger", {"grants": 1}), ("ledger", {"executions": 1}), ("ledger", {"selectionDigest": "0" * 64}),
            ("providerIntake", {"officialObservations": 1}), ("providerIntake", {"officialPhase": "EXHAUSTED"}),
            ("providerIntake", {"officialPhase": "SETTLED"}),
            ("settlementJournal", {"originalSha256": "f" * 64}), ("settlementJournal", {"schemaVersion": 2}),
            ("settlementJournal", {"records": 2}), ("settlementJournal", {"revision": 0}),
            ("payerFunding", {"ambiguityLatched": False}), ("payerFunding", {"serviceRecordsAbsent": False}),
            ("payerFunding", {"paymentHash": "f" * 64}), ("spending", {"unresolved": 0, "spent": 1}),
            ("spending", {"dailyExposure": "0"}), ("spending", {"totalExposure": "201"}),
            ("signer", {"mayDispatchFunding": True}), ("signer", {"storeCloseReturned": False}),
        ):
            with self.subTest(section=name, changes=changes), self.assertRaises(ValueError):
                changed = json.loads(raw)
                changed[name].update(changes)
                validate(encode(changed), expectation)
        stage = scope["ledger_stage"]
        bounded = Mock()
        pin = scope["pin"](b"node")
        with patch.dict(stage.__globals__, {"checked": lambda *_: raw, "verify_sources": Mock(),
                                           "binary_pin": lambda _: pin, "bounded_stage": bounded}):
            self.assertEqual(stage("node", Path("/repo"), Path("/out"), b"fixed selection", 5, {},
                                   scope["FUNDING_ACK_LOSS_LEDGER_STAGE"], pin, [], expectation), observed)
        self.assertEqual(bounded.call_args.args[6], scope["FUNDING_ACK_LOSS_LEDGER_STAGE"])

    def test_service_loss_rejects_a_changed_reply_before_keyless_recovery(self):
        scope = runpy.run_path(str(HARNESS))
        expectation, observed, reply = service_loss_fixture(scope)
        encode, validate = scope["canonical_line"], scope["validate_service_loss_ledger_observation"]
        for changes in ({"grantId": "other"}, {"requestId": "second"},
                        {"status": "CACHED_SUCCESS"}, {"responseJson": "{}"},
                        {"cachedResult": {"statusCode": 200, "contentType": "application/json", "resultCode": "sha256:" + "4" * 64}},
                        {"mayDispatchService": True}, {"deliveryConfirmed": True}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                replacement = encode({**json.loads(reply), **changes}).decode()
                validate(encode({**observed, "recoveryReply": replacement}), expectation)

    def test_service_loss_buyer_writes_only_the_pinned_first_service_and_requires_exact_stop(self):
        scope = self.harness.__globals__
        encode, pin = scope["canonical_line"], scope["pin"]
        operations = ["prepare", "commit", "submitFunding", "handoff", "submitService"]
        commands = [encode(dict(operation=op)) for op in operations]
        replies = [f"reply {op}\n".encode() for op in operations[:4]]
        marker = scope["SERVICE_COMMIT_LOSS_MARKER"]
        pins = dict(commands=pin(b"".join(commands)), submitCommand=pin(commands[-1]),
                    replies=pin(b"".join(replies)), marker=pin(marker))
        plan = scope["service_commit_loss_plan"]
        self.assertEqual(plan(commands + [CLOSE_COMMAND], replies + [b"clean service reply\n"], pins), (commands, replies))
        config = dict(phase=scope["SERVICE_COMMIT_LOSS_PHASE"], activate=True, service_commit_loss_pins=pins)
        for variant in ("exact", "extra reply", "wrong exit", "wrong marker"):
            with self.subTest(variant=variant):
                steps = [("profile", PROFILE), ("credential", CREDENTIAL)]
                for index, reply in enumerate(replies):
                    steps.extend((("command", commands[index]), ("output", reply)))
                    if index == scope["FUNDING_SUBMIT_INDEX"]:
                        steps.extend((("prepare-observer", b""), ("activate", b"")))
                steps.extend((("command", commands[-1][:3]), ("command", commands[-1][3:])))
                if variant == "extra reply":
                    steps.append(("output", b"unexpected service reply\n"))
                ports = Transcript(steps + closed_streams(CLOSED if variant == "wrong marker" else marker),
                                   exit_code=0 if variant == "wrong exit" else 4)
                if variant == "exact":
                    report = ports.exchange(self.harness, commands, replies, **config)
                    self.assertEqual(report["status"], scope["SERVICE_COMMIT_LOSS_BUYER_STATUS"])
                    self.assertEqual(report["serviceSubmitBytesWritten"], len(commands[-1]))
                    self.assertEqual(report["serviceCommitLossTranscriptPins"], pins)
                    self.assertEqual((report["commandsWritten"], report["repliesMatched"], report["childExit"]), (5, 4, 4))
                    _, observed, reply = service_loss_fixture(scope)
                    read = Mock(return_value=observed)
                    recover = Mock(return_value=dict(status="PROCESS_PROTOCOL_PASS", childObservedLive=False))
                    evidence = service_loss_evidence(scope, observed, buyer=report, transcript_pins=pins)
                    confirm = scope["confirm_keyless_recovery"]
                    with patch.dict(confirm.__globals__, {"time": SimpleNamespace(monotonic=lambda: 0)}):
                        self.assertEqual(confirm(read, lambda: "selected files", recover, 5, loss_evidence=evidence), observed)
                    recover.assert_called_once_with(reply)
                else:
                    with self.assertRaises(ValueError):
                        ports.exchange(self.harness, commands, replies, **config)
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                self.assertEqual(ports.observer_preparations, 1)
                self.assertEqual(ports.activations, 1)
        for frames, selected in ((commands + [CLOSE_COMMAND], pins),
                                 (commands, {**pins, "submitCommand": pin(b"foreign")})):
            ports = Transcript([])
            with self.assertRaises(ValueError):
                ports.exchange(self.harness, frames, replies, **{**config, "service_commit_loss_pins": selected})
            self.assertEqual(ports.files_created, 0)

    def test_funding_ack_loss_buyer_stops_without_observer_or_activation(self):
        scope = self.harness.__globals__
        encode, pin = scope["canonical_line"], scope["pin"]
        transaction_hash = "5" * 64
        submit = dict(version=1, id="selected-submit", operation="submitFunding",
                      input=dict(expectedPins=dict(binding=dict(paymentHash=transaction_hash))))
        commands = [encode(dict(operation="prepare")), encode(dict(operation="commit")), encode(submit)]
        reply = funding_loss_reply_fixture(submit["id"], transaction_hash)
        replies = [b"prepared\n", b"committed\n", encode(reply)]
        marker = scope["SERVICE_COMMIT_LOSS_MARKER"]
        pins = dict(commands=pin(b"".join(commands)), submitCommand=pin(commands[-1]),
                    replies=pin(b"".join(replies)), marker=pin(marker))
        self.assertEqual(scope["funding_ack_loss_plan"](commands + [CLOSE_COMMAND], replies[:2] + [b"BOUND\n"], pins),
                         (commands, replies))
        config = dict(phase=scope["FUNDING_ACK_LOSS_PHASE"], activate=True, funding_ack_loss_pins=pins)
        for variant in ("exact", "missing", "extra reply", "bound", "different payment", "different command",
                        "early", "wrong exit", "wrong marker"):
            with self.subTest(variant=variant):
                terminal = json.loads(replies[2])
                if variant == "bound":
                    terminal["result"].update(phase="FUNDING_INTAKE_BOUND", fundingIntakeStatus="BOUND")
                if variant == "different payment":
                    terminal["result"]["transactionHash"] = "f" * 64
                if variant == "different command":
                    terminal["id"] = "foreign"
                tail = encode(terminal)
                steps = [("profile", PROFILE), ("credential", CREDENTIAL),
                         ("command", commands[0]), ("output", replies[0]),
                         ("command", commands[1]), ("output", replies[1]),
                         ("command", commands[2][:3])]
                if variant == "early":
                    steps.append(("output", tail))
                steps.append(("command", commands[2][3:]))
                if variant != "missing" and variant != "early":
                    steps.extend((("output", tail[:-1]), ("output", tail[-1:])))
                if variant == "extra reply":
                    steps.append(("output", tail))
                ports = Transcript(steps + closed_streams(CLOSED if variant == "wrong marker" else marker),
                                   exit_code=0 if variant == "wrong exit" else 4)
                if variant == "exact":
                    report = ports.exchange(self.harness, commands, replies, **config)
                    self.assertEqual(report["status"], scope["FUNDING_ACK_LOSS_BUYER_STATUS"])
                    self.assertEqual(report["fundingSubmitBytesWritten"], len(commands[-1]))
                    self.assertEqual(report["fundingAckLossTranscriptPins"], pins)
                    self.assertEqual((report["commandsWritten"], report["repliesMatched"], report["childExit"]), (3, 3, 4))
                    self.assertNotIn("providerActivationMatchedBeforeHandoff", report)
                else:
                    with self.assertRaises(ValueError):
                        ports.exchange(self.harness, commands, replies, **config)
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                self.assertEqual((ports.observer_preparations, ports.activations), (0, 0))
        for frames, selected in ((commands + [CLOSE_COMMAND], pins),
                                 (commands, {**pins, "submitCommand": pin(b"foreign")})):
            ports = Transcript([])
            with self.assertRaises(ValueError):
                ports.exchange(self.harness, frames, replies, **{**config, "funding_ack_loss_pins": selected})
            self.assertEqual(ports.files_created, 0)

    def test_handoff_refusal_stops_at_the_correlated_reply_before_activation(self):
        scope = self.harness.__globals__
        encode, pin = scope["canonical_line"], scope["pin"]
        original = "0" * 64
        interface = dict(version=1, id="selected-handoff", operation="handoff")
        handoff = dict(**interface, input=dict(originalPayment=dict(
            serializedCheckpoint="original", expectedPins=dict(binding=dict(paymentHash=original)))))
        commands = [encode(dict(operation=op)) for op in ("prepare", "commit", "submitFunding")]
        reply = dict(**interface, outcome="INPUT_REFUSED",
                     result=dict(reason="PAYMENT_HASH_MISMATCH", authority="NONE", serviceDelivery="NOT_ESTABLISHED"))
        prefix = [b"prepared\n", b"committed\n", b"BOUND\n"]
        expected = prefix + [encode(reply)]
        changed = json.loads(encode(handoff))
        changed["input"]["originalPayment"]["expectedPins"]["binding"]["paymentHash"] = "1" + original[1:]
        selected = commands + [encode(changed)]
        marker = scope["SERVICE_COMMIT_LOSS_MARKER"]
        pins = dict(commands=pin(b"".join(selected)), replies=pin(b"".join(expected)), marker=pin(marker))
        self.assertEqual(scope["handoff_refusal_plan"](commands + [encode(handoff), CLOSE_COMMAND],
                         prefix + [b"handoff success\n"], pins), (selected, expected))
        self.assertEqual(handoff["input"]["originalPayment"]["expectedPins"]["binding"]["paymentHash"], original)
        config = dict(phase=scope["HANDOFF_REFUSAL_PHASE"], activate=True, handoff_refusal_transcript_pins=pins)
        for variant in ("exact", "missing", "wrong id", "extra reply", "wrong exit", "wrong marker"):
            with self.subTest(variant=variant):
                steps = [("profile", PROFILE), ("credential", CREDENTIAL)]
                for command, response in zip(commands, prefix, strict=True):
                    steps.extend((("command", command), ("output", response)))
                steps.append(("command", selected[-1]))
                if variant != "missing":
                    actual = encode({**reply, "id": "foreign"}) if variant == "wrong id" else expected[-1]
                    steps.extend((("output", actual[:-1]), ("output", actual[-1:])))
                if variant == "extra reply":
                    steps.append(("output", expected[-1]))
                ports = Transcript(steps + closed_streams(CLOSED if variant == "wrong marker" else marker),
                                   exit_code=0 if variant == "wrong exit" else 4)
                if variant == "exact":
                    report = ports.exchange(self.harness, selected, expected, **config)
                    self.assertEqual(report["status"], scope["HANDOFF_REFUSAL_BUYER_STATUS"])
                    self.assertEqual(report["handoffRefusalPins"], pins)
                    self.assertEqual((report["commandsWritten"], report["repliesMatched"], report["childExit"]), (4, 4, 4))
                else:
                    with self.assertRaises(ValueError):
                        ports.exchange(self.harness, selected, expected, **config)
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                self.assertEqual((ports.observer_preparations, ports.activations), (0, 0))
        for frames, exact in ((selected + [CLOSE_COMMAND], pins), (selected, {**pins, "commands": pin(b"foreign")})):
            ports = Transcript([])
            with self.assertRaises(ValueError):
                ports.exchange(self.harness, frames, expected, **{**config, "handoff_refusal_transcript_pins": exact})
            self.assertEqual(ports.files_created, 0)

    def test_handoff_refusal_observation_preserves_bound_original_without_grant_or_service(self):
        scope = self.harness.__globals__
        expected, _, _ = service_loss_fixture(scope)
        validate, line = scope["validate_handoff_refusal_observation"], scope["canonical_line"]
        ledger = dict(version=1, status="HANDOFF_REFUSAL_PROVIDER_LEDGER_MATCHED", revision=2, offers=1,
                      grants=0, requests=0, executions=0, atomicSnapshot=True, storeCloseReturned=True,
                      selectionDigest=expected["ledgerSelectionDigest"], ledgerDigest="1" * 64, executionDigest="2" * 64,
                      authority="NONE", physicalRelease="NOT_ESTABLISHED")
        intake = {**provider_intake_fixture(expected), "officialObservations": 0}
        observed = dict(version=1, status="HANDOFF_REFUSAL_STOPPED_PROVIDER_MATCHED",
                        providerSelectionDigest=expected["providerSelectionDigest"], ledger=ledger, providerIntake=intake,
                        snapshotAtomicAcrossStores=False, authority="NONE", G1Acceptance="NOT_ESTABLISHED")
        self.assertEqual(validate(line(observed), expected), observed)
        for name, changes in (("ledger", {"grants": 1}), ("ledger", {"requests": 1}), ("ledger", {"executions": 1}),
                              ("ledger", {"revision": 3}), ("ledger", {"storeCloseReturned": False}),
                              ("ledger", {"selectionDigest": "f" * 64}),
                              ("providerIntake", {"transactionHash": "f" * 64}),
                              ("providerIntake", {"officialObservations": 1})):
            with self.subTest(name=name, changes=changes), self.assertRaises(ValueError):
                validate(line({**observed, name: {**observed[name], **changes}}), expected)

    def test_service_loss_recovery_requires_correlated_stop_close_and_commit_evidence(self):
        scope = self.harness.__globals__
        _, observed, _ = service_loss_fixture(scope)
        confirm = scope["confirm_keyless_recovery"]
        for section, changes, ledger_reads in (
            ("buyer", {"serviceSubmitBytesWritten": 0}, 0),
            ("buyer", {"childObservedLive": True}, 0),
            ("buyer", {"commandsWritten": 6}, 0),
            ("provider", {"closeMatched": False}, 0),
            ("cutpoint", {"commandPin": scope["pin"](b"foreign command")}, 0),
            ("cutpoint", {"revision": 6}, 1),
            ("cutpoint", {"responsePin": scope["pin"](b"foreign body")}, 1),
        ):
            with self.subTest(section=section, changes=changes):
                evidence = service_loss_evidence(scope, observed)
                evidence[section].update(changes)
                read, recover = Mock(return_value=observed), Mock()
                with patch.dict(confirm.__globals__, {"time": SimpleNamespace(monotonic=lambda: 0)}), self.assertRaises(ValueError):
                    confirm(read, lambda: "selected files", recover, 5, loss_evidence=evidence)
                self.assertEqual(read.call_count, ledger_reads)
                recover.assert_not_called()

    def test_service_loss_brackets_the_exact_command_free_recovery_with_closed_snapshots(self):
        scope = runpy.run_path(str(HARNESS))
        expectation, observed, reply = service_loss_fixture(scope)
        read = Mock(side_effect=lambda _: scope["validate_service_loss_ledger_observation"](
            scope["canonical_line"](observed), expectation))
        evidence = service_loss_evidence(scope, observed)
        confirm = scope["confirm_keyless_recovery"]
        for actual in (reply, reply.replace(b'"responseJson":null', b'"responseJson":"{}"')):
            with self.subTest(reply_matches=actual == reply):
                read.reset_mock()
                ports = Transcript([("profile", PROFILE), ("output", actual), *closed_streams()])
                recover = Mock(side_effect=lambda expected: ports.exchange(self.harness, [], [expected],
                                                                           phase="recovery", credential=None))
                with patch.dict(confirm.__globals__, {"time": SimpleNamespace(monotonic=lambda: 0)}):
                    if actual == reply:
                        self.assertEqual(confirm(read, lambda: "selected files", recover, 5, loss_evidence=evidence), observed)
                        self.assertEqual([call.args[0] for call in read.call_args_list], list(scope["SERVICE_LOSS_LEDGER_STAGES"]))
                        self.assertEqual(ports.report["status"], "PROCESS_PROTOCOL_PASS")
                    else:
                        with self.assertRaises(ValueError):
                            confirm(read, lambda: "selected files", recover, 5, loss_evidence=evidence)
                        read.assert_called_once_with("service-loss-ledger-before")
                        self.assertEqual(ports.report["status"], "UNKNOWN")
                recover.assert_called_once_with(reply)
                self.assertEqual(ports.report["commandsWritten"], 0)

    def test_service_loss_stops_when_files_or_ledger_change_across_recovery(self):
        scope = runpy.run_path(str(HARNESS))
        _, observed, reply = service_loss_fixture(scope)
        confirm = scope["confirm_keyless_recovery"]
        evidence = service_loss_evidence(scope, observed)
        changed = {**observed, "ledger": {**observed["ledger"], "revision": 6}}
        for samples, observations, recoveries in (
            (["first", "changed"], [observed], 0),
            (["first", "first", "changed"], [observed], 1),
            (["first"] * 4, [observed, changed], 1),
            (["first", "first", "first", "changed"], [observed, observed], 1),
        ):
            with self.subTest(samples=samples, observations=len(observations)):
                read, sample = Mock(side_effect=observations), Mock(side_effect=samples)
                recover = Mock(return_value=dict(status="PROCESS_PROTOCOL_PASS", childObservedLive=False))
                with patch.dict(confirm.__globals__, {"time": SimpleNamespace(monotonic=lambda: 0)}), self.assertRaises(ValueError):
                    confirm(read, sample, recover, 5, loss_evidence=evidence)
                self.assertEqual(read.call_count, len(observations))
                if recoveries:
                    recover.assert_called_once_with(reply)
                else:
                    recover.assert_not_called()

    def test_clean_keyless_recovery_preserves_the_preselected_receipt_and_stage(self):
        confirm = runpy.run_path(str(HARNESS))["confirm_keyless_recovery"]
        selected_digest = "3" * 64
        observed = dict(ledger=dict(receiptCodesDigest=selected_digest))
        for digest in (selected_digest, "4" * 64):
            with self.subTest(receipt_matches=digest == selected_digest):
                read = Mock(return_value=observed)
                recover = Mock(return_value=dict(status="PROCESS_PROTOCOL_PASS", childObservedLive=False))
                reply = b"selected clean replay\n"
                with patch.dict(confirm.__globals__, {"time": SimpleNamespace(monotonic=lambda: 0)}):
                    if digest == selected_digest:
                        self.assertEqual(confirm(read, lambda: "selected files", recover, 5,
                                                 clean_reply=reply, clean_receipt_digest=digest), observed)
                        recover.assert_called_once_with(reply)
                        self.assertEqual([call.args[0] for call in read.call_args_list], ["ledger-before", "ledger-after"])
                    else:
                        with self.assertRaises(ValueError):
                            confirm(read, lambda: "selected files", recover, 5,
                                    clean_reply=reply, clean_receipt_digest=digest)
                        recover.assert_not_called()
                        read.assert_called_once_with("ledger-before")

    def test_service_loss_probe_uses_only_the_fixed_read_only_mode(self):
        scope = runpy.run_path(str(HARNESS))
        stage = scope["bounded_stage"]
        for phase in scope["SERVICE_LOSS_LEDGER_STAGES"]:
            with self.subTest(phase=phase):
                files = {}
                launch = Mock(side_effect=ValueError("declared stop before acquisition"))
                selector = SimpleNamespace(close=Mock())
                with patch.dict(stage.__globals__, {
                    "subprocess": SimpleNamespace(Popen=launch, PIPE=None),
                    "selectors": SimpleNamespace(DefaultSelector=lambda: selector),
                    "time": SimpleNamespace(monotonic=lambda: 0),
                    "fresh_file": lambda path: capture_file(files, path.name),
                }), self.assertRaisesRegex(ValueError, "declared stop"):
                    stage("node", Path("/repo"), Path("/out"), b"{}", 5, {}, phase)
                self.assertEqual(launch.call_args.args[0], ["node", scope["LEDGER_PROBE"], "--service-commit-loss"])
                self.assertFalse(launch.call_args.kwargs["shell"])
                self.assertTrue(launch.call_args.kwargs["close_fds"])
                self.assertEqual(json.loads(files[phase + ".process.private.json"])["status"], "UNKNOWN")
                selector.close.assert_called_once()

    def test_service_loss_acceptance_entry_uses_one_provider_and_buyer_then_keyless_recovery(self):
        self.assert_response_loss_acceptance_entry(funding_loss=False)

    def test_funding_loss_acceptance_entry_uses_one_provider_and_buyer_then_read_only_observation(self):
        self.assert_response_loss_acceptance_entry(funding_loss=True)

    def assert_response_loss_acceptance_entry(self, *, funding_loss):
        scope = runpy.run_path(str(HARNESS))
        main, line, pin = scope["main"], scope["canonical_line"], scope["pin"]
        expectation, observed, reply = service_loss_fixture(scope)
        scratch = Path("/synthetic/owned-task")
        repo = HARNESS.resolve().parents[1]
        selected_node = dict(path="/synthetic/node", **pin(b"node"))
        selected_grant = dict(grantId=expectation["grantId"], requestId=expectation["requestId"])
        original_pins = dict(binding=dict(paymentHash=expectation["transactionHash"]),
                             digests=dict(paymentRequirements=expectation["purchaseRequirementsSha256"],
                                          paymentPayload=expectation["paymentPayloadSha256"]))
        originals = [dict(id=f"request-{index}", operation=operation, input={}) for index, operation in
                     enumerate(("prepare", "commit", "submitFunding", "handoff", *(["submitService"] * 101), "close"))]
        originals[1]["input"]["expectedPins"] = original_pins
        originals[2]["input"]["expectedPins"] = original_pins
        originals[3]["input"] = dict(selectedGrantId=selected_grant["grantId"],
                                     originalPayment=dict(expectedPins=original_pins, serializedCheckpoint="selected"))
        originals[4]["input"] = selected_grant
        commands = list(map(line, originals))
        placeholder = scope["EXECUTION_RECEIPT_TEMPLATE"]
        replies = [b"declared reply\n"] * 4 + [placeholder + b" " + placeholder + b"\n"] * 101
        prefix_size = 3 if funding_loss else 5
        selected_replies = replies[:4]
        if funding_loss:
            unknown_reply = funding_loss_reply_fixture(originals[2]["id"], expectation["transactionHash"])
            selected_replies = [*replies[:2], line(unknown_reply)]
        expected_pins = dict(commands=pin(b"".join(commands[:prefix_size])), submitCommand=pin(commands[prefix_size - 1]),
                             replies=pin(b"".join(selected_replies)), marker=pin(scope["SERVICE_COMMIT_LOSS_MARKER"]))
        cutpoint_pin = pin(b"selected cutpoint")
        original_journal_digest = "a" * 64
        journal_directory = scratch / "journal"
        data = dict.fromkeys(scope["CAPS"], b"declared")
        data.update(commands=b"".join(commands), runReplies=b"".join(replies), recoveryReply=replies[4],
                    providerActivation=line(dict(id="selected-activation"))[:-1],
                    runProfile=line(dict(configuration=dict(fundingOptions=dict(deadlineMs=125)),
                                         purchaseExpectationJson=json.dumps(dict(terms=dict(totalUnits=120, expiresAt=1010000,
                                                                                           requirement=dict(amount="200")))))),
                    providerProfile=line(dict(serviceStore=dict(maxStateBytes=1048576),
                                              journal=dict(directory=str(journal_directory)),
                                              intakeStore=dict(databasePath=str(scratch / "intake")))),
                    recoveryProfile=line(dict(payerOptions=dict(databasePath=str(scratch / "payer")),
                                              backendOptions=dict(databasePath=str(scratch / "provider")))),
                    signerProfile=line(dict(spendingFile=dict(storageProfile=dict(databasePath=str(scratch / "spending"))))))
        plan = scope["provider_plan"](data)
        preflight = dict(status="PREFLIGHT_PASS", version=7, inputPins={k: pin(v) for k, v in data.items() if k != "observerPreparation"},
                         observerPreparationPin=pin(data["observerPreparation"]), commandFrames=106, runReplyFrames=105,
                         afterBuyerReply=2, receiptCodesDeferred=True,
                         originalGrantQueryProofVerified=True, serviceProofsVerified=100, distinctRequests=100, minimumProviderStateBytes=1,
                         providerReplyPins={k: pin(v) for k, v in plan.items()}, predictedGrantId=selected_grant["grantId"],
                         fundingWindow=FUNDING_WINDOW, signerSelectionDigest="d" * 64, budgetSelectionDigest="e" * 64,
                         ledgerSelectionDigest=expectation["ledgerSelectionDigest"], providerSelectionDigest=expectation["providerSelectionDigest"])
        if funding_loss:
            preflight.update(fundingAckLossTranscriptPins=expected_pins, fundingAckLossCutpointPin=cutpoint_pin,
                             fundingAckLossJournalOriginalSha256=original_journal_digest)
        else:
            preflight["serviceCommitLossTranscriptPins"] = expected_pins
        data.update(credential=b"x" * 32, providerTls=b"synthetic TLS")
        files = {scratch / scope["FILES"][k]: v for k, v in data.items()}
        files[scratch / "candidate.json"] = line(dict(version=11 if funding_loss else 10,
                                                     scenario="FUNDING_ACK_LOSS" if funding_loss else "SERVICE_COMMIT_LOSS", node=selected_node,
                                                     repository=str(repo), sourcePins=[], fixturePins={k: pin(v) for k, v in data.items()},
                                                     bootstrapMs=100, totalMs=5000))
        files[scratch / "linux-cli-acceptance/preflight.stdout.private.json"] = line(preflight)
        if funding_loss:
            intake = observed["providerIntake"]
            evidence = dict(
                buyer=dict(phase=scope["FUNDING_ACK_LOSS_PHASE"], status=scope["FUNDING_ACK_LOSS_BUYER_STATUS"],
                           commandsWritten=3, repliesMatched=3, childExit=4, childObservedLive=False, outputEOF=True,
                           stdoutBytes=0, signalsSent=0, retries=0, fundingWindowRefused=False, fundingBudgetRefused=False,
                           fundingAckLossTranscriptPins=expected_pins),
                provider=dict(status="PROVIDER_PROCESS_PROTOCOL_PASS", startupMatched=True, activationEntered=False,
                              closeMatched=True, childExit=0, childObservedLive=False, outputEOF=True,
                              signalsSent=0, commandsWritten=1, repliesMatched=2),
                cutpoint=dict(version=1, status="FUNDING_ACK_LOSS_STOP_REQUESTED", commandPin=expected_pins["submitCommand"],
                              cutpointPin=cutpoint_pin, transactionHash=expectation["transactionHash"], authority="NONE",
                              nativeDeliveryLoss="NOT_ESTABLISHED", boundRowDigest=intake["boundRowDigest"],
                              officialRecordSha256=intake["officialRecordSha256"]),
            )
        else:
            evidence = service_loss_evidence(scope, observed, transcript_pins=expected_pins)
        buyer = {**evidence["buyer"], "fundingSubmitBytesWritten": len(commands[2])}
        trace = []

        def start(profile, tls, *, loss_selection):
            self.assertEqual(profile, data["providerProfile"])
            self.assertEqual(bytes(tls), data["providerTls"])
            if funding_loss:
                self.assertEqual(loss_selection, line(dict(
                    providerProfile=data["providerProfile"].decode(), originalPayment=originals[3]["input"]["originalPayment"],
                    providerSelectionDigest=expectation["providerSelectionDigest"], commandPin=expected_pins["submitCommand"],
                    cutpointPin=cutpoint_pin,
                )))
            else:
                self.assertEqual(loss_selection, line({k: data[k].decode() for k in scope["PROVIDER_INPUT"]}))
            trace.append("provider-start")

        def exchange(_node, _repo, _outdir, phase, profile, credential, frames, expected, *_rest, **ports):
            trace.append(phase)
            if phase == "provider-journal":
                self.assertIsNone(credential)
                self.assertEqual(expected, [plan["journalReply"]])
            elif phase == scope["FUNDING_ACK_LOSS_PHASE" if funding_loss else "SERVICE_COMMIT_LOSS_PHASE"]:
                self.assertEqual(credential, data["credential"])
                self.assertEqual((frames, expected), (commands[:prefix_size], selected_replies))
                if funding_loss:
                    self.assertEqual(ports["funding_ack_loss_pins"], expected_pins)
                    self.assertIsNone(ports["service_commit_loss_pins"])
                    self.assertIsNone(ports["prepare_observer"])
                else:
                    self.assertEqual(ports["service_commit_loss_pins"], expected_pins)
                    ports["prepare_observer"]()
                return buyer
            else:
                self.assertEqual(phase, "recovery")
                self.assertEqual((profile, credential, frames, expected), (data["recoveryProfile"], None, [], [reply]))
            return dict(status="PROCESS_PROTOCOL_PASS", childObservedLive=False)

        def probe(_node, _repo, _outdir, _payload, _deadline, _environment, phase, _node_pin, _sources, expected):
            trace.append(phase)
            if funding_loss:
                self.assertEqual(expected["fundingAmount"], "200")
                self.assertEqual(expected["transactionHash"], expectation["transactionHash"])
                self.assertEqual(expected["fundingJournalOriginalSha256"], original_journal_digest)
                return {**observed, "settlementJournal": funding_loss_journal_fixture(original_journal_digest)}
            return scope["validate_service_loss_ledger_observation"](line(observed), expected)

        provider = SimpleNamespace(start=start, require_running=lambda: None,
                                   close=lambda: trace.append("provider-close"), dispose=lambda: trace.append("provider-dispose"),
                                   cutpoint=evidence["cutpoint"], report=evidence["provider"])
        save = Mock()
        mode = scope["FUNDING_ACK_LOSS_MODE" if funding_loss else "SERVICE_COMMIT_LOSS_MODE"]
        provider_process = Mock(return_value=provider)
        sample_files = Mock(side_effect=lambda selected: selected)
        argv = ["harness", mode, str(scratch / "candidate.json")]
        if funding_loss:
            argv.extend(["--manifest-sha256", pin(files[scratch / "candidate.json"])["sha256"]])
        with (patch.dict(main.__globals__, {
            "sys": SimpleNamespace(platform="linux", argv=argv),
            "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(scratch)}, getuid=os.getuid),
            "time": SimpleNamespace(monotonic=lambda: 0, time_ns=lambda: 1001000 * 1000000),
            "checked": lambda path, *_: files[path],
            "verify_sources": Mock(), "fixture_paths": Mock(), "binary_pin": lambda _node: pin(b"node"),
            "bounded_stage": lambda *args: trace.append(args[6]), "ProviderProcess": provider_process,
            "prepare_provider_observer": lambda *_: trace.append("observer"), "exchange": exchange,
            "ledger_stage": probe, "recovery_file_identities": sample_files, "save": save, "print": Mock(),
        }), patch.object(Path, "is_dir", return_value=True), patch.object(Path, "mkdir"),
                patch.object(Path, "stat", return_value=SimpleNamespace(st_uid=os.getuid(), st_mode=0o700))):
            main()
            main.__globals__["verify_sources"].assert_any_call(repo, [], service_loss=not funding_loss, funding_loss=funding_loss)
        self.assertEqual(provider_process.call_count, 1)
        self.assertEqual(provider_process.call_args.kwargs, {"funding_loss": funding_loss})
        if funding_loss:
            self.assertEqual(trace, ["preflight", "provider-journal", "provider-start", "funding-ack-loss",
                                     "provider-close", "provider-dispose", "funding-ack-loss-ledger"])
            self.assertEqual(save.call_args.args[1]["status"], "FUNDING_ACK_LOSS_OBSERVATIONS_MATCHED")
            self.assertEqual(sample_files.call_count, 2)
            self.assertEqual(sample_files.call_args.args[0][-2:],
                             (journal_directory / "settlement-journal.json", journal_directory / ".settlement-journal.initialized"))
        else:
            self.assertEqual(trace, ["preflight", "provider-journal", "provider-start", "service-commit-loss", "observer",
                                     "provider-close", "provider-dispose", "service-loss-ledger-before", "recovery", "service-loss-ledger-after"])
            self.assertEqual(save.call_args.args[1]["status"], "SERVICE_COMMIT_LOSS_REOPEN_OBSERVATIONS_MATCHED")
        self.assertEqual(save.call_args.args[1]["G2Acceptance"], "NOT_ESTABLISHED")

    def test_bounded_stage_refuses_incomplete_capture_after_pipe_backpressure(self):
        stage = runpy.run_path(str(HARNESS))["bounded_stage"]
        for incomplete in ("short", "blocked"):
            with self.subTest(incomplete=incomplete):
                files, registrations = {}, {}
                reply = b"{\"status\":\"declared\"}\n"
                stream_read = Mock(side_effect=[BlockingIOError, reply, b""])
                pipes = tuple(SimpleNamespace(fileno=lambda fd=fd: fd, close=lambda: None) for fd in (4, 5, 6))
                child = SimpleNamespace(stdin=pipes[0], stdout=pipes[1], stderr=pipes[2],
                                        pid=41, poll=lambda: None, wait=Mock(return_value=0))

                def fd_for(member):
                    return member if type(member) is int else member.fileno()

                def register(member, mode):
                    fd = fd_for(member)
                    registrations[fd] = (SimpleNamespace(fd=fd, fileobj=member, data=None), mode)

                def fresh(path):
                    failure = incomplete if path.name == "preflight.stdout.private.json" else None
                    return capture_file(files, path.name, incomplete=failure)

                selector = SimpleNamespace(register=register, unregister=lambda member: registrations.pop(fd_for(member)),
                                           get_map=lambda: registrations, select=lambda _: [next(iter(registrations.values()))],
                                           close=registrations.clear)
                with patch.dict(stage.__globals__, {
                    "selectors": SimpleNamespace(DefaultSelector=lambda: selector, EVENT_WRITE=EVENT_WRITE, EVENT_READ=EVENT_READ),
                    "os": SimpleNamespace(set_blocking=lambda *_: None, read=stream_read, write=lambda _, data: len(data)),
                    "subprocess": SimpleNamespace(Popen=lambda *_args, **_kwargs: child, PIPE=None),
                    "time": SimpleNamespace(monotonic=lambda: 0),
                    "fresh_file": fresh,
                }), self.assertRaises(BlockingIOError if incomplete == "blocked" else ValueError):
                    stage("node", Path("/repo"), Path("/out"), b"{}", 5, {}, "preflight")
                child.wait.assert_not_called()
                self.assertEqual(stream_read.call_count, 2)
                self.assertEqual(files["preflight.stdout.private.json"], b"" if incomplete == "blocked" else reply[:-1])
                report = json.loads(files["preflight.process.private.json"])
                self.assertEqual(report["status"], "UNKNOWN")
                self.assertEqual(report["stdoutBytes"], len(reply))
                self.assertFalse(report["outputEOF"])
                self.assertTrue(report["childObservedLive"])

    def test_provider_accepts_a_reply_only_after_a_complete_log_write(self):
        provider_type = runpy.run_path(str(HARNESS))["ProviderProcess"]
        reply = b"declared startup\n"
        files = {}
        for incomplete in ("short", "blocked"):
            with self.subTest(incomplete=incomplete):
                provider = provider_type("node", Path("."), Path("."), {}, 100, 5, {})
                provider.waiting = reply
                with capture_file(files, "provider-output", incomplete=incomplete) as output:
                    provider.readers["output"] = {"fd": 4, "stream": output, "cap": len(reply), "size": 0}
                    with patch.dict(provider.pump_read.__globals__, {"os": SimpleNamespace(read=lambda *_: reply)}), \
                            self.assertRaises(BlockingIOError if incomplete == "blocked" else ValueError):
                        provider.pump_read(4)
                self.assertEqual(provider.waiting, reply)
                self.assertEqual(provider.report["repliesMatched"], 0)
                self.assertEqual(provider.report["status"], "UNKNOWN")

    def test_buyer_refuses_a_reply_that_was_only_partly_logged(self):
        for incomplete in ("short", "blocked"):
            with self.subTest(incomplete=incomplete):
                ports, commands, expected = dialogue(1)
                files = {}

                def fresh(path):
                    failure = incomplete if path.name == "run.output.private.bin" else None
                    return capture_file(files, path.name, incomplete=failure)

                with patch.object(ports, "open_file", side_effect=fresh), \
                        self.assertRaises(BlockingIOError if incomplete == "blocked" else ValueError):
                    ports.exchange(self.harness, commands, expected)
                report = ports.report
                self.assertEqual(report["status"], "UNKNOWN")
                self.assertEqual(report["commandsWritten"], 1)
                self.assertEqual(report["repliesMatched"], 0)
                self.assertEqual(files["run.output.private.bin"], b"" if incomplete == "blocked" else expected[0][:-2])

    def test_bounded_stage_reserves_all_evidence_before_launch(self):
        stage = runpy.run_path(str(HARNESS))["bounded_stage"]
        for collision in ("process.private.json", "stdout.private.json", "stderr.private.bin"):
            with self.subTest(collision=collision):
                files = {}
                launch = Mock()

                def fresh(path):
                    if path.name == "preflight." + collision:
                        raise FileExistsError()
                    return capture_file(files, path.name)

                with patch.dict(stage.__globals__, {
                    "subprocess": SimpleNamespace(Popen=launch),
                    "time": SimpleNamespace(monotonic=lambda: 0),
                    "fresh_file": fresh,
                }), self.assertRaises(FileExistsError):
                    stage("node", Path("/repo"), Path("/out"), b"{}", 5, {}, "preflight")
                launch.assert_not_called()
                if collision == "process.private.json":
                    self.assertEqual(files, {})
                else:
                    report = json.loads(files["preflight.process.private.json"])
                    self.assertEqual(report["status"], "UNKNOWN")
                    self.assertFalse(report["launchEntered"])
                    self.assertFalse(report["launchReturned"])
                    self.assertIsNone(report["childExit"])

    def test_bounded_stage_keeps_diagnostics_after_partial_input_and_early_close(self):
        stage = runpy.run_path(str(HARNESS))["bounded_stage"]
        for exit_code in (0, 4):
            with self.subTest(exit_code=exit_code):
                files, registered = {}, {}
                diagnostic = b"API_CREDIT_LINUX_PREFLIGHT_UNKNOWN\n"
                reads = {5: iter([b""]), 6: iter([diagnostic, b""])}
                pipes = tuple(SimpleNamespace(fileno=lambda fd=fd: fd, close=Mock()) for fd in (4, 5, 6))

                def fd_for(member):
                    return member if type(member) is int else member.fileno()

                def register(member, mode):
                    fd = fd_for(member)
                    registered[fd] = SimpleNamespace(fd=fd, fileobj=member, mode=mode)

                def select(_):
                    entry = next(iter(registered.values()))
                    return [(entry, entry.mode)]

                selector = SimpleNamespace(register=register, unregister=lambda member: registered.pop(fd_for(member)),
                                           get_map=lambda: registered, select=select, close=registered.clear)
                child = SimpleNamespace(pid=41, stdin=pipes[0], stdout=pipes[1], stderr=pipes[2],
                                        wait=Mock(return_value=exit_code), poll=Mock(), kill=Mock())
                write = Mock(side_effect=[1, BrokenPipeError()])
                with patch.dict(stage.__globals__, {
                    "subprocess": SimpleNamespace(Popen=Mock(return_value=child), PIPE=None),
                    "selectors": SimpleNamespace(DefaultSelector=lambda: selector, EVENT_READ=EVENT_READ, EVENT_WRITE=EVENT_WRITE),
                    "os": SimpleNamespace(set_blocking=lambda *_: None, read=lambda fd, _: next(reads[fd]), write=write),
                    "time": SimpleNamespace(monotonic=lambda: 0),
                    "fresh_file": lambda path: capture_file(files, path.name),
                }), self.assertRaises(ValueError):
                    stage("node", Path("/repo"), Path("/out"), b"{}", 5, {}, "preflight")
                self.assertEqual(write.call_count, 2)
                self.assertEqual(files["preflight.stderr.private.bin"], diagnostic)
                report = json.loads(files["preflight.process.private.json"])
                self.assertEqual(report["status"], "UNKNOWN")
                self.assertEqual(report["childExit"], exit_code)
                self.assertTrue(report["launchReturned"])
                self.assertFalse(report["childObservedLive"])
                self.assertTrue(report["inputPipeClosedEarly"])
                self.assertTrue(report["outputEOF"])
                self.assertEqual(report["inputBytesWritten"], 1)
                self.assertEqual(report["stderrBytes"], len(diagnostic))
                child.kill.assert_not_called()

    @classmethod
    def setUpClass(cls):
        cls.harness = staticmethod(runpy.run_path(str(HARNESS))["exchange"])

    def check_completion(self, reply_count, activate=False):
        ports, commands, expected = dialogue(reply_count, activate)
        report = ports.exchange(self.harness, commands, expected, activate=activate)
        self.assertEqual(ports.report, report)
        self.assertEqual(report["status"], "PROCESS_PROTOCOL_PASS")
        self.assertEqual(report["commandsWritten"], reply_count + 1)
        self.assertEqual(report["repliesMatched"], reply_count)
        self.assertTrue(report["outputEOF"])
        self.assertFalse(report["childObservedLive"])
        self.assertEqual(ports.activations, int(activate))
        self.assertEqual(ports.observer_preparations, int(activate))
        self.assertEqual(report.get("providerActivationMatchedBeforeHandoff", False), activate)
        self.assertEqual(report.get("providerObserverPreparedBeforeActivation", False), activate)
        if activate:
            self.assertEqual(report["fundingSubmitBytesWritten"], len(SUBMIT_COMMAND))
            self.assertFalse(report["fundingWindowRefused"])
            self.assertFalse(report["fundingBudgetRefused"])

    def test_full_transcript_writes_the_unanswered_close_after_105_replies(self):
        self.check_completion(105, activate=True)

    def test_funding_window_checks_purchase_expiry_and_attestation_boundaries(self):
        capture = self.harness.__globals__["capture_funding_window"]
        is_open = self.harness.__globals__["funding_window_is_open"]
        window = capture(FUNDING_WINDOW)
        for now, accepted in ((-1, False), (997999, False), (998000, True), (1003999, True), (1004000, False)):
            with self.subTest(now=now):
                self.assertEqual(is_open(window, now), accepted)
        valid_age = {**window, "maximumInitialAgeSeconds": 20}
        self.assertTrue(is_open(valid_age, 1005999))
        self.assertFalse(is_open(valid_age, 1006000))
        short_purchase = {**window, "purchaseExpiresAtMs": 1000225}
        self.assertTrue(is_open(short_purchase, 1000224))
        self.assertFalse(is_open(short_purchase, 1000225))
        with self.assertRaises(ValueError):
            capture({**window, "issuedAtSeconds": True})

    def test_funding_checks_each_partial_submit_write(self):
        for reason, timing in (("fundingWindowRefused", {"wall_ms": 1004000}),
                               ("fundingBudgetRefused", {"now": 4.875})):
            for chunk, written in ((SUBMIT_COMMAND[:3], 0), (SUBMIT_COMMAND[3:], 3)):
                with self.subTest(reason=reason, written=written):
                    ports, commands, expected = dialogue(4, activate=True)
                    select = ports.select

                    def select_at_limit(timeout):
                        ready = select(timeout)
                        if ports.steps[0] == ("command", chunk):
                            for clock, value in timing.items():
                                setattr(ports, clock, value)
                        return ready

                    with patch.object(ports, "select", side_effect=select_at_limit), self.assertRaises(ValueError):
                        ports.exchange(self.harness, commands, expected, activate=True)
                    self.assertEqual(ports.steps[0], ("command", chunk))
                    self.assertEqual(ports.report["fundingSubmitBytesWritten"], written)
                    self.assertTrue(ports.report[reason])
                    self.assertEqual(ports.report["commandsWritten"], 2)
                    self.assertEqual(ports.report["repliesMatched"], 2)
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                    self.assertEqual(ports.observer_preparations, 0)
                    self.assertEqual(ports.activations, 0)

    def test_unknown_observer_preparation_stops_at_the_bound_reply(self):
        ports, commands, expected = dialogue(4, activate=True)

        def prepare_observer():
            ports.prepare_observer()
            raise ValueError("declared observation refusal")

        with self.assertRaisesRegex(ValueError, "declared observation refusal"):
            ports.exchange(self.harness, commands, expected, activate=True, prepare_observer=prepare_observer)
        self.assertEqual(ports.observer_preparations, 1)
        self.assertEqual(ports.activations, 0)
        self.assertEqual(ports.report["commandsWritten"], 3)
        self.assertEqual(ports.report["repliesMatched"], 3)
        self.assertEqual(ports.report["status"], "UNKNOWN")
        self.assertNotIn("providerObserverPreparedBeforeActivation", ports.report)
        self.assertEqual(ports.steps[0], ("activate", b""))

    def test_buyer_retains_late_bound_bytes_without_matching_or_advancing(self):
        ports, commands, expected = dialogue(4, activate=True)
        captured = {}
        prepare = Mock()

        class Output(io.BytesIO):
            def write(self, data):
                count = super().write(data)
                if self.getvalue() == b"".join(expected[:3]):
                    ports.now = 5
                return count

            def close(self):
                if not self.closed:
                    captured["output"] = self.getvalue()
                super().close()

        with patch.object(ports, "open_file", side_effect=lambda path:
                          Output() if path.name == "run.output.private.bin" else io.BytesIO()), self.assertRaises(ValueError):
            ports.exchange(self.harness, commands, expected, activate=True, prepare_observer=prepare)
        prepare.assert_not_called()
        self.assertEqual(captured["output"], b"".join(expected[:3]))
        self.assertEqual(ports.report["repliesMatched"], 2)
        self.assertEqual(ports.report["status"], "UNKNOWN")
        self.assertEqual(ports.activations, 0)

    def test_late_zero_exit_does_not_pass_the_buyer_close(self):
        ports, commands, expected = dialogue(1)
        wait = ports.wait

        def wait_at_deadline(*, timeout):
            result = wait(timeout=timeout)
            ports.now = 5
            return result

        with patch.object(ports, "wait", side_effect=wait_at_deadline), self.assertRaises(ValueError):
            ports.exchange(self.harness, commands, expected)
        self.assertEqual(ports.report["childExit"], 0)
        self.assertFalse(ports.report["childObservedLive"])
        self.assertTrue(ports.report["outputEOF"])
        self.assertEqual(ports.report["status"], "UNKNOWN")

    def test_buyer_skips_a_command_write_that_becomes_ready_at_deadline(self):
        ports, commands, expected = dialogue(1)
        select = ports.select

        def select_at_deadline(timeout):
            ready = select(timeout)
            if ports.steps[0][0] == "command":
                ports.now = 5
            return ready

        with patch.object(ports, "select", side_effect=select_at_deadline), self.assertRaises(ValueError):
            ports.exchange(self.harness, commands, expected)
        self.assertEqual(ports.steps[0], ("command", commands[0][:3]))
        self.assertEqual(ports.report["commandsWritten"], 0)
        self.assertEqual(ports.report["status"], "UNKNOWN")

    def test_buyer_reserves_the_report_before_a_log_collision_and_before_launch(self):
        ports, commands, expected = dialogue(1)
        opened = {}

        def open_file(path):
            if path.name == "run.stderr.private.bin":
                raise FileExistsError("declared log collision")
            stream = io.BytesIO()
            opened[path.name] = stream
            return stream

        with patch.object(ports, "open_file", side_effect=open_file), patch.object(ports, "spawn") as spawn:
            with self.assertRaises(FileExistsError):
                ports.exchange(self.harness, commands, expected)
            spawn.assert_not_called()
        self.assertEqual(list(opened), ["run.process.private.json", "run.output.private.bin", "run.stdout.private.bin"])
        self.assertTrue(all(stream.closed for stream in opened.values()))
        self.assertEqual(ports.pipe_writers, {})
        self.assertFalse(ports.report["launchEntered"])
        self.assertEqual(ports.report["status"], "UNKNOWN")

    def test_provider_reserves_evidence_before_launch_and_honors_deadline_after_setup(self):
        provider_type = runpy.run_path(str(HARNESS))["ProviderProcess"]
        plan = dict(startupReply=b"ready\n", activationReply=b"active\n", closeReply=b"closed\n")
        for stop in ("provider.process.private.json", "provider.stderr.private.bin", "deadline"):
            with self.subTest(stop=stop):
                provider = provider_type("node", Path("/repo"), Path("/out"), plan, 100, 5, {})
                ports = Transcript([])
                files = {}

                def open_file(path):
                    if path.name == stop:
                        raise FileExistsError("declared evidence collision")
                    if stop == "deadline" and path.name == "provider.stderr.private.bin":
                        ports.now = 5
                    return capture_file(files, path.name)

                os_port = SimpleNamespace(pipe=ports.pipe, fstat=lambda fd: SimpleNamespace(st_mode=stat.S_IFIFO),
                                          close=ports.open_fds.remove)
                spawn = Mock()
                with patch.dict(provider.start.__globals__, {
                    "fresh_file": open_file, "time": SimpleNamespace(monotonic=lambda: ports.now),
                    "os": os_port, "subprocess": SimpleNamespace(Popen=spawn, PIPE=object(), DEVNULL=object()),
                }):
                    try:
                        with self.assertRaises(ValueError if stop == "deadline" else FileExistsError):
                            provider.start(PROFILE, CREDENTIAL)
                    finally:
                        provider.dispose()
                spawn.assert_not_called()
                self.assertFalse(ports.open_fds)
                if stop == "provider.process.private.json":
                    self.assertEqual(files, {})
                else:
                    report = json.loads(files["provider.process.private.json"])
                    self.assertFalse(report["launchEntered"])
                    self.assertEqual(report["status"], "UNKNOWN")

    def test_provider_skips_a_control_write_that_becomes_ready_at_deadline(self):
        provider_type = runpy.run_path(str(HARNESS))["ProviderProcess"]
        provider = provider_type("node", Path("/repo"), Path("/out"), {}, 100, 5, {})
        provider.writers[4] = dict(data=b"control\n", offset=0, label="command")
        ports = Transcript([("command", b"control\n")])
        ports.channels = {"command": (4, EVENT_WRITE)}
        ports.open_fds.add(4)
        write = Mock(side_effect=ports.write)

        def select(timeout):
            ready = ports.select(timeout)
            ports.now = 5
            return ready

        selector = SimpleNamespace(register=lambda fd, events: ports.register(fd, events, None),
                                   get_map=lambda: ports.registered, select=select, close=ports.registered.clear)
        with patch.dict(provider.observe.__globals__, {
            "os": SimpleNamespace(write=write),
            "selectors": SimpleNamespace(DefaultSelector=lambda: selector, EVENT_READ=EVENT_READ, EVENT_WRITE=EVENT_WRITE),
            "time": SimpleNamespace(monotonic=lambda: ports.now),
        }), self.assertRaises(ValueError):
            provider.observe(False)
        write.assert_not_called()
        self.assertEqual(provider.report["commandsWritten"], 0)
        self.assertEqual(provider.report["status"], "UNKNOWN")

    def test_provider_keeps_a_late_zero_exit_without_passing_close(self):
        provider_type = runpy.run_path(str(HARNESS))["ProviderProcess"]
        plan = dict(closeCommand=b"control\n", closeReply=b"closed\n")
        provider = provider_type("node", Path("/repo"), Path("/out"), plan, 100, 5, {})
        provider.control_fd = 4
        provider.report.update(activationEntered=True, activationMatched=True)
        ports = Transcript([])

        def wait_at_deadline(*, timeout):
            self.assertEqual(timeout, 5)
            ports.now = 5
            return 0

        def observe(closing):
            self.assertTrue(closing)
            provider.report.update(commandsWritten=2, repliesMatched=3)
            provider.errors.extend(b"ISSUED_PROVIDER_CLOSED\n")

        provider.child = SimpleNamespace(poll=lambda: None, wait=wait_at_deadline)
        with patch.dict(provider.close.__globals__, {"time": SimpleNamespace(monotonic=lambda: ports.now)}), \
                patch.object(provider, "observe", side_effect=observe), self.assertRaises(ValueError):
            provider.close()
        self.assertEqual(provider.report["childExit"], 0)
        self.assertFalse(provider.report["childObservedLive"])
        self.assertTrue(provider.report["outputEOF"])
        self.assertEqual(provider.report["status"], "UNKNOWN")
        self.assertNotIn("closeMatched", provider.report)

    def test_loss_provider_selection_is_only_stdin_and_is_not_inherited_twice(self):
        scope = runpy.run_path(str(HARNESS))
        plan = dict(startupReply=b"ready\n", activationReply=b"active\n", closeReply=b"closed\n")
        provider = scope["ProviderProcess"]("node", Path("/repo"), Path("/out"), plan, 100, 5, {})
        ports = Transcript([])
        spawn = Mock(side_effect=ValueError("declared launch stop"))
        files = {}
        with patch.dict(provider.start.__globals__, {
            "fresh_file": lambda path: capture_file(files, path.name), "time": SimpleNamespace(monotonic=lambda: 0),
            "os": SimpleNamespace(pipe=ports.pipe, fstat=lambda _: SimpleNamespace(st_mode=stat.S_IFIFO), close=ports.open_fds.remove),
            "subprocess": SimpleNamespace(Popen=spawn, PIPE=object(), DEVNULL=object()),
        }):
            try:
                with self.assertRaisesRegex(ValueError, "declared launch stop"):
                    provider.start(PROFILE, CREDENTIAL, loss_selection=b"fixed selection")
                args, kwargs = spawn.call_args
                self.assertEqual(args[0][:2], ["node", scope["SERVICE_LOSS_PROVIDER_ENTRY"]])
                self.assertNotIn(kwargs["stdin"], kwargs["pass_fds"])
                self.assertEqual(len(kwargs["pass_fds"]), 4)
                self.assertEqual(provider.writers[ports.pipe_writers[kwargs["stdin"]]]["data"], b"fixed selection")
                self.assertEqual(provider.readers["stdout"]["cap"], 4096)
            finally:
                provider.dispose()
        self.assertFalse(ports.open_fds)
        self.assertEqual(json.loads(files["provider.process.private.json"])["status"], "UNKNOWN")

    def test_loss_provider_receipt_requires_close_and_one_complete_canonical_frame(self):
        scope = runpy.run_path(str(HARNESS))
        _, observation, _ = service_loss_fixture(scope)
        receipt = service_loss_evidence(scope, observation)["cutpoint"]
        encoded = scope["canonical_line"](receipt)
        plan = dict(closeCommand=b"control\n", closeReply=b"closed\n")
        for raw in (encoded, encoded[:-1], encoded + encoded):
            with self.subTest(complete=raw == encoded, size=len(raw)):
                provider = scope["ProviderProcess"]("node", Path("/repo"), Path("/out"), plan, 100, 5, {})
                provider.control_fd = 4
                provider.report.update(activationEntered=True, activationMatched=True)
                provider.loss_output = bytearray()
                provider.readers["stdout"] = dict(fd=20, stream=io.BytesIO(), cap=4096, size=0)
                provider.readers["stderr"] = dict(fd=21)
                provider.readers["output"] = dict(fd=22)
                provider.child = SimpleNamespace(poll=lambda: None, wait=lambda **_: 0)
                with patch.dict(provider.close.__globals__, {
                    "time": SimpleNamespace(monotonic=lambda: 0), "os": SimpleNamespace(read=lambda *_: raw),
                }):
                    with self.assertRaises(ValueError):
                        provider.pump_read(20)
                    self.assertEqual(provider.loss_output, b"")

                    def observe(closing):
                        self.assertTrue(closing)
                        provider.pump_read(20)
                        provider.report.update(commandsWritten=2, repliesMatched=3)
                        provider.errors.extend(b"ISSUED_PROVIDER_CLOSED\n")

                    with patch.object(provider, "observe", side_effect=observe):
                        if raw == encoded:
                            provider.close()
                            self.assertEqual(provider.cutpoint, receipt)
                            self.assertEqual(provider.report["status"], "PROVIDER_PROCESS_PROTOCOL_PASS")
                        else:
                            with self.assertRaises(ValueError):
                                provider.close()
                            self.assertIsNone(provider.cutpoint)
                            self.assertFalse(provider.report.get("closeMatched", False))

    def test_observer_preparation_requires_exact_receipt_and_only_selected_inputs(self):
        prepare = runpy.run_path(str(HARNESS))["prepare_provider_observer"]
        data = {"providerProfile": b"profile", "providerActivation": b"activation",
                "observerPreparation": b"evidence", "credential": b"excluded"}
        marker = b'{"authority":"NONE","status":"RETAINED_OBSERVER_READY","version":1}\n'
        stage = Mock()
        read = Mock(return_value=marker)
        provider = object()
        outdir = Path("/declared/output")
        with patch.dict(prepare.__globals__, {"bounded_stage": stage, "checked": read}):
            prepare("node", Path("/repo"), outdir, data, 5, {}, provider)
            self.assertEqual(json.loads(stage.call_args.args[3]), {
                "providerProfile": "profile", "providerActivation": "activation", "observerPreparation": "evidence",
            })
            self.assertEqual(stage.call_args.args[6], "observer-preparation")
            self.assertEqual(stage.call_args.kwargs, {"peer": provider})
            read.assert_called_once_with(outdir / "observer-preparation.stdout.private.json", 4096, True)
            read.return_value = marker.replace(b"READY", b"PREPARED")
            with self.assertRaises(ValueError):
                prepare("node", Path("/repo"), outdir, data, 5, {}, provider)

    def test_one_reply_followed_by_close_can_finish(self):
        self.check_completion(1)

    def test_buyer_close_requires_exact_terminal_diagnostics(self):
        warning = (
            b"(node:1) ExperimentalWarning: SQLite is an experimental feature and might change at any time\n"
            b"(Use `node --trace-warnings ...` to show where the warning was created)\n"
        )
        cases = (
            (warning + CLOSED, True),
            (b"unexpected diagnostic\n" + CLOSED, False),
            (b"unexpected prefix: " + CLOSED, False),
            (warning * 2 + CLOSED, False),
            (warning.replace(b"(node:1)", b"(node:42)") + CLOSED, False),
            (CLOSED + warning, False),
        )
        for index, (diagnostics, accepted) in enumerate(cases):
            with self.subTest(case=index):
                ports, commands, expected = dialogue(1, marker=diagnostics)
                if accepted:
                    report = ports.exchange(self.harness, commands, expected)
                    self.assertEqual(report["status"], "PROCESS_PROTOCOL_PASS")
                else:
                    with self.assertRaises(ValueError):
                        ports.exchange(self.harness, commands, expected)
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                    self.assertEqual(ports.report["childExit"], 0)

    def test_command_count_mismatch_refused_before_acquisition(self):
        for commands, expected in (
            ([], []),
            ([CLOSE_COMMAND], []),
            ([b"command\n"], [b"reply\n"]),
            ([b"command\n", CLOSE_COMMAND], [b"reply\n", b"extra reply\n"]),
            ([b"command\n", CLOSE_COMMAND, CLOSE_COMMAND], [b"reply\n"]),
            ([b"command\n", b'{"operation":"submitService"}\n'], [b"reply\n"]),
        ):
            with self.subTest(commands=len(commands), expected=len(expected)):
                ports = Transcript([])
                with self.assertRaisesRegex(ValueError, "^API_CREDIT_LINUX_ACCEPTANCE_REFUSED$"):
                    ports.exchange(self.harness, commands, expected)
                self.assertEqual(ports.files_created, 0)
                self.assertFalse(ports.pipe_writers)

    def test_early_reply_does_not_advance_command(self):
        reply = b"reply\n"
        ports = Transcript([("profile", PROFILE), ("credential", CREDENTIAL),
                            ("command", b"cmd"), ("output", reply)])
        with self.assertRaisesRegex(ValueError, "^API_CREDIT_LINUX_ACCEPTANCE_REFUSED$"):
            ports.exchange(self.harness, [b"cmd more\n", CLOSE_COMMAND], [reply])
        self.assertEqual(ports.report["commandsWritten"], 0)
        self.assertEqual(ports.report["repliesMatched"], 0)
        self.assertEqual(ports.report["status"], "UNKNOWN")

    def test_missing_final_reply_remains_unknown(self):
        ports = Transcript([("profile", PROFILE), ("credential", CREDENTIAL),
                            ("command", b"command\n"), *closed_streams()])
        with self.assertRaisesRegex(ValueError, "^API_CREDIT_LINUX_ACCEPTANCE_REFUSED$"):
            ports.exchange(self.harness, [b"command\n", CLOSE_COMMAND], [b"reply\n"])
        self.assertEqual(ports.report["commandsWritten"], 1)
        self.assertEqual(ports.report["repliesMatched"], 0)
        self.assertEqual(ports.report["status"], "UNKNOWN")

    def test_a_reply_to_the_unanswered_close_is_refused(self):
        ports, commands, expected = dialogue(1)
        ports.steps.insert(len(ports.steps) - len(closed_streams()), ("output", b"extra reply\n"))
        with self.assertRaisesRegex(ValueError, "^API_CREDIT_LINUX_ACCEPTANCE_REFUSED$"):
            ports.exchange(self.harness, commands, expected)
        self.assertEqual(ports.report["commandsWritten"], 2)
        self.assertEqual(ports.report["repliesMatched"], 1)
        self.assertEqual(ports.report["status"], "UNKNOWN")

    def test_receipt_template_preserves_all_other_bytes_and_exact_replay(self):
        from hashlib import sha256

        placeholder = self.harness.__globals__["EXECUTION_RECEIPT_TEMPLATE"]
        codes = [b"sha256:" + sha256(bytes([i])).hexdigest().encode() for i in range(100)]
        frames = 105
        commands = [f"command {i:03d}\n".encode() for i in range(frames)] + [CLOSE_COMMAND]
        commands[2] = SUBMIT_COMMAND
        expected = [f"reply {i:03d}\n".encode() for i in range(4)]
        for index in [*range(100), 0]:
            expected.append(b'{"body":"' + placeholder + b'","code":"' + placeholder
                            + b'","request":' + str(index).encode() + b'}\n')
        replies = expected[:4] + [line.replace(placeholder, code)
                                   for line, code in zip(expected[4:], [*codes, codes[0]], strict=True)]

        def exchange_with(replies):
            steps = [("profile", PROFILE), ("credential", CREDENTIAL)]
            for index, (command, reply) in enumerate(zip(commands[:-1], replies, strict=True)):
                steps.extend((("command", command), ("output", reply)))
                if index == 2:
                    steps.extend((("prepare-observer", b""), ("activate", b"")))
            steps.append(("command", CLOSE_COMMAND))
            ports = Transcript(steps + closed_streams())
            received = []
            return ports, received

        ports, received = exchange_with(replies)
        report = ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
        self.assertEqual(report["status"], "PROCESS_PROTOCOL_PASS")
        self.assertEqual(report["commandsWritten"], 106)
        self.assertEqual(report["repliesMatched"], 105)
        self.assertEqual(received, codes)
        for index, changed in (
            (4, expected[4]),
            (4, replies[4].replace(codes[0], codes[1], 1)),
            (4, replies[4].replace(b'"request":0', b'"request":1')),
            (104, replies[-1].replace(codes[0], codes[1])),
        ):
            with self.subTest(index=index, changed=changed):
                wrong = list(replies)
                wrong[index] = changed
                ports, received = exchange_with(wrong)
                with self.assertRaises(ValueError):
                    ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
                self.assertEqual(ports.report["repliesMatched"], index)
                self.assertEqual(ports.report["status"], "UNKNOWN")

    def test_keyless_recorded_result_needs_no_command(self):
        reply = b"recorded\n"
        ports = Transcript([("profile", PROFILE), ("output", reply), *closed_streams()])
        report = ports.exchange(self.harness, [], [reply], phase="recovery", credential=None)
        self.assertEqual(report["status"], "PROCESS_PROTOCOL_PASS")
        self.assertEqual(report["repliesMatched"], 1)

    def test_offer_refusal_has_no_command_or_reply(self):
        marker = b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n"
        ports = Transcript([("profile", PROFILE), *closed_streams(marker)], exit_code=1)
        report = ports.exchange(self.harness, [], [], phase="offer-refusal", credential=b"")
        self.assertEqual(report["status"], "PUBLIC_PROFILE_REFUSAL_PROCESS_PASS")
        self.assertEqual(report["commandsWritten"], 0)
        self.assertEqual(report["repliesMatched"], 0)

    def test_manifest_preparation_binds_reviewed_sources_and_the_selected_scenario(self):
        scope = runpy.run_path(str(HARNESS))
        main, line, pin = (scope[key] for key in ("main", "canonical_line", "pin"))
        repo = HARNESS.resolve().parents[1]
        rows = [dict(path=scope["ACCEPTANCE_ENTRY"], **pin(b"reviewed runner"))]
        fixtures = {name: pin(b"fixture") for name in scope["CAPS"]}
        fixtures.update(credential=pin(b"x" * 32), providerTls=pin(b"declared TLS"))
        selection = dict(version=1, executionMode=scope["HANDOFF_REFUSAL_MODE"],
                         node=dict(path="/declared/node", **pin(b"runtime")), fixturePins=fixtures,
                         sourcePinsSha256=pin(line(rows))["sha256"], bootstrapMs=100, totalMs=5000)
        plan = Mock(return_value=rows)
        unopened = Mock(side_effect=AssertionError("manifest preparation opened a runtime input"))
        output = io.BytesIO()
        selected_sys = SimpleNamespace(platform="darwin", stdout=SimpleNamespace(buffer=output))

        def prepare(raw, digest):
            selected_sys.argv = ["runner", "--prepare-candidate-manifest", "--selection-sha256", digest]
            selected_sys.stdin = SimpleNamespace(buffer=io.BytesIO(raw))
            output.seek(0); output.truncate()
            main()

        with patch.dict(main.__globals__, {
            "sys": selected_sys, "source_pin_plan": plan, "binary_pin": unopened,
            "read_candidate_manifest": unopened, "bounded_stage": unopened, "save": unopened,
        }):
            raw = line(selection)
            prepare(raw, pin(raw)["sha256"])
            manifest = json.loads(output.getvalue())
            self.assertEqual(manifest["version"], 12)
            self.assertEqual(manifest["scenario"], "HANDOFF_PAYMENT_HASH_REFUSAL")
            self.assertEqual(manifest["repository"], str(repo))
            self.assertEqual(manifest["sourcePins"], rows)
            self.assertEqual(manifest["fixturePins"], fixtures)
            plan.assert_called_once_with(repo, scope["HANDOFF_REFUSAL_MODE"])

            for mode, (version, scenario) in scope["EXECUTION_MODES"].items():
                candidate = line({**selection, "executionMode": mode})
                prepare(candidate, pin(candidate)["sha256"])
                manifest = json.loads(output.getvalue())
                self.assertEqual(manifest["version"], version)
                self.assertEqual("scenario" in manifest, scenario is not None)
                self.assertEqual(manifest.get("scenario"), scenario)

            plan.reset_mock()
            duplicate = b'{"version":1,' + raw[1:]
            wrong_fixture = {**fixtures, "credential": pin(b"short")}
            for invalid, digest in (
                (raw, "0" * 64), (duplicate, pin(duplicate)["sha256"]),
                (line({**selection, "fixturePins": wrong_fixture}), None),
                (line({**selection, "executionMode": []}), None),
            ):
                with self.assertRaises(ValueError):
                    prepare(invalid, digest or pin(invalid)["sha256"])
                self.assertEqual(output.getvalue(), b"")
            plan.assert_not_called()

            plan.return_value = [dict(path=scope["ACCEPTANCE_ENTRY"], **pin(b"changed runner"))]
            with self.assertRaises(ValueError):
                prepare(raw, pin(raw)["sha256"])
            self.assertEqual(output.getvalue(), b"")
            unopened.assert_not_called()

    def test_execution_refuses_a_changed_manifest_before_runtime_or_fixture_admission(self):
        scope = runpy.run_path(str(HARNESS))
        main = scope["main"]
        scratch = Path("/declared/task")
        manifest_path = scratch / "manifest.private.json"
        digest = scope["pin"](b"reviewed manifest")["sha256"]
        argv = ["runner", scope["HANDOFF_REFUSAL_MODE"], str(manifest_path), "--manifest-sha256", digest]
        checked = Mock(return_value=b"changed manifest")
        unopened = Mock(side_effect=AssertionError("unreviewed manifest reached runtime admission"))
        uid = os.getuid()
        with (patch.dict(main.__globals__, {
            "sys": SimpleNamespace(platform="linux", argv=argv),
            "os": SimpleNamespace(getuid=lambda: uid, environ={"SPV_TASK_SCRATCH": str(scratch)}),
            "checked": checked, "binary_pin": unopened, "verify_sources": unopened, "bounded_stage": unopened,
        }), patch.object(Path, "is_dir", return_value=True), patch.object(Path, "stat",
                     return_value=SimpleNamespace(st_uid=uid, st_mode=0o700)), patch.object(Path, "mkdir") as mkdir):
            with self.assertRaises(ValueError):
                main()
        checked.assert_called_once_with(manifest_path, scope["MANIFEST_CAP"], True)
        mkdir.assert_not_called()
        unopened.assert_not_called()


    def test_reviewed_sources_include_the_runner_and_dependencies_outside_both_catalogs(self):
        scope = runpy.run_path(str(HARNESS))
        names = [scope[key] for key in (
            "ENTRY", "PROVIDER_ENTRY", "ACCEPTANCE_ENTRY", "PREFLIGHT", "CONTRACT", "LEDGER_CONTRACT",
            "BUDGET_CONTRACT", "SIGNER_CONTRACT", "LEDGER_PROBE", "PROVIDER_CONTRACT", "NEGATIVE_CONTRACT",
            "NEGATIVE_REPLY", "NEGATIVE_PROBE", "OFFER_REFUSAL_CONTRACT",
            "OBSERVER_PREPARATION", "OBSERVATION_PRODUCER",
        )]
        supplements = ["src/api-credit-module-source-guard.js", "src/api-credit-service-command.js"]
        names.extend(supplements)
        sources = {name: name.encode() for name in names}
        sources["package.json"] = b'{"type":"module"}'
        package_scope = "src/package.json"
        sources[package_scope] = b'{"type":"module"}'
        package_entry = "node_modules/example/index.cjs"
        sources[package_entry] = b"module.exports = {};"
        sources["node_modules/example/package.json"] = b'{"type":"commonjs"}'
        read_counts = {}
        stat_paths = []

        def select_catalog(catalog, selected):
            entry, admission = scope["CATALOG_PROFILES"][catalog]
            rows = [{"path": name, **scope["pin"](sources[name])} for name in [entry, *selected]]
            sources[catalog] = json.dumps({"version": 1, "rows": rows}).encode()
            catalog_pin = scope["pin"](sources[catalog])
            sources[admission] = (
                f"const CATALOG = '{catalog}';\n"
                f"const CATALOG_BYTES = {catalog_pin['bytes']}; // reviewed bytes\n"
                f"const CATALOG_SHA256 = '{catalog_pin['sha256']}';\n"
            ).encode()

        def source_pins():
            return [{"path": name, **scope["pin"](contents)} for name, contents in sources.items()]

        base_rows = ["package.json", package_entry, "node_modules/example/package.json"]
        for catalog in scope["CATALOG_PROFILES"]:
            select_catalog(catalog, [*base_rows, package_scope])

        def read_source(path, cap):
            name = str(path.relative_to("/repo"))
            read_counts[name] = read_counts.get(name, 0) + 1
            if name.endswith("-module-catalog.json"):
                self.assertEqual(cap, 262144)
            return sources[name]

        def stat_package_scope(path):
            relative = str(path.relative_to("/repo"))
            stat_paths.append(relative)
            if relative not in sources:
                raise FileNotFoundError
            return SimpleNamespace(st_mode=stat.S_IFREG)

        with patch.dict(scope["verify_sources"].__globals__, {"checked": read_source}), \
                patch.object(Path, "lstat", autospec=True, side_effect=stat_package_scope):
            pins = source_pins()
            scope["verify_sources"](Path("/repo"), pins)
            self.assertEqual(read_counts, dict.fromkeys(sources, 1))
            with self.assertRaises(ValueError):
                scope["verify_sources"](Path("/repo"), pins, service_loss=True)
            for key in ("SERVICE_LOSS_PROVIDER_ENTRY", "SERVICE_LOSS_DOWNSTREAM", "LOSS_RESPONSE_ADAPTER"):
                sources[scope[key]] = key.encode()
            scope["verify_sources"](Path("/repo"), source_pins(), service_loss=True)
            with self.assertRaises(ValueError):
                scope["verify_sources"](Path("/repo"), source_pins(), funding_loss=True)
            for key in ("FUNDING_LOSS_PROVIDER_ENTRY", "FUNDING_LOSS_DOWNSTREAM"):
                sources[scope[key]] = key.encode()
            scope["verify_sources"](Path("/repo"), source_pins(), funding_loss=True)
            for missing in (scope["ACCEPTANCE_ENTRY"], scope["OBSERVER_PREPARATION"], scope["OBSERVATION_PRODUCER"],
                            *supplements, package_entry):
                with self.subTest(missing=missing), self.assertRaises(ValueError):
                    scope["verify_sources"](Path("/repo"), [row for row in pins if row["path"] != missing])

            # The buyer's selection and the outer manifest still pin the
            # existing package scope after the provider drops it.
            provider_catalog = "src/issued-provider-module-catalog.json"
            select_catalog(provider_catalog, base_rows)
            with self.assertRaises(ValueError):
                scope["verify_sources"](Path("/repo"), source_pins())
            select_catalog(provider_catalog, [*base_rows, package_scope])

            for catalog, (_, admission) in scope["CATALOG_PROFILES"].items():
                original = sources[admission]
                catalog_pin = scope["pin"](sources[catalog])
                mismatches = {
                    "path": original.replace(catalog.encode(), b"src/unrelated.json"),
                    "bytes": original.replace(b"CATALOG_BYTES = ", b"CATALOG_BYTES = 9"),
                    "digest": original.replace(catalog_pin["sha256"].encode(), b"0" * 64),
                }
                for declaration, candidate in mismatches.items():
                    with self.subTest(admission=admission, declaration=declaration):
                        sources[admission] = candidate
                        with self.assertRaises(ValueError):
                            scope["verify_sources"](Path("/repo"), source_pins())
                sources[admission] = original

            # The handoff refusal uses the ordinary provider; only the
            # acknowledgement-loss mode uses both loss launchers.
            source_plan = scope["source_pin_plan"]
            modes = (
                ("--execute-candidate", False, False),
                (scope["HANDOFF_REFUSAL_MODE"], False, False),
                (scope["SERVICE_COMMIT_LOSS_MODE"], True, False),
                (scope["FUNDING_ACK_LOSS_MODE"], True, True),
            )
            for execution_mode, service_loss, funding_loss in modes:
                with self.subTest(execution_mode=execution_mode):
                    read_counts.clear()
                    stat_paths.clear()
                    rows = source_plan(Path("/repo"), execution_mode)
                    reviewed = {row["path"]: row for row in rows}
                    self.assertEqual(list(reviewed), sorted(reviewed))
                    self.assertEqual(scope["SERVICE_LOSS_PROVIDER_ENTRY"] in reviewed, service_loss)
                    self.assertEqual(scope["FUNDING_LOSS_PROVIDER_ENTRY"] in reviewed, funding_loss)
                    self.assertEqual(reviewed[package_entry]["sha256"], scope["pin"](sources[package_entry])["sha256"])
                    self.assertFalse(any(name.startswith("node_modules/") for name in (*read_counts, *stat_paths)))
                    self.assertTrue(set(reviewed).issuperset(read_counts))

            mode = scope["HANDOFF_REFUSAL_MODE"]
            original_source = sources[scope["ENTRY"]]
            sources[scope["ENTRY"]] += b"changed"
            with self.assertRaises(ValueError):
                source_plan(Path("/repo"), mode)
            sources[scope["ENTRY"]] = original_source
            original_package = sources[package_entry]
            sources[package_entry] += b"changed"
            select_catalog(provider_catalog, [*base_rows, package_scope])
            sources[package_entry] = original_package
            with self.assertRaises(ValueError):
                source_plan(Path("/repo"), mode)
            select_catalog(provider_catalog, [*base_rows, package_scope])
            with self.assertRaises(ValueError):
                source_plan(Path("/repo"), "--unrecognized")

if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(ExchangeTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print(json.dumps({"scope": "SIMULATED_TRANSCRIPT", "cases": result.testsRun,
                      "passed": result.wasSuccessful(), "nativeExecutions": 0}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
