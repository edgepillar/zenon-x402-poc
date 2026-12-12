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


def catalog_admission_source(path, pin):
    return (f"const CATALOG = '{path}';\n"
            f"const CATALOG_BYTES = {pin['bytes']}; // Reviewed source.\n"
            f"const CATALOG_SHA256 = '{pin['sha256']}';\n").encode("ascii")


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
        self.files = {}
        self.activations = 0
        self.now = 0
        self.wall_ms = 0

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

    def open_file(self, path):
        self.files_created += 1
        return capture_file(self.files, path.name)

    @property
    def report(self):
        return next((json.loads(data) for name, data in self.files.items() if name.endswith(".process.private.json")), None)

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

    def exchange(self, harness, commands, expected, *, phase="run", credential=CREDENTIAL,
                 activate=False, receipts=None, prepare_observer=None, funding_window=None, funding_budget_ms=125,
                 funding_ack_loss_pins=None, service_commit_loss_pins=None):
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
        with patch.dict(harness.__globals__, {
            "os": os_port, "selectors": SimpleNamespace(DefaultSelector=lambda: selector,
                                                        EVENT_READ=EVENT_READ, EVENT_WRITE=EVENT_WRITE),
            "subprocess": process, "time": SimpleNamespace(monotonic=lambda: self.now, time_ns=lambda: self.wall_ms * 1000000),
            "fresh_file": self.open_file,
        }):
            return harness("node", Path("."), Path("."), phase, PROFILE, credential,
                           commands, expected, 100, 5, {}, peer, receipts, prepare_observer, funding_window,
                           funding_budget_ms if funding_window is not None else None,
                           funding_ack_loss_pins=funding_ack_loss_pins, service_commit_loss_pins=service_commit_loss_pins)


def closed_streams(marker=CLOSED):
    return [("output", b""), ("stdout", b""), ("stderr", marker), ("stderr", b"")]


def dialogue(reply_count, activate=False, *, marker=CLOSED, funding=False):
    commands = [f"command {index:03d}\n".encode() for index in range(reply_count)]
    if funding:
        commands[2] = SUBMIT_COMMAND
    expected = [f"reply {index:03d}\n".encode() for index in range(reply_count)]
    steps = [("profile", PROFILE), ("credential", CREDENTIAL)]
    for index, (command, reply) in enumerate(zip(commands, expected, strict=True)):
        steps.extend((("command", command[:3]), ("command", command[3:]),
                      ("output", reply[:-1]), ("output", reply[-1:])))
        if activate and index == 2:
            steps.append(("activate", b""))
    commands.append(CLOSE_COMMAND)
    steps.extend((("command", CLOSE_COMMAND[:3]), ("command", CLOSE_COMMAND[3:])))
    return Transcript(steps + closed_streams(marker)), commands, expected


def funding_spv_fixture(first_page_end=23):
    chain = {"version": 1, "chainIdentifier": "100", "genesisMomentumHash": "c" * 64}
    payment_hash, payer = "a" * 64, "synthetic.payer"
    original = {"serializedCheckpoint": "synthetic checkpoint", "expectedPins": {"binding": {"paymentHash": payment_hash}}}
    cursors = {height: {"height": height, "hash": f"{height:064x}"} for height in range(21, 29)}
    selection = {"chainProfile": chain, "commitmentMomentumHeight": 22, "verificationTip": cursors[28]}
    evidence = {"chainProfile": chain, "transactionId": "zenontx:" + payment_hash, "payer": payer,
                "confirmationPolicy": {"minimumConfirmations": 2},
                "inclusionEvidence": {"state": "MOMENTUM_INCLUDED", "transactionHash": payment_hash,
                                      "momentumHeight": 22, "momentumHash": cursors[22]["hash"],
                                      "observedConfirmations": first_page_end - 22 + 1}}
    def momentum(height):
        return {**cursors[height], "version": 1, "timestamp": height,
                "content": [{"address": payer, "hash": payment_hash, "height": 10}] if height == 22 else []}

    account_block = {"hash": payment_hash, "address": payer, "height": 10,
                     "confirmationDetail": {"numConfirmations": 206, "momentumHeight": 22,
                                            "momentumHash": cursors[22]["hash"], "momentumTimestamp": 22}}
    observations = []
    for revision, start, end in ((0, 21, first_page_end), (3, first_page_end, 28)):
        entries = [{**momentum(height), "previousHash": cursors[height - 1]["hash"]}
                   for height in range(start + 1, end + 1)]
        reply = {"checkpoint": momentum(start), "frontier": momentum(end), "momentums": {"count": len(entries), "list": entries},
                 "accountBlock": account_block, "inclusionMomentum": momentum(22)}
        observations.append({"expectedRevision": revision, "reply": json.dumps(reply)})
    observer = {"observations": observations,
                "attestation": {"observerRevision": 5, "outboxRevision": 1,
                                "request": {"bootstrapCheckpoint": cursors[21], "unsignedFundingEvidence": evidence}}}
    return original, {"selection": selection, "configuration": {"childTimeoutMs": 100}}, observer


def funding_spv_commands(original, retained=None):
    commit = {"operation": "commit", "input": {"expectedPins": original["expectedPins"],
              "originalGrantQueryProfile": json.dumps({"originalPayment": original})}}
    handoff = {"operation": "handoff", "input": {"originalPayment": original if retained is None else retained}}
    return b"".join(json.dumps(frame).encode() + b"\n" for frame in
                    [{"operation": "prepare"}, commit, {"operation": "submitFunding"}, handoff])


def funding_spv_data(original, observer, **limits):
    catch_up = {"maximumPageEntries": 5, "maximumBackfillSpan": 8, **limits}
    return {"commands": funding_spv_commands(original), "observerPreparation": json.dumps(observer).encode(),
            "providerProfile": json.dumps({"funding": {"observerCatchUp": catch_up}}).encode()}


def pinned_fixture_inputs(scope, version):
    original, fixture, observer = funding_spv_fixture()
    files = {scope["FILES"][name]: b"declared fixture" for name in scope["CAPS"]}
    for name, content in funding_spv_data(original, observer).items():
        files[scope["FILES"][name]] = content
    pins = {name: scope["pin"](files[scope["FILES"][name]]) for name in scope["CAPS"]}
    pins.update(credential={"bytes": 32, "sha256": "a" * 64}, providerTls={"bytes": 64, "sha256": "b" * 64})
    if version == 10:
        files["funding-spv.json"] = json.dumps(fixture).encode()
        pins["fundingSpv"] = scope["pin"](files["funding-spv.json"])
    return files, {"version": version, "totalMs": 120000, "fixturePins": pins, "sourcePins": []}


class RecoveryFileIdentityTests(unittest.TestCase):
    def setUp(self):
        scope = runpy.run_path(str(HARNESS))
        self.sample = scope["recovery_file_identities"]
        self.root = Path("/synthetic")
        self.paths = tuple(self.root / name for name in ("payer", "service", "spending", "intake"))
        payer, service, spending, intake = (str(path) for path in self.paths)
        data = {
            "recoveryProfile": json.dumps({"payerOptions": {"databasePath": payer}, "backendOptions": {"databasePath": service}}),
            "signerProfile": json.dumps({"spendingFile": {"storageProfile": {"databasePath": spending}}}),
            "providerProfile": json.dumps({"intakeStore": {"databasePath": intake}}),
        }
        self.databases = scope["recovery_databases"](data)
        self.directory = SimpleNamespace(st_mode=stat.S_IFDIR | 0o700)
        self.files = {
            path: SimpleNamespace(st_dev=1, st_ino=index, st_uid=os.getuid(),
                                  st_mode=stat.S_IFREG | 0o600, st_size=4096,
                                  st_mtime_ns=100, st_ctime_ns=200, st_nlink=1)
            for index, path in enumerate(self.paths, 10)
        }

    def lstat(self, path):
        if path in (self.root, self.root.parent):
            return self.directory
        if path not in self.files:
            raise FileNotFoundError
        return self.files[path]

    def test_unchanged_samples_use_only_metadata(self):
        self.assertEqual(self.databases, dict(zip(
            ("payer", "serviceLedger", "spendingAndSigner", "providerIntake"), self.paths, strict=True)))
        selected = tuple(self.databases.values())
        with patch.object(Path, "lstat", autospec=True, side_effect=self.lstat), patch.object(os, "open") as opened:
            original = self.sample(selected)
            self.assertEqual(self.sample(selected), original)
        self.assertEqual(len(original), 4)
        opened.assert_not_called()

    def test_changed_inode_or_change_time_does_not_match(self):
        with patch.object(Path, "lstat", autospec=True, side_effect=self.lstat):
            original = self.sample(self.paths)
            for file in self.files.values():
                for field in ("st_ino", "st_ctime_ns"):
                    with self.subTest(inode=file.st_ino, field=field), patch.object(file, field, 300):
                        self.assertNotEqual(self.sample(self.paths), original)
                self.assertEqual(self.sample(self.paths), original)

    def test_refuses_aliases_and_unsafe_file_metadata(self):
        payer, service, _, _ = self.files.values()
        for field, value in (
            ("st_ino", service.st_ino),
            ("st_nlink", 2),
            ("st_uid", os.getuid() + 1),
            ("st_mode", stat.S_IFREG | 0o640),
            ("st_mode", stat.S_IFLNK | 0o777),
        ):
            with self.subTest(field=field, value=value), patch.object(payer, field, value):
                with patch.object(Path, "lstat", autospec=True, side_effect=self.lstat), self.assertRaises(ValueError):
                    self.sample(self.paths)

    def test_refuses_linked_ancestor_or_missing_file(self):
        with patch.object(Path, "lstat", autospec=True, side_effect=self.lstat):
            with patch.object(self.directory, "st_mode", stat.S_IFLNK | 0o777), self.assertRaises(ValueError):
                self.sample(self.paths)
            del self.files[self.paths[1]]
            with self.assertRaises(FileNotFoundError):
                self.sample(self.paths)

    def test_journal_appearance_removal_and_changes_are_visible_in_read_only_samples(self):
        payer, _, spending, intake = self.paths
        def add_journal(database, inode):
            info = SimpleNamespace(**vars(self.files[database]))
            info.st_ino = inode
            path = database.with_name(database.name + "-journal")
            self.files[path] = info
            return path, info

        with patch.object(Path, "lstat", autospec=True, side_effect=self.lstat), patch.object(os, "open") as opened:
            absent = self.sample(self.paths)
            payer_path, payer_journal = add_journal(payer, 30)
            _, spending_journal = add_journal(spending, 31)
            _, intake_journal = add_journal(intake, 32)
            present = self.sample(self.paths)
            self.assertNotEqual(present, absent)
            self.assertEqual(present, self.sample(self.paths))
            for journal in (payer_journal, spending_journal, intake_journal):
                for field in ("st_ino", "st_size", "st_mtime_ns", "st_ctime_ns"):
                    with self.subTest(journal=journal.st_ino, field=field), patch.object(journal, field, 33):
                        self.assertNotEqual(self.sample(self.paths), present)
            del self.files[payer_path]
            self.assertNotEqual(self.sample(self.paths), present)
        opened.assert_not_called()

    def test_refuses_unselected_journal_modes_and_unsafe_rollback_journals(self):
        payer, provider, spending, _ = self.paths
        rollback = spending.with_name(spending.name + "-journal")
        journal = SimpleNamespace(**vars(self.files[spending]))
        journal.st_ino = 31
        self.files[rollback] = journal
        with patch.object(Path, "lstat", autospec=True, side_effect=self.lstat):
            for field, wrong in (
                ("st_mode", stat.S_IFLNK | 0o777),
                ("st_uid", os.getuid() + 1),
                ("st_nlink", 2),
                ("st_dev", 2),
                ("st_ino", self.files[payer].st_ino),
            ):
                with self.subTest(field=field), patch.object(journal, field, wrong), self.assertRaises(ValueError):
                    self.sample(self.paths)
            for database in self.paths:
                for suffix in ("-wal", "-shm"):
                    sidecar = database.with_name(database.name + suffix)
                    self.files[sidecar] = self.files[provider]
                    with self.subTest(database=database, suffix=suffix), self.assertRaises(ValueError):
                        self.sample(self.paths)
                    del self.files[sidecar]


