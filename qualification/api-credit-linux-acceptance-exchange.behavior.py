"""Exercise the acceptance runner's exchange with a fixed in-memory transcript."""

from base64 import urlsafe_b64encode
from collections import deque
import contextlib
import errno
import hashlib
import io
import json
from pathlib import Path
import runpy
from selectors import EVENT_READ, EVENT_WRITE
import stat
import struct
import sys
import threading
from subprocess import TimeoutExpired
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


HARNESS = Path(__file__).with_name("api-credit-linux-acceptance.py")
package_bytes = runpy.run_path(str(HARNESS.with_name("package-scope.fixture.py")))["package_bytes"]
PROFILE = b"synthetic profile"
CREDENTIAL = b"synthetic input"
CLOSED = b"API_CREDIT_OPERATOR_CLOSED\n"
CLOSE_COMMAND = b'{"id":"close","input":{},"operation":"close","version":1}\n'
INITIAL_JOURNAL = json.dumps(dict(schemaVersion=1, revision=0, records={},
                                  checksum="33b3e5764dcf0856caaa4cdf90c780dc6603680ea993e187d76a0d21b921db7f"),
                             indent=2) + "\n"
SUBMIT_COMMAND = b'{"id":"submit","input":{},"operation":"submitFunding","version":1}\n'
FUNDING_WINDOW = dict(purchaseExpiresAtMs=1010000, issuedAtSeconds=1000, validUntilSeconds=1006,
                      maximumFutureSkewSeconds=2, maximumInitialAgeSeconds=3)


def live_window(entry):
    # Use the same patched time source as the entry under test.
    return entry.__globals__["LivePurchaseWindow"](FUNDING_WINDOW)


def elf_fixture(machine):
    # Only a header and zero-filled table. No executable instructions or process.
    header = b"\x7fELF\x02\x01\x01\x00" + bytes(8)
    fields = struct.pack("<HHIQQQIHHHHHH", 3, machine, 1, 4096, 64, 0, 0, 64, 56, 1, 0, 0, 0)
    return header + fields + bytes(56)


def receipt_frame(code, request_id, *, history=False):
    def encode(value):
        return json.dumps(value, sort_keys=True, separators=(",", ":"))

    body = dict(requestId=request_id, responseJson=encode(dict(ok=True, resultCode=code.decode())))
    if history:
        frame = dict(**body, cachedResult=dict(resultCode=code.decode()))
    else:
        frame = dict(result=dict(**body, resultCode=code.decode()))
    return (encode(frame) + "\n").encode()


def buyer_transcript_data(template):
    receipt = receipt_frame(template, "call.0")
    return {
        "commands": '{"note":"quoted \\"text\\" and caf\u00e9"}\n'.encode("utf-8") * 105 + CLOSE_COMMAND,
        "runReplies": b"{}\n" * 4 + receipt * 101,
        "recoveryReply": receipt_frame(template, "call.0", history=True),
    }


def service_refusal_fixture(scope, preflight):
    pin, encode = scope["pin"], scope["canonical_line"]
    kinds = ["FOREIGN_GRANT", "CHANGED_REQUEST_ID", "CHANGED_COST_CEILING"]
    cases = [dict(kind=k, requestPin=pin(b"request-" + k.encode()),
                  authorizationPin=pin(b"header-" + k.encode())) for k in kinds]
    inputs = dict(preflight["inputPins"])
    del inputs["offerRefusalProfile"]
    selection = dict(providerSelectionDigest=preflight["providerSelectionDigest"], inputPins=inputs, cases=cases)
    digest = pin(encode(selection)[:-1])["sha256"]
    preflight.update(negativeSelectionDigest=digest, negativeRequestKinds=kinds)
    return dict(version=6, status="SERVICE_NEGATIVE_REPLIES_MATCHED", selectionDigest=digest,
                negativeRequests=3, observations=[dict(case, statusCode=401, bodyPin=pin(b'{"error":"unauthorized"}'))
                                                  for case in cases],
                authority="NONE", mayDispatchFunding=False, additionalGrant=False, mayRetry=False,
                physicalRelease="NOT_ESTABLISHED", negativeServiceAcceptance="NOT_ESTABLISHED",
                changedOfferAcceptance="NOT_ESTABLISHED", differentPaymentIdentityAcceptance="NOT_ESTABLISHED",
                G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED")


def history_header(encode, grant, key, **changes):
    # Inert, deliberately invalid key and signature fields. No signing or verification.
    proof = dict(proofVersion=1, grantId=grant, requestId=key, maxCostUnits=1, publicKey=".", signature=".")
    proof.update(changes)
    return "ServiceCredit " + urlsafe_b64encode(encode(proof)[:-1]).rstrip(b"=").decode("ascii")


def history_fixture(scope, checkpoint=None, *, grant="selected.grant", identifiers=None):
    encode, marker = scope["canonical_line"], scope["EXECUTION_RECEIPT_TEMPLATE"].decode()
    selection = dict(selectedGrantId=grant, originalPayment=checkpoint or {})
    keys = [(identifiers or {}).get(i, f"call.{i}") for i in range(100)]
    calls = [dict(operation="submitService", input=dict(grantId=grant, requestId=key,
                  originalRequestJson=scope["service_request_text"](grant, key, 1),
                  authorizationHeader=history_header(encode, grant, key))) for key in keys]
    commands = [b"{}\n", b"{}\n", SUBMIT_COMMAND,
                encode(dict(version=1, id="four", operation="handoff", input=selection))]
    commands.extend(map(encode, [*calls, dict(calls[0], operation="replayService")]))
    original = dict(recoveryInspectionVersion=1, selection=selection, payerOptions={}, backendOptions={},
                    requestKey=dict(grantId=grant, requestId=keys[0]),
                    authorizationHeader=calls[0]["input"]["authorizationHeader"])
    reply = dict(**original["requestKey"], recordedResultInspectionVersion=1,
                 cachedResult=dict(statusCode=200, contentType="application/json", resultCode=marker),
                 responseJson=encode(dict(ok=True, resultCode=marker)).decode()[:-1], authority="NONE",
                 status="CLIENT_RECONCILIATION_REQUIRED", backendStatus="CACHED_SUCCESS", resultAvailable=True,
                 originalCheckpointPinsMatched=True, localReconciliationRequired=True, mayStartPayment=False,
                 maySignPayment=False, mayDispatchService=False, deliveryConfirmed=False,
                 serviceDelivery="NOT_ESTABLISHED", currentAuthority="NOT_ESTABLISHED",
                 sameProcessObservationOnly=True, snapshotAtomicAcrossStores=False,
                 source="LOCAL_RESPONSE_AND_BACKEND_CACHE")
    return {**buyer_transcript_data(scope["EXECUTION_RECEIPT_TEMPLATE"]),
            "commands": b"".join([*commands, CLOSE_COMMAND]),
            "recoveryProfile": encode(original)[:-1], "recoveryReply": encode(reply)}


def expected_history_line(encode, data):
    first = json.loads(data["recoveryProfile"])
    return encode(dict(recordedHistoryVersion=1, selection=first["selection"], payerOptions=first["payerOptions"],
                       backendOptions=first["backendOptions"], requests=[
                           dict(requestId=f"call.{i}", authorizationHeader=history_header(
                               encode, first["selection"]["selectedGrantId"], f"call.{i}"))
                           for i in range(100)]))


def timing_fixture_data(encode, budget_ms, window=FUNDING_WINDOW):
    authority = {name: window[name] for name in ("maximumInitialAgeSeconds", "maximumFutureSkewSeconds")}
    envelope = {"issuedAt": window["issuedAtSeconds"], "validUntil": window["validUntilSeconds"]}
    purchase = {"terms": {"expiresAt": window["purchaseExpiresAtMs"], "totalUnits": 125,
                          "requirement": {"amount": "12345678901234567890"}}}
    return {
        "runProfile": encode({"configuration": {"fundingOptions": {"deadlineMs": budget_ms}}, "limits": {},
                              "spendingFile": {"allowedRoot": "/owned/spending", "filePolicy": {
                                  "expectedDevice": "7", "reservedBytes": "8192", "maxDatabaseBytes": 65536}},
                              "purchaseExpectationJson": encode(purchase).decode().removesuffix("\n")}),
        "providerProfile": encode({"funding": {"authorityRecord": encode(authority).decode().removesuffix("\n")},
                                   "journal": {"maxFileBytes": 2777},
                                   "serviceStore": {"maxStateBytes": 1000}}),
        "observerPreparation": encode({"attestation": {"envelope": envelope}}),
    }


def declared_funding_record(transaction, expires_at):
    return dict(transactionId="zenontx:" + transaction, authorityProfileId="authority.fixture",
                authorityProfileVersion=1, authorityRecordDigest="sha256:" + "3" * 64,
                grantFundingCommitment="sha256:" + "a" * 64, expiresAt=expires_at)


def original_receipts():
    return [f"sha256:{i:064x}".encode() for i in range(1, 101)]


def measured_close(scope, codes):
    return scope["provider_close_reply"](len(codes), scope["pin"](
        scope["canonical_line"]([c.decode("ascii") for c in codes])[:-1])["sha256"])


def activation_fixture(scope):
    encode = scope["canonical_line"]
    tx = "7" * 64
    expires = FUNDING_WINDOW["purchaseExpiresAtMs"]
    command = dict(version=1, operation="ACTIVATE", id="acceptance-activate",
                   argument=dict(observerFileName="funding-observer-" + tx + ".sqlite", recordKey="sha256:" + "b" * 64))
    commands = [{}, dict(input=dict(expectedPins=dict(binding=dict(paymentHash=tx)))), {},
                dict(input=dict(selectedGrantId="grant_" + "c" * 64))]
    plan = scope["provider_plan"](dict(commands=b"".join(map(encode, commands)), providerActivation=encode(command)[:-1]))
    request = dict(unsignedFundingEvidence=declared_funding_record(tx, expires))
    observer = encode(dict(attestation=dict(request=request)))
    late = scope["LateFundingReply"](observer, plan["activationReply"], expires)
    # Fixed settlement vector for the original authority and transaction.
    result = dict(expiredFundingVersion=1, status="FUNDED_NO_NEW_GRANT", transactionHash=tx,
                  sourceSettlementId="settlement_bc43b70cfe4a412a00a0c11117d940c925c0cb5262b9982506578af14311dbcb",
                  fundingCommitment="sha256:" + "a" * 64, expiresAt=expires, eligibilityObservedAt=expires,
                  paymentAt=None, grantActivation="NOT_ENTERED_THIS_OPERATION", grantExistence="NOT_QUERIED",
                  deliveryLiability="RECONCILIATION_REQUIRED", serviceDelivery="NOT_ESTABLISHED",
                  compensation="NOT_ESTABLISHED", verification="SELECTED_ORIGINAL_VERIFIER",
                  mayStartPayment=False, maySignPayment=False, mayDispatchService=False,
                  mayActivateGrant=False, mayStartCompensation=False, authority="NONE")
    frame = dict(version=1, operation="ACTIVATE", id="acceptance-activate", outcome="RETURNED", result=result)
    return plan, late, frame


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


def live_file_sample(count=0):
    return dict(payer=(7, 42, 12, 0o600, 4096 + count, 100, 200),
                spending=(7, 43, 12, 0o600, 8192, 100, 200),
                service=(7, 44, 12, 0o600, 8192 + count, 100, 200),
                intake=(7, 45, 12, 0o600, 8192, 100, 200),
                observer=(7, 46, 12, 0o600, 8192, 100, 200))


class Transcript:
    def __init__(self, steps, exit_code=0):
        self.steps = deque(steps)
        self.exit_code = exit_code
        self.child_exit = None
        self.pipe_writers = {}
        self.open_fds = set()
        self.registered = {}
        self.files_created = 0
        self.files = {}
        self.report = None
        self.activations = 0
        self.observer_preparations = 0
        self.wait_usage = Mock(return_value=None)
        self.now = 0
        self.wall_ms = 1001000
        self.expected_bootstrap_ms = 100
        self.expire_at_ready = None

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
        assert bootstrap == str(self.expected_bootstrap_ms)
        assert set(map(int, descriptors.values())) == set(options["pass_fds"])
        if getattr(self, "journal", False):
            assert descriptors.pop("--journal-request-fd") == "12"
            assert descriptors.pop("--journal-reply-fd") == "13"
        if getattr(self, "spending", False):
            assert descriptors.pop("--spending-request-fd") == "12"
            assert descriptors.pop("--spending-reply-fd") == "13"
        flags = {
            "--profile-fd": "profile",
            "--initialize-journal-fd": "profile",
            "--recorded-history-fd": "profile",
            "--key-fd": "credential",
            "--tls-fd": "tls",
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

    def open_file(self, path):
        self.files_created += 1
        return capture_file(self.files, path.name)

    def register(self, fd, events, data=None):
        assert (fd, events) in self.channels.values()
        assert fd in self.open_fds or fd in (100, 101)
        assert fd not in self.registered
        self.registered[fd] = SimpleNamespace(fd=fd, events=events, data=data)

    def select(self, timeout):
        name, payload = self.steps[0]
        if name == "service-pause":
            fd, _ = self.channels["command"]
            assert fd not in self.registered and timeout > 0
            elapsed = min(timeout, payload - self.now)
            self.now += elapsed
            self.wall_ms += round(elapsed * 1000)
            if self.now >= payload:
                self.steps.popleft()
            return []
        fd, events = self.channels[name]
        key = self.registered[fd]
        assert key.events == events
        if name == self.expire_at_ready:
            self.now = 5
        return [(key, events)]

    def transfer(self, fd, event):
        name, payload = self.steps.popleft()
        assert self.channels[name] == (fd, event)
        return payload

    def delay_command_fragment(self, command, written, delayed, *, rewind_ms=0):
        if written:
            at = self.steps.index(("command", command))
            self.steps[at] = ("command", command[:written])
            self.steps.insert(at + 1, ("command", command[written:]))
        select = self.select

        def delayed_select(timeout):
            ready = select(timeout)
            # A timeout can end the pause with this command next in line.
            # Change the clock only once its descriptor is writable.
            if ready and self.steps[0] == ("command", command[written:]):
                self.now = delayed
                self.wall_ms -= rewind_ms
            return ready

        return patch.object(self, "select", side_effect=delayed_select)

    def write(self, fd, data):
        payload = self.transfer(fd, EVENT_WRITE)
        if payload is None:
            raise BrokenPipeError()
        assert bytes(data[:len(payload)]) == payload
        return len(payload)

    def read(self, fd, limit):
        payload = self.transfer(fd, EVENT_READ)
        assert len(payload) <= limit
        return payload

    def activate(self, window, pause_ms):
        assert window.terms == FUNDING_WINDOW and pause_ms in (0, 1050)
        assert self.steps.popleft() == ("activate", b"")
        self.activations += 1

    def prepare_observer(self):
        assert self.steps.popleft() == ("prepare-observer", b"")
        self.observer_preparations += 1

    def patched_ports(self, harness):
        write_json = harness.__globals__["write_json"]

        def capture_report(stream, report):
            write_json(stream, report)
            self.report = dict(report)

        os_port = SimpleNamespace(pipe=self.pipe, fstat=lambda fd: SimpleNamespace(st_mode=stat.S_IFIFO),
                                  close=self.open_fds.remove, set_blocking=lambda fd, value: None,
                                  write=self.write, read=self.read)
        selector = SimpleNamespace(register=self.register, unregister=self.registered.pop,
                                   get_map=lambda: self.registered, select=self.select,
                                   close=self.registered.clear)
        process = SimpleNamespace(Popen=self.spawn, DEVNULL=object(), PIPE=object(), TimeoutExpired=TimeoutExpired)
        return patch.dict(harness.__globals__, {
            "os": os_port, "selectors": SimpleNamespace(DefaultSelector=lambda: selector,
                                                        EVENT_READ=EVENT_READ, EVENT_WRITE=EVENT_WRITE),
            "subprocess": process,
            "time": SimpleNamespace(monotonic=lambda: self.now, time_ns=lambda: self.wall_ms * 1000000),
            "fresh_file": self.open_file, "write_json": capture_report,
            "waited_child_usage": self.wait_usage,
        })

    def exchange(self, harness, commands, expected, *, phase="run", credential=CREDENTIAL, activate=False, receipts=None,
                 prepare_observer=None, funding_budget_ms=125, profile=PROFILE, observe_service_files=None):
        peer = None
        if phase == "recovery":
            self.expected_bootstrap_ms = 2000
        if activate:
            peer = SimpleNamespace(activate=self.activate, require_running=lambda: None, watch=lambda _: None)
            if prepare_observer is None:
                prepare_observer = self.prepare_observer
        if receipts is not None and observe_service_files is None:
            observe_service_files = live_file_sample
        with self.patched_ports(harness):
            return harness("node", Path("."), getattr(self, "outdir", Path(".")), phase, profile, credential,
                           commands, expected, 2000 if phase == "recovery" else 100, 5, {}, peer, receipts, prepare_observer,
                           live_window(harness) if activate else None, funding_budget_ms if activate else None,
                           observe_service_files=observe_service_files)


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


def notification(wd, mask, name=b"", cookie=0):
    raw = name + bytes(16 - len(name) % 16) if name else b""
    return struct.pack("=iIII", wd, mask, cookie, len(raw)) + raw


class JournalQueue:
    """Fixed directory events. No kernel watch, process or file access."""

    def __init__(self):
        self.parents = {}
        self.blocks = deque()
        self.close = Mock()

    def open(self, stack):
        stack.callback(self.close)
        return self.watch, self.read

    def watch(self, directory):
        assert directory not in self.parents
        self.parents[directory] = len(self.parents) + 1
        return self.parents[directory]

    def emit(self, path, mask, suffix=""):
        self.blocks.append(notification(self.parents[path.parent], mask, (path.name + suffix).encode()))

    def cycle(self, path):
        self.emit(path, 0x100, "-journal")
        self.emit(path, 0x200, "-journal")

    @staticmethod
    def metadata(size, **changes):
        values = dict(st_dev=7, st_ino=61, st_uid=12, st_nlink=1, st_mode=stat.S_IFREG | 0o600,
                      st_size=size, st_ctime_ns=1, st_mtime_ns=2)
        return SimpleNamespace(**(values | changes))

    def read(self):
        if not self.blocks:
            raise BlockingIOError(errno.EAGAIN, "queue empty")
        return self.blocks.popleft()


class ExchangeTests(unittest.TestCase):
    @contextlib.contextmanager
    def observe_journals(self):
        api = runpy.run_path(str(HARNESS))
        queue = JournalQueue()
        paths = tuple(Path("/owned") / suffix for suffix in
                      ("funding/data", "spending/data", "provider/service", "provider/intake", "provider/obs/data"))
        parents = {path.parent: (7, i + 1) for i, path in enumerate(paths)}
        env = api["_open_journal_queue"].__globals__
        with contextlib.ExitStack() as stack, patch.dict(
                env, _open_journal_queue=queue.open, _directory_id=parents.__getitem__,
                os=SimpleNamespace(getuid=lambda: 12, fsencode=lambda name: name.encode()),
                optional_lstat=lambda _: None, check_reserved_siblings=Mock()):
            observer = api["_JournalEvents"](stack, paths, tuple(parents[path.parent] for path in paths))
            self.assertEqual(len(queue.parents), 4)
            yield observer, queue, paths
        queue.close.assert_called_once()

    def test_managed_journal_watch_uses_nonblocking_private_descriptor_and_owns_its_close(self):
        api = runpy.run_path(str(HARNESS))
        open_queue = api["_open_journal_queue"]
        for failure in ("none", "open", "inheritable", "blocking", "close"):
            with self.subTest(failure=failure):
                lib = SimpleNamespace(inotify_init1=Mock(return_value=-1 if failure == "open" else 17),
                                      inotify_add_watch=Mock(return_value=9))
                shim = SimpleNamespace(CDLL=Mock(return_value=lib), c_int=int, c_uint32=int, c_char_p=bytes)
                port = SimpleNamespace(O_NONBLOCK=8, O_CLOEXEC=16, close=Mock(), read=Mock(return_value=b"events"),
                                       get_inheritable=lambda _: failure == "inheritable",
                                       get_blocking=lambda _: failure == "blocking", fsencode=lambda p: bytes(p))
                if failure == "close":
                    port.close.side_effect = OSError("close failed")
                outcome = (contextlib.nullcontext() if failure == "none" else
                           self.assertRaises(OSError if failure == "close" else ValueError))
                with patch.dict(sys.modules, ctypes=shim), patch.dict(open_queue.__globals__, os=port,
                        sys=SimpleNamespace(platform="linux")), outcome, contextlib.ExitStack() as stack:
                    watch, read = open_queue(stack)
                    self.assertEqual(watch(Path("/owned")), 9)
                    self.assertEqual(read(), b"events")
                    port.read.assert_called_once_with(17, 65536)
                    lib.inotify_add_watch.assert_called_once_with(17, b"/owned", 0x03000fc0)
                lib.inotify_init1.assert_called_once_with(24)
                self.assertEqual(port.close.call_count, int(failure != "open"))

    def test_managed_journal_watch_binds_shared_parents_and_interleaved_rollback_names(self):
        with self.observe_journals() as (observer, queue, paths):
            roles = ("payer", "spending", "service", "intake", "observer")
            events = []
            for path, role in zip(paths, roles, strict=True):
                queue.emit(path, 0x100)
                observer.created(role)
                events.append([role, "database"])
            queue.emit(paths[0].with_name("data.nearby"), 0x100)
            queue.emit(paths[3].with_name("journal"), 0x40000100)
            for index in (0, 1, 2, 3, 4):
                queue.emit(paths[index], 0x100, "-journal")
                events.append([roles[index], "create"])
            for index in (3, 1, 0, 4, 2):
                queue.emit(paths[index], 0x200, "-journal")
                events.append([roles[index], "delete"])
            # A single kernel read can contain multiple complete records.
            queue.blocks = deque([b"".join(queue.blocks)])
            result = observer.finish()
            self.assertEqual(result["observedCycles"], dict.fromkeys(roles, 1))
            expected = "".join(json.dumps(item, separators=(",", ":")) + "\n" for item in events)
            self.assertEqual(result["eventOrderSha256"], hashlib.sha256(expected.encode()).hexdigest())

    def test_managed_journal_watch_samples_distinct_cycles_and_keeps_zero_separate_from_unseen(self):
        with self.observe_journals() as (observer, queue, paths):
            env = observer.sample.__globals__
            roles = env["DATABASE_ROLES"]
            for path, role in zip(paths, roles, strict=True):
                queue.emit(path, 0x100)
                observer.created(role)
            payer, spending, service, intake, other = paths
            queue.cycle(other)
            queue.cycle(intake)
            queue.emit(payer, 0x100, "-journal")
            queue.emit(spending, 0x100, "-journal")
            queue.emit(service, 0x100, "-journal")
            visible = {payer.with_name("data-journal"): queue.metadata(512),
                       spending.with_name("data-journal"): queue.metadata(0, st_ino=62),
                       service.with_name("service-journal"): None}
            capacity = env["_StoreCapacity"]({"filePolicy": dict(maxDatabaseBytes=65536, reservedBytes="0")})
            capacity.journals = observer
            done = Mock()
            done.wait.side_effect = [False, False, False, True]
            with patch.dict(env, optional_lstat=visible.__getitem__, spending_available_bytes=lambda _: capacity.required):
                self.assertTrue(capacity.waiting(done, "STORE_WAIT"))
                queue.emit(spending, 0x200, "-journal")
                queue.emit(service, 0x200, "-journal")
                visible[payer.with_name("data-journal")] = queue.metadata(4096)
                self.assertTrue(capacity.waiting(done, "REVISION_WAIT"))
                queue.emit(payer, 0x200, "-journal")
                queue.emit(payer, 0x100, "-journal")
                visible[payer.with_name("data-journal")] = queue.metadata(10, st_ino=63)
                self.assertTrue(capacity.waiting(done, "FOREGROUND"))
                self.assertFalse(capacity.waiting(done, "FOREGROUND"))
            queue.emit(payer, 0x200, "-journal")
            receipt = observer.finish()
            self.assertEqual(receipt["version"], 2)
            self.assertEqual(receipt["observedCycles"], dict(dict.fromkeys(roles, 1), payer=2))
            self.assertEqual(receipt["sizeSampling"]["passes"], 3)
            rows = receipt["sizeSampling"]["byRole"]
            self.assertEqual(rows["payer"], dict(samples=3, sampledCycles=2, maximumLogicalBytes="4096"))
            self.assertEqual(rows["spending"], dict(samples=1, sampledCycles=1, maximumLogicalBytes="0"))
            for role in ("service", "intake", "observer"):
                self.assertEqual(rows[role], dict(samples=0, sampledCycles=0, maximumLogicalBytes=None))

    def test_managed_journal_watch_discards_a_sample_if_the_name_turns_over_during_lstat(self):
        for reused in (False, True):
            with self.subTest(reused=reused), self.observe_journals() as (observer, queue, paths):
                payer = paths[0]
                queue.emit(payer, 0x100)
                observer.created("payer")
                queue.emit(payer, 0x100, "-journal")

                def read(path):
                    self.assertEqual(path, payer.with_name("data-journal"))
                    queue.emit(payer, 0x200, "-journal")
                    if reused:
                        queue.emit(payer, 0x100, "-journal")
                    return queue.metadata(9000)

                with patch.dict(observer.sample.__globals__, optional_lstat=read):
                    observer.sample()
                self.assertEqual(observer.cycles["payer"], 1)
                self.assertEqual(observer.sizes["payer"]["samples"], 0)
                if reused:
                    with patch.dict(observer.sample.__globals__, optional_lstat=lambda _: queue.metadata(20)):
                        observer.sample()
                    self.assertEqual(observer.sizes["payer"]["maximumLogicalBytes"], 20)

    def test_managed_journal_watch_refuses_invalid_metadata_or_unreported_replacement(self):
        for change in (dict(st_mode=stat.S_IFLNK | 0o600), dict(st_mode=stat.S_IFREG | 0o644),
                       dict(st_uid=13), dict(st_nlink=2), dict(st_dev=8), dict(st_ino=99), dict(st_size=-1)):
            with self.subTest(change=change), self.observe_journals() as (observer, queue, paths):
                queue.emit(paths[0], 0x100)
                observer.created("payer")
                queue.emit(paths[0], 0x100, "-journal")
                read = Mock(side_effect=[queue.metadata(0), queue.metadata(1, **change)])
                with patch.dict(observer.sample.__globals__, optional_lstat=read):
                    observer.sample()
                    with self.assertRaises(ValueError):
                        observer.sample()
                self.assertEqual(observer.sizes["payer"]["samples"], 1)

    def test_managed_journal_watch_refuses_parent_drift_or_watch_loss_mid_sample(self):
        for fault in ("directory", "watch"):
            with self.subTest(fault=fault), self.observe_journals() as (observer, queue, paths):
                queue.emit(paths[0], 0x100)
                observer.created("payer")
                queue.emit(paths[0], 0x100, "-journal")

                def read(_):
                    if fault == "watch":
                        queue.blocks.append(notification(1, 0x8000))
                    return queue.metadata(42)

                directory = Mock(side_effect=[(7, 1), (7, 2 if fault == "directory" else 1)])
                with patch.dict(observer.sample.__globals__, optional_lstat=read, _directory_id=directory):
                    with self.assertRaises(ValueError):
                        observer.sample()
                self.assertEqual(observer.sizes["payer"]["samples"], 0)

    def test_managed_journal_watch_requires_one_owner_creation_before_writer_access(self):
        for fault in ("absent", "different-parent", "duplicate", "early-journal", "remove", "directory"):
            with self.subTest(fault=fault), self.observe_journals() as (observer, queue, paths):
                if fault != "absent":
                    queue.emit(paths[int(fault == "different-parent")], 0x40000100 if fault == "directory" else 0x100)
                if fault in ("duplicate", "remove"):
                    queue.emit(paths[0], 0x100 if fault == "duplicate" else 0x200)
                if fault == "early-journal":
                    queue.cycle(paths[0])
                with self.assertRaises(ValueError):
                    observer.created("payer")

    def test_managed_journal_watch_rejects_malformed_or_unattributable_records(self):
        valid = notification(1, 0x100, b"data")
        for raw in (b"", valid[:12], valid[:-1], valid + b"x", valid[:-1] + b"x",
                    valid[:16] + b"a"*16, notification(1, 0x100, b"a/b"), notification(1, 0x100, b"a"*256),
                    notification(42, 0x100, b"data"), notification(1, 0x100, b"data", 2),
                    notification(1, 0x2, b"other"), notification(1, 0x100, b"data-shm")):
            with self.subTest(size=len(raw)), self.observe_journals() as (observer, queue, _):
                queue.blocks.append(raw)
                with self.assertRaises(ValueError):
                    observer.created("payer")

    def test_managed_journal_watch_rejects_lost_watches_limits_and_unexpected_read_errors(self):
        for mask in (0x400, 0x800, 0x2000, 0x8000):
            with self.subTest(mask=mask), self.observe_journals() as (observer, queue, _):
                queue.blocks.append(notification(1, mask))
                with self.assertRaisesRegex(ValueError, "MANAGED_SQLITE_WATCH_LOST"):
                    observer.created("payer")
        with self.observe_journals() as (observer, queue, paths):
            observer.remaining = 1
            queue.emit(paths[0], 0x100)
            queue.emit(paths[1], 0x100)
            with self.assertRaisesRegex(ValueError, "MANAGED_SQLITE_EVENT_LIMIT"):
                observer.created("payer")
        with self.observe_journals() as (observer, queue, paths):
            queue.emit(paths[0], 0x100)
            observer.read = Mock(side_effect=[queue.read(), BlockingIOError(errno.EINPROGRESS, "unexpected")])
            with self.assertRaises(ValueError):
                observer.created("payer")

    def test_managed_journal_watch_rejects_unpaired_and_replaced_entries(self):
        for sequence in ((0x200,), (0x100, 0x100), (0x100, 0x200, 0x200), (0x40,), (0x80,), (0x40000100,)):
            with self.subTest(sequence=sequence), self.observe_journals() as (observer, queue, paths):
                queue.emit(paths[0], 0x100)
                observer.created("payer")
                for mask in sequence:
                    queue.emit(paths[0], mask, "-journal")
                queue.emit(paths[1], 0x100)
                with self.assertRaises(ValueError):
                    observer.created("spending")

    def test_selected_recovery_paths_bind_the_fresh_files_and_reserve_their_sidecar_names(self):
        select = runpy.run_path(str(HARNESS))["fixture_paths"]
        scratch = Path("/owned")
        store_root = scratch / "stores"
        spending_root = scratch / "spending"
        spending = str(spending_root / "spending.sqlite")
        payer, service, intake = (str(store_root / name) for name in
                                  ("payer.sqlite", "service.sqlite", "intake.sqlite"))
        observer = store_root / "observers"
        observer_name = "funding-observer-" + "a" * 64 + ".sqlite"
        activation = {"argument": {"observerFileName": observer_name}}
        private_directory = SimpleNamespace(st_mode=stat.S_IFDIR | 0o700,
                                            st_uid=select.__globals__["os"].getuid(), st_dev=7)
        provider = {"serviceStore": {"databasePath": service, "allowedRoot": str(store_root)},
                    "intakeStore": {"databasePath": intake, "allowedRoot": str(store_root)},
                    "funding": {"observerRoot": str(observer)},
                    "journal": {"directory": str(store_root / "journal"), "allowedRoot": str(store_root)}}
        run = {"configuration": {"storeOptions": {"databasePath": payer, "allowedRoot": str(store_root)}},
               "spendingFile": {"storageProfile": {"databasePath": spending}, "allowedRoot": str(spending_root),
                                "filePolicy": {"expectedDevice": "7", "reservedBytes": "0", "maxDatabaseBytes": 65536}}}
        signer = {**run["spendingFile"], "filePolicy": dict(reversed(run["spendingFile"]["filePolicy"].items()))}
        recovery = {"payerOptions": {"databasePath": payer, "allowedRoot": str(store_root)},
                    "backendOptions": {"databasePath": service}}
        existing = {path: private_directory for path in (Path("/"), scratch, store_root, spending_root, observer)}
        children = {}

        def lstat(path):
            if path not in existing:
                raise FileNotFoundError(path)
            return existing[path]

        def fixture():
            return {name: json.dumps(profile).encode() for name, profile in (
                ("runProfile", run), ("providerProfile", provider), ("recoveryProfile", recovery),
                ("providerActivation", activation),
                ("signerProfile", {"spendingFile": signer}),
                ("providerJournalProfile", {"journal": provider["journal"], "expectedDevice": "7"}),
            )}

        with patch.object(Path, "lstat", autospec=True, side_effect=lstat), \
                patch.object(Path, "iterdir", autospec=True, side_effect=lambda path: iter(children.get(path, ()))):
            expected = tuple(map(Path, (payer, spending, service, intake, observer / observer_name)))
            self.assertEqual(select(scratch, fixture()), expected)
            for name in ("runProfile", "signerProfile", "providerJournalProfile"):
                ambiguous = fixture()
                ambiguous[name] = ambiguous[name].replace(b'"expectedDevice":', b'"expectedDevice":"8","expectedDevice":')
                with self.subTest(duplicate=name), self.assertRaises(ValueError):
                    select(scratch, ambiguous)
            for key, other in (("expectedDevice", "8"), ("reservedBytes", "1"), ("maxDatabaseBytes", 69632),
                               ("maxDatabaseBytes", 65536.0), ("extra", True)):
                with self.subTest(policy=key, value=other), patch.dict(signer["filePolicy"], {key: other}), \
                        self.assertRaises(ValueError):
                    select(scratch, fixture())
            with patch.dict(signer["filePolicy"], {"reservedBytes": "8192"}), \
                    patch.dict(run["spendingFile"]["filePolicy"], {"maxDatabaseBytes": 69632}), \
                    self.assertRaises(ValueError):
                # Both policies project the same total but select different limits.
                select(scratch, fixture())
            for name in ("other.sqlite", "../" + observer_name, observer_name + "-journal", observer_name.upper()):
                with self.subTest(name=name), patch.dict(activation["argument"], observerFileName=name), self.assertRaises(ValueError):
                    select(scratch, fixture())
            for owner in (payer, intake):
                children[store_root] = (Path(owner + "-history"),)
                with self.subTest(owner=owner), self.assertRaises(ValueError):
                    select(scratch, fixture())
                children[store_root] = (Path(owner + ".nearby"),)
                self.assertEqual(select(scratch, fixture()), expected)
                del children[store_root]
                with patch.dict(provider["journal"], directory=owner + "-data"), self.assertRaises(ValueError):
                    select(scratch, fixture())
            with patch.dict(provider["intakeStore"], databasePath=payer + "-pending"), self.assertRaises(ValueError):
                select(scratch, fixture())
            with patch.dict(provider["intakeStore"], allowedRoot=str(observer)):
                for name in (observer_name, observer_name + "-other", "funding", "funding-observer"):
                    with self.subTest(name=name), patch.dict(provider["intakeStore"], databasePath=str(observer / name)), \
                            self.assertRaises(ValueError):
                        select(scratch, fixture())
                with patch.dict(provider["intakeStore"], databasePath=str(observer / "intake.sqlite")):
                    self.assertEqual(select(scratch, fixture())[-1], observer / observer_name)
            del existing[spending_root]
            with self.assertRaises(ValueError):
                select(scratch, fixture())
            for attributes in ({"st_mode": stat.S_IFDIR | 0o750}, {"st_uid": private_directory.st_uid + 1}, {"st_dev": 8}):
                existing[spending_root] = SimpleNamespace(**{**vars(private_directory), **attributes})
                with self.subTest(attributes=attributes), self.assertRaises(ValueError):
                    select(scratch, fixture())
            existing[spending_root] = private_directory
            children[spending_root] = (spending_root / "other-file",)
            with self.assertRaises(ValueError):
                select(scratch, fixture())
            del children[spending_root]
            original_journal = provider["journal"]
            provider["journal"] = {"directory": str(spending_root / "journal"), "allowedRoot": str(spending_root)}
            with self.assertRaises(ValueError):
                select(scratch, fixture())
            provider["journal"] = original_journal
            for candidate in (service, service + "-journal"):
                provider["journal"] = {**original_journal, "directory": candidate}
                with self.subTest(candidate=candidate), self.assertRaises(ValueError):
                    select(scratch, fixture())
            provider["journal"] = original_journal
            recovery["payerOptions"]["allowedRoot"] = str(spending_root)
            with self.assertRaises(ValueError):
                select(scratch, fixture())
            recovery["payerOptions"]["allowedRoot"] = str(store_root)
            recovery["backendOptions"]["databasePath"] = str(scratch / "other.sqlite")
            with self.assertRaises(ValueError):
                select(scratch, fixture())
            recovery["backendOptions"]["databasePath"] = service
            for suffix in ("-journal", "-wal", "-shm"):
                sidecar = Path(intake + suffix)
                existing[sidecar] = SimpleNamespace(st_mode=stat.S_IFLNK | 0o777)
                with self.subTest(suffix=suffix), self.assertRaises(ValueError):
                    select(scratch, fixture())
                del existing[sidecar]
            provider["intakeStore"]["databasePath"] = service + "-journal"
            with self.assertRaises(ValueError):
                select(scratch, fixture())

    def test_recovery_file_observations_check_database_and_journal_identity_without_opening(self):
        observe = runpy.run_path(str(HARNESS))["recovery_file_identities"]
        os_port = observe.__globals__["os"]
        scratch = Path("/owned")
        paths = tuple(scratch / name for name in ("payer", "spending", "service", "intake", "observer"))
        directory = SimpleNamespace(st_mode=stat.S_IFDIR | 0o700)
        files = {path: SimpleNamespace(st_mode=stat.S_IFREG | 0o600, st_uid=os_port.getuid(), st_nlink=1,
                                       st_dev=1, st_ino=index, st_mtime_ns=100, st_ctime_ns=200, st_size=4096)
                 for index, path in enumerate(paths, 10)}
        journal = paths[0].with_name(paths[0].name + "-journal")

        def lstat(path):
            if path in (scratch, scratch.parent):
                return directory
            if path not in files:
                raise FileNotFoundError(path)
            return files[path]

        with patch.object(Path, "lstat", autospec=True, side_effect=lstat), \
                patch.object(Path, "iterdir", autospec=True, side_effect=lambda path: iter(files)), \
                patch.object(os_port, "open") as opened:
            baseline = observe(paths)
            self.assertEqual(observe(paths), baseline)
            with self.assertRaises(ValueError):
                observe(paths[:-1])
            for database in (paths[0], paths[3], paths[4]):
                reserved = database.with_name(database.name + "-backup")
                with self.subTest(database=database), patch.dict(files, {reserved: directory}), self.assertRaises(ValueError):
                    observe(paths)
            for path in paths:
                with self.subTest(path=path), patch.object(files[path], "st_ino", 99):
                    self.assertNotEqual(observe(paths), baseline)
            files[journal] = SimpleNamespace(**vars(files[paths[0]]))
            files[journal].st_ino = 50
            with_journal = observe(paths)
            self.assertNotEqual(with_journal, baseline)
            self.assertEqual(observe(paths), with_journal)
            sizes = observe.__globals__["recovery_file_bytes"]
            self.assertEqual(sizes(with_journal)["payer"], dict(database="4096", rollbackJournal="4096"))
            self.assertEqual(sizes(baseline)["payer"], dict(database="4096", rollbackJournal=None))
            with patch.object(files[journal], "st_size", 0):
                self.assertEqual(sizes(observe(paths))["payer"]["rollbackJournal"], "0")
            with patch.object(files[journal], "st_ctime_ns", 300):
                self.assertNotEqual(observe(paths), with_journal)
            for field, bad in (("st_ino", 10), ("st_dev", 2), ("st_nlink", 2), ("st_mode", stat.S_IFLNK | 0o777)):
                with self.subTest(field=field), patch.object(files[journal], field, bad), self.assertRaises(ValueError):
                    observe(paths)
            for suffix in ("-wal", "-shm"):
                sidecar = paths[1].with_name(paths[1].name + suffix)
                files[sidecar] = files[journal]
                with self.subTest(suffix=suffix), self.assertRaises(ValueError):
                    observe(paths)
                del files[sidecar]
            del files[journal]
            self.assertEqual(observe(paths), baseline)
            with patch.object(directory, "st_mode", stat.S_IFLNK | 0o777), self.assertRaises(ValueError):
                observe(paths)
            opened.assert_not_called()

    def test_runtime_file_pin_requires_the_selected_linux_executable_format(self):
        scope = runpy.run_path(str(HARNESS))
        binary_pin = scope["binary_pin"]
        source = Path("/selected/node")
        data = elf_fixture(62)
        current = data
        metadata = SimpleNamespace(st_mode=stat.S_IFREG | 0o700, st_size=len(data),
                                   st_uid=12, st_nlink=1, st_ino=3, st_dev=4, st_mtime_ns=5)
        host = SimpleNamespace(machine="x86_64")
        platform = SimpleNamespace(platform="darwin")
        open_file = Mock(return_value=99)

        class RuntimeFile(io.BytesIO):
            def fileno(self):
                return 99

        with patch.dict(binary_pin.__globals__, {"sys": platform,
                "os": SimpleNamespace(getuid=lambda: 12, uname=lambda: host, open=open_file,
                                      fstat=lambda fd: metadata, fdopen=lambda *args: RuntimeFile(current),
                                      O_RDONLY=0, O_NOFOLLOW=1, O_NONBLOCK=2)}), patch.object(Path, "lstat", return_value=metadata):
            self.assertEqual(binary_pin(source), scope["pin"](data))
            open_file.assert_called_once_with(source, 3)
            current = elf_fixture(183)
            self.assertEqual(binary_pin(source), scope["pin"](current))
            platform.platform = "linux"
            host.machine = "aarch64"
            self.assertEqual(binary_pin(source), scope["pin"](current))
            current = data
            with self.assertRaises(ValueError):
                binary_pin(source)
            host.machine = "x86_64"
            self.assertEqual(binary_pin(source), scope["pin"](data))
            current = data + bytes(65537)
            metadata.st_size = len(current)
            self.assertEqual(binary_pin(source), scope["pin"](current))
            current, metadata.st_size = data, len(data)
            host.machine = "unknown"
            with self.assertRaises(ValueError):
                binary_pin(source)
            current = elf_fixture(21)
            host.machine = "ppc64le"
            for system in ("linux", "darwin"):
                platform.platform = system
                with self.subTest(platform=system), self.assertRaises(ValueError):
                    binary_pin(source)
            platform.platform = "linux"
            host.machine = "x86_64"
            for wrong in (b"\xcf\xfa\xed\xfe" + data[4:], data[:64], data[:-1], data[:7] + b"\x09" + data[8:]):
                current = wrong
                metadata.st_size = len(wrong)
                with self.subTest(size=len(wrong), format=wrong[:8]), self.assertRaises(ValueError):
                    binary_pin(source)
            current, metadata.st_size = data, len(data)
            metadata.st_mode = stat.S_IFREG | 0o600
            open_file.reset_mock()
            with self.assertRaises(ValueError):
                binary_pin(source)
            open_file.assert_not_called()

    def test_cli_refusal_reports_the_last_stage_without_exception_details(self):
        scope = runpy.run_path(str(HARNESS))
        cli = scope["cli"]
        scratch = Path("/owned")
        runtime = {"bytes": 64, "sha256": "a" * 64}
        manifest = {"node": {"path": "/selected/node", **runtime},
                    "repository": str(HARNESS.resolve().parents[1]), "sourcePins": [], "fixturePins": {}}
        args = ["runner", "--check-candidate", str(scratch / "manifest.private.json"),
                "--manifest-sha256", "b" * 64]
        for operation, expected in (
            (None, "ARGUMENTS"),
            ("source_pin_plan", "SOURCE_PLAN"),
            ("read_manifest", "MANIFEST"),
            ("binary_pin", "RUNTIME_PIN"),
            ("verify_sources", "SOURCE_PINS"),
            ("read_fixture_inputs", "FIXTURE_FILES"),
        ):
            with self.subTest(stage=expected):
                selected_args = ["runner", "--source-pin-plan"] if operation == "source_pin_plan" else args
                if operation is None:
                    selected_args = ["runner", "--unknown"]
                stderr = io.StringIO()
                ports = {
                    "sys": SimpleNamespace(argv=selected_args, platform="linux", stderr=stderr),
                    "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(scratch)}),
                    "read_manifest": Mock(return_value=(manifest, {})),
                    "optional_lstat": Mock(return_value=None),
                    "binary_pin": Mock(return_value=runtime),
                    "verify_sources": Mock(),
                    "bounded_stage": Mock(),
                }
                if operation is not None:
                    ports[operation] = Mock(side_effect=RuntimeError("/private/value"))
                with patch.dict(cli.__globals__, ports):
                    self.assertEqual(cli(), 1)
                self.assertEqual(stderr.getvalue(), f"API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN\nstage={expected}\n")
                ports["bounded_stage"].assert_not_called()

    def test_candidate_cli_identifies_the_first_bad_package_or_fixture_before_output(self):
        scope = runpy.run_path(str(HARNESS))
        cli, pin = scope["cli"], scope["pin"]
        repo = HARNESS.resolve().parents[1]
        runtime = pin(b"runtime")
        fixture_pins = {key: pin(b"x") for key in scope["CAPS"]}
        sizes = {scope["FILES"][key]: low for key, (low, _) in scope["PRIVATE_FIXTURE_SIZES"].items()}
        sizes["rpc-fixture.json"] = 1
        fixture_pins.update({key: pin(bytes(low)) for key, (low, _) in scope["PRIVATE_FIXTURE_SIZES"].items()})
        rows = [dict(path=name, **pin(b"x")) for name in ("node_modules/a", "b", "node_modules/c")]
        manifest = dict(repository=str(repo), node=dict(path="/selected/node", **runtime),
                        sourcePins=rows, fixturePins=fixture_pins)
        for mode in ("--check-candidate", "--execute-candidate"):
            for expected, failure in (("PACKAGE_002_MISSING", FileNotFoundError("/private/value")),
                                      ("PACKAGE_002_DIGEST", b"z"), ("FIXTURE_COMMANDS_READ", OSError("/private/value")),
                                      ("FIXTURE_COMMANDS_SIZE", b"xx"), ("FIXTURE_COMMANDS_DIGEST", b"z")):
                stderr, stdout = io.StringIO(), io.StringIO()
                argv = ["runner", mode, "/owned/manifest.private.json", "--manifest-sha256", "b" * 64]
                forbidden = Mock(side_effect=AssertionError("unexpected output or launch"))
                package = expected.startswith("PACKAGE_")
                read = Mock(side_effect=[b"x", b"x", failure] if package else [b"x", failure])
                ports = dict(sys=SimpleNamespace(argv=argv, platform="linux", stderr=stderr),
                             os=SimpleNamespace(environ={"SPV_TASK_SCRATCH": "/owned"}),
                             read_manifest=Mock(return_value=(manifest, {})), binary_pin=Mock(return_value=runtime),
                             optional_lstat=Mock(return_value=None), checked=read,
                             checked_stat=lambda path, *_: SimpleNamespace(st_size=sizes[path.name], st_mode=0o600),
                             bounded_stage=forbidden, save=forbidden, fixture_paths=forbidden)
                if not package:
                    ports["verify_sources"] = Mock()
                with self.subTest(mode=mode, stage=expected), patch.dict(cli.__globals__, ports), \
                        patch.object(Path, "mkdir", forbidden), contextlib.redirect_stdout(stdout):
                    self.assertEqual(cli(), 1)
                    self.assertEqual(stderr.getvalue(), f"API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN\nstage={expected}\n")
                    self.assertEqual(stdout.getvalue(), "")
                    self.assertEqual(read.call_count, 3 if package else 2)
                    self.assertEqual(read.call_args.args[0], repo / "node_modules/c" if package else Path("/owned/run-commands.jsonl"))
                    forbidden.assert_not_called()

    def test_manifest_digest_precedes_source_fixture_and_process_admission(self):
        main = runpy.run_path(str(HARNESS))["main"]
        read = Mock(return_value=b'{"version":11}\n')
        check_runtime, check_sources, check_fixtures, launch = (Mock() for _ in range(4))
        argv = ["runner", "--execute-candidate", "/owned/manifest.private.json"]
        with patch.dict(main.__globals__, {
                "sys": SimpleNamespace(argv=argv, platform="linux"),
                "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": "/owned"}, getuid=lambda: 12),
                "checked": read, "binary_pin": check_runtime, "verify_sources": check_sources,
                "read_fixture_inputs": check_fixtures, "bounded_stage": launch,
        }), patch.object(Path, "is_dir", return_value=True), \
                patch.object(Path, "stat", return_value=SimpleNamespace(st_uid=12, st_mode=0o700)):
            with self.assertRaises(ValueError):
                main()
            read.assert_not_called()
            argv += ["--manifest-sha256", "0" * 64]
            with self.assertRaises(ValueError):
                main()
            read.assert_called_once_with(Path("/owned/manifest.private.json"), 262144, True)
            for operation in (check_runtime, check_sources, check_fixtures, launch):
                operation.assert_not_called()

    def test_existing_output_refuses_checks_and_execution_before_runtime_reads(self):
        scope = runpy.run_path(str(HARNESS))
        cli = scope["cli"]
        scratch = Path("/owned")
        outdir = scratch / "linux-cli-acceptance"
        runtime = {"bytes": 64, "sha256": "a" * 64}
        manifest = {"node": {"path": "/selected/node", **runtime}, "sourcePins": [],
                    "repository": str(HARNESS.resolve().parents[1]), "fixturePins": {}}
        args = ["runner", "--check-candidate", str(scratch / "manifest.private.json"),
                "--manifest-sha256", "a" * 64]
        stderr = io.StringIO()
        ports = {
            "sys": SimpleNamespace(argv=args, platform="linux", stderr=stderr),
            "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(scratch)}),
            "read_manifest": Mock(return_value=(manifest, {})),
            "binary_pin": Mock(return_value=runtime), "verify_sources": Mock(),
            "read_fixture_inputs": Mock(), "save": Mock(), "bounded_stage": Mock(),
        }
        with patch.dict(cli.__globals__, ports), patch.object(Path, "mkdir") as mkdir, \
                patch.object(Path, "lstat", autospec=True) as lstat:
            for mode in ("--check-candidate", "--execute-candidate"):
                args[1] = mode
                for kind in (stat.S_IFDIR, stat.S_IFREG, stat.S_IFLNK, stat.S_IFIFO, None):
                    with self.subTest(mode=mode, file_kind=kind):
                        stderr.seek(0); stderr.truncate()
                        lstat.reset_mock()
                        lstat.side_effect = PermissionError("private path") if kind is None else None
                        lstat.return_value = SimpleNamespace(st_mode=kind)
                        self.assertEqual(cli(), 1)
                        self.assertEqual(stderr.getvalue(), "API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN\nstage=OUTPUT_RESERVATION\n")
                        lstat.assert_called_once_with(outdir)
            for name in ("binary_pin", "verify_sources", "read_fixture_inputs", "save", "bounded_stage"):
                ports[name].assert_not_called()
            mkdir.assert_not_called()

    def host_example(self, *, error=None, change=None, platform="linux", device=7, replacement=False,
                     occupied=False, mode=0o700, room=10737618944, machine=62, wrong_digest=False, space_error=None):
        scope = runpy.run_path(str(HARNESS))
        cli = scope["cli"]
        selection = dict(version=1, nodePath="/runtime/node", spendingRoot="/task/spending",
                         journalRoot="/task/journal", reservedBytes="4096", maxDatabaseBytes=65536)
        raw = scope["canonical_line"]({**selection, **(change or {})})
        digest = scope["pin"](raw)["sha256"]
        argv = ["runner", "--prepare-host-inputs", "--selection-sha256", "0" * 64 if wrong_digest else digest]
        output, diagnostic = io.BytesIO(), io.StringIO()
        system = SimpleNamespace(argv=argv, platform=platform, stdin=SimpleNamespace(buffer=io.BytesIO(raw)),
                                 stdout=SimpleNamespace(buffer=output), stderr=diagnostic)
        data = elf_fixture(machine)
        runtime = SimpleNamespace(st_mode=stat.S_IFREG | 0o700, st_uid=12, st_nlink=1, st_size=len(data),
                                  st_dev=3, st_ino=4, st_mtime_ns=5)
        stream = io.BytesIO(data)
        stream.fileno = lambda: 99
        space = SimpleNamespace(f_bavail=room, f_frsize=1, f_bsize=2)
        port = SimpleNamespace(environ={"SPV_TASK_SCRATCH": "/task"}, getuid=lambda: 12,
                               uname=lambda: SimpleNamespace(machine="x86_64"),
                               statvfs=Mock(return_value=space, side_effect=space_error),
                               open=Mock(return_value=99), fdopen=lambda *_: stream, fstat=lambda _: runtime,
                               O_RDONLY=0, O_NOFOLLOW=1, O_NONBLOCK=2)

        def metadata(path):
            if path == Path("/runtime/node"):
                return runtime
            if path == Path("/task/journal"):
                return SimpleNamespace(st_mode=stat.S_IFDIR | 0o700, st_uid=12, st_dev=device,
                                       st_ino=6 if replacement and stream.closed else 5)
            return SimpleNamespace(st_mode=stat.S_IFDIR | (mode if path == Path("/task/spending") else 0o700),
                                   st_uid=12, st_dev=7, st_ino=2 if path == Path("/task/spending") else 1)

        with (patch.dict(cli.__globals__, {"sys": system, "os": port, "subprocess": SimpleNamespace()}),
              patch.object(Path, "lstat", metadata),
              patch.object(Path, "iterdir", side_effect=lambda: iter([1] if occupied else []))):
            code = cli()
        if error:
            self.assertEqual(code, 1)
            self.assertEqual(output.getvalue(), b"")
            expected = "API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN\nstage=" + error + "\n"
            if error == "SPENDING_CAPACITY":
                expected += (f"spending-available-bytes={room} spending-required-bytes=10737618944 "
                             f"spending-shortfall-bytes={10737618944 - room}\n")
            self.assertEqual(diagnostic.getvalue(), expected)
            if error in ("SPENDING_CAPACITY", "SPENDING_SPACE_READ", "HOST_IDENTITY"):
                port.statvfs.assert_called_once_with(Path("/task/spending"))
            if error in ("HOST_SELECTION", "HOST_DIRECTORIES", "HOST_DEVICE"):
                port.open.assert_not_called()
            return
        self.assertEqual((code, diagnostic.getvalue()), (0, ""))
        port.open.assert_called_once_with(Path("/runtime/node"), 3)
        port.statvfs.assert_called_once_with(Path("/task/spending"))
        expected = dict(version=1, status="HOST_INPUTS_PREPARED", selectionSha256=digest,
                        runtimeBinaryPin=scope["pin"](data), applicationProgramsExecuted=0,
                        filePolicy=dict(expectedDevice="7", reservedBytes="4096", maxDatabaseBytes=65536),
                        requiredFreeBytes="10737618944", availableBytes=str(room), nativeAcceptance="NOT_ESTABLISHED")
        self.assertEqual(output.getvalue(), scope["canonical_line"](expected))

    def test_host_preparation_reuses_the_runtime_reader_without_launch_or_path_output(self):
        self.host_example()
        self.host_example(machine=183, error="RUNTIME_PIN")

    def test_host_preparation_requires_the_selected_task_and_explicit_budgets(self):
        self.host_example(wrong_digest=True, error="HOST_SELECTION")
        self.host_example(platform="darwin", error="HOST_SELECTION")
        for change in (dict(version=True), dict(extra=True), dict(nodePath="node"), dict(nodePath="/runtime/../node"),
                       dict(spendingRoot="/task"), dict(journalRoot="/task/spending"), dict(journalRoot="/other/journal"),
                       dict(spendingRoot="/task//nested"), dict(reservedBytes="01"), dict(maxDatabaseBytes=65535)):
            with self.subTest(change=change):
                self.host_example(change=change, error="HOST_SELECTION")

    def test_host_preparation_requires_empty_private_spending_and_stable_roots(self):
        self.host_example(mode=0o755, error="HOST_DIRECTORIES")
        self.host_example(occupied=True, error="HOST_DIRECTORIES")
        self.host_example(device=8, error="HOST_DEVICE")
        self.host_example(replacement=True, error="HOST_IDENTITY")

    def test_host_preparation_requires_the_entire_spending_floor_and_reservation(self):
        self.host_example(room=10737618943, error="SPENDING_CAPACITY")
        self.host_example(room=10737618945)

    def test_host_shortfalls_require_a_valid_measurement_and_stable_directories(self):
        self.host_example(room=0, error="SPENDING_CAPACITY")
        self.host_example(room=0, replacement=True, error="HOST_IDENTITY")
        for room in (-1, False, 1.5):
            with self.subTest(room=room):
                self.host_example(room=room, error="SPENDING_SPACE_READ")
        self.host_example(space_error=OSError("private measurement details"), error="SPENDING_SPACE_READ")

    def test_spending_capacity_accounts_for_the_selected_reservation_and_database_limit(self):
        scope = runpy.run_path(str(HARNESS))
        project = scope["spending_required_bytes"]
        policy = {"reservedBytes": "0", "maxDatabaseBytes": 65536}
        self.assertEqual(project(policy), 10737614848)
        self.assertEqual(project({"reservedBytes": "8000000", "maxDatabaseBytes": 4194304}), 10753872384)
        for value in (True, 65535, 65537, 4198400):
            with self.subTest(limit=value), self.assertRaises(ValueError):
                project({**policy, "maxDatabaseBytes": value})
        for value in (0, "01", "-1", "1\n", "9223372036854775807"):
            with self.subTest(reserved=value), self.assertRaises(ValueError):
                project({**policy, "reservedBytes": value})

    def test_spending_space_uses_the_smaller_block_size_and_validates_the_directory(self):
        measure = runpy.run_path(str(HARNESS))["spending_available_bytes"]
        selected = {"allowedRoot": "/owned/spending", "filePolicy": {"expectedDevice": "7"}}
        directory = SimpleNamespace(st_uid=12, st_dev=7, st_mode=stat.S_IFDIR | 0o700)
        space = SimpleNamespace(f_bavail=10, f_frsize=4096, f_bsize=4096)
        system = SimpleNamespace(statvfs=Mock(return_value=space), getuid=lambda: 12)
        with patch.dict(measure.__globals__, {"os": system}), patch.object(Path, "lstat", return_value=directory):
            self.assertEqual(measure(selected), 40960)
            system.statvfs.assert_called_once_with(Path(selected["allowedRoot"]))
            for field in ("f_frsize", "f_bsize"):
                with patch.object(space, field, 2048):
                    self.assertEqual(measure(selected), 20480)
            for obj, field, value in ((directory, "st_dev", 8), (directory, "st_uid", 13),
                                      (directory, "st_mode", stat.S_IFDIR | 0o755), (directory, "st_mode", stat.S_IFREG | 0o700),
                                      (space, "f_bavail", -1), (space, "f_frsize", 0), (space, "f_bsize", 0),
                                      (space, "f_bavail", 2**51)):
                with self.subTest(field=field, value=value), patch.object(obj, field, value), self.assertRaises(ValueError):
                    measure(selected)

    def test_check_candidate_reuses_execute_inputs_without_opening_secrets_or_writing(self):
        scope = runpy.run_path(str(HARNESS))
        main, pin, encode = (scope[name] for name in ("main", "pin", "canonical_line"))
        scratch = Path("/owned")
        repo = HARNESS.resolve().parents[1]
        node = Path("/selected/node")
        files = scope["FILES"]
        text_inputs = {name: name.encode() for name in scope["CAPS"]}
        text_inputs.update(history_fixture(scope))
        text_inputs.update(timing_fixture_data(encode, 100))
        contents = {files[name]: value for name, value in text_inputs.items()}
        private_sizes = {"credential.bin": 32, "provider-tls.bin": 55, "rpc-tls.bin": 64}
        pins = {name: pin(value) for name, value in text_inputs.items()}
        for name in ("credential", "providerTls", "rpcTls"):
            pins[name] = {"bytes": private_sizes[files[name]], "sha256": "b" * 64}
        rows = [{"path": "z", **pin(b"z")}, {"path": "a", **pin(b"a")}]
        runtime = pin(b"runtime")
        raw = encode({"version": 11, "node": {"path": str(node), **runtime}, "repository": str(repo),
                      "sourcePins": rows, "fixturePins": pins, "bootstrapMs": 2000, "totalMs": 5000})
        contents["manifest.private.json"] = raw
        argv = ["runner", "--check-candidate", str(scratch / "manifest.private.json"),
                "--manifest-sha256", pin(raw)["sha256"]]
        read = Mock(side_effect=lambda path, *_: contents[path.name])
        sizes = {**private_sizes, files["rpcFixture"]: len(text_inputs["rpcFixture"])}
        modes = dict.fromkeys(sizes, stat.S_IFREG | 0o600)
        volume = SimpleNamespace(f_bavail=10737623040 // 4096, f_frsize=4096, f_bsize=4096)
        directory = SimpleNamespace(st_uid=12, st_mode=stat.S_IFDIR | 0o700, st_dev=7)
        profile, receipt = SimpleNamespace(st_dev=7), SimpleNamespace(st_dev=7)

        def fixture_stat(path, *_):
            if path.name == files["runProfile"]:
                return profile
            if path.name == "inputs.private.json":
                return receipt
            return SimpleNamespace(st_size=sizes[path.name], st_mode=modes[path.name])

        stat_file = Mock(side_effect=fixture_stat)
        selected_sys = SimpleNamespace(argv=argv, platform="darwin")
        output_path = Mock(return_value=None)
        clock = SimpleNamespace(wall_ms=1001000, now=10)
        check_paths, check_sources, launch, save = (Mock() for _ in range(4))
        stdout = io.StringIO()
        with patch.dict(main.__globals__, {
                "sys": selected_sys, "optional_lstat": output_path,
                "time": SimpleNamespace(monotonic=lambda: clock.now, time_ns=lambda: clock.wall_ms * 1000000),
                "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(scratch)}, getuid=lambda: 12, statvfs=lambda root: volume),
                "checked": read, "checked_stat": stat_file, "binary_pin": Mock(return_value=runtime),
                "verify_sources": check_sources, "fixture_paths": check_paths, "bounded_stage": launch, "save": save,
        }), patch.object(Path, "is_dir", return_value=True), \
                patch.object(Path, "stat", return_value=directory), \
                patch.object(Path, "mkdir") as mkdir, patch("sys.stdout", stdout):
            stages = []
            main(stages.append)
            report = json.loads(stdout.getvalue())
            self.assertEqual(report["status"], "CANDIDATE_FILE_CHECKS_MATCHED")
            self.assertEqual(report["manifestPin"], pin(raw))
            self.assertEqual(report["recordedHistoryInputPin"], pin(expected_history_line(encode, text_inputs)))
            self.assertIs(report["fundingWindowFitsAtCheck"], True)
            self.assertEqual(report["fundingStartWindowMs"], {"opensIn": "-3000", "closesIn": "2900"})
            self.assertEqual(report["startupDeadlineAllowanceMs"], 2848)
            self.assertEqual(report["spendingRequiredFreeBytes"], "10737623040")
            self.assertEqual(report["spendingAvailableFreeBytes"], "10737623040")
            self.assertEqual(report["spendingShortfallBytes"], "0")
            self.assertIs(report["spendingCapacityFitsAtCheck"], True)
            self.assertEqual(report["spendingFixtureDeviceObservation"], "MATCH")
            self.assertEqual(report["sourcePinsSha256"], pin(encode(rows[::-1]))["sha256"])
            self.assertEqual(report["checkedTextFixtures"], len(text_inputs))
            self.assertEqual((report["buyerCommandFrames"], report["buyerReplyFrames"]), (106, 105))
            self.assertEqual(report["preflightPayloadBytes"], len(scope["encode_preflight_payload"](text_inputs)))
            self.assertEqual(report["applicationProgramsExecuted"], 0)
            self.assertTrue(report["privateFixtureMetadataChecked"])
            self.assertFalse(report["privateFixtureContentsChecked"])
            self.assertEqual({call.args[0].name for call in stat_file.call_args_list}, {*sizes, files["runProfile"]})
            self.assertEqual({call.args[0].name for call in read.call_args_list}, set(contents))
            check_sources.assert_called_once_with(repo, rows, mark_stage=stages.append)
            check_paths.assert_called_once_with(scratch, text_inputs)
            probe_sizes = report["maximumProbePayloadBytes"]
            provider_keys = ("runProfile", "commands", "runReplies", "recoveryProfile", "recoveryReply",
                             "ledgerProfile", "signerProfile", "providerProfile", "providerJournalProfile",
                             "providerActivation")
            selections = {"payer-setup": ("runProfile",),
                          "ledger-before": provider_keys, "ledger-after": provider_keys,
                          "service-negatives": (*provider_keys, "negativeProfile"),
                          "observer-preparation": ("providerProfile", "providerActivation", "observerPreparation")}
            self.assertEqual(probe_sizes, {
                name: len(json.dumps({"version": 1, "maximumOpenMs": 5000,
                                      "selection": {key: text_inputs[key].decode("utf-8") for key in keys}},
                                     ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
                for name, keys in selections.items()
            })
            encoded, _ = scope["prepare_probe_inputs"](text_inputs, 5000)
            self.assertIs(encoded["ledger-before"], encoded["ledger-after"])
            for stage, keys in selections.items():
                self.assertEqual(json.loads(encoded[stage]), {name: text_inputs[name].decode() for name in keys})
            capped = {**scope["PROBE_INPUT_CAPS"], "ledger-after": probe_sizes["ledger-after"] - 1}
            with patch.dict(main.__globals__, {"PROBE_INPUT_CAPS": capped}), self.assertRaises(ValueError):
                main()

            for name in ("commands", "rpcFixture"):
                with self.subTest(changed_fixture=name):
                    contents[files[name]] = b"changed"
                    with self.assertRaises(ValueError):
                        main()
                    contents[files[name]] = text_inputs[name]
            for name, altered in (("commands", text_inputs["commands"][:-1]),
                                  ("runProfile", encode({**json.loads(text_inputs["runProfile"]), "limits": {"maxCommands": 105}}))):
                with self.subTest(repinned=name):
                    contents[files[name]] = altered
                    updated = encode({**json.loads(raw), "fixturePins": {**pins, name: pin(altered)}})
                    contents["manifest.private.json"] = updated
                    argv[-1] = pin(updated)["sha256"]
                    with self.assertRaises(ValueError):
                        main()
                    contents[files[name]] = text_inputs[name]
            # Re-pin a complete transcript with request 50's header on request 51.
            # Neither entry point should reach output creation or the Node preflight.
            frames = text_inputs["commands"].splitlines(keepends=True)
            crossed = json.loads(frames[54])
            crossed["input"]["authorizationHeader"] = json.loads(frames[53])["input"]["authorizationHeader"]
            frames[54] = encode(crossed)
            altered = b"".join(frames)
            updated = encode({**json.loads(raw), "fixturePins": {**pins, "commands": pin(altered)}})
            with patch.dict(contents, {files["commands"]: altered, "manifest.private.json": updated}), \
                    patch.object(selected_sys, "platform", "linux"):
                for mode in ("--check-candidate", "--execute-candidate"):
                    stages = []
                    with patch.object(selected_sys, "argv", ["runner", mode, *argv[2:4], pin(updated)["sha256"]]), \
                            self.subTest(mode=mode), self.assertRaises(ValueError):
                        main(stages.append)
                    self.assertEqual(stages[-1], "RECORDED_HISTORY_INPUT")
                    for operation in (mkdir, save, launch):
                        operation.assert_not_called()
            contents["manifest.private.json"] = raw
            argv[-1] = pin(raw)["sha256"]
            self.assertEqual(json.loads(stdout.getvalue()), report)
            for name in ("rpcTls", "rpcFixture"):
                with self.subTest(descriptor=name):
                    modes[files[name]] |= stat.S_ISUID
                    with self.assertRaises(ValueError):
                        main()
                    modes[files[name]] &= ~stat.S_ISUID
            sizes["credential.bin"] -= 1
            with self.assertRaises(ValueError):
                main()
            sizes["credential.bin"] += 1
            old = encode({**json.loads(raw), "version": 10})
            contents["manifest.private.json"] = old
            argv[-1] = pin(old)["sha256"]
            with self.assertRaises(ValueError):
                main()
            duplicate = b'{"version":11,' + raw[1:]
            contents["manifest.private.json"] = duplicate
            argv[-1] = pin(duplicate)["sha256"]
            with self.assertRaises(ValueError):
                main()
            for operation in (mkdir, save, launch):
                operation.assert_not_called()
            contents["manifest.private.json"] = raw
            argv[-1] = pin(raw)["sha256"]
            for delta in (-1, 1):
                with patch.object(volume, "f_bavail", volume.f_bavail + delta), patch("sys.stdout", io.StringIO()) as out:
                    main()
                    result = json.loads(out.getvalue())
                    self.assertIs(result["spendingCapacityFitsAtCheck"], delta == 1)
                    self.assertEqual(result["spendingAvailableFreeBytes"], str(10737623040 + delta * 4096))
                    self.assertEqual(result["spendingShortfallBytes"], "4096" if delta == -1 else "0")
            with patch.object(profile, "st_dev", 8), patch("sys.stdout", io.StringIO()) as out:
                main()
                self.assertEqual(json.loads(out.getvalue())["spendingFixtureDeviceObservation"], "FILE_DEVICE_DIFFERS")
            # A second owner can create the directory during input checks.
            output_path.side_effect = [None, SimpleNamespace(st_mode=stat.S_IFDIR | 0o700)]
            with patch("sys.stdout", io.StringIO()) as late, self.assertRaises(ValueError):
                main()
            self.assertEqual(late.getvalue(), "")
            output_path.side_effect = None
            selected_sys.platform = "linux"
            argv[1] = "--execute-candidate"
            for now_ms in (997999, 1003900, 1010000):
                with self.subTest(wall_ms=now_ms), patch.object(clock, "wall_ms", now_ms):
                    argv[1] = "--check-candidate"
                    with patch("sys.stdout", io.StringIO()) as out:
                        main()
                        result = json.loads(out.getvalue())
                        self.assertIs(result["fundingWindowFitsAtCheck"], False)
                        self.assertEqual(result["fundingStartWindowMs"],
                                         dict(opensIn=str(998000 - now_ms), closesIn=str(1003900 - now_ms)))
                    argv[1] = "--execute-candidate"
                    stages = []
                    with self.assertRaises(ValueError):
                        main(stages.append)
                    self.assertEqual(stages[-1], "FUNDING_WINDOW")
            with patch.object(volume, "f_bavail", volume.f_bavail - 1), \
                    patch.object(selected_sys, "stderr", io.StringIO(), create=True) as diagnostic:
                self.assertEqual(scope["cli"](), 1)
                self.assertEqual(diagnostic.getvalue(), "API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN\nstage=SPENDING_CAPACITY\n"
                                 "spending-available-bytes=10737618944 spending-required-bytes=10737623040 "
                                 "spending-shortfall-bytes=4096\n")
            for operation in (mkdir, save, launch):
                operation.assert_not_called()
            mkdir.side_effect = FileExistsError
            with self.assertRaises(FileExistsError):
                main()
            mkdir.assert_called_once_with(mode=0o700)
            save.assert_not_called()
            launch.assert_not_called()
            mkdir.reset_mock(side_effect=True)
            with patch.object(receipt, "st_dev", 8), self.assertRaises(ValueError):
                main()
            mkdir.assert_called_once_with(mode=0o700)
            save.assert_called_once()
            launch.assert_not_called()

    def test_admission_rejects_impossible_fixture_windows_before_creating_evidence(self):
        scope = runpy.run_path(str(HARNESS))
        main, pin, encode = (scope[name] for name in ("main", "pin", "canonical_line"))
        runtime = pin(b"runtime")
        manifest = {"version": 11, "node": {"path": "/selected/node", **runtime},
                    "repository": str(HARNESS.resolve().parents[1]), "sourcePins": [],
                    "fixturePins": {}, "totalMs": 15000}
        argv = ["runner", "--check-candidate", "/owned/manifest.private.json", "--manifest-sha256", "0" * 64]
        base = {**{name: b"{}" for name in scope["CAPS"]},
                **history_fixture(scope)}
        fixtures = Mock()
        launch, save = Mock(), Mock()
        stdout = io.StringIO()
        windows = (
            ("purchase expiry", {**FUNDING_WINDOW, "purchaseExpiresAtMs": 1000050}, 1000),
            ("attestation expiry", {**FUNDING_WINDOW, "maximumInitialAgeSeconds": 20}, 8000),
            ("maximum initial age", FUNDING_WINDOW, 6000),
        )
        with patch.dict(main.__globals__, {
                "sys": SimpleNamespace(argv=argv, platform="linux"),
                "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": "/owned"}),
                "read_manifest": Mock(return_value=(manifest, pin(b"manifest"))),
                "optional_lstat": Mock(return_value=None),
                "binary_pin": Mock(return_value=runtime), "verify_sources": Mock(),
                "read_fixture_inputs": fixtures, "bounded_stage": launch, "save": save,
                "spending_available_bytes": Mock(return_value=10737623040),
                "spending_device_observation": Mock(return_value="MATCH"),
                "checked": Mock(side_effect=AssertionError("unexpected child evidence read")),
        }), patch.object(Path, "mkdir") as mkdir, patch("sys.stdout", stdout):
            fixtures.return_value = ({**base, **timing_fixture_data(encode, 100)}, ())
            for total in (2151, 2152):
                with patch.dict(manifest, {"totalMs": total}), self.assertRaises(ValueError):
                    main()
            with patch.dict(manifest, {"totalMs": 2153}):
                main()
            for budget in (True, 0, 60001):
                fixtures.return_value = ({**base, **timing_fixture_data(encode, budget)}, ())
                with self.subTest(budget=budget), self.assertRaises(ValueError):
                    main()
            for name, window, limit_ms in windows:
                fixtures.return_value = ({**base, **timing_fixture_data(encode, limit_ms, window)}, ())
                for mode in ("--check-candidate", "--execute-candidate"):
                    argv[1] = mode
                    with self.subTest(window=name, mode=mode), self.assertRaises(ValueError):
                        main()
                fixtures.return_value = ({**base, **timing_fixture_data(encode, limit_ms - 1, window)}, ())
                argv[1] = "--check-candidate"
                with self.subTest(window=name, fits=True):
                    stdout.seek(0); stdout.truncate()
                    main()
                    result = json.loads(stdout.getvalue())
                    self.assertEqual(result["status"], "CANDIDATE_FILE_CHECKS_MATCHED")
                    offsets = result["fundingStartWindowMs"]
                    self.assertEqual(int(offsets["closesIn"]) - int(offsets["opensIn"]), 1)
            wrong = {**json.loads(base["recoveryReply"]), "status": "CACHED_SUCCESS",
                     "localReconciliationRequired": False}
            fixtures.return_value = ({**base, **timing_fixture_data(encode, 100), "recoveryReply": encode(wrong)}, ())
            for mode in ("--check-candidate", "--execute-candidate"):
                argv[1] = mode
                stages = []
                with self.subTest(mode=mode), self.assertRaises(ValueError):
                    main(stages.append)
                self.assertEqual(stages[-1], "RECORDED_HISTORY_INPUT")
            for operation in (mkdir, save, launch):
                operation.assert_not_called()

    def test_preflight_wire_limit_counts_encoded_bytes(self):
        encode_payload = runpy.run_path(str(HARNESS))["encode_preflight_payload"]
        inputs = {"commands": '\u00e9\n"'.encode("utf-8")}
        expected = '{"commands":"\u00e9\\n\\""}'.encode("utf-8")
        with patch.dict(encode_payload.__globals__, {"PREFLIGHT_INPUT_CAP": len(expected)}):
            self.assertEqual(encode_payload(inputs), expected)
        with patch.dict(encode_payload.__globals__, {"PREFLIGHT_INPUT_CAP": len(expected) - 1}), \
                self.assertRaises(ValueError):
            encode_payload(inputs)

    def test_probe_wire_limit_counts_utf8_bytes_including_the_deadline_envelope(self):
        scope = runpy.run_path(str(HARNESS))
        frame = scope["probe_payload_parts"]
        selection = {"commands": '"caf\u00e9" \U0001f642\n'}
        selection_bytes = scope["encode_probe_selection"](selection)
        expected = '{"version":1,"maximumOpenMs":120000,"selection":{"commands":"\\"caf\u00e9\\" \U0001f642\\n"}}'.encode("utf-8")
        for stage in scope["PROBE_INPUT_CAPS"]:
            with self.subTest(stage=stage):
                with patch.dict(scope["PROBE_INPUT_CAPS"], {stage: len(expected)}):
                    parts = frame(stage, selection_bytes, 120000)
                    self.assertIs(parts[1], selection_bytes)
                    self.assertEqual(sum(map(len, parts)), len(expected))
                    self.assertEqual(b"".join(parts), expected)
                    self.assertEqual(json.loads(b"".join(frame(stage, selection_bytes, 300)))["selection"], selection)
                with patch.dict(scope["PROBE_INPUT_CAPS"], {stage: len(expected) - 1}), self.assertRaises(ValueError):
                    frame(stage, selection_bytes, 120000)
        for invalid_budget in (True, 1.5, 0, 120001):
            with self.subTest(invalid_budget=invalid_budget), self.assertRaises(ValueError):
                frame("ledger-before", selection_bytes, invalid_budget)

    def test_probe_budget_counts_evidence_setup_and_peer_check_before_launch(self):
        scope = runpy.run_path(str(HARNESS))
        stage = scope["bounded_stage"]
        selection = b'{"declared":"selection"}'
        for deadline, expected_ms in ((4, 1248), (2.7535, 1), (2.7525, None), (1.7505, None)):
            with self.subTest(deadline=deadline):
                clock = SimpleNamespace(now=0)
                files = {}
                launch = Mock(side_effect=OSError("declared launch failure"))
                frame = Mock(wraps=scope["probe_payload_parts"])
                selector = SimpleNamespace(close=Mock())

                def fresh(path):
                    clock.now += 0.5
                    return capture_file(files, path.name)

                def check_peer():
                    clock.now += 0.25

                peer = SimpleNamespace(require_running=check_peer)
                with patch.dict(stage.__globals__, {
                    "fresh_file": fresh, "probe_payload_parts": frame,
                    "encode_probe_selection": Mock(side_effect=AssertionError("unexpected probe serialization")),
                    "time": SimpleNamespace(monotonic=lambda: clock.now),
                    "subprocess": SimpleNamespace(Popen=launch, PIPE=None),
                    "selectors": SimpleNamespace(DefaultSelector=lambda: selector),
                }), self.assertRaises(ValueError if expected_ms is None else OSError):
                    stage("node", Path("/repo"), Path("/out"), selection,
                          deadline, {}, "service-negatives", peer)
                if expected_ms is None:
                    launch.assert_not_called()
                    frame.assert_not_called()
                else:
                    launch.assert_called_once()
                    self.assertIs(frame.call_args.args[1], selection)
                    self.assertEqual(frame.call_args.args[-1], expected_ms)
                report = json.loads(files["service-negatives.process.private.json"])
                if expected_ms is None:
                    self.assertTrue(report["historyBudgetRefused"])
                    self.assertEqual(report["remainingWholeMs"], int((deadline - 1.75) * 1000))
                    self.assertEqual(report["minimumRecoveryBootstrapMs"], 1002)
                self.assertEqual(report["launchEntered"], expected_ms is not None)
                self.assertFalse(report["launchReturned"])
                selector.close.assert_called_once()

    def test_history_reserve_applies_until_launch_only_for_probes_before_recovery(self):
        scope = runpy.run_path(str(HARNESS))
        stage = scope["bounded_stage"]
        for name, refusal, reserved in (("service-negatives", False, True), ("ledger-before", False, True),
                                        ("ledger-after", False, False), ("ledger-before", True, False)):
            with self.subTest(name=name, refusal=refusal):
                files = {}
                launch = Mock(side_effect=OSError("declared launch failure"))
                clock = SimpleNamespace(now=0)

                def frame(label, data, opening_ms):
                    parts = scope["probe_payload_parts"](label, data, opening_ms)
                    self.assertEqual(json.loads(b"".join(parts))["maximumOpenMs"], 998 if reserved else 2000)
                    clock.now = 0.9975  # Only 1,002 whole ms remain after framing.
                    return parts

                with patch.dict(stage.__globals__, {
                    "fresh_file": lambda path: capture_file(files, path.name), "probe_payload_parts": frame,
                    "time": SimpleNamespace(monotonic=lambda: clock.now),
                    "subprocess": SimpleNamespace(Popen=launch, PIPE=None),
                    "selectors": SimpleNamespace(DefaultSelector=Mock()),
                }), self.assertRaises(scope["ProbeHistoryBudgetRefused"] if reserved else OSError):
                    stage("node", Path("/repo"), Path("/out"), b"{}", 2, {}, name,
                          peer=Mock() if name == "service-negatives" else None, refusal=refusal)
                report = json.loads(files[name + ".process.private.json"])
                self.assertEqual(launch.call_count, int(not reserved))
                self.assertEqual(report["launchEntered"], not reserved)
                self.assertEqual(report["status"], "UNKNOWN")
                if reserved:
                    self.assertEqual(report["remainingWholeMs"], 1002)
                    self.assertEqual(report["inputBytesWritten"], 0)

    def test_buyer_transcript_requires_the_unanswered_close_and_deferred_receipts(self):
        scope = runpy.run_path(str(HARNESS))
        capture = scope["capture_buyer_transcript"]
        template = scope["EXECUTION_RECEIPT_TEMPLATE"]
        data = buyer_transcript_data(template)
        commands, replies = capture(data, {})
        self.assertEqual((len(commands), len(replies)), (106, 105))
        self.assertEqual(commands[-1], CLOSE_COMMAND)
        self.assertEqual(b"".join(commands), data["commands"])
        self.assertEqual(b"".join(replies), data["runReplies"])
        for name, raw in (
            ("commands", b"".join(commands[:-1])),
            ("commands", b"".join(commands[:-1]) + SUBMIT_COMMAND),
            ("runReplies", data["runReplies"].replace(template, b"sha256:" + b"b" * 64, 1)),
            ("runReplies", data["runReplies"][:-1]),
            ("recoveryReply", data["recoveryReply"] * 2),
            ("runReplies", data["runReplies"].replace(b'"resultCode"', b'"requestIdCopy"', 1)),
            ("runReplies", data["runReplies"].replace(b'"responseJson"', b'"other"', 1)),
            ("runReplies", data["runReplies"].replace(
                b'{"result":', b'{"extra":{"resultCode":"' + template + b'"},"result":', 1)),
            ("recoveryReply", data["recoveryReply"].replace(b'"cachedResult"', b'"result"')),
            ("recoveryReply", data["recoveryReply"].replace(b'"responseJson"', b'"other"')),
        ):
            with self.subTest(name=name), self.assertRaises(ValueError):
                capture({**data, name: raw}, {})

    def test_buyer_transcript_rejects_malformed_object_frames(self):
        scope = runpy.run_path(str(HARNESS))
        capture = scope["capture_buyer_transcript"]
        data = buyer_transcript_data(scope["EXECUTION_RECEIPT_TEMPLATE"])
        variants = (
            ("commands", b'no object\n' + data["commands"].partition(b"\n")[2]),
            ("commands", data["commands"].replace(b"\n", b"\r\n", 1)),
            ("commands", data["commands"].replace(b"\n", b"\r", 1)),
            ("runReplies", b'[]\n' + data["runReplies"][3:]),
            ("runReplies", b'\n' + data["runReplies"][3:]),
            ("runReplies", b'{"v":"\xff"}\n' + data["runReplies"][3:]),
            ("runReplies", b'{"v":{"x":1,"x":2}}\n' + data["runReplies"][3:]),
            ("runReplies", b'{"v":NaN}\n' + data["runReplies"][3:]),
            ("recoveryReply", data["recoveryReply"].replace(b'{', b'[', 1)),
        )
        for name, raw in variants:
            with self.subTest(name=name, invalid_frame=raw.partition(b"\n")[0][:30]), self.assertRaises(ValueError):
                capture({**data, name: raw}, {})

    def test_buyer_limits_count_line_bytes_without_lf_and_stream_bytes_with_lf(self):
        scope = runpy.run_path(str(HARNESS))
        capture = scope["capture_buyer_transcript"]
        data = buyer_transcript_data(scope["EXECUTION_RECEIPT_TEMPLATE"])
        frame = ('{"note":"' + '\u00e9' * 128 + '"}').encode("utf-8")
        data["commands"] = frame + b"\n" + data["commands"].partition(b"\n")[2]
        limits = dict(maxCommands=106, maxLineBytes=len(frame), closeWaitMs=1,
                      maxInputBytes=len(data["commands"]), maxOutputBytes=len(data["runReplies"]))
        self.assertEqual(capture(data, limits)[0][0], frame + b"\n")
        for name, value in limits.items():
            with self.subTest(below=name), self.assertRaises(ValueError):
                capture(data, {**limits, name: value - 1})
        for change in ({"maxLineBytes": 262145}, {"maxCommands": 129}, {"closeWaitMs": 1001},
                       {"maxInputBytes": 2097153}, {"maxOutputBytes": 2097153},
                       {"maxCommands": 106.0}, {"closeWaitMs": True}, {"unknown": 1}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                capture(data, {**limits, **change})
        with self.assertRaises(ValueError):
            capture({**data, "runReplies": data["runReplies"].replace(b"{}", frame + b" ", 1)},
                    {**limits, "maxOutputBytes": 1048576})

    def test_acceptance_children_share_the_fixed_websocket_package_profile(self):
        environment = runpy.run_path(str(HARNESS))["acceptance_child_environment"]
        with patch.dict("os.environ", {"NODE_OPTIONS": "--enable-source-maps", "WS_NO_BUFFER_UTIL": ""}):
            actual = environment(Path("/reviewed/node/bin/node"), Path("/owned"))
        self.assertEqual(actual, {
            "PATH": "/reviewed/node/bin", "LANG": "C", "TZ": "UTC", "TMPDIR": "/owned",
            "NODE_DISABLE_COMPILE_CACHE": "1", "SPV_TASK_SCRATCH": "/owned",
            "WS_NO_BUFFER_UTIL": "1", "WS_NO_UTF_8_VALIDATE": "1",
        })

    def test_rpc_launcher_refuses_an_opened_descriptor_with_multiple_links(self):
        scope = runpy.run_path(str(HARNESS))
        rpc_type = scope["RpcFixtureProcess"]
        pin = {"bytes": 64, "sha256": "a" * 64}
        scratch = Path("/owned")
        fixture = rpc_type(scratch, 10, pin, {"/": 1})
        files = {}
        info = SimpleNamespace(st_dev=1, st_ino=2, st_uid=3, st_mode=stat.S_IFREG | 0o600,
                               st_size=64, st_mtime_ns=4, st_nlink=1)
        checked_stat = Mock(return_value=info)
        opened, closed, launch = Mock(return_value=5), Mock(), Mock()
        port = SimpleNamespace(open=opened, close=closed,
                               fstat=lambda _fd: SimpleNamespace(**{**vars(info), "st_nlink": 2}),
                               O_RDONLY=0, O_NOFOLLOW=1, O_NONBLOCK=2)
        with patch.dict(rpc_type.start.__globals__, {
                "checked_stat": checked_stat, "os": port, "subprocess": SimpleNamespace(Popen=launch),
                "fresh_file": lambda path: capture_file(files, path.name),
        }):
            try:
                with self.assertRaises(ValueError):
                    fixture.start("node", Path("/repo"), scratch, {}, [], {}, {"rpcFixture": pin, "rpcTls": pin},
                                  before_launch=lambda: self.fail("unexpected launch admission"))
            finally:
                fixture.dispose()
        checked_stat.assert_called_once_with(scratch / "rpc-fixture.json", scope["CAPS"]["rpcFixture"], True)
        opened.assert_called_once_with(scratch / "rpc-fixture.json", port.O_NOFOLLOW | port.O_NONBLOCK)
        closed.assert_called_once_with(5)
        launch.assert_not_called()
        report = json.loads(files["rpc-fixture.process.private.json"])
        self.assertEqual(report["status"], "UNKNOWN")
        self.assertFalse(report["launchEntered"])

    def test_rpc_launcher_rechecks_admission_after_pins_and_releases_inputs_on_refusal(self):
        scope = runpy.run_path(str(HARNESS))
        pin = {"bytes": 64, "sha256": "a" * 64}
        scratch = Path("/owned")
        fixture = scope["RpcFixtureProcess"](scratch, 10, pin, {"/": 1})
        files, events = {}, []
        info = SimpleNamespace(st_dev=1, st_ino=2, st_uid=3, st_mode=stat.S_IFREG | 0o600,
                               st_size=64, st_mtime_ns=4, st_nlink=1)
        port = SimpleNamespace(open=Mock(side_effect=[5, 6]), close=events.append, fstat=lambda _: info,
                               O_RDONLY=0, O_NOFOLLOW=1, O_NONBLOCK=2)
        launch = Mock(side_effect=AssertionError("unexpected RPC launch"))

        def runtime_pin(_node):
            events.append("runtime")
            return pin

        def refuse():
            events.append("admission")
            raise ValueError("declared refusal")

        with patch.dict(fixture.start.__globals__, {
                "checked_stat": Mock(return_value=info), "os": port, "subprocess": SimpleNamespace(Popen=launch),
                "fresh_file": lambda path: capture_file(files, path.name),
                "verify_sources": lambda *_: events.append("sources"),
                "binary_pin": runtime_pin, "time": SimpleNamespace(monotonic=lambda: 1),
        }):
            try:
                with self.assertRaisesRegex(ValueError, "declared refusal"):
                    fixture.start("node", Path("/repo"), scratch, {}, [], pin, {"rpcFixture": pin, "rpcTls": pin},
                                  before_launch=refuse)
            finally:
                fixture.dispose()
        self.assertEqual(events, ["sources", "runtime", "admission", 6, 5])
        launch.assert_not_called()
        report = json.loads(files["rpc-fixture.process.private.json"])
        self.assertEqual(report["status"], "UNKNOWN")
        self.assertFalse(report["launchEntered"])
        self.assertNotIn("launchToReadyUs", report)

    def test_retained_funding_budget_must_fit_before_writing_or_launching(self):
        scope = runpy.run_path(str(HARNESS))
        main, pin, encode = (scope[name] for name in ("main", "pin", "canonical_line"))
        mode, fixture = (scope[name] for name in ("SPV_MODE", "SPV_FIXTURE"))
        runtime = pin(b"runtime")
        data = {
            **{name: b"fixture" for name in scope["CAPS"]},
            **history_fixture(scope),
            **timing_fixture_data(encode, 250),
            fixture: encode({"selection": {"commitmentMomentumHeight": 42},
                             "configuration": {"childTimeoutMs": 200},
                             "commitmentMomentumHash": "b" * 64}),
        }
        # Two observer children, 3000 ms of observer overhead, 250 ms
        # for funding, the service pause and the whole history bootstrap.
        # The first probe also needs a positive opening allowance.
        reserved_ms = 2 * 200 + 3000 + 250 + 1050 + 1002
        manifest = {"version": 11, "node": {"path": "/selected/node", **runtime},
                    "repository": str(HARNESS.resolve().parents[1]),
                    "sourcePins": [{"path": name} for name in sorted(scope["SPV_SOURCES"])],
                    "fixturePins": {fixture: pin(data[fixture])}, "totalMs": reserved_ms}
        argv = ["runner", "--check-candidate", "/owned/manifest.private.json", "--manifest-sha256", "0" * 64]
        launch, save = Mock(), Mock()
        with patch.dict(main.__globals__, {
                "sys": SimpleNamespace(argv=argv, platform="linux"),
                "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": "/owned"}),
                "read_manifest": Mock(return_value=(manifest, pin(b"manifest"))),
                "optional_lstat": Mock(return_value=None),
                "binary_pin": Mock(return_value=runtime), "verify_sources": Mock(),
                "read_fixture_inputs": Mock(return_value=(data, ())),
                "spending_available_bytes": Mock(return_value=10737623040),
                "spending_device_observation": Mock(return_value="MATCH"),
                "bounded_stage": launch, "save": save,
        }), patch.object(Path, "mkdir") as mkdir, patch("sys.stdout", io.StringIO()) as stdout:
            for flag in ("--check-candidate", mode, "--execute-candidate"):
                argv[1] = flag
                with self.subTest(flag=flag), self.assertRaises(ValueError):
                    main()
            self.assertEqual(stdout.getvalue(), "")
            manifest["totalMs"] += 1
            # A viable budget must not let either execution mode silently
            # substitute the other or admit a selection missing a source.
            argv[1] = "--execute-candidate"
            with self.assertRaises(ValueError):
                main()
            argv[1] = mode
            with patch.dict(manifest, {"fixturePins": {}}), self.assertRaises(ValueError):
                main()
            argv[1] = "--check-candidate"
            for missing in scope["SPV_SOURCES"]:
                rows = [row for row in manifest["sourcePins"] if row["path"] != missing]
                with self.subTest(missing=missing), patch.dict(manifest, {"sourcePins": rows}), self.assertRaises(ValueError):
                    main()
            with patch.object(scope["time"], "time_ns", return_value=1000000 * 1000000) as sampled:
                main()
                sampled.assert_called_once_with()
            report = json.loads(stdout.getvalue())
            self.assertEqual(report["executionMode"], mode)
            self.assertEqual(report["retainedFundingReservedMs"], reserved_ms)
            self.assertEqual(report["startupDeadlineAllowanceMs"], 1)
            self.assertEqual(report["fundingStartWindowMs"], {"opensIn": "-2000", "closesIn": "350"})
            self.assertEqual(report["applicationProgramsExecuted"], 0)
            for operation in (mkdir, save, launch):
                operation.assert_not_called()

    def test_retained_funding_observation_requires_the_original_and_exact_receipt(self):
        scope = runpy.run_path(str(HARNESS))
        observe, encode, pin = (scope[name] for name in ("observe_retained_funding", "canonical_line", "pin"))
        original = {"serializedCheckpoint": '{"version":1}', "expectedPins": {"binding": {"paymentHash": "a" * 64}}}
        evidence = dict(transactionHash="a" * 64, momentumHash="b" * 64, momentumHeight=42)
        preparation = dict(attestation=dict(request=dict(unsignedFundingEvidence=dict(inclusionEvidence=evidence))))
        selection = dict(selection={"commitmentMomentumHeight": 42}, configuration={"childTimeoutMs": 1000},
                         commitmentMomentumHash="b" * 64)
        data = {"observerPreparation": encode(preparation), scope["SPV_FIXTURE"]: encode(selection)}
        node, repo, outdir = map(Path, ("/selected/node", "/repo", "/owned"))
        stage = Mock()
        save = Mock()

        def receipt(path, limit, private):
            self.assertEqual((path.name, limit, private), ("retained-funding-spv.stdout.private.json", 1024, True))
            payload = stage.call_args.args[3]
            self.assertEqual(json.loads(payload)["input"], {**original, "selection": selection["selection"]})
            return (json.dumps(dict(version=2, status="CONTENT_INCLUSION_OBSERVED", authority="NONE",
                                    inputSha256=pin(payload)["sha256"]), separators=(",", ":")) + "\n").encode()

        with patch.dict(observe.__globals__, {"bounded_stage": stage, "checked": receipt, "save": save,
                                             "time": SimpleNamespace(monotonic=lambda: 20)}):
            observed = observe(node, repo, outdir, original, data, 30, {})
            self.assertEqual(observed["maximumOpenMs"], 10000)
            self.assertEqual(observed["inputPin"], pin(stage.call_args.args[3]))
            self.assertEqual(observed["selectionPin"], pin(data[scope["SPV_FIXTURE"]]))
            self.assertEqual(stage.call_args.args[4:], (30, {}, scope["SPV_STAGE"]))
            save.assert_called_once_with(outdir / "retained-funding-spv.input.private.json",
                                         {name: value for name, value in observed.items() if name != "result"})
            for field, changed in (("transactionHash", "c" * 64), ("momentumHash", "d" * 64), ("momentumHeight", 43),
                                   ("momentumHeight", 42.0)):
                stage.reset_mock()
                evidence[field], previous = changed, evidence[field]
                with self.subTest(field=field), self.assertRaises(ValueError):
                    observe(node, repo, outdir, original, {**data, "observerPreparation": encode(preparation)}, 30, {})
                stage.assert_not_called()
                evidence[field] = previous
            with self.assertRaises(ValueError):
                observe(node, repo, outdir, original, data, 25, {})
            stage.assert_not_called()
            # A digest from a previous allowance describes a different request.
            for change in ({"inputSha256": observed["inputPin"]["sha256"]}, {"authority": "GRANT"},
                           {"status": "UNKNOWN"}, {"version": 1}, {"extra": True}):
                def changed_receipt(*args):
                    row = json.loads(receipt(*args))
                    return (json.dumps({**row, **change}, separators=(",", ":")) + "\n").encode()

                with self.subTest(change=change), patch.dict(observe.__globals__, {"checked": changed_receipt}):
                    with self.assertRaises(ValueError):
                        observe(node, repo, outdir, original, data, 29, {})
            stage.reset_mock()
            with patch.dict(observe.__globals__, {"time": SimpleNamespace(monotonic=Mock(side_effect=[20, 25]))}):
                with self.assertRaises(ValueError):
                    observe(node, repo, outdir, original, data, 30, {})
            stage.assert_not_called()

    def test_retained_funding_fixture_is_optional_but_exactly_pinned(self):
        scope = runpy.run_path(str(HARNESS))
        load, pin, encode = (scope[name] for name in ("read_fixture_inputs", "pin", "canonical_line"))
        name, cap = scope["SPV_FIXTURE"], scope["SPV_INPUT_CAP"]
        scratch = Path("/owned")
        selected = encode({"configuration": {"childTimeoutMs": 1}, "selection": {}, "commitmentMomentumHash": "a" * 64})
        fields = {key: pin(b"x") for key in scope["CAPS"]}
        sizes = scope["PRIVATE_FIXTURE_SIZES"]
        fields.update({key: pin(bytes(low)) for key, (low, _) in sizes.items()})
        metadata = {scope["FILES"][key]: low for key, (low, _) in sizes.items()}
        read = Mock(side_effect=lambda path, *_: selected if path.name == "funding-spv.json" else b"x")
        with patch.dict(load.__globals__, {"checked": read, "fixture_paths": Mock(return_value=()),
                "checked_stat": lambda path, *_: SimpleNamespace(st_size=metadata[path.name]),
                "check_rpc_descriptor_file": Mock()}):
            ordinary, _ = load(scratch, fields)
            self.assertNotIn(name, ordinary)
            self.assertTrue(all(call.args[0].name != "funding-spv.json" for call in read.call_args_list))
            retained, _ = load(scratch, {**fields, name: pin(selected)})
            self.assertEqual(retained, {**ordinary, name: selected})
            read.assert_called_with(scratch / "funding-spv.json", cap, True)
            stages = []
            with self.assertRaises(ValueError):
                load(scratch, {**fields, name: pin(b"x" * len(selected))}, mark_stage=stages.append)
            self.assertEqual(stages[-1], "FIXTURE_FUNDING_SPV_DIGEST")
            for invalid in ({name: pin(selected + b"x")}, {name: {**pin(selected), "bytes": cap + 1}},
                            {"other": pin(selected)}, {name: pin(b"")}):
                with self.subTest(fields=invalid), self.assertRaises(ValueError):
                    load(scratch, {**fields, **invalid})
        parse = scope["read_retained_funding_spv_fixture"]
        self.assertEqual(parse(selected)[1], 3002)
        for bad in (b'{"selection":{},' + selected[1:], b'{"other":1,' + selected[1:],
                    selected.replace(b'{}', b'{"height":NaN}'), selected.replace(b'1}', b'true}'),
                    selected.replace(b'1}', b'60001}'), selected.replace(b'a' * 64, b'0' * 64)):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                parse(bad)

    def test_manifest_preparation_binds_the_reviewed_plan_and_supplied_pins(self):
        scope = runpy.run_path(str(HARNESS))
        prepare, pin, encode = (scope[name] for name in ("prepare_candidate_manifest", "pin", "canonical_line"))
        repo = Path("/reviewed")
        text_pins = {name: pin(name.encode()) for name in scope["CAPS"]}
        private_pins = {name: pin(bytes(minimum)) for name, (minimum, _) in scope["PRIVATE_FIXTURE_SIZES"].items()}
        rows = [{"path": "package.json", **pin(b"source")}]
        selection = dict(version=1, sourcePinsSha256=pin(encode(rows))["sha256"],
                         node={"path": "/selected/node", **pin(b"node")}, fixturePins={**text_pins, **private_pins},
                         bootstrapMs=60000, totalMs=60000)
        source_plan = Mock(return_value=rows)
        runtime, file_read, launch = (Mock() for _ in range(3))
        with patch.dict(prepare.__globals__, {"source_pin_plan": source_plan, "binary_pin": runtime, "checked": file_read,
                                             "bounded_stage": launch}):
            raw = prepare(repo, selection)
            self.assertEqual(raw, prepare(repo, selection))
            manifest = json.loads(raw)
            self.assertEqual(manifest, {"version": scope["MANIFEST_VERSION"], "repository": str(repo), "sourcePins": rows,
                **{key: selection[key] for key in ("node", "fixturePins", "bootstrapMs", "totalMs")}})
            scope["validate_manifest"](manifest)
            source_plan.assert_called_with(repo)
            refusal = {**selection, "version": 2, "handoffRefusalSha256": "b" * 64}
            self.assertEqual(json.loads(prepare(repo, refusal)),
                             {**manifest, "version": 12, "handoffRefusalSha256": "b" * 64})
            for changed in (
                {**refusal, "version": 1},
                {**selection, "version": 2},
                {**refusal, "handoffRefusalSha256": "B" * 64},
                {**refusal, "fixturePins": {**selection["fixturePins"], scope["SPV_FIXTURE"]: pin(b"spv")}},
                {**selection, "sourcePinsSha256": "0" * 64},
                {**selection, "fixturePins": text_pins},
                {**selection, "fixturePins": {**selection["fixturePins"], "credential": pin(b"wrong")}},
                {**selection, "node": {"path": "relative", **pin(b"node")}},
                {**selection, "bootstrapMs": True},
                {**selection, "bootstrapMs": 1001},
            ):
                with self.subTest(keys=changed.keys()), self.assertRaises(ValueError):
                    prepare(repo, changed)
            retained = {**selection, "fixturePins": {**selection["fixturePins"], scope["SPV_FIXTURE"]: pin(b"spv")}}
            extended = rows + [{"path": path, **pin(b"selected")} for path in sorted(scope["SPV_SOURCES"])]
            source_plan.return_value = extended
            with self.assertRaises(ValueError):
                prepare(repo, retained)
            retained["sourcePinsSha256"] = pin(encode(extended))["sha256"]
            self.assertEqual(json.loads(prepare(repo, retained))["sourcePins"], extended)
            source_plan.assert_called_with(repo, retained_funding=True)
            source_plan.return_value = [{"path": "package.json", **pin(b"changed source")}]
            with self.assertRaises(ValueError):
                prepare(repo, selection)
            for operation in (runtime, file_read, launch):
                operation.assert_not_called()

    def test_selected_file_checks_the_opened_descriptor_before_reading(self):
        checked = runpy.run_path(str(HARNESS))["checked"]
        path = Path("/selected/input.json")
        metadata = SimpleNamespace(st_mode=stat.S_IFREG | 0o600, st_size=2, st_uid=12, st_nlink=1,
                                   st_ino=3, st_dev=4, st_mtime_ns=5)
        observed = SimpleNamespace(**vars(metadata))
        opened = Mock(return_value=99)
        stream = Mock()
        stream.__enter__ = Mock(return_value=stream)
        stream.__exit__ = Mock(return_value=False)
        stream.fileno.return_value = 99
        stream.read.return_value = b"{}"
        os_port = SimpleNamespace(open=opened, fstat=lambda _fd: observed, fdopen=lambda _fd, _mode: stream,
                                  O_RDONLY=0, O_NOFOLLOW=1, O_NONBLOCK=2)
        with patch.dict(checked.__globals__, {"os": os_port, "checked_stat": Mock(return_value=metadata)}), \
                patch.object(Path, "lstat", return_value=metadata):
            self.assertEqual(checked(path, 16, True), b"{}")
            opened.assert_called_once_with(path, os_port.O_NOFOLLOW | os_port.O_NONBLOCK)
            stream.read.reset_mock()
            observed.st_ino += 1
            with self.assertRaises(ValueError):
                checked(path, 16, True)
            stream.read.assert_not_called()

    def test_manifest_preparation_checks_input_before_the_source_plan(self):
        scope = runpy.run_path(str(HARNESS))
        main = scope["main"]
        build = Mock(return_value=b"prepared\n")
        raw = b'{"version":1}\n'
        for data, digest in ((raw, "0" * 64), (raw + b" ", scope["pin"](raw)["sha256"]),
                             (b'{"version":1,"version":1}', None), (b'{"version":NaN}', None),
                             (b"x" * (scope["MANIFEST_CAP"] + 1), None)):
            digest = digest or scope["pin"](data)["sha256"]
            args = ["runner", "--prepare-candidate-manifest", "--selection-sha256", digest]
            output = io.BytesIO()
            port = SimpleNamespace(argv=args, stdin=SimpleNamespace(buffer=io.BytesIO(data)),
                                   stdout=SimpleNamespace(buffer=output))
            with patch.dict(main.__globals__, {"sys": port, "prepare_candidate_manifest": build}):
                with self.subTest(size=len(data)), self.assertRaises(ValueError):
                    main()
            self.assertEqual(output.getvalue(), b"")
        build.assert_not_called()

    def simulate_rpc(self, chunks, exit_code=0):
        rpc_type = runpy.run_path(str(HARNESS))["RpcFixtureProcess"]
        fixture = rpc_type(Path("/owned"), 10, {"sha256": "a" * 64}, {"/": 3, "/rpc/first": 2})
        fixture.streams = {100: ("stdout", io.BytesIO()), 101: ("stderr", io.BytesIO())}
        fixture.child = Mock(stdin=Mock(), pid=2)
        fixture.child.poll.return_value = None
        fixture.child.wait.return_value = exit_code
        events = deque(chunks(fixture))

        def select(_):
            fd, _ = events[0]
            return [(SimpleNamespace(fd=fd), EVENT_READ)]

        def read(fd, count):
            seen_fd, data = events.popleft()
            self.assertEqual(seen_fd, fd)
            self.assertLessEqual(len(data), count)
            return data

        selector = Mock(select=select)
        context = {
            "selectors": SimpleNamespace(DefaultSelector=lambda: contextlib.nullcontext(selector), EVENT_READ=EVENT_READ),
            "os": SimpleNamespace(read=read),
            "time": SimpleNamespace(monotonic=lambda: 0),
        }
        return fixture, events, patch.dict(rpc_type.observe.__globals__, context)

    def test_owned_rpc_matches_exact_frames_and_closes_only_its_control_pipe(self):
        def chunks(rpc):
            return [(100, rpc.ready[:8]), (100, rpc.ready[8:]),
                    (100, rpc.checkpoint[len(rpc.ready):]),
                    (100, rpc.terminal[len(rpc.checkpoint):]), (100, b""), (101, b"")]

        rpc, events, patched = self.simulate_rpc(chunks)
        # Exercise the launch boundary as well as the fragmented ready frame.
        child, files = rpc.child, {}
        child.stdout.fileno.return_value, child.stderr.fileno.return_value = 100, 101
        pin = {"bytes": 64, "sha256": "a" * 64}
        info = SimpleNamespace(st_dev=1, st_ino=2, st_uid=3, st_mode=stat.S_IFREG | 0o600,
                               st_size=64, st_mtime_ns=4, st_nlink=1)
        with patched:
            scope = rpc.start.__globals__
            initial = len(events)
            scope["time"].monotonic = lambda: 1 + (initial - len(events)) / 32
            port = SimpleNamespace(open=Mock(side_effect=[5, 6]), close=Mock(), fstat=lambda _: info,
                                   O_RDONLY=0, O_NOFOLLOW=1, O_NONBLOCK=2, set_blocking=Mock(), read=scope["os"].read)
            with patch.dict(scope, {
                "checked_stat": Mock(return_value=info), "os": port,
                "subprocess": SimpleNamespace(Popen=Mock(return_value=child), PIPE=None),
                "fresh_file": lambda path: capture_file(files, path.name),
                "verify_sources": Mock(), "binary_pin": Mock(return_value=pin),
            }):
                interval = rpc.start("node", Path("/repo"), Path("/owned"), {}, [], pin,
                                     {"rpcFixture": pin, "rpcTls": pin}, before_launch=Mock())
                self.assertEqual(interval, (1, 1))
            self.assertTrue(rpc.report["readyMatched"])
            self.assertEqual(rpc.report["launchToReadyUs"], 62500)
            rpc.child.stdin.close.assert_not_called()
            rpc.observe_funding()
            self.assertTrue(rpc.report["fundingCheckpointMatched"])
            rpc.child.stdin.close.assert_not_called()
            self.assertEqual(rpc.finish(), rpc.result)
            self.assertEqual(rpc.report["status"], "LOOPBACK_RPC_TRANSCRIPT_MATCHED")
            self.assertFalse(rpc.report["childObservedLive"])
            self.assertFalse(events)
            rpc.child.stdin.close.assert_called_once_with()
            child.poll.return_value = 0
            rpc.dispose()
            self.assertEqual(json.loads(files["rpc-fixture.process.private.json"])["launchToReadyUs"], 62500)

    def test_owned_rpc_refuses_early_exit_or_unmatched_frame_before_accepting_funding(self):
        for label, frame in [(100, b""), (101, b"diagnostic"), (100, b"unexpected")]:
            with self.subTest(label=label, frame=frame):
                def chunks(rpc):
                    return [(100, rpc.ready), (label, frame)]

                rpc, _, patched = self.simulate_rpc(chunks)
                with patched:
                    rpc.observe(rpc.ready, rpc.deadline, closing=False)
                    rpc.report["readyMatched"] = True
                    with self.assertRaises(ValueError):
                        rpc.observe_funding()
                    self.assertFalse(rpc.report["fundingCheckpointMatched"])
                    self.assertEqual(rpc.report["status"], "UNKNOWN")
                    rpc.child.stdin.close.assert_not_called()
                    # Failure cleanup releases only the owned stdin with EOF.
                    rpc.close_control()
                    rpc.close_control()
                    rpc.child.stdin.close.assert_called_once_with()

    def test_owned_rpc_requires_a_complete_terminal_frame_and_zero_exit(self):
        for missing, exit_code in [(True, 0), (False, 4)]:
            with self.subTest(missing=missing, exit_code=exit_code):
                def chunks(rpc):
                    terminal = [] if missing else [(100, rpc.terminal[len(rpc.checkpoint):])]
                    return [(100, rpc.ready), (100, rpc.checkpoint[len(rpc.ready):]),
                            *terminal, (100, b""), (101, b"")]

                rpc, _, patched = self.simulate_rpc(chunks, exit_code)
                with patched:
                    rpc.observe(rpc.ready, rpc.deadline, closing=False)
                    rpc.report["readyMatched"] = True
                    rpc.observe_funding()
                    with self.assertRaises(ValueError):
                        rpc.finish()
                    self.assertEqual(rpc.report["status"], "UNKNOWN")
                    rpc.child.stdin.close.assert_called_once_with()

    def test_owned_rpc_does_not_accept_a_zero_exit_observed_after_the_deadline(self):
        def chunks(rpc):
            return [(100, rpc.ready), (100, rpc.checkpoint[len(rpc.ready):]),
                    (100, rpc.terminal[len(rpc.checkpoint):]), (100, b""), (101, b"")]

        rpc, _, patched = self.simulate_rpc(chunks)
        now = 0

        def late_wait(*, timeout):
            nonlocal now
            self.assertEqual(timeout, rpc.deadline)
            now = rpc.deadline
            rpc.child.poll.return_value = 0
            return 0

        rpc.child.wait.side_effect = late_wait
        with patched:
            rpc.finish.__globals__["time"].monotonic = lambda: now
            rpc.observe(rpc.ready, rpc.deadline, closing=False)
            rpc.report["readyMatched"] = True
            rpc.observe_funding()
            with self.assertRaises(ValueError):
                rpc.finish()
            rpc.dispose()
            self.assertEqual(rpc.report["status"], "UNKNOWN")
            self.assertEqual(rpc.report["childExit"], 0)
            self.assertFalse(rpc.report["childObservedLive"])
            rpc.child.wait.assert_called_once()
            rpc.child.stdin.close.assert_called_once_with()

    def test_owned_rpc_refuses_a_checkpoint_with_the_right_total_on_different_routes(self):
        def chunks(rpc):
            swapped = json.loads(rpc.checkpoint[len(rpc.ready):])
            routes = swapped["counts"]
            routes["/"], routes["/rpc/first"] = routes["/rpc/first"], routes["/"]
            return [(100, rpc.ready), (100, rpc.observe.__globals__["canonical_line"](swapped))]

        rpc, _, patched = self.simulate_rpc(chunks)
        with patched:
            rpc.observe(rpc.ready, rpc.deadline, closing=False)
            rpc.report["readyMatched"] = True
            with self.assertRaises(ValueError):
                rpc.observe_funding()
            self.assertFalse(rpc.report["fundingCheckpointMatched"])
            self.assertEqual(rpc.report["status"], "UNKNOWN")

    def test_rpc_selection_matches_original_bytes_and_each_route_before_launch(self):
        scope = runpy.run_path(str(HARNESS))
        check, pin = scope["require_rpc_selection"], scope["pin"]
        counts = {"/rpc/first": 25, "/rpc/second": 25, "/rpc/account": 15, "/": 20}
        data = json.dumps({"transcript": {k: [{}] * v for k, v in counts.items()}}).encode()
        selected = dict(status="RPC_SELECTION_MATCHED", rpcFixturePin=pin(data), expectedRpcCalls=counts)
        self.assertEqual(check(data, selected), counts)
        for change in (None, dict(selected, status="UNKNOWN"), dict(selected, rpcFixturePin=pin(data + b" ")),
                       dict(selected, expectedRpcCalls={**counts, "/": 19, "/rpc/account": 16}),
                       dict(selected, expectedRpcCalls={**counts, "/": 20.0}),
                       dict(selected, expectedRpcCalls={**counts, "/extra": 1})):
            with self.subTest(change=change), self.assertRaises(ValueError):
                check(data, change)

    def test_purchase_terms_keep_integer_units_and_exact_decimal_amounts(self):
        capture = runpy.run_path(str(HARNESS))["read_fixture_purchase_terms"]

        def selected(units, amount):
            terms = {"totalUnits": units, "requirement": {"amount": amount}}
            return capture({"purchaseExpectationJson": json.dumps({"terms": terms})})

        maximum = 2**255 - 1
        for units, amount in ((100, "1"), (125, "12345678901234567890"),
                              (100, str(maximum - 1)), (9007199254740991, str(maximum))):
            with self.subTest(units=units, amount=amount):
                terms = selected(units, amount)
                self.assertEqual(terms["totalUnits"], units)
                self.assertEqual(terms["requirement"]["amount"], amount)
        for units in (True, 99, 100.0, "100", 9007199254740992):
            with self.subTest(units=units), self.assertRaises(ValueError):
                selected(units, "1")
        for amount in (True, 1, "0", "05", "1.0", "1e2", "1\n", str(maximum + 1), "9" * 77, "9" * 78):
            with self.subTest(amount=amount), self.assertRaises(ValueError):
                selected(100, amount)

    def test_ledger_stage_binds_ledger_intake_and_payer_to_the_selected_original(self):
        stage = runpy.run_path(str(HARNESS))["ledger_stage"]
        preflight = {
            "totalUnits": 125, "amount": "12345678901234567890",
            "signerSelectionDigest": "1" * 64,
            "budgetSelectionDigest": "2" * 64,
            "ledgerSelectionDigest": "3" * 64,
            "providerSelectionDigest": "4" * 64,
            "transactionHash": "5" * 64,
            "purchaseRequirementsSha256": "6" * 64,
            "paymentPayloadSha256": "7" * 64,
            "fundingCheckpointSha256": "a" * 64,
            "expectedGrantQueryRecordSha256": "e" * 64,
            "expectedSignerHistoryDigest": "1" * 64,
        }
        receipt = {
            "version": 8, "status": "LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED",
            "fundingLookups": {"original": "RECORDED", "otherTransaction": "NOT_RECORDED", "otherIntent": "NOT_RECORDED",
                               "snapshotMatched": True, "atomicAcrossReads": False},
            "selectionDigest": preflight["signerSelectionDigest"],
            "providerSelectionDigest": preflight["providerSelectionDigest"],
            "snapshotAtomicAcrossStores": False, "authority": "NONE",
            "G1Acceptance": "NOT_ESTABLISHED", "G2Acceptance": "NOT_ESTABLISHED",
            "providerIntake": {
                "status": "PROVIDER_ORIGINAL_INTAKE_MATCHED", "originals": 1,
                "transactionHash": preflight["transactionHash"], "boundRowDigest": "sha256:" + "8" * 64,
                "officialRecordSha256": "9" * 64, "officialPhase": "SETTLED",
                "purchaseRequirementsSha256": preflight["purchaseRequirementsSha256"],
                "paymentPayloadSha256": preflight["paymentPayloadSha256"],
                "atomicSnapshot": True, "storeCloseReturned": True, "authority": "NONE",
            },
            "ledger": {"status": "LEDGER_OBSERVATION_MATCHED",
                       "ledgerAcceptanceVersion": 1, "mayDispatchService": False,
                       "serviceDelivery": "NOT_ESTABLISHED",
                       "G1Acceptance": "NOT_ESTABLISHED", "G2Acceptance": "NOT_ESTABLISHED",
                       "selectionDigest": preflight["ledgerSelectionDigest"], "storeCloseReturned": True,
                       "authority": "NONE", "grants": 1, "requests": 100, "successfulExecutions": 100,
                       "totalUnits": 125, "consumedUnits": 100, "availableUnits": 25, "heldUnits": 0,
                       "revision": 303, "ledgerDigest": "d" * 64, "executionDigest": "e" * 64,
                       "physicalRelease": "NOT_ESTABLISHED", "atomicSnapshot": True,
                       "receiptCodesDigest": "c" * 64},
            "payerHistory": {
                "status": "PAYER_REQUEST_HISTORY_MATCHED", "requests": 100,
                "fundingCheckpointSha256": preflight["fundingCheckpointSha256"],
                "historyDigest": "sha256:" + "b" * 64, "ownerEpoch": 3,
                "fundingRevision": 3, "ambiguityLatched": False,
                "storeCloseReturned": True, "authority": "NONE",
            },
            "spending": {"status": "SPENDING_OBSERVATION_MATCHED", "storeCloseReturned": True,
                         "spendingAcceptanceVersion": 1, "spendingDigest": "2" * 64,
                         "revision": 2, "observationDay": 12,
                         "G1Acceptance": "NOT_ESTABLISHED", "G2Acceptance": "NOT_ESTABLISHED",
                         "selectionDigest": preflight["signerSelectionDigest"],
                         "budgetSelectionDigest": preflight["budgetSelectionDigest"], "authority": "NONE",
                         "records": 1, "spent": 1, "unresolved": 0, "physicalRelease": "NOT_ESTABLISHED",
                         "totalExposure": preflight["amount"], "dailyExposure": preflight["amount"],
                         "atomicSnapshot": False, "daySource": "RECORDED_HISTORY_ONLY",
                         "mayPrepareFunding": False, "mayDispatchService": False},
            "signer": {"status": "SIGNED_HISTORY_OBSERVATION_MATCHED", "sharedExistingFileOwner": True,
                       "signerAcceptanceVersion": 1, "historyDigest": preflight["expectedSignerHistoryDigest"],
                       "grantQueryRecordSha256": preflight["expectedGrantQueryRecordSha256"],
                       "storeCloseReturned": True, "existingFileProfile": "GRANT_RECOVERY_V1",
                       "agePolicyCheckedByOwner": True, "authority": "NONE", "mayStartPayment": False,
                       "automaticRetry": False, "maySignPayment": False, "mayDispatchFunding": False,
                       "mayDispatchService": False, "physicalRelease": "NOT_ESTABLISHED",
                       "signatureValidation": "NOT_PERFORMED", "signerResponseLoss": "NOT_ESTABLISHED"},
        }
        def read_report(_path, cap, private):
            raw = stage.__globals__["canonical_line"](receipt)
            self.assertTrue(private)
            self.assertLessEqual(len(raw), cap)
            return raw

        ports = {"verify_sources": Mock(), "binary_pin": Mock(return_value={}),
                 "bounded_stage": Mock(), "checked": read_report}
        with patch.dict(stage.__globals__, ports):
            def probe(name):
                return stage(Path("/node"), Path("/repo"), Path("/out"), b"", 5, {}, name, {}, [], preflight)

            for name in ("ledger-before", "ledger-after"):
                self.assertEqual(probe(name), receipt)
                for change in (dict(revision=3), dict(revision=2.0), dict(dailyExposure="0")):
                    with self.subTest(name=name, change=change), patch.dict(receipt["spending"], change):
                        with self.assertRaises(ValueError):
                            probe(name)
            # The largest accepted amount, unit count and observation day must
            # fit the original private output cap, including the final LF.
            amount = str(2**255 - 1)
            units = 2**53 - 1
            with (patch.dict(preflight, amount=amount, totalUnits=units),
                  patch.dict(receipt["ledger"], totalUnits=units, availableUnits=units - 100),
                  patch.dict(receipt["spending"], totalExposure=amount, dailyExposure=amount,
                             observationDay=2**31 - 1)):
                self.assertEqual(probe("ledger-after"), receipt)
            receipt["version"] = 7
            with self.assertRaises(ValueError):
                probe("ledger-before")
            receipt["version"] = 8
            for field, wrong in (("fundingRevision", 5), ("fundingRevision", 3.0),
                                 ("ambiguityLatched", True), ("ambiguityLatched", 0)):
                original = receipt["payerHistory"][field]
                receipt["payerHistory"][field] = wrong
                for name in ("ledger-before", "ledger-after"):
                    with self.subTest(name=name, field=field, wrong=wrong), self.assertRaises(ValueError):
                        probe(name)
                receipt["payerHistory"][field] = original
            lookups = receipt.pop("fundingLookups")
            with self.assertRaises(ValueError):
                probe("ledger-before")
            for field, wrong in (("original", "NOT_RECORDED"), ("otherTransaction", "RECORDED"),
                                 ("otherIntent", "RECORDED"), ("snapshotMatched", 1),
                                 ("atomicAcrossReads", 0), ("extra", False)):
                receipt["fundingLookups"] = {**lookups, field: wrong}
                for name in ("ledger-before", "ledger-after"):
                    with self.subTest(name=name, changed=field), self.assertRaises(ValueError):
                        probe(name)
            receipt["fundingLookups"] = lookups
            for record, field in (("payerHistory", "fundingRevision"), ("payerHistory", "ambiguityLatched"),
                                  ("signer", "historyDigest"), ("spending", "spendingDigest"),
                                  ("spending", "revision"), ("spending", "observationDay")):
                value = receipt[record].pop(field)
                for name in ("ledger-before", "ledger-after"):
                    with self.subTest(name=name, missing=field), self.assertRaises(ValueError):
                        probe(name)
                receipt[record][field] = value
            for record in (receipt, receipt["ledger"], receipt["signer"], receipt["spending"]):
                record["unselected"] = "extra"
                with self.assertRaises(ValueError):
                    probe("ledger-after")
                del record["unselected"]
            # Both stopped observations must independently match the clean write count.
            for revision in (302, 304, 401, 303.0):
                receipt["ledger"]["revision"] = revision
                for name in ("ledger-before", "ledger-after"):
                    with self.subTest(name=name, revision=revision), self.assertRaises(ValueError):
                        probe(name)
            receipt["ledger"]["revision"] = 303
            # A second debit for the replay must fail even if the balance still adds up.
            receipt["ledger"].update(consumedUnits=101, availableUnits=24)
            with self.assertRaises(ValueError):
                probe("ledger-after")
            receipt["ledger"].update(consumedUnits=100, availableUnits=25)
            # An internally consistent balance for a different purchase also fails.
            receipt["ledger"].update(totalUnits=126, availableUnits=26)
            with self.assertRaises(ValueError):
                probe("ledger-before")
            receipt["ledger"].update(totalUnits=125, availableUnits=25)
            for record, field, replacement in (
                ("ledger", "selectionDigest", "f" * 64),
                ("ledger", "ledgerAcceptanceVersion", True),
                ("ledger", "mayDispatchService", True),
                ("ledger", "serviceDelivery", "CONFIRMED"),
                ("ledger", "receiptCodesDigest", "invalid"),
                ("ledger", "ledgerDigest", "invalid"),
                ("ledger", "executionDigest", "invalid"),
                ("ledger", "revision", False),
                ("ledger", "grants", True),
                ("ledger", "successfulExecutions", 100.0),
                ("ledger", "heldUnits", False),
                ("ledger", "heldUnits", 1),
                ("ledger", "availableUnits", 0),
                ("spending", "records", True),
                ("spending", "spent", True),
                ("spending", "unresolved", False),
                ("spending", "totalExposure", "12345678901234567891"),
                ("spending", "dailyExposure", "1"),
                ("spending", "spendingDigest", "invalid"),
                ("spending", "revision", 1),
                ("spending", "revision", 9007199254740991),
                ("spending", "observationDay", False),
                ("spending", "observationDay", 2147483648),
                ("spending", "G1Acceptance", "PASS"),
                ("providerIntake", "transactionHash", "f" * 64),
                ("providerIntake", "purchaseRequirementsSha256", "f" * 64),
                ("providerIntake", "paymentPayloadSha256", "f" * 64),
                ("providerIntake", "storeCloseReturned", False),
                ("payerHistory", "fundingCheckpointSha256", "f" * 64),
                ("payerHistory", "requests", 99),
                ("payerHistory", "ownerEpoch", True),
                ("payerHistory", "ownerEpoch", 3.0),
                ("payerHistory", "ownerEpoch", 1),
                ("payerHistory", "ownerEpoch", 2),
                ("payerHistory", "ownerEpoch", 4),
                ("payerHistory", "storeCloseReturned", False),
                ("signer", "grantQueryRecordSha256", "invalid"),
                ("signer", "grantQueryRecordSha256", "f" * 64),
                ("signer", "historyDigest", "f" * 64),
                ("signer", "signerAcceptanceVersion", True),
            ):
                with self.subTest(record=record, field=field):
                    expected = receipt[record][field]
                    receipt[record][field] = replacement
                    with self.assertRaises(ValueError):
                        probe("ledger-before")
                    receipt[record][field] = expected
            for field in ("consumedUnits", "historyDigest"):
                duplicate = json.dumps(receipt).replace(f'"{field}":', f'"{field}": null, "{field}":')
                with patch.dict(stage.__globals__, {"checked": lambda *_: duplicate.encode()}), self.assertRaises(ValueError):
                    probe("ledger-after")
            del receipt["signer"]["grantQueryRecordSha256"]
            with self.assertRaises(ValueError):
                probe("ledger-before")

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

    def test_provider_rechecks_purchase_time_between_activation_fragments(self):
        provider_type = self.harness.__globals__["ProviderProcess"]
        plan = {"activationCommand": b"activate\n", "activationReply": b"ready\n"}
        provider = provider_type("node", Path("."), Path("."), plan, 100, 5, {})
        provider.child = SimpleNamespace(poll=lambda: None)
        provider.control_fd = 7
        provider.report["repliesMatched"] = 1
        ready = Mock()
        key = SimpleNamespace(fd=provider.control_fd)
        ready.get_map.return_value = {key.fd: key}
        ready.select.return_value = [(key, EVENT_WRITE)]
        cutoff = FUNDING_WINDOW["purchaseExpiresAtMs"] - 1050
        clock = SimpleNamespace(monotonic=lambda: 0, time_ns=Mock(side_effect=[(cutoff - 1) * 1000000, cutoff * 1000000]))
        write = Mock(return_value=3)
        with patch.dict(provider.observe.__globals__, {
            "selectors": SimpleNamespace(DefaultSelector=lambda: ready, EVENT_READ=EVENT_READ, EVENT_WRITE=EVENT_WRITE),
            "time": clock, "os": SimpleNamespace(write=write),
        }), self.assertRaises(ValueError):
            provider.activate(live_window(provider.activate), 1050)
        write.assert_called_once()
        self.assertEqual(provider.report["commandsWritten"], 0)
        self.assertEqual(provider.report["serviceWindowRefusal"], dict(
            stage="ACTIVATE", frameBytesWritten=3, requiredPauseMs=1050,
            minimumRecoveryBootstrapMs=1002, minimumBeforeHistoryMs=1003,
            purchaseTimeRefused=True, deadlineRefused=False))
        self.assertEqual(provider.report["status"], "UNKNOWN")
        ready.close.assert_called_once()

    def test_probe_launch_needs_a_whole_millisecond_even_without_a_history_reserve(self):
        scope = runpy.run_path(str(HARNESS))
        stage = scope["bounded_stage"]
        now, files = SimpleNamespace(value=0), {}
        launch = Mock(side_effect=AssertionError("unexpected probe"))

        def delayed_frame(*args):
            parts = scope["probe_payload_parts"](*args)
            now.value = 4.9995
            return parts

        with patch.dict(stage.__globals__, {
            "time": SimpleNamespace(monotonic=lambda: now.value),
            "fresh_file": lambda path: capture_file(files, path.name),
            "selectors": SimpleNamespace(DefaultSelector=Mock()),
            "subprocess": SimpleNamespace(Popen=launch, PIPE=None),
            "probe_payload_parts": delayed_frame,
        }), self.assertRaises(ValueError):
            stage("node", Path("/repo"), Path("/out"), b"{}", 5, {}, "ledger-after")
        launch.assert_not_called()
        report = json.loads(files["ledger-after.process.private.json"])
        self.assertFalse(report["launchEntered"])
        self.assertEqual((report["remainingWholeMs"], report["minimumLaunchMs"]), (0, 1))
        self.assertEqual((report["status"], report["inputBytesWritten"]), ("UNKNOWN", 0))

    def test_successful_probes_require_stage_specific_terminal_diagnostics(self):
        scope = self.harness.__globals__
        warning = scope["sqlite_warning"](41)
        self.check_probe_exits((name, diagnostics, accepted, 0, b'{"status":"declared"}\n', False)
                               for name, diagnostics, accepted in (
            ("buyer-admission", b"", True),
            ("provider-admission", b"", True),
            ("buyer-admission", warning, False),
            ("package-links", b"", True),
            ("package-links", warning, False),
            (scope["SPV_STAGE"], b"", True),
            (scope["SPV_STAGE"], warning, False),
            ("payer-setup", warning, True),
            ("payer-setup", scope["sqlite_warning"](42), False),
            ("ledger-before", b"", True),
            ("ledger-after", warning, True),
            ("observer-preparation", warning, True),
            ("service-negatives", b"", True),
            ("ledger-before", b"API_CREDIT_LINUX_LEDGER_UNKNOWN\n", False),
            ("ledger-after", scope["sqlite_warning"](42), False),
            ("observer-preparation", warning * 2, False),
            ("service-negatives", warning, False),
            ("preflight", b"unexpected diagnostic\n", False),
        ))

    def test_service_probe_window_requires_an_exact_terminal_refusal(self):
        marker = b"API_CREDIT_LINUX_NEGATIVE_PROBE_WINDOW_REFUSED\n"
        self.check_probe_exits((
            ("service-negatives", marker, False, 1, b"", True),
            ("service-negatives", marker, False, 1, b"{}\n", False),
            ("service-negatives", marker, False, 0, b"", False),
            ("service-negatives", marker, False, 2, b"", False),
            ("service-negatives", marker * 2, False, 1, b"", False),
            ("observer-preparation", marker, False, 1, b"", False),
        ))

    def test_preflight_refusal_needs_the_complete_marker_and_terminal_failure(self):
        prefix = b"API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT_REFUSED\nstage="
        for step in ("SELECTION", "OBSERVER", "ATTESTATION", "RPC", "PROOF_INPUTS", "GRANT", "QUERY_PROOF",
                     "SERVICE_PROOF_001", "SERVICE_PROOF_064", "SERVICE_PROOF_100", "SUMMARY", "HANDOFF"):
            marker = prefix + step.encode("ascii") + b"\n"
            self.check_probe_exits([("preflight", marker, False, 1, b"", False)],
                                   preflight_refusal="PREFLIGHT_" + step, handoff=step == "HANDOFF")
        marker = prefix + b"SERVICE_PROOF_021\n"
        self.check_probe_exits([("preflight", marker, False, 1, b"", False)], exit_at=3.5)
        self.check_probe_exits([
            ("preflight", marker, False, 1, b"{}\n", False),
            ("preflight", marker, False, 0, b"", False),
            ("preflight", marker, False, 2, b"", False),
            ("buyer-admission", marker, False, 1, b"", False),
            *(("preflight", prefix + invalid, False, 1, b"", False) for invalid in (
                b"HANDOFF\n", b"QUERY_PROOF", b"OBSERVER\nprivate.example\n", b"\xff\n",
                b"SERVICE_PROOF_000\n", b"SERVICE_PROOF_1\n", b"SERVICE_PROOF_101\n")),
        ])

    def test_cli_reports_only_known_preflight_stages_for_preflight_failures(self):
        scope = runpy.run_path(str(HARNESS))
        cli = scope["cli"]
        refused = scope["PreflightRefused"](b"API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT_REFUSED\nstage=SERVICE_PROOF_099\n")
        for stage, error, expected in (("PREFLIGHT", refused, "PREFLIGHT_SERVICE_PROOF_099"),
                                       ("PREFLIGHT", ValueError("private.example"), "PREFLIGHT"),
                                       ("PAYER_SETUP", refused, "PAYER_SETUP")):
            def fail(mark):
                mark(stage)
                raise error

            stderr = io.StringIO()
            with patch.dict(cli.__globals__, main=fail, sys=SimpleNamespace(stderr=stderr)):
                self.assertEqual(cli(), 1)
            self.assertEqual(stderr.getvalue(), f"API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN\nstage={expected}\n")

    def test_registered_execution_owner_passes_descriptors_only_to_payer_setup(self):
        self.check_probe_exits([(name, b"", True, 0, b"{}\n", False)
                                for name in ("preflight", "payer-setup", "ledger-before")], managed=True)

    def check_probe_exits(self, cases, *, preflight_refusal=None, handoff=False, exit_at=2.125,
                          reserved=None, staged_input=None, managed=False):
        scope = runpy.run_path(str(HARNESS))
        stage = scope["bounded_stage"]
        for name, diagnostics, accepted, exit_code, result, window_refused in cases:
            # The reserved-file caller needs I/O refusals to reach the CLI boundary.
            case = self.subTest(name=name, exit_code=exit_code, diagnostics=diagnostics, result=result)
            with case if reserved is None else contextlib.nullcontext():
                files, registered = {} if reserved is None else reserved[1], {}
                # A diagnostic can arrive in multiple reads, including a separate final LF.
                chunks = (diagnostics[:-1], diagnostics[-1:], b"") if len(diagnostics) > 1 else (diagnostics, b"")
                reads = {5: iter((result, b"")), 6: iter(chunks)}
                pipes = tuple(SimpleNamespace(fileno=lambda fd=fd: fd, close=Mock()) for fd in (4, 5, 6))

                def fd_for(member):
                    return member if type(member) is int else member.fileno()

                def register(member, mode):
                    fd = fd_for(member)
                    registered[fd] = (SimpleNamespace(fd=fd, fileobj=member, data=None), mode)

                selector = SimpleNamespace(register=register, unregister=lambda member: registered.pop(fd_for(member)),
                                           get_map=lambda: registered, select=lambda _: [next(iter(registered.values()))],
                                           close=registered.clear)
                child = SimpleNamespace(pid=41, stdin=pipes[0], stdout=pipes[1], stderr=pipes[2],
                                        wait=Mock(return_value=exit_code), poll=Mock(return_value=exit_code))
                launch = Mock(return_value=child)
                peer = None
                if name in ("observer-preparation", "service-negatives"):
                    peer = SimpleNamespace(require_running=Mock(), watch=Mock(), read_fds=lambda: set())
                # Charge framing time to the opening allowance. Exercise a
                # shorter decimal prefix and partial writes of the final frame.
                written = bytearray()
                clock = SimpleNamespace(now=0)

                def at_launch(*args, **kwargs):
                    clock.now = 2
                    return scope["begin_launch"](*args, **kwargs)

                def write(_fd, remaining):
                    written.extend(remaining[:7])
                    return min(7, len(remaining))

                with patch.dict(stage.__globals__, {
                    "begin_launch": at_launch,
                    "subprocess": SimpleNamespace(Popen=launch, PIPE=None),
                    "selectors": SimpleNamespace(DefaultSelector=lambda: selector, EVENT_READ=EVENT_READ, EVENT_WRITE=EVENT_WRITE),
                    "os": SimpleNamespace(set_blocking=lambda *_: None, read=lambda fd, _: next(reads[fd]), write=write),
                    "time": SimpleNamespace(monotonic=lambda: exit_at if child.wait.called else clock.now,
                                            time_ns=lambda: 1001000 * 1_000_000),
                    "fresh_file": lambda path: capture_file(files, path.name),
                }), contextlib.nullcontext() if accepted else self.assertRaises(ValueError) as error:
                    role = scope["ADMISSION_ROLES"].get(name)
                    payload = (role + "\n").encode() if role else b"{}"
                    if staged_input is not None:
                        self.assertEqual(name, "preflight")
                        payload = staged_input
                    if name == "package-links":
                        payload = b"link\n"
                    if name == "package-exports":
                        payload = b"exports\n"
                    if name in scope["PROBE_INPUT_CAPS"]:
                        payload = b'{"id":"selected","marker":"\\u0061","value":"\xc3\xa9"}'
                    observer = name == "observer-preparation"
                    slots = None if reserved is None else reserved[0]
                    folder = Path("/out") if slots is None else slots.folder
                    if managed:
                        folder = scope["_ExecutionOutputs"](SimpleNamespace(
                            folder=folder, mode="payer-only", open=lambda path: capture_file(files, path.name)))
                        folder.payer_descriptors = Mock(return_value=(11, 12))
                    captured = stage("node", Path("/repo"), folder, payload, 4.5 if observer else 3.5, {}, name, peer,
                                     observer_window=live_window(stage) if observer else None, refusal=handoff,
                                     package_files=slots)
                report = json.loads(files[name + ".process.private.json"])
                if managed and name == "payer-setup":
                    folder.payer_descriptors.assert_called_once()
                    self.assertEqual(launch.call_args.args[0], ["node", scope["PAYER_SETUP"], "--owner-create", "11", "12"])
                    self.assertEqual(launch.call_args.kwargs["pass_fds"], (11, 12))
                elif managed:
                    folder.payer_descriptors.assert_not_called()
                    self.assertNotIn("pass_fds", launch.call_args.kwargs)
                if not accepted:
                    self.assertEqual(isinstance(error.exception, scope["ProbePurchaseWindowRefused"]), window_refused)
                    self.assertEqual(isinstance(error.exception, scope["PreflightRefused"]), preflight_refusal is not None)
                self.assertEqual(report.get("refusalStage"), preflight_refusal)
                self.assertIs(report.get("purchaseWindowRefused", False), window_refused)
                if name in scope["PROBE_INPUT_CAPS"]:
                    budget = {"observer-preparation": 448, "service-negatives": 498, "ledger-before": 498}.get(name, 1500)
                    payload = b"".join(scope["probe_payload_parts"](name, payload, budget))
                self.assertEqual(bytes(written), payload)
                self.assertEqual(report["inputBytesWritten"], len(payload))
                self.assertEqual(report["status"], "BOUNDED_STAGE_PROCESS_PASS" if accepted else "UNKNOWN")
                self.assertEqual(report["launchToExitUs"], round((exit_at - 2) * 1_000_000))
                self.assertEqual(report["childExit"], exit_code)
                self.assertTrue(report["outputEOF"])
                self.assertEqual(files[name + ".stderr.private.bin"], diagnostics)
                self.assertEqual(files[name + ".stdout.private.json"], result)
                child.wait.assert_called_once()
                if name == "preflight":
                    flags = ["--initial-journal-state"] if managed else ["--handoff-refusal"] if handoff else []
                    self.assertEqual(launch.call_args.args[0],
                                     ["node", scope["PREFLIGHT"], *flags])
                if role:
                    self.assertEqual(launch.call_args.args[0], ["node", "--no-addons", "--no-experimental-sqlite",
                                                               scope["PACKAGE_ADMISSION"]])
                    self.assertIs(launch.call_args.kwargs["shell"], False)
                if name in ("package-links", "package-exports"):
                    linking = name == "package-links"
                    vm = ["--experimental-vm-modules", "--disable-warning=ExperimentalWarning"] if linking else []
                    self.assertEqual(launch.call_args.args[0], [
                        "node", "--no-addons", "--no-experimental-sqlite", "--experimental-import-meta-resolve",
                        *vm, "--permission",
                        "--allow-fs-read=src", "--allow-fs-read=qualification",
                        "--allow-fs-read=scripts/x402-runtime-dependency-contract.mjs", "--allow-fs-read=node_modules",
                        "--allow-fs-read=package.json", "--allow-fs-read=package-lock.json",
                        "qualification/full-package-smoke.mjs", "--managed-links" if linking else "--managed-exports",
                    ])
                    self.assertIs(launch.call_args.kwargs["shell"], False)
                if name == scope["SPV_STAGE"]:
                    self.assertEqual(launch.call_args.args[0], ["node", scope["SPV_ENTRY"], "--observe"])
                    self.assertIs(launch.call_args.kwargs["shell"], False)
                if reserved is not None:
                    return captured

    def test_provider_close_accepts_only_its_marker_and_one_matching_sqlite_warning(self):
        scope = runpy.run_path(str(HARNESS))
        marker = b"ISSUED_PROVIDER_CLOSED\n"
        warning = scope["sqlite_warning"](41)
        for diagnostics, accepted in (
            (marker, True), (warning + marker, True), (scope["sqlite_warning"](42) + marker, False),
            (warning * 2 + marker, False), (marker + warning, False), (b"ISSUED_PROVIDER_HELD\n", False),
        ):
            with self.subTest(accepted=accepted, diagnostics=diagnostics):
                provider = scope["ProviderProcess"]("node", Path("."), Path("."), {
                    "closeCommand": b"declared close\n", "closeReply": b"declared closed\n",
                }, 100, 5, {})
                provider.child = SimpleNamespace(pid=41, poll=lambda: None, wait=Mock(return_value=0))
                provider.report.update(activationMatched=True, repliesMatched=2, commandsWritten=1)
                provider.control_fd = 6

                def observed(closing):
                    self.assertTrue(closing)
                    self.assertEqual(provider.waiting, measured_close(scope, original_receipts()))
                    self.assertEqual(provider.writers.pop(6)["data"], provider.plan["closeCommand"])
                    provider.waiting = None
                    provider.errors.extend(diagnostics)
                    provider.report.update(repliesMatched=3, commandsWritten=2)

                with patch.object(provider, "observe", side_effect=observed), \
                        patch.dict(provider.close.__globals__, {"time": SimpleNamespace(monotonic=lambda: 0)}), \
                        contextlib.nullcontext() if accepted else self.assertRaises(ValueError):
                    provider.close(original_receipts())
                self.assertEqual(provider.report["status"], "PROVIDER_PROCESS_PROTOCOL_PASS" if accepted else "UNKNOWN")
                self.assertEqual(provider.report["childExit"], 0)
                self.assertTrue(provider.report["outputEOF"])
                self.assertEqual(bytes(provider.errors), diagnostics)

    def test_close_before_activation_requires_one_startup_and_only_one_close(self):
        scope = self.harness.__globals__
        provider = scope["ProviderProcess"]("node", Path("."), Path("."),
                    dict(closeCommand=b"only close\n", closeReply=b"closed\n"), 100, 5, {})
        provider.child = SimpleNamespace(pid=41, poll=lambda: None, wait=Mock(return_value=0))
        provider.control_fd = 6

        def observed(closing):
            self.assertTrue(closing)
            self.assertEqual(provider.writers.pop(6)["data"], b"only close\n")
            self.assertEqual(provider.waiting, measured_close(scope, []))
            provider.waiting = None
            provider.errors.extend(b"ISSUED_PROVIDER_CLOSED\n")
            provider.report.update(repliesMatched=2, commandsWritten=1)

        with patch.object(provider, "observe", side_effect=observed) as observe, \
                patch.dict(scope, {"time": SimpleNamespace(monotonic=lambda: 0)}):
            with self.assertRaises(ValueError):
                provider.close_before_activation()
            provider.report.update(repliesMatched=1, startupMatched=True)
            with self.assertRaises(ValueError):
                provider.close(original_receipts())
            with patch.dict(provider.report, {"activationEntered": True}), self.assertRaises(ValueError):
                provider.close_before_activation()
            observe.assert_not_called()
            provider.close_before_activation()
            with self.assertRaises(ValueError):
                provider.close_before_activation()
            observe.assert_called_once_with(True)
            self.assertIs(provider.report["closeMatched"], True)
            self.assertFalse(provider.report["activationEntered"])

    def test_provider_bootstrap_is_capped_at_the_launch_boundary(self):
        scope = runpy.run_path(str(HARNESS))
        provider_type = scope["ProviderProcess"]
        for now, expected in ((4.96875, "31"), (4.9995, None)):
            with self.subTest(now=now):
                plan = dict(startupReply=b"start\n", activationReply=b"active\n", closeReply=b"closed\n")
                provider = provider_type("node", Path("."), Path("."), plan, 100, 5, {})
                ports = Transcript([])
                files = {}
                launch = Mock(side_effect=OSError("declared launch failure"))

                def at_launch(*args, **kwargs):
                    ports.now = now
                    return scope["begin_launch"](*args, **kwargs)

                with patch.dict(provider.start.__globals__, {
                    "begin_launch": at_launch,
                    "fresh_file": lambda path: capture_file(files, path.name), "time": SimpleNamespace(monotonic=lambda: ports.now),
                    "os": SimpleNamespace(pipe=ports.pipe, fstat=lambda fd: SimpleNamespace(st_mode=stat.S_IFIFO),
                                          close=ports.open_fds.remove),
                    "subprocess": SimpleNamespace(Popen=launch, DEVNULL=None, PIPE=None),
                }), self.assertRaises(ValueError if expected is None else OSError):
                    try:
                        provider.start(PROFILE, b"declared TLS")
                    finally:
                        provider.dispose()
                self.assertFalse(ports.open_fds)
                if expected is None:
                    launch.assert_not_called()
                else:
                    self.assertEqual(launch.call_args.args[0][-2:], ["--bootstrap-ms", expected])
                report = json.loads(files["provider.process.private.json"])
                self.assertEqual(report["status"], "UNKNOWN")
                self.assertIs(report["launchEntered"], expected is not None)

    def test_provider_report_collision_precedes_pipe_and_process_acquisition(self):
        provider_type = runpy.run_path(str(HARNESS))["ProviderProcess"]
        provider = provider_type("node", Path("."), Path("."), {}, 100, 5, {})
        pipe, launch, save = Mock(), Mock(), Mock()
        with patch.dict(provider.start.__globals__, {
            "fresh_file": Mock(side_effect=FileExistsError), "save": save,
            "time": SimpleNamespace(monotonic=lambda: 0), "os": SimpleNamespace(pipe=pipe),
            "subprocess": SimpleNamespace(Popen=launch),
        }), self.assertRaises(FileExistsError):
            try:
                provider.start(PROFILE, b"declared TLS")
            finally:
                provider.dispose()
        for operation in (pipe, launch, save):
            operation.assert_not_called()
        self.assertFalse(provider.report["launchEntered"])

    def test_provider_retains_observed_exit_when_closing_a_log_fails(self):
        provider_type = runpy.run_path(str(HARNESS))["ProviderProcess"]
        provider = provider_type("node", Path("."), Path("."), {}, 100, 5, {})
        files = {}
        provider.report_reservation_entered = True
        provider.report_file = capture_file(files, "provider.process.private.json")
        provider.report.update(status="PROVIDER_PROCESS_PROTOCOL_PASS", launchEntered=True, launchReturned=True)
        log = SimpleNamespace(close=Mock(side_effect=OSError("declared log close failure")))
        other_log = SimpleNamespace(close=Mock())
        provider.logs = [other_log, log]
        provider.fds.add(5)
        child_stdout, child_stderr = SimpleNamespace(close=Mock()), SimpleNamespace(close=Mock())
        provider.child = SimpleNamespace(poll=lambda: 0, stdout=child_stdout, stderr=child_stderr)
        fd_close = Mock()
        with patch.dict(provider.dispose.__globals__, {"os": SimpleNamespace(close=fd_close)}), \
                self.assertRaises(OSError):
            provider.dispose()
        fd_close.assert_called_once_with(5)
        for stream in (log, other_log, child_stdout, child_stderr):
            stream.close.assert_called_once_with()
        report = json.loads(files["provider.process.private.json"])
        self.assertEqual(report["status"], "UNKNOWN")
        self.assertTrue(report["cleanupOutcomeUnknown"])
        self.assertEqual(report["childExit"], 0)
        self.assertFalse(report["childObservedLive"])

    def test_late_provider_readiness_cannot_write_a_bootstrap_fragment(self):
        provider_type = runpy.run_path(str(HARNESS))["ProviderProcess"]
        provider = provider_type("node", Path("."), Path("."), {}, 100, 5, {})
        profile = b"declared profile"
        ports = Transcript([("profile", profile[:3])])
        ports.channels = {"profile": (5, EVENT_WRITE)}
        ports.open_fds.add(5)
        ports.expire_at_ready = "profile"
        provider.writers[5] = dict(data=profile, offset=0, label="profile")
        selector = SimpleNamespace(get_map=lambda: ports.registered, unregister=ports.registered.pop,
                                   register=lambda fd, events: ports.register(fd, events, None),
                                   select=ports.select, close=ports.registered.clear)
        write = Mock(side_effect=ports.write)
        with patch.dict(provider.observe.__globals__, {
            "time": SimpleNamespace(monotonic=lambda: ports.now), "os": SimpleNamespace(write=write),
            "selectors": SimpleNamespace(DefaultSelector=lambda: selector, EVENT_READ=EVENT_READ, EVENT_WRITE=EVENT_WRITE),
        }), self.assertRaises(ValueError):
            provider.observe(False)
        write.assert_not_called()
        self.assertEqual(provider.report["commandsWritten"], 0)
        self.assertEqual(provider.writers[5]["offset"], 0)
        self.assertEqual(provider.report["status"], "UNKNOWN")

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

    def test_provider_console_selection_uses_the_same_explicit_loopback_port_range(self):
        select = self.harness.__globals__["provider_sdk_stdout_lines"]
        terms = {"requirement": {"extra": {"zenonChain": {"chainIdentifier": "3"}}}}
        for port in ("1023", "1024", "65535", "65536", "01024"):
            url = f"ws://127.0.0.1:{port}/"
            profile = json.dumps({"chain": {"rpcUrl": url}, "funding": {"terms": terms}})
            with self.subTest(port=port):
                if port in ("1024", "65535"):
                    lines = select(profile, "a" * 64)
                    self.assertIn(f"Initializing websocket connection to:{url} on chainIdentifier 3\n".encode(), lines)
                else:
                    with self.assertRaises(ValueError):
                        select(profile, "a" * 64)

    def test_provider_sdk_console_is_bounded_and_cannot_substitute_for_a_control_reply(self):
        scope = runpy.run_path(str(HARNESS))
        profile = {"chain": {"rpcUrl": "ws://127.0.0.1:35997/"},
                   "funding": {"terms": {"requirement": {"extra": {"zenonChain": {"chainIdentifier": "3"}}}}}}
        selected = scope["provider_sdk_stdout_lines"](json.dumps(profile), "a" * 64)
        initialize = b"Initializing websocket connection to:ws://127.0.0.1:35997/ on chainIdentifier 1\n"
        established = b"Websocket connection successfully established\n"
        for chunks, accepted in (
            ([initialize[:13], initialize[13:] + established, b""], True),
            ([initialize.replace(b":35997/", b":35998/")], False),
            ([b"Published account-block: hash=" + b"b" * 64 + b"\n"], False),
            ([b"ISSUED_PROVIDER_CLOSED\n"], False),
            ([initialize[:-1], b""], False),
            ([established * 100], False),
        ):
            with self.subTest(accepted=accepted, size=sum(map(len, chunks))):
                provider = scope["ProviderProcess"]("node", Path("."), Path("."), {}, 100, 5, {},
                                                     sdk_stdout_lines=selected)
                provider.report["closeEntered"] = True
                provider.waiting = b"declared control reply\n"
                log = io.BytesIO()
                cap = scope["PROVIDER_STDOUT_CAP"]
                provider.readers["stdout"] = {"fd": 4, "stream": log, "cap": cap, "size": 0}
                with patch.dict(provider.pump_read.__globals__, {"os": SimpleNamespace(read=Mock(side_effect=chunks))}), \
                        contextlib.nullcontext() if accepted else self.assertRaises(ValueError):
                    for _ in chunks:
                        provider.pump_read(4)
                self.assertEqual(log.getvalue(), b"".join(chunks)[:cap])
                self.assertEqual(provider.report["repliesMatched"], 0)
                self.assertEqual(provider.report["stdoutBytes"], sum(map(len, chunks)))
                self.assertEqual(provider.waiting, b"declared control reply\n")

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

    def test_exchange_reserves_process_report_before_acquiring_pipes(self):
        for collision in ("process.private.json", "output.private.bin", "stdout.private.bin", "stderr.private.bin"):
            with self.subTest(collision=collision):
                ports, commands, expected = dialogue(1)
                files = {}

                def fresh(path):
                    if path.name == "run." + collision:
                        raise FileExistsError()
                    return capture_file(files, path.name)

                with patch.object(ports, "open_file", side_effect=fresh), patch.object(ports, "pipe") as pipe, \
                        patch.object(ports, "spawn") as spawn, self.assertRaises(FileExistsError):
                    ports.exchange(self.harness, commands, expected)
                pipe.assert_not_called()
                spawn.assert_not_called()
                if collision == "process.private.json":
                    self.assertEqual(files, {})
                else:
                    report = json.loads(files["run.process.private.json"])
                    self.assertEqual(report["status"], "UNKNOWN")
                    self.assertFalse(report["launchEntered"])
                    self.assertFalse(report["launchReturned"])
                    self.assertIsNone(report["childObservedLive"])

    def test_exchange_retains_observed_exit_when_a_log_close_fails(self):
        ports, commands, expected = dialogue(1)
        files = {}

        def fresh(path):
            stream = capture_file(files, path.name)
            if path.name == "run.stderr.private.bin":
                close = stream.close

                def fail_close():
                    close()
                    raise OSError("declared close failure")

                stream.close = fail_close
            return stream

        with patch.object(ports, "open_file", side_effect=fresh), self.assertRaises(OSError):
            ports.exchange(self.harness, commands, expected)
        self.assertEqual(files["run.output.private.bin"], expected[0])
        report = json.loads(files["run.process.private.json"])
        self.assertEqual(report["status"], "UNKNOWN")
        self.assertTrue(report["cleanupOutcomeUnknown"])
        self.assertEqual(report["childExit"], 0)
        self.assertFalse(report["childObservedLive"])

    def test_bounded_stage_keeps_diagnostics_after_partial_input_and_early_close(self):
        stage = runpy.run_path(str(HARNESS))["bounded_stage"]
        for exit_code in (0, 1, 4):
            with self.subTest(exit_code=exit_code):
                files, registered = {}, {}
                diagnostic = b"API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT_REFUSED\nstage=QUERY_PROOF\n"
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
                self.assertNotIn("refusalStage", report)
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

    def test_buyer_launch_budget_is_clamped_and_late_pipe_event_cannot_send(self):
        ports, commands, expected = dialogue(1)
        ports.now = 4.96875
        ports.expected_bootstrap_ms = 31
        self.assertEqual(ports.exchange(self.harness, commands, expected)["status"], "PROCESS_PROTOCOL_PASS")

        ports, commands, expected = dialogue(1)
        ports.now = 4.9995
        with self.assertRaises(ValueError):
            ports.exchange(self.harness, commands, expected)
        self.assertFalse(ports.report["launchEntered"])
        self.assertFalse(ports.open_fds)

        ports, commands, expected = dialogue(1)
        ports.expire_at_ready = "command"
        with self.assertRaises(ValueError):
            ports.exchange(self.harness, commands, expected)
        self.assertEqual(ports.report["status"], "UNKNOWN")
        self.assertEqual(ports.report["commandsWritten"], 0)
        self.assertEqual(ports.steps[0], ("command", commands[0][:3]))

    def test_full_transcript_writes_the_unanswered_close_after_105_replies(self):
        self.check_completion(105, activate=True)

    STARTUP_EVENTS = ["offer-refusal", "payer-setup", "rpc-pins", "rpc", "provider-journal", "providerTls", "listening", "credential"]

    def test_startup_stops_at_the_first_observed_capacity_or_time_shortfall(self):
        cases = [(1002150, 0, "FUNDING_WINDOW", None), (1010000, 4, "FUNDING_WINDOW", None),
                 (1010000, 0, "BUYER_EXCHANGE", "run"), (1010000, 0, "PREFLIGHT", "window"),
                 (1010000, 0, "BUYER_EXCHANGE", "retained"),
                 (1010000, 0, "RETAINED_FUNDING", "bad-receipt"),
                 (1010000, 0, "FUNDING_WINDOW", "observer-delay"),
                 (1010000, 0, "PAYER_SETUP", "bad-payer"),
                 (1010000, 0, "BUYER_EXCHANGE", "replaced-payer"),
                 (1010000, 0, "PREFLIGHT", "capacity"),
                 (1010000, 0, "PREFLIGHT", "journal-overflow"),
                 (1010000, 0, "PREFLIGHT", "journal-missing"),
                 (1010000, 0, "PREFLIGHT", "journal-boolean"),
                 (1010000, 0, "PREFLIGHT", "late-expiry-drift"),
                 (1010000, 0, "PREFLIGHT", "late-transaction-drift"),
                 (1010000, 0, "PREFLIGHT", "missing-query-digest"),
                 (1010000, 0, "PREFLIGHT", "missing-reader-pin"),
                 (1010000, 0, "PREFLIGHT", "retained-reader-mismatch"),
                 (1010000, 0, "PREFLIGHT", "invalid-history-digest"),
                 (1010000, 0, "PREFLIGHT", "duplicate-history-digest")]
        for event in self.STARTUP_EVENTS:
            cases.extend([(1010000, 0, "SPENDING_CAPACITY", event),
                          (1010000, 0, "FUNDING_WINDOW", event),
                          (1010000, 4, "FUNDING_WINDOW", event)])
        self.exercise_candidate(cases)

    def test_invalid_space_read_refuses_every_startup_without_reporting_a_shortfall(self):
        self.exercise_candidate([(1010000, 0, "SPENDING_SPACE_READ", event) for event in self.STARTUP_EVENTS])

    def test_service_files_must_match_at_each_batch_and_after_provider_close(self):
        self.exercise_candidate([(1010000, 0, "BUYER_EXCHANGE", "live-payer"),
                                 (1010000, 0, "BUYER_EXCHANGE", "live-spending"),
                                 (1010000, 0, "BUYER_EXCHANGE", "live-observer"),
                                 (1010000, 0, "BUYER_EXCHANGE", "aliased-observer"),
                                 (1010000, 0, "BUYER_EXCHANGE", "live-service"),
                                 (1010000, 0, "BUYER_EXCHANGE", "aliased-service"),
                                 (1010000, 0, "BUYER_EXCHANGE", "live-intake"),
                                 (1010000, 0, "LEDGER_BEFORE", "changed-service-after-close"),
                                 (1010000, 0, "LEDGER_BEFORE", "changed-spending-after-close"),
                                 (1010000, 0, "LEDGER_BEFORE", "changed-observer-after-close"),
                                 (1010000, 0, "LEDGER_BEFORE", "changed-intake-after-close")])

    def test_run_budget_includes_recovery_and_refuses_the_exact_deadline(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete"),
                                 (1010000, 0, "RESULT", "retained-complete"),
                                 (1010000, 0, "RESULT", "usage-unavailable"),
                                 (1010000, 0, "RESULT", "usage-no-baseline"),
                                 (1010000, 0, "RECOVERY", "journal-size-change"),
                                 (1010000, 0, "RESULT", "usage-regressed"),
                                 (1010000, 0, "LEDGER_BEFORE", "changed-payer-after-close"),
                                 (1010000, 0, "LEDGER_AFTER", "late-ledger")])

    def test_handoff_refusal_stops_after_a_correlated_fourth_reply_and_exact_exit(self):
        scope = self.harness.__globals__
        marker = b"API_CREDIT_OPERATOR_CLOSE_UNKNOWN\n"
        reason = b'{"outcome":"INPUT_REFUSED","result":{"reason":"PAYMENT_HASH_MISMATCH"}}\n'
        for code, diagnostic, reply, valid in (
            (4, marker, reason, True), (4, scope["sqlite_warning"](1) + marker, reason, True),
            (0, marker, reason, False), (4, CLOSED, reason, False), (4, marker, reason + b"x", False),
            (4, marker, reason.replace(b"MISMATCH", b"UNKNOWN"), False),
        ):
            with self.subTest(code=code, diagnostic=diagnostic, reply=reply):
                commands = [b"prepare\n", b"commit\n", SUBMIT_COMMAND, b"handoff\n"]
                expected = [b"prepared\n", b"committed\n", b"bound\n", reason]
                pins = scope["refusal_buyer_pins"](PROFILE, commands, expected)
                steps = [("profile", PROFILE), ("credential", CREDENTIAL)]
                for index, command in enumerate(commands):
                    steps.extend([("command", command), ("output", reply if index == 3 else expected[index])])
                    if index == 2:
                        steps.append(("checkpoint", b""))
                ports = Transcript(steps + closed_streams(diagnostic), exit_code=code)
                peer = SimpleNamespace(activate=Mock(), require_running=lambda: None, watch=lambda _: None)
                def checkpoint():
                    self.assertEqual(ports.steps.popleft(), ("checkpoint", b""))
                    # This refusal path has no history reader to reserve time for.
                    ports.now = 4.5
                def run(frames):
                    return self.harness("node", Path("."), Path("."), "handoff-refusal", PROFILE, CREDENTIAL,
                                        frames, expected, 100, 5, {}, peer=peer, funding_window=live_window(self.harness),
                                        funding_budget_ms=125, refusal_pins=pins, observe_funding=checkpoint)
                with ports.patched_ports(self.harness):
                    for bad in ([*commands, CLOSE_COMMAND], [*commands[:3], b"other\n"]):
                        with self.assertRaises(ValueError):
                            run(bad)
                    self.assertEqual(ports.files_created, 0)
                    if valid:
                        result = run(commands)
                        self.assertEqual(result["status"], "HANDOFF_REFUSAL_REPLY_MATCHED")
                        self.assertEqual(result["buyerClose"], "UNKNOWN")
                        self.assertEqual(result["commandsWritten"], 4)
                        self.assertEqual(result["repliesMatched"], 4)
                    else:
                        with self.assertRaises(ValueError):
                            run(commands)
                        self.assertEqual(ports.report["status"], "UNKNOWN")
                    peer.activate.assert_not_called()

    def test_refusal_parent_uses_only_the_pinned_alternative_and_stopped_provider(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "refusal-ok"),
                                 (1010000, 0, "HANDOFF_REFUSAL_INPUTS", "refusal-changed-pin"),
                                 (1010000, 0, "LEDGER_BEFORE", "refusal-grant"),
                                 (1010000, 0, "LEDGER_BEFORE", "refusal-pending")])

    def test_refused_handoff_requires_the_original_service_and_intake_files(self):
        self.exercise_candidate([(1010000, 0, "BUYER_EXCHANGE", "refusal-aliased-intake"),
                                 (1010000, 0, "BUYER_EXCHANGE", "refusal-before-launch"),
                                 (1010000, 0, "BUYER_EXCHANGE", "refusal-at-funding"),
                                 (1010000, 0, "LEDGER_BEFORE", "refusal-replaced-service"),
                                 (1010000, 0, "LEDGER_BEFORE", "refusal-replaced-intake"),
                                 (1010000, 0, "LEDGER_BEFORE", "refusal-changed-device")])

    def test_service_refusals_bind_requests_and_authorizations_to_the_preflight_selection(self):
        scope = self.harness.__globals__
        pin, encode, read = scope["pin"], scope["canonical_line"], scope["read_service_refusals"]
        inputs = {k: pin(k.encode()) for k in scope["CAPS"] if k not in ("observerPreparation", "rpcFixture")}
        preflight = dict(inputPins=inputs, providerSelectionDigest="f" * 64)
        result = service_refusal_fixture(scope, preflight)
        raw = encode(result)
        self.assertEqual(read(raw, preflight), result)
        for name in ("negativeProfile", "commands", "providerActivation"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                read(raw, dict(preflight, inputPins={**inputs, name: pin(b"other")}))
        with self.assertRaises(ValueError):
            read(raw, dict(preflight, providerSelectionDigest="b" * 64))
        for key in ("requestPin", "authorizationPin", "bodyPin"):
            for replacement in (None, pin(b"different"), dict(bytes=True, sha256="d" * 64)):
                changed = json.loads(raw)
                changed["observations"][1][key] = replacement
                with self.subTest(key=key, value=replacement), self.assertRaises(ValueError):
                    read(encode(changed), preflight)
        changed = json.loads(raw)
        first, _, third = changed["observations"]
        first["authorizationPin"], third["authorizationPin"] = third["authorizationPin"], first["authorizationPin"]
        with self.assertRaises(ValueError):
            read(encode(changed), preflight)

    def test_service_refusals_require_one_complete_record_without_added_claims(self):
        scope = self.harness.__globals__
        pin, encode, read = scope["pin"], scope["canonical_line"], scope["read_service_refusals"]
        inputs = {k: pin(k.encode()) for k in scope["CAPS"] if k not in ("observerPreparation", "rpcFixture")}
        preflight = dict(inputPins=inputs, providerSelectionDigest="a" * 64)
        result = service_refusal_fixture(scope, preflight)
        raw = encode(result)
        for malformed in (raw[:-1], raw + b"\n", raw + raw, raw[:-1] + b"\r\n",
                          raw.replace(b'"statusCode":401', b'"statusCode":403,"statusCode":401', 1),
                          raw.replace(b'"statusCode":401', b'"statusCode":401.0', 1),
                          raw.replace(b'"mayRetry":false', b'"mayRetry":0'),
                          raw.replace(b'"bodyPin":', b'"extra":1,"bodyPin":', 1)):
            with self.assertRaises(ValueError):
                read(malformed, preflight)
        for key in ("negativeServiceAcceptance", "changedOfferAcceptance", "differentPaymentIdentityAcceptance",
                    "G1Acceptance", "G2Acceptance"):
            with self.subTest(key=key), self.assertRaises(ValueError):
                read(encode({**result, key: "PASS"}), preflight)
        del result["G1Acceptance"]
        with self.assertRaises(ValueError):
            read(encode(result), preflight)

    def test_service_refusal_mismatch_stops_before_ledger_and_recovery(self):
        self.exercise_candidate([(1010000, 0, "PREFLIGHT", "bad-refusal-order"),
                                 (1010000, 0, "SERVICE_REFUSALS", "wrong-authorization")])

    def test_insufficient_time_after_replay_still_closes_provider_and_rpc(self):
        self.exercise_candidate([(1010000, 0, "SERVICE_REFUSALS", "late-probe"),
                                 (1010000, 0, "PROVIDER_RPC_CLOSE", "late-probe-close-failed")])

    def test_service_refusals_require_a_live_purchase_after_buyer_exit(self):
        self.exercise_candidate([(1010000, 0, "SERVICE_REFUSALS_WINDOW", "expired-at-probe"),
                                 (1010000, 0, "SERVICE_REFUSALS_WINDOW", "expired-during-probe"),
                                 (1010000, 0, "SERVICE_REFUSALS_WINDOW", "probe-window-refused"),
                                 (1010000, 0, "SERVICE_REFUSALS_WINDOW", "reversed-probe-clock"),
                                 (1010000, 0, "SERVICE_REFUSALS_WINDOW", "unavailable-probe-clock"),
                                 (1010000, 0, "RESULT", "last-live-ms")])

    def test_service_probe_cannot_start_before_the_last_replay_sample(self):
        self.exercise_candidate([(1010000, 0, "SERVICE_REFUSALS_WINDOW", "reversed-after-replay")])

    def staged_preflight(self, scope, manifest, data, receipt, fault, expected_stage, *, offer):
        # Run the owner, foreground entry and the bounded pipe loop with
        # simulated files and one declared Node reply. No real proof is supplied.
        pin, encode = scope["pin"], scope["canonical_line"]
        root = Path("/owned")
        folder = root / ("linux-candidate-offer-refusal" if offer else "linux-candidate-preflight")
        prepare = scope["prepare_candidate_offer_refusal" if offer else "prepare_candidate_preflight"]
        count = 9 if offer else 5
        private = scope["PRIVATE_FIXTURE_SIZES"]
        manifest["fixturePins"] = {**{k: pin(v) for k, v in data.items()},
                                   **{k: pin(bytes(low)) for k, (low, _) in private.items()}}
        inputs = {scope["FILES"][k]: v for k, v in data.items() if k in scope["FILES"]}
        initial = encode(manifest)
        inputs["manifest.private.json"] = initial
        slots, ids, calls = {}, {}, []
        system = SimpleNamespace(platform="linux", stdout=SimpleNamespace(buffer=io.BytesIO()), stderr=io.StringIO())
        ports = scope["main"].__globals__

        def write(relative, raw, *, disposable):
            path = root / relative
            self.assertFalse(disposable)
            self.assertEqual(path.parent, folder)
            self.assertNotIn(path.name, slots)
            slots[path.name] = raw
            ids[path.name] = len(ids) + 10
            return path

        def stat_file(path, cap, private_file):
            self.assertTrue(private_file)
            if path.parent == folder:
                size, inode = len(slots[path.name]), ids[path.name]
            else:
                role = next(k for k, name in scope["FILES"].items() if name == path.name)
                size, inode = manifest["fixturePins"][role]["bytes"], 5
            self.assertLessEqual(size, cap)
            return SimpleNamespace(st_dev=7, st_ino=inode, st_uid=12, st_nlink=1, st_mode=stat.S_IFREG | 0o600,
                                   st_size=size, st_mtime_ns=10, st_ctime_ns=11)

        def read(path, cap, private_file):
            self.assertTrue(private_file)
            self.assertIn(path.parent, (folder, root))
            raw = (slots if path.parent == folder else inputs)[path.name]
            self.assertLessEqual(len(raw), cap)
            return raw

        def probe(node, repo, outdir, payload, deadline, env, name, *, refusal, package_files):
            self.assertEqual((name, outdir), ("preflight", folder))
            self.assertEqual(refusal, manifest["version"] == 12)
            self.assertEqual(payload, scope["encode_preflight_payload"](data))
            self.assertEqual(set(json.loads(payload)), set(scope["CAPS"]))
            self.assertEqual(calls, [])
            calls.append(name)
            if fault == "proofs":
                receipt["serviceProofsVerified"] = 99
            if fault == "offer":
                receipt["offerRefusalProfilePin"] = pin(b"changed")
            case = (name, b"", True, 0, encode(receipt), False)
            captured = self.check_probe_exits([case], handoff=refusal, reserved=(package_files, slots), staged_input=payload)
            if fault == "fixture":
                inputs[scope["FILES"]["runProfile"]] += b" "
            if fault == "manifest":
                inputs["manifest.private.json"] += b" "
            if fault == "changed-id":
                ids["preflight.process.private.json"] += 1
            if fault == "changed-report":
                slots["preflight.process.private.json"] += b" "
            if fault == "changed-stream":
                slots["preflight.stdout.private.json"] += b" "
            if fault == "expired":
                ports["time"].time_ns = lambda: 1010000 * 1000000
            return captured

        def offer_exchange(node, repo, outdir, name, profile, credential, commands, expected,
                           budget, deadline, env, *, package_files):
            self.assertEqual(calls, ["preflight"])
            self.assertEqual((outdir, name, credential, commands, expected), (folder, "offer-refusal", b"", [], []))
            self.assertEqual(profile, rejected)
            calls.append(name)
            marker = b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n"
            if fault == "generic":
                marker = b"API_CREDIT_OPERATOR_BOOTSTRAP_REFUSED\n"
            if fault in ("warning", "foreign-warning"):
                marker = scope["sqlite_warning"](1 if fault == "warning" else 2) + marker
            proc = Transcript([("profile", profile), *closed_streams(marker)], exit_code=0 if fault == "exit" else 1)
            proc.expected_bootstrap_ms = budget
            with proc.patched_ports(self.harness):
                result = self.harness(node, repo, outdir, name, profile, credential, commands, expected,
                                      budget, deadline, env, package_files=package_files)
            self.assertFalse(proc.open_fds or proc.files_created)
            self.assertEqual(result["stderrPin"], pin(marker))
            if fault.startswith("alter-"):
                slots[fault.removeprefix("alter-")] += b" "
            if fault == "late-manifest":
                inputs["manifest.private.json"] += b" "
            if fault == "late-window":
                ports["time"].time_ns = lambda: 1010000 * 1000000
            return result

        if offer:
            rejected = data["runProfile"].replace(b'\"offerVersion\\":7', b'\"offerVersion\\":8')
            self.assertNotEqual(rejected, data["runProfile"])
            receipt["offerRefusalProfilePin"] = pin(rejected)
        kept = {}

        def preserve(path, *, expected_sha, expected_bytes):
            self.assertEqual(path.parent, folder)
            kept[path.name] = slots.pop(path.name)
            self.assertEqual(pin(kept[path.name]), dict(bytes=expected_bytes, sha256=expected_sha))
            return pin(kept[path.name])

        task = SimpleNamespace(scratch=root, write=write, store=SimpleNamespace(object=Mock()),
                               preserve=preserve, record=Mock())
        files = SimpleNamespace(**vars(ports["os"]), O_WRONLY=1, O_APPEND=2, O_NOFOLLOW=4, O_NONBLOCK=8,
                                open=lambda path, flags: path, fstat=lambda path: stat_file(path, 0, True),
                                fdopen=lambda path, _: capture_file(slots, path.name), close=Mock(),
                                lockf=Mock(), F_TLOCK=2)
        directory = SimpleNamespace(st_dev=7, st_ino=1, st_uid=12, st_mode=stat.S_IFDIR | 0o700)
        with patch.dict(ports, sys=system, os=files, read_manifest=scope["read_manifest"],
                        read_fixture_inputs=scope["read_fixture_inputs"], checked_stat=stat_file, checked=read,
                        fixture_paths=Mock(return_value=()), bounded_stage=probe,
                        offer_refusal_plan=scope["offer_refusal_plan"] if offer else ports["offer_refusal_plan"],
                        exchange=offer_exchange if offer else Mock(side_effect=AssertionError),
                        private_store_directory=lambda path: SimpleNamespace(st_dev=7, st_ino=1 if path == root else 2)), \
                patch.object(Path, "stat", return_value=directory), \
                patch.object(Path, "iterdir", lambda path: (path / name for name in slots)):
            options = dict(python="/runtime/python", manifest_sha256=pin(initial)["sha256"])
            if fault in ("retained", "unchanged", "boolean", "unsafe-integer", "extra-field", "duplicate"):
                with self.assertRaises(ValueError):
                    prepare(task, **options)
                self.assertFalse(slots or calls)
                return
            command, finish = prepare(task, **options)
            self.assertEqual(len(slots), count)
            self.assertFalse(calls)
            self.assertEqual(command[5], "--check-candidate-offer-refusal" if offer else "--preflight-candidate")
            system.argv = command[4:]
            if fault == "other-mode":
                system.argv[1] = "--preflight-candidate" if offer else "--check-candidate-offer-refusal"
            if fault == "digest":
                system.argv[-1] = "0" * 64
            if fault == "no-reservation":
                system.argv = system.argv[:-2]
            if fault == "before":
                inputs["manifest.private.json"] += b" "
            code = scope["cli"]()
            output = system.stdout.buffer.getvalue()
            if expected_stage not in ("PREFLIGHT_RESULT", "OFFER_REFUSAL_RESULT"):
                self.assertEqual(system.stderr.getvalue(), "API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN\nstage=" + expected_stage + "\n")
                self.assertEqual((code, output), (1, b""))
                count_calls = 0 if expected_stage in ("PREFLIGHT_RESERVATION", "OFFER_REFUSAL_RESERVATION", "MANIFEST") else 1
                if expected_stage in ("OFFER_REFUSAL", "OFFER_REFUSAL_READBACK") or fault == "late-window":
                    count_calls = 2
                self.assertEqual(len(calls), count_calls)
                if fault == "before":
                    inputs["manifest.private.json"] = initial
                    self.assertEqual(scope["cli"](), 1)
                    self.assertFalse(calls)
                self.assertFalse(kept)
                task.record.assert_not_called()
                return
            expected_calls = ["preflight", "offer-refusal"] if offer else ["preflight"]
            self.assertEqual((code, system.stderr.getvalue(), calls), (0, "", expected_calls))
            result = json.loads(output)
            if offer:
                self.assertEqual(result["status"], "CANDIDATE_OFFER_REFUSAL_MATCHED")
                self.assertEqual(result["changedProfilePin"], pin(rejected))
                self.assertEqual(result["buyerExit"], 1)
                self.assertFalse(result["providerStarted"])
                self.assertEqual((result["credentialBytesProvided"], result["commandFramesProvided"]), (0, 0))
            else:
                self.assertEqual(result["status"], "CANDIDATE_PREFLIGHT_MATCHED")
            self.assertEqual(result["manifestPin"], pin(initial))
            self.assertEqual(result["manifestVersion"], manifest["version"])
            self.assertEqual(result["registeredFiles"], {k: pin(v) for k, v in slots.items()})
            self.assertEqual(result["productAcceptance"], "NOT_ESTABLISHED")
            self.assertEqual(result["applicationProgramsExecuted"], int(offer))
            self.assertFalse(result["privateFixtureContentsChecked"])
            self.assertEqual(scope["cli"](), 1)
            self.assertEqual(calls, expected_calls)
            self.assertEqual(finish(dict(state="COMPLETE", actual_exit=0, output_complete=True, reason=None,
                                         argv=command, stdout=pin(output), stderr=pin(b""))), result)
            self.assertEqual(task.record.call_args.args[0], folder.name + ".json")
            self.assertEqual((len(kept), len(slots)), (count, 0))

    def test_staged_preflight_stops_before_both_applications_and_retains_one_result(self):
        self.exercise_candidate([(1010000, 0, "PREFLIGHT_RESULT", case) for case in ("clean", "refusal-ok")],
                                preflight_only=True)

    def test_staged_preflight_requires_its_own_reservation_and_excludes_spv(self):
        self.exercise_candidate([(1010000, 0, "PREFLIGHT_RESERVATION", case)
                                 for case in ("retained", "digest", "no-reservation")], preflight_only=True)

    def test_staged_preflight_rejects_partial_results_and_changed_inputs(self):
        cases = [("before", "MANIFEST"), ("proofs", "PREFLIGHT"), ("offer", "OFFER_REFUSAL_INPUTS"),
                 ("refusal-changed-pin", "HANDOFF_REFUSAL_INPUTS"), ("expired", "FUNDING_WINDOW"),
                 ("fixture", "PREFLIGHT_READBACK"), ("manifest", "PREFLIGHT_READBACK"),
                 ("changed-id", "PREFLIGHT_READBACK"), ("changed-report", "PREFLIGHT_READBACK"),
                 ("changed-stream", "PREFLIGHT_READBACK")]
        self.exercise_candidate([(1010000, 0, stage, case) for case, stage in cases], preflight_only=True)

    def test_staged_offer_runs_only_the_public_buyer_after_preflight(self):
        self.exercise_candidate([(1010000, 0, "OFFER_REFUSAL_RESULT", case)
                                 for case in ("clean", "warning", "refusal-ok")], offer_only=True)

    def test_staged_offer_binds_the_mode_and_requires_one_changed_offer_version(self):
        cases = [(case, "OFFER_REFUSAL_RESERVATION") for case in (
            "retained", "unchanged", "boolean", "unsafe-integer", "extra-field", "duplicate", "digest", "no-reservation")]
        cases.extend([("other-mode", "PREFLIGHT_RESERVATION"), ("offer", "OFFER_REFUSAL_INPUTS"),
                      ("proofs", "PREFLIGHT"), ("expired", "FUNDING_WINDOW"), ("changed-stream", "PREFLIGHT_READBACK")])
        self.exercise_candidate([(1010000, 0, stage, case) for case, stage in cases], offer_only=True)
        self.exercise_candidate([(1010000, 0, "OFFER_REFUSAL_RESERVATION", "other-mode")], preflight_only=True)

    def test_staged_offer_requires_exact_exit_marker_and_retained_bytes(self):
        cases = [(case, "OFFER_REFUSAL") for case in ("exit", "generic", "foreign-warning")]
        cases.extend([("late-window", "FUNDING_WINDOW"), ("late-manifest", "OFFER_REFUSAL_READBACK")])
        cases.extend(("alter-" + slot, "OFFER_REFUSAL_READBACK") for slot in (
            "offer-refusal.stderr.private.bin", "offer-refusal.stdout.private.bin", "offer-refusal.output.private.bin",
            "offer-refusal.process.private.json", "preflight.stdout.private.json"))
        self.exercise_candidate([(1010000, 0, stage, case) for case, stage in cases], offer_only=True)

    def test_registered_execution_preserves_exact_clean_and_refusal_outputs(self):
        self.exercise_candidate([(1010000, 0, "RESULT", case) for case in ("complete", "refusal-ok")],
                                capture_fault="matched")

    def test_registered_execution_owner_creates_only_at_payer_setup_and_preserves_after_close(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="allocation-ok")

    def test_managed_stores_link_payer_and_ordered_provider_requests_through_recovery(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-ok")

    def test_managed_capacity_reports_the_selected_revision_size_and_preserves_the_floor(self):
        scope = self.harness.__globals__
        policy = dict(maxDatabaseBytes=65536, reservedBytes="8192")
        capacity = scope["_StoreCapacity"]({"filePolicy": policy})
        base = 10 * 1024**3 + 8192 + 2 * 65536 + 65536
        with patch.dict(scope, spending_available_bytes=Mock(side_effect=[base + 32, base + 31, base])):
            capacity.check("REVISION_RESERVE", 32)
            with self.assertRaises(scope["CapacityError"]) as caught:
                capacity.check("REVISION_RESERVE", 32)
            error = caught.exception
            self.assertEqual((error.stage, error.required_bytes, error.available_bytes, error.shortfall_bytes),
                             ("REVISION_RESERVE", base + 32, base + 31, 1))
            self.assertEqual(str(error), "API_CREDIT_LINUX_ACCEPTANCE_REFUSED")
            capacity.check("REVISION_EXCHANGE")
            self.assertEqual(capacity.summary(), dict(samples=2, baseRequiredBytes=str(base),
                             minimumAvailableBytes=str(base), minimumStage="REVISION_EXCHANGE"))

    def test_managed_capacity_holds_a_transient_drop_after_the_last_exchange(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-space-live")

    def test_managed_capacity_does_not_infer_available_bytes_on_a_read_error(self):
        scope = self.harness.__globals__
        capacity = scope["_StoreCapacity"]({"filePolicy": dict(maxDatabaseBytes=65536, reservedBytes="0")})
        done = threading.Event()
        with patch.dict(scope, spending_available_bytes=Mock(side_effect=OSError("measurement unavailable"))):
            with self.assertRaises(ValueError):
                capacity.check("REVISION_RESERVE", -1)
            with self.assertRaises(OSError):
                capacity.waiting(done, "STORE_WAIT")
            done.set()
            self.assertFalse(capacity.waiting(done, "STORE_WAIT"))
            with self.assertRaises(ValueError):
                capacity.summary()

    def test_managed_capacity_refuses_after_exit_before_any_promotion(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-space-exit")

    def test_managed_capacity_stops_before_the_next_capture_or_its_receipt(self):
        for fault in ("capture", "capture-end"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-space-" + fault)

    def test_managed_capacity_holds_before_the_plan_or_next_store_promotion(self):
        for fault in ("plan", "image"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-space-" + fault)

    def test_managed_capacity_withholds_completion_after_object_readback(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-space-end")

    def test_managed_store_watch_failure_consumes_reservation_before_launch(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-watch-failed")

    def test_managed_store_withholds_payer_reply_without_a_matching_create_event(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-no-create")

    def test_managed_stores_require_complete_transient_journal_observations_before_promotion(self):
        for fault in ("overflow", "missing", "orphan", "rename", "wal"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-events-" + fault)

    def test_managed_stores_stop_before_first_ledger_with_a_rollback_journal(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-rollback")

    def test_managed_stores_stop_before_recovery_on_new_sibling(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-before-recovery")

    def test_managed_stores_bind_stopped_metadata_to_the_owner_readback(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-closed-drift")

    def test_managed_stores_refuse_all_five_sibling_prefixes_after_exit(self):
        for index, suffix in enumerate(("journal", "wal", "shm", "backup", "journal")):
            with self.subTest(index=index):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")],
                                        capture_fault=f"stores-orphan-{index}-{suffix}")

    def test_managed_store_plan_requires_exact_stopped_bytes_and_agreed_history(self):
        for fault in ("short", "long", "history"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-retain-" + fault)

    def test_managed_store_retention_never_completes_after_partial_promotion(self):
        for fault in ("wrong", "sidecar", "changed", "reappeared", "readback", "late-sidecar"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-retain-" + fault)

    def test_managed_revisions_require_manager_support_before_registration(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-no-exchange")

    def test_payer_and_journal_setup_recheck_before_and_after_supervisor_start(self):
        for mode in ("payer", "journal"):
            for fault in ("manifest", "sources", "runtime", "fixtures", "early", "closed", "space",
                          "late-parent", "late-closed", "late-space", "late-device", "late-slot"):
                with self.subTest(mode=mode, fault=fault):
                    self.exercise_candidate([(1010000, 0, "RESULT", "complete")],
                                            capture_fault="allocation-start-" + mode + "-" + fault)

    def test_managed_store_start_rechecks_the_reserved_selection_before_supervision(self):
        for fault in ("manifest", "runtime", "sources", "fixtures", "journal-parent"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-start-" + fault)

    def test_managed_store_start_refuses_a_stale_window_or_capacity_before_supervision(self):
        for fault in ("early", "closed", "space"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-start-" + fault)

    def test_managed_store_start_rechecks_after_the_supervisor_starts(self):
        for fault in ("late-closed", "late-space", "late-exchange", "late-parent", "late-device", "late-slot"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-start-" + fault)

    def test_managed_revisions_allow_direct_inclusion_without_an_intermediate_ack(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-direct")

    def test_managed_revisions_hold_both_images_on_ambiguous_exchange(self):
        for fault in ("lost-ack", "old-image", "stale-candidate", "edited-history"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-" + fault)

    def test_unconfirmed_exchange_distinguishes_staging_from_a_second_swap(self):
        for fault in ("before-swap", "second-swap"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-" + fault)

    def test_unconfirmed_exchange_holds_changed_history_or_transcript_as_unknown(self):
        for fault in ("prior-drift", "mtime-drift", "request-drift", "extra-name", "selection-drift", "reply-drift"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-" + fault)

    def test_unconfirmed_exchange_skips_readback_without_a_complete_exit(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-open-receipt")

    def test_managed_journal_channels_belong_only_to_the_journal_child(self):
        ports = Transcript([("profile", PROFILE), ("output", b"ready\n"),
                            *closed_streams(b"ISSUED_PROVIDER_JOURNAL_INITIALIZED\n")])
        ports.journal = True
        files = SimpleNamespace(mode="owner-stores", folder=Path("/memory"), open=ports.open_file)
        outdir = ports.outdir = self.harness.__globals__["_ExecutionOutputs"](files)
        closed = []

        def channel(stack):
            stack.callback(closed.append, "journal")
            return 12, 13

        outdir.journal_descriptors = channel
        result = ports.exchange(self.harness, [], [b"ready\n"], phase="provider-journal", credential=None)
        self.assertEqual((result["status"], closed), ("PROCESS_PROTOCOL_PASS", ["journal"]))
        self.assertFalse(ports.open_fds)

    def test_managed_journal_requires_the_selected_initial_state_before_payer_start(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-journal-state")

    def test_managed_journal_holds_a_changed_pair_before_provider_start(self):
        for fault in ("reply", "file", "extra", "content"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-journal-" + fault)

    def test_managed_journal_refuses_a_replacement_at_provider_exit_before_recovery(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-closed-journal")

    def test_managed_journal_refuses_an_unregistered_replacement_at_retention(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-journal-replaced")

    def test_managed_observer_receipt_is_required_before_preparation_and_activation(self):
        for fault in ("stores-observer-reply", "stores-observer-empty", "stores-observer-probe"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault=fault)

    def test_managed_observer_must_still_be_the_registered_file_after_recovery(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="stores-observer-replaced")

    def test_managed_stores_pass_only_the_selected_pairs_to_the_provider_and_release_parent_ends(self):
        scope = self.harness.__globals__
        for mode in ("clean", "owner-stores"):
            files = SimpleNamespace(mode=mode, folder=Path("/memory"), open=lambda _: io.BytesIO())
            outdir = scope["_ExecutionOutputs"](files)
            closed = []

            def channel(stack):
                stack.callback(closed.append, "channel")
                return 12, 13, 14, 15, 16, 17

            outdir.provider_descriptors = channel
            ports = Transcript([])
            plan = dict(startupReply=b"ready\n", activationReply=b"ok\n", closeReply=b"closed\n")
            provider = scope["ProviderProcess"]("node", Path("."), outdir, plan, 100, 5, {})
            with ports.patched_ports(provider.start):
                launch = scope["subprocess"].Popen = Mock(side_effect=OSError("declared stop at launch"))
                try:
                    with self.assertRaisesRegex(OSError, "declared stop"):
                        provider.start(PROFILE, b"test")
                finally:
                    provider.dispose()
            self.assertFalse(ports.open_fds)
            args = launch.call_args.args[0]
            expected = ["--store-request-fd", "12", "--store-reply-fd", "13",
                        "--observer-request-fd", "14", "--observer-reply-fd", "15",
                        "--revision-request-fd", "16", "--revision-reply-fd", "17"] if mode == "owner-stores" else []
            self.assertEqual(args[12:], expected)
            self.assertEqual(launch.call_args.kwargs["pass_fds"], (3, 5, 7, 10, *map(int, expected[1::2])))
            self.assertEqual(closed, ["channel"] if expected else [])

    def test_managed_stores_hold_partial_allocations_on_out_of_order_or_unconfirmed_requests(self):
        scope = self.harness.__globals__
        for fault in ("order", "capacity", "wrong-digest", "occupied", "extra", "empty", "reply", "changed", "alias"):
            with self.subTest(fault=fault):
                root = Path("/owner")
                folder = root / "reserved"
                paths = (root / "data/service", root / "data/intake")
                request, reply = scope["STORE_REQUEST"], scope["STORE_REPLY"]
                digest = "f" * 64
                rows = {request: b"", reply: b"", "started.private.json": scope["canonical_line"](dict(reservationSha256=digest))}
                allocated = []
                calls = []

                def snapshot(name, cap):
                    if len(rows[name]) > cap:
                        raise ValueError("excess")
                    return 7, list(rows).index(name), 12, 0o600, len(rows[name]), 100, 201

                def send(data):
                    rows[reply] += data
                    return len(data)

                def wait(delay):
                    calls.append(delay)
                    self.assertLessEqual(len(calls), 2)
                    if len(calls) == 1:
                        first = "intake" if fault == "order" else "service"
                        selected = "e" * 64 if fault == "wrong-digest" else digest
                        rows[request] = f"{first} {selected}\n".encode()
                    else:
                        self.assertEqual(rows[reply], b"service 7:44:201\n")
                        if fault == "reply":
                            rows[reply] = b"service 7:45:201\n"
                        rows[request] += f"intake {digest}\n".encode()
                        if fault == "extra":
                            rows[request] += b"x"
                    return False

                def observe(path):
                    self.assertIn(path, allocated)
                    size = int(len(calls) == 2 and path == paths[0] and fault != "empty")
                    inode = 44 + paths.index(path)
                    if fault == "alias" or (fault == "changed" and size):
                        inode = 42
                    return 7, inode, 12, 0o600, size, 100, 201

                def write(relative, data, *, disposable):
                    self.assertFalse(disposable)
                    self.assertEqual(data, b"")
                    allocated.append(root / relative)
                    return root / relative

                task = SimpleNamespace(scratch=root, write=write)
                files = SimpleNamespace(root=root, folder=folder, owner=(7, 1), directory=(7, 2), digest=digest,
                                        open=lambda _: contextlib.nullcontext(SimpleNamespace(write=send, flush=Mock())),
                                        slots={name: snapshot(name, 128) for name in rows}, snapshot=snapshot)
                with patch.dict(scope, _directory_id=lambda path: (7, 2 if path == folder else 1),
                                checked=lambda path, *_: rows[path.name], check_reserved_siblings=Mock(),
                                optional_lstat=lambda p: True if fault == "occupied" and calls else None,
                                database_identity=observe, spending_required_bytes=lambda _: 1,
                                spending_available_bytes=lambda _: int(fault != "capacity")):
                    capacity = scope["_StoreCapacity"]({"filePolicy": {}})
                    serve, verify = scope["_store_allocations"](task, files, digest, paths, capacity)
                    with self.assertRaises(ValueError):
                        serve(SimpleNamespace(wait=wait, is_set=lambda: False), (7, 42), registered=Mock())
                    with self.assertRaises(ValueError):
                        verify()
                self.assertEqual(allocated, [] if fault in ("order", "capacity", "wrong-digest", "occupied") else [paths[0]])

    def test_managed_stores_hold_changed_spending_reply_and_replaced_database(self):
        for fault in ("stores-spending-reply", "stores-spending-replaced"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault=fault)

    def test_managed_stores_check_the_spending_receipt_before_the_first_submit_fragment(self):
        for fault in ("ok", "refuse", "journal"):
            with self.subTest(fault=fault):
                ports, commands, expected = dialogue(5, activate=True)
                ports.spending = True
                files = SimpleNamespace(mode="owner-stores", folder=Path("/memory"), open=ports.open_file)
                outdir = ports.outdir = self.harness.__globals__["_ExecutionOutputs"](files)
                closed = []

                def channel(stack):
                    stack.callback(closed.append, "channel")
                    return 12, 13

                def verify():
                    self.assertEqual(closed, ["channel"])
                    self.assertEqual(ports.steps[0], ("command", SUBMIT_COMMAND[:3]))
                    if fault == "refuse":
                        raise ValueError("spending receipt")

                outdir.spending_descriptors = channel
                outdir.check_journal = Mock(side_effect=ValueError("journal receipt") if fault == "journal" else None)
                outdir.check_spending = Mock(side_effect=verify)
                if fault == "ok":
                    result = ports.exchange(self.harness, commands, expected, activate=True)
                    self.assertEqual(result["status"], "PROCESS_PROTOCOL_PASS")
                else:
                    with self.assertRaisesRegex(ValueError, "journal receipt" if fault == "journal" else "spending receipt"):
                        ports.exchange(self.harness, commands, expected, activate=True)
                    self.assertEqual(ports.report["fundingSubmitBytesWritten"], 0)
                    self.assertEqual(ports.activations, 0)
                outdir.check_journal.assert_called_once_with()
                if fault == "journal":
                    outdir.check_spending.assert_not_called()
                else:
                    outdir.check_spending.assert_called_once_with()
                self.assertFalse(ports.open_fds)

    def test_managed_stores_refuse_changed_reply_before_buyer_and_changed_file_at_finish(self):
        for fault in ("stores-reply", "stores-replaced"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault=fault)

    def test_registered_execution_owner_rejects_wrong_profile_or_unavailable_file(self):
        for fault in ("message", "occupied", "failure", "nonempty"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "PAYER_SETUP", "complete")], capture_fault="allocation-" + fault)

    def test_registered_execution_owner_requires_the_original_reply_and_final_database(self):
        for fault in ("changed-reply", "replaced", "empty", "content", "child"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="allocation-" + fault)

    def test_registered_execution_initializes_the_journal_only_after_payer_retention(self):
        self.exercise_candidate([(1010000, 0, "RESULT", "complete")], capture_fault="allocation-journal")
        self.journal_owner("ok")

    def test_registered_execution_requires_the_selected_journal_state_and_parent(self):
        for fault in ("payer", "receipt", "profile", "state", "root", "capacity", "occupied"):
            with self.subTest(fault=fault):
                self.journal_owner(fault)

    def test_registered_execution_stops_before_marker_on_incomplete_journal(self):
        for fault in ("short", "extra", "sync", "closed", "deadline", "descriptor", "directory"):
            with self.subTest(fault=fault):
                self.journal_owner(fault)

    def test_registered_execution_requires_a_stable_pair_through_journal_retention(self):
        for fault in ("marker", "replaced", "changed", "aliased", "retain", "missing"):
            with self.subTest(fault=fault):
                self.journal_owner(fault)

    def journal_owner(self, fault):
        # Simulate the completed payer operation and protected object read.
        # All journal reads, writes, directory listings and syncs stay in memory.
        scope = runpy.run_path(str(HARNESS))
        prepare, pin, encode = (scope[k] for k in ("prepare_candidate_journal_setup", "pin", "canonical_line"))
        root = Path("/owned")
        parent = root / "ledger"
        leaf = parent / "journal"
        state, marker = leaf / "settlement-journal.json", leaf / ".settlement-journal.initialized"
        initial = INITIAL_JOURNAL
        data = timing_fixture_data(encode, 100)
        data["providerJournalProfile"] = encode(dict(journal=dict(directory=str(leaf)), expectedDevice="7",
                                                     operationBudgetMs=1000))
        pins = {k: pin(v) for k, v in data.items()}
        manifest = dict(version=11, fixturePins=pins)
        selected = pin(encode(manifest))
        summary = encode(dict(status="PREFLIGHT_PASS", inputPins=pins if fault != "profile" else
                              dict(providerJournalProfile=pin(b"other")),
                              initialJournalState=initial if fault != "state" else initial.rstrip()))
        result = dict(manifestPin=selected, retainedPayer=pin(b"closed"), reservationSha256="c" * 64,
                      registeredFiles={"preflight.stdout.private.json": pin(summary)},
                      status="PAYER_SETUP_EVIDENCE_MATCHED")
        payer = Mock(return_value=result, side_effect=ValueError if fault == "payer" else None)
        dirs = {root: 1, parent: 2}
        rows, writes, syncs, imports, closed = {}, [], [], [], []
        cas = Path("/objects") / pin(summary)["sha256"]

        def write(relative, raw, *, disposable):
            payer.assert_called_once_with(timeout=10)
            self.assertFalse(disposable)
            path = root / relative
            if not writes:
                self.assertEqual((path, raw), (state, initial.encode()))
                dirs[leaf] = 3
                if fault == "extra":
                    rows[leaf / "unexpected"] = b""
                if fault == "short":
                    raw = raw[:-1]
            else:
                self.assertEqual((path, raw, syncs), (marker, b"", [parent, state, leaf]))
                if fault == "marker":
                    raise OSError("marker unavailable")
                if fault == "changed":
                    rows[state] = b"x" * len(rows[state])
            writes.append(path)
            rows[path] = raw
            return path

        def info(path):
            inode = dirs.get(path, 4 if path == state or fault == "aliased" else 5)
            if ((path == parent and payer.called and fault == "root")
                    or (path == leaf and leaf in syncs and fault == "directory")
                    or (path == state and len(writes) == 2 and fault == "replaced")):
                inode += 10
            return SimpleNamespace(st_mode=stat.S_IFDIR | 0o700 if path in dirs else stat.S_IFREG | 0o600,
                                   st_uid=7, st_dev=8 if path == state and fault == "descriptor" else 7,
                                   st_ino=inode, st_size=len(rows.get(path, b"")), st_nlink=1,
                                   st_mtime_ns=10, st_ctime_ns=11)

        def sync(path):
            syncs.append(path)
            if fault == "sync" and path == state:
                raise OSError("sync")

        def close(path):
            closed.append(path)
            if fault == "closed" and path == state:
                raise OSError("close")

        def read(path, cap, private):
            self.assertTrue(private)
            raw = summary + b" " if path == cas and fault == "receipt" else summary if path == cas else rows[path]
            self.assertLessEqual(len(raw), cap)
            return raw

        def preserve(path, *, expected_sha, expected_bytes):
            imports.append(path)
            self.assertEqual(pin(rows[path]), dict(sha256=expected_sha, bytes=expected_bytes))
            if fault == "missing":
                return pin(rows[path])
            ref = pin(rows.pop(path))
            return pin(b"other") if fault == "retain" else ref

        task = SimpleNamespace(scratch=root, write=write, preserve=preserve, record=Mock(),
                               store=SimpleNamespace(object=Mock(return_value=cas)))
        files = SimpleNamespace(O_RDONLY=0, O_NOFOLLOW=1, O_DIRECTORY=2, O_NONBLOCK=4,
                                getuid=lambda: 7, open=lambda path, flags: path, close=close, fstat=info, fsync=sync)
        clock = SimpleNamespace(monotonic=lambda: 2 if fault == "deadline" and writes else 0)
        with patch.dict(prepare.__globals__, os=files, time=clock, checked=read, private_store_directory=info,
                        read_manifest=Mock(return_value=(manifest, selected)), read_fixture_inputs=Mock(return_value=(data, ())),
                        spending_available_bytes=lambda _: 0 if fault == "capacity" else 2**40,
                        optional_lstat=lambda path: True if path in dirs or fault == "occupied" and payer.called else None,
                        database_identity=lambda path: scope["private_file_identity"](info(path)),
                        prepare_candidate_payer_setup=Mock(return_value=(["payer"], payer))), \
                patch.object(Path, "iterdir", lambda path: iter(tuple(rows))):
            command, run = prepare(task, python="/runtime/python", manifest_sha256=selected["sha256"])
            self.assertEqual(command, ["payer"])
            self.assertFalse(writes or payer.called)
            if fault == "ok":
                actual = run(timeout=10)
                self.assertEqual(actual["status"], "OWNER_JOURNAL_RETAINED")
                self.assertEqual(actual["productAcceptance"], "NOT_ESTABLISHED")
                self.assertEqual(actual["journal"], {state.name: pin(initial.encode()), marker.name: pin(b"")})
                task.record.assert_called_once_with("linux-journal-allocation.json", actual)
                self.assertEqual((writes, imports, rows), ([state, marker], [marker, state], {}))
                self.assertEqual(syncs, [parent, state, leaf, marker, leaf])
                self.assertEqual(closed, syncs)
            else:
                with self.assertRaises((ValueError, OSError)):
                    run(timeout=10)
                task.record.assert_not_called()
                if fault in ("payer", "receipt", "profile", "state", "root", "capacity", "occupied"):
                    self.assertFalse(writes)
                elif fault in ("short", "extra", "sync", "closed", "deadline", "descriptor", "directory", "marker"):
                    self.assertEqual(writes, [state])
                    self.assertIn(state, rows)
                self.assertEqual(imports, [marker] if fault in ("retain", "missing") else [])
            with self.assertRaises(ValueError):
                run(timeout=10)
            payer.assert_called_once()

    def test_registered_execution_cannot_change_modes_or_reuse_a_reservation(self):
        for fault in ("wrong-plan", "other-mode", "occupied", "changed-id", "wrong-selection", "short-reservation"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "EXECUTION_RESERVATION", "complete")], capture_fault=fault)

    def test_registered_execution_withholds_success_on_partial_or_changed_captures(self):
        for fault in ("missing", "short-write", "extra", "rewritten", "owner-drift", "child-failure",
                      "preflight-drift", "refusal-drift", "payer-drift"):
            with self.subTest(fault=fault):
                self.exercise_candidate([(1010000, 0, "EXECUTION_EVIDENCE", "complete")], capture_fault=fault)

    def test_registered_execution_routes_buyer_pipes_to_owned_files_only(self):
        scope = runpy.run_path(str(HARNESS))
        folder, captures = Path("/declared"), {}
        files = SimpleNamespace(mode="clean", folder=folder, open=lambda path: capture_file(captures, path.name))
        owned = scope["_ExecutionOutputs"](files)
        buyer = scope["exchange"]
        marker = b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n"
        proc = Transcript([("profile", PROFILE), *closed_streams(marker)], exit_code=1)
        with proc.patched_ports(buyer):
            report = buyer("node", Path("."), owned, "offer-refusal", PROFILE, b"", [], [], 100, 5, {})
        self.assertEqual(report["status"], "PUBLIC_PROFILE_REFUSAL_PROCESS_PASS")
        self.assertFalse(proc.open_fds or proc.files_created)
        self.assertEqual(captures, {"offer-refusal.process.private.json": scope["canonical_line"](report),
                                    "offer-refusal.output.private.bin": b"", "offer-refusal.stdout.private.bin": b"",
                                    "offer-refusal.stderr.private.bin": marker})
        self.assertEqual(owned.captured, {name: scope["pin"](raw) for name, raw in captures.items()})
        with self.assertRaises(ValueError), owned.open(folder / "run.output.private.bin") as stream:
            stream.write(b"a" * scope["CAPS"]["runReplies"])
            stream.write(b"b")

    def check_store_start_refusal(self, case, scope, data, task, run, slots, ids, journal_parent, count=57):
        ports = scope["main"].__globals__
        late = case.startswith("late-")
        supervisor = Mock()
        task.run.side_effect = AssertionError("unexpected foreground call")
        before = slots.copy()
        policy = json.loads(data["runProfile"])["spendingFile"]["filePolicy"]
        required = scope["spending_required_bytes"](policy)
        old_directory, read = ports["_directory_id"], ports["checked"]

        def change():
            if case == "manifest":
                def changed(path, cap, private):
                    if path == task.scratch / "manifest.private.json":
                        return b"changed"
                    return read(path, cap, private)
                ports["checked"] = changed
            elif case == "runtime":
                ports["binary_pin"] = Mock(return_value=scope["pin"](b"different"))
            elif case == "sources":
                ports["verify_sources"] = Mock(side_effect=ValueError("source mismatch"))
            elif case == "fixtures":
                ports["read_fixture_inputs"] = Mock(side_effect=ValueError("fixture mismatch"))
            elif case.endswith("parent"):
                ports["_directory_id"] = lambda p: (7, 91) if p == journal_parent else old_directory(p)
            elif case.endswith("space"):
                ports["spending_available_bytes"] = lambda _: required - 1
            elif case == "late-device":
                ports["spending_device_observation"] = Mock(return_value="FILE_DEVICE_DIFFERS")
            elif case == "late-slot":
                ids["started.private.json"] += 100
            elif case == "late-exchange":
                task.exchange_registered = None
            else:
                # The selected window opens at 998000 and closes before 1003900.
                ms = {"early": 997999, "closed": 1003900, "late-closed": 1003900}[case]
                ports["time"] = SimpleNamespace(monotonic=lambda: 10, time_ns=lambda: ms * 1000000)

        if late:
            supervisor.start.side_effect = change
        else:
            change()
        done, ready = threading.Event(), threading.Event()
        ports["threading"] = SimpleNamespace(Event=Mock(side_effect=(done, ready)), Thread=Mock(return_value=supervisor))

        def join():
            self.assertTrue(done.is_set() and ready.is_set())

        supervisor.join.side_effect = join
        with self.assertRaises(ValueError) as stopped:
            run(timeout=100)
        if case.endswith("space"):
            self.assertIsInstance(stopped.exception, scope["CapacityError"])
            self.assertEqual(stopped.exception.shortfall_bytes, 1)
        if case == "early" or case.endswith("closed"):
            self.assertEqual(str(stopped.exception), "MANAGED_STORE_START_WINDOW")
        ports["_directory_id"] = Mock(side_effect=AssertionError("reused reservation"))
        with self.assertRaises(ValueError):
            run(timeout=100)
        self.assertEqual((supervisor.start.call_count, supervisor.join.call_count), (int(late), int(late)))
        task.run.assert_not_called()
        task.record.assert_not_called()
        self.assertEqual(slots, before)
        self.assertEqual(len(slots), count)

    def execution_capture(self, scope, manifest, data, fault):
        # Use the real owner reservation, candidate flow, writers, final readback
        # and retention. Each declared process supplies only in-memory output.
        ports = scope["main"].__globals__
        pin, encode = scope["pin"], scope["canonical_line"]
        root = Path("/owned")
        folder = root / "linux-cli-acceptance"
        refusal = manifest["version"] == 12
        mode = "handoff-refusal" if refusal else "clean"
        manifest["fixturePins"].update({k: pin(v) for k, v in data.items()})
        manifest["fixturePins"]["rpcTls"] = pin(b"x" * scope["PRIVATE_FIXTURE_SIZES"]["rpcTls"][0])
        manifest["fixturePins"]["providerTls"] = pin(b"test-frame")
        raw = encode(manifest)
        system = SimpleNamespace(platform="linux", stdout=SimpleNamespace(buffer=io.BytesIO()), stderr=io.StringIO())
        slots, ids, retained, calls = {}, {}, {}, []
        read, probe, exchange, ledger = (ports[k] for k in ("checked", "bounded_stage", "exchange", "ledger_stage"))
        provider_ctor, rpc_ctor = ports["ProviderProcess"], ports["RpcFixtureProcess"]
        provider, rpc = provider_ctor.return_value, rpc_ctor.return_value
        stores = fault.startswith("stores-")
        journal_stop = fault.startswith("stores-journal-") and fault != "stores-journal-replaced"
        journal_request, journal_reply = scope["JOURNAL_REQUEST"], scope["JOURNAL_REPLY"]
        journal = root / "ledger/journal"
        state, marker = journal / "settlement-journal.json", journal / ".settlement-journal.initialized"
        journal_files = {}
        journal_ids = {state: 82, marker: 83}
        journal_ready = threading.Event()
        rev_request, rev_reply = scope["REVISION_REQUEST"], scope["REVISION_REPLY"]
        replies = [threading.Event() for _ in range(7)]
        versions = 2 if fault == "stores-direct" else 3
        changes = []
        # Revision at which the owner stops and the only allowed observation.
        interruptions = {
            "stores-before-swap": (1, "STAGED"), "stores-lost-ack": (1, "EXCHANGED"),
            "stores-second-swap": (2, "EXCHANGED"), "stores-old-image": (1, "UNKNOWN"),
            "stores-prior-drift": (2, "UNKNOWN"), "stores-mtime-drift": (1, "UNKNOWN"),
            "stores-request-drift": (1, "UNKNOWN"), "stores-extra-name": (1, "UNKNOWN"),
            "stores-selection-drift": (1, "UNKNOWN"), "stores-reply-drift": (1, "UNKNOWN"),
            "stores-open-receipt": (1, "UNKNOWN"),
        }
        stop_at, layout = interruptions.get(fault, (0, None))
        attempts = []
        foreground_returned = False
        live_drop, sampled = threading.Event(), threading.Event()

        def swap(live, candidate, *, expected_live, expected_candidate):
            left, right = root / live, root / candidate
            self.assertEqual(left, state)
            self.assertEqual((observe(left), observe(right)), (expected_live, expected_candidate))
            attempts.append(candidate)
            if fault == "stores-before-swap":
                return False
            changes.append(candidate)
            for mapping in (journal_files, journal_ids):
                mapping[left], mapping[right] = mapping[right], mapping[left]
            if len(changes) != stop_at:
                return True
            if fault == "stores-old-image":
                journal_files[right] = b"x" * len(journal_files[right])
            elif fault == "stores-prior-drift":
                first = journal / ".settlement-journal.1.pending"
                journal_files[first] = b"x" * len(journal_files[first])
            elif fault == "stores-extra-name":
                journal_files[journal / "unexpected"] = b""
            elif fault == "stores-request-drift":
                slots[rev_request] = slots[rev_request].replace(b"reserve 1 ", b"reserve 2 ")
            if fault in ("stores-old-image", "stores-mtime-drift"):
                return True  # Even a positive acknowledgement needs independent checks.
            raise OSError("unconfirmed exchange")

        def revision_message(raw, response):
            index = slots[rev_request].count(b"\n")
            slots[rev_request] += raw
            self.assertTrue(replies[index].wait(2))
            self.assertEqual(slots[rev_reply].splitlines(True)[-1], response)

        def revisions():
            for n in range(1, versions + 1):
                image = encode(dict(revision=n))
                sha = pin(image)["sha256"]
                old_sha = pin(journal_files[state])["sha256"]
                previous = journal_ids[state]
                line = f"reserve {n} {previous} {old_sha} {len(image)} {sha}\n".encode()
                revision_message(line, f"reserve {n} {83 + n}:201\n".encode())
                path = journal / f".settlement-journal.{n}.pending"
                self.assertEqual(journal_files[path], b"")
                journal_files[path] = image
                request = f"exchange {n} {83 + n} 201 201\n".encode()
                if n == stop_at or fault == "stores-stale-candidate":
                    slots[rev_request] += request.replace(b" 201 201", b" 202 201") if fault == "stores-stale-candidate" else request
                    self.assertTrue(rejected.wait(2))
                    raise ValueError("refused exchange")
                revision_message(request, f"exchange {n} {sha}\n".encode())
                self.assertEqual(journal_files[state], image)
            if fault == "stores-edited-history":
                slots[rev_request] = slots[rev_request].replace(b"reserve 1 ", b"reserve 2 ")

        managed = stores or fault.startswith("allocation-")
        request, reply = scope["PAYER_REQUEST"], scope["PAYER_REPLY"]
        store_request, store_reply = scope["STORE_REQUEST"], scope["STORE_REPLY"]
        spending_request, spending_reply = scope["SPENDING_REQUEST"], scope["SPENDING_REPLY"]
        spending = root / "spending.sqlite"
        spent = threading.Event()
        observer_request, observer_reply = scope["OBSERVER_REQUEST"], scope["OBSERVER_REPLY"]
        observer = root / ("funding-observer-" + "a" * 64 + ".sqlite")
        observed = threading.Event()
        store_paths = (root / "service.sqlite", root / "intake.sqlite")
        credential_reads = []
        messages = [threading.Event(), threading.Event()]
        initialized = set()
        allocated = []
        durable = {}
        sidecars = set()
        queue = JournalQueue()
        if fault == "stores-watch-failed":
            queue.watch = Mock(return_value=-1)
        answered = threading.Event()
        payer = root / "payer.sqlite"
        payer_journal_visible = threading.Event()
        payer_sampled = threading.Event()

        def write(relative, value, *, disposable):
            path = root / relative
            self.assertFalse(disposable)
            if stores and path in (payer, spending, *store_paths, observer) and fault != "stores-no-create":
                queue.emit(path, 0x100)
            if stores and path in (state, marker):
                self.assertEqual(allocated, [payer])
                self.assertIn("rpc-fixture", calls)
                self.assertFalse(provider.start.called or credential_reads)
                self.assertEqual((path, value), (marker, b"") if journal_files else (state, INITIAL_JOURNAL.encode()))
                self.assertNotIn(path, journal_files)
                journal_files[path] = value
                return path
            if stores and path.parent == journal and path.name.endswith(".pending"):
                self.assertEqual(allocated, [payer, *store_paths, spending, observer])
                self.assertNotIn(path, journal_files)
                self.assertEqual(path.name, f".settlement-journal.{len(changes) + 1}.pending")
                self.assertEqual(value, b"")
                journal_ids[path] = 84 + len(changes)
                journal_files[path] = value
                return path
            if stores and path == observer:
                self.assertEqual(allocated, [payer, *store_paths, spending])
                self.assertIn(spending, initialized)
                self.assertNotIn("observer-preparation", calls)
                self.assertEqual(value, b"")
                allocated.append(path)
                return path
            if stores and path == spending:
                self.assertEqual(allocated, [payer, *store_paths])
                self.assertIn("provider", calls)
                self.assertTrue(credential_reads)
                self.assertEqual(value, b"")
                allocated.append(path)
                return path
            if stores and path in store_paths:
                self.assertEqual(allocated, [payer, *store_paths[:store_paths.index(path)]])
                self.assertEqual(value, b"")
                self.assertIn("provider-journal", calls)
                self.assertNotIn("run", calls)
                allocated.append(path)
                return path
            if managed and path == payer:
                self.assertEqual((calls, value, allocated), (["preflight", "offer-refusal"], b"", []))
                if fault == "allocation-failure":
                    raise OSError("declared refusal")
                allocated.append(path)
                return path
            self.assertEqual(path.parent, folder)
            self.assertNotIn(path.name, slots)
            if fault == "short-reservation" and len(slots) == 5:
                raise OSError("declared write stop")
            slots[path.name] = value
            ids[path.name] = len(slots) + 1
            return path

        def image(path):
            if path.parent == journal:
                return journal_files[path]
            self.assertIn(path, allocated)
            return bytes([allocated.index(path)]) * (4096 if path == payer else 8192)

        def preserve(path, *, expected_sha=None, expected_bytes):
            if stores and path.parent != folder:
                self.assertFalse(slots)
                self.assertNotIn(path, durable)
                self.assertEqual(task.record.call_args.args[0], "linux-store-plan.json")
                raw_image = image(path)
                self.assertEqual(pin(raw_image), dict(sha256=expected_sha, bytes=expected_bytes))
                durable[path] = raw_image
                if path.parent == journal:
                    del journal_files[path]
                if path == marker:
                    if fault == "stores-retain-sidecar":
                        sidecars.add(spending.with_name(spending.name + "-journal"))
                    if fault == "stores-retain-reappeared":
                        journal_files[marker] = b""
                if path == payer and fault == "stores-retain-wrong":
                    return pin(b"X" * len(raw_image))
                return pin(raw_image)
            if managed and path == payer:
                self.assertEqual((expected_bytes, allocated, slots), (4096, [payer], {}))
                retained["payer"] = b"D" * 4096
                self.assertEqual(expected_sha, pin(retained["payer"])["sha256"])
                return pin(retained["payer"])
            self.assertEqual(path.parent, folder)
            retained[path.name] = slots.pop(path.name)
            self.assertEqual(pin(retained[path.name]), dict(sha256=expected_sha, bytes=expected_bytes))
            return pin(retained[path.name])

        def checked(path, cap, private):
            if stores and path in journal_files:
                self.assertTrue(private)
                self.assertEqual(len(journal_files[path]), cap)
                if path == state and fault == "stores-journal-content" and journal_ready.is_set():
                    return b" " * cap
                return journal_files[path]
            if path == Path("/objects/preflight"):
                self.assertEqual((cap, private), (8192, True))
                return retained["preflight.stdout.private.json"]
            if managed and path == payer:
                self.assertEqual((cap, private), (scope["EMPTY_PAYER_CAP"], True))
                return (b"E" if fault == "allocation-content" and slots["result.private.json"] else b"D") * 4096
            if path.parent == folder:
                self.assertTrue(private)
                self.assertLessEqual(len(slots[path.name]), cap)
                return slots[path.name]
            if path == root / "manifest.private.json":
                return raw
            if path == root / scope["FILES"]["providerTls"]:
                return b"test-frame"
            if path == root / scope["FILES"]["credential"]:
                credential_reads.append(path)
            return read(path, cap, private)

        def info(path, cap, private):
            if path == root / scope["FILES"]["runProfile"]:
                return SimpleNamespace(st_dev=7)
            size = len(slots[path.name])
            if size > cap:
                raise ValueError("occupied")
            return SimpleNamespace(st_dev=7, st_ino=ids[path.name], st_uid=12, st_nlink=1,
                                   st_mode=stat.S_IFREG | 0o600, st_size=size, st_mtime_ns=10, st_ctime_ns=11)

        def record(outdir, name, *, bounded=False):
            calls.append(name)
            self.assertIsInstance(outdir, scope["_ExecutionOutputs"])
            writer = scope["evidence_writer"](outdir)
            for kind in ("process", "stdout", "stderr", "output"):
                if kind == "output" and (bounded or name == "rpc-fixture"):
                    continue
                ext = "json" if kind == "process" or (bounded and kind == "stdout") else "bin"
                key = f"{name}.{kind}.private.{ext}"
                if key == "provider.stderr.private.bin" and fault == "missing":
                    continue
                payload = b"{}\n" if kind == "process" else b""
                if name == "observer-preparation" and kind == "stdout":
                    payload = encode(dict(authority="NONE", status="RETAINED_OBSERVER_READY", version=1))
                elif bounded and kind == "stdout" and (name not in ("ledger-before", "ledger-after") or refusal):
                    payload = read(folder / key, 65536, True)
                if key in ("run.output.private.bin", "recovery.output.private.bin"):
                    payload = b"r" * 70000
                with writer(outdir / key) as stream:
                    stream.write(payload[:5])
                    stream.flush()
                    stream.write(payload[5:])
            if name == "recovery":
                if fault == "extra":
                    slots["other"] = b"unknown"
                if fault == "rewritten":
                    slots["run.output.private.bin"] = b"s" * 70000
            if name == "offer-refusal" and fault == "refusal-drift":
                slots["offer-refusal.process.private.json"] = b"[]\n"
            if (name, fault) in (("preflight", "preflight-drift"), ("payer-setup", "payer-drift")):
                # Still valid JSON. It must match the captured bytes before use.
                slots[name + ".stdout.private.json"] += b" "

        def stage(*args, **kwargs):
            if managed and args[6] == "payer-setup":
                with contextlib.ExitStack() as stack:
                    self.assertEqual(args[2].payer_descriptors(stack), (11, 12))
                    self.assertFalse(allocated)
                    digest = "0" * 64 if fault == "allocation-message" else pin(data["runProfile"])["sha256"]
                    slots[request] = (digest + "\n").encode()
                    if not answered.wait(timeout=2):
                        raise ValueError("owner refused")
                    if fault == "stores-ok":
                        # Keep the simulated file visible for a full supervisor
                        # pass. The provider journal reply follows that pass.
                        payer_journal_visible.set()
                        queue.emit(payer, 0x100, "-journal")
                        self.assertTrue(payer_sampled.wait(2))
                    elif stores:
                        queue.cycle(payer)
                    if fault == "allocation-changed-reply":
                        slots[reply] = b"7:43:201\n"
            if args[6] != "observer-preparation":
                probe(*args, **kwargs)
            record(args[2], args[6], bounded=True)
            if args[6] == "observer-preparation" and fault == "stores-observer-probe":
                slots[observer_reply] = b"observer 7:46:202\n"

        def buyer(*args, **kwargs):
            if stores and args[3] == "provider-journal":
                with contextlib.ExitStack() as stack:
                    self.assertEqual(args[2].journal_descriptors(stack), (11, 17))
                slots[journal_request] = f"journal {pin(args[4])['sha256']}\n".encode()
                self.assertTrue(journal_ready.wait(2))
                if fault == "stores-ok":
                    payer_journal_visible.clear()
                    queue.emit(payer, 0x200, "-journal")
                self.assertEqual(slots[journal_reply], b"journal 81:82:83\n")
                if fault == "stores-journal-reply":
                    slots[journal_reply] = b"journal 81:82:84\n"
                if fault == "stores-journal-extra":
                    journal_files[journal / "extra"] = b""
            if stores and args[3] == "run":
                outdir = args[2]
                with contextlib.ExitStack() as stack:
                    self.assertEqual(outdir.spending_descriptors(stack), (11, 14))
                slots[spending_request] = f"spending {pin(args[4])['sha256']}\n".encode()
                self.assertTrue(spent.wait(2))
                self.assertEqual(slots[spending_reply], b"spending 7:43:201\n")
                initialized.add(spending)
                queue.cycle(spending)
                outdir.check_spending()
                digest = pin(data["providerProfile"])["sha256"]
                selected = hashlib.sha256((digest + "\n" + observer.name).encode("ascii")).hexdigest()
                slots[observer_request] = f"observer {selected}\n".encode()
                self.assertTrue(observed.wait(2))
                self.assertEqual(slots[observer_reply], b"observer 7:46:201\n")
                if fault != "stores-events-missing":
                    queue.cycle(observer)
                if fault != "stores-observer-empty":
                    initialized.add(observer)
                if fault not in ("stores-observer-reply", "stores-observer-empty", "stores-spending-reply"):
                    revisions()
                if fault == "stores-observer-reply":
                    slots[observer_reply] = b"observer 7:47:201\n"
                if fault == "stores-spending-reply":
                    slots[spending_reply] = b"spending 7:43:202\n"
            # The runner prepares the observer before handoff and its first file sample.
            if args[3] == "run":
                kwargs["prepare_observer"]()
            result = exchange(*args, **kwargs)
            record(args[2], args[3])
            return result

        def stopped(*args):
            result = ledger(*args)
            record(args[2], args[6], bounded=True)
            if fault == "stores-before-recovery" and args[6] == "ledger-before":
                sidecars.add(spending.with_name(spending.name + "-other"))
            return result

        rejected = threading.Event()

        def stream(path, flags):
            if stores and flags == "rb" and path.parent != folder:
                class Image(io.BytesIO):
                    def fileno(self):
                        return path
                content = image(path)
                if path == payer and fault == "stores-retain-short":
                    content = content[:-1]
                if path == payer and fault == "stores-retain-long":
                    content += b"X"
                if path == state and fault == "stores-retain-history":
                    content = b"X" * len(content)
                return Image(content)
            if stores and path.name == rev_request:
                return contextlib.nullcontext(SimpleNamespace(fileno=lambda: 18))
            if stores and path.name == rev_reply:
                class RevisionReplies(io.BytesIO):
                    def flush(self):
                        slots[rev_reply] = self.getvalue()
                        replies[slots[rev_reply].count(b"\n") - 1].set()

                    def close(self):
                        rejected.set()
                        super().close()
                return RevisionReplies()
            if stores and path.name in (spending_reply, observer_reply):
                class SingleReply(io.BytesIO):
                    def flush(self):
                        slots[path.name] = self.getvalue()
                        (spent if path.name == spending_reply else observed).set()
                return SingleReply()
            if stores and path.name == store_reply:
                class Replies(io.BytesIO):
                    def flush(self):
                        slots[store_reply] = self.getvalue()
                        messages[slots[store_reply].count(b"\n") - 1].set()
                return Replies()
            if stores and path.name == journal_reply:
                class JournalReply(io.BytesIO):
                    def close(self):
                        if not self.closed:
                            slots[journal_reply] = self.getvalue()
                            journal_ready.set()
                        super().close()
                return JournalReply()
            if managed and path.name in (request, journal_request, store_request, spending_request, observer_request):
                return contextlib.nullcontext(SimpleNamespace(fileno=lambda: 16 if path.name == observer_request else 11))
            if managed and path.name == reply:
                class Answer(io.BytesIO):
                    def close(self):
                        if not self.closed:
                            slots[reply] = self.getvalue()
                            answered.set()
                        super().close()
                return Answer()
            stop = fault == "short-write" and path.name == "result.private.json"
            return capture_file(slots, path.name, incomplete="short" if stop else None)

        task = SimpleNamespace(scratch=root, write=write, preserve=preserve, record=Mock(),
                               store=SimpleNamespace(object=Mock()))
        if stores and fault != "stores-no-exchange":
            task.exchange_registered = swap

            def readback(digest, *, expected_bytes):
                if durable:
                    self.assertEqual(len(durable), 7 + versions)
                    self.assertIn(dict(sha256=digest, bytes=expected_bytes), [pin(value) for value in durable.values()])
                    if fault == "stores-retain-readback":
                        raise ValueError("STORE_READBACK")
                    if fault == "stores-retain-late-sidecar" and digest == pin(durable[observer])["sha256"]:
                        sidecars.add(observer.with_name(observer.name + "-journal"))

            task.store.object.side_effect = readback
        files = SimpleNamespace(**vars(ports["os"]), fsencode=lambda name: name.encode(),
                                O_WRONLY=1, O_APPEND=2, O_NONBLOCK=4, O_NOFOLLOW=8, O_RDONLY=0,
                                open=lambda path, flags: {reply: 12, store_reply: 13, spending_reply: 14, observer_reply: 15,
                                                         journal_reply: 17, rev_reply: 19}.get(path.name, path)
                                if not flags & 1 else path,
                                fstat=lambda path: image_stat(path) if isinstance(path, Path) and path.parent != folder
                                else info({12: folder / reply, 13: folder / store_reply,
                                                        14: folder / spending_reply, 15: folder / observer_reply, 17: folder / journal_reply,
                                                        19: folder / rev_reply}.get(path, path), 0, True),
                                fdopen=stream, close=Mock(), lockf=Mock(), F_TLOCK=2)
        directory = SimpleNamespace(st_dev=7, st_ino=1, st_uid=12, st_mode=stat.S_IFDIR | 0o700)
        with patch.dict(ports, sys=system, os=files, read_manifest=scope["read_manifest"], checked=checked,
                        _open_journal_queue=queue.open,
                        checked_stat=info, bounded_stage=stage, exchange=buyer, ledger_stage=stopped,
                        fresh_file=Mock(side_effect=AssertionError), save=Mock(side_effect=AssertionError),
                        _sync_owner_entry=Mock(),
                        private_store_directory=lambda p: SimpleNamespace(st_dev=7, st_ino={root: 1, journal: 81}.get(p, 2))), \
                patch.object(Path, "stat", return_value=directory), \
                patch.object(Path, "iterdir", lambda path: iter(journal_files) if path == journal
                             else (path / name for name in slots) if path == folder
                             else (entry for entry in sidecars if entry.parent == path)):
            options = dict(python="/runtime/python", manifest_sha256=pin(raw)["sha256"], mode=mode)
            if managed:
                original = ports["database_identity"]

                def image_stat(path):
                    device, inode, uid, mode, size, mtime, ctime = observe(path)
                    return SimpleNamespace(st_dev=device, st_ino=inode, st_uid=uid, st_mode=mode, st_nlink=1,
                                           st_size=size, st_mtime_ns=mtime, st_ctime_ns=ctime)

                def observe(path):
                    self.assertNotIn(path, durable)
                    if stores and path in journal_files:
                        if fault == "stores-open-receipt":
                            self.assertFalse(foreground_returned)
                        inode = journal_ids[path]
                        if ((fault == "stores-journal-file" and journal_ready.is_set() and path == marker)
                                or (fault == "stores-closed-journal" and provider.close.called and path == state)
                                or (fault == "stores-journal-replaced" and slots["result.private.json"] and path == state)):
                            inode = 99
                        mtime = 101 if fault == "stores-mtime-drift" and changes and path == state else 100
                        if fault == "stores-retain-changed" and path == state and marker in durable:
                            mtime += 1
                        # The last exchange may change ctime on either name.
                        moved = stop_at and len(changes) == stop_at and path in (state, root / changes[-1])
                        return (7, inode, 12, stat.S_IFREG | 0o600, len(journal_files[path]), mtime, 202 if moved else 201)
                    if stores and path == observer:
                        self.assertIn(observer, allocated)
                        inode = 47 if fault == "stores-observer-replaced" and slots.get("result.private.json") else 46
                        return (7, inode, 12, stat.S_IFREG | 0o600, 8192 if path in initialized else 0, 100, 201)
                    if stores and path == spending:
                        self.assertIn(spending, allocated)
                        inode = 47 if fault == "stores-spending-replaced" and slots.get("result.private.json") else 43
                        return (7, inode, 12, stat.S_IFREG | 0o600, 8192 if path in initialized else 0, 100, 201)
                    if stores and path in store_paths and (not provider.start.called or "provider" not in calls
                                                          or slots.get("result.private.json") or foreground_returned):
                        self.assertIn(path, allocated)
                        inode = 44 + store_paths.index(path)
                        if fault == "stores-replaced" and slots["result.private.json"]:
                            inode += 1
                        return (7, inode, 12, stat.S_IFREG | 0o600, 8192 if path in initialized else 0, 100, 201)
                    if path != payer:
                        return original(path)
                    if stores and "provider" in calls and not slots.get("result.private.json") and not foreground_returned:
                        return original(path)
                    self.assertEqual(allocated[:1], [payer])
                    if "payer-setup" in calls:
                        inode, size = (43 if fault == "allocation-replaced" else 42), (0 if fault == "allocation-empty" else 4096)
                    else:
                        inode, size = 42, int(fault == "allocation-nonempty")
                    return (7, inode, 12, stat.S_IFREG | 0o600, size, 100, 201)

                def foreground(argv, **kwargs):
                    nonlocal foreground_returned
                    self.assertEqual(kwargs, dict(stdout_limit=65536, timeout=100, retain_argv=True))
                    self.assertEqual(argv, command)
                    self.assertEqual(len(slots), 57 if stores else 16)
                    system.argv = argv[4:]
                    code = scope["cli"]()
                    if stores:
                        if fault == "stores-space-live":
                            self.assertEqual(len(changes), 3)
                            live_drop.set()
                            self.assertTrue(sampled.wait(2))
                            live_drop.clear()
                        queue.close.assert_not_called()
                        if fault == "stores-events-overflow":
                            queue.blocks.append(notification(-1, 0x4000))
                        if fault == "stores-events-orphan":
                            queue.emit(observer, 0x100, "-journal")
                        if fault == "stores-events-rename":
                            queue.emit(payer, 0x40, "-journal")
                        if fault == "stores-events-wal":
                            queue.emit(spending, 0x100, "-wal")
                            queue.emit(spending, 0x200, "-wal")
                        if fault == "stores-no-create":
                            self.assertEqual(code, 1)
                            self.assertFalse(slots[reply] or answered.is_set() or credential_reads)
                            provider.start.assert_not_called()
                        elif journal_stop:
                            self.assertEqual(code, 1)
                            provider.start.assert_not_called()
                            self.assertFalse(credential_reads)
                        elif stop_at or fault == "stores-stale-candidate":
                            self.assertEqual(code, 1)
                            self.assertNotIn("recovery", calls)
                        elif fault in ("stores-rollback", "stores-before-recovery"):
                            self.assertEqual(code, 1)
                            self.assertIn("stage=" + ("STOPPED_STORES" if fault == "stores-rollback" else "RECOVERY"),
                                          system.stderr.getvalue())
                            self.assertEqual("ledger-before" in calls, fault == "stores-before-recovery")
                            self.assertNotIn("recovery", calls)
                            self.assertFalse(slots["result.private.json"])
                        elif fault in ("stores-closed-journal", "stores-edited-history"):
                            self.assertEqual(code, 1)
                            self.assertTrue(provider.close.called)
                            self.assertNotIn("recovery", calls)
                            self.assertFalse(slots["result.private.json"])
                        elif fault in ("stores-observer-reply", "stores-observer-empty", "stores-observer-probe"):
                            self.assertEqual(code, 1)
                            self.assertEqual("observer-preparation" in calls, fault == "stores-observer-probe")
                            self.assertNotIn("recovery", calls)
                            provider.activate.assert_not_called()
                        elif fault == "stores-spending-reply":
                            self.assertEqual(code, 1)
                            self.assertNotIn("recovery", calls)
                        elif fault == "stores-reply":
                            self.assertEqual(code, 1)
                            self.assertFalse(credential_reads)
                            self.assertNotIn("run", calls)
                        else:
                            self.assertEqual((code, system.stderr.getvalue()), (0, ""))
                            self.assertTrue(credential_reads)
                            self.assertIn("recovery", calls)
                        if fault == "stores-selection-drift":
                            slots["selection.private.json"] = b"x" * len(slots["selection.private.json"])
                        if fault == "stores-reply-drift":
                            slots[rev_reply] = slots[rev_reply].replace(b":201", b":202")
                        if fault.startswith("stores-orphan-"):
                            index, suffix = fault.removeprefix("stores-orphan-").split("-")
                            db = (payer, spending, *store_paths, observer)[int(index)]
                            sidecars.add(db.with_name(db.name + "-" + suffix))
                        foreground_returned = True
                        return dict(state="STREAMS_UNKNOWN" if fault == "stores-open-receipt" else "COMPLETE",
                                    actual_exit=code, output_complete=True, reason=None, argv=argv,
                                    stdout=pin(system.stdout.buffer.getvalue()), stderr=pin(b""))
                    rpc.start.assert_not_called()
                    provider_ctor.assert_not_called()
                    if fault in ("allocation-message", "allocation-occupied", "allocation-failure", "allocation-nonempty",
                                 "allocation-changed-reply"):
                        self.assertEqual(code, 1)
                    else:
                        self.assertEqual((code, system.stderr.getvalue()), (0, ""))
                        self.assertEqual(calls, ["preflight", "offer-refusal", "payer-setup"])
                    return dict(state="COMPLETE", actual_exit=1 if fault == "allocation-child" else code,
                                output_complete=True, reason=None, argv=argv,
                                stdout=pin(system.stdout.buffer.getvalue()), stderr=pin(b""))

                task.run = Mock(side_effect=foreground)
                ports["database_identity"] = observe
                if stores:
                    ports["check_reserved_siblings"] = scope["check_reserved_siblings"]
                if fault == "allocation-occupied":
                    ports["optional_lstat"] = lambda path: True if path == payer and slots.get(request) else None
                rpc.start.side_effect = self.record_start(
                    rpc.start.side_effect, lambda: record(rpc_ctor.call_args.args[0], "rpc-fixture"))
                def start():
                    outdir = provider_ctor.call_args.args[2]
                    if stores:
                        with contextlib.ExitStack() as stack:
                            self.assertEqual(outdir.provider_descriptors(stack), (11, 13, 16, 15, 18, 19))
                        digest = pin(data["providerProfile"])["sha256"]
                        revision_message(f"revision {digest}\n".encode(), b"revision 81:82:83\n")
                        expected = b""
                        for index, role in enumerate(("service", "intake")):
                            slots[store_request] += f"{role} {digest}\n".encode()
                            self.assertTrue(messages[index].wait(2))
                            expected += f"{role} 7:{44 + index}:201\n".encode()
                            self.assertEqual(slots[store_reply], expected)
                            initialized.add(store_paths[index])
                            queue.cycle(store_paths[index])
                        queue.cycle(store_paths[0])
                        if fault == "stores-reply":
                            slots[store_reply] = expected.replace(b"7:45:", b"7:46:")
                    record(outdir, "provider")

                provider.start.side_effect = self.record_start(provider.start.side_effect, start)
                del options["mode"]
                if fault == "stores-no-exchange":
                    with self.assertRaisesRegex(ValueError, "MANAGED_JOURNAL_EXCHANGE_UNAVAILABLE"):
                        scope["prepare_candidate_store_evidence"](task, **options)
                    task.run.assert_not_called()
                    task.record.assert_not_called()
                    self.assertFalse(slots or allocated or retained or calls or credential_reads)
                    return
                if fault.startswith("allocation-start-"):
                    role, case = fault.removeprefix("allocation-start-").split("-", 1)
                    command, run = scope["prepare_candidate_" + role + "_setup"](task, **options)
                    self.assertEqual(command[5], "--check-owner-payer")
                    self.check_store_start_refusal(case, scope, data, task, run, slots, ids, journal.parent, count=16)
                    self.assertFalse(allocated or retained or calls or credential_reads)
                    return
                if stores:
                    measure = ports["spending_available_bytes"]
                    required = scope["spending_required_bytes"](json.loads(data["runProfile"])["spendingFile"]["filePolicy"])
                    owner = threading.current_thread()

                    if fault == "stores-ok":
                        lookup = ports["optional_lstat"]

                        def sample_info(path):
                            if payer_journal_visible.is_set() and path == payer.with_name(payer.name + "-journal"):
                                payer_sampled.set()
                                return queue.metadata(1536)
                            return lookup(path)

                        ports["optional_lstat"] = sample_info

                    def space(profile):
                        available = measure(profile)
                        if live_drop.is_set():
                            sampled.set()
                            return required - 17
                        if foreground_returned and threading.current_thread() is owner:
                            if fault == "stores-lost-ack":
                                self.fail("The unconfirmed exchange must be reconciled first")
                            if fault == "stores-ok" and len(retained) == 23:
                                return required
                            if ((fault == "stores-space-exit" and not retained)
                                    or (fault == "stores-space-capture" and len(retained) == 23)
                                    or (fault == "stores-space-capture-end" and len(retained) == 57)
                                    or (fault == "stores-space-plan" and task.record.called)
                                    or (fault == "stores-space-image" and len(durable) == 2)
                                    or (fault == "stores-space-end" and task.store.object.call_count == 12)):
                                return required - 17
                        return available

                    ports["spending_available_bytes"] = space
                    command, run = scope["prepare_candidate_store_evidence"](task, **options)
                    self.assertEqual(command[5], "--execute-owner-stores")
                    self.assertFalse(allocated or calls)
                    if fault == "stores-watch-failed":
                        with self.assertRaisesRegex(ValueError, "MANAGED_SQLITE_WATCH_UNAVAILABLE"):
                            run(timeout=100)
                        with self.assertRaises(ValueError):
                            run(timeout=100)
                        task.run.assert_not_called()
                        task.record.assert_not_called()
                        queue.close.assert_called_once()
                        self.assertFalse(allocated or retained or durable)
                        return
                    if fault.startswith("stores-start-"):
                        self.check_store_start_refusal(fault.removeprefix("stores-start-"), scope, data, task,
                                                       run, slots, ids, journal.parent)
                        self.assertFalse(allocated or retained or calls or credential_reads)
                        return
                    if fault in ("stores-ok", "stores-direct"):
                        result = run(timeout=100)
                        self.assertEqual(result["status"], "RUNNER_EVIDENCE_MATCHED")
                        self.assertEqual(result["productAcceptance"], "NOT_ESTABLISHED")
                        self.assertEqual(len(retained), 57)
                        self.assertEqual(len(changes), versions)
                        self.assertEqual(retained[rev_reply].count(b"\n"), 1 + versions * 2)
                        self.assertEqual(retained[journal_reply], b"journal 81:82:83\n")
                        self.assertFalse(journal_files)
                        self.assertEqual(len(durable), 7 + versions)
                        self.assertEqual(durable[marker], b"")
                        self.assertEqual(durable[state], encode(dict(revision=versions)))
                        plan = task.record.call_args_list[-2].args[1]
                        complete = result["retainedStores"]
                        capacity = complete["spendingCapacity"]
                        self.assertGreater(capacity["samples"], 57 + len(durable))
                        self.assertEqual(capacity["baseRequiredBytes"], str(required))
                        self.assertEqual(capacity["minimumAvailableBytes"], str(required + (4096 if versions == 2 else 0)))
                        self.assertEqual(capacity["minimumStage"], "STORE_START" if versions == 2 else "CAPTURE")
                        self.assertEqual(complete["canonicalPlanSha256"], pin(encode(plan))["sha256"])
                        self.assertEqual(complete["images"], plan["images"])
                        events = complete["sqliteJournalEvents"]
                        self.assertEqual(events, plan["sqliteJournalEvents"])
                        self.assertEqual(events["version"], 2)
                        self.assertGreater(events["sizeSampling"]["passes"], 0)
                        sizes = events["sizeSampling"]["byRole"]
                        self.assertEqual(set(sizes), set(scope["DATABASE_ROLES"]))
                        for role, row in sizes.items():
                            if fault == "stores-ok" and role == "payer":
                                self.assertGreaterEqual(row["samples"], 1)
                                self.assertLessEqual(row["samples"], events["sizeSampling"]["passes"])
                                self.assertEqual((row["sampledCycles"], row["maximumLogicalBytes"]), (1, "1536"))
                            else:
                                self.assertEqual(row, dict(samples=0, sampledCycles=0, maximumLogicalBytes=None))
                        self.assertEqual(events["observedCycles"], dict(payer=1, spending=1, service=2, intake=1, observer=1))
                        self.assertEqual(events["source"], "LINUX_INOTIFY")
                        self.assertRegex(events["eventOrderSha256"], "^[a-f0-9]{64}$")
                        self.assertFalse(queue.blocks)
                        self.assertEqual(plan["closedStoresSha256"], result["closedStoresSha256"])
                        self.assertEqual(plan["result"], pin(retained["result.private.json"]))
                        self.assertEqual(plan["images"]["journalMarker"], pin(b""))
                        self.assertEqual(len(complete["images"]), len(durable))
                        self.assertEqual(task.store.object.call_count, 2 + len(durable))
                        self.assertEqual(complete["status"], "STOPPED_IMAGES_RETAINED")
                        self.assertEqual(complete["productAcceptance"], "NOT_ESTABLISHED")
                        task.record.assert_called_with("linux-store-retention.json", complete)
                        for role, path in zip(scope["DATABASE_ROLES"], (payer, spending, *store_paths, observer), strict=True):
                            self.assertEqual(plan["images"][role], pin(durable[path]))
                        for n in range(1, versions + 1):
                            expected = INITIAL_JOURNAL.encode() if n == 1 else encode(dict(revision=n - 1))
                            self.assertEqual(durable[journal / f".settlement-journal.{n}.pending"], expected)
                            self.assertEqual(plan["images"][f"journal{n-1}"], pin(expected))
                        self.assertEqual(plan["images"][f"journal{versions}"], pin(durable[state]))
                        self.assertEqual(retained[observer_reply], b"observer 7:46:201\n")
                        self.assertEqual(retained[spending_reply], b"spending 7:43:201\n")
                        self.assertEqual(retained[store_reply], b"service 7:44:201\nintake 7:45:201\n")
                    elif fault.startswith("stores-space-"):
                        with self.assertRaises(scope["CapacityError"]) as caught:
                            run(timeout=100)
                        stage, captures, images, records = {
                            "live": ("FOREGROUND", 0, 0, 0), "exit": ("FOREGROUND_EXIT", 0, 0, 0),
                            "capture": ("CAPTURE", 23, 0, 0), "capture-end": ("CAPTURE_RECEIPT", 57, 0, 0),
                            "plan": ("STORE_PLAN", 57, 0, 1), "image": ("STORE_IMAGE", 57, 2, 2),
                            "end": ("STORE_RECEIPT", 57, 10, 2),
                        }[fault.removeprefix("stores-space-")]
                        error = caught.exception
                        self.assertEqual((error.stage, error.required_bytes, error.available_bytes, error.shortfall_bytes),
                                         (stage, required, required - 17, 17))
                        self.assertEqual((len(retained), len(slots), len(durable)), (captures, 57 - captures, images))
                        self.assertEqual([call.args[0] for call in task.record.call_args_list],
                                         ["linux-cli-acceptance.json", "linux-store-plan.json"][:records])
                    elif fault.startswith("stores-retain-"):
                        with self.assertRaises(ValueError):
                            run(timeout=100)
                        held = fault.removeprefix("stores-retain-")
                        count = {"short": 0, "long": 0, "history": 0, "wrong": 6, "sidecar": 1,
                                 "changed": 1, "reappeared": 1, "readback": 10, "late-sidecar": 10}[held]
                        self.assertEqual(len(retained), 57)
                        self.assertEqual(len(durable), count)
                        self.assertEqual([call.args[0] for call in task.record.call_args_list],
                                         ["linux-cli-acceptance.json"] + (["linux-store-plan.json"] if count else []))
                    else:
                        with self.assertRaises(ValueError) as caught:
                            run(timeout=100)
                        if fault.startswith("stores-events-") or fault == "stores-no-create":
                            expected = {"stores-events-overflow": "EVENT_OVERFLOW", "stores-events-wal": "UNEXPECTED_ENTRY",
                                        "stores-events-rename": "UNEXPECTED_ENTRY", "stores-no-create": "CREATE_UNOBSERVED"}
                            self.assertEqual(str(caught.exception), "MANAGED_SQLITE_" + expected.get(fault, "EVENTS_INCOMPLETE"))
                        if stop_at:
                            self.assertEqual(str(caught.exception), "MANAGED_JOURNAL_HELD_LAYOUT_" + layout)
                            self.assertEqual(len(attempts), stop_at)
                            self.assertEqual(len(changes), 0 if fault == "stores-before-swap" else stop_at)
                            self.assertEqual(slots[rev_reply].count(b"\n"), 2 * stop_at)
                            self.assertIn(journal / f".settlement-journal.{stop_at}.pending", journal_files)
                        self.assertFalse(retained)
                        task.record.assert_not_called()
                    if fault == "stores-stale-candidate":
                        self.assertFalse(attempts)
                        self.assertIn(journal / ".settlement-journal.1.pending", journal_files)
                    queue.close.assert_called_once()
                    if journal_stop or fault == "stores-no-create":
                        self.assertEqual(allocated, [] if fault == "stores-journal-state" else [payer])
                    else:
                        self.assertEqual(allocated, [payer, *store_paths] + ([] if fault == "stores-reply" else [spending, observer]))
                    with self.assertRaises(ValueError):
                        run(timeout=100)
                    task.run.assert_called_once()
                    return
                if fault == "allocation-journal":
                    task.store.object.return_value = Path("/objects/preflight")

                    def initialize(owner, scratch, directory, parent, state, guard):
                        self.assertIs(owner, task)
                        self.assertEqual((scratch, directory, parent), (root, root / "ledger/journal", (7, 2)))
                        self.assertEqual(state, INITIAL_JOURNAL.encode())
                        self.assertEqual(retained["payer"], b"D" * 4096)
                        self.assertFalse(slots)
                        guard()
                        return {"settlement-journal.json": pin(state), ".settlement-journal.initialized": pin(b"")}

                    ports["_initialize_owner_journal"] = initialize
                    command, run = scope["prepare_candidate_journal_setup"](task, **options)
                    self.assertFalse(allocated or calls)
                    result = run(timeout=100)
                    self.assertEqual(result["status"], "OWNER_JOURNAL_RETAINED")
                    self.assertEqual(task.record.call_args.args, ("linux-journal-allocation.json", result))
                    task.run.assert_called_once()
                    return
                command, run = scope["prepare_candidate_payer_setup"](task, **options)
                self.assertEqual(command[5], "--check-owner-payer")
                self.assertFalse(allocated or calls)
                if fault == "allocation-ok":
                    result = run(timeout=100)
                    self.assertEqual(result["retainedPayer"], pin(b"D" * 4096))
                    self.assertEqual(retained[reply], b"7:42:201\n")
                    self.assertEqual(task.record.call_args.args[0], "linux-payer-allocation.json")
                    self.assertEqual(result["status"], "PAYER_SETUP_EVIDENCE_MATCHED")
                    self.assertEqual(result["productAcceptance"], "NOT_ESTABLISHED")
                else:
                    with self.assertRaises((ValueError, OSError)):
                        run(timeout=100)
                    self.assertNotIn("payer", retained)
                    if fault in ("allocation-message", "allocation-occupied", "allocation-failure"):
                        self.assertFalse(allocated)
                with self.assertRaises(ValueError):
                    run(timeout=100)
                task.run.assert_called_once()
                return
            prepare = scope["prepare_candidate_evidence"]
            if fault == "wrong-plan":
                with self.assertRaises(ValueError):
                    prepare(task, **dict(options, mode="handoff-refusal"))
                self.assertFalse(slots)
                return
            if fault == "short-reservation":
                with self.assertRaises(OSError):
                    prepare(task, **options)
                self.assertEqual(len(slots), 5)
                self.assertFalse(retained or calls)
                return
            command, finish = prepare(task, **options)
            self.assertEqual(len(slots), 32 if refusal else 45)
            self.assertFalse(calls)
            self.assertEqual(command[5], scope["REFUSAL_MODE"] if refusal else "--execute-candidate")
            system.argv = command[4:]
            if fault == "occupied":
                slots["result.private.json"] = b"original"
            if fault == "changed-id":
                ids["provider.process.private.json"] += 100
            if fault == "other-mode":
                system.argv[1] = scope["REFUSAL_MODE"]
            if fault == "wrong-selection":
                system.argv[3] = "0" * 64
            # Keep the simulated child boundaries and the actual candidate order.
            rpc.start.side_effect = self.record_start(
                rpc.start.side_effect, lambda: record(rpc_ctor.call_args.args[0], "rpc-fixture"))
            provider.start.side_effect = self.record_start(
                provider.start.side_effect, lambda: record(provider_ctor.call_args.args[2], "provider"))
            code = scope["cli"]()
            output = system.stdout.buffer.getvalue()
            stops = {"preflight-drift": ("PREFLIGHT", ["preflight"]),
                     "refusal-drift": ("EXECUTION_READBACK", ["preflight", "offer-refusal"]),
                     "payer-drift": ("PAYER_SETUP", ["preflight", "offer-refusal", "payer-setup"])}
            if fault in stops:
                stage_name, expected_calls = stops[fault]
                self.assertEqual((code, output, calls), (1, b"", expected_calls))
                self.assertIn("stage=" + stage_name, system.stderr.getvalue())
                task.record.assert_not_called()
                self.assertFalse(retained)
                return
            if fault in ("occupied", "changed-id", "other-mode", "wrong-selection",
                         "extra", "rewritten", "missing", "short-write"):
                self.assertEqual((code, output), (1, b""))
                if fault in ("occupied", "changed-id", "other-mode", "wrong-selection"):
                    self.assertFalse(calls)
                    self.assertIn("stage=EXECUTION_RESERVATION", system.stderr.getvalue())
                else:
                    self.assertIn("stage=" + ("RESULT" if fault == "short-write" else "EXECUTION_EVIDENCE"),
                                  system.stderr.getvalue())
                task.record.assert_not_called()
                self.assertFalse(retained)
                return
            self.assertEqual((code, system.stderr.getvalue()), (0, ""))
            result = json.loads(output)
            self.assertEqual(result["registeredFiles"], {k: pin(v) for k, v in slots.items()})
            self.assertEqual(result["status"], "RUNNER_EVIDENCE_MATCHED")
            self.assertEqual(result["productAcceptance"], "NOT_ESTABLISHED")
            self.assertFalse(result["durableFilesRegisteredByRunner"])
            self.assertEqual(json.loads(slots["result.private.json"])["version"], 38 if refusal else 36)
            self.assertEqual("run" in calls, not refusal)
            self.assertEqual("recovery" in calls, not refusal)
            self.assertEqual("handoff-refusal" in calls, refusal)
            first = list(calls)
            self.assertEqual(scope["cli"](), 1)
            self.assertEqual(calls, first)
            receipt = dict(state="COMPLETE", actual_exit=0, output_complete=True, reason=None, argv=command,
                           stdout=pin(output), stderr=pin(b""))
            if fault in ("owner-drift", "child-failure"):
                if fault == "owner-drift":
                    slots["result.private.json"] += b" "
                else:
                    receipt["actual_exit"] = 1
                with self.assertRaises(ValueError):
                    finish(receipt)
                task.record.assert_not_called()
                self.assertFalse(retained)
                return
            self.assertEqual(finish(receipt), result)
            self.assertEqual(set(retained), set(result["registeredFiles"]))
            self.assertFalse(slots)
            self.assertEqual(task.record.call_args.args[0], "linux-cli-acceptance.json")

    @staticmethod
    def record_start(start, observe):
        def wrapped(*args, **kwargs):
            observe()
            return start(*args, **kwargs)
        return wrapped

    def exercise_candidate(self, cases, *, preflight_only=False, offer_only=False, capture_fault=None):
        events = self.STARTUP_EVENTS
        scope = runpy.run_path(str(HARNESS))
        main, pin, encode = (scope[name] for name in ("main", "pin", "canonical_line"))
        clock = SimpleNamespace(now=10)
        wall_ms = 1001000
        runtime = pin(b"runtime")
        rejected = b"declared offer profile"
        digest = "a" * 64
        plan = {"activationReply": encode({"id": "acceptance-activate", "result": {
            "grantId": "selected.grant", "transactionHash": digest}}), "journalReply": b"{}"}
        checkpoint = {
            "serializedCheckpoint": "declared checkpoint",
            "expectedPins": {"binding": {"paymentHash": digest},
                             "digests": {"paymentRequirements": digest, "paymentPayload": digest}},
        }
        history = history_fixture(scope, checkpoint)
        commands = history["commands"].splitlines(keepends=True)
        scratch = Path("/owned")
        argv = ["runner", "--execute-candidate", str(scratch / "manifest.private.json"),
                "--manifest-sha256", digest]
        live_faults = {"live-" + role for role in scope["DATABASE_ROLES"]} | {"aliased-service", "aliased-observer"}
        closed_faults = {"changed-" + role + "-after-close" for role in scope["DATABASE_ROLES"]}
        for expires_at, pin_seconds, expected_stage, drift in cases:
            with self.subTest(expires_at=expires_at, pin_seconds=pin_seconds, drift=drift, stage=expected_stage):
                clock.now = 10
                fixture_window = {**FUNDING_WINDOW, "purchaseExpiresAtMs": expires_at}
                refused_before_probe = drift in ("expired-at-probe", "reversed-after-replay")
                retained = drift in ("retained", "bad-receipt", "observer-delay", "retained-complete",
                                     "retained-reader-mismatch")
                complete = drift in closed_faults or drift in (
                    "complete", "retained-complete", "late-ledger",
                    "usage-unavailable", "usage-no-baseline", "usage-regressed",
                    "journal-size-change", "wrong-authorization",
                    "late-probe", "late-probe-close-failed", "expired-at-probe", "reversed-after-replay",
                    "expired-during-probe", "reversed-probe-clock", "unavailable-probe-clock",
                    "probe-window-refused", "last-live-ms")
                argv[1] = scope["SPV_MODE"] if retained else "--execute-candidate"
                if retained:
                    fixture_window["maximumInitialAgeSeconds"] = 5
                data = {key: b"{}" for key in scope["CAPS"]}
                data.update(history)
                data.update(timing_fixture_data(encode, 100, fixture_window))
                managed_journal = (capture_fault or "").startswith(("allocation-", "stores-"))
                if managed_journal:
                    data["providerJournalProfile"] = encode(dict(journal=dict(directory="/owned/ledger/journal"),
                                                                expectedDevice="7", operationBudgetMs=1000))
                if offer_only:
                    run = json.loads(data["runProfile"])
                    purchase = json.loads(run["purchaseExpectationJson"])
                    purchase["offer"] = dict(offerVersion=7)
                    run["purchaseExpectationJson"] = encode(purchase)[:-1].decode()
                    data["runProfile"] = encode(run)[:-1]
                    version = {"unchanged": 7, "boolean": True, "unsafe-integer": 2**53}.get(drift, 8)
                    selected = dict(offerRefusalVersion=1, offerVersion=version)
                    if drift == "extra-field":
                        selected["amount"] = 0
                    data["offerRefusalProfile"] = (b'{"offerRefusalVersion":1,"offerVersion":8,"offerVersion":8}'
                                                   if drift == "duplicate" else encode(selected)[:-1])
                preparation = json.loads(data["observerPreparation"])
                record = declared_funding_record(digest, expires_at)
                if drift == "late-expiry-drift":
                    record["expiresAt"] += 1
                if drift == "late-transaction-drift":
                    record["transactionId"] = "zenontx:" + "0" * 64
                preparation["attestation"]["request"] = dict(unsignedFundingEvidence=record)
                data["observerPreparation"] = encode(preparation)
                routes = ("/rpc/first", "/rpc/second", "/rpc/account", "/")
                data["rpcFixture"] = encode({"transcript": {route: [{}] for route in routes}})
                fixture_pin = pin(data["rpcFixture"])
                manifest = {"version": 11, "node": {"path": "/selected/node", **runtime},
                            "repository": str(HARNESS.resolve().parents[1]), "sourcePins": [],
                            "fixturePins": {"rpcFixture": fixture_pin, "providerTls": pin(b"synthetic"),
                                            "credential": pin(b"x" * 32)},
                            "bootstrapMs": 2000, "totalMs": 7000 if retained else 5000}
                receipt = {
                    "status": "PREFLIGHT_PASS", "version": 7,
                    "recordedHistoryInputPin": pin(expected_history_line(encode, data)),
                    "spendingRequiredFreeBytes": "10737623039" if drift == "capacity" else "10737623040",
                    "inputPins": {key: pin(value) for key, value in data.items()
                                  if key not in ("observerPreparation", "rpcFixture")},
                    "observerPreparationPin": pin(data["observerPreparation"]),
                    "observerRecordIdentityMatched": True, "observerCandidateMatched": True,
                    "rpcSelection": {"status": "RPC_SELECTION_MATCHED", "rpcFixturePin": fixture_pin,
                                     "minimumProviderJournalBytes": 2777,
                                     "expectedRpcCalls": dict.fromkeys(routes, 1)},
                    "commandFrames": 106, "runReplyFrames": 105, "afterBuyerReply": 2,
                    "receiptCodesDeferred": True, "originalGrantQueryProofVerified": True,
                    "serviceProofsVerified": 100, "distinctRequests": 100, "minimumProviderStateBytes": 1,
                    "ledgerSelectionDigest": digest, "budgetSelectionDigest": digest,
                    "signerSelectionDigest": digest, "providerSelectionDigest": digest,
                    "expectedGrantQueryRecordSha256": digest, "expectedSignerHistoryDigest": digest,
                    "providerReplyPins": {name: pin(reply) for name, reply in plan.items()},
                    "predictedGrantId": "selected.grant", "fundingWindow": {
                        **fixture_window, "maximumInitialAgeSeconds": fixture_window["maximumInitialAgeSeconds"] + int(drift == "window")},
                    "offerRefusalProfilePin": pin(rejected),
                    "offerRefusalMarkerPin": pin(b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n"),
                }
                if managed_journal:
                    receipt["initialJournalState"] = INITIAL_JOURNAL
                    if capture_fault == "stores-journal-state":
                        receipt["initialJournalState"] = INITIAL_JOURNAL.rstrip()
                negative = service_refusal_fixture(scope, receipt)
                if drift == "bad-refusal-order":
                    receipt["negativeRequestKinds"].reverse()
                if drift == "wrong-authorization":
                    negative["observations"][1]["authorizationPin"] = negative["observations"][0]["authorizationPin"]
                if drift == "journal-overflow":
                    receipt["rpcSelection"]["minimumProviderJournalBytes"] += 1
                elif drift == "journal-missing":
                    del receipt["rpcSelection"]["minimumProviderJournalBytes"]
                elif drift == "journal-boolean":
                    receipt["rpcSelection"]["minimumProviderJournalBytes"] = True
                if retained:
                    evidence = dict(transactionHash=digest, momentumHash="b" * 64, momentumHeight=42)
                    record["inclusionEvidence"] = evidence
                    data["observerPreparation"] = encode(preparation)
                    receipt["observerPreparationPin"] = pin(data["observerPreparation"])
                    data["fundingSpv"] = encode(dict(selection={"commitmentMomentumHeight": 42},
                                                     configuration={"childTimeoutMs": 200}, commitmentMomentumHash="b" * 64))
                    manifest["fixturePins"]["fundingSpv"] = pin(data["fundingSpv"])
                    manifest["sourcePins"] = [{"path": name} for name in sorted(scope["SPV_SOURCES"])]
                stages = []
                # Check an expiry that occurs during preflight rather than
                # presenting a fixture that was already unusable at launch.
                current_wall_ms = wall_ms - 1

                alternative = str(drift).startswith("refusal-")
                if alternative:
                    argv[1] = scope["REFUSAL_MODE"]
                    changed = json.loads(commands[3])
                    changed["input"]["originalPayment"]["expectedPins"]["binding"]["paymentHash"] = "0" + digest[1:]
                    refusal_commands = [*commands[:3], encode(changed)]
                    refusal_replies = [b"{}\n"] * 3 + [encode(dict(version=1, id="four", operation="handoff",
                        outcome="INPUT_REFUSED", result=dict(reason="PAYMENT_HASH_MISMATCH", authority="NONE",
                        serviceDelivery="NOT_ESTABLISHED")))]
                    startup = dict(ledger=pin(b"ledger"), execution=pin(b"execution"))
                    selected = dict(version=1, referenceSelectionDigest=digest, providerSelectionDigest=digest,
                        buyerPins=scope["refusal_buyer_pins"](data["runProfile"], refusal_commands, refusal_replies),
                        startupPins=startup, commandFrames=4, replyFrames=4, providerActivationCommands=0,
                        authority="NONE", differentPaymentIdentityAcceptance="NOT_ESTABLISHED")
                    reviewed = pin(encode(selected)[:-1])["sha256"]
                    manifest.update(version=12, handoffRefusalSha256=digest if drift == "refusal-changed-pin" else reviewed)
                    receipt.update(selectionDigest=digest, handoffRefusal=selected, handoffRefusalSha256=reviewed)

                def finish_preflight(*_args, peer=None, refusal=False):
                    nonlocal current_wall_ms
                    self.assertEqual(refusal, alternative and _args[-1] in ("preflight", "ledger-before"))
                    if _args[-1] == "ledger-before":
                        self.assertTrue(alternative)
                        provider.close_before_activation.assert_called_once()
                        provider.dispose.assert_called_once()
                        rpc.finish.assert_called_once()
                        trace.append("stopped")
                    elif _args[-1] == "service-negatives":
                        self.assertIs(peer, provider)
                        if drift == "probe-window-refused":
                            raise scope["ProbePurchaseWindowRefused"]()
                        if drift == "expired-during-probe":
                            current_wall_ms = expires_at
                        if drift == "reversed-probe-clock":
                            current_wall_ms -= 1
                        if drift == "unavailable-probe-clock":
                            current_wall_ms = None
                        if drift in ("late-probe", "late-probe-close-failed"):
                            clock.now = _args[4] - 1.0025
                            with patch.dict(main.__globals__, {
                                "fresh_file": lambda path: capture_file(saved, path.name),
                                "selectors": SimpleNamespace(DefaultSelector=Mock()),
                                "subprocess": SimpleNamespace(Popen=Mock(side_effect=AssertionError("late launch")), PIPE=None),
                            }):
                                scope["bounded_stage"](*_args, peer=peer)
                        clock.now += 0.0625
                    elif _args[-1] == "payer-setup":
                        self.assertIsNone(peer)
                        self.assertEqual(json.loads(_args[3]), {"runProfile": data["runProfile"].decode()})
                        trace.append("payer-setup")
                        advance("payer-setup")
                    elif _args[-1] == "preflight":
                        self.assertNotIn("fundingSpv", json.loads(_args[3]))
                        current_wall_ms = wall_ms
                        if complete:
                            clock.now += 0.015625
                    else:
                        self.assertEqual(_args[-1], scope["SPV_STAGE"])
                        self.assertEqual(trace, ["offer-refusal"])
                        self.assertEqual(_args[4], 17 - 2.152)
                        self.assertEqual(json.loads(_args[3])["input"]["serializedCheckpoint"], checkpoint["serializedCheckpoint"])
                        trace.append("observation")
                        clock.now += 3  # Leave funding, service pause and history bootstrap reserved.
                        if drift == "observer-delay":
                            current_wall_ms += 5000

                preflight = Mock(side_effect=finish_preflight)
                trace = []
                buyer_credentials = []
                extra = int(bool(capture_fault and capture_fault.startswith("stores-")))
                volume = SimpleNamespace(f_bavail=10737623040 // 4096 + extra, f_frsize=4096, f_bsize=4096)

                def advance(event):
                    nonlocal current_wall_ms
                    if drift != event:
                        return
                    if expected_stage == "SPENDING_SPACE_READ":
                        volume.f_bavail = -1
                    elif expected_stage == "SPENDING_CAPACITY":
                        volume.f_bavail -= 1
                    elif pin_seconds:
                        clock.now += pin_seconds
                    else:
                        current_wall_ms += 3100  # attestation exceeds the maximum initial age

                history_pins = []

                def exchange(_node, _repo, _outdir, name, _profile, credential, *_args, **_kwargs):
                    nonlocal current_wall_ms
                    trace.append(name)
                    if name == "handoff-refusal":
                        self.assertEqual(_args[:2], (refusal_commands, refusal_replies))
                        self.assertEqual(_kwargs["refusal_pins"], selected["buyerPins"])
                        buyer_credentials.append(credential)
                        _kwargs["observe_funding"]()
                        return dict(status="HANDOFF_REFUSAL_REPLY_MATCHED", childObservedLive=False,
                                    fundingSubmitBytesWritten=len(commands[2]), fundingObservedBeforeRefusal=True)
                    if name == "run":
                        buyer_credentials.append(credential)
                        if complete or drift in live_faults:
                            for n in (0, 50, 100, 100):
                                sample = _kwargs["observe_service_files"]()
                                expected = live_file_sample(n)
                                if capture_fault and capture_fault.startswith("stores-"):
                                    for role in ("spending", "observer"):
                                        expected[role] = (7, expected[role][1], 12, stat.S_IFREG | 0o600, 8192, 100, 201)
                                self.assertEqual(sample, expected)
                        if not complete:
                            raise RuntimeError("declared buyer boundary")
                        clock.now += 1.25
                        if drift == "reversed-after-replay":
                            current_wall_ms += 1250
                            self.assertTrue(_kwargs["funding_window"].service_fits())
                            current_wall_ms -= 1
                        _kwargs["receipts"].extend(codes)
                        return dict(status="PROCESS_PROTOCOL_PASS", childObservedLive=False,
                                    waitUsage=dict(userCpuUs=750000, systemCpuUs=8500, ru_inblock=3, ru_oublock=17),
                                    providerObserverPreparedBeforeActivation=True, serviceAdmissionPauseMatched=True,
                                    fundingSubmitBytesWritten=len(commands[2]))
                    if name == "recovery":
                        self.assertIsNone(credential)
                        self.assertEqual(_args[0], [])
                        history_pins.append(pin(_args[1][0]))
                        rows = json.loads(_args[1][0])
                        self.assertEqual(len(rows), 100)
                        self.assertEqual(pin(_profile), receipt["recordedHistoryInputPin"])
                        self.assertEqual(_profile, expected_history_line(encode, data))
                        for i, row in enumerate(rows):
                            self.assertEqual(row["requestId"], f"call.{i}")
                            self.assertEqual(row["cachedResult"]["resultCode"], codes[i].decode())
                            self.assertEqual(json.loads(row["responseJson"])["resultCode"], codes[i].decode())
                        clock.now += 1.015625
                        return dict(status="PROCESS_PROTOCOL_PASS", childObservedLive=False,
                                    commandsWritten=0, repliesMatched=1,
                                    waitUsage=None if drift == "usage-unavailable" else
                                    dict(userCpuUs=9900, systemCpuUs=3300, ru_inblock=2, ru_oublock=0))
                    advance(name)
                    if name == "offer-refusal":
                        return {"status": "PUBLIC_PROFILE_REFUSAL_PROCESS_PASS", "childObservedLive": False,
                                "credentialBytesProvided": 0, "commandFramesProvided": 0}
                    self.assertEqual(name, "provider-journal")
                    return {"status": "PROCESS_PROTOCOL_PASS", "childObservedLive": False}

                def read(path, *_args):
                    if path.name == "preflight.stdout.private.json":
                        if drift == "missing-query-digest":
                            del receipt["expectedGrantQueryRecordSha256"]
                        elif drift == "missing-reader-pin":
                            del receipt["recordedHistoryInputPin"]
                        elif drift == "retained-reader-mismatch":
                            receipt["recordedHistoryInputPin"]["sha256"] = "0" * 64
                        elif drift == "invalid-history-digest":
                            receipt["expectedSignerHistoryDigest"] = "invalid"
                        elif drift == "duplicate-history-digest":
                            return b'{"expectedSignerHistoryDigest":"invalid",' + encode(receipt)[1:]
                        return encode(receipt)
                    if path.name == "ledger-before.stdout.private.json":
                        return encode(dict(version=1, status="HANDOFF_REFUSAL_STOPPED_PROVIDER_MATCHED",
                            providerSelectionDigest=digest, snapshotAtomicAcrossStores=False,
                            physicalRelease="NOT_ESTABLISHED", authority="NONE",
                            G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED",
                            ledger=dict(revision=2, offers=1, grants=int(drift == "refusal-grant"), requests=0,
                                        executions=0, pins=startup, atomicSnapshot=True, storeCloseReturned=True),
                            providerIntake=dict(status="PROVIDER_ORIGINAL_INTAKE_MATCHED", originals=1,
                                transactionHash=digest, purchaseRequirementsSha256=digest, paymentPayloadSha256=digest,
                                boundRowDigest="sha256:" + digest, officialRecordSha256=digest,
                                officialPhase="PENDING" if drift == "refusal-pending" else "SETTLED",
                                atomicSnapshot=True, storeCloseReturned=True, authority="NONE")))
                    if path.name == "service-negatives.stdout.private.json":
                        return encode(negative)
                    if path.name == "payer-setup.stdout.private.json":
                        return encode(dict(payerSetupVersion=1, status="EMPTY_V6_CREATED",
                                           runProfileSha256=pin(data["runProfile"])["sha256"],
                                           databaseDevice="7", databaseInode="41" if drift == "bad-payer" else "42",
                                           storeCloseReturned=True, authority="NONE", nativeAcceptance="NOT_ESTABLISHED"))
                    if path.name == "retained-funding-spv.stdout.private.json":
                        actual = pin(preflight.call_args.args[3])["sha256"]
                        response = dict(version=2, status="CONTENT_INCLUSION_OBSERVED", authority="NONE",
                                        inputSha256=digest if drift == "bad-receipt" else actual)
                        return (json.dumps(response, separators=(",", ":")) + "\n").encode()
                    if path.name == scope["FILES"]["providerTls"]:
                        trace.append("providerTls")
                        return b"synthetic"
                    self.assertEqual(path.name, scope["FILES"]["credential"])
                    trace.append("credential")
                    return b"x" * 32

                def start_rpc(*_args, before_launch):
                    trace.append("rpc-pins")
                    advance("rpc-pins")
                    before = clock.now
                    if complete:
                        clock.now += 0.015625
                    interval = before, clock.now
                    before_launch()
                    trace.append("rpc")
                    if complete:
                        clock.now += 0.015625
                    return interval

                def start_provider(*_args):
                    trace.append("listening")
                    if complete:
                        clock.now += 0.125
                    advance("listening")

                provider, rpc = Mock(), Mock()
                rpc.start.side_effect = start_rpc
                provider.start.side_effect = start_provider
                saved = {}

                databases = tuple(scratch / (name + ".sqlite") for name in ("payer", "spending", "service", "intake", "observer"))
                if capture_fault and capture_fault.startswith("stores-"):
                    databases = (*databases[:4], scratch / ("funding-observer-" + "a" * 64 + ".sqlite"))
                if alternative:
                    provider.report = dict(status="PROVIDER_PROCESS_PROTOCOL_PASS", childObservedLive=False,
                                           activationEntered=False, closeMatched=True, commandsWritten=1, repliesMatched=2,
                                           executionCalls=0, receiptCodesDigest=pin(b"[]")["sha256"])
                    rpc.report = dict(fundingCheckpointMatched=True)
                    rpc.finish.return_value = {}

                def payer_identity(paths, reserved):
                    if alternative and len(paths) == 2:
                        self.assertEqual(paths, (databases[2], databases[3]))
                        self.assertEqual(reserved, (databases[3],))
                        service = 54 if drift == "refusal-replaced-service" else 44
                        intake = 55 if drift == "refusal-replaced-intake" else 45
                        device = 8 if drift == "refusal-changed-device" else 7
                        return (((7, service, 12, 0o600, 12288, 101, 201), None),
                                ((device, intake, 12, 0o600, 16384, 101, 201), None))
                    self.assertEqual(paths, (scratch / "payer.sqlite",))
                    self.assertEqual(paths, reserved)
                    replaced = drift == "replaced-payer" and "listening" in trace
                    return (((7, 43 if replaced else 42, 0), None),)

                live_reads = []

                def live_database(path):
                    self.assertIn("listening", trace)
                    index = databases.index(path)
                    live_reads.append(path)
                    batch = live_reads.count(databases[0]) - 1
                    inode = 42 + index
                    if index == 2 and drift == "aliased-service" and batch >= 0:
                        inode = 42
                    if index == 4 and drift == "aliased-observer":
                        inode = 43
                    if index == 3 and drift == "refusal-aliased-intake":
                        inode = 44
                    if index == 2 and drift == "refusal-before-launch" and "credential" in trace:
                        inode += 10
                    if index == 3 and drift == "refusal-at-funding" and rpc.observe_funding.called:
                        inode += 10
                    role = scope["DATABASE_ROLES"][index]
                    if batch == 1 and drift == "live-" + role:
                        inode += 10
                    row = live_file_sample((0, 50, 100, 100)[max(batch, 0)])[role]
                    return (7, inode, *row[2:])

                def closed_files(paths):
                    self.assertEqual(paths, databases)
                    if capture_fault and capture_fault.startswith("stores-"):
                        journal = (7, 51, 12, stat.S_IFREG | 0o600, 512, 100, 200) if capture_fault == "stores-rollback" else None
                        changed = capture_fault == "stores-closed-drift"
                        return tuple(((7, 42 + i, 12, stat.S_IFREG | 0o600, 4096 if i == 0 else 8192, 100,
                                       202 if i == 2 and changed else 201), journal if i == 2 else None) for i in range(5))
                    size = 1024 if drift == "journal-size-change" and "recovery" in trace else 512
                    journal = (7, 51, 12, 0o600, size, 100, 200)
                    inodes = [i + (10 if drift == f"changed-{role}-after-close" else 0)
                              for i, role in enumerate(scope["DATABASE_ROLES"], 42)]
                    return tuple(((7, inodes[i], 12, 0o600, 4096 * (i + 1), 100, 200),
                                  journal if i == 2 else None) for i in range(5))

                samples = []

                def getrusage(who):
                    self.assertEqual(who, -1)
                    self.assertEqual(preflight.call_args.args[-1], "service-negatives")
                    rpc.finish.assert_not_called()
                    samples.append(provider.close.called)
                    if drift == "usage-no-baseline" and not provider.close.called:
                        raise OSError("no baseline")
                    if not provider.close.called:
                        return SimpleNamespace(ru_utime=4, ru_stime=2, ru_inblock=9, ru_oublock=16)
                    if drift == "usage-unavailable":
                        raise OSError("counters unavailable")
                    return SimpleNamespace(ru_utime=4.125, ru_stime=2.000012, ru_inblock=9,
                                           ru_oublock=15 if drift == "usage-regressed" else 48)

                resource = SimpleNamespace(getrusage=getrusage, RUSAGE_CHILDREN=-1)

                def ledger_probe(*args):
                    clock.now += 0.03125
                    if args[6] == "ledger-after" and drift == "late-ledger":
                        clock.now = args[4]
                    return {"ledger": {"receiptCodesDigest": pin(encode([c.decode() for c in codes])[:-1])["sha256"]}}

                def finish_rpc():
                    provider.close.assert_called_once_with(codes)
                    if drift == "late-probe-close-failed":
                        raise ValueError("declared failure")
                    clock.now += 0.09375
                    return {}

                if complete:
                    codes = [f"sha256:{i:064x}".encode() for i in range(1, 101)]
                    provider.report = dict(status="PROVIDER_PROCESS_PROTOCOL_PASS", childObservedLive=False,
                                           executionCalls=100, receiptCodesDigest=pin(encode([c.decode() for c in codes])[:-1])["sha256"])
                    rpc.report = dict(fundingCheckpointMatched=True)
                    rpc.finish.side_effect = finish_rpc

                def wall_clock_ns():
                    if current_wall_ms is None:
                        raise OSError("clock unavailable")
                    return current_wall_ms * 1000000

                def verify_sources(*_args, mark_stage=None):
                    nonlocal current_wall_ms
                    if trace and trace[-1] == "run" and drift in ("expired-at-probe", "last-live-ms"):
                        current_wall_ms = expires_at - int(drift == "last-live-ms")
                    if complete and preflight.called and not buyer_credentials:
                        clock.now += 0.015625
                    # Pin verification itself can use up the remaining allowance.
                    if trace and trace[-1] in ("rpc", "providerTls", "credential"):
                        advance(trace[-1])
                    elif preflight.called and drift is None:
                        clock.now += pin_seconds

                construct_provider = Mock(return_value=provider)
                with patch.dict("sys.modules", {"resource": resource}), patch.dict(main.__globals__, {
                        "sys": SimpleNamespace(argv=argv, platform="linux"),
                        "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(scratch)}, getuid=lambda: 12,
                                              statvfs=lambda _: volume),
                        "time": SimpleNamespace(monotonic=lambda: clock.now, time_ns=wall_clock_ns),
                        "read_manifest": Mock(return_value=(manifest, {})), "binary_pin": Mock(return_value=runtime),
                        "optional_lstat": Mock(return_value=None),
                        "verify_sources": verify_sources, "check_reserved_siblings": Mock(),
                        "read_fixture_inputs": Mock(return_value=(data, databases)),
                        "database_identities": payer_identity, "database_identity": live_database,
                        "checked_stat": Mock(return_value=SimpleNamespace(st_dev=7)),
                        "bounded_stage": preflight, "checked": read,
                        "save": lambda path, value: saved.update({path.name: json.loads(encode(value))}),
                        "ledger_stage": ledger_probe, "recovery_file_identities": closed_files,
                        "provider_sdk_stdout_lines": Mock(return_value=[]),
                        "ProviderProcess": construct_provider, "RpcFixtureProcess": Mock(return_value=rpc),
                        "provider_plan": Mock(return_value=plan), "offer_refusal_plan": Mock(return_value=rejected),
                        "exchange": exchange,
                }), patch.object(Path, "mkdir"), patch.object(Path, "lstat", return_value=SimpleNamespace(
                        st_dev=7, st_uid=12, st_mode=stat.S_IFDIR | 0o700)):
                    if capture_fault is not None:
                        self.execution_capture(scope, manifest, data, capture_fault)
                        continue
                    if preflight_only or offer_only:
                        self.staged_preflight(scope, manifest, data, receipt, drift, expected_stage, offer=offer_only)
                        self.assertFalse(trace or buyer_credentials or saved or live_reads)
                        construct_provider.assert_not_called()
                        rpc.start.assert_not_called()
                        continue
                    if expected_stage == "RESULT":
                        with contextlib.redirect_stdout(io.StringIO()):
                            main(stages.append)
                    elif drift in ("run", "retained"):
                        with self.assertRaisesRegex(RuntimeError, "declared buyer boundary"):
                            main(stages.append)
                    elif expected_stage == "SPENDING_CAPACITY":
                        with self.assertRaises(scope["CapacityError"]) as failure:
                            main(stages.append)
                        error = failure.exception
                        self.assertEqual((error.required_bytes, error.available_bytes, error.shortfall_bytes),
                                         (10737623040, 10737618944, 4096))
                    else:
                        with self.assertRaises(ValueError):
                            main(stages.append)
                    self.assertEqual(stages[-1], expected_stage)
                    self.assertEqual("result.private.json" in saved, expected_stage == "RESULT")
                    if expected_stage == "RESULT":
                        diagnostic = construct_provider.call_args.kwargs["late_funding"]
                        if alternative:
                            self.assertIsNone(diagnostic)
                        else:
                            self.assertIsInstance(diagnostic, scope["LateFundingReply"])
                            self.assertEqual(diagnostic.expires_at, expires_at)
                    measured = complete and expected_stage != "SERVICE_REFUSALS_WINDOW"
                    self.assertEqual(samples, [False, True] if measured and drift not in (
                        "wrong-authorization", "late-probe", "late-probe-close-failed") else [])
                    self.assertEqual(live_reads.count(databases[0]), 4 if complete else {
                        "live-payer": 2, "live-service": 2, "live-intake": 2, "live-spending": 2,
                        "live-observer": 2, "aliased-service": 1, "aliased-observer": 1,
                    }.get(drift, 0))
                    if complete:
                        self.assertEqual(live_reads[-20:], list(databases) * 4)
                    if alternative:
                        provider.close.assert_not_called()
                        provider.activate.assert_not_called()
                        self.assertNotIn("recovery", trace)
                        if drift == "refusal-changed-pin":
                            self.assertEqual(trace, [])
                            rpc.start.assert_not_called()
                        elif drift in ("refusal-aliased-intake", "refusal-before-launch"):
                            self.assertEqual(trace, events[:-1] if drift == "refusal-aliased-intake" else events)
                            rpc.observe_funding.assert_not_called()
                            self.assertEqual(buyer_credentials, [])
                        else:
                            if drift in ("refusal-at-funding", "refusal-replaced-service",
                                         "refusal-replaced-intake", "refusal-changed-device"):
                                self.assertEqual(trace, [*events, "handoff-refusal"])
                                self.assertEqual(preflight.call_args.args[-1], "payer-setup")
                            else:
                                self.assertEqual(trace, [*events, "handoff-refusal", "stopped"])
                            rpc.observe_funding.assert_called_once()
                            self.assertEqual(buyer_credentials, [bytearray(32)])
                            if drift == "refusal-ok":
                                result = saved["result.private.json"]
                                self.assertEqual(result["version"], 38)
                                self.assertEqual(result["provider"]["executionCalls"], 0)
                                self.assertEqual(result["provider"]["receiptCodesDigest"], pin(b"[]")["sha256"])
                                self.assertEqual(sum(step["total"] for step in result["startupTimingUs"].values()),
                                                 result["runTimingUs"]["startup"])
                                self.assertNotIn("buyerWaitUsage", result)
                                self.assertNotIn("recoveryWaitUsage", result)
                                self.assertNotIn("providerWaitUsage", result)
                                self.assertNotIn("recoveryFileBytes", result)
                                self.assertEqual(result["buyerClose"], "UNKNOWN")
                                self.assertEqual(result["G1Acceptance"], "NOT_ESTABLISHED")
                    elif expected_stage == "SERVICE_REFUSALS_WINDOW":
                        self.assertEqual(trace[-1], "run")
                        self.assertEqual(preflight.call_args.args[-1],
                                         "payer-setup" if refused_before_probe else "service-negatives")
                        provider.close.assert_called_once_with(codes)
                        rpc.finish.assert_called_once()
                        self.assertNotIn("LEDGER_BEFORE", stages)
                    elif drift in ("late-probe", "late-probe-close-failed"):
                        self.assertEqual(trace[-1], "run")
                        self.assertEqual(buyer_credentials, [bytearray(32)])
                        provider.close.assert_called_once_with(codes)
                        rpc.finish.assert_called_once()
                        self.assertNotIn("LEDGER_BEFORE", stages)
                        report = json.loads(saved["service-negatives.process.private.json"])
                        self.assertTrue(report["historyBudgetRefused"])
                        self.assertFalse(report["launchEntered"])
                    elif drift == "wrong-authorization":
                        self.assertEqual(trace[-1], "run")
                        self.assertEqual(buyer_credentials, [bytearray(32)])
                        provider.close.assert_not_called()
                        rpc.finish.assert_not_called()
                    elif drift in closed_faults or drift in live_faults:
                        self.assertEqual(trace[-1], "run")
                        self.assertNotIn("recovery", trace)
                    elif complete:
                        self.assertEqual(trace[-2:], ["run", "recovery"])
                        self.assertEqual(buyer_credentials, [bytearray(32)])
                        if expected_stage == "RESULT":
                            result = saved["result.private.json"]
                            optional = 3_015_625 if retained else 0
                            self.assertEqual(result["serviceNegativeObservation"], negative)
                            self.assertEqual(result["version"], 37 if retained else 36)
                            provider.close.assert_called_once_with(codes)
                            self.assertEqual(result["providerExecutionCalls"], 100)
                            self.assertEqual(result["executionReceiptCodesDigest"], provider.report["receiptCodesDigest"])
                            startup = {name: dict(total=15625, pinCheck=15625)
                                       for name in ("offerRefusal", "payerSetup", "journalSetup", "buyerAdmission")}
                            startup.update(preflight=dict(total=15625), rpcFixture=dict(total=31250, pinCheck=15625),
                                           providerStart=dict(total=140625, pinCheck=15625))
                            if retained:
                                startup["retainedFunding"] = dict(total=optional, pinCheck=15625)
                            self.assertEqual(result["startupTimingUs"], startup)
                            self.assertEqual(sum(step["total"] for step in startup.values()), result["runTimingUs"]["startup"])
                            self.assertEqual(result["recoveryResultsMatched"], 100)
                            self.assertEqual(history_pins, [result["recoveryOutputPin"]])
                            self.assertEqual(result["buyerWaitUsage"],
                                             dict(userCpuUs=750000, systemCpuUs=8500, ru_inblock=3, ru_oublock=17))
                            self.assertEqual(result["recoveryWaitUsage"], None if drift == "usage-unavailable" else
                                             dict(userCpuUs=9900, systemCpuUs=3300, ru_inblock=2, ru_oublock=0))
                            expected_usage = dict(userCpuUs=125000, systemCpuUs=12, ru_inblock=0, ru_oublock=32)
                            self.assertEqual(result["providerWaitUsage"],
                                             None if drift.startswith("usage-") else expected_usage)
                            self.assertEqual(result["recoveryFileBytes"], {
                                "payer": dict(database="4096", rollbackJournal=None),
                                "spending": dict(database="8192", rollbackJournal=None),
                                "service": dict(database="12288", rollbackJournal="512"),
                                "intake": dict(database="16384", rollbackJournal=None),
                                "observer": dict(database="20480", rollbackJournal=None),
                            })
                            self.assertEqual(result["payerSetupProcesses"], 1)
                            self.assertIs(result["payerInitializedEmpty"], True)
                            self.assertIs(result["payerSetupIdentityMatched"], True)
                            self.assertEqual(result["runTimingUs"], dict(
                                startup=250000 + optional, buyerExchange=1250000, serviceRefusals=62500,
                                providerAndRpcClose=93750, ledgerBefore=31250, recovery=1015625, ledgerAfter=31250,
                                total=2734375 + optional, remaining=1250000 if retained else 2265625))
                            for gate in ("G1Acceptance", "G2Acceptance"):
                                self.assertEqual(result[gate], "NOT_ESTABLISHED")
                    elif drift in ("run", "retained"):
                        expected_events = [events[0], "observation", *events[1:]] if retained else events
                        self.assertEqual(trace, [*expected_events, "run"])
                        self.assertEqual(buyer_credentials, [bytearray(32)])
                    elif expected_stage == "PREFLIGHT":
                        self.assertEqual(trace, [])
                        self.assertEqual(buyer_credentials, [])
                        rpc.start.assert_not_called()
                        provider.start.assert_not_called()
                    elif retained:
                        self.assertEqual(trace, ["offer-refusal", "observation"])
                        rpc.start.assert_not_called()
                        provider.start.assert_not_called()
                    elif drift == "bad-payer":
                        self.assertEqual(trace, events[:2])
                        rpc.start.assert_not_called()
                    elif drift == "replaced-payer":
                        self.assertEqual(trace, events[:-1])
                        self.assertEqual(buyer_credentials, [])
                    elif drift in events:
                        self.assertEqual(trace, events[:events.index(drift) + 1])
                    else:
                        self.assertEqual(trace, [])
                    if "listening" in trace:
                        self.assertEqual(provider.start.call_args.args[1], bytearray(len(b"synthetic")))
                    if "rpc-pins" in trace:
                        for peer in (provider, rpc):
                            peer.dispose.assert_called_once()
                    observe_retained = retained and expected_stage != "PREFLIGHT"
                    probe_called = complete and not refused_before_probe
                    self.assertEqual(preflight.call_count, 1 + int(observe_retained) + int(probe_called)
                                     + int("payer-setup" in trace) + int("stopped" in trace))

    def test_live_purchase_clock_is_local_to_one_run_and_uses_whole_milliseconds(self):
        scope = self.harness.__globals__
        first = live_window(self.harness)
        second = live_window(self.harness)
        now = 1001000 * 1_000_000
        samples = [now + 999999, now, now - 1, now - 1, True, 1.0, OSError(), OverflowError()]
        with patch.object(scope["time"], "time_ns", side_effect=samples):
            self.assertTrue(first.funding_fits(125, 1050))
            self.assertTrue(first.service_fits())
            self.assertFalse(first.service_fits())
            self.assertTrue(second.funding_fits(125, 1050))
            for _ in range(4):
                self.assertFalse(second.service_fits())

    def test_funding_window_checks_purchase_expiry_and_attestation_boundaries(self):
        capture = self.harness.__globals__["capture_funding_window"]
        covers_budget = self.harness.__globals__["funding_window_covers_budget"]
        window = capture(FUNDING_WINDOW)
        for now, accepted in ((-1, False), (997999, False), (998000, True), (1003874, True), (1003875, False)):
            with self.subTest(now=now):
                self.assertEqual(covers_budget(window, now, 125), accepted)
        valid_age = {**window, "maximumInitialAgeSeconds": 20}
        self.assertTrue(covers_budget(valid_age, 1005874, 125))
        self.assertFalse(covers_budget(valid_age, 1005875, 125))
        short_purchase = {**window, "purchaseExpiresAtMs": 1000225}
        self.assertTrue(covers_budget(short_purchase, 1000099, 125))
        self.assertFalse(covers_budget(short_purchase, 1000100, 125))
        with_pause = {**window, "purchaseExpiresAtMs": 1001275}
        self.assertTrue(covers_budget(with_pause, 1000099, 125, 1050))
        self.assertFalse(covers_budget(with_pause, 1000100, 125, 1050))
        with self.assertRaises(ValueError):
            capture({**window, "issuedAtSeconds": True})

    def test_funding_checks_each_partial_submit_write(self):
        # 5 - 4.999 rounds up. A remaining millisecond cannot cover a
        # one-millisecond allowance and still leave time before the deadline.
        for reason, timing, budget_ms in (("fundingWindowRefused", {"wall_ms": 1003875}, 125),
                                          ("fundingBudgetRefused", {"now": 4.875}, 125),
                                          ("fundingBudgetRefused", {"now": 4.999}, 1)):
            for chunk, written in ((SUBMIT_COMMAND[:3], 0), (SUBMIT_COMMAND[3:], 3)):
                with self.subTest(reason=reason, written=written, budget_ms=budget_ms):
                    ports, commands, expected = dialogue(4, activate=True)
                    select = ports.select

                    def select_at_limit(timeout):
                        ready = select(timeout)
                        if ports.steps[0] == ("command", chunk):
                            for clock, value in timing.items():
                                setattr(ports, clock, value)
                        return ready

                    with patch.object(ports, "select", side_effect=select_at_limit), self.assertRaises(ValueError):
                        ports.exchange(self.harness, commands, expected, activate=True, funding_budget_ms=budget_ms)
                    self.assertEqual(ports.steps[0], ("command", chunk))
                    self.assertEqual(ports.report["fundingSubmitBytesWritten"], written)
                    self.assertTrue(ports.report[reason])
                    self.assertEqual(ports.report["commandsWritten"], 2)
                    self.assertEqual(ports.report["repliesMatched"], 2)
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                    self.assertEqual(ports.observer_preparations, 0)
                    self.assertEqual(ports.activations, 0)

    def test_partial_submit_does_not_continue_after_an_in_window_clock_reversal(self):
        ports, commands, expected = dialogue(4, activate=True)
        select = ports.select

        def rewind(timeout):
            ready = select(timeout)
            if ports.steps[0] == ("command", SUBMIT_COMMAND[3:]):
                ports.wall_ms -= 1
            return ready

        with patch.object(ports, "select", side_effect=rewind), self.assertRaises(ValueError):
            ports.exchange(self.harness, commands, expected, activate=True)
        self.assertEqual(ports.steps[0], ("command", SUBMIT_COMMAND[3:]))
        self.assertEqual(ports.report["fundingSubmitBytesWritten"], 3)
        self.assertTrue(ports.report["fundingWindowRefused"])
        self.assertFalse(ports.report["fundingBudgetRefused"])
        self.assertEqual(ports.report["status"], "UNKNOWN")
        self.assertEqual((ports.observer_preparations, ports.activations), (0, 0))

    def test_purchase_expiring_while_preparing_the_observer_blocks_activation(self):
        ports, commands, expected = dialogue(4, activate=True)

        def finish_at_expiry():
            ports.prepare_observer()
            ports.wall_ms = FUNDING_WINDOW["purchaseExpiresAtMs"]

        with self.assertRaises(ValueError):
            ports.exchange(self.harness, commands, expected, activate=True, prepare_observer=finish_at_expiry)
        self.assertEqual(ports.observer_preparations, 1)
        self.assertEqual(ports.activations, 0)
        self.assertEqual(ports.report["commandsWritten"], 3)
        self.assertEqual(ports.report["repliesMatched"], 3)
        self.assertTrue(ports.report["serviceWindowRefusal"]["purchaseTimeRefused"])
        self.assertEqual(ports.report["serviceWindowRefusal"]["stage"], "ACTIVATE")
        self.assertEqual(ports.report["status"], "UNKNOWN")


    def test_expired_purchase_stops_each_handoff_write_after_activation(self):
        for written in (0, 3):
            with self.subTest(written=written):
                ports, commands, expected = dialogue(4, activate=True)
                select = ports.select
                fragment = commands[3][written:] if written else commands[3][:3]

                def expire_on_ready(timeout):
                    ready = select(timeout)
                    if ports.activations and ports.steps[0] == ("command", fragment):
                        ports.wall_ms = FUNDING_WINDOW["purchaseExpiresAtMs"]
                    return ready

                with patch.object(ports, "select", side_effect=expire_on_ready), self.assertRaises(ValueError):
                    ports.exchange(self.harness, commands, expected, activate=True)
                self.assertEqual(ports.steps[0], ("command", fragment))
                self.assertEqual(ports.report["status"], "UNKNOWN")
                self.assertEqual(ports.report["commandsWritten"], 3)
                self.assertEqual(ports.report["repliesMatched"], 3)
                self.assertTrue(ports.report["providerActivationMatchedBeforeHandoff"])
                self.assertEqual(ports.report["serviceWindowRefusal"]["frameBytesWritten"], written)
                self.assertFalse(ports.open_fds)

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

    def test_observer_launch_rechecks_both_clocks_after_framing(self):
        scope = runpy.run_path(str(HARNESS))
        stage = scope["bounded_stage"]
        for late, wall_ms, allowed in ((0.9475, 1001000, False), (0.9465, 1004000, False),
                                       (0.9465, 1000999, False),
                                       (0.9465, 1003999, True)):
            with self.subTest(late=late, wall_ms=wall_ms):
                clock = SimpleNamespace(now=0, wall_ms=1001000)
                files, launch = {}, Mock(side_effect=OSError("simulated process boundary"))

                def frame(name, data, available):
                    self.assertEqual(available, 948)
                    clock.now, clock.wall_ms = late, wall_ms
                    return scope["probe_payload_parts"](name, data, available)

                with patch.dict(stage.__globals__, {
                    "fresh_file": lambda path: capture_file(files, path.name), "probe_payload_parts": frame,
                    "time": SimpleNamespace(monotonic=lambda: clock.now, time_ns=lambda: clock.wall_ms * 1_000_000),
                    "subprocess": SimpleNamespace(Popen=launch, PIPE=None),
                    "selectors": SimpleNamespace(DefaultSelector=Mock()),
                }), self.assertRaises(OSError if allowed else ValueError):
                    window = live_window(stage)
                    self.assertTrue(window.funding_fits(0, 1050))
                    stage("node", Path("/repo"), Path("/out"), b"{}", 3, {}, "observer-preparation",
                          peer=Mock(), observer_window=window)
                report = json.loads(files["observer-preparation.process.private.json"])
                self.assertEqual(launch.call_count, int(allowed))
                self.assertEqual(report["launchEntered"], allowed)
                self.assertEqual(report["observerWindowRefused"], wall_ms in (1000999, 1004000))
                if late == 0.9475:
                    self.assertTrue(report["historyBudgetRefused"])
                    self.assertEqual(report["reservedServicePauseMs"], 1050)
                    self.assertEqual(report["remainingWholeMs"], 2052)

    def test_observer_preparation_requires_exact_receipt_for_the_selected_input(self):
        prepare = runpy.run_path(str(HARNESS))["prepare_provider_observer"]
        window = live_window(prepare)
        selection = b'{"providerProfile":"profile","providerActivation":"activation","observerPreparation":"evidence"}'
        marker = b'{"authority":"NONE","status":"RETAINED_OBSERVER_READY","version":1}\n'
        stage = Mock()
        read = Mock(return_value=marker)
        provider = object()
        outdir = Path("/declared/output")
        with patch.dict(prepare.__globals__, {"bounded_stage": stage, "checked": read}):
            prepare("node", Path("/repo"), outdir, selection, 5, {}, provider, window)
            self.assertIs(stage.call_args.args[3], selection)
            self.assertEqual(stage.call_args.args[6], "observer-preparation")
            self.assertEqual(stage.call_args.kwargs, {"peer": provider, "observer_window": window})
            read.assert_called_once_with(outdir / "observer-preparation.stdout.private.json", 4096, True)
            read.return_value = marker.replace(b"READY", b"PREPARED")
            with self.assertRaises(ValueError):
                prepare("node", Path("/repo"), outdir, selection, 5, {}, provider, window)

    def test_one_reply_followed_by_close_can_finish(self):
        self.check_completion(1)

    def test_buyer_wait_excludes_the_already_reaped_observer(self):
        ports, commands, expected = dialogue(5, activate=True)
        samples = []

        def usage():
            # Sample only after the observer has exited and every pipe is drained.
            self.assertEqual(ports.observer_preparations, 1)
            self.assertFalse(ports.steps)
            self.assertFalse(ports.open_fds)
            samples.append(ports.child_exit)
            if ports.child_exit is None:
                return dict(userCpuUs=900000, systemCpuUs=70000, ru_inblock=10, ru_oublock=35)
            return dict(userCpuUs=905100, systemCpuUs=70250, ru_inblock=10, ru_oublock=39)

        ports.wait_usage.side_effect = usage
        report = ports.exchange(self.harness, commands, expected, activate=True)
        self.assertEqual(samples, [None, 0])
        self.assertEqual(report["waitUsage"], dict(userCpuUs=5100, systemCpuUs=250, ru_inblock=0, ru_oublock=4))
        self.assertEqual(json.loads(ports.files["run.process.private.json"]), report)

    def test_usage_sampling_cannot_extend_the_child_wait(self):
        for after_sample in (4.75, 5):
            with self.subTest(after_sample=after_sample):
                ports, commands, expected = dialogue(1)
                wait = ports.wait = Mock(wraps=ports.wait)

                def usage():
                    ports.now = after_sample
                    return None

                ports.wait_usage.side_effect = usage
                if after_sample == 5:
                    with self.assertRaises(ValueError):
                        ports.exchange(self.harness, commands, expected)
                    wait.assert_not_called()
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                    self.assertNotIn("waitUsage", ports.report)
                else:
                    report = ports.exchange(self.harness, commands, expected)
                    wait.assert_called_once_with(timeout=0.25)
                    self.assertIsNone(report["waitUsage"])

    def test_buyer_exit_at_deadline_cannot_confirm_success(self):
        ports, commands, expected = dialogue(1)
        wait = ports.wait

        def finish(*, timeout):
            ports.now = 5
            return wait(timeout=timeout)

        ports.wait = finish
        with self.assertRaises(ValueError):
            ports.exchange(self.harness, commands, expected)
        self.assertEqual(ports.report["childExit"], 0)
        self.assertEqual(ports.report["launchToExitUs"], 5000000)
        self.assertFalse(ports.report["childObservedLive"])
        self.assertEqual(ports.report["status"], "UNKNOWN")

    def test_provider_close_keeps_exit_evidence_at_deadline(self):
        provider_type = self.harness.__globals__["ProviderProcess"]
        for end, on_time in ((4.99, True), (5, False)):
            with self.subTest(end=end):
                plan = dict(closeCommand=b"close\n", closeReply=b"closed\n")
                provider = provider_type("node", Path("."), Path("."), plan, 100, 5, {})
                provider.control_fd = 7
                provider.report.update(activationMatched=True, commandsWritten=1, repliesMatched=2)
                clock = SimpleNamespace(now=4)

                def observe(closing):
                    self.assertTrue(closing)
                    provider.writers.clear()
                    provider.waiting = None
                    provider.errors.extend(b"ISSUED_PROVIDER_CLOSED\n")
                    provider.report.update(commandsWritten=2, repliesMatched=3)

                def wait(*, timeout):
                    self.assertEqual(timeout, 1)
                    clock.now = end
                    return 0

                provider.observe = observe
                provider.child = SimpleNamespace(pid=41, poll=lambda: None, wait=wait)
                with patch.dict(provider.close.__globals__, {"time": SimpleNamespace(monotonic=lambda: clock.now)}):
                    if on_time:
                        provider.close(original_receipts())
                    else:
                        with self.assertRaises(ValueError):
                            provider.close(original_receipts())
                self.assertEqual(provider.report["childExit"], 0)
                self.assertFalse(provider.report["childObservedLive"])
                self.assertTrue(provider.report["outputEOF"])
                self.assertEqual(provider.report["status"], "PROVIDER_PROCESS_PROTOCOL_PASS" if on_time else "UNKNOWN")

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

    def test_first_reply_byte_requires_complete_bootstrap_and_command(self):
        for channel, data in (("profile", PROFILE), ("credential", CREDENTIAL), ("command", b"cmd\n")):
            with self.subTest(channel=channel):
                inputs = [("profile", PROFILE), ("credential", CREDENTIAL), ("command", b"cmd\n")]
                inputs.remove((channel, data))
                ports = Transcript([*inputs, (channel, data[:-1]), ("output", b"r"), (channel, data[-1:]),
                                    ("output", b"eply\n"), ("command", CLOSE_COMMAND), *closed_streams()])
                with self.assertRaises(ValueError):
                    ports.exchange(self.harness, [b"cmd\n", CLOSE_COMMAND], [b"reply\n"])
                self.assertEqual(ports.steps[0], (channel, data[-1:]))
                self.assertEqual(ports.files["run.output.private.bin"], b"r")
                self.assertEqual((ports.report["status"], ports.report["repliesMatched"]), ("UNKNOWN", 0))
                self.assertFalse(ports.open_fds)

    def test_keyless_reply_cannot_start_before_profile_eof(self):
        for phase, marker in (("recovery", CLOSED), ("provider-journal", b"ISSUED_PROVIDER_JOURNAL_INITIALIZED\n")):
            with self.subTest(phase=phase):
                ports = Transcript([("profile", PROFILE[:-1]), ("output", b"r"), ("profile", PROFILE[-1:]),
                                    ("output", b"eady\n"), *closed_streams(marker)])
                with self.assertRaises(ValueError):
                    ports.exchange(self.harness, [], [b"ready\n"], phase=phase, credential=None)
                self.assertEqual(ports.steps[0], ("profile", PROFILE[-1:]))
                self.assertEqual(ports.report["repliesMatched"], 0)

    def test_funding_reply_with_handoff_prefix_cannot_prepare_or_activate(self):
        ports, commands, replies = dialogue(4, activate=True)
        steps = list(ports.steps)
        start = steps.index(("output", replies[2][:-1]))
        steps[start:start + 2] = [("output", replies[2] + replies[3][:1])]
        steps[steps.index(("output", replies[3][:-1]))] = ("output", replies[3][1:-1])
        ports.steps = deque(steps)
        with self.assertRaises(ValueError):
            ports.exchange(self.harness, commands, replies, activate=True)
        self.assertEqual((ports.observer_preparations, ports.activations), (0, 0))
        self.assertEqual((ports.report["commandsWritten"], ports.report["repliesMatched"]), (3, 2))
        self.assertEqual(ports.files["run.output.private.bin"], b"".join(replies[:3]) + replies[3][:1])

    def test_control_eof_cannot_authorize_unanswered_close(self):
        ports = Transcript([("profile", PROFILE), ("credential", CREDENTIAL), ("command", b"cmd\n"),
                            ("output", b"reply\n"), ("output", b""), ("command", CLOSE_COMMAND),
                            *closed_streams()[1:]])
        with self.assertRaises(ValueError):
            ports.exchange(self.harness, [b"cmd\n", CLOSE_COMMAND], [b"reply\n"])
        self.assertEqual(ports.steps[0], ("command", CLOSE_COMMAND))
        self.assertEqual(ports.report["commandsWritten"], 1)

    def test_already_readable_reply_precedes_simultaneous_write_readiness(self):
        ports = Transcript([("profile", PROFILE), ("credential", CREDENTIAL), ("output", b"reply\n")])
        select = ports.select

        def write_listed_first(timeout):
            ready = select(timeout)
            if ports.steps[0][0] == "output":
                fd, events = ports.channels["command"]
                ready.insert(0, (ports.registered[fd], events))
            return ready

        with patch.object(ports, "select", side_effect=write_listed_first), self.assertRaises(ValueError):
            ports.exchange(self.harness, [b"cmd\n", CLOSE_COMMAND], [b"reply\n"])
        self.assertEqual(ports.files["run.output.private.bin"], b"reply\n")
        self.assertEqual(ports.report["commandsWritten"], 0)

    def test_ready_provider_refusal_precedes_buyer_funding_reply(self):
        ports, commands, replies = dialogue(4, activate=True)
        peer = Mock()
        peer.pump_read.side_effect = ValueError("provider stopped")
        select = ports.select

        def buyer_listed_first(timeout):
            ready = select(timeout)
            if ports.steps[0] == ("output", b"\n") and ports.steps[1][0] == "prepare-observer":
                ready.append((SimpleNamespace(fd=102, data=peer), EVENT_READ))
            return ready

        with patch.object(ports, "select", side_effect=buyer_listed_first), ports.patched_ports(self.harness):
            with self.assertRaisesRegex(ValueError, "provider stopped"):
                self.harness("node", Path("."), Path("."), "run", PROFILE, CREDENTIAL, commands, replies,
                             100, 5, {}, peer, None, ports.prepare_observer, live_window(self.harness), 125)
        self.assertEqual((ports.report["repliesMatched"], ports.observer_preparations), (2, 0))
        peer.activate.assert_not_called()

    def simulate_activation(self, plan, late, chunks, *, admitted=False, capture=None, observed=None):
        scope = self.harness.__globals__
        steps = [("profile", PROFILE), ("tls", b"test"), ("output", plan["startupReply"]),
                 ("command", plan["activationCommand"]), *(("output", part) for part in chunks)]
        if admitted:
            reply = observed if observed is not None else measured_close(scope, original_receipts())
            steps.extend([("command", plan["closeCommand"]), ("output", reply),
                          *closed_streams(b"ISSUED_PROVIDER_CLOSED\n")])
        ports = Transcript(steps)
        provider = scope["ProviderProcess"]("node", Path("."), Path("."), plan, 100, 5, {}, late_funding=late)
        with ports.patched_ports(provider.start):
            try:
                provider.start(PROFILE, b"test")
                provider.activate(live_window(provider.activate), 1050)
                self.assertTrue(admitted)
                provider.close(original_receipts())
            finally:
                provider.dispose()
                self.assertFalse(ports.open_fds)
                if observed is None:
                    self.assertFalse(ports.steps)
                if capture is not None:
                    capture.update(report=ports.report, wire=ports.files["provider.output.private.bin"])
                if not admitted:
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                    self.assertEqual((ports.report["commandsWritten"], ports.report["repliesMatched"]), (1, 1))
                    self.assertNotIn("activationMatched", ports.report)
                    self.assertFalse(ports.report["closeEntered"])
                    self.assertEqual(ports.report["signalsSent"], 0)
        return ports

    def test_expired_provider_reply_retains_all_fragments_and_stops_before_handoff(self):
        scope = self.harness.__globals__
        plan, late, frame = activation_fixture(scope)
        for at in (FUNDING_WINDOW["purchaseExpiresAtMs"], 9007199254740991):
            frame["result"]["eligibilityObservedAt"] = at
            wire = scope["canonical_line"](frame)
            self.assertEqual(len(wire), late.max_bytes if at == 9007199254740991 else 884)
            for parts in ([wire], [wire[i:i + 1] for i in range(len(wire))]):
                with self.subTest(at=at, fragments=len(parts)):
                    buyer, commands, expected = dialogue(5, activate=True)
                    observed = {}

                    def activate(window, pause_ms):
                        Transcript.activate(buyer, window, pause_ms)
                        self.simulate_activation(plan, late, parts, capture=observed)

                    buyer.activate = activate
                    with self.assertRaisesRegex(ValueError, "API_CREDIT_LINUX_ACCEPTANCE_REFUSED"):
                        buyer.exchange(self.harness, commands, expected, activate=True)
                    self.assertEqual((buyer.activations, buyer.report["commandsWritten"]), (1, 3))
                    self.assertNotIn("providerActivationMatchedBeforeHandoff", buyer.report)
                    self.assertEqual(buyer.report["status"], "UNKNOWN")
                    self.assertEqual(observed["wire"], plan["startupReply"] + wire)
                    report = observed["report"]
                    self.assertEqual(report["activationReplyObserved"], "FUNDED_NO_NEW_GRANT")
                    self.assertEqual(report["activationReplyPin"], scope["pin"](wire))
                    self.assertIs(report["reconciliationRequired"], True)

    def test_expired_provider_reply_requires_every_original_field_and_canonical_clock(self):
        scope = self.harness.__globals__
        plan, late, frame = activation_fixture(scope)
        encode = scope["canonical_line"]
        wire = encode(frame)
        other = "0" * 64
        changed = {"sourceSettlementId": "settlement_" + other, "transactionHash": other,
                   "fundingCommitment": "sha256:" + other, "expiresAt": frame["result"]["expiresAt"] - 1,
                   "eligibilityObservedAt": frame["result"]["expiresAt"] - 1}
        for k, value in frame["result"].items():
            altered = dict(frame["result"], **{k: changed.get(k, True if value is None else None)})
            with self.subTest(field=k), self.assertRaises(ValueError):
                late.complete(encode(dict(frame, result=altered)))
        for invalid in (b"01010000", b"9007199254740992", b"1010000.0", b"1.01e6", b"-1010000", b"true"):
            with self.subTest(clock=invalid), self.assertRaises(ValueError):
                late.complete(wire.replace(b'"eligibilityObservedAt":1010000', b'"eligibilityObservedAt":' + invalid))
        for bad in (encode(dict(frame, id="another")), wire[:-1] + b"\r\n", wire + b"{",
                    wire.replace(b'"version":1', b'"version":1,"version":1')):
            with self.assertRaises(ValueError):
                late.complete(bad)

    def test_provider_partial_foreign_and_oversize_observations_never_classify_expiry(self):
        scope = self.harness.__globals__
        plan, late, frame = activation_fixture(scope)
        wire = scope["canonical_line"](frame)
        for chunks in ([wire[:-1], b""], [wire[:110], b"x"], [wire + b"x" * 40], [wire + b"\n"],
                       [wire.replace(b"acceptance-activate", b"unrelated-activate")]):
            observed = {}
            with self.subTest(size=len(chunks[0])), self.assertRaises(ValueError):
                self.simulate_activation(plan, late, chunks, capture=observed)
            self.assertEqual(observed["wire"], plan["startupReply"] + b"".join(chunks)[:late.max_bytes])
            self.assertTrue({"activationReplyObserved", "activationReplyPin", "reconciliationRequired"}.isdisjoint(observed["report"]))

    def test_provider_rejects_a_late_frame_before_the_last_activation_byte(self):
        scope = self.harness.__globals__
        plan, late, frame = activation_fixture(scope)
        wire = scope["canonical_line"](frame)
        command = plan["activationCommand"]
        ports = Transcript([("profile", PROFILE), ("tls", b"test"), ("output", plan["startupReply"]),
                            ("command", command[:-1]), ("output", wire[:1]), ("command", command[-1:])])
        provider = scope["ProviderProcess"]("node", Path("."), Path("."), plan, 100, 5, {}, late_funding=late)
        with ports.patched_ports(provider.start):
            try:
                provider.start(PROFILE, b"test")
                with self.assertRaises(ValueError):
                    provider.activate(live_window(provider.activate), 1050)
            finally:
                provider.dispose()
        self.assertEqual(list(ports.steps), [("command", command[-1:])])
        self.assertEqual((ports.report["commandsWritten"], ports.report["status"]), (0, "UNKNOWN"))
        self.assertNotIn("activationReplyObserved", ports.report)

    def test_provider_success_keeps_the_clean_output_and_explicit_close(self):
        plan, late, _ = activation_fixture(self.harness.__globals__)
        success = plan["activationReply"]
        ports = self.simulate_activation(plan, late, [success[:55], success[55:]], admitted=True)
        self.assertEqual(ports.report["status"], "PROVIDER_PROCESS_PROTOCOL_PASS")
        self.assertEqual(ports.files["provider.output.private.bin"], plan["startupReply"] + success
                         + measured_close(self.harness.__globals__, original_receipts()))
        self.assertEqual(ports.report["executionCalls"], 100)
        self.assertEqual(ports.report["receiptCodesDigest"], json.loads(measured_close(
            self.harness.__globals__, original_receipts()))["result"]["receiptCodesDigest"])
        self.assertNotIn("activationReplyObserved", ports.report)

    def test_provider_close_cannot_count_replay_or_reorder_the_originals(self):
        scope = self.harness.__globals__
        codes = original_receipts()
        plan, late, _ = activation_fixture(scope)
        for reply in (plan["closeReply"], measured_close(scope, codes[:-1]), measured_close(scope, codes + codes[:1]),
                      measured_close(scope, codes[::-1]), measured_close(scope, codes[:-1] + codes[:1])):
            capture = {}
            with self.subTest(reply=reply), self.assertRaises(ValueError):
                self.simulate_activation(plan, late, [plan["activationReply"]], admitted=True,
                                         observed=reply, capture=capture)
            self.assertEqual(capture["report"]["status"], "UNKNOWN")
            self.assertNotIn("executionCalls", capture["report"])

    def test_observed_execution_digest_requires_exact_buyer_receipts(self):
        scope = self.harness.__globals__
        codes = original_receipts()
        self.assertEqual(scope["provider_execution_digest"]([], 0), scope["pin"](b"[]")["sha256"])
        for wrong in (codes[:-1], codes + codes[:1], codes[:-1] + codes[:1], codes[:-1] + [b"wrong"],
                      codes[:-1] + [scope["EXECUTION_RECEIPT_TEMPLATE"]]):
            with self.assertRaises(ValueError):
                scope["provider_execution_digest"](wrong, 100)

    def test_provider_first_byte_requires_startup_and_operation_writes(self):
        provider_type = self.harness.__globals__["ProviderProcess"]
        plan = dict(startupReply=b"started\n", activationCommand=b"activate\n", activationReply=b"activated\n",
                    closeCommand=b"close\n", closeReply=b"closed\n")
        for at, (channel, data, reply) in enumerate((
                ("tls", b"test", plan["startupReply"]),
                ("command", plan["activationCommand"], plan["activationReply"]),
                ("command", plan["closeCommand"], plan["closeReply"]))):
            with self.subTest(at=at):
                steps = [("profile", PROFILE)]
                if at >= 1:
                    steps += [("tls", b"test"), ("output", b"sta"), ("output", b"rted\n")]
                if at >= 2:
                    steps += [("command", plan["activationCommand"]), ("output", plan["activationReply"])]
                ports = Transcript([*steps, (channel, data[:-1]), ("output", reply[:1]),
                                    (channel, data[-1:]), ("output", reply[1:]),
                                    *closed_streams(b"ISSUED_PROVIDER_CLOSED\n")])
                provider = provider_type("node", Path("."), Path("."), plan, 100, 5, {})
                with ports.patched_ports(provider.start):
                    initial = len(ports.steps)
                    provider.start.__globals__["time"].monotonic = lambda: 1 + (initial - len(ports.steps)) / 32
                    try:
                        with self.assertRaises(ValueError):
                            provider.start(PROFILE, b"test")
                            if at >= 1:
                                provider.activate(live_window(provider.activate), 1050)
                            if at >= 2:
                                provider.close(original_receipts())
                    finally:
                        provider.dispose()
                self.assertEqual(ports.steps[0], (channel, data[-1:]))
                self.assertEqual((ports.report["status"], ports.report["repliesMatched"]), ("UNKNOWN", at))
                self.assertEqual("launchToReadyUs" in ports.report, at >= 1)
                self.assertEqual("activationUs" in ports.report, at >= 2)
                if at >= 1:
                    self.assertEqual(ports.report["launchToReadyUs"], 125000)
                if at >= 2:
                    self.assertEqual(ports.report["activationUs"], 62500)
                self.assertTrue(ports.files["provider.output.private.bin"].endswith(reply[:1]))
                self.assertFalse(ports.open_fds)

    def test_broken_bootstrap_keeps_diagnostics_even_when_exit_matches(self):
        for phase, credential, channel, code, marker in (
            ("run", CREDENTIAL, "profile", 4, b"API_CREDIT_OPERATOR_BOOTSTRAP_REFUSED\n"),
            ("run", CREDENTIAL, "credential", 0, CLOSED),
            ("offer-refusal", b"", "profile", 1, b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n"),
            ("provider-journal", None, "profile", 0, b"ISSUED_PROVIDER_JOURNAL_INITIALIZED\n"),
            ("recovery", None, "profile", 0, CLOSED),
        ):
            with self.subTest(phase=phase, channel=channel):
                ports = Transcript([("stderr", marker[:3]), (channel, b"syn"), (channel, None),
                                    *closed_streams(marker[3:])], exit_code=code)
                commands = [b"pending\n", CLOSE_COMMAND] if phase == "run" else []
                replies = [] if phase == "offer-refusal" else [b"reply\n"]
                with self.assertRaises(BrokenPipeError):
                    ports.exchange(self.harness, commands, replies, phase=phase, credential=credential)
                report = json.loads(ports.files[phase + ".process.private.json"])
                self.assertEqual(report["status"], "UNKNOWN")
                self.assertTrue(report["inputPipeClosedEarly"] and report["outputEOF"])
                self.assertEqual((report["failedInput"], report["failedInputBytesWritten"]), (channel, 3))
                self.assertNotIn("launchToExitUs", report)
                self.assertEqual(report["commandsWritten"], 0)
                self.assertEqual(report["childExit"], code)
                self.assertFalse(report["childObservedLive"])
                self.assertEqual(report["stderrBytes"], len(marker))
                self.assertEqual(ports.files[phase + ".stderr.private.bin"], marker)
                self.assertFalse(ports.open_fds)

    def test_partial_funding_command_never_advances_from_diagnostic_output(self):
        _, commands, replies = dialogue(4, activate=True)
        ports = Transcript([("profile", PROFILE), ("credential", CREDENTIAL),
                            ("command", commands[0]), ("output", replies[0]),
                            ("command", commands[1]), ("output", replies[1]),
                            ("command", commands[2][:4]), ("command", None),
                            ("output", replies[2]), *closed_streams()])
        with self.assertRaises(BrokenPipeError):
            ports.exchange(self.harness, commands, replies, activate=True)
        self.assertEqual(ports.report["failedInput"], "command")
        self.assertEqual(ports.report["fundingSubmitBytesWritten"], 4)
        self.assertEqual(ports.report["repliesMatched"], 2)
        self.assertEqual(ports.report["commandsWritten"], 2)
        self.assertEqual(ports.files["run.output.private.bin"], b"".join(replies[:3]))
        self.assertEqual((ports.observer_preparations, ports.activations), (0, 0))
        self.assertEqual(ports.report["status"], "UNKNOWN")

    def test_provider_reserves_the_pause_at_each_activation_write(self):
        provider_type = self.harness.__globals__["ProviderProcess"]
        plan = dict(startupReply=b"started\n", activationCommand=b"activate\n",
                    activationReply=b"activated\n", closeReply=b"closed\n")
        command = plan["activationCommand"]
        for written in (0, 3):
            for clock, cutoff in (("wall_ms", FUNDING_WINDOW["purchaseExpiresAtMs"] - 1050),
                                  ("wall_ms", 1000999), ("now", 3.0)):
                with self.subTest(written=written, clock=clock):
                    provider = provider_type("node", Path("."), Path("."), plan, 100, 5, {})
                    ports = Transcript([("profile", PROFILE), ("tls", b"test"), ("output", plan["startupReply"]),
                                        ("command", command[:3]), ("command", command[3:]),
                                        ("output", plan["activationReply"])])
                    selected = ("command", command[:3] if written == 0 else command[3:])
                    select = ports.select

                    def consume_required_pause(timeout):
                        ready = select(timeout)
                        if ports.steps[0] == selected:
                            setattr(ports, clock, cutoff)
                        return ready

                    with patch.object(ports, "select", side_effect=consume_required_pause), ports.patched_ports(provider.start):
                        try:
                            provider.start(PROFILE, b"test")
                            window = live_window(provider.activate)
                            self.assertTrue(window.service_fits(1050))
                            with self.assertRaises(ValueError):
                                provider.activate(window, 1050)
                        finally:
                            provider.dispose()
                    report = json.loads(ports.files["provider.process.private.json"])
                    self.assertEqual((report["commandsWritten"], report["repliesMatched"]), (0, 1))
                    self.assertEqual(report["status"], "UNKNOWN")
                    self.assertEqual(report["serviceWindowRefusal"], dict(
                        stage="ACTIVATE", frameBytesWritten=written, requiredPauseMs=1050,
                        minimumRecoveryBootstrapMs=1002, minimumBeforeHistoryMs=1003,
                        purchaseTimeRefused=clock == "wall_ms", deadlineRefused=clock == "now"))
                    self.assertTrue(report["childObservedLive"])
                    self.assertEqual(ports.steps[0], selected)
                    self.assertFalse(ports.open_fds)

    def test_provider_early_input_close_retains_exit_without_advancing(self):
        provider_type = self.harness.__globals__["ProviderProcess"]
        plan = dict(startupReply=b"started\n", activationCommand=b"activate\n",
                    activationReply=b"activated\n", closeReply=b"closed\n")
        marker = b"ISSUED_PROVIDER_HELD\n"
        for channel in ("tls", "command"):
            with self.subTest(channel=channel):
                provider = provider_type("node", Path("."), Path("."), plan, 100, 5, {})
                startup = [("profile", PROFILE)]
                if channel == "command":
                    startup.extend([("tls", b"test"), ("output", plan["startupReply"])])
                ports = Transcript([*startup, (channel, None), ("output", plan["activationReply"]),
                                    *closed_streams(marker)], exit_code=4)
                with ports.patched_ports(provider.start), self.assertRaises(BrokenPipeError):
                    try:
                        provider.start(PROFILE, b"test")
                        provider.activate(live_window(provider.activate), 1050)
                    finally:
                        provider.dispose()
                report = json.loads(ports.files["provider.process.private.json"])
                self.assertEqual(report["status"], "UNKNOWN")
                self.assertEqual(report["failedInput"], channel)
                self.assertEqual(report["repliesMatched"], int(channel == "command"))
                self.assertEqual(report["commandsWritten"], 0)
                self.assertTrue(report["outputEOF"])
                self.assertEqual(report["childExit"], 4)
                self.assertFalse(report["childObservedLive"])
                self.assertEqual(ports.files["provider.stderr.private.bin"], marker)
                self.assertFalse(ports.open_fds)

    def test_broken_input_drain_shares_the_existing_output_limit(self):
        ports = Transcript([("stderr", b"a"), ("profile", None)] + [("stderr", b"b" * 4096)] * 16)
        with self.assertRaises(ValueError):
            ports.exchange(self.harness, [], [b"reply\n"], phase="recovery", credential=None)
        self.assertEqual(ports.files["recovery.stderr.private.bin"], b"a" + b"b" * 65535)
        self.assertEqual(ports.report["status"], "UNKNOWN")
        self.assertFalse(ports.report["outputEOF"])
        self.assertIsNone(ports.report["childExit"])
        self.assertFalse(ports.open_fds)

    def test_broken_input_cannot_extend_deadline_or_infer_exit_from_eof(self):
        for now, budget in ((0, 1), (4.75, 0.25)):
            with self.subTest(now=now):
                ports = Transcript([("profile", None), *closed_streams()])
                # Consume the budget after admission, at the broken write.
                write = ports.write

                def break_input(fd, data):
                    ports.now = now
                    return write(fd, data)

                with patch.object(ports, "write", side_effect=break_input), \
                        patch.object(ports, "wait", side_effect=TimeoutExpired("child", budget)) as wait, \
                        self.assertRaises(BrokenPipeError):
                    ports.exchange(self.harness, [], [b"reply\n"], phase="recovery", credential=None)
                wait.assert_called_once_with(timeout=budget)
                self.assertEqual(ports.report["status"], "UNKNOWN")
                self.assertTrue(ports.report["outputEOF"])
                self.assertIsNone(ports.report["childExit"])
                self.assertTrue(ports.report["childObservedLive"])
                self.assertFalse(ports.open_fds)

    def test_broken_input_stops_at_the_observation_deadline_and_leaves_the_peer_alone(self):
        ports = Transcript([("profile", None), ("stderr", b"late diagnostic")])
        _, commands, expected = dialogue(4, activate=True)
        peer = Mock()
        peer_fd = 900

        def watch(selector):
            ports.registered[peer_fd] = SimpleNamespace(fd=peer_fd, events=EVENT_READ, data=peer)

        def select(timeout):
            if ports.steps[0][0] == "stderr":
                self.assertNotIn(peer_fd, ports.registered)
                self.assertEqual(timeout, 1)
                ports.now += timeout
            return original_select(timeout)

        peer.watch.side_effect = watch
        original_select = ports.select
        with patch.object(ports, "select", side_effect=select), ports.patched_ports(self.harness), \
                self.assertRaises(BrokenPipeError):
            self.harness("node", Path("."), Path("."), "run", PROFILE, CREDENTIAL,
                         commands, expected, 100, 5, {}, peer, None, ports.prepare_observer, live_window(self.harness), 125)
        self.assertEqual(ports.files["run.stderr.private.bin"], b"")
        self.assertFalse(ports.report["outputEOF"])
        self.assertTrue(ports.report["childObservedLive"])
        self.assertFalse(ports.open_fds)
        peer.pump_read.assert_not_called()
        peer.activate.assert_not_called()
        peer.close.assert_not_called()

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

    def receipt_dialogue(self):
        from hashlib import sha256

        placeholder = self.harness.__globals__["EXECUTION_RECEIPT_TEMPLATE"]
        codes = [b"sha256:" + sha256(bytes([i])).hexdigest().encode() for i in range(100)]
        frames = 105
        commands = [f"command {i:03d}\n".encode() for i in range(frames)] + [CLOSE_COMMAND]
        commands[2] = SUBMIT_COMMAND
        expected = [f"reply {i:03d}\n".encode() for i in range(4)]
        replies = expected.copy()
        for index in [*range(100), 0]:
            request_id = placeholder.decode() if index == 0 else f"call.{index}"
            expected.append(receipt_frame(placeholder, request_id))
            replies.append(receipt_frame(codes[index], request_id))

        pause_before = 54
        pause_seconds = self.harness.__globals__["BUYER_SERVICE_PAUSE_SECONDS"]

        def exchange_with(replies, during_pause=None):
            steps = [("profile", PROFILE), ("credential", CREDENTIAL)]
            for index, (command, reply) in enumerate(zip(commands[:-1], replies, strict=True)):
                if index == pause_before:
                    steps.extend(during_pause if during_pause is not None else [("service-pause", pause_seconds)])
                steps.extend((("command", command), ("output", reply)))
                if index == 2:
                    steps.extend((("prepare-observer", b""), ("activate", b"")))
            steps.append(("command", CLOSE_COMMAND))
            ports = Transcript(steps + closed_streams())
            received = []
            return ports, received

        return commands, expected, replies, codes, exchange_with

    def test_service_timing_excludes_setup_and_separates_pause_and_replay(self):
        commands, expected, replies, _, exchange_with = self.receipt_dialogue()
        # The simulated selector waits until absolute time 1.8 s. The first
        # batch began at 0.25 s and ended at 0.75 s.
        ports, received = exchange_with(replies, [("service-pause", 1.8)])
        # The first service write blocks once and then transfers two fragments.
        # Its reply also arrives in pieces. The replay has the same reply bytes.
        start = ports.steps.index(("command", commands[4]))
        ports.steps = deque([*list(ports.steps)[:start], ("command", b""),
                             ("command", commands[4][:3]), ("command", commands[4][3:]),
                             ("output", replies[4][:-1]), ("output", replies[4][-1:]),
                             *list(ports.steps)[start + 2:]])
        instants = {
            ("command", commands[0]): 0.01, ("output", replies[0]): 0.06,
            ("output", replies[1]): 0.08, ("output", replies[2]): 0.22,
            ("command", commands[3]): 0.225, ("output", replies[3]): 0.25,
            ("command", b""): 0.275, ("command", commands[4][:3]): 0.30,
            ("command", commands[4][3:]): 0.32, ("output", replies[4][:-1]): 0.347,
            ("output", replies[4][-1:]): 0.35, ("output", replies[53]): 0.75,
            ("command", commands[54]): 1.9, ("output", replies[54]): 2.0,
            ("output", replies[103]): 2.8, ("command", commands[104]): 2.825,
            ("output", replies[104]): 2.925, ("command", CLOSE_COMMAND): 3.5,
        }
        select, write = ports.select, ports.write

        def timed_select(timeout):
            event = ports.steps[0]
            ready = select(timeout)
            ports.now = instants.get(event, ports.now)
            return ready

        def write_fragment(fd, data):
            if ports.steps[0] == ("command", b""):
                ports.transfer(fd, EVENT_WRITE)
                raise BlockingIOError()
            return write(fd, data)

        with patch.object(ports, "select", side_effect=timed_select), \
                patch.object(ports, "write", side_effect=write_fragment):
            report = ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
        observed = json.loads(ports.files["run.process.private.json"])
        self.assertEqual(observed["launchToExitUs"], 3500000)
        self.assertEqual(observed["commandTimingUs"], dict(
            launchToPrepared=60000, prepare=50000, commit=20000, submitFunding=140000, handoff=25000,
            originals=[50000, *([0] * 48), 400000, 100000, *([0] * 48), 800000], exactReplay=100000))
        self.assertEqual(observed["serviceTimingUs"], dict(
            firstBatch=500000, admissionPause=1050000, secondBatch=1000000,
            exactReplay=125000, remainingAtReplay=2075000))
        self.assertEqual(observed["originalTimingSummary"], dict(
            firstBatch=dict(count=50, p50Us=0, p95Us=0, maxUs=400000, slowestOrdinal=50),
            secondBatch=dict(count=50, p50Us=0, p95Us=0, maxUs=800000, slowestOrdinal=100),
            allOriginals=dict(count=100, p50Us=0, p95Us=0, maxUs=800000, slowestOrdinal=100)))
        self.assertEqual(observed, report)
        self.assertEqual(report["status"], "PROCESS_PROTOCOL_PASS")

        # Distinguish nearest rank from interpolation and preserve the original order.
        durations = [*range(50, 0, -1), *range(51, 101)]
        self.assertEqual(self.harness.__globals__["summarize_original_timings"](durations), dict(
            firstBatch=dict(count=50, p50Us=25, p95Us=48, maxUs=50, slowestOrdinal=1),
            secondBatch=dict(count=50, p50Us=75, p95Us=98, maxUs=100, slowestOrdinal=100),
            allOriginals=dict(count=100, p50Us=50, p95Us=95, maxUs=100, slowestOrdinal=100)))
        self.assertEqual(durations, [*range(50, 0, -1), *range(51, 101)])

        # A failed exit after replay retains the observations without declaring success.
        ports, received = exchange_with(replies)
        ports.exit_code = 1
        with self.assertRaises(ValueError):
            ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
        self.assertEqual(ports.report["status"], "UNKNOWN")
        self.assertEqual(ports.report["serviceTimingUs"], dict(
            firstBatch=0, admissionPause=1050000, secondBatch=0, exactReplay=0, remainingAtReplay=3950000))
        # Every duration ties at zero. Keep the first ordinal in each group.
        summary = ports.report["originalTimingSummary"]
        self.assertEqual([summary[key]["slowestOrdinal"] for key in ("firstBatch", "secondBatch", "allOriginals")],
                         [1, 51, 1])

    def test_database_lengths_follow_matched_replies_before_the_next_command(self):
        commands, expected, replies, _, exchange_with = self.receipt_dialogue()
        checkpoints = (("handoff", 0), ("firstBatch", 50), ("secondBatch", 100), ("exactReplay", 100))
        for stop in (None, 0, 1, 2, 3):
            with self.subTest(stop=stop):
                ports, received = exchange_with(replies)
                observed = {}

                def sample():
                    label, count = checkpoints[len(observed)]
                    self.assertEqual(len(received), count)
                    if len(observed) == stop:
                        raise OSError("observation unavailable")
                    observed[label] = dict(payer=str(4096 + count), service=str(8192 + count))
                    return live_file_sample(count)

                def run():
                    return ports.exchange(self.harness, commands, expected, activate=True, receipts=received,
                                          observe_service_files=sample)

                if stop is None:
                    self.assertEqual(run()["status"], "PROCESS_PROTOCOL_PASS")
                    self.assertEqual(len(observed), 4)
                    self.assertEqual(ports.report["fundingFileMetadataChanges"], {"firstBatch": [], "secondBatch": []})
                    self.assertEqual(ports.report["replayFileMetadataChanges"], [])
                else:
                    with self.assertRaises(OSError):
                        run()
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                    written = (4, 54, 104, 105)[stop]
                    self.assertEqual(ports.report["commandsWritten"], written)
                    self.assertEqual(next(data for role, data in ports.steps if role == "command"), commands[written])
                    self.assertNotIn("replayFileMetadataChanges", ports.report)
                self.assertEqual(ports.report["serviceDatabaseBytes"], observed)

        # A delayed sample cannot extend the deadline or allow a replay.
        ports, received = exchange_with(replies)

        def delayed_sample():
            if len(received) == 100:
                ports.now = 5
            return live_file_sample()

        with self.assertRaises(ValueError):
            ports.exchange(self.harness, commands, expected, activate=True, receipts=received,
                           observe_service_files=delayed_sample)
        self.assertEqual(ports.report["status"], "UNKNOWN")
        self.assertEqual(ports.report["commandsWritten"], 104)
        self.assertNotIn("exactReplay", ports.report["commandTimingUs"])

    def test_funding_files_must_stay_unchanged_before_second_batch_and_replay(self):
        commands, expected, replies, codes, exchange_with = self.receipt_dialogue()
        for batch, label, count in ((1, "firstBatch", 50), (2, "secondBatch", 100)):
            for role, field in (("spending", 5), ("intake", 4), ("observer", 6)):
                with self.subTest(batch=label, role=role):
                    ports, received = exchange_with(replies)
                    samples = [live_file_sample(n) for n in (0, 50, 100)]
                    row = list(samples[batch][role])
                    row[field] += 1
                    samples[batch][role] = tuple(row)
                    with self.assertRaises(ValueError):
                        ports.exchange(self.harness, commands, expected, activate=True, receipts=received,
                                       observe_service_files=Mock(side_effect=samples))
                    self.assertEqual(received, codes[:count])
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                    self.assertEqual(ports.report["commandsWritten"], 4 + count)
                    self.assertEqual(next(data for kind, data in ports.steps if kind == "command"), commands[4 + count])
                    if batch == 1:
                        self.assertEqual(ports.steps[0], ("service-pause", 1.05))
                    self.assertEqual(ports.report["fundingFileMetadataChanges"][label], [role])
                    self.assertNotIn("replayFileMetadataChanges", ports.report)

    def test_exact_replay_requires_unchanged_live_metadata_before_close(self):
        commands, expected, replies, codes, exchange_with = self.receipt_dialogue()
        for roles, field in ((("payer",), 5), (("service",), 6), (("intake",), 5),
                             (("spending",), 6), (("observer",), 5), (("payer", "service"), 4)):
            with self.subTest(roles=roles, field=field):
                ports, received = exchange_with(replies)
                after = live_file_sample(100)
                for role in roles:
                    row = list(after[role])
                    row[field] += 1
                    after[role] = tuple(row)
                sample = Mock(side_effect=[live_file_sample(n) for n in (0, 50, 100)] + [after])
                with self.assertRaises(ValueError):
                    ports.exchange(self.harness, commands, expected, activate=True, receipts=received,
                                   observe_service_files=sample)
                self.assertEqual(received, codes)
                self.assertEqual(ports.report["status"], "UNKNOWN")
                self.assertEqual(ports.report["repliesMatched"], 105)
                self.assertEqual(ports.report["commandsWritten"], 105)
                self.assertEqual(ports.steps[0], ("command", CLOSE_COMMAND))
                self.assertEqual(ports.report["replayFileMetadataChanges"], list(roles))
                sizes = ports.report["serviceDatabaseBytes"]
                self.assertEqual(sizes["secondBatch"] == sizes["exactReplay"], field != 4)

    def test_unfinished_service_intervals_stay_absent(self):
        commands, expected, replies, _, exchange_with = self.receipt_dialogue()
        completed = dict(firstBatch=0, admissionPause=1050000, secondBatch=0)
        for index, intervals in ((0, {}), (2, {}), (53, {}),
                                 (103, dict(firstBatch=0, admissionPause=1050000)), (104, completed)):
            with self.subTest(reply=index):
                partial = replies.copy()
                partial[index] = partial[index][:-1]
                ports, received = exchange_with(partial)
                cut = ports.steps.index(("output", partial[index]))
                ports.steps = deque([*list(ports.steps)[:cut + 1], ("output", b"")])
                with self.assertRaises(ValueError):
                    ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
                self.assertEqual(ports.report["status"], "UNKNOWN")
                self.assertEqual(ports.report["repliesMatched"], index)
                self.assertNotIn("replayFileMetadataChanges", ports.report)
                self.assertEqual(ports.report["serviceTimingUs"], intervals)
                self.assertEqual(set(ports.report["serviceDatabaseBytes"]), {
                    key for boundary, key in ((4, "handoff"), (54, "firstBatch"), (104, "secondBatch"))
                    if index >= boundary})
                self.assertEqual("originalTimingSummary" in ports.report, index == 104)
                matched = ports.report["commandTimingUs"]
                self.assertEqual(matched["originals"], [0] * max(0, index - 4))
                self.assertEqual("launchToPrepared" in matched, index > 0)
                self.assertEqual("submitFunding" in matched, index > 2)
                self.assertNotIn("exactReplay", matched)

    def test_delayed_funding_reply_stops_before_observer_or_activation(self):
        commands, expected, replies, _, exchange_with = self.receipt_dialogue()
        for issue, wall, now, limits in (
                ("future", 997999, 0, {}), ("reversal", 1000999, 0, {}), ("age", 1004000, 0, {}),
                ("expiry", 1006000, 0, dict(maximumInitialAgeSeconds=10)),
                ("purchase", 1003000, 0, dict(purchaseExpiresAtMs=1004050)),
                ("budget", 1001000, 5 - 2.0525, {})):
            with self.subTest(issue=issue), patch.dict(FUNDING_WINDOW, limits):
                ports, received = exchange_with(replies, [("service-pause", now + 1.05)])
                select = ports.select

                def delay(timeout):
                    ready = select(timeout)
                    if ports.steps[0] == ("output", replies[2]):
                        ports.wall_ms, ports.now = wall, now
                    return ready

                with patch.object(ports, "select", side_effect=delay), self.assertRaises(ValueError):
                    ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
                self.assertEqual(ports.steps[0], ("prepare-observer", b""))
                self.assertEqual((ports.observer_preparations, ports.activations), (0, 0))
                self.assertEqual((ports.report["commandsWritten"], ports.report["repliesMatched"]), (3, 3))
                self.assertEqual(ports.report["status"], "UNKNOWN")
                self.assertEqual(ports.report["observerWindowRefused"], issue != "budget")
                self.assertEqual(ports.report["observerBudgetRefused"], issue == "budget")
                self.assertFalse(received or ports.open_fds)

    def test_submit_must_leave_whole_milliseconds_for_history_bootstrap(self):
        commands, expected, replies, _, exchange_with = self.receipt_dialogue()
        for written in (0, 3):
            with self.subTest(sent=written):
                ports, received = exchange_with(replies)
                submit = commands[2]
                delayed = 5 - (125 + 1050 + 1002.5) / 1000
                with ports.delay_command_fragment(submit, written, delayed), self.assertRaises(ValueError):
                    ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
                self.assertEqual(ports.steps[0], ("command", submit[written:]))
                self.assertTrue(ports.report["fundingBudgetRefused"])
                self.assertFalse(ports.report["fundingWindowRefused"])
                self.assertEqual(ports.report["fundingSubmitBytesWritten"], written)
                self.assertEqual((ports.observer_preparations, ports.activations), (0, 0))

    def test_clock_reversal_during_pause_preserves_only_the_first_batch(self):
        commands, expected, replies, codes, exchange_with = self.receipt_dialogue()
        ports, received = exchange_with(replies)
        select = ports.select

        def rewind(timeout):
            waiting = ports.steps[0][0] == "service-pause"
            before = ports.wall_ms
            ready = select(timeout)
            if waiting:
                ports.wall_ms = before - 1
            return ready

        with patch.object(ports, "select", side_effect=rewind), self.assertRaises(ValueError):
            ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
        self.assertEqual(received, codes[:50])
        self.assertEqual(ports.report["status"], "UNKNOWN")
        self.assertEqual(ports.report["serviceWindowRefusal"]["stage"], "PAUSE")
        self.assertTrue(ports.report["serviceWindowRefusal"]["purchaseTimeRefused"])
        self.assertEqual(ports.report["commandsWritten"], 54)
        self.assertEqual(ports.steps[0][0], "service-pause")

    def test_clock_reversal_stops_handoff_both_batches_and_replay_at_the_next_fragment(self):
        commands, expected, replies, codes, exchange_with = self.receipt_dialogue()
        for index in (3, 4, 53, 54, 103, 104):
            for written in (0, 3):
                with self.subTest(index=index, written=written):
                    ports, received = exchange_with(replies)
                    command = commands[index]
                    elapsed = 0 if index < 54 else 1.05
                    with ports.delay_command_fragment(command, written, elapsed, rewind_ms=1), self.assertRaises(ValueError):
                        ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
                    self.assertEqual(ports.steps[0], ("command", command[written:]))
                    self.assertEqual(received, codes[:max(0, index - 4)])
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                    self.assertEqual(ports.report["commandsWritten"], index)
                    self.assertEqual(ports.report["repliesMatched"], index)
                    refusal = ports.report["serviceWindowRefusal"]
                    self.assertEqual(refusal["frameBytesWritten"], written)
                    self.assertTrue(refusal["purchaseTimeRefused"])
                    self.assertFalse(refusal["deadlineRefused"])
                    self.assertFalse(ports.open_fds)

    def test_history_bootstrap_survives_both_batches_and_exact_replay(self):
        commands, expected, replies, codes, exchange_with = self.receipt_dialogue()
        # Only the first batch still needs the service pause. Either batch
        # must leave the history bootstrap and a positive probe allowance.
        for index in (3, 4, 53, 54, 103, 104):
            pause = 1050 if index < 54 else 0
            for written in (0, 3):
                with self.subTest(index=index, sent=written):
                    delayed = 5 - (pause + 1002.5) / 1000
                    schedule = [("service-pause", delayed + 1.05)] if pause else None
                    ports, received = exchange_with(replies, schedule)
                    command = commands[index]
                    with ports.delay_command_fragment(command, written, delayed), self.assertRaises(ValueError):
                        ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
                    self.assertEqual(ports.steps[0], ("command", command[written:]))
                    self.assertEqual(received, codes[:max(0, index - 4)])
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                    self.assertEqual(ports.report["commandsWritten"], index)
                    self.assertEqual(ports.report["repliesMatched"], index)
                    self.assertEqual(ports.report["serviceWindowRefusal"], dict(
                        stage="HANDOFF" if index == 3 else "SERVICE", frameBytesWritten=written,
                        requiredPauseMs=pause, minimumRecoveryBootstrapMs=1002, minimumBeforeHistoryMs=1003,
                        purchaseTimeRefused=False, deadlineRefused=True))
                    self.assertFalse(ports.open_fds)

        # Enough time for history but no second service pause. This allowance
        # applies only to the deadline, even when the purchase is about to expire.
        ports, received = exchange_with(replies)
        select = ports.select

        def near_deadline(timeout):
            ready = select(timeout)
            if ports.steps[0] == ("command", commands[54]):
                ports.now = 5 - 1.0035
                ports.wall_ms = FUNDING_WINDOW["purchaseExpiresAtMs"] - 1
            return ready

        with patch.object(ports, "select", side_effect=near_deadline):
            result = ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
        self.assertEqual(result["status"], "PROCESS_PROTOCOL_PASS")
        self.assertEqual(received, codes)

    def test_history_allowance_is_checked_after_observation_and_before_the_batch_pause(self):
        commands, expected, replies, _, exchange_with = self.receipt_dialogue()
        for stage, index in (("ACTIVATE", 3), ("PAUSE", 54)):
            with self.subTest(stage=stage):
                ports, received = exchange_with(replies, [("service-pause", 3 + 1.05)])
                select = ports.select

                def prepare():
                    ports.prepare_observer()
                    if stage == "ACTIVATE":
                        ports.now = 3

                def slow_reply(timeout):
                    ready = select(timeout)
                    if stage == "PAUSE" and ports.steps[0] == ("output", replies[53]):
                        ports.now = 3
                    return ready

                with patch.object(ports, "select", side_effect=slow_reply), self.assertRaises(ValueError):
                    ports.exchange(self.harness, commands, expected, activate=True, receipts=received,
                                   prepare_observer=prepare)
                self.assertEqual(ports.activations, int(stage == "PAUSE"))
                self.assertEqual(ports.report["commandsWritten"], index)
                self.assertEqual(ports.report["repliesMatched"], index)
                self.assertFalse(ports.report["serviceAdmissionPauseMatched"])
                self.assertEqual(ports.report["serviceWindowRefusal"], dict(
                    stage=stage, frameBytesWritten=0, requiredPauseMs=1050,
                    minimumRecoveryBootstrapMs=1002, minimumBeforeHistoryMs=1003,
                    purchaseTimeRefused=False, deadlineRefused=True))

    def test_receipt_template_preserves_all_other_bytes_and_exact_replay(self):
        commands, expected, replies, codes, exchange_with = self.receipt_dialogue()
        pause_before = 54
        pause_seconds = self.harness.__globals__["BUYER_SERVICE_PAUSE_SECONDS"]
        ports, received = exchange_with(replies)
        report = ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
        self.assertEqual(report["status"], "PROCESS_PROTOCOL_PASS")
        self.assertEqual(report["commandsWritten"], 106)
        self.assertEqual(report["repliesMatched"], 105)
        self.assertEqual(received, codes)
        self.assertTrue(report["serviceAdmissionPauseEntered"])
        self.assertTrue(report["serviceAdmissionPauseMatched"])
        self.assertEqual(ports.now, 1.05)

        # The second batch and replay must not reserve the pause a second time.
        ports, received = exchange_with(replies)
        activate = ports.activate

        def late_activation(window, pause_ms):
            activate(window, pause_ms)
            ports.wall_ms = window.terms["purchaseExpiresAtMs"] - pause_ms - 1

        with patch.object(ports, "activate", side_effect=late_activation):
            report = ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
        self.assertEqual(report["status"], "PROCESS_PROTOCOL_PASS")
        self.assertEqual(ports.wall_ms, FUNDING_WINDOW["purchaseExpiresAtMs"] - 1)
        self.assertEqual(received, codes)

        for index in (3, 4, pause_before - 1):
            for clock, cutoff in (("now", 3.95), ("wall_ms", FUNDING_WINDOW["purchaseExpiresAtMs"] - 1050)):
                with self.subTest(before_pause=index, clock=clock):
                    ports, received = exchange_with(replies)
                    select = ports.select

                    def consume_required_pause(timeout):
                        ready = select(timeout)
                        if ports.steps[0] == ("command", commands[index]):
                            setattr(ports, clock, cutoff)
                        return ready

                    with patch.object(ports, "select", side_effect=consume_required_pause), self.assertRaises(ValueError):
                        ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
                    self.assertEqual(ports.report["commandsWritten"], index)
                    self.assertEqual(ports.report["repliesMatched"], index)
                    self.assertEqual(ports.steps[0], ("command", commands[index]))
                    self.assertEqual(ports.report["serviceWindowRefusal"], dict(
                        stage="HANDOFF" if index == 3 else "SERVICE", frameBytesWritten=0, requiredPauseMs=1050,
                        minimumRecoveryBootstrapMs=1002, minimumBeforeHistoryMs=1003,
                        purchaseTimeRefused=clock == "wall_ms", deadlineRefused=clock == "now"))
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                    self.assertFalse(ports.open_fds)

        for index, changed in (
            (4, expected[4]),
            (4, replies[4].replace(codes[0], codes[1], 1)),
            (4, receipt_frame(codes[0], codes[0].decode())),
            (104, receipt_frame(codes[0], codes[0].decode())),
            (5, replies[5].replace(codes[1], codes[0])),
            (104, replies[-1].replace(codes[0], codes[1])),
        ):
            with self.subTest(index=index, changed=changed):
                wrong = list(replies)
                wrong[index] = changed
                ports, received = exchange_with(wrong)
                with self.assertRaises(ValueError):
                    ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
                self.assertEqual(ports.report["repliesMatched"], index)
                self.assertEqual(ports.report["commandsWritten"], index + 1)
                self.assertEqual(ports.report["status"], "UNKNOWN")

        for reason in ("deadline", "expired grant", "buyer output EOF"):
            with self.subTest(pause_refusal=reason):
                during_pause = [("output", b"")] if reason == "buyer output EOF" else None
                ports, received = exchange_with(replies, during_pause)
                select = ports.select

                def select_at_boundary(timeout):
                    ready = select(timeout)
                    if reason == "deadline" and ports.steps[0] == ("output", replies[pause_before - 1]):
                        ports.now = 4.5
                    if reason == "expired grant" and ports.steps[0] == ("service-pause", pause_seconds):
                        ports.wall_ms = FUNDING_WINDOW["purchaseExpiresAtMs"]
                    return ready

                with patch.object(ports, "select", side_effect=select_at_boundary), self.assertRaises(ValueError):
                    ports.exchange(self.harness, commands, expected, activate=True, receipts=received)
                self.assertEqual(ports.report["status"], "UNKNOWN")
                self.assertTrue(ports.report["serviceAdmissionPauseEntered"])
                self.assertFalse(ports.report["serviceAdmissionPauseMatched"])
                self.assertEqual(set(ports.report["serviceTimingUs"]), {"firstBatch"})
                self.assertEqual(ports.report["commandsWritten"], pause_before)
                self.assertEqual(ports.report["repliesMatched"], pause_before)
                self.assertEqual(received, codes[:50])

    def test_history_receipts_preserve_identifiers_containing_the_placeholder(self):
        scope = self.harness.__globals__
        marker = scope["EXECUTION_RECEIPT_TEMPLATE"]
        # The first original also occurs in the reviewed recovery reply and replay.
        data = history_fixture(scope, identifiers={0: marker.decode(), 99: "last." + marker.decode()})
        commands, _ = scope["capture_buyer_transcript"](data, {})
        _, rows = scope["recorded_history_plan"](data, commands)
        codes = [f"sha256:{i:064x}".encode() for i in range(1, 101)]
        actual = json.loads(scope["recorded_history_reply"](rows, codes))
        self.assertEqual(len(actual), 100)
        for i, result in enumerate(actual):
            expected = json.loads(rows[i])
            expected["cachedResult"]["resultCode"] = codes[i].decode()
            expected["responseJson"] = expected["responseJson"].replace(marker.decode(), codes[i].decode())
            self.assertEqual(result, expected)
        self.assertEqual(actual[0]["requestId"], marker.decode())
        self.assertEqual(actual[-1]["requestId"], "last." + marker.decode())

    def test_history_plan_derives_the_complete_reply_for_each_original(self):
        scope = runpy.run_path(str(HARNESS))
        plan, encode = scope["recorded_history_plan"], scope["canonical_line"]
        data = history_fixture(scope)
        commands = data["commands"].splitlines(keepends=True)
        first = json.loads(data["recoveryReply"])
        _, rows = plan(data, commands)
        self.assertEqual(rows, [encode({**first, "requestId": f"call.{i}"})[:-1] for i in range(100)])
        for grant in (b"x" * 128, b"x" * 129, b"bad/id"):
            uniform = history_fixture(scope, grant=grant.decode())
            lines = uniform["commands"].splitlines(keepends=True)
            if grant == b"x" * 128:
                self.assertEqual(len(plan(uniform, lines)[1]), 100)
            else:
                with self.subTest(grant_bytes=len(grant)), self.assertRaises(ValueError):
                    plan(uniform, lines)
        for change in (
            dict(status="CACHED_SUCCESS", localReconciliationRequired=False),
            dict(originalCheckpointPinsMatched=False), dict(deliveryConfirmed=True),
            dict(snapshotAtomicAcrossStores=True), dict(source="BACKEND_CACHE"),
            dict(localReconciliationRequired=1), dict(resultAvailable=1),
            dict(mayDispatchService=True), dict(extra=True),
            dict(cachedResult={**first["cachedResult"], "statusCode": 201}),
        ):
            altered = encode({**first, **change})
            self.assertEqual(altered.count(scope["EXECUTION_RECEIPT_TEMPLATE"]), 2)
            with self.subTest(fields=list(change)), self.assertRaises(ValueError):
                plan({**data, "recoveryReply": altered}, commands)

    def test_history_selection_excludes_replay_and_checks_the_last_original_before_launch(self):
        scope = runpy.run_path(str(HARNESS))
        plan, encode = scope["recorded_history_plan"], scope["canonical_line"]
        data = history_fixture(scope)
        commands = data["commands"].splitlines(keepends=True)
        profile, templates = plan(data, commands)
        selected = json.loads(profile)
        self.assertEqual(len(selected["requests"]), 100)
        for replacement in (commands[4], encode(dict(json.loads(commands[5]), operation="replayService"))):
            with self.assertRaises(ValueError):
                plan(data, [*commands[:104], replacement, commands[105]])
        self.assertEqual(selected["requests"][-1], dict(requestId="call.99",
                         authorizationHeader=history_header(encode, "selected.grant", "call.99")))
        self.assertEqual(templates[0] + b"\n", data["recoveryReply"])
        for index, change in ((4, dict(authorizationHeader="ServiceCredit changed")),
                              (103, dict(requestId="call.0")), (103, dict(grantId="other")),
                              (103, dict(authorizationHeader="ServiceCredit " + "a" * 1011))):
            altered = json.loads(commands[index])
            altered["input"].update(change)
            with self.subTest(index=index, field=next(iter(change))), self.assertRaises(ValueError):
                plan(data, [*commands[:index], encode(altered), *commands[index + 1:]])
        reply_bytes = len(b"[" + b",".join(templates) + b"]")
        self.assertGreater(reply_bytes, len(profile))
        with patch.dict(plan.__globals__, {"HISTORY_LINE_BYTES": reply_bytes}):
            self.assertEqual(plan(data, commands), (profile, templates))
        with patch.dict(plan.__globals__, {"HISTORY_LINE_BYTES": reply_bytes - 1}), self.assertRaises(ValueError):
            plan(data, commands)
        # A longer final proof must fit the single-profile limit as well.
        last = json.loads(commands[103])
        last["input"]["authorizationHeader"] = history_header(encode, "selected.grant", "call.99", signature="....")
        with patch.dict(scope["CAPS"], recoveryProfile=len(data["recoveryProfile"]) + 2):
            plan(data, commands)
            with self.assertRaises(ValueError):
                plan(data, [*commands[:103], encode(last), *commands[104:]])
        with self.assertRaises(ValueError):
            scope["recorded_history_reply"](templates, [b"sha256:" + b"1" * 64] * 100)

    def test_history_rejects_misrouted_proofs_before_launch(self):
        scope = self.harness.__globals__
        encode = scope["canonical_line"]
        data = history_fixture(scope)
        frames = data["commands"].splitlines(keepends=True)
        # The original 50/51 boundary and the final original must each be checked.
        for index in (53, 54, 103):
            command = json.loads(frames[index])
            call = command["input"]
            for change in (dict(requestId="call.0"), dict(grantId="other"), dict(maxCostUnits=2),
                           dict(maxCostUnits=True), dict(proofVersion=True), dict(unexpected=True)):
                call["authorizationHeader"] = history_header(encode, call["grantId"], call["requestId"], **change)
                with self.subTest(index=index, field=next(iter(change))), self.assertRaises(ValueError):
                    scope["recorded_history_plan"](data, [*frames[:index], encode(command), *frames[index + 1:]])

    def test_history_requires_canonical_proof_bytes_without_verifying_signatures(self):
        scope = self.harness.__globals__
        encode = scope["canonical_line"]
        data = history_fixture(scope)
        frames = data["commands"].splitlines(keepends=True)
        command = json.loads(frames[103])
        header = command["input"]["authorizationHeader"]
        for altered in (header + "=", "ServiceCredit A", "ServiceCredit not.a.token",
                        history_header(lambda p: b" " + encode(p), "selected.grant", "call.99"),
                        history_header(lambda p: b'{"proofVersion":1,' + encode(p)[1:], "selected.grant", "call.99")):
            command["input"]["authorizationHeader"] = altered
            with self.assertRaises(ValueError):
                scope["recorded_history_plan"](data, [*frames[:103], encode(command), *frames[104:]])
        command["input"]["authorizationHeader"] = header
        command["input"]["originalRequestJson"] = scope["service_request_text"]("selected.grant", "call.99", 2)
        with self.assertRaises(ValueError):
            scope["recorded_history_plan"](data, [*frames[:103], encode(command), *frames[104:]])

    def test_bootstrap_uses_the_final_launch_clock_for_buyer_and_history(self):
        harness = self.harness
        begin = harness.__globals__["begin_launch"]
        for phase, now, expected in (("run", 4.96875, "31"), ("recovery", 3.9975, "1002"),
                                     ("recovery", 3.9985, None)):
            with self.subTest(phase=phase, now=now):
                ports, commands, replies = dialogue(1)
                credential = CREDENTIAL
                if phase == "recovery":
                    commands, replies, credential = [], [b"reply\n"], None

                def at_launch(*args, **kwargs):
                    ports.now = now
                    return begin(*args, **kwargs)

                ports.spawn = Mock(side_effect=OSError("declared launch failure"))
                with patch.dict(harness.__globals__, {"begin_launch": at_launch}), \
                        self.assertRaises(ValueError if expected is None else OSError):
                    ports.exchange(harness, commands, replies, phase=phase, credential=credential)
                if expected is None:
                    ports.spawn.assert_not_called()
                    self.assertEqual((ports.report["remainingWholeMs"], ports.report["minimumLaunchMs"]), (1001, 1002))
                else:
                    self.assertEqual(ports.spawn.call_args.args[0][-2:], ["--bootstrap-ms", expected])
                self.assertEqual(ports.report["launchEntered"], expected is not None)
                self.assertFalse(ports.report["launchReturned"])
                self.assertFalse(ports.open_fds)

    def test_history_wait_must_fit_before_starting_the_reader(self):
        ports = Transcript([])
        ports.now = 4
        with self.assertRaises(ValueError):
            ports.exchange(self.harness, [], [b"reply\n"], phase="recovery", credential=None)
        self.assertFalse(ports.report["launchEntered"])
        self.assertEqual(ports.report["status"], "UNKNOWN")
        self.assertFalse(ports.open_fds)

    def test_keyless_recorded_history_needs_no_command(self):
        scope = runpy.run_path(str(HARNESS))
        data = history_fixture(scope)
        profile, rows = scope["recorded_history_plan"](data, data["commands"].splitlines(keepends=True))
        codes = [f"sha256:{i:064x}".encode() for i in range(1, 101)]
        reply = scope["recorded_history_reply"](rows, codes)
        starts = [("profile", profile[:103]), ("profile", profile[103:])]

        def read_history(ports):
            return ports.exchange(self.harness, [], [reply], phase="recovery", credential=None, profile=profile)

        def stream(observed):
            return Transcript([*starts, ("output", observed[:65536]), ("output", observed[65536:]), *closed_streams()])

        self.assertGreater(len(reply), 65536)
        for observed in (reply[:-2], reply.replace(codes[-1], codes[0]), reply + b"x"):
            ports = stream(observed)
            with self.assertRaises(ValueError):
                read_history(ports)
            self.assertEqual(ports.report["status"], "UNKNOWN")
            self.assertEqual(ports.report["repliesMatched"], 0)
        ports = stream(reply)
        ports.wait_usage.side_effect = [dict(userCpuUs=200, systemCpuUs=10, ru_inblock=2, ru_oublock=0),
                                        dict(userCpuUs=240, systemCpuUs=19, ru_inblock=3, ru_oublock=0)]
        report = read_history(ports)
        self.assertEqual(report["waitUsage"], dict(userCpuUs=40, systemCpuUs=9, ru_inblock=1, ru_oublock=0))
        self.assertEqual(json.loads(ports.files["recovery.process.private.json"]), report)
        self.assertEqual(report["status"], "PROCESS_PROTOCOL_PASS")
        self.assertEqual(report["repliesMatched"], 1)
        self.assertNotIn("serviceTimingUs", report)
        self.assertNotIn("commandTimingUs", report)
        self.assertNotIn("originalTimingSummary", report)

    def test_offer_refusal_has_no_command_or_reply(self):
        marker = b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n"
        ports = Transcript([("profile", PROFILE), *closed_streams(marker)], exit_code=1)
        report = ports.exchange(self.harness, [], [], phase="offer-refusal", credential=b"")
        ports.wait_usage.assert_not_called()
        self.assertNotIn("waitUsage", report)
        self.assertEqual(report["status"], "PUBLIC_PROFILE_REFUSAL_PROCESS_PASS")
        self.assertEqual(report["commandsWritten"], 0)
        self.assertEqual(report["repliesMatched"], 0)

    def installed_runtime(self, data, *, observed=None, changed=None, mark=None):
        check = runpy.run_path(str(HARNESS.with_name("installed-buyer-startup.py")))["check_node"]
        harness = self.harness.__globals__
        node = Path("/runtime/bin/node")
        info = SimpleNamespace(st_mode=stat.S_IFREG | 0o755, st_size=len(data), st_uid=0,
                               st_dev=3, st_ino=4, st_mtime_ns=5, st_ctime_ns=6, st_nlink=1)
        replaced = SimpleNamespace(**dict(vars(info), st_ino=7))
        named = Mock(side_effect=[info, replaced if changed == "path" else info])
        directory = SimpleNamespace(st_mode=stat.S_IFLNK if changed == "parent" else stat.S_IFDIR)
        stream = io.BytesIO(data if observed is None else observed)
        stream.fileno = lambda: 99
        port = SimpleNamespace(open=Mock(return_value=99), fdopen=lambda *_: stream,
                               fstat=Mock(side_effect=[replaced if changed == "open" else info,
                                                       replaced if changed == "read" else info]),
                               access=lambda *_: True, X_OK=1, O_RDONLY=0, O_NOFOLLOW=1, O_NONBLOCK=2,
                               uname=lambda: SimpleNamespace(machine="x86_64"))
        with patch.dict(check.__globals__, {"os": port}), \
                patch.dict(harness, {"sys": SimpleNamespace(platform="linux"), "os": port}), \
                patch.object(Path, "lstat", lambda path: named() if path == node else directory):
            try:
                return check(harness, node, harness["pin"](data)["sha256"], mark or Mock())
            finally:
                if changed == "parent":
                    port.open.assert_not_called()
                else:
                    port.open.assert_called_once_with(node, 3)
                    self.assertTrue(stream.closed)

    def test_installed_buyer_measures_the_whole_selected_runtime_without_executing_it(self):
        data = elf_fixture(62) + bytes(65536) + b"b"
        self.assertEqual(self.installed_runtime(data)[:3], (3, 4, 0))
        for other in (data[:-1], data + b"x", data[:-1] + b"c"):
            stages = []
            with self.assertRaises(ValueError):
                self.installed_runtime(data, observed=other, mark=stages.append)
            self.assertEqual(stages[-1], "RUNTIME_DIGEST")

    def test_installed_runtime_checks_linux_format_even_when_digest_matches(self):
        for data in (b"invalid", elf_fixture(183), elf_fixture(62)[:-1]):
            stages = []
            with self.assertRaises(ValueError):
                self.installed_runtime(data, mark=stages.append)
            self.assertEqual(stages[-1], "RUNTIME_ELF")

    def test_installed_runtime_rejects_changed_file_observations_and_linked_parents(self):
        for changed in ("parent", "open", "read", "path"):
            stages = []
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                self.installed_runtime(elf_fixture(62), changed=changed, mark=stages.append)
            self.assertEqual(stages[-1], "RUNTIME_IDENTITY")

    def package_startup(self, ports, *, provider=False, overrides=None, packages=None, runtime=None,
                        directory=None, contents=((), ()), mark=None):
        check = runpy.run_path(str(HARNESS.with_name("installed-buyer-startup.py")))["check_startup"]
        env = dict(RUNNER_ENVIRONMENT="github-hosted", GITHUB_EVENT_NAME="workflow_dispatch",
                   GITHUB_REF="refs/heads/main", RUNNER_TEMP="/runner",
                   PINS="a" * 64, NODE_DIGEST="b" * 64)
        if provider:
            env.update(X402_PROVIDER_STARTUP="true", PROVIDER_SCRATCH="/runner/provider-startup.example",
                       PROVIDER_NODE="/runtime/bin/node")
        else:
            env.update(X402_BUYER_STARTUP="true", BUYER_SCRATCH="/runner/buyer-startup.example",
                       BUYER_NODE="/runtime/bin/node")
        env.update(overrides or {})
        ports.expected_bootstrap_ms = 10000
        ports.spawn = Mock(wraps=ports.spawn)
        with ports.patched_ports(self.harness), patch.object(Path, "iterdir", side_effect=contents), \
                patch.dict(check.__globals__, {"sys": SimpleNamespace(platform="linux"),
                                               "time": SimpleNamespace(monotonic=lambda: 0),
                                               "check_node": runtime or Mock()}):
            harness = dict(self.harness.__globals__, check_installed_packages=packages or Mock(),
                           private_store_directory=directory or Mock())
            check(harness, env, mark or Mock(), provider=provider)

    def test_installed_startup_requires_direct_paths_before_scanning_packages(self):
        for role in ("BUYER", "PROVIDER"):
            for overrides in ({role + "_NODE": "/runtime/../bin/node"}, {role + "_NODE": "/runtime//bin/node"},
                              {role + "_NODE": "/runtime/bin/other"}, {"RUNNER_TEMP": "/runner/."},
                              {role + "_SCRATCH": f"/runner/./{role.lower()}-startup.example"}):
                ports, packages, stages = Transcript([]), Mock(), []
                with self.subTest(overrides=overrides), self.assertRaises(ValueError):
                    self.package_startup(ports, provider=role == "PROVIDER", overrides=overrides,
                                         packages=packages, mark=stages.append)
                self.assertEqual(stages[-1], "RUNTIME_IDENTITY" if role + "_NODE" in overrides else role + "_SCRATCH")
                packages.assert_not_called()
                ports.spawn.assert_not_called()

    def test_installed_startup_rechecks_empty_private_scratch_after_package_scan(self):
        original = SimpleNamespace(st_dev=1, st_ino=2)
        for role in ("BUYER", "PROVIDER"):
            for current, entries in ((original, ("unexpected",)), (SimpleNamespace(st_dev=1, st_ino=3), ()),
                                     (SimpleNamespace(st_dev=2, st_ino=2), ()), (ValueError, ())):
                ports, runtime, stages = Transcript([]), Mock(), []
                with self.subTest(role=role, current=current), self.assertRaises(ValueError):
                    self.package_startup(ports, provider=role == "PROVIDER", runtime=runtime, mark=stages.append,
                                         directory=Mock(side_effect=[original, current]), contents=((), entries))
                self.assertEqual(stages[-1], role + "_SCRATCH")
                runtime.assert_called_once()
                ports.spawn.assert_not_called()

    def test_installed_startup_does_not_accept_replacement_after_expected_exit(self):
        original = SimpleNamespace(st_dev=1, st_ino=2)
        other = SimpleNamespace(st_dev=1, st_ino=3)
        for provider, code, marker in (
                (False, 1, b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n"),
                (True, 4, b"ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED\nISSUED_PROVIDER_HELD\n")):
            for change in ("exit", "runtime", "final"):
                ports = Transcript([("profile", b"{}"), *closed_streams(marker)], exit_code=code)
                directory = Mock(side_effect=[original, original, other if change == "exit" else original,
                                              other if change == "final" else original])
                runtime = Mock(side_effect=[(4, 5), (4, 6) if change == "runtime" else (4, 5)])
                with self.subTest(provider=provider, change=change), self.assertRaises(ValueError):
                    self.package_startup(ports, provider=provider, directory=directory, runtime=runtime)
                ports.spawn.assert_called_once()
                self.assertEqual(runtime.call_count, 1 if change == "exit" else 2)
                self.assertFalse(ports.open_fds)

    def test_installed_provider_enters_profile_decode_without_tls_or_commands(self):
        marker = b"ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED\nISSUED_PROVIDER_HELD\n"
        for prefix in (b"", self.harness.__globals__["sqlite_warning"](1)):
            ports = Transcript([("profile", b"{"), ("profile", b"}"), *closed_streams(prefix + marker)], exit_code=4)
            packages, runtime = Mock(), Mock()
            self.package_startup(ports, provider=True, packages=packages, runtime=runtime)
            ports.spawn.assert_called_once()
            args = ports.spawn.call_args.args[0]
            self.assertEqual(args[:2], ["/runtime/bin/node", "src/issued-provider-cli.js"])
            self.assertEqual(args[2::2], ["--profile-fd", "--tls-fd", "--input-fd", "--output-fd", "--bootstrap-ms"])
            self.assertEqual(ports.report["status"], "PROVIDER_PROFILE_DECODE_FAILURE_MATCHED")
            self.assertEqual(ports.report["providerStatus"], "HELD")
            self.assertEqual(ports.report["tlsBytesProvided"], 0)
            self.assertEqual(ports.report["commandsWritten"], 0)
            self.assertFalse(ports.open_fds)
            for check in (packages, runtime):
                self.assertEqual(check.call_count, 2)
                self.assertEqual(*check.call_args_list)

    def test_installed_provider_rejects_generic_held_other_stages_and_output(self):
        failure = b"ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED\n"
        held = b"ISSUED_PROVIDER_HELD\n"
        marker = failure + held
        for code, stderr, unexpected in (
                (4, held, []), (4, failure, []), (4, held + failure, []), (4, marker * 2, []),
                (4, b"ISSUED_PROVIDER_PACKAGES_UNKNOWN\n" + held, []),
                (4, b"ISSUED_PROVIDER_PACKAGES_REFUSED\n", []), (1, b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n", []),
                (1, marker, []), (0, marker, []), (4, marker, [("output", b"x")]), (4, marker, [("stdout", b"x")])):
            ports = Transcript([("profile", b"{}"), *unexpected, *closed_streams(stderr)], exit_code=code)
            with self.assertRaises(ValueError):
                self.package_startup(ports, provider=True)
            ports.spawn.assert_called_once()
            self.assertEqual(ports.report["status"], "UNKNOWN")
            self.assertFalse(ports.open_fds)

    def test_installed_provider_requires_its_own_opt_in_and_rechecks_before_reporting(self):
        for overrides in ({"X402_PROVIDER_STARTUP": "false", "X402_BUYER_STARTUP": "true"},
                          {"PROVIDER_SCRATCH": "/runner/buyer-startup.example"}, {"GITHUB_EVENT_NAME": "push"}):
            ports = Transcript([])
            with self.assertRaises(ValueError):
                self.package_startup(ports, provider=True, overrides=overrides)
            ports.spawn.assert_not_called()
        for name in ("packages", "runtime"):
            marker = b"ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED\nISSUED_PROVIDER_HELD\n"
            ports = Transcript([("profile", b"{}"), *closed_streams(marker)], exit_code=4)
            with self.assertRaises(ValueError):
                self.package_startup(ports, provider=True, **{name: Mock(side_effect=[None, ValueError])})
            ports.spawn.assert_called_once()

    def test_installed_buyer_enters_its_own_cli_with_only_an_invalid_public_profile(self):
        marker = b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n"
        for prefix in (b"", self.harness.__globals__["sqlite_warning"](1)):
            ports = Transcript([("profile", b"{"), ("profile", b"}"), *closed_streams(prefix + marker)], exit_code=1)
            packages, runtime = Mock(), Mock()
            self.package_startup(ports, packages=packages, runtime=runtime)
            ports.spawn.assert_called_once()
            args = ports.spawn.call_args.args[0]
            self.assertEqual(args[:2], ["/runtime/bin/node", "src/api-credit-cli.js"])
            self.assertEqual(args[2::2], ["--profile-fd", "--key-fd", "--input-fd", "--output-fd", "--bootstrap-ms"])
            self.assertEqual(ports.spawn.call_args.kwargs["env"], self.harness.__globals__["acceptance_child_environment"](
                Path("/runtime/bin/node"), Path("/runner/buyer-startup.example")))
            for check in (packages, runtime):
                self.assertEqual(check.call_count, 2)
                self.assertEqual(*check.call_args_list)
            self.assertEqual(ports.report["phase"], "package-startup")
            self.assertEqual(ports.report["status"], "PUBLIC_PROFILE_REFUSAL_PROCESS_PASS")
            self.assertEqual(ports.report["commandsWritten"], 0)
            self.assertEqual(ports.report["repliesMatched"], 0)
            self.assertFalse(ports.open_fds)

    def test_installed_buyer_rejects_other_startup_results_and_unsolicited_output(self):
        marker = b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n"
        for code, stderr, unexpected in (
                (1, b"API_CREDIT_OPERATOR_PACKAGES_REFUSED\n", []),
                (4, b"API_CREDIT_OPERATOR_PACKAGES_UNKNOWN\n", []),
                (1, b"API_CREDIT_OPERATOR_BOOTSTRAP_REFUSED\n", []),
                (0, marker, []), (1, marker * 2, []),
                (1, marker, [("output", b"x")]), (1, marker, [("stdout", b"x")])):
            ports = Transcript([("profile", b"{}"), *unexpected, *closed_streams(stderr)], exit_code=code)
            with self.assertRaises(ValueError):
                self.package_startup(ports)
            ports.spawn.assert_called_once()
            self.assertEqual(ports.report["status"], "UNKNOWN")
            self.assertFalse(ports.open_fds)

    def test_installed_buyer_requires_manual_main_selection_and_runner_scratch(self):
        for overrides in ({"X402_BUYER_STARTUP": "false"}, {"RUNNER_ENVIRONMENT": "self-hosted"},
                          {"GITHUB_REF": "refs/heads/other"}, {"GITHUB_EVENT_NAME": "push"},
                          {"BUYER_SCRATCH": "/elsewhere/buyer-startup.example"}):
            ports = Transcript([])
            with self.assertRaises(ValueError):
                self.package_startup(ports, overrides=overrides)
            ports.spawn.assert_not_called()

    def test_installed_buyer_stops_at_failed_package_or_runtime_recheck_without_retry(self):
        marker = b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n"
        for name in ("packages", "runtime"):
            for before in (True, False):
                ports = Transcript([("profile", b"{}"), *closed_streams(marker)], exit_code=1)
                gate = Mock(side_effect=[ValueError] if before else [None, ValueError])
                with self.assertRaises(ValueError):
                    self.package_startup(ports, **{name: gate})
                self.assertEqual(ports.spawn.call_count, 0 if before else 1)

    def test_package_startup_cannot_take_a_different_profile_credentials_or_commands(self):
        for phase in ("package-startup", "provider-package-startup"):
            for profile, key, commands in ((PROFILE, b"", []), (b"{}", CREDENTIAL, []), (b"{}", b"", [CLOSE_COMMAND])):
                ports = Transcript([])
                with self.assertRaises(ValueError):
                    ports.exchange(self.harness, commands, [], phase=phase, profile=profile, credential=key)
                self.assertEqual(ports.files_created, 0)
                self.assertFalse(ports.pipe_writers)

    def installation_inputs(self, *, omit_provider_entry=False, metadata=None, provider_format=None):
        # Keep the real package names, lengths and directory layout. Replace
        # every installed byte string and its pins in memory, in both catalogs.
        scope = runpy.run_path(str(HARNESS))
        root = HARNESS.resolve().parents[1]
        files = {name: name.encode() for name in scope["REQUIRED_SOURCES"] | scope["SPV_SOURCES"]}
        for path, (entry, admission) in scope["CATALOG_PROFILES"].items():
            raw = scope["checked"](root / path, scope["source_cap"](path))
            selection, _ = scope["catalog_selection"](raw, entry)
            self.assertLessEqual(sum(row["bytes"] for row in selection.values()), 8 * 1024 * 1024)
            catalog = json.loads(raw)
            for row in catalog["rows"]:
                name = row["path"]
                if name.startswith("node_modules/"):
                    data = files.setdefault(name, package_bytes(name, row["bytes"]))
                    if metadata and name in metadata:
                        files[name] = data = metadata[name].ljust(row["bytes"])
                    if provider_format and entry == scope["PROVIDER_ENTRY"] and name == provider_format[0]:
                        row["format"] = provider_format[1]
                else:
                    data = files.setdefault(name, name.encode())
                row.update(scope["pin"](data))
            if omit_provider_entry and entry == scope["PROVIDER_ENTRY"]:
                catalog["rows"].remove(next(row for row in catalog["rows"]
                                            if row["path"].startswith("node_modules/") and row["format"] != "json"))
            files[path] = scope["canonical_line"](catalog)
            digest = scope["pin"](files[path])
            files[admission] = (f"const CATALOG = '{path}';\nconst CATALOG_BYTES = {digest['bytes']};\n"
                                f"const CATALOG_SHA256 = '{digest['sha256']}';\n").encode()

        reads = []

        def read(path, cap):
            name = str(path.relative_to(root))
            if name.startswith("node_modules/"):
                reads.append(name)
            data = files[name]
            if isinstance(data, Exception):
                raise data
            self.assertLessEqual(len(data), cap)
            return data

        scopes = []

        def lookup(path):
            name = str(path.relative_to(root))
            if name.startswith("node_modules/"):
                scopes.append(name)
            return files.get(name)

        ports = dict(checked=read, optional_lstat=lookup, bounded_stage=Mock(), binary_pin=Mock(),
                     read_manifest=Mock(), fresh_file=Mock())
        with patch.dict(scope["cli"].__globals__, ports):
            pins = {}
            for retained in (False, True):
                plan = scope["source_pin_plan"](root, retained_funding=retained)
                pins[retained] = scope["pin"](scope["canonical_line"](plan))["sha256"]
        self.assertEqual((reads, scopes), ([], []))
        self.assertNotEqual(pins[True], pins[False])
        return scope, ports, pins, files, reads, scopes

    def installation(self, **changes):
        scope, ports, pins, files, reads, scopes = self.installation_inputs(**changes)

        def run(*options, failure=None):
            reads.clear()
            scopes.clear()
            stdout, stderr = io.StringIO(), io.StringIO()
            args = ["runner", "--check-installed-packages", "--source-pins-sha256", *options]
            ports["sys"] = SimpleNamespace(argv=args, stderr=stderr)
            with patch.dict(scope["cli"].__globals__, ports), contextlib.redirect_stdout(stdout):
                status = scope["cli"]()
            for key in ("bounded_stage", "binary_pin", "read_manifest", "fresh_file"):
                ports[key].assert_not_called()
            if failure:
                self.assertEqual((status, stdout.getvalue()), (1, ""))
                self.assertRegex(stderr.getvalue(), rf"^API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN\nstage={failure}\n\Z")
                return
            self.assertEqual((status, stderr.getvalue()), (0, ""))
            return json.loads(stdout.getvalue())
        return run, pins, files, reads, scopes

    def test_installation_checks_both_scopes_without_a_manifest_or_runtime(self):
        run, pins, files, reads, scopes = self.installation()
        for retained, options in ((False, []), (True, ["--retained-funding"])):
            result = run(pins[retained], *options)
            self.assertEqual(reads, sorted(name for name in files if name.startswith("node_modules/")))
            self.assertEqual(len(set(scopes)), 66)
            self.assertEqual(scopes, sorted(set(scopes)) * 2)
            self.assertEqual(result, dict(version=1, status="INSTALLED_PACKAGE_FILES_MATCHED",
                sourcePinsSha256=pins[retained], retainedFunding=retained, sourceFilesChecked=283 if retained else 280,
                packageFilesChecked=404, packageManifestsChecked=77, packageBytesChecked=2032787,
                catalogsChecked=2, applicationProgramsExecuted=0, moduleAdmission="NOT_ESTABLISHED"))

    def test_installation_uses_the_nearest_pinned_manifest_even_when_read_after_its_modules(self):
        # The synthetic catalogs and admission declarations pin these changed
        # bytes. The failure must come from the format, not a stale digest.
        for directory, declaration, first_row in (
            ("@noble/hashes/esm", b'{"type":"commonjs"}', 3),
            ("znn-typescript-sdk", b'{}', 290),
            ("zod", b'{"type":"commonjs"}', 394),
        ):
            with self.subTest(directory=directory):
                name = "node_modules/" + directory + "/package.json"
                run, pins, _, reads, _ = self.installation(metadata={name: declaration})
                run(pins[False], failure=f"PACKAGE_{first_row:03d}_FORMAT")
                self.assertEqual((len(reads), len(set(reads))), (404, 404))
        for startup in (False, True):
            self.admission_example(startup=startup, fault="format", failure="PACKAGE_003_FORMAT")

    def test_installation_reports_invalid_pinned_manifests_without_echoing_contents(self):
        name = "node_modules/ws/package.json"
        for data in (b"private", b"\xff", b"[]", b"null", b'{"type":null}', b'{"type":"other"}'):
            with self.subTest(data=data):
                run, pins, files, *_ = self.installation(metadata={name: data})
                index = sorted(n for n in files if n.startswith("node_modules/")).index(name) + 1
                run(pins[True], "--retained-funding", failure=f"PACKAGE_{index:03d}_MANIFEST")

    def test_source_plan_checks_both_catalog_formats_without_installation(self):
        for name, wrong in (("ws/wrapper.mjs", "commonjs"), ("ws/package.json", "module"),
                            ("@noble/hashes/esm/_md.js", "commonjs"), ("zod/index.js", None)):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.installation_inputs(provider_format=("node_modules/" + name, wrong))

    def test_nested_dependency_cannot_borrow_a_parent_or_top_level_manifest(self):
        check = runpy.run_path(str(HARNESS))["check_js_formats"]
        module = "node_modules/top/node_modules/lib/index.js"
        scopes = {"node_modules/top/package.json": "module", "node_modules/lib/package.json": "module"}
        stages = []
        with self.assertRaises(ValueError):
            check({module: "module"}, scopes, {module: 5}, stages.append)
        self.assertEqual(stages, ["PACKAGE_005_FORMAT"])
        scopes["node_modules/top/node_modules/lib/package.json"] = "commonjs"
        check({module: "commonjs"}, scopes, {module: 5}, self.fail)
        with self.assertRaises(ValueError):
            check({module: "module"}, scopes, {module: 5}, None)

    def admission_example(self, *, startup=False, links=False, retained=False, change=None, fault=None, failure=None, launches=0):
        metadata = {"node_modules/@noble/hashes/esm/package.json": b"{}"} if fault == "format" else None
        scope, ports, pins, files, reads, _ = self.installation_inputs(metadata=metadata)
        scratch = Path("/managed")
        mode = "package-links" if links else "package-startup" if startup else "package-admission"
        output = scratch / ("linux-" + mode)
        node = Path("/runtime/node")
        runtime = scope["pin"](bytes(120))
        inputs = dict(version=1, nodePath=str(node), runtimeBinaryPin=runtime,
                      retainedFunding=retained, sourcePinsSha256=pins[retained])
        if startup and fault != "missing-scope":
            inputs["startup"] = "BOTH_CLI_PUBLIC_PROFILES"
        if links and fault != "missing-scope":
            inputs["links"] = "G1_SOURCES_WITHOUT_EVALUATION"
        raw = scope["canonical_line"]({**inputs, **(change or {})})
        digest = scope["pin"](raw)["sha256"] if fault != "digest" else "0" * 64
        stdout, stderr = io.BytesIO(), io.StringIO()
        system = SimpleNamespace(platform="darwin" if fault == "platform" else "linux",
                                 argv=["runner", "--check-" + mode, "--selection-sha256", digest],
                                 stdin=SimpleNamespace(buffer=io.BytesIO(raw)), stdout=SimpleNamespace(buffer=stdout),
                                 stderr=stderr)
        read, lookup = ports["checked"], ports["optional_lstat"]
        results, calls = {}, []
        clock = SimpleNamespace(monotonic=lambda: 5)
        executable = SimpleNamespace(st_dev=2, st_ino=3, st_uid=4, st_mode=0o700,
                                     st_size=120, st_mtime_ns=10, st_ctime_ns=11)

        def directory(path):
            self.assertIn(path, (scratch, output))
            inode = 3 if fault == "replacement" and calls else 2
            if fault == "cli-replacement" and len(calls) == 4:
                inode = 4
            return SimpleNamespace(st_dev=1, st_ino=1 if path == scratch else inode)

        def stage(binary, repo, outdir, payload, deadline, environment, name):
            role = "links" if links else ("buyer", "provider")[len(calls)]
            self.assertEqual((binary, repo, outdir, deadline), (node, HARNESS.resolve().parents[1], output, 65))
            self.assertEqual((name, payload), ("package-links", b"link\n") if links else
                             (role + "-admission", (role + "\n").encode()))
            self.assertEqual(environment, scope["acceptance_child_environment"](node, scratch))
            self.assertEqual(len(reads), (len(calls) + 1) * 404)
            calls.append(role)
            if fault == role + "-exit":
                raise ValueError("unreported detail")
            if fault == role + "-files":
                files[reads[-1]] = FileNotFoundError("unreported path")
            if fault == role + "-runtime":
                ports["binary_pin"].return_value = scope["pin"](bytes(121))
            if fault == "links-identity":
                executable.st_ino += 1
            if fault == "linker-drift":
                files[scope["PACKAGE_LINKER"]] += b"!"
            if fault == "timeout":
                clock.monotonic = lambda: 65
            result = scope["canonical_line"](dict(nodeVersion="24.19.0", role=role, status="READY"))
            if links and fault != "admission-reply":
                result = scope["canonical_line"](dict(applicationsExecuted=0, moduleAdmission="NOT_ESTABLISHED",
                    nodeVersion="24.19.0", packageFiles=404, packagesEvaluated=0, status="SELECTED_PACKAGE_SOURCES_LINKED"))
            if fault == "missing":
                result = b""
            if fault == "version":
                result = result.replace(b"24.19.0", b"24.18.0")
            if fault == "wrong-role" and role == "provider":
                result = results[output / "buyer-admission.stdout.private.json"]
            results[output / (name + ".stdout.private.json")] = result * (2 if fault == "extra" else 1)

        def profile(binary, repo, outdir, phase, profile_bytes, private, commands, expected, budget, deadline, env):
            self.assertTrue(startup)
            self.assertEqual((binary, repo, outdir, deadline), (node, HARNESS.resolve().parents[1], output, 65))
            self.assertEqual(env, scope["acceptance_child_environment"](node, scratch))
            self.assertEqual((profile_bytes, private, commands, expected, budget), (b"{}", b"", [], [], 10000))
            self.assertEqual(len(reads), (len(calls) + 1) * 404)
            provider = len(calls) == 3
            self.assertEqual(phase, "provider-package-startup" if provider else "package-startup")
            role = "provider-cli" if provider else "buyer-cli"
            marker = (b"ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED\nISSUED_PROVIDER_HELD\n" if provider
                      else b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n")
            if fault == role + "-diagnostic":
                marker = b"ISSUED_PROVIDER_HELD\n" if provider else b"API_CREDIT_OPERATOR_PACKAGES_REFUSED\n"
            simulated = Transcript([("profile", b"{}"), *closed_streams(marker)], exit_code=4 if provider else 1)
            simulated.expected_bootstrap_ms = budget
            simulated.spawn = Mock(wraps=simulated.spawn)
            with simulated.patched_ports(self.harness):
                try:
                    result = self.harness(binary, repo, outdir, phase, profile_bytes, private, commands, expected,
                                          budget, deadline, env)
                finally:
                    simulated.spawn.assert_called_once()
                    self.assertFalse(simulated.open_fds)
                    self.assertEqual(simulated.spawn.call_args.args[0][1], scope["PROVIDER_ENTRY" if provider else "ENTRY"])
                    calls.append(role)
            if fault == role + "-files":
                files[reads[-1]] = FileNotFoundError("unreported path")
            if fault == role + "-identity":
                executable.st_ino += 1
            if fault == role + "-timeout":
                clock.monotonic = lambda: 65
            return result

        ports["binary_pin"].return_value = runtime
        ports.update(sys=system, time=clock, os=SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(scratch)}),
                     checked_stat=Mock(return_value=executable), exchange=profile,
                     private_store_directory=directory, bounded_stage=stage,
                     optional_lstat=lambda path: (True if fault == "exists" else None) if path == output else lookup(path),
                     checked=lambda path, cap, private=False: results[path] if private else read(path, cap))
        entries = ((), ("other",) if fault == "occupied" else ())
        with patch.dict(scope["cli"].__globals__, ports), patch.object(Path, "mkdir") as mkdir, \
                patch.object(Path, "iterdir", side_effect=entries):
            code = scope["cli"]()
        self.assertEqual(calls, (["links"] if links else ["buyer", "provider", "buyer-cli", "provider-cli"])[:launches])
        if calls:
            mkdir.assert_called_once_with(mode=0o700)
        else:
            mkdir.assert_not_called()
        if failure:
            self.assertEqual((code, stdout.getvalue()), (1, b""))
            self.assertEqual(stderr.getvalue(), f"API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN\nstage={failure}\n")
            return
        checks = 2 if links else 5 if startup else 3
        self.assertEqual((code, stderr.getvalue(), len(reads), ports["binary_pin"].call_count),
                         (0, "", checks * 404, checks))
        if links:
            self.assertEqual(json.loads(stdout.getvalue()), dict(version=1, status="SELECTED_PACKAGE_SOURCES_LINKED",
                selectionSha256=digest, sourcePinsSha256=pins[retained], retainedFunding=retained,
                runtimeBinaryPin=runtime, nodeVersion="24.19.0", packageFilesChecked=404, packageFiles=404,
                linkProcesses=1, admissionProcesses=0, applicationsExecuted=0, packagesEvaluated=0,
                moduleAdmission="NOT_ESTABLISHED", nativeAcceptance="NOT_ESTABLISHED"))
            return
        expected = dict(version=1, status="PACKAGE_ADMISSIONS_MATCHED",
            selectionSha256=digest, sourcePinsSha256=pins[retained], retainedFunding=retained,
            runtimeBinaryPin=runtime, nodeVersion="24.19.0", packageFilesChecked=404,
            admissions=dict(buyer="READY", provider="READY"), admissionProcesses=2,
            installedModuleExecution="NOT_TESTED", nativeAcceptance="NOT_ESTABLISHED")
        if startup:
            expected.update(status="PACKAGE_STARTUP_CHECKS_MATCHED", installedModuleExecution="CLI_STARTUP_ONLY",
                            profileChecks=dict(buyer="PUBLIC_PROFILE_REFUSAL_PROCESS_PASS",
                                               provider="PROVIDER_PROFILE_DECODE_FAILURE_MATCHED"),
                            providerStatus="HELD", applicationProcesses=2, credentialBytesProvided=0,
                            tlsBytesProvided=0, commandFramesProvided=0)
        self.assertEqual(json.loads(stdout.getvalue()), expected)

    def reserved_package(self, mode, fault=None, failure=None, *, completion=None, retained=False, launches=None):
        # A fresh task first registers the inputs and evidence slots. Its
        # supervisor adds capture streams alongside them before the CLI starts.
        scope, ports, pins, sources, reads, _ = self.installation_inputs()
        root = Path("/owned")
        folder = root / ("linux-package-" + mode)
        node = Path("/runtime/node")
        runtime = scope["pin"](bytes(120))
        selection = dict(version=1, nodePath=str(node), runtimeBinaryPin=runtime,
                         sourcePinsSha256=pins[retained], retainedFunding=retained)
        if mode == "links":
            selection["links"] = "G1_SOURCES_WITHOUT_EVALUATION"
        if mode == "startup":
            selection["startup"] = "BOTH_CLI_PUBLIC_PROFILES"
        if mode == "exports" and fault != "missing-scope":
            selection["exports"] = "SDK_NOBLE_X402_WS"
        if mode == "readiness":
            selection.update(version=2, links="G1_SOURCES_WITHOUT_EVALUATION", exports="SDK_NOBLE_X402_WS",
                             startup="BOTH_CLI_PUBLIC_PROFILES")
            if fault == "v1":
                selection["version"] = 1
            if fault in ("omit-links", "omit-exports", "omit-startup"):
                del selection[fault.removeprefix("omit-")]
        if fault == "mixed-scope":
            selection["startup"] = "BOTH_CLI_PUBLIC_PROFILES"
        raw = scope["canonical_line"](selection)
        digest = scope["pin"](raw)["sha256"]
        content, ids, calls, opened = {}, {}, [], []
        siblings = []
        system = SimpleNamespace(platform="linux", stdin=None, stdout=SimpleNamespace(buffer=io.BytesIO()),
                                 stderr=io.StringIO())

        def register(relative, data, *, disposable):
            self.assertFalse(disposable)
            path = root / relative
            self.assertEqual(path.parent, folder)
            self.assertNotIn(path.name, content)
            content[path.name] = data
            ids[path.name] = len(ids) + 4
            if fault == "during" and len(ids) == 4:
                ids["started.private.json"] += 100
            return path

        def children(path):
            if path == root:
                return iter([*siblings, *([folder] if content else [])])
            self.assertEqual(path, folder)
            return (folder / name for name in content)

        repo = HARNESS.resolve().parents[1]
        packages = {repo / name: (index, name)
                    for index, name in enumerate(sorted(n for n in sources if n.startswith("node_modules/")), 1)}
        observations = []

        def info(path, cap, private):
            ctime = 10
            if path == node:
                size, inode = 120, 3
            elif path in packages:
                self.assertEqual(mode, "readiness")
                self.assertFalse(private)
                index, name = packages[path]
                observations.append(index)
                if isinstance(sources[name], Exception):
                    raise sources[name]
                size, inode = len(sources[name]), 1000 + index
                if fault == "reinstall" and len(calls) == 2 and index == 404:
                    inode += 1000
                if fault == "during-scan" and len(reads) == 404 and index == 1:
                    ctime += 1
                if fault == "last-scan" and len(calls) == 6 and index == 1:
                    inode += 1000
            else:
                self.assertTrue(private)
                self.assertEqual(path.parent, folder)
                size, inode = len(content[path.name]), ids[path.name]
            scope["require"](size <= cap)
            return SimpleNamespace(st_dev=1, st_ino=inode, st_uid=2, st_mode=stat.S_IFREG | 0o600, st_size=size,
                                   st_nlink=1, st_mtime_ns=9, st_ctime_ns=ctime)

        def descriptor(path, flags):
            self.assertEqual(flags, 15)
            self.assertEqual(content[path.name], b"")
            opened.append(path.name)
            return path

        def fstat(path):
            result = info(path, 0, True)
            if fault == "descriptor" and path.name.endswith("stdout.private.json"):
                result.st_ino += 100
            return result

        clock = SimpleNamespace(monotonic=lambda: 5)

        def read(path, cap, private=False):
            if private and fault == "readback-timeout" and calls and path.name == "started.private.json":
                clock.monotonic = lambda: 65
            return content[path.name] if private else source_read(path, cap)

        def probe(binary, repo, outdir, payload, deadline, env, name, *, package_files):
            role = name.split("-")[0]
            if mode == "readiness":
                self.assertEqual(deadline, 65)
            if name == "package-links":
                result = dict(applicationsExecuted=0, moduleAdmission="NOT_ESTABLISHED", nodeVersion="24.19.0",
                              packageFiles=404, packagesEvaluated=0, status="SELECTED_PACKAGE_SOURCES_LINKED")
                self.assertEqual(payload, b"link\n")
            elif name == "package-exports":
                self.assertEqual(calls, ["package-links", "buyer-admission", "provider-admission"])
                self.assertEqual(payload, b"exports\n")
                self.assertEqual(env, scope["acceptance_child_environment"](node, root))
                result = dict(applicationsExecuted=0, checkedEntries=8, nodeVersion="24.19.0",
                              status="INSTALLED_EXPORTS_MATCHED")
                if fault == "few-exports":
                    result["checkedEntries"] = 7
            else:
                self.assertEqual(payload, (role + "\n").encode())
                result = dict(nodeVersion="24.19.0", role=role, status="READY")
            if fault == name:
                result["status"] = "UNKNOWN"
            self.assertEqual(package_files.folder, outdir)
            self.assertEqual(len(reads), (len(calls) + 1) * 404)
            produced = dict(result, status="OTHER") if fault == "wrong-capture" else result
            case = (name, b"", True, 0, scope["canonical_line"](produced), False)
            captured = self.check_probe_exits([case], reserved=(package_files, content))
            calls.append(name)
            if fault == "wrong-capture":
                content[name + ".stdout.private.json"] = scope["canonical_line"](result)
            if fault == "process-record":
                key = name + ".process.private.json"
                self.assertIn(b'"pid":41', content[key])
                content[key] = content[key].replace(b'"pid":41', b'"pid":42')
            if fault == "extra-diagnostic":
                content[name + ".stderr.private.bin"] = b"unexpected\n"
            if fault == "changed-start":
                content["started.private.json"] = content["started.private.json"].replace(b"reservation", b"Reservation")
            if fault == "changed-selection":
                content["selection.private.json"] = content["selection.private.json"].replace(b"version", b"Version")
            if fault == "after":
                ids[name + ".process.private.json"] += 100
            if fault == "late-installation" and name == "package-exports":
                sources[reads[-1]] = FileNotFoundError()
            if (fault, name) in (("before-load", "provider-admission"), ("after-load", "package-exports")):
                key = "buyer-admission.process.private.json"
                content[key] = content[key].replace(b'"pid":41', b'"pid":42')
            return captured

        def profile(binary, repo, outdir, phase, public, private, commands, expected, budget, deadline, env,
                    *, package_files):
            provider = phase == "provider-package-startup"
            if mode == "readiness":
                self.assertEqual((public, private, commands, expected), (b"{}", b"", [], []))
                self.assertEqual(deadline, 65)
                self.assertEqual(calls, ["package-links", "buyer-admission", "provider-admission", "package-exports"]
                                 + (["package-startup"] if provider else []))
            marker = (b"ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED\nISSUED_PROVIDER_HELD\n" if provider
                      else b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n")
            if fault == "startup-warning":
                marker = scope["sqlite_warning"](1) + marker
            ports = Transcript([("profile", b"{}"), *closed_streams(marker)], exit_code=4 if provider else 1)
            ports.expected_bootstrap_ms = budget
            with ports.patched_ports(self.harness):
                result = self.harness(binary, repo, outdir, phase, public, private, commands, expected,
                                      budget, deadline, env, package_files=package_files)
            self.assertFalse(ports.files_created)
            self.assertFalse(ports.open_fds)
            calls.append(phase)
            if fault == "buyer-deadline" and not provider:
                clock.monotonic = lambda: 65
            if fault == "startup-marker":
                content[phase + ".stderr.private.bin"] = marker.lower()
            if fault == "startup-output":
                content[phase + ".output.private.bin"] = b"extra"
            if fault == "startup-stdout":
                content[phase + ".stdout.private.bin"] = b"extra"
            if fault == "startup-previous" and provider:
                key = "package-startup.process.private.json"
                content[key] = content[key].replace(b'"childExit":1', b'"childExit":4')
            if fault == "startup-final" and provider:
                content[phase + ".stderr.private.bin"] = marker.lower()
            return result

        task = SimpleNamespace(scratch=root, write=register)
        source_read = ports["checked"]
        files = SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(root)}, O_WRONLY=1, O_APPEND=2,
                                O_NOFOLLOW=4, O_NONBLOCK=8, open=descriptor, fstat=fstat,
                                fdopen=lambda fd, _: capture_file(content, fd.name), close=Mock(),
                                lockf=Mock(), F_TLOCK=2)
        ports.update(sys=system, os=files, checked=read, checked_stat=info, bounded_stage=probe, exchange=profile,
                     time=clock, binary_pin=Mock(return_value=runtime),
                     private_store_directory=lambda path: SimpleNamespace(st_dev=1, st_ino=1 if path == root else 2))
        with patch.dict(scope["cli"].__globals__, ports), patch.object(Path, "iterdir", children), \
                patch.object(Path, "mkdir", side_effect=AssertionError):
            def reserve():
                return scope["reserve_package_check"](task, mode=mode, selection=raw, selection_sha256=digest)

            if fault in ("occupied", "during", "wrong-mode", "missing-scope", "mixed-scope",
                         "omit-links", "omit-exports", "omit-startup", "v1"):
                if fault == "occupied":
                    siblings.append(root / "previous")
                if fault == "wrong-mode":
                    mode = "links"
                with self.assertRaises(ValueError):
                    reserve()
                self.assertEqual(len(content), 5 if fault == "during" else 0)
                self.assertFalse(opened)
                return
            if completion is None:
                args, paths = reserve()
            else:
                command, finish = scope["prepare_package_check"](
                    task, python=Path("/runtime/python"), mode=mode, selection=raw, selection_sha256=digest)
                self.assertEqual(command[:5], ["/runtime/python", "-I", "-S", "-B", str(HARNESS.resolve())])
                args = command[5:]
                paths = tuple(folder / name for name in content)
            self.assertEqual(len(paths), {"links": 5, "admission": 8, "exports": 14, "startup": 16, "readiness": 22}[mode])
            self.assertEqual(set(paths), {folder / name for name in content})
            with self.assertRaises(ValueError):
                reserve()
            siblings.append(root / "foreground-capture")
            first = next(scope["_reserved_slots"](mode))
            if fault == "occupied-slot":
                content[first] = b"retain"
            if fault == "replaced":
                ids[first] += 100
            if fault == "extra":
                content["unknown"] = b"retain"
            if fault == "selection":
                content["selection.private.json"] += b" "
            if fault == "digest":
                args[-1] = "0" * 64
            if fault == "busy":
                files.lockf.side_effect = BlockingIOError
            system.argv = ["runner", *args]
            if fault == "no-reservation":
                system.argv = system.argv[:-2]
            code = scope["cli"]()
            if failure:
                self.assertEqual((code, system.stdout.buffer.getvalue()), (1, b""))
                self.assertEqual(system.stderr.getvalue(), "API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN\nstage=" + failure + "\n")
                self.assertEqual(len(calls), int(fault == "after") if launches is None else launches)
                if failure == "PACKAGE_RESERVATION":
                    self.assertFalse(opened)
                    self.assertFalse(reads)
                if fault in ("descriptor", "busy"):
                    files.close.assert_called_once()
                if fault == "busy":
                    self.assertEqual(opened, ["started.private.json"])
                    self.assertEqual(content[opened[0]], b"")
                return
            self.assertEqual((code, system.stderr.getvalue()), (0, ""))
            report = json.loads(system.stdout.buffer.getvalue())
            self.assertEqual(report["reservationSha256"], args[-1])
            self.assertEqual(report["registeredFiles"], {name: scope["pin"](data) for name, data in content.items()})
            self.assertEqual(json.loads(content["started.private.json"]), dict(reservationSha256=args[-1]))
            self.assertEqual(set(opened), set(content) - {"selection.private.json"})
            self.assertEqual(len(opened), len(set(opened)))
            self.assertEqual(len(calls), {"links": 1, "admission": 2, "exports": 4, "startup": 4, "readiness": 6}[mode])
            if mode == "readiness":
                self.assertEqual(report["status"], "PACKAGE_READINESS_CHECKS_MATCHED")
                self.assertEqual(report["links"]["packagesEvaluated"], 0)
                self.assertIs(report["packageFileIdentitiesMatched"], True)
                self.assertEqual(observations, list(range(1, 405)) * 14)
                self.assertEqual(report["profileChecks"], dict(buyer="PUBLIC_PROFILE_REFUSAL_PROCESS_PASS",
                                 provider="PROVIDER_PROFILE_DECODE_FAILURE_MATCHED"))
                self.assertEqual(report["providerStatus"], "HELD")
                self.assertEqual([report[key] for key in ("credentialBytesProvided", "tlsBytesProvided",
                                 "commandFramesProvided")], [0, 0, 0])
            if mode in ("exports", "readiness"):
                if mode == "exports":
                    self.assertEqual(report["status"], "PACKAGE_EXPORT_CHECKS_MATCHED")
                self.assertEqual(report["admissions"], {"buyer": "READY", "provider": "READY"})
                self.assertEqual(report["exports"]["checkedEntries"], 8)
                self.assertEqual(report["exports"]["applicationsExecuted"], 0)
                self.assertEqual(report["nativeAcceptance"], "NOT_ESTABLISHED")
            self.assertEqual(len(reads), 404 * (len(calls) + 1))
            if completion is not None:
                return self.complete_package(scope, task, mode, command, finish, system.stdout.buffer.getvalue(),
                                             content, ids, completion)
            # Reusing the original reservation cannot start the check again.
            system.stdout.buffer = io.BytesIO()
            before = dict(content)
            self.assertEqual((scope["cli"](), system.stdout.buffer.getvalue()), (1, b""))
            self.assertEqual(content, before)

    def complete_package(self, scope, task, mode, command, finish, stdout, content, ids, fault):
        pin = scope["pin"]
        report = json.loads(stdout)
        original = dict(content)
        last = next(reversed(content))
        kept = {}

        def keep(path, *, expected_sha, expected_bytes):
            self.assertEqual(path.parent, task.scratch / ("linux-package-" + mode))
            self.assertEqual(dict(sha256=expected_sha, bytes=expected_bytes), pin(original[path.name]))
            if len(kept) == 2 and fault == "partial":
                raise OSError("retention stopped")
            kept[path.name] = content.pop(path.name)
            if fault == "late":
                ids[last] += 1
            return pin(b"wrong") if fault == "wrong-ref" else pin(kept[path.name])

        task.preserve = Mock(side_effect=keep)
        task.record = Mock(side_effect=OSError if fault == "record" else None)
        task.store = SimpleNamespace(object=Mock(side_effect=OSError if fault == "missing-object" else None))
        receipt = dict(state="COMPLETE", actual_exit=0, output_complete=True, reason=None,
                       argv=command, stdout=pin(stdout), stderr=pin(b""))
        if fault == "command":
            command[-1] = "f" * 64
        elif fault == "replacement":
            ids[last] += 1
        elif fault == "edited":
            content[last] += b"!"
        elif fault == "other-task":
            task.scratch = Path("/other")
        elif fault == "stderr":
            receipt["stderr"] = pin(b"unexpected\n")
        elif fault == "truncated":
            receipt["stdout"] = pin(stdout[:-1])
        elif fault in ("marker", "missing", "wrong-result", "extra", "wrong-installation"):
            if fault == "marker":
                content["started.private.json"] = b"{}\n"
                report["registeredFiles"]["started.private.json"] = pin(b"{}\n")
            elif fault == "missing":
                del report["registeredFiles"][last]
            elif fault == "extra":
                report["registeredFiles"]["unexpected"] = pin(b"")
            elif fault == "wrong-installation":
                report["packageFileIdentitiesMatched"] = False
            else:
                report["nativeAcceptance"] = "PASS"
            receipt["stdout"] = pin(scope["canonical_line"](report))
        elif isinstance(fault, dict):
            receipt.update(fault)
        if fault == "success":
            self.assertEqual(finish(receipt), report)
            self.assertEqual(kept, original)
            self.assertEqual(content, {})
            self.assertEqual(task.store.object.call_count, 2)
            for stream in ("stdout", "stderr"):
                ref = receipt[stream]
                task.store.object.assert_any_call(ref["sha256"], expected_bytes=ref["bytes"])
            task.record.assert_called_once_with("linux-package-" + mode + ".json",
                                                dict(result=report, stdout=receipt["stdout"], stderr=receipt["stderr"]))
        else:
            error = OSError if fault in ("partial", "missing-object", "record") else ValueError
            with self.assertRaises(error):
                finish(receipt)
            if fault != "record":
                task.record.assert_not_called()
            progress = {"record": len(original), "partial": 2, "late": 1, "wrong-ref": 1}
            expected_count = progress.get(fault, 0) if isinstance(fault, str) else 0
            self.assertEqual(len(kept), expected_count)
            if expected_count == 0:
                task.preserve.assert_not_called()
            self.assertEqual(set(content) | set(kept), set(original))
        before = task.preserve.call_count, task.record.call_count
        with self.assertRaises(ValueError):
            finish(receipt)
        self.assertEqual((task.preserve.call_count, task.record.call_count), before)

    def test_managed_exports_check_both_roles_before_loading_and_retain_the_four_processes(self):
        for retained in (False, True):
            self.reserved_package("exports", completion="success", retained=retained)

    def test_package_readiness_combines_six_probes_in_one_registered_task(self):
        for retained in (False, True):
            self.reserved_package("readiness", completion="success", retained=retained)

    def test_package_readiness_requires_a_separate_full_selection_and_reservation(self):
        for fault in ("wrong-mode", "omit-links", "omit-exports", "omit-startup", "v1"):
            self.reserved_package("readiness", fault=fault)
        self.reserved_package("readiness", fault="no-reservation", failure="READINESS_SELECTION")

    def test_package_readiness_requires_the_same_selected_files_through_both_cli_checks(self):
        for fault, count, index in (("during-scan", 0, 1), ("reinstall", 2, 404), ("last-scan", 6, 1)):
            with self.subTest(fault=fault):
                self.reserved_package("readiness", fault=fault, failure=f"PACKAGE_{index:03d}_IDENTITY", launches=count)

    def test_package_readiness_stops_before_startup_on_a_missing_export_or_failed_admission(self):
        for fault, count, stage in (("package-links", 1, "PACKAGE_LINKS_RESULT"),
                                    ("buyer-admission", 2, "BUYER_ADMISSION_RESULT"),
                                    ("provider-admission", 3, "PROVIDER_ADMISSION_RESULT"),
                                    ("few-exports", 4, "PACKAGE_EXPORTS_RESULT"),
                                    ("late-installation", 4, "PACKAGE_404_MISSING")):
            with self.subTest(fault=fault):
                self.reserved_package("readiness", fault=fault, failure=stage, launches=count)

    def test_package_readiness_requires_all_captures_through_the_last_profile(self):
        for fault, count in (("after-load", 4), ("startup-output", 5), ("startup-previous", 6)):
            self.reserved_package("readiness", fault=fault, failure="PACKAGE_EVIDENCE", launches=count)

    def test_package_readiness_uses_one_deadline_across_the_last_two_children(self):
        self.reserved_package("readiness", fault="buyer-deadline", failure="ADMISSION_DEADLINE", launches=5)

    def test_package_readiness_requires_complete_owner_receipt_and_retention(self):
        for fault in ("wrong-result", "wrong-installation", "missing", "partial"):
            self.reserved_package("readiness", completion=fault)

    def test_managed_exports_never_inherit_admission_or_startup_scope(self):
        for fault in ("missing-scope", "mixed-scope", "wrong-mode"):
            self.reserved_package("exports", fault=fault)
        self.reserved_package("exports", fault="no-reservation", failure="EXPORTS_SELECTION")
        self.admission_example(change=dict(exports="SDK_NOBLE_X402_WS"), failure="ADMISSION_SELECTION")

    def test_managed_exports_stop_on_incomplete_inputs_or_changed_records(self):
        for fault, launches, stage in (("package-links", 1, "PACKAGE_LINKS_RESULT"),
                                       ("buyer-admission", 2, "BUYER_ADMISSION_RESULT"),
                                       ("provider-admission", 3, "PROVIDER_ADMISSION_RESULT"),
                                       ("before-load", 3, "PACKAGE_EVIDENCE"),
                                       ("few-exports", 4, "PACKAGE_EXPORTS_RESULT"),
                                       ("after-load", 4, "PACKAGE_EVIDENCE"),
                                       ("late-installation", 4, "PACKAGE_404_MISSING")):
            with self.subTest(fault=fault):
                self.reserved_package("exports", fault=fault, failure=stage, launches=launches)

    def test_reserved_package_owner_retains_all_three_results_before_close(self):
        for mode in ("links", "admission", "startup"):
            for retained in (False, True):
                with self.subTest(mode=mode, retained=retained):
                    self.reserved_package(mode, completion="success", retained=retained)

    def test_reserved_package_checks_compare_first_capture_before_any_next_launch(self):
        for mode in ("links", "admission", "exports", "startup"):
            for fault in ("process-record", "extra-diagnostic", "changed-start", "changed-selection"):
                with self.subTest(mode=mode, fault=fault):
                    self.reserved_package(mode, fault=fault, failure="PACKAGE_EVIDENCE", launches=1)

    def test_reserved_admissions_recheck_the_buyer_before_reporting_or_starting_a_cli(self):
        for mode in ("admission", "startup"):
            with self.subTest(mode=mode):
                self.reserved_package(mode, fault="before-load", failure="PACKAGE_EVIDENCE", launches=2)

    def test_reserved_admission_needs_the_produced_ready_line_even_if_the_file_matches(self):
        self.reserved_package("admission", fault="wrong-capture", failure="BUYER_ADMISSION_RESULT", launches=1)

    def test_reserved_package_readback_shares_the_deadline_before_launch_and_publication(self):
        for mode in ("admission", "links"):
            with self.subTest(mode=mode):
                self.reserved_package(mode, fault="readback-timeout", failure="ADMISSION_DEADLINE", launches=1)

    def test_reserved_startup_compares_both_cli_transcripts_with_their_captures(self):
        for fault in ("startup-marker", "startup-output", "startup-stdout", "startup-previous", "startup-final"):
            with self.subTest(fault=fault):
                count = 4 if fault in ("startup-previous", "startup-final") else 3
                self.reserved_package("startup", fault=fault, failure="PACKAGE_EVIDENCE", launches=count)

    def test_reserved_startup_preserves_the_exact_optional_sqlite_diagnostic(self):
        self.reserved_package("startup", fault="startup-warning", completion="success")

    def test_reserved_package_owner_requires_complete_matching_foreground_receipt(self):
        for fault in ("command", "missing-object", "other-task", "stderr", "truncated",
                      dict(state="RUNNING"), dict(actual_exit=False),
                      dict(actual_exit=1), dict(output_complete=False), dict(reason="STOP"), dict(argv=None),
                      dict(stderr=dict(bytes=False, sha256="0" * 64)), dict(stdout=dict(bytes=1, sha256="a" * 64))):
            with self.subTest(fault=fault):
                self.reserved_package("links", completion=fault)

    def test_reserved_package_owner_checks_all_slots_before_first_promotion(self):
        for fault in ("replacement", "edited", "marker", "missing", "wrong-result", "extra"):
            with self.subTest(fault=fault):
                self.reserved_package("admission", completion=fault)

    def test_reserved_package_owner_stops_on_partial_retention_without_restarting(self):
        for fault in ("partial", "late", "wrong-ref", "record"):
            with self.subTest(fault=fault):
                self.reserved_package("startup", completion=fault)

    def test_reserved_package_checks_share_only_the_registered_outputs_with_the_owner(self):
        for mode in ("links", "admission", "startup"):
            with self.subTest(mode=mode):
                self.reserved_package(mode)

    def test_reserved_package_checks_refuse_dirty_tasks_or_invalid_slots_before_launch(self):
        self.reserved_package("startup", fault="occupied")
        self.reserved_package("startup", fault="wrong-mode")
        self.reserved_package("links", fault="during")
        for fault in ("occupied-slot", "replaced", "extra", "selection", "digest"):
            with self.subTest(fault=fault):
                self.reserved_package("links", fault=fault, failure="PACKAGE_RESERVATION")

    def test_reserved_package_checks_bind_open_descriptors_and_recheck_output_identity(self):
        self.reserved_package("links", fault="descriptor", failure="PACKAGE_LINKS")
        self.reserved_package("admission", fault="after", failure="ADMISSION_TASK")

    def test_reserved_package_checks_require_exclusive_start_before_any_child(self):
        self.reserved_package("links", fault="busy", failure="ADMISSION_TASK")

    def test_managed_links_rechecks_both_catalogs_without_hooks_or_cli(self):
        for retained in (False, True):
            self.admission_example(links=True, retained=retained, launches=1)

    def test_managed_links_requires_separate_selection_and_empty_task(self):
        for fault in ("missing-scope", "digest", "platform"):
            self.admission_example(links=True, fault=fault, failure="LINKS_SELECTION")
        for change in (dict(startup="BOTH_CLI_PUBLIC_PROFILES"), dict(links="hosted"), dict(suites=True)):
            self.admission_example(links=True, change=change, failure="LINKS_SELECTION")
        self.admission_example(change=dict(links="G1_SOURCES_WITHOUT_EVALUATION"), failure="ADMISSION_SELECTION")
        self.admission_example(links=True, fault="occupied", failure="ADMISSION_TASK")

    def test_managed_links_never_accepts_a_partial_result_or_changed_installation(self):
        for fault, stage in (("links-exit", "PACKAGE_LINKS"), ("missing", "PACKAGE_LINKS_RESULT"),
                             ("version", "PACKAGE_LINKS_RESULT"), ("extra", "PACKAGE_LINKS_RESULT"),
                             ("admission-reply", "PACKAGE_LINKS_RESULT"), ("links-files", "PACKAGE_404_MISSING"),
                             ("links-runtime", "RUNTIME_PIN"), ("links-identity", "RUNTIME_PIN"),
                             ("linker-drift", "SOURCE_PLAN"), ("timeout", "ADMISSION_DEADLINE"),
                             ("replacement", "ADMISSION_TASK")):
            with self.subTest(fault=fault):
                self.admission_example(links=True, fault=fault, launches=1, failure=stage)

    def test_managed_startup_requires_its_own_selection_and_an_empty_task(self):
        self.admission_example(change=dict(startup="BOTH_CLI_PUBLIC_PROFILES"), failure="ADMISSION_SELECTION")
        self.admission_example(startup=True, fault="missing-scope", failure="STARTUP_SELECTION")
        for change in (dict(startup=True), dict(startup="buyer"), dict(profile="{}")):
            self.admission_example(startup=True, change=change, failure="STARTUP_SELECTION")
        self.admission_example(startup=True, fault="occupied", failure="ADMISSION_TASK")

    def test_managed_startup_checks_two_admissions_then_both_cli_decoders(self):
        for retained in (False, True):
            self.admission_example(startup=True, retained=retained, launches=4)

    def test_managed_startup_stops_on_admission_or_wrong_cli_diagnostic(self):
        for fault, launches, stage in (
                ("wrong-role", 2, "PROVIDER_ADMISSION_RESULT"), ("provider-files", 2, "PACKAGE_404_MISSING"),
                ("buyer-cli-diagnostic", 3, "BUYER_CLI_STARTUP"), ("provider-cli-diagnostic", 4, "PROVIDER_CLI_STARTUP")):
            with self.subTest(fault=fault):
                self.admission_example(startup=True, fault=fault, launches=launches, failure=stage)

    def test_managed_startup_rechecks_identity_files_and_deadline_after_each_cli(self):
        for launches, role in enumerate(("buyer-cli", "provider-cli"), 3):
            for kind, stage in (("files", "PACKAGE_404_MISSING"), ("identity", "RUNTIME_PIN"),
                                ("timeout", "ADMISSION_DEADLINE")):
                with self.subTest(role=role, kind=kind):
                    self.admission_example(startup=True, fault=role + "-" + kind, launches=launches, failure=stage)
        self.admission_example(startup=True, fault="cli-replacement", launches=4, failure="ADMISSION_TASK")

    def test_admission_reads_both_catalogs_around_two_separate_role_checks(self):
        for retained in (False, True):
            self.admission_example(retained=retained, launches=2)

    def test_admission_refuses_unreviewed_inputs_before_reserving_output(self):
        for change in (dict(version=True), dict(nodePath="node"), dict(runtimeBinaryPin={}),
                       dict(retainedFunding=1), dict(role="buyer")):
            self.admission_example(change=change, failure="ADMISSION_SELECTION")
        for fault in ("digest", "platform"):
            self.admission_example(fault=fault, failure="ADMISSION_SELECTION")
        self.admission_example(change=dict(sourcePinsSha256="f" * 64), failure="SOURCE_PLAN")
        self.admission_example(fault="exists", failure="ADMISSION_TASK")

    def test_admission_never_retries_or_publishes_partial_readiness(self):
        for fault, launches, stage in (
                ("buyer-exit", 1, "BUYER_ADMISSION"), ("provider-exit", 2, "PROVIDER_ADMISSION"),
                ("wrong-role", 2, "PROVIDER_ADMISSION_RESULT"), ("extra", 1, "BUYER_ADMISSION_RESULT"),
                ("missing", 1, "BUYER_ADMISSION_RESULT"), ("version", 1, "BUYER_ADMISSION_RESULT"),
                ("replacement", 1, "ADMISSION_TASK"), ("timeout", 1, "ADMISSION_DEADLINE")):
            with self.subTest(fault=fault):
                self.admission_example(fault=fault, launches=launches, failure=stage)

    def test_admission_refuses_changes_between_roles_or_after_provider_exit(self):
        for launches, role in enumerate(("buyer", "provider"), 1):
            self.admission_example(fault=role + "-files", launches=launches, failure="PACKAGE_404_MISSING")
            self.admission_example(fault=role + "-runtime", launches=launches, failure="RUNTIME_PIN")

    def test_installation_requires_the_reviewed_plan_before_package_access(self):
        run, pins, files, reads, scopes = self.installation()
        for args in ((pins[True],), (pins[False], "--retained-funding"), ("0" * 64,), ("bad",)):
            run(*args, failure="SOURCE_PLAN")
            self.assertEqual((reads, scopes), ([], []))
        run(pins[False], "--other", failure="ARGUMENTS")
        files["package-lock.json"] += b" "
        run(pins[False], failure="SOURCE_PLAN")
        self.assertEqual((reads, scopes), ([], []))
        run, pins, *_ = self.installation(omit_provider_entry=True)
        run(pins[False], failure="CATALOGS")

    def test_installation_reports_a_bounded_position_without_paths_or_partial_results(self):
        run, pins, files, reads, scopes = self.installation()
        names = sorted(name for name in files if name.startswith("node_modules/"))
        target = names[-1]
        data = files[target]
        for fault, stage in ((FileNotFoundError("unreported"), "MISSING"),
                             (ValueError("unreported"), "FILE_CHECK"),
                             (OSError("unreported"), "READ"),
                             (data + b"x", "SIZE"), (b"x" + data[1:], "DIGEST")):
            files[target] = fault
            run(pins[False], failure="PACKAGE_404_" + stage)
            self.assertEqual(reads, names)
        files[target] = data
        files["node_modules/package.json"] = b"{}"
        run(pins[False], failure=r"BUYER_SCOPE_[0-9]{3}")
        self.assertIn("node_modules/package.json", scopes)

    def test_reviewed_sources_include_the_runner_and_dependencies_outside_both_catalogs(self):
        scope = runpy.run_path(str(HARNESS))
        names = [scope[key] for key in (
            "ENTRY", "PROVIDER_ENTRY", "ACCEPTANCE_ENTRY", "PACKAGE_ADMISSION", "PREFLIGHT", "PAYER_SETUP", "CONTRACT", "LEDGER_CONTRACT",
            "BUDGET_CONTRACT", "SIGNER_CONTRACT", "LEDGER_PROBE", "PROVIDER_CONTRACT", "NEGATIVE_CONTRACT",
            "NEGATIVE_REPLY", "NEGATIVE_PROBE", "OFFER_REFUSAL_CONTRACT",
            "OBSERVER_PREPARATION", "RPC_FIXTURE_CONTRACT", "RPC_FIXTURE_SERVER", "OBSERVATION_PRODUCER", "OBSERVATION_PRODUCER_CORE",
        )]
        supplements = [
            "qualification/full-package-smoke.mjs", "scripts/x402-runtime-dependency-contract.mjs",
            "package-lock.json", "src/api-credit-module-source-guard.js", "src/api-credit-service-command.js",
            "src/api-credit-prepare-buyer-recovery.js", "src/api-credit-prepare-grant-recovery.js",
        ]
        names.extend(supplements)
        sources = {name: name.encode() for name in names}
        sources["package.json"] = b'{"type":"module"}'
        package_scope = "src/package.json"
        sources[package_scope] = b'{"type":"module"}'
        sources[scope["RPC_WS_ENTRY"]] = b"export {}"
        sources["node_modules/ws/package.json"] = b'{"type":"commonjs"}'
        package_entry = "node_modules/example/index.cjs"
        sources[package_entry] = b"module.exports = {};"
        sources["node_modules/example/package.json"] = b'{"type":"commonjs"}'
        read_counts = {}

        def select_catalog(catalog, selected, version=1):
            formats = {".json": "json", ".mjs": "module", ".cjs": "commonjs", ".js": "module"}
            rows = [{"path": name, "format": formats[Path(name).suffix], **scope["pin"](sources[name])}
                    for name in selected]
            sources[catalog] = json.dumps({"version": version, "rows": rows}).encode()
            catalog_pin = scope["pin"](sources[catalog])
            _, admission = scope["CATALOG_PROFILES"][catalog]
            sources[admission] = (
                f"const CATALOG = '{catalog}';\n"
                f"const CATALOG_BYTES = {catalog_pin['bytes']}; // reviewed bytes\n"
                f"const CATALOG_SHA256 = '{catalog_pin['sha256']}';\n"
            ).encode()

        def source_pins():
            return [{"path": name, **scope["pin"](contents)} for name, contents in sources.items()]

        base_rows = ["package.json", package_entry, "node_modules/example/package.json",
                     scope["RPC_WS_ENTRY"], "node_modules/ws/package.json"]
        for catalog, (entry, _) in scope["CATALOG_PROFILES"].items():
            select_catalog(catalog, [entry, *base_rows, package_scope])

        def read_source(path, cap):
            name = str(path.relative_to("/repo"))
            read_counts[name] = read_counts.get(name, 0) + 1
            if name.endswith("-module-catalog.json"):
                self.assertEqual(cap, 262144)
            return sources[name]

        def stat_package_scope(path):
            if str(path.relative_to("/repo")) not in sources:
                raise FileNotFoundError
            return SimpleNamespace(st_mode=stat.S_IFREG)

        with patch.dict(scope["verify_sources"].__globals__, {"checked": read_source}), \
                patch.object(Path, "lstat", autospec=True, side_effect=stat_package_scope):
            pins = source_pins()
            scope["verify_sources"](Path("/repo"), pins)
            self.assertEqual(read_counts, dict.fromkeys(sources, 1))
            read_counts.clear()
            plan = scope["source_pin_plan"](Path("/repo"))
            self.assertEqual(plan, sorted(pins, key=lambda pin: pin["path"]))
            self.assertFalse(any(name.startswith("node_modules/") for name in read_counts))
            self.assertIn(scope["RPC_FIXTURE_SERVER"], read_counts)
            extra = {"qualification/funding-spv-local-observer-cli.mjs", "src/zenon/funding-spv-local-observer.js",
                     "src/zenon/funding-spv-commitment-expectations.js"}
            self.assertTrue(extra.isdisjoint(read_counts))
            with patch.dict(sources, {name: name.encode() for name in extra}):
                retained = scope["source_pin_plan"](Path("/repo"), retained_funding=True)
                self.assertEqual(retained, sorted(source_pins(), key=lambda pin: pin["path"]))
                self.assertEqual([row for row in retained if row["path"] not in extra], plan)
                self.assertFalse(any(name.startswith("node_modules/") for name in read_counts))

            # A package declaration on one side cannot override the other.
            provider_catalog = "src/issued-provider-module-catalog.json"
            saved_package = sources[package_entry]
            sources[package_entry] = b"other package bytes"
            select_catalog(provider_catalog, [scope["PROVIDER_ENTRY"], *base_rows, package_scope])
            with self.assertRaises(ValueError):
                scope["source_pin_plan"](Path("/repo"))
            sources[package_entry] = saved_package
            select_catalog(provider_catalog, [scope["PROVIDER_ENTRY"], *base_rows, package_scope])

            for missing in (scope["ACCEPTANCE_ENTRY"], scope["PAYER_SETUP"], scope["OBSERVER_PREPARATION"], scope["OBSERVATION_PRODUCER"],
                            scope["OBSERVATION_PRODUCER_CORE"], scope["RPC_FIXTURE_CONTRACT"], scope["RPC_FIXTURE_SERVER"],
                            *supplements, package_entry):
                with self.subTest(missing=missing), self.assertRaises(ValueError):
                    scope["verify_sources"](Path("/repo"), [row for row in pins if row["path"] != missing])

            # The buyer's selection and the outer manifest still pin the
            # existing package scope after the provider drops it.
            provider_catalog = "src/issued-provider-module-catalog.json"
            select_catalog(provider_catalog, [scope["PROVIDER_ENTRY"], *base_rows])
            with self.assertRaises(ValueError):
                scope["verify_sources"](Path("/repo"), source_pins())
            select_catalog(provider_catalog, [scope["PROVIDER_ENTRY"], *base_rows, package_scope])

            case_alias = "node_modules/example/INDEX.cjs"
            sources[case_alias] = sources[package_entry]
            for catalog, (entry, admission) in scope["CATALOG_PROFILES"].items():
                selected = [entry, *base_rows, package_scope]
                other_entry = scope["PROVIDER_ENTRY"] if entry == scope["ENTRY"] else scope["ENTRY"]
                # Re-pin each selection. The outer manifest and the other
                # role still cover these files, but cannot supply this role's CLI or scopes.
                for rejected, version in (
                    (selected[1:], 1),
                    ([other_entry, *base_rows, package_scope], 1),
                    ([name for name in selected if name != "package.json"], 1),
                    ([name for name in selected if name != "node_modules/example/package.json"], 1),
                    ([name for name in selected if name != scope["RPC_WS_ENTRY"]], 1),
                    ([*selected, entry], 1),
                    ([*selected, case_alias], 1),
                    (selected, True),
                ):
                    with self.subTest(catalog=catalog, entries=rejected, version=version), self.assertRaises(ValueError):
                        select_catalog(catalog, rejected, version)
                        scope["verify_sources"](Path("/repo"), source_pins())
                select_catalog(catalog, selected)
                scope["verify_sources"](Path("/repo"), source_pins())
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

if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(ExchangeTests)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    passed = result.wasSuccessful() and not result.skipped and not result.expectedFailures
    print(json.dumps({"scope": "SIMULATED_TRANSCRIPT", "cases": result.testsRun,
                      "passed": passed, "nativeExecutions": 0}))
    raise SystemExit(0 if passed else 1)