class ExchangeTests(unittest.TestCase):
    def test_fixture_paths_refuse_unready_directories_devices_and_fresh_file_collisions(self):
        check = runpy.run_path(str(HARNESS))["fixture_paths"]
        scratch = Path("/fixture")
        parents = {name: scratch / name for name in ("payer", "spending", "provider", "observer", "journal-parent")}
        service = parents["provider"] / "service"
        payer = dict(databasePath=str(parents["payer"] / "payer.sqlite"), allowedRoot=str(parents["payer"]))
        spending = dict(storageProfile={"databasePath": str(parents["spending"] / "spending.sqlite")},
                        allowedRoot=str(parents["spending"]), filePolicy={"expectedDevice": "7"})
        provider = {
            "serviceStore": dict(databasePath=str(service / "ledger.sqlite"), allowedRoot=str(parents["provider"])),
            "intakeStore": dict(databasePath=str(parents["provider"] / "intake.sqlite"), allowedRoot=str(parents["provider"])),
            "funding": {"observerRoot": str(parents["observer"])},
            "journal": dict(directory=str(parents["journal-parent"] / "journal"), allowedRoot=str(parents["journal-parent"])),
        }
        data = {name: json.dumps(value).encode() for name, value in {
            "runProfile": {"configuration": {"storeOptions": payer}, "spendingFile": spending},
            "recoveryProfile": {"payerOptions": payer, "backendOptions": provider["serviceStore"]},
            "signerProfile": {"spendingFile": spending}, "providerProfile": provider,
            "providerJournalProfile": {"expectedDevice": "7"},
        }.items()}
        owned = SimpleNamespace(st_mode=stat.S_IFDIR | 0o700, st_uid=77, st_dev=7)
        base_paths = {path: owned for path in (Path("/"), scratch, *parents.values(), service)}

        def metadata(path):
            if path not in status:
                raise FileNotFoundError(path)
            return status[path]

        linux = SimpleNamespace(platform="linux")
        with patch.dict(check.__globals__, {"os": SimpleNamespace(getuid=lambda: 77), "sys": linux}), \
                patch.object(Path, "lstat", metadata), \
                patch.object(Path, "iterdir", lambda path: iter(contents.get(path, []))):
            for case in ("ready", "missing parent", "permissive service", "journal device", "spending device",
                         "foreign spending entry", "database sidecar", "overlapping file roles", "existing journal"):
                status = dict(base_paths)
                contents = {}
                selected = dict(data)
                with self.subTest(case=case):
                    if case == "ready":
                        check(scratch, data)
                        continue
                    if case == "missing parent":
                        del status[service]
                    if case == "permissive service":
                        status[service] = SimpleNamespace(st_mode=stat.S_IFDIR | 0o755, st_uid=77, st_dev=7)
                    if case == "journal device":
                        status[parents["journal-parent"]] = SimpleNamespace(st_mode=owned.st_mode, st_uid=77, st_dev=8)
                    if case == "spending device":
                        status[parents["spending"]] = SimpleNamespace(st_mode=owned.st_mode, st_uid=77, st_dev=8)
                    if case == "foreign spending entry":
                        contents[parents["spending"]] = [parents["spending"] / "unrelated-note"]
                    if case == "database sidecar":
                        status[service / "ledger.sqlite-wal"] = SimpleNamespace(st_mode=stat.S_IFREG | 0o600)
                    if case == "overlapping file roles":
                        overlapping = {**provider, "intakeStore": dict(databasePath=str(service / "ledger.sqlite-wal"),
                                                                      allowedRoot=str(service))}
                        selected["providerProfile"] = json.dumps(overlapping).encode()
                    if case == "existing journal":
                        status[parents["journal-parent"] / "journal"] = owned
                    with self.assertRaises((ValueError, FileNotFoundError)):
                        check(scratch, selected)
                    if case == "journal device":
                        with patch.object(linux, "platform", "darwin"):
                            check(scratch, data)

    def test_funding_spv_observes_one_selected_original_with_a_bounded_stage(self):
        observe = runpy.run_path(str(HARNESS))["observe_selected_funding_spv"]
        original, fixture, observer = funding_spv_fixture()
        data = funding_spv_data(original, observer)
        selected = json.dumps(fixture).encode()
        stage = Mock()
        scope = observe.__globals__
        pin_data = scope["pin"]
        prepared = {**scope["funding_spv_payload"](data, selected), "selection_pin": pin_data(selected)}
        projected = prepared["observer_steps"]
        self.assertEqual([step["expectedRevision"] for step in projected], [0, 3])
        self.assertEqual([step["maxV1Height"] for step in projected], [23, 28])
        self.assertTrue(projected[0]["entries"][0]["containsOriginal"])
        self.assertFalse(any(entry["containsOriginal"] for entry in projected[1]["entries"]))

        def receipt_for_input(*_):
            return (json.dumps(dict(version=2, status="CONTENT_INCLUSION_OBSERVED", authority="NONE",
                                    inputSha256=pin_data(stage.call_args.args[3])["sha256"]),
                               separators=(",", ":")) + "\n").encode()

        read = Mock(side_effect=receipt_for_input)
        scratch, outdir = Path("/synthetic"), Path("/synthetic/out")
        with patch.dict(observe.__globals__, {"time": SimpleNamespace(monotonic=lambda: 0),
                                             "bounded_stage": stage, "checked": read}):
            observation, tip = observe("node", Path("/repo"), outdir, scratch, prepared, 20, {"LANG": "C"})
            stage.assert_called_once()
            payload = stage.call_args.args[3]
            self.assertEqual(json.loads(payload)["input"], {**original, "selection": fixture["selection"]})
            self.assertEqual(json.loads(payload)["maximumOpenMs"], 20000)
            commitment = {"height": fixture["selection"]["commitmentMomentumHeight"],
                          "hash": f'{fixture["selection"]["commitmentMomentumHeight"]:064x}'}
            self.assertEqual(json.loads(payload)["commitmentMomentumHash"], commitment["hash"])
            self.assertEqual(stage.call_args.args[5:], ({"LANG": "C", "SPV_TASK_SCRATCH": str(scratch)}, "funding-spv-local"))
            read.assert_called_once_with(outdir / "funding-spv-local.stdout.private.json", 1024, True)
            expected = receipt_for_input()
            self.assertEqual(observation["result"], json.loads(expected))
            self.assertEqual(observation["inputPin"], pin_data(payload))
            self.assertEqual(observation["selectionPin"], pin_data(selected))
            self.assertEqual(tip, fixture["selection"]["verificationTip"])
            self.assertEqual(observation["verificationTipPin"], pin_data(observe.__globals__["canonical_line"](tip)))
            self.assertEqual(observation["commitmentMomentumPin"], pin_data(scope["canonical_line"](commitment)))
            self.assertNotIn("maximumOpenMs", prepared["request"])

            stage.reset_mock()
            with self.assertRaises(ValueError):
                observe("node", Path("/repo"), outdir, scratch, prepared, 2, {})
            stage.assert_not_called()
            read.side_effect = None
            for unbound in (expected[:-1], expected.replace(pin_data(payload)["sha256"].encode(), b"0" * 64),
                            b'{"version":1,"status":"CONTENT_INCLUSION_OBSERVED","authority":"NONE"}\n'):
                with self.subTest(receipt=unbound):
                    stage.reset_mock()
                    read.return_value = unbound
                    with self.assertRaises(ValueError):
                        observe("node", Path("/repo"), outdir, scratch, prepared, 20, {})
                    stage.assert_called_once()

    def test_funding_spv_refuses_mismatched_original_pins_and_duplicate_selection(self):
        payload = runpy.run_path(str(HARNESS))["funding_spv_payload"]
        original, fixture, observer = funding_spv_fixture()
        data = funding_spv_data(original, observer)
        selected = json.dumps(fixture).encode()

        self.assertEqual(payload(data, selected)["request"]["input"]["serializedCheckpoint"],
                         original["serializedCheckpoint"])
        for changed in ({**original, "serializedCheckpoint": "changed"}, {**original, "expectedPins": {"binding": "foreign"}}):
            with self.assertRaises(ValueError):
                payload({**data, "commands": funding_spv_commands(original, changed)}, selected)
        with self.assertRaises(ValueError):
            payload(data, b'{"selection":{},"configuration":{},"selection":{}}')

        selection = fixture["selection"]
        for changed in ({**selection, "chainProfile": {**selection["chainProfile"], "chainIdentifier": "101"}},
                        {**selection, "commitmentMomentumHeight": 21},
                        {**selection, "verificationTip": {**selection["verificationTip"], "height": 22}}):
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                payload(data, json.dumps({**fixture, "selection": changed}).encode())
        evidence = observer["attestation"]["request"]["unsignedFundingEvidence"]
        evidence["transactionId"] = "zenontx:" + "f" * 64
        with self.assertRaises(ValueError):
            payload(funding_spv_data(original, observer), selected)

    def test_funding_spv_projection_refuses_unusable_observer_pages(self):
        payload = runpy.run_path(str(HARNESS))["funding_spv_payload"]
        original, fixture, observer = funding_spv_fixture()
        selected = json.dumps(fixture).encode()
        for name, page_index, drift in (
            ("wrong bootstrap", 0, lambda page: page["checkpoint"].update(hash="c" * 64)),
            ("foreign payer", 0, lambda page: page["momentums"]["list"][0]["content"][0].update(address="foreign")),
            ("foreign payment", 0, lambda page: page["momentums"]["list"][0]["content"][0].update(hash="c" * 64)),
            ("missing inclusion", 0, lambda page: page["momentums"]["list"][0]["content"].clear()),
            ("wrong inclusion Momentum", 0, lambda page: page["momentums"]["list"][0].update(hash="c" * 64)),
            ("account block absent at inclusion", 0, lambda page: page.update(accountBlock=None, inclusionMomentum=None)),
            ("account block vanishes after inclusion", 1, lambda page: page.update(accountBlock=None, inclusionMomentum=None)),
            ("account block height mismatch", 0, lambda page: page["accountBlock"].update(height=11)),
            ("wrong confirmation timestamp", 0, lambda page: page["accountBlock"]["confirmationDetail"].update(momentumTimestamp=23)),
            ("missing confirming Momentum member", 1, lambda page: page["inclusionMomentum"]["content"].clear()),
            ("target repeated in a different Momentum", 1, lambda page: page["momentums"]["list"][0]["content"].extend(page["inclusionMomentum"]["content"])),
            ("crossed Momentum lineage bounds", 1, lambda page: page["checkpoint"].update(version=2)),
            ("wrong page cursor", 1, lambda page: page["checkpoint"].update(height=22)),
            ("wrong parent", 1, lambda page: page["momentums"]["list"][0].update(previousHash="c" * 64)),
            ("skipped height", 1, lambda page: page["momentums"]["list"].pop(0)),
            ("unreached frontier", 1, lambda page: page["momentums"]["list"].pop()),
            ("wrong frontier hash", 1, lambda page: page["frontier"].update(hash="c" * 64)),
            ("unplanned short page", 0, lambda page: page["frontier"].update(height=25)),
            ("wrong terminal hash", 1, lambda page: page["momentums"]["list"][-1].update(hash="c" * 64)),
        ):
            candidate = json.loads(json.dumps(observer))
            row = candidate["observations"][page_index]
            page = json.loads(row["reply"])
            drift(page)
            row["reply"] = json.dumps(page)
            with self.subTest(name=name), self.assertRaises(ValueError):
                payload(funding_spv_data(original, candidate), selected)

    def test_funding_spv_projects_bound_learning_and_each_observer_revision(self):
        payload = runpy.run_path(str(HARNESS))["funding_spv_payload"]
        original, fixture, observer = funding_spv_fixture()
        selected = json.dumps(fixture).encode()
        for version, final_revision in ((1, 5), (2, 4)):
            case = json.loads(json.dumps(observer))
            case["attestation"]["observerRevision"] = final_revision
            for row in case["observations"]:
                reply = json.loads(row["reply"])
                for item in (reply["checkpoint"], reply["frontier"], reply["inclusionMomentum"], *reply["momentums"]["list"]):
                    item["version"] = version
                row["reply"] = json.dumps(reply)
            self.assertEqual(payload(funding_spv_data(original, case), selected)["tip"], fixture["selection"]["verificationTip"])
            for field, record, bad in (
                ("expectedRevision", case["observations"][0], 1),
                ("expectedRevision", case["observations"][1], 2),
                ("observerRevision", case["attestation"], final_revision + 1),
                ("outboxRevision", case["attestation"], 2),
            ):
                saved = record[field]
                record[field] = bad
                with self.subTest(version=version, field=field, bad=bad), self.assertRaises(ValueError):
                    payload(funding_spv_data(original, case), selected)
                record[field] = saved

    def test_funding_spv_matches_the_attested_confirmations_to_the_first_qualifying_page(self):
        payload = runpy.run_path(str(HARNESS))["funding_spv_payload"]
        original, fixture, observer = funding_spv_fixture(first_page_end=24)
        selected = json.dumps(fixture).encode()
        self.assertEqual(payload(funding_spv_data(original, observer), selected)["tip"],
                         fixture["selection"]["verificationTip"])
        inclusion = observer["attestation"]["request"]["unsignedFundingEvidence"]["inclusionEvidence"]
        for observed in (2, 4, 7):
            with self.subTest(observed=observed), self.assertRaises(ValueError):
                inclusion["observedConfirmations"] = observed
                payload(funding_spv_data(original, observer), selected)

    def test_funding_spv_requires_each_page_to_fit_both_provider_limits(self):
        payload = runpy.run_path(str(HARNESS))["funding_spv_payload"]
        original, fixture, observer = funding_spv_fixture()
        selected = json.dumps(fixture).encode()
        for field in ("maximumPageEntries", "maximumBackfillSpan"):
            fitting = funding_spv_data(original, observer, **{field: 5})
            self.assertEqual(payload(fitting, selected)["tip"], fixture["selection"]["verificationTip"])
            for maximum in (1, 4):
                with self.subTest(field=field, maximum=maximum), self.assertRaises(ValueError):
                    payload(funding_spv_data(original, observer, **{field: maximum}), selected)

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

    def test_pre_grant_observation_requires_both_originals_zero_service_and_unchanged_files(self):
        check = runpy.run_path(str(HARNESS))["pre_grant_ledger_stage"]
        scope = check.__globals__
        outdir = Path("/fixture/out")
        payer, database, spending, intake = (Path("/fixture") / name for name in
                                              ("payer.sqlite", "ledger.sqlite", "spending.sqlite", "intake.sqlite"))
        line = scope["canonical_line"]
        profile = line({"serviceStore": {"databasePath": str(database)}, "intakeStore": {"databasePath": str(intake)}})[:-1]
        data = {name: b"declared fixture" for name in scope["PROVIDER_INPUT"]}
        purchase = line({"terms": {"requirement": {"amount": "17"}}}).decode().strip()
        data.update(providerProfile=profile, runProfile=line({"purchaseExpectationJson": purchase}),
                    recoveryProfile=line({"payerOptions": {"databasePath": str(payer)},
                                          "backendOptions": {"databasePath": str(database)}}),
                    signerProfile=line({"spendingFile": {"storageProfile": {"databasePath": str(spending)}}}))
        transcript_pins = scope["funding_ack_loss_transcript_pins"](
            [b"prepare\n", b"commit\n", SUBMIT_COMMAND], [b"prepared\n", b"committed\n"])
        buyer = dict(phase=scope["FUNDING_ACK_LOSS_PHASE"], status=scope["FUNDING_ACK_LOSS_BUYER_STATUS"],
                     childExit=4, childObservedLive=False, commandsWritten=3, repliesMatched=2, signalsSent=0,
                     retries=0, launchEntered=True, launchReturned=True, outputEOF=True, stdoutBytes=0,
                     fundingWindowRefused=False, fundingBudgetRefused=False, fundingSubmitBytesWritten=len(SUBMIT_COMMAND),
                     fundingAckLossTranscriptPins=transcript_pins, pid=41)
        provider = dict(status="PROVIDER_PROCESS_PROTOCOL_PASS", startupMatched=True, activationEntered=False,
                        closeEntered=True, closeMatched=True, commandsWritten=1, repliesMatched=2, signalsSent=0,
                        launchEntered=True, launchReturned=True, outputEOF=True, childExit=0, childObservedLive=False, pid=42)
        expectation = dict(transactionHash="1" * 64, fundingCheckpointSha256="2" * 64,
                           purchaseRequirementsSha256="3" * 64, paymentPayloadSha256="4" * 64,
                           selectionDigest="5" * 64, budgetSelectionDigest="6" * 64,
                           cutpointPin=scope["pin"](b"selected funding cutpoint"), transcriptPins=transcript_pins)
        runtime = scope["pin"](b"declared runtime")
        selection = [scope["pin"](b"declared source")]
        receipt = dict(
            version=2, snapshotAtomicAcrossStores=False,
            ledger=dict(version=1, status="HANDOFF_REFUSAL_PROVIDER_LEDGER_MATCHED", profilePin=scope["pin"](profile),
                        revision=2, offers=1, grants=0, requests=0, executions=0, atomicSnapshot=True,
                        storeCloseReturned=True, authority="NONE", physicalRelease="NOT_ESTABLISHED",
                        ledgerDigest="a" * 64, executionDigest="b" * 64),
            providerIntake=dict(status="PROVIDER_ORIGINAL_INTAKE_MATCHED", originals=1, transactionHash="1" * 64,
                                boundRowDigest="sha256:" + "c" * 64, officialRecordSha256="d" * 64,
                                officialPhase="SETTLED", purchaseRequirementsSha256="3" * 64,
                                paymentPayloadSha256="4" * 64, atomicSnapshot=True, storeCloseReturned=True, authority="NONE"),
            payerFunding=dict(status="HANDOFF_REFUSAL_PAYER_FUNDING_MATCHED", localStatus="BOUND", revision=3,
                              paymentHash="1" * 64, fundingCheckpointSha256="2" * 64, serviceRecordsAbsent=True,
                              ambiguityLatched=False, storeCloseObserved=True, authority="NONE"),
        )
        retained_spending = dict(spendingAcceptanceVersion=1, status="FUNDING_ACK_LOSS_SPENDING_MATCHED",
                                 selectionDigest="5" * 64, budgetSelectionDigest="6" * 64,
                                 spendingDigest="7" * 64, revision=2, records=1, spent=0, unresolved=1,
                                 totalExposure="17", dailyExposure="17", observationDay=11,
                                 daySource="RECORDED_HISTORY_ONLY", authority="NONE", mayPrepareFunding=False,
                                 mayDispatchService=False, atomicSnapshot=False, physicalRelease="NOT_ESTABLISHED",
                                 G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED", storeCloseReturned=True)
        retained_signer = dict(signerAcceptanceVersion=1, status="SIGNED_HISTORY_OBSERVATION_MATCHED",
                               historyDigest="8" * 64, grantQueryRecordSha256="9" * 64,
                               existingFileProfile="GRANT_RECOVERY_V1", sharedExistingFileOwner=True,
                               storeCloseReturned=True, agePolicyCheckedByOwner=True, authority="NONE",
                               mayStartPayment=False, maySignPayment=False, mayDispatchFunding=False,
                               mayDispatchService=False, automaticRetry=False, signatureValidation="NOT_PERFORMED",
                               physicalRelease="NOT_ESTABLISHED", signerResponseLoss="NOT_ESTABLISHED")
        stop_receipt = dict(version=1, status="BOUND_STOP_REQUESTED", cutpointPin=expectation["cutpointPin"],
                            boundRowDigest=receipt["providerIntake"]["boundRowDigest"], authority="NONE",
                            nativeDeliveryLoss="NOT_ESTABLISHED", physicalResourceRelease="NOT_QUALIFIED")
        provider["fundingAckLossReceiptPin"] = scope["pin"](line(stop_receipt))
        identity = tuple(((1, index, 3), None) for index in range(4))
        mutations = {
            "match": (), "write drift": (), "legacy ledger only": (),
            "first pending": ("providerIntake", "officialPhase", "PENDING"),
            "incomplete official transition": ("providerIntake", "officialPhase", "FIRST_IN_FLIGHT"),
            "foreign profile": ("ledger", "profilePin", scope["pin"](b"another profile")),
            "new grant": ("ledger", "grants", 1),
            "unknown ledger close": ("ledger", "storeCloseReturned", False),
            "different provider transaction": ("providerIntake", "transactionHash", "f" * 64),
            "different payer checkpoint": ("payerFunding", "fundingCheckpointSha256", "e" * 64),
            "payer service records": ("payerFunding", "serviceRecordsAbsent", False),
            "additional payer transition": ("payerFunding", "revision", 5),
            "unknown payer close": ("payerFunding", "storeCloseObserved", False),
        }
        for lost in (False, True):
            stage_name = scope["FUNDING_ACK_LOSS_LEDGER_STAGE" if lost else "HANDOFF_REFUSAL_LEDGER_STAGE"]
            for case, mutation in {
                    **mutations,
                    "other scenario receipt": (),
                    "wrong payer outcome": ("payerFunding", "localStatus", "BOUND" if lost else "OUTCOME_UNKNOWN"),
                    "wrong ambiguity flag": ("payerFunding", "ambiguityLatched", not lost),
                    **({
                        "payer-only receipt": (),
                        "changed bound row after stop": ("providerIntake", "boundRowDigest", "sha256:" + "f" * 64),
                        "no daily exposure": ("spending", "dailyExposure", "0"),
                        "wrong total exposure": ("spending", "totalExposure", "18"),
                        "new reservation": ("spending", "records", 2),
                        "spent instead of unresolved": ("spending", "spent", 1),
                        "foreign budget": ("spending", "budgetSelectionDigest", "e" * 64),
                        "uncertain spending close": ("spending", "storeCloseReturned", False),
                        "missing signer checkpoint": ("signer", "historyDigest", None),
                        "unexpected signer authority": ("signer", "mayDispatchFunding", True),
                    } if lost else {}),
            }.items():
                with self.subTest(stage_name=stage_name, case=case):
                    selected = json.loads(line(receipt))
                    use_loss_receipt = not lost if case == "other scenario receipt" else lost
                    if use_loss_receipt:
                        selected["version"] = 4
                        selected["ledger"]["status"] = "FUNDING_ACK_LOSS_PROVIDER_LEDGER_MATCHED"
                        selected["payerFunding"].update(status="FUNDING_ACK_LOSS_PAYER_ORIGINAL_MATCHED",
                                                        localStatus="OUTCOME_UNKNOWN", ambiguityLatched=True)
                        if case != "payer-only receipt":
                            selected.update(spending=dict(retained_spending), signer=dict(retained_signer))
                    if mutation:
                        section, key, value = mutation
                        selected[section][key] = value
                    if case == "legacy ledger only":
                        selected = selected["ledger"]
                    changed = identity[:-1] + (((1, 9, 3), None),)
                    ident = Mock(side_effect=(identity, changed if case == "write drift" else identity))
                    read = Mock(return_value=line(selected))
                    run, verify = Mock(), Mock()
                    ports = {"bounded_stage": run, "checked": read, "verify_sources": verify,
                             "recovery_file_identities": ident, "binary_pin": Mock(return_value=runtime),
                             "time": SimpleNamespace(monotonic=lambda: 0)}
                    arguments = (Path("/node"), Path("/repo"), outdir, data, 5, {}, runtime, selection,
                                 expectation, stage_name)
                    receipts = dict(cutpoint_receipt=stop_receipt, buyer_report=buyer, provider_report=provider) if lost else {}
                    with patch.dict(scope, ports):
                        if case in ("match", "first pending"):
                            self.assertEqual(check(*arguments, **receipts), selected)
                        else:
                            with self.assertRaises(ValueError):
                                check(*arguments, **receipts)
                    verify.assert_called_once_with(Path("/repo"), selection)
                    run.assert_called_once_with(Path("/node"), Path("/repo"), outdir,
                                                line({name: content.decode() for name, content in data.items()}), 5, {}, stage_name)
                    read.assert_called_once_with(outdir / (stage_name + ".stdout.private.json"), 4096, True)
                    self.assertTrue(all(call.args == ((payer, database, spending, intake),) for call in ident.call_args_list))

        for invalid in (None, {**stop_receipt, "cutpointPin": scope["pin"](b"foreign selection")},
                        {**stop_receipt, "status": "UNKNOWN"},
                        {**stop_receipt, "nativeDeliveryLoss": "ESTABLISHED"},
                        {**stop_receipt, "boundRowDigest": "short"}):
            with self.subTest(invalid_cutpoint=invalid):
                run, verify = Mock(), Mock()
                with patch.dict(scope, {"bounded_stage": run, "verify_sources": verify}), self.assertRaises(ValueError):
                    check(Path("/node"), Path("/repo"), outdir, data, 5, {}, runtime, selection, expectation,
                          scope["FUNDING_ACK_LOSS_LEDGER_STAGE"], cutpoint_receipt=invalid,
                          buyer_report=buyer, provider_report=provider)
                run.assert_not_called()
                verify.assert_not_called()

        for changed_buyer, changed_provider in (
                (None, provider), (buyer, None),
                ({**buyer, "outputEOF": False}, provider),
                ({**buyer, "childObservedLive": True}, provider),
                ({**buyer, "commandsWritten": 4}, provider),
                ({**buyer, "repliesMatched": 3}, provider),
                ({**buyer, "fundingSubmitBytesWritten": len(SUBMIT_COMMAND) - 1}, provider),
                ({**buyer, "fundingAckLossTranscriptPins": {**transcript_pins, "marker": scope["pin"](CLOSED)}}, provider),
                (buyer, {**provider, "pid": buyer["pid"]}),
                (buyer, {**provider, "childExit": 4}),
                (buyer, {**provider, "closeMatched": False}),
                (buyer, {**provider, "activationMatched": True}),
                (buyer, {**provider, "fundingAckLossReceiptPin": scope["pin"](b"foreign stop receipt")}),
        ):
            with self.subTest(buyer=changed_buyer, provider=changed_provider):
                run, verify = Mock(), Mock()
                with patch.dict(scope, {"bounded_stage": run, "verify_sources": verify}), self.assertRaises(ValueError):
                    check(Path("/node"), Path("/repo"), outdir, data, 5, {}, runtime, selection, expectation,
                          scope["FUNDING_ACK_LOSS_LEDGER_STAGE"], cutpoint_receipt=stop_receipt,
                          buyer_report=changed_buyer, provider_report=changed_provider)
                run.assert_not_called()
                verify.assert_not_called()

    def test_ledger_observation_requires_complete_and_selected_recovery_evidence(self):
        scope = runpy.run_path(str(HARNESS))
        validate = scope["validate_ledger_observation"]
        encode = scope["canonical_line"]
        expectation = dict(selectionDigest="1" * 64, budgetSelectionDigest="2" * 64,
                           totalUnits=120, fundingCheckpointSha256="3" * 64,
                           transactionHash="b" * 64, purchaseRequirementsSha256="c" * 64,
                           paymentPayloadSha256="d" * 64)
        observed = dict(
            version=7, status="LEDGER_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED",
            selectionDigest=expectation["selectionDigest"], snapshotAtomicAcrossStores=False,
            authority="NONE", G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED",
            ledger=dict(status="LEDGER_OBSERVATION_MATCHED", storeCloseReturned=True, authority="NONE",
                        atomicSnapshot=True, physicalRelease="NOT_ESTABLISHED", mayDispatchService=False,
                        grants=1, requests=100, successfulExecutions=100, revision=401,
                        totalUnits=120, availableUnits=20, consumedUnits=100, heldUnits=0,
                        ledgerDigest="4" * 64, executionDigest="5" * 64, receiptCodesDigest="6" * 64),
            providerIntake=dict(status="PROVIDER_ORIGINAL_INTAKE_MATCHED", originals=1, transactionHash="b" * 64,
                                boundRowDigest="sha256:" + "e" * 64, officialRecordSha256="f" * 64,
                                officialPhase="SETTLED", purchaseRequirementsSha256="c" * 64,
                                paymentPayloadSha256="d" * 64, atomicSnapshot=True, storeCloseReturned=True,
                                authority="NONE"),
            payerHistory=dict(status="PAYER_REQUEST_HISTORY_MATCHED", requests=100, storeCloseReturned=True,
                              authority="NONE", ownerEpoch=1, fundingCheckpointSha256="3" * 64,
                              historyDigest="sha256:" + "7" * 64),
            spending=dict(status="SPENDING_OBSERVATION_MATCHED", selectionDigest=expectation["selectionDigest"],
                          budgetSelectionDigest=expectation["budgetSelectionDigest"], spendingDigest="8" * 64,
                          revision=2, storeCloseReturned=True, authority="NONE", records=1, spent=1, unresolved=0,
                          physicalRelease="NOT_ESTABLISHED", atomicSnapshot=False, daySource="RECORDED_HISTORY_ONLY",
                          mayPrepareFunding=False, mayDispatchService=False),
            signer=dict(status="SIGNED_HISTORY_OBSERVATION_MATCHED", sharedExistingFileOwner=True,
                        storeCloseReturned=True, existingFileProfile="GRANT_RECOVERY_V1", agePolicyCheckedByOwner=True,
                        authority="NONE", historyDigest="9" * 64, grantQueryRecordSha256="a" * 64,
                        mayStartPayment=False, automaticRetry=False, maySignPayment=False, mayDispatchFunding=False,
                        mayDispatchService=False, physicalRelease="NOT_ESTABLISHED",
                        signatureValidation="NOT_PERFORMED", signerResponseLoss="NOT_ESTABLISHED"),
        )
        raw = encode(observed)
        self.assertEqual(validate(raw, expectation), observed)

        for section, field in (("ledger", "ledgerDigest"), ("ledger", "executionDigest"),
                               ("ledger", "receiptCodesDigest"), ("ledger", "revision"),
                               ("ledger", "availableUnits"), ("spending", "spendingDigest"),
                               ("signer", "historyDigest"), ("providerIntake", "officialRecordSha256")):
            with self.subTest(missing=(section, field)), self.assertRaises(ValueError):
                changed = json.loads(raw)
                del changed[section][field]
                validate(encode(changed), expectation)

        for section, replacements in (
            ("ledger", {"totalUnits": 121, "availableUnits": 21}),
            ("ledger", {"heldUnits": False}),
            ("ledger", {"executionDigest": "unavailable"}),
            ("payerHistory", {"fundingCheckpointSha256": "b" * 64}),
            ("providerIntake", {"originals": 2}),
            ("providerIntake", {"originals": True}),
            ("providerIntake", {"officialPhase": "PENDING"}),
            ("providerIntake", {"transactionHash": "a" * 64}),
            ("providerIntake", {"purchaseRequirementsSha256": "a" * 64}),
            ("providerIntake", {"paymentPayloadSha256": "a" * 64}),
            ("providerIntake", {"storeCloseReturned": False}),
        ):
            with self.subTest(changed=(section, replacements)), self.assertRaises(ValueError):
                changed = json.loads(raw)
                changed[section].update(replacements)
                validate(encode(changed), expectation)

        with self.assertRaises(ValueError):
            validate(b'{"version":7,' + raw[1:], expectation)

        legacy = dict(observed, version=6)
        del legacy["providerIntake"]
        with self.assertRaises(ValueError):
            validate(encode(legacy), expectation)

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

    def test_funding_ack_loss_provider_accepts_only_a_canonical_receipt_at_clean_close(self):
        scope = runpy.run_path(str(HARNESS))
        selected = scope["pin"](b"selected provider cutpoint")
        receipt = dict(version=1, status="BOUND_STOP_REQUESTED", cutpointPin=selected, boundRowDigest="sha256:" + "a" * 64,
                       authority="NONE", nativeDeliveryLoss="NOT_ESTABLISHED", physicalResourceRelease="NOT_QUALIFIED")
        line = scope["canonical_line"](receipt)
        cases = {"valid": (line, 0), "missing receipt": (b"", 0), "duplicate receipt": (line + line, 0),
                 "noncanonical receipt": (b" " + line, 0), "failed exit": (line, 4),
                 "foreign cutpoint": (scope["canonical_line"]({**receipt, "cutpointPin": scope["pin"](b"foreign")}), 0)}
        for name, (observed, exit_code) in cases.items():
            with self.subTest(case=name):
                provider = scope["ProviderProcess"]("node", Path("/repo"), Path("/out"), {"closeCommand": CLOSE_COMMAND,
                    "closeReply": b"closed\n"}, 100, float("inf"), {}, funding_loss_pin=selected)
                provider.report.update(startupMatched=True, repliesMatched=1)
                provider.control_fd = 11
                provider.require_running = Mock()
                provider.child = SimpleNamespace(wait=Mock(return_value=exit_code))
                files = {}
                with capture_file(files, "stdout") as output:
                    provider.readers["stdout"] = dict(fd=4, stream=output, cap=8192, size=0)
                    provider.readers["stderr"] = dict(fd=None)
                    provider.readers["output"] = dict(fd=None)

                    def observe(closing):
                        self.assertTrue(closing)
                        provider.report.update(commandsWritten=1, repliesMatched=2)
                        provider.errors = b"ISSUED_PROVIDER_CLOSED\n"
                        if observed:
                            provider.pump_read(4)

                    provider.observe = Mock(side_effect=observe)
                    with patch.dict(provider.close.__globals__, {"os": SimpleNamespace(read=lambda *_: observed)}):
                        with self.assertRaises(ValueError):
                            provider.activate()
                        with self.assertRaises(ValueError):
                            provider.close(activated=True)
                        if name == "valid":
                            provider.close(activated=False)
                            self.assertEqual(provider.funding_loss_receipt, receipt)
                            self.assertEqual(provider.report["fundingAckLossReceiptPin"], scope["pin"](line))
                        else:
                            with self.assertRaises(ValueError):
                                provider.close(activated=False)
                            self.assertIsNone(provider.funding_loss_receipt)
                            self.assertEqual(provider.report["status"], "UNKNOWN")

    def test_provider_does_not_launch_if_evidence_setup_exhausts_deadline(self):
        provider_type = runpy.run_path(str(HARNESS))["ProviderProcess"]
        ports = Transcript([])
        plan = dict(startupReply=b"ready\n", activationReply=b"active\n", closeReply=b"closed\n")
        provider = provider_type("node", Path("."), Path("."), plan, 100, 5, {})
        spawn = Mock(side_effect=AssertionError("provider entered launch after its deadline"))

        def fresh(path):
            stream = ports.open_file(path)
            if ports.files_created == 4:
                ports.now = 5
            return stream

        os_port = SimpleNamespace(pipe=ports.pipe, fstat=lambda _: SimpleNamespace(st_mode=stat.S_IFIFO),
                                  close=ports.open_fds.remove)
        process = SimpleNamespace(Popen=spawn, DEVNULL=object(), PIPE=object())
        with patch.dict(provider.start.__globals__, {"os": os_port, "subprocess": process,
                        "time": SimpleNamespace(monotonic=lambda: ports.now), "fresh_file": fresh}):
            try:
                with self.assertRaises(ValueError):
                    provider.start(PROFILE, CREDENTIAL)
            finally:
                provider.dispose()
        spawn.assert_not_called()
        self.assertEqual(ports.files_created, 4)
        self.assertEqual(ports.open_fds, set())
        self.assertFalse(ports.report["launchEntered"])
        self.assertEqual(ports.report["status"], "UNKNOWN")

    def test_provider_does_not_write_if_control_pipe_becomes_ready_at_deadline(self):
        provider_type = runpy.run_path(str(HARNESS))["ProviderProcess"]
        ports = Transcript([("command", b"control\n")])
        ports.channels = {"command": (4, EVENT_WRITE)}
        ports.open_fds.add(4)
        provider = provider_type("node", Path("."), Path("."), {}, 100, 5, {})
        provider.writers[4] = dict(data=b"control\n", offset=0, label="command")
        write = Mock(side_effect=ports.write)

        def select(timeout):
            ready = ports.select(timeout)
            ports.now = 5
            return ready

        selector = SimpleNamespace(register=lambda fd, events: ports.register(fd, events, None),
                                   get_map=lambda: ports.registered, select=select, close=ports.registered.clear)
        with patch.dict(provider.observe.__globals__, {"os": SimpleNamespace(write=write),
                        "selectors": SimpleNamespace(DefaultSelector=lambda: selector, EVENT_READ=EVENT_READ,
                                                     EVENT_WRITE=EVENT_WRITE),
                        "time": SimpleNamespace(monotonic=lambda: ports.now)}), self.assertRaises(ValueError):
            provider.observe(False)
        write.assert_not_called()
        self.assertEqual(provider.report["commandsWritten"], 0)
        self.assertEqual(provider.report["status"], "UNKNOWN")

    def test_buyer_refuses_a_reply_that_was_only_partly_logged(self):
        for incomplete in ("short", "blocked"):
            with self.subTest(incomplete=incomplete):
                ports, commands, expected = dialogue(1)
                files = {}
                open_file = ports.open_file

                def fresh(path):
                    if path.name == "run.output.private.bin":
                        return capture_file(files, path.name, incomplete=incomplete)
                    return open_file(path)

                with patch.object(ports, "open_file", side_effect=fresh), \
                        self.assertRaises(BlockingIOError if incomplete == "blocked" else ValueError):
                    ports.exchange(self.harness, commands, expected)
                report = ports.report
                self.assertEqual(report["status"], "UNKNOWN")
                self.assertEqual(report["commandsWritten"], 1)
                self.assertEqual(report["repliesMatched"], 0)
                self.assertEqual(files["run.output.private.bin"], b"" if incomplete == "blocked" else expected[0][:-2])

    def test_buyer_does_not_write_if_command_pipe_becomes_ready_at_deadline(self):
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

    def test_funding_window_applies_exact_offer_and_initial_attestation_boundaries(self):
        capture = self.harness.__globals__["capture_funding_window"]
        is_open = self.harness.__globals__["funding_window_is_open"]
        window = capture(dict(purchaseExpiresAtMs=1010000, issuedAtSeconds=1000, validUntilSeconds=1006,
                              maximumFutureSkewSeconds=2, maximumInitialAgeSeconds=3))
        for now, expected in ((-1, False), (997999, False), (998000, True), (1003999, True), (1004000, False)):
            with self.subTest(now=now):
                self.assertEqual(is_open(window, now), expected)
        self.assertTrue(is_open({**window, "maximumInitialAgeSeconds": 9}, 1005999))
        self.assertFalse(is_open({**window, "maximumInitialAgeSeconds": 9}, 1006000))
        self.assertTrue(is_open({**window, "purchaseExpiresAtMs": 1000225}, 1000224))
        self.assertFalse(is_open({**window, "purchaseExpiresAtMs": 1000225}, 1000225))
        with self.assertRaises(ValueError):
            capture({**window, "issuedAtSeconds": True})

    def test_funding_window_stops_the_first_or_remaining_submit_bytes_when_it_expires(self):
        window = dict(purchaseExpiresAtMs=1010000, issuedAtSeconds=1000, validUntilSeconds=1006,
                      maximumFutureSkewSeconds=2, maximumInitialAgeSeconds=3)
        for stale_at, written in ((SUBMIT_COMMAND[:3], 0), (SUBMIT_COMMAND[3:], 3)):
            with self.subTest(written=written):
                ports, commands, expected = dialogue(4, funding=True)
                ports.wall_ms = 1003999
                select = ports.select

                def select_with_expiry(timeout):
                    ready = select(timeout)
                    if ports.steps[0] == ("command", stale_at):
                        ports.wall_ms = 1004000
                    return ready

                with patch.object(ports, "select", side_effect=select_with_expiry), self.assertRaises(ValueError):
                    ports.exchange(self.harness, commands, expected, funding_window=window)
                self.assertEqual(ports.steps[0], ("command", stale_at))
                self.assertEqual(ports.report["fundingSubmitBytesWritten"], written)
                self.assertTrue(ports.report["fundingWindowRefused"])
                self.assertFalse(ports.report["fundingBudgetRefused"])
                self.assertEqual(ports.report["commandsWritten"], 2)
                self.assertEqual(ports.report["repliesMatched"], 2)
                self.assertEqual(ports.report["status"], "UNKNOWN")

        ports, commands, expected = dialogue(4, funding=True)
        ports.wall_ms = 1003999
        report = ports.exchange(self.harness, commands, expected, funding_window=window)
        self.assertEqual(report["fundingSubmitBytesWritten"], len(SUBMIT_COMMAND))
        self.assertFalse(report["fundingWindowRefused"])
        self.assertEqual(report["status"], "PROCESS_PROTOCOL_PASS")

    def test_funding_submit_withholds_bytes_when_total_time_cannot_fit_the_selected_budget(self):
        window = dict(purchaseExpiresAtMs=1010000, issuedAtSeconds=1000, validUntilSeconds=1006,
                      maximumFutureSkewSeconds=2, maximumInitialAgeSeconds=3)
        for target, written in ((SUBMIT_COMMAND[:3], 0), (SUBMIT_COMMAND[3:], 3)):
            with self.subTest(written=written):
                ports, commands, expected = dialogue(4, funding=True)
                ports.wall_ms = 1001000
                select = ports.select

                def select_at_budget_boundary(timeout):
                    ready = select(timeout)
                    if ports.steps[0] == ("command", target):
                        ports.now = 4.875  # The parent has exactly the selected 125 ms left.
                    return ready

                with patch.object(ports, "select", side_effect=select_at_budget_boundary), self.assertRaises(ValueError):
                    ports.exchange(self.harness, commands, expected, funding_window=window)
                self.assertEqual(ports.steps[0], ("command", target))
                self.assertEqual(ports.report["fundingSubmitBytesWritten"], written)
                self.assertEqual(ports.report["fundingObservationBudgetMs"], 125)
                self.assertTrue(ports.report["fundingBudgetRefused"])
                self.assertFalse(ports.report["fundingWindowRefused"])
                self.assertEqual(ports.report["commandsWritten"], 2)
                self.assertEqual(ports.report["repliesMatched"], 2)
                self.assertEqual(ports.report["status"], "UNKNOWN")

        ports, commands, expected = dialogue(4, funding=True)
        ports.wall_ms, ports.now = 1001000, 4.75
        report = ports.exchange(self.harness, commands, expected, funding_window=window)
        self.assertEqual(report["fundingSubmitBytesWritten"], len(SUBMIT_COMMAND))
        self.assertFalse(report["fundingBudgetRefused"])
        self.assertEqual(report["status"], "PROCESS_PROTOCOL_PASS")

    def test_buyer_keeps_late_bound_reply_without_preparing_observer(self):
        ports, commands, expected = dialogue(4, activate=True)
        files = {}
        prepare = Mock()

        class Output(io.BytesIO):
            def write(self, data):
                count = super().write(data)
                if self.getvalue() == b"".join(expected[:3]):
                    ports.now = 5
                return count

            def close(self):
                if not self.closed:
                    files["output"] = self.getvalue()
                super().close()

        open_file = ports.open_file

        def fresh(path):
            return Output() if path.name == "run.output.private.bin" else open_file(path)

        with patch.object(ports, "open_file", side_effect=fresh), self.assertRaises(ValueError):
            ports.exchange(self.harness, commands, expected, activate=True, prepare_observer=prepare)
        prepare.assert_not_called()
        self.assertEqual(files["output"], b"".join(expected[:3]))
        self.assertEqual(ports.report["repliesMatched"], 2)
        self.assertEqual(ports.activations, 0)
        self.assertEqual(ports.report["status"], "UNKNOWN")

    def test_buyer_keeps_observed_exit_without_passing_after_deadline(self):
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
        self.assertEqual(ports.report["status"], "UNKNOWN")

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

    def test_pre_grant_stages_select_only_their_fixed_read_only_ledger_entry(self):
        run = runpy.run_path(str(HARNESS))["bounded_stage"]
        scope = run.__globals__
        for stage, mode in (
                (scope["HANDOFF_REFUSAL_LEDGER_STAGE"], "--handoff-refusal"),
                (scope["FUNDING_ACK_LOSS_LEDGER_STAGE"], "--funding-ack-loss"),
        ):
            with self.subTest(stage=stage):
                files = {}
                launch = Mock(side_effect=OSError("declared launch refusal"))
                with patch.dict(scope, {
                    "subprocess": SimpleNamespace(Popen=launch, PIPE=None),
                    "selectors": SimpleNamespace(DefaultSelector=lambda: SimpleNamespace(close=lambda: None)),
                    "time": SimpleNamespace(monotonic=lambda: 0),
                    "fresh_file": lambda path: capture_file(files, path.name),
                }), self.assertRaisesRegex(OSError, "declared launch refusal"):
                    run("node", Path("/repo"), Path("/out"), b"{}", 5, {}, stage)
                launch.assert_called_once_with(["node", scope["LEDGER_PROBE"], mode], cwd=Path("/repo"),
                                               env={}, stdin=None, stdout=None, stderr=None, close_fds=True, shell=False)
                self.assertEqual(json.loads(files[stage + ".process.private.json"])["status"], "UNKNOWN")

    def test_buyer_and_provider_reserve_the_process_report_and_logs_before_launch(self):
        plan = dict(startupReply=b"ready\n", activationReply=b"active\n", closeReply=b"closed\n")
        for role in ("run", "provider"):
            for output in ("process.private.json", "output.private.bin", "stdout.private.bin", "stderr.private.bin"):
                with self.subTest(role=role, output=output):
                    ports, commands, expected = dialogue(1)
                    preserved = role + "." + output
                    ports.files[preserved] = b"previous evidence"
                    open_file = ports.open_file

                    def fresh(path):
                        if path.name == preserved:
                            raise FileExistsError()
                        return open_file(path)

                    with patch.object(ports, "open_file", side_effect=fresh), \
                            patch.object(ports, "spawn") as launch, self.assertRaises(FileExistsError):
                        if role == "run":
                            ports.exchange(self.harness, commands, expected)
                        else:
                            provider = self.harness.__globals__["ProviderProcess"](
                                "node", Path("/repo"), Path("/out"), plan, 100, float("inf"), {})
                            with patch.dict(self.harness.__globals__, {
                                "fresh_file": fresh, "subprocess": SimpleNamespace(Popen=launch),
                                "os": SimpleNamespace(pipe=ports.pipe),
                            }):
                                try:
                                    provider.start(PROFILE, CREDENTIAL)
                                finally:
                                    provider.dispose()
                    launch.assert_not_called()
                    self.assertEqual(ports.pipe_writers, {})
                    self.assertEqual(ports.files[preserved], b"previous evidence")
                    if output == "process.private.json":
                        self.assertEqual(len(ports.files), 1)
                    else:
                        self.assertEqual(ports.report["status"], "UNKNOWN")
                        self.assertFalse(ports.report["launchEntered"])
                        self.assertFalse(ports.report["launchReturned"])
                        self.assertIsNone(ports.report["childExit"])

    def test_buyer_keeps_the_exit_observation_when_capture_close_fails(self):
        ports, commands, expected = dialogue(1)
        open_file = ports.open_file
        output = io.BytesIO()
        close = output.close

        def fail_close():
            close()
            raise OSError("declared capture close failure")

        def fresh(path):
            return output if path.name == "run.output.private.bin" else open_file(path)

        output.close = fail_close
        with patch.object(ports, "open_file", side_effect=fresh), self.assertRaises(OSError):
            ports.exchange(self.harness, commands, expected)
        self.assertTrue(output.closed)
        self.assertEqual(ports.open_fds, set())
        self.assertEqual(ports.report["status"], "UNKNOWN")
        self.assertTrue(ports.report["launchReturned"])
        self.assertEqual(ports.report["childExit"], 0)
        self.assertFalse(ports.report["childObservedLive"])

    def test_bounded_stage_keeps_diagnostics_after_partial_input_and_early_close(self):
        stage = runpy.run_path(str(HARNESS))["bounded_stage"]
        stages = (
            ("preflight", 0, ["node", "qualification/api-credit-linux-acceptance-preflight.mjs"]),
            ("preflight", 4, ["node", "qualification/api-credit-linux-acceptance-preflight.mjs"]),
            ("fixture-preflight", 4, ["node", "--no-experimental-sqlite",
                                     "qualification/api-credit-linux-acceptance-preflight.mjs", "--check-fixture-preflight"]),
            ("funding-spv-bundle-check", 4, ["node", "--no-experimental-sqlite",
                                             "qualification/funding-spv-local-observer-cli.mjs", "--check-bundle"]),
            ("handoff-refusal-ledger", 4, ["node", "qualification/api-credit-linux-ledger-probe.mjs", "--handoff-refusal"]),
        )
        for stage_name, exit_code, arguments in stages:
            with self.subTest(stage=stage_name, exit_code=exit_code):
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
                launch = Mock(return_value=child)
                with patch.dict(stage.__globals__, {
                    "subprocess": SimpleNamespace(Popen=launch, PIPE=None),
                    "selectors": SimpleNamespace(DefaultSelector=lambda: selector, EVENT_READ=EVENT_READ, EVENT_WRITE=EVENT_WRITE),
                    "os": SimpleNamespace(set_blocking=lambda *_: None, read=lambda fd, _: next(reads[fd]), write=write),
                    "time": SimpleNamespace(monotonic=lambda: 0),
                    "fresh_file": lambda path: capture_file(files, path.name),
                }), self.assertRaises(ValueError):
                    stage("node", Path("/repo"), Path("/out"), b"{}", 5, {}, stage_name)
                self.assertEqual(launch.call_args.args, (arguments,))
                self.assertEqual(write.call_count, 2)
                self.assertEqual(files[stage_name + ".stderr.private.bin"], diagnostic)
                report = json.loads(files[stage_name + ".process.private.json"])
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
        self.assertEqual(report.get("providerActivationMatchedBeforeHandoff", False), activate)

    def test_full_transcript_writes_the_unanswered_close_after_105_replies(self):
        self.check_completion(105, activate=True)

    def test_bound_requires_observer_preparation_before_activate_and_handoff(self):
        for ready in (True, False):
            ports, commands, expected = dialogue(4, activate=True)
            prepare = Mock()

            def prepare_observer():
                self.assertEqual(ports.steps[0], ("activate", b""))
                self.assertEqual(ports.activations, 0)
                prepare()
                if not ready:
                    raise ValueError("declared observation refusal")

            if ready:
                report = ports.exchange(self.harness, commands, expected,
                                        activate=True, prepare_observer=prepare_observer)
                self.assertTrue(report["providerObserverPreparedBeforeActivation"])
                self.assertTrue(report["providerActivationMatchedBeforeHandoff"])
                self.assertEqual(ports.activations, 1)
            else:
                with self.assertRaisesRegex(ValueError, "declared observation refusal"):
                    ports.exchange(self.harness, commands, expected,
                                   activate=True, prepare_observer=prepare_observer)
                self.assertNotIn("providerObserverPreparedBeforeActivation", ports.report)
                self.assertEqual(ports.report["commandsWritten"], 3)
                self.assertEqual(ports.activations, 0)
            prepare.assert_called_once()

    def test_observer_stage_requires_exact_receipt_and_only_public_selected_payload(self):
        stage = runpy.run_path(str(HARNESS))["prepare_provider_observer"]
        scope = stage.__globals__
        outdir = Path("/synthetic/out")
        data = {"providerProfile": b"profile", "providerActivation": b"activation",
                "observerPreparation": b"evidence", "credential": b"excluded"}
        marker = b'{"authority":"NONE","status":"RETAINED_OBSERVER_READY","version":1}\n'
        run, read = Mock(), Mock(return_value=marker)
        provider = object()
        with patch.dict(scope, {"bounded_stage": run, "checked": read}):
            stage("node", Path("/repo"), outdir, data, 5, {}, provider)
            self.assertEqual(json.loads(run.call_args.args[3]), {
                "providerProfile": "profile", "providerActivation": "activation", "observerPreparation": "evidence",
            })
            self.assertEqual(run.call_args.args[6], "observer-preparation")
            self.assertEqual(run.call_args.kwargs, {"peer": provider})
            read.assert_called_once_with(outdir / "observer-preparation.stdout.private.json", 4096, True)
            read.return_value = marker.replace(b"READY", b"PREPARED")
            with self.assertRaises(ValueError):
                stage("node", Path("/repo"), outdir, data, 5, {}, provider)
            tip = {"hash": "b" * 64, "height": 28}
            read.return_value = marker
            with self.assertRaises(ValueError):
                stage("node", Path("/repo"), outdir, data, 5, {}, provider, tip)
            read.return_value = scope["canonical_line"]({**json.loads(marker), "spvThresholdMatched": True})
            with self.assertRaises(ValueError):
                stage("node", Path("/repo"), outdir, data, 5, {}, provider, tip)
            read.return_value = scope["canonical_line"]({**json.loads(marker), "version": 2, "spvTipMatched": True})
            stage("node", Path("/repo"), outdir, data, 5, {}, provider, tip)
            self.assertEqual(json.loads(run.call_args.args[3])["spvVerificationTip"], tip)

    def test_one_reply_followed_by_close_can_finish(self):
        self.check_completion(1)

    def test_terminal_handoff_requires_the_selected_frame_and_close_unknown_exit(self):
        scope = self.harness.__globals__
        line = scope["canonical_line"]
        prefix = [line({"operation": "prepare"}), line({"operation": "commit"}), SUBMIT_COMMAND]
        binding = {"paymentHash": "a" * 64}
        original = dict(id="same-id", operation="handoff", input={"originalPayment": {"expectedPins": {"binding": binding}}})
        positive = [b"prepared\n", b"committed\n", b"bound\n", b"original-handoff\n"]
        pinned = [*prefix, line(original)]
        binding["paymentHash"] = "0" + "a" * 63
        expected_refusal = line(dict(version=1, id="same-id", operation="handoff", outcome="INPUT_REFUSED",
                                     result=dict(reason="PAYMENT_HASH_MISMATCH", authority="NONE", serviceDelivery="NOT_ESTABLISHED")))
        pins = {"command": scope["pin"](line(original)), "reply": scope["pin"](expected_refusal)}
        commands, expected = scope["handoff_refusal_plan"](pinned, positive, pins)
        self.assertEqual((commands, expected), ([*prefix, line(original)], [*positive[:3], expected_refusal]))
        self.assertIn(b'"paymentHash":"' + b"a" * 64 + b'"', pinned[3])
        with self.assertRaises(ValueError):
            scope["handoff_refusal_plan"](pinned, positive, {**pins, "reply": scope["pin"](b"generic failure")})

        window = dict(purchaseExpiresAtMs=6000, issuedAtSeconds=0, validUntilSeconds=6,
                      maximumFutureSkewSeconds=0, maximumInitialAgeSeconds=6)
        for case in ("complete", "missing refusal", "wrong correlation", "wrong exit", "wrong marker"):
            with self.subTest(case=case):
                steps = [("profile", PROFILE), ("credential", CREDENTIAL)]
                for command, reply in zip(commands, expected, strict=True):
                    steps.extend((("command", command[:3]), ("command", command[3:])))
                    if reply == expected_refusal and case == "missing refusal":
                        continue
                    if reply == expected_refusal and case == "wrong correlation":
                        reply = reply.replace(b"same-id", b"else-id")
                    steps.extend((("output", reply[:-1]), ("output", reply[-1:])))
                marker = CLOSED if case == "wrong marker" else b"API_CREDIT_OPERATOR_CLOSE_UNKNOWN\n"
                ports = Transcript(steps + closed_streams(marker), exit_code=0 if case == "wrong exit" else 4)
                config = dict(phase=scope["HANDOFF_REFUSAL_PHASE"], activate=True, funding_window=window)
                if case == "complete":
                    report = ports.exchange(self.harness, commands, expected, **config)
                    self.assertEqual(report["status"], scope["HANDOFF_REFUSAL_STATUS"])
                    self.assertEqual(report["commandsWritten"], 4)
                    self.assertEqual(report["repliesMatched"], 4)
                    self.assertEqual(report["childExit"], 4)
                else:
                    with self.assertRaises(ValueError):
                        ports.exchange(self.harness, commands, expected, **config)
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                self.assertEqual(ports.activations, 0)

    def test_funding_ack_loss_requires_silent_submit_and_known_buyer_stop(self):
        scope = self.harness.__globals__
        line = scope["canonical_line"]
        payment_hash = "a" * 64
        submit = line(dict(version=1, id="submit", operation="submitFunding",
                           input=dict(expectedPins=dict(binding=dict(paymentHash=payment_hash)))))
        prefix = [line({"operation": "prepare"}), line({"operation": "commit"}), submit]
        positive = [b"prepared\n", b"committed\n", b"bound\n"]
        unknown = line(dict(version=1, id="submit", operation="submitFunding", outcome="CALLBACK_RETURNED",
                            result=dict(phase="SUBMISSION_OUTCOME_UNKNOWN", fundingIntakeStatus="OUTCOME_UNKNOWN",
                                        transactionHash=payment_hash, chainPublication="NOT_ESTABLISHED",
                                        inclusion="NOT_ESTABLISHED", grant="NOT_ESTABLISHED",
                                        serviceDelivery="NOT_ESTABLISHED", authority="NONE")))
        pins = scope["funding_ack_loss_transcript_pins"](prefix, positive[:2])
        commands, expected = scope["funding_ack_loss_plan"]([*prefix, CLOSE_COMMAND], positive, pins)
        self.assertEqual((commands, expected), (prefix, positive[:2]))
        window = dict(purchaseExpiresAtMs=6000, issuedAtSeconds=0, validUntilSeconds=6,
                      maximumFutureSkewSeconds=0, maximumInitialAgeSeconds=6)
        config = dict(phase=scope["FUNDING_ACK_LOSS_PHASE"], activate=True, funding_window=window,
                      funding_ack_loss_pins=pins)
        for variant in ("complete", "missing commit reply", "unknown reply", "bound reply",
                        "unexpected stdout", "wrong exit", "wrong marker"):
            with self.subTest(variant=variant):
                steps = [("profile", PROFILE), ("credential", CREDENTIAL), ("command", commands[0]),
                         ("output", expected[0]), ("command", commands[1])]
                if variant != "missing commit reply":
                    steps.extend((("output", expected[1]), ("command", submit[:3]), ("command", submit[3:])))
                if variant in ("unknown reply", "bound reply"):
                    steps.append(("output", unknown if variant == "unknown reply" else positive[2]))
                if variant == "unexpected stdout":
                    steps.append(("stdout", b"unexpected\n"))
                marker = CLOSED if variant == "wrong marker" else scope["CLOSE_UNKNOWN_MARKER"]
                ports = Transcript(steps + closed_streams(marker), exit_code=0 if variant == "wrong exit" else 4)
                if variant == "complete":
                    report = ports.exchange(self.harness, commands, expected, **config)
                    self.assertEqual(report["status"], scope["FUNDING_ACK_LOSS_BUYER_STATUS"])
                    self.assertEqual(report["fundingAckLossTranscriptPins"], pins)
                    self.assertEqual(report["fundingSubmitBytesWritten"], len(submit))
                    self.assertEqual((report["commandsWritten"], report["repliesMatched"], report["childExit"]), (3, 2, 4))
                    self.assertTrue(report["outputEOF"])
                else:
                    with self.assertRaises(ValueError):
                        ports.exchange(self.harness, commands, expected, **config)
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                self.assertEqual(ports.activations, 0)
        wrong_marker_pins = {**pins, "marker": scope["pin"](CLOSED)}
        for changed, selected_pins in (([*commands, CLOSE_COMMAND], pins), (commands, wrong_marker_pins)):
            ports = Transcript([])
            with self.assertRaises(ValueError):
                ports.exchange(self.harness, changed, expected, **{**config, "funding_ack_loss_pins": selected_pins})
            self.assertEqual(ports.files_created, 0)

    def test_service_commit_loss_stops_after_the_first_service_frame_and_exact_buyer_exit(self):
        scope = self.harness.__globals__
        line = scope["canonical_line"]
        commands = [line({"operation": op}) for op in ("prepare", "commit", "submitFunding", "handoff", "submitService")]
        replies = [b"prepared\n", b"committed\n", b"bound\n", b"handed off\n"]
        pins = scope["loss_transcript_pins"](commands, replies, scope["FIRST_SERVICE_REPLY"])
        self.assertEqual(scope["service_commit_loss_plan"](commands + [CLOSE_COMMAND], replies + [b"service\n"], pins),
                         (commands, replies))
        window = dict(purchaseExpiresAtMs=6000, issuedAtSeconds=0, validUntilSeconds=6,
                      maximumFutureSkewSeconds=0, maximumInitialAgeSeconds=6)
        for variant in ("complete", "unexpected reply", "wrong exit", "wrong marker"):
            with self.subTest(variant=variant):
                steps = [("profile", PROFILE), ("credential", CREDENTIAL)]
                for index, reply in enumerate(replies):
                    steps.extend((("command", commands[index]), ("output", reply)))
                    if index == scope["FUNDING_SUBMIT_COMMAND"]:
                        steps.append(("activate", b""))
                steps.extend((("command", commands[-1][:3]), ("command", commands[-1][3:])))
                if variant == "unexpected reply":
                    steps.append(("output", b"unwanted success\n"))
                marker = CLOSED if variant == "wrong marker" else scope["CLOSE_UNKNOWN_MARKER"]
                ports = Transcript(steps + closed_streams(marker), exit_code=0 if variant == "wrong exit" else 4)
                prepare = Mock(side_effect=lambda: self.assertEqual(ports.activations, 0))
                config = dict(phase=scope["SERVICE_COMMIT_LOSS_PHASE"], activate=True, prepare_observer=prepare,
                              funding_window=window, service_commit_loss_pins=pins)
                if variant == "complete":
                    report = ports.exchange(self.harness, commands, replies, **config)
                    self.assertEqual(report["status"], scope["SERVICE_COMMIT_LOSS_BUYER_STATUS"])
                    self.assertEqual(report["serviceCommitLossTranscriptPins"], pins)
                    self.assertEqual(report["serviceSubmitBytesWritten"], len(commands[-1]))
                    self.assertEqual((report["commandsWritten"], report["repliesMatched"], report["childExit"]), (5, 4, 4))
                    self.assertTrue(report["providerObserverPreparedBeforeActivation"])
                    self.assertTrue(report["providerActivationMatchedBeforeHandoff"])
                else:
                    with self.assertRaises(ValueError):
                        ports.exchange(self.harness, commands, replies, **config)
                    self.assertEqual(ports.report["status"], "UNKNOWN")
                prepare.assert_called_once()
                self.assertEqual(ports.activations, 1)

        for changed, selected_pins, prepare in (
                (commands + [CLOSE_COMMAND], pins, Mock()),
                (commands, {**pins, "submitCommand": scope["pin"](b"foreign")}, Mock()),
                (commands, pins, None),
        ):
            ports = Transcript([])
            with self.assertRaises(ValueError):
                ports.exchange(self.harness, changed, replies, phase=scope["SERVICE_COMMIT_LOSS_PHASE"], activate=True,
                               prepare_observer=prepare, funding_window=window, service_commit_loss_pins=selected_pins)
            self.assertEqual(ports.files_created, 0)

    def test_provider_requires_the_selected_activation_history_before_close(self):
        scope = self.harness.__globals__
        for activated in (False, True):
            provider = scope["ProviderProcess"]("node", Path("/repo"), Path("/out"),
                                               {"closeCommand": b"close\n", "closeReply": b"closed\n"}, 100, float("inf"), {})
            provider.require_running = Mock()
            provider.report.update(startupMatched=True, activationEntered=activated, activationMatched=activated,
                                   repliesMatched=1 + int(activated), commandsWritten=int(activated))
            provider.control_fd = 11
            provider.child = SimpleNamespace(wait=Mock(return_value=0))

            def observe(closing):
                self.assertTrue(closing)
                self.assertEqual(provider.waiting, b"closed\n")
                self.assertEqual(provider.writers[11]["data"], b"close\n")
                provider.report["repliesMatched"] += 1
                provider.report["commandsWritten"] += 1
                provider.errors = b"ISSUED_PROVIDER_CLOSED\n"

            provider.observe = Mock(side_effect=observe)
            with self.assertRaises(ValueError):
                provider.close(activated=not activated)
            provider.observe.assert_not_called()
            provider.close(activated=activated)
            provider.observe.assert_called_once_with(True)
            self.assertEqual(provider.report["status"], "PROVIDER_PROCESS_PROTOCOL_PASS")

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
                    steps.append(("activate", b""))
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


    def test_reviewed_sources_include_the_runner_and_dependencies_outside_both_catalogs(self):
        scope = runpy.run_path(str(HARNESS))
        names = [scope[key] for key in (
            "ENTRY", "PROVIDER_ENTRY", "ACCEPTANCE_ENTRY", "PREFLIGHT", "CONTRACT", "LEDGER_CONTRACT",
            "BUDGET_CONTRACT", "SIGNER_CONTRACT", "LEDGER_PROBE", "PROVIDER_CONTRACT", "NEGATIVE_CONTRACT",
            "NEGATIVE_REPLY", "NEGATIVE_PROBE", "OFFER_REFUSAL_CONTRACT", "OBSERVER_PREPARATION", "OBSERVATION_PRODUCER",
            "FUNDING_ACK_LOSS_GATE", "FUNDING_ACK_LOSS_DOWNSTREAM", "FUNDING_ACK_LOSS_PROVIDER_ENTRY",
            "LOSS_RESPONSE_ADAPTER", "SERVICE_COMMIT_LOSS_DOWNSTREAM",
        )]
        names.extend(f"src/{owner}-native-package-admission.js" for owner in ("api-credit", "issued-provider"))
        supplements = ["src/api-credit-module-source-guard.js", "src/api-credit-service-command.js", "package-lock.json"]
        names.extend(supplements)
        sources = {name: name.encode() for name in names}
        package_path = "node_modules/example/package.json"
        sources[package_path] = b'{"name":"example"}'
        read_counts = {}
        for catalog, admission in scope["NATIVE_CATALOG_ADMISSION"].items():
            rows = [{"path": name, **scope["pin"](sources[name])} for name in (scope["ENTRY"], package_path)]
            sources[catalog] = json.dumps({"version": 1, "rows": rows}).encode()
            sources[admission] = catalog_admission_source(catalog, scope["pin"](sources[catalog]))
        pins = [{"path": name, **scope["pin"](contents)} for name, contents in sources.items()]

        def read_source(path, cap):
            name = str(path.relative_to("/repo"))
            read_counts[name] = read_counts.get(name, 0) + 1
            if name.endswith("-module-catalog.json"):
                self.assertEqual(cap, 262144)
            return sources[name]

        with patch.dict(scope["verify_sources"].__globals__, {"checked": read_source}), \
                patch.object(Path, "lstat", side_effect=FileNotFoundError) as lookup:
            scope["verify_sources"](Path("/repo"), pins)
            self.assertEqual(read_counts, dict.fromkeys(sources, 1))
            read_counts.clear()
            lookup.reset_mock()
            scope["verify_sources"](Path("/repo"), pins, check_packages=False)
            self.assertEqual(read_counts, dict.fromkeys(set(sources) - {package_path}, 1))
            self.assertEqual(lookup.call_count, 2)
            for missing in (scope["ACCEPTANCE_ENTRY"], scope["FUNDING_ACK_LOSS_GATE"],
                            scope["FUNDING_ACK_LOSS_DOWNSTREAM"], scope["FUNDING_ACK_LOSS_PROVIDER_ENTRY"],
                            scope["LOSS_RESPONSE_ADAPTER"], scope["SERVICE_COMMIT_LOSS_DOWNSTREAM"],
                            *supplements, package_path):
                with self.subTest(missing=missing), self.assertRaises(ValueError):
                    scope["verify_sources"](Path("/repo"), [row for row in pins if row["path"] != missing])
            sources[package_path] += b" "
            with self.assertRaises(ValueError):
                scope["verify_sources"](Path("/repo"), pins)
            scope["verify_sources"](Path("/repo"), pins, check_packages=False)

    def test_package_scope_is_selected_per_runtime_even_when_the_other_catalog_lists_it(self):
        scope = runpy.run_path(str(HARNESS))
        package = "node_modules/example/package.json"
        app = "src/entry.js"
        catalogs = {
            "buyer": {"rows": [{"path": name} for name in (app, "package.json", "src/package.json", package)]},
            "provider": {"rows": [{"path": name} for name in (app, "package.json", package)]},
        }
        self.assertEqual(scope["unlisted_catalog_package_scopes"](catalogs),
                         ["node_modules/package.json", "src/package.json"])

    def test_emitted_pins_match_the_launch_selection_and_refuse_catalog_drift(self):
        scope = runpy.run_path(str(HARNESS))
        repo = Path("/declared-repo")
        revision = "a" * 40
        required = scope["ACCEPTANCE_SOURCE_PINS"]
        spv = scope["FUNDING_SPV_SOURCE_PINS"]
        catalog_paths = scope["CATALOG_PATHS"]
        entry = scope["ENTRY"]
        package = "node_modules/example/package.json"
        sources = {name: name.encode() for name in required | spv | {package}}
        catalog_rows = [{"path": name, **scope["pin"](sources[name])} for name in (entry, package)]
        for catalog, admission in scope["NATIVE_CATALOG_ADMISSION"].items():
            sources[catalog] = scope["canonical_line"]({"version": 1, "rows": catalog_rows})
            sources[admission] = catalog_admission_source(catalog, scope["pin"](sources[catalog]))

        def read_commit(selected_repo, selected_revision, paths):
            self.assertEqual((selected_repo, selected_revision), (repo, revision))
            self.assertNotIn(package, paths)
            return ({name: scope["pin"](sources[name]) for name in paths},
                    {name: json.loads(sources[name]) for name in paths if name in catalog_paths},
                    {name: sources[name] for name in paths if name in scope["ADMISSION_PATHS"]})

        committed_scope = None
        staged_scope = None

        def git(selected_repo, args):
            self.assertEqual(selected_repo, repo)
            if args[0] == "rev-parse":
                return (revision + "\n").encode()
            self.assertEqual(args[:6], ["ls-tree", "-z", "--full-tree", revision, "--", "node_modules/package.json"])
            self.assertEqual(args[6:], ["package.json", "src/package.json"])
            return (committed_scope + "\0").encode() if committed_scope in args[5:] else b""

        def lstat(path):
            if str(path.relative_to(repo)) == staged_scope:
                return SimpleNamespace(st_mode=stat.S_IFLNK | 0o777)
            raise FileNotFoundError

        with patch.dict(scope["emit_source_pins"].__globals__, {
            "git_bytes": git,
            "committed_sources": read_commit,
            "checked": lambda path, cap: sources[str(path.relative_to(repo))],
        }), patch.object(Path, "lstat", autospec=True, side_effect=lstat):
            for version, extras in (("9", frozenset()), ("10", spv)):
                rows = scope["emit_source_pins"](repo, version, revision)
                self.assertEqual([row["path"] for row in rows], sorted(required | extras | {package}))
                scope["verify_sources"](repo, rows, extras)
            committed_scope = "src/package.json"
            with self.assertRaises(ValueError):
                scope["emit_source_pins"](repo, "10", revision)
            committed_scope = None
            staged_scope = "node_modules/package.json"
            scope["emit_source_pins"](repo, "10", revision)
            with self.assertRaises(ValueError):
                scope["verify_sources"](repo, rows, spv)
            staged_scope = None
            buyer_catalog = catalog_paths[0]
            buyer_admission = scope["NATIVE_CATALOG_ADMISSION"][buyer_catalog]
            original_catalog, original_admission = sources[buyer_catalog], sources[buyer_admission]
            extra_scope = "node_modules/package.json"
            sources[buyer_catalog] = scope["canonical_line"]({
                "version": 1, "rows": [*catalog_rows, {"path": extra_scope, **scope["pin"](b"{}")}],
            })
            sources[buyer_admission] = catalog_admission_source(buyer_catalog, scope["pin"](sources[buyer_catalog]))
            with self.assertRaises(ValueError):
                scope["emit_source_pins"](repo, "10", revision)
            sources[buyer_catalog], sources[buyer_admission] = original_catalog, original_admission
            for catalog, admission in scope["NATIVE_CATALOG_ADMISSION"].items():
                valid = sources[admission]
                selected = scope["pin"](sources[catalog])
                other_catalog = next(name for name in catalog_paths if name != catalog)
                for invalid in (
                    catalog_admission_source(catalog, {**selected, "sha256": "f" * 64}),
                    catalog_admission_source(catalog, {**selected, "bytes": selected["bytes"] + 1}),
                    catalog_admission_source(other_catalog, selected),
                    valid + valid,
                ):
                    with self.subTest(admission=admission, declaration=invalid):
                        sources[admission] = invalid
                        rows = [{"path": name, **scope["pin"](value)} for name, value in sources.items()]
                        with self.assertRaises(ValueError):
                            scope["emit_source_pins"](repo, "10", revision)
                        with self.assertRaises(ValueError):
                            scope["verify_sources"](repo, rows, spv)
                sources[admission] = valid
            sources[entry] += b" "
            with self.assertRaises(ValueError):
                scope["emit_source_pins"](repo, "10", revision)

    def test_installation_check_shares_the_launch_pins_and_returns_before_fixture_or_process_access(self):
        scope = runpy.run_path(str(HARNESS))
        scratch = Path("/synthetic")
        manifest_path = scratch / "manifest.private.json"
        repo = HARNESS.resolve().parents[1]
        binary = Path("/declared/bin/node")
        runtime_pin = scope["pin"](b"declared runtime bytes")
        rows = [
            {"path": name, **scope["pin"](name.encode())}
            for name in ("src/entry.js", "node_modules/example/package.json")
        ]
        manifest = dict(version=10, repository=str(repo), node=dict(runtime_pin, path=str(binary)),
                        bootstrapMs=1000, totalMs=120000, sourcePins=rows, fixturePins={})
        verify = Mock()
        report = Mock()
        manifest_bytes = json.dumps(manifest, indent=2).encode()
        checked = Mock(return_value=manifest_bytes)
        launch = Mock(side_effect=AssertionError("a read-only check cannot enter a process"))
        ports = {
            "sys": SimpleNamespace(platform="darwin", argv=["runner", "--check-installation", str(manifest_path)]),
            "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(scratch)}, getuid=lambda: 123),
            "checked": checked, "binary_pin": Mock(return_value=runtime_pin), "verify_sources": verify,
            "print": report, "subprocess": SimpleNamespace(Popen=launch),
        }
        with patch.dict(scope["main"].__globals__, ports), \
                patch.object(Path, "is_dir", return_value=True), \
                patch.object(Path, "stat", return_value=SimpleNamespace(st_uid=123, st_mode=0o700)), \
                patch.object(Path, "mkdir", side_effect=AssertionError("installation check writes no files")):
            scope["main"]()
            checked.assert_called_once_with(manifest_path, 262144, True)
            ports["binary_pin"].assert_called_once_with(binary)
            verify.assert_called_once_with(repo, rows, scope["FUNDING_SPV_SOURCE_PINS"], check_packages=True)
            launch.assert_not_called()
            self.assertEqual(json.loads(report.call_args.args[0]), {
                "version": 2, "status": "PINNED_INSTALLATION_INPUTS_MATCH",
                "manifestPin": scope["pin"](manifest_bytes),
                "sourcePinsSha256": scope["pin"](scope["canonical_line"](list(reversed(rows))))["sha256"],
                "checkedFiles": 2, "checkedPackageFiles": 1, "runtimeBinaryPin": runtime_pin,
                "installedNamespace": "NOT_ESTABLISHED", "applicationProgramsExecuted": 0, "authority": "NONE",
            })
            report.reset_mock()
            verify.reset_mock()
            ports["binary_pin"].return_value = scope["pin"](b"different runtime bytes")
            with self.assertRaises(ValueError):
                scope["main"]()
            verify.assert_not_called()
            report.assert_not_called()
            launch.assert_not_called()

    def test_fixture_check_matches_pinned_bytes_without_accessing_credentials_runtime_or_outputs(self):
        scope = runpy.run_path(str(HARNESS))["main"].__globals__
        scratch = Path("/synthetic")
        manifest_path = scratch / "manifest.private.json"
        for version in (9, 10):
            files, manifest = pinned_fixture_inputs(scope, version)
            manifest_pin = scope["pin"](scope["canonical_line"](manifest))
            read = Mock(side_effect=lambda path, cap, private: files[path.name])
            report = Mock()
            path_check = Mock()
            runtime = Mock(side_effect=AssertionError("fixture check evaluated the runtime"))
            launch = Mock(side_effect=AssertionError("fixture check entered a process"))
            ports = {
                "sys": SimpleNamespace(platform="darwin", argv=["runner", "--check-fixture-inputs", str(manifest_path)]),
                "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(scratch)}),
                "read_manifest": Mock(return_value=(manifest, manifest_pin)), "read_installation": runtime,
                "checked": read, "fixture_paths": path_check, "print": report,
                "subprocess": SimpleNamespace(Popen=launch),
            }
            with self.subTest(version=version), patch.dict(scope, ports), \
                    patch.object(Path, "mkdir", side_effect=AssertionError("fixture check created a directory")):
                scope["main"]()
            self.assertEqual({call.args[0] for call in read.call_args_list}, {scratch / name for name in files})
            self.assertEqual(read.call_count, len(files))
            self.assertTrue(all(call.args[2] is True for call in read.call_args_list))
            self.assertEqual(path_check.call_args.args[0], scratch)
            runtime.assert_not_called()
            launch.assert_not_called()
            declared = {name: value for name, value in manifest["fixturePins"].items() if name not in ("credential", "providerTls")}
            self.assertEqual(json.loads(report.call_args.args[0]), {
                "version": 2, "manifestVersion": version, "status": "PINNED_FIXTURE_INPUTS_MATCH",
                "manifestPin": manifest_pin,
                "fixturePinsSha256": scope["pin"](scope["canonical_line"](declared))["sha256"],
                "fundingSpvProjection": "MATCHED" if version == 10 else "NOT_SELECTED",
                "checkedFixtureFiles": len(files), "credentialOpened": False, "tlsMaterialOpened": False,
                "applicationProgramsExecuted": 0, "productAcceptance": "NOT_ESTABLISHED", "authority": "NONE",
            })

    def test_fixture_preflight_runs_the_same_public_protocol_checks_without_installation(self):
        scope = runpy.run_path(str(HARNESS))["main"].__globals__
        scratch, repo, node = Path("/synthetic"), Path("/repo"), Path("/runtime/node")
        outdir = scratch / "linux-cli-fixture-preflight"
        mode, stage_name = scope["FIXTURE_PREFLIGHT_MODE"], scope["FIXTURE_PREFLIGHT_STAGE"]
        line, pin = scope["canonical_line"], scope["pin"]
        template = scope["EXECUTION_RECEIPT_TEMPLATE"]
        activated = line({"result": {"grantId": "declared grant"}})
        plan = {"activationReply": activated}
        purchase = {"terms": {"expiresAt": 1000}}
        run = {"purchaseExpectationJson": line(purchase).decode(),
               "configuration": {"fundingOptions": {"deadlineMs": 50}}}
        data = dict(commands=b"command\n" * 106,
                    runReplies=b"reply\n" * 4 + (template + b" " + template + b"\n") * 101,
                    recoveryReply=template + b" " + template + b"\n",
                    observerPreparation=b"{}", runProfile=line(run),
                    providerProfile=line({"serviceStore": {"maxStateBytes": 1024}}))
        manifest_pin, runtime_pin = pin(b"manifest bytes"), pin(b"runtime bytes")
        source_pins = [{"path": "src/example.js", **pin(b"source bytes")},
                       {"path": "node_modules/example/index.js", **pin(b"uninstalled bytes")}]
        for version, spv in ((9, None), (10, {"observer_steps": [{"declared": "page"}]})):
            manifest = dict(version=version, totalMs=1000, sourcePins=source_pins)
            summary = dict(status="PREFLIGHT_PASS", version=7, commandFrames=106, runReplyFrames=105,
                           handoffPaymentPinCheck="EXACT_ACCEPTED_CHANGED_REFUSED_DATA",
                           serviceProofsVerified=100, distinctRequests=100, originalGrantQueryProofVerified=True,
                           minimumProviderStateBytes=512, receiptCodesDeferred=True,
                           observerPreparationPin=pin(data["observerPreparation"]), observerRecordIdentityMatched=True,
                           observerCandidateMatched=spv is not None,
                           inputPins={name: pin(value) for name, value in data.items() if name != "observerPreparation"},
                           providerReplyPins={"activationReply": pin(activated)}, predictedGrantId="declared grant",
                           fundingWindow={"purchaseExpiresAtMs": 1000, "issuedAtSeconds": 0, "validUntilSeconds": 10,
                                          "maximumFutureSkewSeconds": 1, "maximumInitialAgeSeconds": 4})
            for valid in (True, False):
                with self.subTest(version=version, valid=valid):
                    raw = line(summary if valid else {**summary, "observerPreparationPin": pin(b"foreign")})
                    stage, save, report = Mock(), Mock(), Mock()
                    ports = {
                        "sys": SimpleNamespace(platform="darwin", argv=["runner", mode, str(scratch / "manifest")]),
                        "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(scratch)}),
                        "time": SimpleNamespace(monotonic=lambda: 0),
                        "read_manifest": Mock(return_value=(manifest, manifest_pin)),
                        "read_installation": Mock(return_value=(repo, node, runtime_pin)),
                        "read_fixture_inputs": Mock(return_value=(data, spv)),
                        "execute_candidate": Mock(side_effect=AssertionError("application entered")),
                        "checked_file_stat": Mock(side_effect=AssertionError("secret metadata read")),
                        "bounded_stage": stage, "save": save, "checked": Mock(return_value=raw),
                        "print": report, "provider_plan": Mock(return_value=plan),
                    }
                    with patch.dict(scope, ports), patch.object(Path, "mkdir") as mkdir:
                        if valid:
                            scope["main"]()
                            receipt = json.loads(report.call_args.args[0])
                            self.assertEqual(receipt["status"], "PINNED_FIXTURE_PREFLIGHT_PASS")
                            self.assertEqual(receipt["preflightPin"], pin(raw))
                            self.assertEqual(receipt["inputSelection"], save.call_args.args[1])
                            self.assertEqual(receipt["serviceProofsVerified"], 100)
                            self.assertEqual(receipt["fundingSpvProjection"], "NOT_SELECTED" if spv is None else "MATCHED")
                            self.assertFalse(receipt["credentialOpened"] or receipt["tlsMaterialOpened"])
                            self.assertEqual(receipt["applicationProgramsExecuted"], 0)
                            self.assertEqual(receipt["installedPackageFilesRead"], 0)
                        else:
                            with self.assertRaises(ValueError):
                                scope["main"]()
                            report.assert_not_called()
                        mkdir.assert_called_once_with(mode=0o700)
                        ports["read_installation"].assert_called_once_with(manifest, check_packages=False)
                        ports["execute_candidate"].assert_not_called()
                        ports["checked_file_stat"].assert_not_called()
                        ports["checked"].assert_called_once_with(outdir / (stage_name + ".stdout.private.json"), 8192, True)
                        self.assertEqual(stage.call_args.args[-1], stage_name)
                        payload = {name: value.decode() for name, value in data.items()}
                        if spv is not None:
                            payload["observerSteps"] = spv["observer_steps"]
                        self.assertEqual(json.loads(stage.call_args.args[3]), payload)

    def test_native_entry_refuses_unusable_spv_before_creating_evidence_or_entering_any_process(self):
        scope = runpy.run_path(str(HARNESS))["main"].__globals__
        scratch = Path("/synthetic")
        for defect in ("pin drift", "unrelated original", "unreachable budget"):
            files, manifest = pinned_fixture_inputs(scope, 10)
            spv = json.loads(files["funding-spv.json"])
            if defect == "unreachable budget":
                spv["configuration"]["childTimeoutMs"] = 60000
            else:
                spv["selection"]["commitmentMomentumHeight"] -= 1
            files["funding-spv.json"] = json.dumps(spv).encode()
            if defect != "pin drift":
                manifest["fixturePins"]["fundingSpv"] = scope["pin"](files["funding-spv.json"])
            preflight = Mock(side_effect=AssertionError("entered preflight with an unusable fixture"))
            ports = {
                "sys": SimpleNamespace(platform="linux", argv=["runner", "--execute-candidate", str(scratch / "manifest")]),
                "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(scratch)}),
                "read_manifest": Mock(return_value=(manifest, {})),
                "read_installation": Mock(return_value=(Path("/repo"), Path("/node"), {})),
                "checked": lambda path, cap, private: files[path.name], "fixture_paths": Mock(),
                "bounded_stage": preflight,
            }
            with self.subTest(defect=defect), patch.dict(scope, ports), \
                    patch.object(Path, "mkdir", side_effect=AssertionError("created premature evidence output")):
                with self.assertRaises(ValueError):
                    scope["main"]()
                preflight.assert_not_called()

    def test_manifest_bundle_check_uses_the_selected_original_and_requires_its_exact_receipt(self):
        scope = runpy.run_path(str(HARNESS))["main"].__globals__
        scratch = Path("/synthetic")
        repo, node = Path("/repo"), Path("/runtime/node")
        outdir = scratch / "linux-cli-spv-bundle-check"
        manifest_path = scratch / "manifest.private.json"
        files, manifest = pinned_fixture_inputs(scope, 10)
        manifest_pin = scope["pin"](scope["canonical_line"](manifest))
        runtime_pin = scope["pin"](b"runtime")
        original, fixture, _observer = funding_spv_fixture()
        evidence = Mock()
        report = Mock()
        stage = Mock()
        verify = Mock()
        bound = True

        def read(path, cap, private):
            if path.parent == scratch:
                return files[path.name]
            self.assertEqual((path, cap, private), (outdir / "funding-spv-bundle-check.stdout.private.json", 1024, True))
            input_sha = scope["pin"](stage.call_args.args[3])["sha256"] if bound else "0" * 64
            return (json.dumps(dict(version=1, status="PINNED_LOCAL_BUNDLE_INPUTS_MATCH", checkedFiles=9,
                                    nativeExecutions=0, authority="NONE", inputSha256=input_sha),
                               separators=(",", ":")) + "\n").encode()

        ports = {
            "sys": SimpleNamespace(platform="darwin", argv=["runner", "--check-funding-spv-bundle", str(manifest_path)]),
            "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(scratch)}),
            "time": SimpleNamespace(monotonic=lambda: 0), "read_manifest": Mock(return_value=(manifest, manifest_pin)),
            "read_installation": Mock(return_value=(repo, node, runtime_pin)), "checked": read,
            "fixture_paths": Mock(), "verify_sources": verify, "binary_pin": Mock(return_value=runtime_pin),
            "bounded_stage": stage, "save": evidence, "print": report,
            "execute_candidate": Mock(side_effect=AssertionError("bundle check entered the candidate")),
        }
        with patch.dict(scope, ports), patch.object(Path, "mkdir") as mkdir:
            scope["main"]()
            mkdir.assert_called_once_with(mode=0o700)
            verify.assert_called_once_with(repo, manifest["sourcePins"], scope["FUNDING_SPV_SOURCE_PINS"])
            stage.assert_called_once()
            payload = stage.call_args.args[3]
            self.assertEqual(json.loads(payload), {"input": {**original, "selection": fixture["selection"]},
                                                   "configuration": fixture["configuration"], "maximumOpenMs": 120000,
                                                   "commitmentMomentumHash": f'{fixture["selection"]["commitmentMomentumHeight"]:064x}'})
            self.assertEqual(stage.call_args.args[:3], (node, repo, outdir))
            self.assertEqual(stage.call_args.args[-1], "funding-spv-bundle-check")
            receipt = json.loads(report.call_args.args[0])
            self.assertEqual(receipt["inputSelection"]["manifestPin"], manifest_pin)
            evidence.assert_called_once_with(outdir / "inputs.private.json", receipt["inputSelection"])
            self.assertEqual(receipt["inputPin"], scope["pin"](payload))
            self.assertEqual(receipt["selectionPin"], manifest["fixturePins"]["fundingSpv"])
            self.assertEqual(receipt["bundleCheckProcesses"], 1)
            self.assertEqual(receipt["applicationProgramsExecuted"], 0)
            self.assertEqual(receipt["nativeExecutions"], 0)
            self.assertEqual(receipt["productAcceptance"], "NOT_ESTABLISHED")

            bound = False
            report.reset_mock()
            with self.assertRaises(ValueError):
                scope["main"]()
            report.assert_not_called()

            manifest["version"] = 9
            stage.reset_mock()
            mkdir.reset_mock()
            with self.assertRaises(ValueError):
                scope["main"]()
            stage.assert_not_called()
            mkdir.assert_not_called()

    def test_attempt_persists_its_exact_input_selection_before_preflight(self):
        scope = runpy.run_path(str(HARNESS))["main"].__globals__
        scratch = Path("/synthetic")
        manifest_path = scratch / "manifest"
        source_rows = [{"path": path, **scope["pin"](path.encode())} for path in ("z.js", "a.js")]
        pins = {"credential": {"bytes": 32}, "providerTls": {"bytes": 64}}
        manifest = {"version": 10, "totalMs": 120000, "sourcePins": source_rows, "fixturePins": pins}
        manifest_pin = scope["pin"](json.dumps(manifest, indent=2).encode())
        runtime_pin = scope["pin"](b"declared runtime bytes")
        expected = {"version": 1, "manifestVersion": 10, "manifestPin": manifest_pin,
                    "sourcePinsSha256": scope["pin"](scope["canonical_line"](list(reversed(source_rows))))["sha256"],
                    "runtimeBinaryPin": runtime_pin}
        save = Mock()
        evidence_path = scratch / "linux-cli-acceptance" / "inputs.private.json"
        attempt_path = evidence_path.with_name("attempt.private.json")
        evidence = {}
        reserve = Mock(side_effect=lambda path: capture_file(evidence, path))
        terminal_marker = Mock()
        observer_steps = [{"expectedRevision": 0, "declaredProjection": True}]

        def preflight(*args):
            self.assertEqual(args[-1], "preflight")
            save.assert_called_once_with(evidence_path, expected)
            reserve.assert_called_once_with(attempt_path)
            self.assertEqual(json.loads(args[3]), {"commands": "declared fixture", "observerSteps": observer_steps})
            raise RuntimeError("simulated preflight refusal")

        ports = {
            "sys": SimpleNamespace(platform="linux", argv=["runner", "--execute-candidate", str(manifest_path)]),
            "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(scratch)}),
            "read_manifest": Mock(return_value=(manifest, manifest_pin)),
            "read_installation": Mock(return_value=(Path("/repo"), Path("/runtime/node"), runtime_pin)),
            "read_fixture_inputs": Mock(return_value=(
                {"commands": b"declared fixture"}, {"observer_steps": observer_steps},
            )),
            "checked_file_stat": lambda path, cap, private: SimpleNamespace(
                st_size=32 if path.name == "credential.bin" else 64),
            "save": save, "fresh_file": reserve, "print": terminal_marker,
            "bounded_stage": Mock(side_effect=preflight),
        }
        with patch.dict(scope, ports), patch.object(Path, "mkdir"):
            with self.assertRaisesRegex(RuntimeError, "simulated preflight refusal"):
                scope["main"]()
            ports["bounded_stage"].assert_called_once()
            self.assertEqual(json.loads(evidence[attempt_path]), {
                "version": 1, "status": "UNKNOWN", "stage": "preflight", "inputSelection": expected,
            })
            terminal_marker.assert_not_called()
            ports["bounded_stage"].reset_mock()

            reserve.side_effect = FileExistsError
            with self.assertRaises(FileExistsError):
                scope["main"]()
            ports["bounded_stage"].assert_not_called()

            reserve.reset_mock()
            save.side_effect = FileExistsError
            with self.assertRaises(FileExistsError):
                scope["main"]()
            reserve.assert_not_called()
            ports["bounded_stage"].assert_not_called()

    def test_native_preflight_requires_both_secret_files_without_opening_them(self):
        scope = runpy.run_path(str(HARNESS))["execute_candidate"].__globals__
        scratch = Path("/synthetic")
        pins = {"credential": {"bytes": 32}, "providerTls": {"bytes": 64}}
        cases = (
            ("credential", None),
            ("credential", {"st_size": 31}),
            ("providerTls", {"st_mode": stat.S_IFREG | 0o644}),
            ("providerTls", {"st_uid": os.getuid() + 1}),
            ("providerTls", {"st_mode": stat.S_IFLNK | 0o777}),
            ("providerTls", {"st_nlink": 2}),
            ("providerTls", {"st_mode": stat.S_IFDIR | 0o700}),
            (None, {}),
        )
        for name, changes in cases:
            with self.subTest(name=name, changes=changes):
                metadata = {
                    scratch / scope["FILES"][key]: SimpleNamespace(
                        st_mode=stat.S_IFREG | 0o600, st_nlink=1, st_uid=os.getuid(), st_size=pin["bytes"],
                    ) for key, pin in pins.items()
                }
                if name is not None:
                    selected = scratch / scope["FILES"][name]
                    if changes is None:
                        del metadata[selected]
                    else:
                        vars(metadata[selected]).update(changes)

                def lstat(path):
                    if path in (scratch, scratch.parent):
                        return SimpleNamespace(st_mode=stat.S_IFDIR | 0o700)
                    if path not in metadata:
                        raise FileNotFoundError
                    return metadata[path]

                attempt = {"inputSelection": {"runtimeBinaryPin": {}}}
                launch = Mock(side_effect=RuntimeError("simulated preflight entry"))
                with patch.dict(scope, {"bounded_stage": launch}), \
                        patch.object(Path, "lstat", autospec=True, side_effect=lstat), patch.object(os, "open") as opened:
                    failure = RuntimeError if name is None else FileNotFoundError if changes is None else ValueError
                    with self.assertRaises(failure):
                        scope["execute_candidate"](Path("/repo"), Path("/node"), scratch, scratch / "out",
                                                   {"fixturePins": pins}, {}, None, attempt=attempt, deadline=10)
                    if name is None:
                        self.assertEqual(attempt["stage"], "preflight")
                        launch.assert_called_once()
                    else:
                        self.assertEqual(attempt["stage"], "secret-file-metadata")
                        launch.assert_not_called()
                opened.assert_not_called()

    def test_funding_ack_loss_candidate_uses_the_selected_provider_and_stops_before_service(self):
        scope = runpy.run_path(str(HARNESS))["execute_candidate"].__globals__
        line, pin = scope["canonical_line"], scope["pin"]
        original = dict(serializedCheckpoint="synthetic original",
                        expectedPins=dict(binding={"paymentHash": "a" * 64},
                                          digests={"paymentRequirements": "b" * 64, "paymentPayload": "c" * 64}))
        commands = [line({"operation": op}) for op in ("prepare", "commit", "submitFunding")]
        commands.append(line({"operation": "handoff", "input": {"originalPayment": original}}))
        replies = [b"prepared\n", b"committed\n", b"bound\n"]
        cutpoint = pin(b"cutpoint")
        refusal = b"offer refusal"
        selected = dict(summary=dict(fundingAckLossTranscriptPins=scope["funding_ack_loss_transcript_pins"](commands[:3], replies[:2]),
                                     fundingAckLossCutpointPin=cutpoint, fundingAckLossProviderSelectionDigest="d" * 64,
                                     signerSelectionDigest="e" * 64, budgetSelectionDigest="f" * 64, offerRefusalProfilePin=pin(refusal),
                                     offerRefusalMarkerPin=pin(b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n")),
                        commands=commands, expected=replies, fundingWindow={}, fundingBudgetMs=500, providerPlan={"journalReply": b"journal\n"},
                        purchase=dict(terms={"totalUnits": 100}), preflightPin=pin(b"preflight"))
        provider = Mock(report={"status": "PROVIDER_PROCESS_PROTOCOL_PASS", "childObservedLive": False},
                        funding_loss_receipt={"status": "BOUND_STOP_REQUESTED"})
        construct = Mock(return_value=provider)
        stopped = dict(status=scope["FUNDING_ACK_LOSS_BUYER_STATUS"], childObservedLive=False)
        exchange = Mock(side_effect=[
            dict(status="PUBLIC_PROFILE_REFUSAL_PROCESS_PASS", childObservedLive=False, credentialBytesProvided=0, commandFramesProvided=0),
            dict(status="PROCESS_PROTOCOL_PASS", childObservedLive=False),
            stopped,
        ])
        read_ledger = Mock(return_value={"version": 4})
        save = Mock()
        raw_tls, raw_key = b"declared TLS", b"x" * 32
        runtime = pin(b"runtime")
        scratch = Path("/synthetic")
        outdir = scratch / "out"
        attempt = {"scenario": scope["FUNDING_ACK_LOSS_PHASE"], "inputSelection": {"runtimeBinaryPin": runtime}}
        manifest = dict(bootstrapMs=100, sourcePins=[], fixturePins={"credential": pin(raw_key), "providerTls": pin(raw_tls)})
        data = dict(providerProfile=b"{}", providerJournalProfile=b"{}", runProfile=b"{}")
        with patch.dict(scope, dict(checked_file_stat=Mock(side_effect=[SimpleNamespace(st_size=32), SimpleNamespace(st_size=len(raw_tls))]),
                        run_selected_preflight=Mock(return_value=selected), offer_refusal_plan=Mock(return_value=refusal),
                        verify_sources=Mock(), binary_pin=Mock(return_value=runtime), exchange=exchange,
                        funding_window_is_open=Mock(return_value=True), funding_observation_time_available=Mock(return_value=True),
                        checked=Mock(side_effect=[raw_tls, raw_key]), ProviderProcess=construct,
                        pre_grant_ledger_stage=read_ledger, save=save, time=SimpleNamespace(monotonic=lambda: 0, time_ns=lambda: 0))):
            scope["execute_candidate"](Path("/repo"), Path("/node"), scratch, outdir, manifest, data, None,
                                       attempt=attempt, deadline=5)
        self.assertEqual(construct.call_args.kwargs, {"funding_loss_pin": cutpoint})
        bootstrap, _ = provider.start.call_args.args
        self.assertEqual(json.loads(bootstrap), dict(providerProfile="{}", originalPayment=original,
                                                     providerSelectionDigest="d" * 64, cutpointPin=cutpoint))
        self.assertEqual([call.args[3] for call in exchange.call_args_list], ["offer-refusal", "provider-journal", scope["FUNDING_ACK_LOSS_PHASE"]])
        self.assertEqual(exchange.call_args.args[6:8], (commands[:3], replies[:2]))
        provider.activate.assert_not_called()
        provider.close.assert_called_once_with(activated=False)
        provider.dispose.assert_called_once_with()
        self.assertEqual(read_ledger.call_args.args[-1], scope["FUNDING_ACK_LOSS_LEDGER_STAGE"])
        self.assertEqual(read_ledger.call_args.kwargs, dict(cutpoint_receipt=provider.funding_loss_receipt,
                                                           buyer_report=stopped, provider_report=provider.report))
        result = save.call_args.args[1]
        self.assertEqual(save.call_args.args[0], outdir / "funding-ack-loss-result.private.json")
        self.assertEqual(result["status"], scope["FUNDING_ACK_LOSS_STATUS"])
        self.assertEqual(result["G2Acceptance"], "NOT_ESTABLISHED")

    def test_fixture_input_check_refuses_impossible_tls_frame_size_before_reading(self):
        scope = runpy.run_path(str(HARNESS))["read_fixture_inputs"].__globals__
        _, manifest = pinned_fixture_inputs(scope, 10)
        manifest["fixturePins"]["providerTls"]["bytes"] = 9
        read = Mock()
        with patch.dict(scope, {"checked": read}), self.assertRaises(ValueError):
            scope["read_fixture_inputs"](Path("/synthetic"), manifest)
        read.assert_not_called()

    def test_attempt_keeps_the_last_stage_and_requires_a_complete_write_before_success(self):
        scope = runpy.run_path(str(HARNESS))["main"].__globals__
        scratch = Path("/synthetic")
        manifest_path = scratch / "manifest"
        attempt_path = scratch / "linux-cli-acceptance" / "attempt.private.json"
        manifest = {"version": 10, "totalMs": 120000, "sourcePins": []}

        for outcome in ("interrupted", "complete", "short write"):
            evidence = {}
            terminal_marker = Mock()
            completed = outcome != "interrupted"

            def candidate(*args, attempt, deadline):
                attempt["stage"] = "provider-close"
                if not completed:
                    raise RuntimeError("private diagnostic")

            ports = {
                "sys": SimpleNamespace(platform="linux", argv=["runner", "--execute-candidate", str(manifest_path)]),
                "os": SimpleNamespace(environ={"SPV_TASK_SCRATCH": str(scratch)}),
                "read_manifest": Mock(return_value=(manifest, {})),
                "read_installation": Mock(return_value=(Path("/repo"), Path("/node"), {})),
                "read_fixture_inputs": Mock(return_value=({}, None)),
                "execute_candidate": candidate, "save": Mock(), "print": terminal_marker,
                "fresh_file": lambda path: capture_file(evidence, path, incomplete="short" if outcome == "short write" else None),
            }
            with self.subTest(outcome=outcome), patch.dict(scope, ports), patch.object(Path, "mkdir"):
                if outcome == "interrupted":
                    with self.assertRaisesRegex(RuntimeError, "private diagnostic"):
                        scope["main"]()
                    report = json.loads(evidence[attempt_path])
                    self.assertEqual((report["stage"], report["status"]), ("provider-close", "UNKNOWN"))
                    self.assertNotIn(b"private diagnostic", evidence[attempt_path])
                    terminal_marker.assert_not_called()
                elif outcome == "short write":
                    with self.assertRaises(ValueError):
                        scope["main"]()
                    terminal_marker.assert_not_called()
                else:
                    scope["main"]()
                    report = json.loads(evidence[attempt_path])
                    self.assertEqual((report["stage"], report["status"]), ("complete", "OBSERVATIONS_MATCHED"))
                    terminal_marker.assert_called_once()

if __name__ == "__main__":
    suite = unittest.TestSuite(unittest.defaultTestLoader.loadTestsFromTestCase(case)
                               for case in (ExchangeTests, RecoveryFileIdentityTests))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print(json.dumps({"scope": "SIMULATED_TRANSCRIPT", "cases": result.testsRun,
                      "passed": result.wasSuccessful(), "nativeExecutions": 0}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
