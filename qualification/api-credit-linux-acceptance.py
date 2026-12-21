"""Unexecuted native Linux harness for the existing buyer/provider CLIs.

Invoke only inside an explicitly approved owned task. There is no installer,
fixture/key generator, signal sender or automatic retry. The fixed provider
CLI and independently selected fixture bytes are prerequisites. The runner
owns the synthetic loopback RPC process. A complete product verdict
still needs authoritative ledger, budget, changed-offer/payment, concurrency,
interruption and physical-release evidence.
"""
from base64 import urlsafe_b64decode, urlsafe_b64encode
from contextlib import ExitStack
import errno
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import selectors
import stat
import struct
import subprocess
import sys
import threading
import time

CAPS = {"runProfile": 262144, "commands": 2097152, "runReplies": 2097152,
        "recoveryProfile": 65536, "recoveryReply": 4096, "ledgerProfile": 65536, "signerProfile": 16384,
        "providerProfile": 262144, "providerJournalProfile": 8192, "providerActivation": 1024,
        "negativeProfile": 8192, "offerRefusalProfile": 8192, "observerPreparation": 262144,
        "rpcFixture": 4194304}
TLS_LENGTHS = struct.Struct(">II")
TLS_PART_LIMIT = 65536
TLS_FRAME_SIZE = (TLS_LENGTHS.size + 2, TLS_LENGTHS.size + 2 * TLS_PART_LIMIT)
PRIVATE_FIXTURE_SIZES = {"credential": (32, 32), "providerTls": TLS_FRAME_SIZE, "rpcTls": TLS_FRAME_SIZE}
RPC_DESCRIPTOR_CAPS = {"rpcFixture": CAPS["rpcFixture"], "rpcTls": PRIVATE_FIXTURE_SIZES["rpcTls"][1]}
FILES = {"runProfile": "run-profile.json", "commands": "run-commands.jsonl",
         "runReplies": "run-replies.jsonl", "recoveryProfile": "recovery-profile.json",
         "recoveryReply": "recovery-reply.jsonl", "ledgerProfile": "ledger-profile.json", "signerProfile": "signer-profile.json", "credential": "credential.bin",
         "providerProfile": "provider-profile.json", "providerJournalProfile": "provider-journal-profile.json",
         "providerActivation": "provider-activation.json", "providerTls": "provider-tls.bin",
         "negativeProfile": "negative-profile.json", "offerRefusalProfile": "offer-refusal-profile.json",
         "observerPreparation": "observer-preparation.json", "rpcFixture": "rpc-fixture.json", "rpcTls": "rpc-tls.bin"}
ENTRY = "src/api-credit-cli.js"
PROVIDER_ENTRY = "src/issued-provider-cli.js"
ACCEPTANCE_ENTRY = "qualification/api-credit-linux-acceptance.py"
PACKAGE_ADMISSION = "qualification/api-credit-linux-package-admission.mjs"
PACKAGE_LINKER = "qualification/full-package-smoke.mjs"
DEPENDENCY_CONTRACT = "scripts/x402-runtime-dependency-contract.mjs"
ADMISSION_ROLES = {"buyer-admission": "buyer", "provider-admission": "provider"}
PACKAGE_STEPS = {
    "links": ("links",),
    "admission": ("admission",),
    "exports": ("links", "admission", "exports"),
    "startup": ("admission", "startup"),
    "readiness": ("links", "admission", "exports", "startup"),
}
PACKAGE_SCOPES = {"links": "G1_SOURCES_WITHOUT_EVALUATION", "exports": "SDK_NOBLE_X402_WS",
                  "startup": "BOTH_CLI_PUBLIC_PROFILES"}
STAGED_CHECKS = {"preflight": "--preflight-candidate", "offer-refusal": "--check-candidate-offer-refusal"}
PREFLIGHT = "qualification/api-credit-linux-acceptance-preflight.mjs"
PAYER_SETUP = "qualification/api-credit-linux-payer-setup.mjs"
CONTRACT = "qualification/api-credit-linux-acceptance-contract.mjs"
SIGNER_CONTRACT = "qualification/api-credit-linux-signer-contract.mjs"
BUDGET_CONTRACT = "qualification/api-credit-linux-budget-contract.mjs"
LEDGER_CONTRACT = "qualification/api-credit-linux-ledger-contract.mjs"
LEDGER_PROBE = "qualification/api-credit-linux-ledger-probe.mjs"
PROVIDER_CONTRACT = "qualification/api-credit-linux-provider-contract.mjs"
NEGATIVE_CONTRACT = "qualification/api-credit-linux-negative-contract.mjs"
NEGATIVE_REPLY = "qualification/api-credit-linux-negative-reply.mjs"
NEGATIVE_PROBE = "qualification/api-credit-linux-negative-probe.mjs"
OFFER_REFUSAL_CONTRACT = "qualification/api-credit-linux-offer-refusal-contract.mjs"
OBSERVER_PREPARATION = "qualification/api-credit-linux-observer-preparation.mjs"
RPC_FIXTURE_CONTRACT = "qualification/api-credit-linux-rpc-fixture.mjs"
RPC_FIXTURE_SERVER = "qualification/api-credit-linux-rpc-server.mjs"
RPC_WS_ENTRY = "node_modules/ws/wrapper.mjs"
OBSERVATION_PRODUCER = "src/service-credit-zenon-funding-observation-producer.js"
OBSERVATION_PRODUCER_CORE = "src/service-credit-zenon-funding-observation-producer-core.js"
SPV_ENTRY = "qualification/funding-spv-local-observer-cli.mjs"
SPV_STAGE = "retained-funding-spv"
SPV_MODE = "--execute-retained-funding-candidate"
SPV_FIXTURE = "fundingSpv"
SPV_FIXTURE_FILE = "funding-spv.json"
SPV_INPUT_CAP = 262144
SPV_SOURCES = {SPV_ENTRY, "src/zenon/funding-spv-local-observer.js",
               "src/zenon/funding-spv-commitment-expectations.js"}
PROVIDER_STDOUT_CAP = 4096
CATALOG_PROFILES = {
    "src/api-credit-module-catalog.json": (ENTRY, "src/api-credit-native-package-admission.js"),
    "src/issued-provider-module-catalog.json": (PROVIDER_ENTRY, "src/issued-provider-native-package-admission.js"),
}
ADMISSION_PATHS = {admission for _, admission in CATALOG_PROFILES.values()}
REQUIRED_SOURCES = {
    ENTRY, PROVIDER_ENTRY, ACCEPTANCE_ENTRY, PACKAGE_ADMISSION, PREFLIGHT, PAYER_SETUP, CONTRACT,
    PACKAGE_LINKER, DEPENDENCY_CONTRACT,
    LEDGER_CONTRACT, BUDGET_CONTRACT, SIGNER_CONTRACT,
    LEDGER_PROBE, PROVIDER_CONTRACT, NEGATIVE_CONTRACT, NEGATIVE_REPLY, NEGATIVE_PROBE, OFFER_REFUSAL_CONTRACT,
    OBSERVER_PREPARATION, RPC_FIXTURE_CONTRACT, RPC_FIXTURE_SERVER, OBSERVATION_PRODUCER, OBSERVATION_PRODUCER_CORE,
    "package-lock.json", "src/api-credit-module-source-guard.js", "src/api-credit-service-command.js",
    "src/api-credit-prepare-buyer-recovery.js", "src/api-credit-prepare-grant-recovery.js",
    *CATALOG_PROFILES, *ADMISSION_PATHS,
}
MANIFEST_VERSION = 11
REFUSAL_MANIFEST_VERSION = 12
REFUSAL_MODE = "--execute-handoff-refusal"
REFUSAL_PIN = "handoffRefusalSha256"
PAYER_ONLY_MODE = "--check-owner-payer"
PAYER_REQUEST = "payer-create.request.private.bin"
PAYER_REPLY = "payer-create.reply.private.bin"
STORE_MODE = "--execute-owner-stores"
JOURNAL_REQUEST = "journal-create.request.private.bin"
JOURNAL_REPLY = "journal-create.reply.private.bin"
REVISION_REQUEST = "journal-revision.request.private.bin"
REVISION_REPLY = "journal-revision.reply.private.bin"
STORE_REQUEST = "provider-create.request.private.bin"
STORE_REPLY = "provider-create.reply.private.bin"
STORE_ROLES = ("service", "intake")
OBSERVER_REQUEST = "observer-create.request.private.bin"
OBSERVER_REPLY = "observer-create.reply.private.bin"
SPENDING_REQUEST = "spending-create.request.private.bin"
SPENDING_REPLY = "spending-create.reply.private.bin"
EMPTY_PAYER_CAP = 1024 * 1024
EXECUTION_MODES = {"clean": "--execute-candidate", "handoff-refusal": REFUSAL_MODE,
                   "payer-only": PAYER_ONLY_MODE, "owner-stores": STORE_MODE}
MANIFEST_CAP = 262144
PREFLIGHT_INPUT_CAP = 16 * 1024 * 1024
LEDGER_PROBE_INPUT_CAP = 9 * 1024 * 1024
PROBE_INPUT_CAPS = {
    "payer-setup": 1024 * 1024,
    "observer-preparation": 2 * 1024 * 1024,
    "service-negatives": 9 * 1024 * 1024,
    "ledger-before": LEDGER_PROBE_INPUT_CAP,
    "ledger-after": LEDGER_PROBE_INPUT_CAP,
}
BUYER_INITIAL_COMMANDS = ("prepare", "commit", "submitFunding", "handoff")
FIRST_SERVICE_REPLY = len(BUYER_INITIAL_COMMANDS)
DISTINCT_SERVICE_REQUESTS = 100
PREFLIGHT_REFUSALS = {
    f"API_CREDIT_LINUX_ACCEPTANCE_PREFLIGHT_REFUSED\nstage={step}\n".encode("ascii"): f"PREFLIGHT_{step}"
    for step in ("SELECTION", "HANDOFF", "OBSERVER", "ATTESTATION", "RPC", "PROOF_INPUTS", "GRANT",
                 "QUERY_PROOF", "SUMMARY", *(f"SERVICE_PROOF_{n:03d}" for n in range(1, DISTINCT_SERVICE_REQUESTS + 1)))
}
# Offer, execution setup, grant, then prepare/fence/complete per original.
CLEAN_LEDGER_REVISION = 3 + 3 * DISTINCT_SERVICE_REQUESTS
CLEAN_PAYER_EPOCH = 3  # Empty V6 setup, funding and service handoff.
CLEAN_FUNDING_REVISION = 3  # PREPARED, ATTEMPT_FENCED, BOUND.
CLEAN_SPENDING_REVISION = 2  # RESERVED, SPENT on BOUND.
BUYER_REPLY_FRAMES = FIRST_SERVICE_REPLY + DISTINCT_SERVICE_REQUESTS + 1  # exact replay
MAX_ZENON_AMOUNT = (1 << 255) - 1  # src/x402-wire.js
# The service accepts at most 64 starts per one-second window. The second
# batch includes 50 originals, one replay and the three later refusal probes.
BUYER_SERVICE_BATCH_SIZE = 50
SERVICE_FILE_CHECKPOINTS = {
    FIRST_SERVICE_REPLY: "handoff",
    FIRST_SERVICE_REPLY + BUYER_SERVICE_BATCH_SIZE: "firstBatch",
    FIRST_SERVICE_REPLY + DISTINCT_SERVICE_REQUESTS: "secondBatch",
    BUYER_REPLY_FRAMES: "exactReplay",
}
BUYER_SERVICE_PAUSE_MS = 1050
# The read-only history owner waits one window plus one millisecond after
# 64 starts. It uses the same outer deadline, outside the funding window.
HISTORY_PAUSE_MS = 1001
MIN_HISTORY_BOOTSTRAP_MS = HISTORY_PAUSE_MS + 1
# Both mandatory probes before recovery need a positive opening allowance
# beyond the history bootstrap. They check this same floor at each launch.
MIN_BEFORE_HISTORY_MS = MIN_HISTORY_BOOTSTRAP_MS + 1
HISTORY_LINE_BYTES = 262144
BUYER_SERVICE_PAUSE_SECONDS = BUYER_SERVICE_PAUSE_MS / 1000
FUNDING_SUBMIT_INDEX = 2
SQLITE_SIDECARS = ("-journal", "-wal", "-shm")
ELF_RUNTIME_TARGETS = {
    "x86_64": 62,
    "aarch64": 183,
}
EXECUTION_RECEIPT_TEMPLATE = b"sha256:" + b"0" * 64
BASE_INPUT = ("runProfile", "commands", "runReplies", "recoveryProfile", "recoveryReply", "ledgerProfile", "signerProfile")
PROVIDER_INPUT = BASE_INPUT + ("providerProfile", "providerJournalProfile", "providerActivation")
SERVICE_REFUSAL_KINDS = ["FOREIGN_GRANT", "CHANGED_REQUEST_ID", "CHANGED_COST_CEILING"]
PREPARED_PROFILES = ("runProfile", "recoveryProfile", "recoveryReply", "ledgerProfile", "signerProfile",
                     "providerProfile", "providerJournalProfile", "providerActivation",
                     "negativeProfile", "offerRefusalProfile")
PREPARED_OUTPUTS = ("commands", "runReplies", "rpcFixture")
RPC_ROUTE_LIMITS = {"/rpc/first": 78, "/rpc/second": 78, "/rpc/account": 18, "/": 128}
OBSERVER_INPUT = ("providerProfile", "providerActivation", "observerPreparation")


def canonical_line(value):
    return (json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")) + "\n").encode()


def provider_close_reply(count, digest):
    return canonical_line(dict(version=1, id="acceptance-close", operation="CLOSE_RECEIPTS", outcome="RETURNED",
                               result=dict(status="CLOSED", executionCalls=count, receiptCodesDigest=digest)))


def provider_execution_digest(receipts, expected_count):
    # Original buyer responses only. Never include the cached replay, service
    # refusals or any data from the provider control stream in this selection.
    require(type(receipts) is list and len(receipts) == expected_count
            and all(type(code) is bytes and re.fullmatch(rb"sha256:[0-9a-f]{64}", code)
                    and code != EXECUTION_RECEIPT_TEMPLATE for code in receipts)
            and len(set(receipts)) == expected_count)
    return pin(canonical_line([code.decode("ascii") for code in receipts])[:-1])["sha256"]


def provider_plan(data):
    # Inputs have already passed the actual pure provider and buyer codecs.
    # None of these expectations may be populated from a process response.
    commands = [json.loads(line) for line in data["commands"].splitlines()]
    activation = json.loads(data["providerActivation"])
    def reply(command_id, operation, result):
        return canonical_line(dict(version=1, id=command_id, operation=operation, outcome="RETURNED", result=result))
    return {
        "journalReply": canonical_line(dict(providerJournalSetupResultVersion=1, status="INITIALIZED", exitCode=0,
            records=0, revision=0, authority="NONE", physicalRelease="NOT_ESTABLISHED", nativeAcceptance="NOT_ESTABLISHED")),
        "startupReply": reply("startup", "START", dict(status="LISTENING")),
        "activationCommand": data["providerActivation"] + b"\n",
        "activationReply": reply(activation["id"], "ACTIVATE", dict(status="ADMITTED", grantId=commands[3]["input"]["selectedGrantId"],
            transactionHash=commands[1]["input"]["expectedPins"]["binding"]["paymentHash"], activation="EXPLICIT_LOCAL_OPERATOR", authority="NONE")),
        "closeCommand": canonical_line(dict(version=1, id="acceptance-close", operation="CLOSE_RECEIPTS", argument=None)),
        "closeReply": provider_close_reply(DISTINCT_SERVICE_REQUESTS, "x" * 64),
    }


class LateFundingReply:
    """One possible failed ACTIVATE observation. Never an admission or new authority."""

    def __init__(self, observer_preparation, activation_reply, expires_at):
        # Preflight has bound this attestation to the purchase and verified
        # the envelope. Rebuild the settlement ID from those original inputs,
        # independently of the provider process and its observed reply.
        observer = json.loads(observer_preparation, object_pairs_hook=unique_json_members,
                              parse_constant=reject_json_constant)
        record = observer["attestation"]["request"]["unsignedFundingEvidence"]
        expected = json.loads(activation_reply)
        transaction = expected["result"]["transactionHash"]
        require(expected["id"] == "acceptance-activate" and re.fullmatch("[0-9a-f]{64}", transaction)
                and record["transactionId"] == "zenontx:" + transaction
                and type(record["expiresAt"]) is int and record["expiresAt"] == expires_at
                and 0 < expires_at <= 9007199254740991
                and re.fullmatch("sha256:[0-9a-f]{64}", record["grantFundingCommitment"]))
        identity = {key: record[key] for key in ("authorityProfileId", "authorityProfileVersion",
                                                "authorityRecordDigest", "transactionId")}
        domain = b"zenon-x402-service-credit-source-settlement-v1\0"
        settlement = "settlement_" + hashlib.sha256(domain + canonical_line(identity)[:-1]).hexdigest()
        result = dict(expiredFundingVersion=1, status="FUNDED_NO_NEW_GRANT", transactionHash=transaction,
                      sourceSettlementId=settlement, fundingCommitment=record["grantFundingCommitment"],
                      expiresAt=expires_at, eligibilityObservedAt=0, paymentAt=None,
                      grantActivation="NOT_ENTERED_THIS_OPERATION", grantExistence="NOT_QUERIED",
                      deliveryLiability="RECONCILIATION_REQUIRED", serviceDelivery="NOT_ESTABLISHED",
                      compensation="NOT_ESTABLISHED", verification="SELECTED_ORIGINAL_VERIFIER",
                      mayStartPayment=False, maySignPayment=False, mayDispatchService=False,
                      mayActivateGrant=False, mayStartCompensation=False, authority="NONE")
        template = canonical_line(dict(version=1, id=expected["id"], operation="ACTIVATE",
                                       outcome="RETURNED", result=result))
        marker = b'"eligibilityObservedAt":'
        before, self.suffix = template.split(marker + b"0")
        self.prefix = before + marker
        self.expires_at = expires_at
        self.max_bytes = len(self.prefix) + 16 + len(self.suffix)

    def complete(self, data):
        # Match fragments without parsing any child-controlled JSON. Only
        # the observed millisecond timestamp may vary, even on this path.
        if len(data) <= len(self.prefix):
            require(self.prefix.startswith(data))
            return False
        require(data.startswith(self.prefix) and len(data) <= self.max_bytes)
        remainder = data[len(self.prefix):]
        digits = re.match(rb"[1-9][0-9]{0,15}", remainder)
        require(digits is not None and int(digits[0]) <= 9007199254740991)
        suffix = remainder[digits.end():]
        if not suffix:
            return False
        require(int(digits[0]) >= self.expires_at and self.suffix.startswith(suffix))
        return suffix == self.suffix


def provider_sdk_stdout_lines(provider_profile, transaction_hash):
    # Allow the SDK default and selected chain IDs during readiness.
    # These private console lines are independent of the control FIFO.
    selected = json.loads(provider_profile, object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    rpc_url = selected["chain"]["rpcUrl"]
    chain_id = selected["funding"]["terms"]["requirement"]["extra"]["zenonChain"]["chainIdentifier"]
    endpoint = re.fullmatch(r"ws://127\.0\.0\.1:([1-9][0-9]{3,4})/", rpc_url)
    require(endpoint and 1024 <= int(endpoint[1]) <= 65535
            and re.fullmatch(r"[1-9][0-9]{0,19}", chain_id)
            and re.fullmatch(r"[0-9a-f]{64}", transaction_hash))
    initialized = {f"Initializing websocket connection to:{rpc_url} on chainIdentifier {value}" for value in ("1", chain_id)}
    lines = initialized | {"Websocket connection successfully established", "Closing websocket connection...",
                           "Websocket client is now closed", "Websocket client is already closed",
                           f"Published account-block: hash={transaction_hash}"}
    return frozenset((line + "\n").encode("ascii") for line in lines)


def offer_refusal_plan(data):
    # Same preselected purchase, with exactly one explicit offer-version drift.
    # The JS preflight binds these bytes and requires the actual decoder refusal.
    run = json.loads(data["runProfile"], object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    purchase = json.loads(run["purchaseExpectationJson"], object_pairs_hook=unique_json_members,
                          parse_constant=reject_json_constant)
    selected = json.loads(data["offerRefusalProfile"], object_pairs_hook=unique_json_members,
                          parse_constant=reject_json_constant)
    require(type(selected) is dict and set(selected) == {"offerRefusalVersion", "offerVersion"}
            and canonical_line(selected)[:-1] == data["offerRefusalProfile"]
            and type(selected["offerRefusalVersion"]) is int and selected["offerRefusalVersion"] == 1
            and type(selected["offerVersion"]) is int and 1 <= selected["offerVersion"] <= 2**53 - 1
            and selected["offerVersion"] != purchase["offer"]["offerVersion"])
    purchase["offer"]["offerVersion"] = selected["offerVersion"]
    run["purchaseExpectationJson"] = canonical_line(purchase).decode()[:-1]
    profile = canonical_line(run)[:-1]
    require(len(profile) <= CAPS["runProfile"])
    return profile


def require(condition):
    if not condition:
        raise ValueError("API_CREDIT_LINUX_ACCEPTANCE_REFUSED")


def remaining_whole_ms(deadline):
    return int((deadline - time.monotonic()) * 1000)


def identity(s):
    return (s.st_dev, s.st_ino, s.st_uid, s.st_mode, s.st_size, s.st_mtime_ns)


def optional_lstat(path):
    try:
        return path.lstat()
    except FileNotFoundError:
        return None


def check_reserved_siblings(database, *, allow_journal):
    # Payer, intake and observer stores inspect the entire hyphen prefix.
    prefix = database.name + "-"
    for entry in database.parent.iterdir():
        if entry.name.startswith(prefix):
            require(allow_journal and entry.name == prefix + "journal")


def recovery_file_identities(paths):
    payer, _spending, _service, intake, observer = paths
    return database_identities(paths, (payer, intake, observer))


DATABASE_ROLES = ("payer", "spending", "service", "intake", "observer")
FUNDING_ONLY_ROLES = ("spending", "intake", "observer")


def recovery_file_bytes(identities):
    # Use only the five observations already compared across recovery. The
    # fifth field of identity() is st_size. Keep absent and empty distinct.
    return {role: dict(database=str(database[4]), rollbackJournal=None if journal is None else str(journal[4]))
            for role, (database, journal) in zip(DATABASE_ROLES, identities, strict=True)}


def _closed_store_binding(mode, rows):
    if mode != "owner-stores":
        require(rows is None)
        return {}
    require(rows is not None and len(rows) == len(DATABASE_ROLES)
            and all(len(row) == 7 and row[4] > 0 for row in rows)
            and len({row[:2] for row in rows}) == len(rows))
    # Bind the runner's stopped recovery observations to the owner's independent
    # readback without printing paths, file identities or database contents.
    return dict(closedStoresSha256=pin(canonical_line(dict(zip(DATABASE_ROLES, rows, strict=True))))["sha256"])


# Linux UAPI, include/uapi/linux/inotify.h. Only the managed task owner
# opens this queue. The observed names never grant file ownership.
_EVENT = struct.Struct("=iIII")
_CREATE, _DELETE, _ISDIR = 0x100, 0x200, 0x40000000
_MOVE_FROM, _MOVE_TO = 0x40, 0x80
_WATCH = (_CREATE | _DELETE | _MOVE_FROM | _MOVE_TO
          | 0x400 | 0x800                 # DELETE_SELF, MOVE_SELF
          | 0x01000000 | 0x02000000)      # ONLYDIR, DONT_FOLLOW


def _open_journal_queue(stack):
    require(sys.platform == "linux")
    try:
        import ctypes
        libc = ctypes.CDLL(None)
        init, add = libc.inotify_init1, libc.inotify_add_watch
        init.argtypes, init.restype = [ctypes.c_int], ctypes.c_int
        add.argtypes, add.restype = [ctypes.c_int, ctypes.c_char_p, ctypes.c_uint32], ctypes.c_int
        fd = init(os.O_NONBLOCK | os.O_CLOEXEC)
    except (ImportError, AttributeError, OSError):
        raise ValueError("MANAGED_SQLITE_WATCH_UNAVAILABLE") from None
    if fd < 0:
        raise ValueError("MANAGED_SQLITE_WATCH_UNAVAILABLE")
    stack.callback(os.close, fd)
    require(not os.get_blocking(fd) and not os.get_inheritable(fd))
    return (lambda directory: add(fd, os.fsencode(directory), _WATCH),
            lambda: os.read(fd, 65536))


class _JournalEvents:
    """Observe rollback names and sample visible file sizes during supervision."""

    def __init__(self, stack, paths, parents):
        watch, self.read = _open_journal_queue(stack)
        directories = {}
        self.names = {}
        self.registered = set()
        self.active = set()
        self.cycles = dict.fromkeys(DATABASE_ROLES, 0)
        self.journals = {}
        self.sampled_inodes = {}
        self.passes = 0
        self.sizes = {role: dict(samples=0, sampledCycles=0, maximumLogicalBytes=None)
                      for role in DATABASE_ROLES}
        self.digest = hashlib.sha256()
        self.remaining = 32768
        for role, path, expected in zip(DATABASE_ROLES, paths, parents, strict=True):
            directory = path.parent
            self.journals[role] = (path.with_name(path.name + "-journal"), expected)
            require(_directory_id(directory) == expected)
            if directory not in directories:
                wd = watch(directory)
                if wd < 0:
                    raise ValueError("MANAGED_SQLITE_WATCH_UNAVAILABLE")
                require(wd not in self.names and _directory_id(directory) == expected)
                directories[directory] = wd
                self.names[wd] = {}
            names = self.names[directories[directory]]
            name = os.fsencode(path.name)
            require(not any(name == other or name.startswith(other + b"-")
                            or other.startswith(name + b"-") for other in names))
            names[name] = role
            require(optional_lstat(path) is None)
            check_reserved_siblings(path, allow_journal=False)

    def _events(self):
        while True:
            try:
                block = self.read()
            except BlockingIOError as error:
                require(error.errno in (errno.EAGAIN, errno.EWOULDBLOCK))
                return
            require(0 < len(block) <= 65536)
            offset = 0
            while offset < len(block):
                if self.remaining == 0:
                    raise ValueError("MANAGED_SQLITE_EVENT_LIMIT")
                require(len(block) - offset >= _EVENT.size)
                self.remaining -= 1
                wd, mask, cookie, size = _EVENT.unpack_from(block, offset)
                offset += _EVENT.size
                # Fail closed on overflow, watch loss, directory moves and
                # unknown flags, even if no selected filename is present.
                if mask & 0x4000:  # IN_Q_OVERFLOW
                    raise ValueError("MANAGED_SQLITE_EVENT_OVERFLOW")
                if mask & (0x400 | 0x800 | 0x2000 | 0x8000):  # DELETE_SELF, MOVE_SELF, UNMOUNT, IGNORED
                    raise ValueError("MANAGED_SQLITE_WATCH_LOST")
                require(wd in self.names and (mask & ~_ISDIR) in (_CREATE, _DELETE, _MOVE_FROM, _MOVE_TO)
                        and 0 < size <= 256 and size % _EVENT.size == 0 and offset + size <= len(block))
                name, nul, padding = block[offset:offset + size].partition(b"\0")
                require(name and nul and not any(padding) and b"/" not in name)
                offset += size
                for base, role in self.names[wd].items():
                    if name == base or name.startswith(base + b"-"):
                        if mask not in (_CREATE, _DELETE) or cookie or name not in (base, base + b"-journal"):
                            raise ValueError("MANAGED_SQLITE_UNEXPECTED_ENTRY")
                        yield role, name == base, mask
                        break

    def _drain(self, expected=None):
        created = False
        for role, main, mask in self._events():
            if main:
                require(role == expected and not created and mask == _CREATE and role not in self.registered)
                created = True
                event = "database"
            else:
                # A writer may use its sidecar only after the owner has
                # confirmed creation of the empty database and released it.
                require(role in self.registered)
                if mask == _CREATE:
                    require(role not in self.active)
                    self.active.add(role)
                    event = "create"
                else:
                    require(role in self.active)
                    self.active.remove(role)
                    self.sampled_inodes.pop(role, None)
                    self.cycles[role] += 1
                    event = "delete"
            self.digest.update(canonical_line([role, event]))
        if expected is not None and not created:
            raise ValueError("MANAGED_SQLITE_CREATE_UNOBSERVED")

    def created(self, role):
        self._drain(role)
        self.registered.add(role)

    def sample(self):
        # Only the supervisor drains while running. Bracket metadata reads
        # with drains so a name reused during a pass cannot inherit a sample.
        self._drain()
        self.passes += 1
        if not self.active:
            return
        observations = {}
        for role in self.active:
            path, parent = self.journals[role]
            require(_directory_id(path.parent) == parent)
            info = optional_lstat(path)
            require(_directory_id(path.parent) == parent)
            if info is None:
                continue
            row = private_file_identity(info)
            require(row[0] == parent[0] and type(info.st_size) is int and info.st_size >= 0)
            observations[role] = (self.cycles[role], row[1], info.st_size)
        self._drain()
        for role, (cycle, inode, size) in observations.items():
            if role not in self.active or self.cycles[role] != cycle:
                continue
            stats = self.sizes[role]
            if role not in self.sampled_inodes:
                self.sampled_inodes[role] = inode
                stats["sampledCycles"] += 1
            elif self.sampled_inodes[role] != inode:
                raise ValueError("MANAGED_SQLITE_JOURNAL_REPLACED")
            stats["samples"] += 1
            if stats["maximumLogicalBytes"] is None or size > stats["maximumLogicalBytes"]:
                stats["maximumLogicalBytes"] = size

    def finish(self):
        self._drain()
        if self.registered != set(DATABASE_ROLES) or self.active or not all(self.cycles.values()):
            raise ValueError("MANAGED_SQLITE_EVENTS_INCOMPLETE")
        sizes = {}
        for role, stats in self.sizes.items():
            maximum = stats["maximumLogicalBytes"]
            sizes[role] = dict(stats, maximumLogicalBytes=None if maximum is None else str(maximum))
        return dict(version=2, source="LINUX_INOTIFY", observedCycles=self.cycles.copy(),
                    sizeSampling=dict(passes=self.passes, byRole=sizes),
                    eventOrderSha256=self.digest.hexdigest())


def private_file_identity(info):
    require(info is not None and stat.S_ISREG(info.st_mode)
            and stat.S_IMODE(info.st_mode) == 0o600 and info.st_uid == os.getuid() and info.st_nlink == 1)
    return (*identity(info), info.st_ctime_ns)


def database_identity(path):
    require(path.is_absolute() and ".." not in path.parts)
    for ancestor in reversed(path.parents):
        require(stat.S_ISDIR(ancestor.lstat().st_mode))
    return private_file_identity(path.lstat())


def database_identities(paths, reserved):
    pairs = []
    for path in paths:
        database = database_identity(path)
        if path in reserved:
            check_reserved_siblings(path, allow_journal=True)
        journal_info = optional_lstat(path.with_name(path.name + "-journal"))
        journal = None if journal_info is None else private_file_identity(journal_info)
        require(journal is None or journal[0] == database[0])
        # These stores use the DELETE journal profile.
        require(all(optional_lstat(path.with_name(path.name + suffix)) is None for suffix in ("-wal", "-shm")))
        pairs.append((database, journal))
    existing = [file for pair in pairs for file in pair if file is not None]
    require(len({file[:2] for file in existing}) == len(existing))
    return tuple(pairs)


def checked_stat(path, cap, private):
    path = Path(path)
    require(path.is_absolute())
    for parent in (path, *path.parents):
        require(not stat.S_ISLNK(parent.lstat().st_mode))
    s = path.lstat()
    require(stat.S_ISREG(s.st_mode) and s.st_nlink == 1 and s.st_uid == os.getuid() and s.st_size <= cap)
    if private:
        require(s.st_mode & 0o077 == 0)
    return s


def check_rpc_descriptor_file(path, cap, expected):
    info = checked_stat(path, cap, True)
    require(info.st_size == expected["bytes"] and info.st_mode & 0o7000 == 0)
    return info


def checked(path, cap, private=False):
    s = checked_stat(path, cap, private)
    path = Path(path)
    # Check the opened descriptor before reading without waiting for a
    # replacement endpoint to become ready.
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        require(identity(os.fstat(stream.fileno())) == identity(s))
        data = stream.read(cap + 1)
        require(len(data) == s.st_size and identity(os.fstat(stream.fileno())) == identity(s))
    require(identity(path.lstat()) == identity(s))
    return data


def pin(data):
    return {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def check_runtime_elf_header(header, size):
    # The RPC server and ledger probe require x64 or arm64 Node on Linux.
    # Both use little-endian ELF64, including for position-independent binaries.
    require(len(header) >= 16 and header[:7] == b"\x7fELF\x02\x01\x01" and header[7] in (0, 3))
    layout = struct.Struct("<HHIQQQIHHHHHH")
    header_size = 16 + layout.size
    require(len(header) >= header_size)
    file_type, machine, version, entry, program_offset, _, _, declared_header_size, entry_size, entry_count, *_ = (
        layout.unpack_from(header, 16))
    require(file_type in (2, 3) and machine in ELF_RUNTIME_TARGETS.values() and version == 1 and entry > 0
            and declared_header_size == header_size and entry_size == 56
            and entry_count > 0 and header_size <= program_offset
            and program_offset + entry_size * entry_count <= size)
    if sys.platform == "linux":
        require(machine == ELF_RUNTIME_TARGETS.get(os.uname().machine))


def binary_pin(path):
    # Do not materialize the complete runtime binary or create another copy.
    s = checked_stat(path, 268435456, False)
    require(s.st_mode & stat.S_IXUSR)
    digest = hashlib.sha256()
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        require(identity(os.fstat(stream.fileno())) == identity(s))
        header = stream.read(64)
        check_runtime_elf_header(header, s.st_size)
        digest.update(header)
        size = len(header)
        while True:
            chunk = stream.read(65536)
            if not chunk:
                break
            size += len(chunk); require(size <= s.st_size); digest.update(chunk)
        require(identity(os.fstat(stream.fileno())) == identity(s))
    require(size == s.st_size and identity(path.lstat()) == identity(s))
    return {"bytes": size, "sha256": digest.hexdigest()}


def fresh_file(path):
    return os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600), "wb")


def write_json(out, value):
    data = (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode()
    require(len(data) <= 65536)
    require(out.write(data) == len(data))


def save(path, value):
    with fresh_file(path) as out:
        write_json(out, value)


def evidence_writer(directory):
    return directory.open if isinstance(directory, _ExecutionOutputs) else fresh_file


def save_evidence(directory, name, value):
    if isinstance(directory, _ExecutionOutputs):
        with directory.open(directory / name) as stream:
            write_json(stream, value)
    else:
        save(directory / name, value)


def read_evidence(directory, name, cap):
    raw = checked(directory / name, cap, True)
    if isinstance(directory, _ExecutionOutputs):
        # Other writers can still be live. Check just this completed stream.
        files = directory.files
        require(_directory_id(files.root) == files.owner and _directory_id(files.folder) == files.directory
                and files.snapshot(name, cap)[:4] == files.slots[name][:4]
                and directory.captured[name] == pin(raw))
    return raw


def require_pin(row, minimum, maximum):
    require(type(row) is dict and set(row) == {"bytes", "sha256"}
            and type(row["bytes"]) is int and minimum <= row["bytes"] <= maximum
            and type(row["sha256"]) is str and re.fullmatch(r"[a-f0-9]{64}", row["sha256"]) is not None)


def source_cap(name):
    return MANIFEST_CAP if name in CATALOG_PROFILES else 2097152


def source_pin_details(row):
    require(type(row) is dict and set(row) == {"path", "bytes", "sha256"})
    name = row["path"]
    require(type(name) is str and "\\" not in name and "\0" not in name
            and all(part not in ("", ".", "..") for part in name.split("/")))
    selected = {key: row[key] for key in ("bytes", "sha256")}
    require_pin(selected, 0, source_cap(name))
    return name, selected


def catalog_selection(raw, entry):
    catalog = json.loads(raw, object_pairs_hook=unique_json_members)
    require(type(catalog) is dict and type(catalog.get("version")) is int and catalog["version"] == 1
            and type(catalog.get("rows")) is list and 1 <= len(catalog["rows"]) <= 1024)
    selected = {}
    formats = {}
    fixed = {".mjs": "module", ".cjs": "commonjs", ".json": "json"}
    folded_paths = set()
    for row in catalog["rows"]:
        require(type(row) is dict)
        name, details = source_pin_details({key: row.get(key) for key in ("path", "bytes", "sha256")})
        folded = name.lower()
        require(folded not in folded_paths and details["bytes"] <= 1048576)
        selected[name] = details
        if name.startswith("node_modules/"):
            kind = row.get("format")
            suffix = PurePosixPath(name).suffix
            if suffix == ".js":
                require(kind in ("module", "commonjs"))
            else:
                require(suffix in fixed and kind == fixed[suffix])
            formats[name] = kind
        folded_paths.add(folded)
    require({entry, "package.json", RPC_WS_ENTRY, "node_modules/ws/package.json"}.issubset(selected))
    return selected, formats


def package_manifest_type(data):
    # Match the installed JS linker for this selection. A missing type
    # defaults to CommonJS, but a malformed manifest cannot supply a default.
    manifest = json.loads(data.decode("utf-8-sig"), parse_constant=reject_json_constant)
    require(type(manifest) is dict)
    kind = manifest.get("type", "commonjs")
    require(kind in ("module", "commonjs"))
    return kind


def check_js_formats(formats, manifest_types, positions, mark_stage):
    # Use only manifests from the same checked read as the file pins. A
    # manifest can follow its modules in the plan. Never inherit a type
    # across node_modules, even from an enclosing ESM package.
    for name, kind in formats.items():
        if not name.endswith(".js"):
            continue
        expected = None
        for parent in PurePosixPath(name).parents:
            if parent.name == "node_modules":
                break
            scope = str(parent / "package.json")
            if scope in manifest_types:
                expected = manifest_types[scope]
                break
        if mark_stage and kind != expected:
            mark_stage(f"PACKAGE_{positions[name]:03d}_FORMAT")
        require(expected is not None and kind == expected)


def read_pinned_source(repo, name, details, package_index, mark_stage):
    # Identify an installed file by position in the reviewed plan. No
    # filesystem names, exception messages or source bytes go into diagnostics.
    try:
        data = checked(repo / name, source_cap(name))
    except (OSError, ValueError) as error:
        if mark_stage and package_index:
            reason = "READ"
            if isinstance(error, FileNotFoundError):
                reason = "MISSING"
            elif isinstance(error, ValueError):
                reason = "FILE_CHECK"
            mark_stage(f"PACKAGE_{package_index:03d}_{reason}")
        raise
    matches = pin(data) == details
    if not matches and mark_stage and package_index:
        reason = "SIZE" if len(data) != details["bytes"] else "DIGEST"
        mark_stage(f"PACKAGE_{package_index:03d}_{reason}")
    require(matches)
    return data


def verify_sources(repo, rows, *, check_packages=True, mark_stage=None):
    require(type(rows) is list and 3 <= len(rows) <= 1024)
    catalogs = {}
    admissions = {}
    pins = {}
    packages = {}
    positions = {}
    manifest_types = {}
    formats = {}
    for row in rows:
        name, details = source_pin_details(row)
        require(name not in pins)
        pins[name] = details
        installed = name.startswith("node_modules/")
        if installed:
            if not check_packages:
                continue
            positions[name] = len(positions) + 1
        data = read_pinned_source(repo, name, details, positions.get(name), mark_stage)
        if installed and name.endswith("/package.json"):
            try:
                manifest_types[name] = package_manifest_type(data)
            except (ValueError, RecursionError):
                if mark_stage:
                    mark_stage(f"PACKAGE_{positions[name]:03d}_MANIFEST")
                raise
        if name in CATALOG_PROFILES:
            catalogs[name] = data
        elif name in ADMISSION_PATHS:
            admissions[name] = data
    if mark_stage:
        mark_stage("CATALOGS")
    require(REQUIRED_SOURCES.issubset(pins))
    for path, raw in catalogs.items():
        entry, admission_path = CATALOG_PROFILES[path]
        admission = admissions[admission_path]
        expected = pins[path]
        # The CLI checks these fixed values before registering loader hooks.
        # Compare the selected bytes here without importing the CLI or packages.
        require(re.findall(rb"^const CATALOG = '([^'\r\n]+)';\r?$", admission, re.MULTILINE)
                == [path.encode("ascii")])
        require(re.findall(rb"^const CATALOG_BYTES = ([0-9]+);[^\r\n]*\r?$", admission, re.MULTILINE)
                == [str(expected["bytes"]).encode("ascii")])
        require(re.findall(rb"^const CATALOG_SHA256 = '([0-9a-f]{64})';\r?$", admission, re.MULTILINE)
                == [expected["sha256"].encode("ascii")])
        selected, declared = catalog_selection(raw, entry)
        require(all(pins.get(name) == details for name, details in selected.items()))
        packages[path] = list(declared)
        for name, kind in declared.items():
            require(formats.setdefault(name, kind) == kind)
        # Each runtime resolves package scopes against its own catalog. The
        # source plan defers installed package and package-scope observations.
        scopes = {str(parent / "package.json") for name in selected
                  if check_packages or not name.startswith("node_modules/") for parent in PurePosixPath(name).parents}
        for index, scope in enumerate(sorted(scopes - selected.keys()), 1):
            if mark_stage:
                role = "BUYER" if entry == ENTRY else "PROVIDER"
                mark_stage(f"{role}_SCOPE_{index:03d}")
            require(optional_lstat(repo / scope) is None)
        if mark_stage:
            mark_stage("CATALOGS")
    if check_packages:
        check_js_formats(formats, manifest_types, positions, mark_stage)
    return packages


def source_pin_plan(repo, *, retained_funding=False):
    """Derive the candidate source list from the two fixed catalogs."""
    pins = {}
    for path, (entry, _) in CATALOG_PROFILES.items():
        raw = checked(repo / path, source_cap(path))
        pins[path] = pin(raw)
        selected, _ = catalog_selection(raw, entry)
        for name, details in selected.items():
            require(name == "package.json" or name.startswith(("src/", "node_modules/")))
            require(pins.setdefault(name, details) == details)
    required = REQUIRED_SOURCES | SPV_SOURCES if retained_funding else REQUIRED_SOURCES
    for name in sorted(required - pins.keys()):
        pins[name] = pin(checked(repo / name, source_cap(name)))
    require(len({name.lower() for name in pins}) == len(pins))
    rows = [dict(path=name, **pins[name]) for name in sorted(pins)]
    verify_sources(repo, rows, check_packages=False)
    return rows


def _match_package_files(repo, packages, identities, mark_stage):
    # Keep one private observation across all six children. A second install
    # can match every digest while replacing the files a previous child saw.
    for position, name in enumerate(packages, 1):
        mark_stage(f"PACKAGE_{position:03d}_IDENTITY")
        try:
            info = checked_stat(repo / name, source_cap(name), False)
        except FileNotFoundError:
            mark_stage(f"PACKAGE_{position:03d}_MISSING")
            raise
        observed = (*identity(info), info.st_ctime_ns)
        require(observed == identities.setdefault(name, observed))


def check_installed_packages(repo, expected, retained_funding, mark_stage, *, identities=None):
    """Compare the installation to a preselected G1 plan without loading a module."""
    mark_stage("SOURCE_PLAN")
    require(re.fullmatch(r"[a-f0-9]{64}", expected) is not None)
    rows = source_pin_plan(repo, retained_funding=retained_funding)
    require(pin(canonical_line(rows))["sha256"] == expected)
    packages = {row["path"]: row["bytes"] for row in rows if row["path"].startswith("node_modules/")}
    manifests = sum(name.endswith("/package.json") for name in packages)
    require(len(packages) == 404 and manifests == 77)
    if identities is not None:
        _match_package_files(repo, packages, identities, mark_stage)
    mark_stage("SOURCE_PINS")
    selected = verify_sources(repo, rows, mark_stage=mark_stage)
    # A shared outer plan alone cannot prove that each role selects every package.
    require(selected.keys() == CATALOG_PROFILES.keys() and all(names == list(packages) for names in selected.values()))
    if identities is not None:
        _match_package_files(repo, packages, identities, mark_stage)
    mark_stage("PACKAGE_REPORT")
    return dict(version=1, status="INSTALLED_PACKAGE_FILES_MATCHED", sourcePinsSha256=expected,
                retainedFunding=retained_funding, sourceFilesChecked=len(rows) - len(packages),
                packageFilesChecked=len(packages), packageManifestsChecked=manifests,
                packageBytesChecked=sum(packages.values()), catalogsChecked=len(selected),
                applicationProgramsExecuted=0, moduleAdmission="NOT_ESTABLISHED")


def private_store_directory(root):
    for ancestor in reversed(root.parents):
        require(stat.S_ISDIR(ancestor.lstat().st_mode))
    info = optional_lstat(root)
    require(info is not None and stat.S_ISDIR(info.st_mode) and info.st_uid == os.getuid()
            and stat.S_IMODE(info.st_mode) == 0o700)
    return info


def fixture_paths(scratch, data):
    # A future approved synthetic fixture may only select databases inside
    # this task's own scratch, never an existing operator/user data directory.
    run = json.loads(data["runProfile"], object_pairs_hook=unique_json_members)
    recovery = json.loads(data["recoveryProfile"], object_pairs_hook=unique_json_members)
    payer = run["configuration"]["storeOptions"]
    spending = run["spendingFile"]
    signer = json.loads(data["signerProfile"], object_pairs_hook=unique_json_members)["spendingFile"]
    provider = json.loads(data["providerProfile"], object_pairs_hook=unique_json_members)
    journal = json.loads(data["providerJournalProfile"], object_pairs_hook=unique_json_members)
    service = provider["serviceStore"]
    intake = provider["intakeStore"]
    journal_directory = provider["journal"]["directory"]
    selected = (
        (payer["databasePath"], payer["allowedRoot"]),
        (spending["storageProfile"]["databasePath"], spending["allowedRoot"]),
        (service["databasePath"], service["allowedRoot"]),
        (intake["databasePath"], intake["allowedRoot"]),
        (journal_directory, provider["journal"]["allowedRoot"]),
    )
    for text, root in selected:
        path = Path(text)
        require(path.is_absolute() and path != scratch and scratch in path.parents
                and ".." not in path.parts and str(path) == text and str(path.parent) == root and path.parent != scratch)
    # The reader reopens the buyer's store. Equal free-space totals alone
    # can hide different reservations and database limits.
    policy = spending["filePolicy"]
    require(type(policy) is dict and set(policy) == {"expectedDevice", "reservedBytes", "maxDatabaseBytes"}
            and canonical_line(signer["filePolicy"]) == canonical_line(policy))
    require(recovery["payerOptions"]["databasePath"] == payer["databasePath"]
            and recovery["payerOptions"]["allowedRoot"] == payer["allowedRoot"]
            and signer["storageProfile"]["databasePath"] == spending["storageProfile"]["databasePath"]
            and signer["allowedRoot"] == spending["allowedRoot"]
            and recovery["backendOptions"]["databasePath"] == service["databasePath"]
            and journal["journal"] == provider["journal"])
    observer_text = provider["funding"]["observerRoot"]
    observer_root = Path(observer_text)
    require(observer_root.is_absolute() and scratch in observer_root.parents
            and ".." not in observer_root.parts and str(observer_root) == observer_text)
    activation = json.loads(data["providerActivation"], object_pairs_hook=unique_json_members)
    observer_name = activation["argument"]["observerFileName"]
    require(type(observer_name) is str and re.fullmatch(r"funding-observer-[a-f0-9]{64}\.sqlite", observer_name))
    observer_database = observer_root / observer_name
    roots = [Path(root) for _, root in selected]
    spending_root = Path(spending["allowedRoot"])
    journal_root = Path(provider["journal"]["allowedRoot"])
    # The spending owner refuses any foreign entry, including a later store or journal.
    require(roots.count(spending_root) == 1 and observer_root != spending_root)
    directories = {root: private_store_directory(root) for root in sorted(set(roots) | {observer_root})}
    require(str(directories[spending_root].st_dev) == spending["filePolicy"]["expectedDevice"]
            == journal["expectedDevice"] == str(directories[journal_root].st_dev))
    require(all(next(root.iterdir(), None) is None for root in (spending_root, observer_root)))
    # Intake creates the selected observer during funding, after the other
    # owners have started. Include it in both admission and stopped recovery.
    databases = tuple(Path(path) for path, _ in selected[:-1]) + (observer_database,)
    planned = (*databases, Path(journal_directory))
    for database in (Path(payer["databasePath"]), Path(intake["databasePath"]), observer_database):
        check_reserved_siblings(database, allow_journal=False)
        require(not any(str(path).startswith(str(database) + "-") for path in planned))
    storage_names = [path.with_name(path.name + suffix) for path in databases for suffix in ("", *SQLITE_SIDECARS)]
    storage_names.append(Path(journal_directory))
    require(len(set(storage_names)) == len(storage_names)
            and all(optional_lstat(path) is None for path in storage_names))
    return databases


def spending_required_bytes(policy):
    # The file-only check cannot launch Node. Compare this projection with
    # the product's captured file profile in the subsequent preflight.
    limit, reserved = policy["maxDatabaseBytes"], policy["reservedBytes"]
    require(type(limit) is int and 65536 <= limit <= 4194304 and limit % 4096 == 0)
    require(type(reserved) is str and re.fullmatch(r"0|[1-9][0-9]{0,18}", reserved) is not None)
    required = 10 * 1024**3 + int(reserved) + 2 * limit + 65536
    require(required <= 2**63 - 1)
    return required


class CapacityError(ValueError):
    """A valid space observation fell short of the selected byte requirement."""

    def __init__(self, required, available, *, stage=None):
        require(type(required) is int and type(available) is int and 0 <= available < required)
        super().__init__("API_CREDIT_LINUX_ACCEPTANCE_REFUSED")
        self.stage = stage
        self.required_bytes = required
        self.available_bytes = available
        self.shortfall_bytes = required - available


def require_capacity(required, available, *, stage=None):
    if available < required:
        raise CapacityError(required, available, stage=stage)


def spending_available_bytes(spending):
    # The caller has already confined this directory to the selected task.
    root = Path(spending["allowedRoot"])
    info = root.lstat()
    require(stat.S_ISDIR(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o700
            and info.st_uid == os.getuid() and str(info.st_dev) == spending["filePolicy"]["expectedDevice"])
    space = os.statvfs(root)
    # statvfs counts fragments. The Node owner uses statfs block size.
    # When they differ, require both measurements to cover the selection.
    require(all(type(value) is int for value in (space.f_frsize, space.f_bsize, space.f_bavail)))
    require(space.f_frsize > 0 and space.f_bsize > 0 and space.f_bavail >= 0)
    require(space.f_bavail * space.f_bsize <= 2**63 - 1)
    return space.f_bavail * min(space.f_frsize, space.f_bsize)


class _StoreCapacity:
    """One owner samples the spending device before launch, during supervision and after join."""

    def __init__(self, spending):
        self.spending = spending
        self.required = spending_required_bytes(spending["filePolicy"])
        self.journals = None
        self.samples = 0
        self.minimum = None

    def check(self, stage, extra=0):
        require(type(extra) is int and extra >= 0)
        available = spending_available_bytes(self.spending)
        require_capacity(self.required + extra, available, stage=stage)
        self.samples += 1
        if self.minimum is None or available < self.minimum:
            self.minimum = available
            self.minimum_stage = stage

    def waiting(self, done, stage):
        if done.wait(0.01):
            return False
        self.check(stage)
        if self.journals is not None:
            self.journals.sample()
        return True

    def summary(self):
        require(self.samples > 0)
        return dict(samples=self.samples, baseRequiredBytes=str(self.required),
                    minimumAvailableBytes=str(self.minimum), minimumStage=self.minimum_stage)


def absolute_host_path(text):
    require(type(text) is str and "\0" not in text)
    path = Path(text)
    require(path.anchor == "/" and ".." not in path.parts and str(path) == text)
    return path


def prepare_host_inputs(selection, digest, mark_stage, *, task_scratch=None):
    """Collect the machine-dependent fields before building profiles or a manifest."""
    require(sys.platform == "linux" and type(selection) is dict
            and set(selection) == {"version", "nodePath", "spendingRoot", "journalRoot",
                                   "reservedBytes", "maxDatabaseBytes"}
            and type(selection["version"]) is int and selection["version"] == 1)

    node = absolute_host_path(selection["nodePath"])
    # A managed task owner has a scratch path directly. Only a foreground
    # command is guaranteed to receive it in the environment.
    if task_scratch is None:
        scratch = absolute_host_path(os.environ["SPV_TASK_SCRATCH"])
    else:
        scratch = absolute_host_path(str(task_scratch))
        require(os.environ.get("SPV_TASK_SCRATCH", str(scratch)) == str(scratch))
    spending = absolute_host_path(selection["spendingRoot"])
    journal = absolute_host_path(selection["journalRoot"])
    require(scratch in spending.parents and scratch in journal.parents and spending != journal)
    policy = {key: selection[key] for key in ("reservedBytes", "maxDatabaseBytes")}
    required = spending_required_bytes(policy)

    def observe():
        mark_stage("HOST_DIRECTORIES")
        task = private_store_directory(scratch)
        store = private_store_directory(spending)
        ledger = private_store_directory(journal)
        require(next(spending.iterdir(), None) is None)
        mark_stage("HOST_DEVICE")
        require(0 <= store.st_dev <= 2**63 - 1 and store.st_dev == ledger.st_dev)
        return tuple((info.st_dev, info.st_ino) for info in (task, store, ledger))

    before = observe()
    policy["expectedDevice"] = str(before[1][0])
    mark_stage("RUNTIME_PIN")
    runtime = binary_pin(node)
    mark_stage("SPENDING_SPACE_READ")
    available = spending_available_bytes({"allowedRoot": str(spending), "filePolicy": policy})
    after = observe()
    mark_stage("HOST_IDENTITY")
    require(before == after)
    mark_stage("SPENDING_CAPACITY")
    require_capacity(required, available)
    return dict(version=1, status="HOST_INPUTS_PREPARED", selectionSha256=digest, runtimeBinaryPin=runtime,
                filePolicy=policy, requiredFreeBytes=str(required), availableBytes=str(available),
                applicationProgramsExecuted=0, nativeAcceptance="NOT_ESTABLISHED")


def spending_device_observation(path, cap, expected_device):
    directory = path.parent.lstat()
    require(stat.S_ISDIR(directory.st_mode))
    if str(directory.st_dev) != expected_device:
        return "OTHER_DIRECTORY_DEVICE"
    if checked_stat(path, cap, True).st_dev != directory.st_dev:
        return "FILE_DEVICE_DIFFERS"
    return "MATCH"


def encode_probe_selection(selection):
    return json.dumps(selection, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def probe_prefix(maximum_open_ms):
    require(type(maximum_open_ms) is int and 1 <= maximum_open_ms <= 120000)
    return b'{"version":1,"maximumOpenMs":%d,"selection":' % maximum_open_ms


def probe_payload_parts(stage, selection_bytes, maximum_open_ms):
    parts = (probe_prefix(maximum_open_ms), selection_bytes, b"}")
    require(sum(map(len, parts)) <= PROBE_INPUT_CAPS[stage])
    return parts


def prepare_probe_inputs(data, total_ms):
    # Encode the selected strings once. The two ledger observations must
    # receive identical input bytes apart from their opening allowance.
    provider = {key: data[key].decode("utf-8") for key in PROVIDER_INPUT}
    ledger = encode_probe_selection(provider)
    selections = {
        "payer-setup": encode_probe_selection({"runProfile": provider["runProfile"]}),
        "ledger-before": ledger,
        "ledger-after": ledger,
        "service-negatives": encode_probe_selection({**provider, "negativeProfile": data["negativeProfile"].decode("utf-8")}),
        "observer-preparation": encode_probe_selection({key: data[key].decode("utf-8") for key in OBSERVER_INPUT}),
    }
    # The total allowance has at least as many digits as any remaining one.
    maximum_bytes = {stage: sum(map(len, probe_payload_parts(stage, selection, total_ms)))
                     for stage, selection in selections.items()}
    return selections, maximum_bytes


class PreflightRefused(ValueError):
    def __init__(self, marker):
        self.stage = PREFLIGHT_REFUSALS[marker]
        super().__init__(self.stage)


class ProbeHistoryBudgetRefused(ValueError):
    """No probe child has started. Leave the live peers available for close."""


class ProbePurchaseWindowRefused(ValueError):
    """No service probe is outstanding. Withhold the result even after normal peer close."""


def probe_ms_before_history(report, remaining_ms, reserved_ms):
    # The envelope itself requires at least one whole millisecond.
    if remaining_ms <= reserved_ms:
        report.update(historyBudgetRefused=True, remainingWholeMs=max(0, remaining_ms),
                      minimumRecoveryBootstrapMs=MIN_HISTORY_BOOTSTRAP_MS,
                      reservedServicePauseMs=reserved_ms - MIN_HISTORY_BOOTSTRAP_MS)
        raise ProbeHistoryBudgetRefused()
    return remaining_ms - reserved_ms


def begin_launch(report, deadline, *, minimum_ms=0, reserved_ms=0):
    # Use this same observation for admission and the child's allowance.
    started = time.monotonic()
    remaining = int((deadline - started) * 1000)
    if reserved_ms:
        remaining = probe_ms_before_history(report, remaining, reserved_ms)
    if remaining < minimum_ms:
        report.update(remainingWholeMs=max(0, remaining), minimumLaunchMs=minimum_ms)
        raise ValueError("API_CREDIT_LINUX_ACCEPTANCE_REFUSED")
    require(started < deadline)
    report["launchEntered"] = True
    return started, remaining


def waited_child_usage():
    # Only the Linux execution path needs these optional counters.
    try:
        import resource
        usage = resource.getrusage(resource.RUSAGE_CHILDREN)
        return dict(userCpuUs=round(usage.ru_utime * 1_000_000), systemCpuUs=round(usage.ru_stime * 1_000_000),
                    ru_inblock=usage.ru_inblock, ru_oublock=usage.ru_oublock)
    except (ImportError, OSError, AttributeError, ValueError, OverflowError):
        return None


def usage_delta(before, after):
    if before is None or after is None:
        return None
    delta = {key: after[key] - value for key, value in before.items()}
    return delta if all(value >= 0 for value in delta.values()) else None


def recheck_launch_pins(repo, source_pins, node, runtime_pin):
    """Measure the existing source and runtime checks without caching either."""
    before = time.monotonic()
    verify_sources(repo, source_pins)
    require(binary_pin(node) == runtime_pin)
    return before, time.monotonic()


def elapsed_since_us(started):
    # Observations only. Keep all admission decisions on the unrounded clock.
    return round((time.monotonic() - started) * 1_000_000)


def bounded_stage(node, repo, outdir, payload, deadline, environment, stage, peer=None, *, refusal=False,
                  observer_window=None, package_files=None):
    # Popen.communicate/run timeout helpers are deliberately avoided: run's
    # timeout can kill the child, and communicate accumulates complete output.
    commands = {"preflight": (PREFLIGHT,), "ledger-before": (LEDGER_PROBE,), "ledger-after": (LEDGER_PROBE,),
                "service-negatives": (NEGATIVE_PROBE,), "observer-preparation": (OBSERVER_PREPARATION,),
                "payer-setup": (PAYER_SETUP,), SPV_STAGE: (SPV_ENTRY, "--observe")}
    if stage in ADMISSION_ROLES:
        require(payload == (ADMISSION_ROLES[stage] + "\n").encode("ascii"))
        commands[stage] = ("--no-addons", "--no-experimental-sqlite", PACKAGE_ADMISSION)
    if stage in ("package-links", "package-exports"):
        linking = stage == "package-links"
        require(payload == (b"link\n" if linking else b"exports\n"))
        require(linking or package_files is not None)
        vm = ("--experimental-vm-modules", "--disable-warning=ExperimentalWarning") if linking else ()
        commands[stage] = (
            "--no-addons", "--no-experimental-sqlite", "--experimental-import-meta-resolve", *vm, "--permission",
            "--allow-fs-read=src", "--allow-fs-read=qualification",
            "--allow-fs-read=" + DEPENDENCY_CONTRACT, "--allow-fs-read=node_modules",
            "--allow-fs-read=package.json", "--allow-fs-read=package-lock.json", PACKAGE_LINKER,
            "--managed-links" if linking else "--managed-exports",
        )
    require(stage in commands)
    if refusal:
        require(stage in ("preflight", "ledger-before"))
        commands[stage] += ("--handoff-refusal",)
    require((peer is not None) == (stage in ("service-negatives", "observer-preparation")))
    require((observer_window is not None) == (stage == "observer-preparation"))
    if stage == SPV_STAGE:
        require(type(payload) is bytes and 0 < len(payload) <= SPV_INPUT_CAP)
    require(time.monotonic() < deadline)
    report = dict(status="UNKNOWN", pid=None, signalsSent=0, childExit=None, childObservedLive=None,
                  launchEntered=False, launchReturned=False, inputPipeClosedEarly=False, outputEOF=False)
    child = None
    offset = 0
    diagnostics = bytearray()
    sizes = {"stdout": 0, "stderr": 0}
    # Reserve all evidence files before acquiring a process.
    require(package_files is None or stage in ADMISSION_ROLES or stage in ("package-links", "package-exports", "preflight"))
    capture = hashlib.sha256() if package_files is not None else None
    open_output = evidence_writer(outdir) if package_files is None else package_files.open
    report_file = open_output(outdir / (stage + ".process.private.json"))
    try:
        with ExitStack() as owned:
            out = owned.enter_context(open_output(outdir / (stage + ".stdout.private.json")))
            err = owned.enter_context(open_output(outdir / (stage + ".stderr.private.bin")))
            selector = selectors.DefaultSelector()
            owned.callback(selector.close)
            extra = {}
            if stage == "preflight" and isinstance(outdir, _ExecutionOutputs) and outdir.files.mode in ("payer-only", "owner-stores"):
                require(not refusal)
                commands[stage] += ("--initial-journal-state",)
            if (stage == "payer-setup" and isinstance(outdir, _ExecutionOutputs)
                    and outdir.files.mode in ("payer-only", "owner-stores")):
                fds = outdir.payer_descriptors(owned)
                commands[stage] += ("--owner-create", *map(str, fds))
                extra["pass_fds"] = fds
            if peer is not None:
                peer.require_running()
            if stage in PROBE_INPUT_CAPS:
                reserved_ms = 0
                if observer_window is not None:
                    reserved_ms = MIN_HISTORY_BOOTSTRAP_MS + BUYER_SERVICE_PAUSE_MS
                elif not refusal and stage in ("service-negatives", "ledger-before"):
                    reserved_ms = MIN_HISTORY_BOOTSTRAP_MS
                opening_ms = remaining_whole_ms(deadline)
                if reserved_ms:
                    opening_ms = probe_ms_before_history(report, opening_ms, reserved_ms)
                parts = probe_payload_parts(stage, payload, opening_ms)
                payload = memoryview(bytearray().join(parts))
                # Framing can copy up to 9 MiB. Only the decimal allowance
                # can shrink. Right-align its prefix without moving the selection.
                if observer_window is not None:
                    require_observer_window(observer_window, report, BUYER_SERVICE_PAUSE_MS)
                launch_start, available = begin_launch(report, deadline, minimum_ms=1, reserved_ms=reserved_ms)
                if available < opening_ms:
                    prefix = probe_prefix(available)
                    payload = payload[len(parts[0]) - len(prefix):]
                    payload[:len(prefix)] = prefix
            else:
                launch_start, _ = begin_launch(report, deadline)
            child = subprocess.Popen([str(node), *commands[stage]], cwd=repo, env=environment,
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                     close_fds=True, shell=False, **extra)
            report.update(pid=child.pid, launchReturned=True)
            pipes = (child.stdin, child.stdout, child.stderr)
            for stream in pipes:
                owned.callback(stream.close)
            streams = {child.stdout.fileno(): (out, "stdout", 8192 if stage == "preflight" else 4096), child.stderr.fileno(): (err, "stderr", 128 if stage == "preflight" else 65536)}
            for stream in pipes:
                os.set_blocking(stream.fileno(), False)
            selector.register(child.stdin, selectors.EVENT_WRITE)
            for fd in streams:
                selector.register(fd, selectors.EVENT_READ)
            owned_fds = {child.stdin.fileno(), *streams}
            while any(fd in selector.get_map() for fd in owned_fds):
                require(time.monotonic() < deadline)
                if peer is not None:
                    peer.require_running(); peer.watch(selector)
                for key, events in selector.select(min(0.05, max(0, deadline - time.monotonic()))):
                    require(time.monotonic() < deadline)
                    if peer is not None and key.fd in peer.read_fds():
                        peer.pump_read(key.fd)
                        continue
                    if events & selectors.EVENT_WRITE:
                        try:
                            count = os.write(key.fd, memoryview(payload)[offset:])
                        except BlockingIOError:
                            continue
                        except BrokenPipeError:
                            # Retain bounded diagnostic output from an early refusal.
                            report["inputPipeClosedEarly"] = True
                            selector.unregister(key.fileobj)
                            child.stdin.close()
                            continue
                        require(count > 0)
                        offset += count
                        if offset == len(payload):
                            selector.unregister(key.fileobj)
                            child.stdin.close()
                        continue
                    target, label, cap = streams[key.fd]
                    try:
                        chunk = os.read(key.fd, 4096)
                    except BlockingIOError:
                        continue
                    if not chunk:
                        selector.unregister(key.fd)
                        continue
                    accepted = chunk[:max(0, cap - sizes[label])]
                    sizes[label] += len(chunk)
                    require(target.write(accepted) == len(accepted) and sizes[label] <= cap)
                    if label == "stderr":
                        diagnostics.extend(accepted)
                    elif capture is not None:
                        capture.update(accepted)
            report["outputEOF"] = True
            remaining = deadline - time.monotonic()
            require(remaining > 0)
            child_exit = child.wait(timeout=remaining)
            report.update(childExit=child_exit, childObservedLive=False, launchToExitUs=elapsed_since_us(launch_start))
            require(offset == len(payload) and not report["inputPipeClosedEarly"])
            # Attribute only a complete refusal from this child. Never relay stderr or exception text.
            if stage == "preflight" and child_exit == 1 and sizes["stdout"] == 0 and time.monotonic() < deadline:
                marker = bytes(diagnostics)
                if marker in PREFLIGHT_REFUSALS and (refusal or PREFLIGHT_REFUSALS[marker] != "PREFLIGHT_HANDOFF"):
                    error = PreflightRefused(marker)
                    report["refusalStage"] = error.stage
                    raise error
            if (stage == "service-negatives" and child_exit == 1 and sizes["stdout"] == 0
                    and diagnostics == b"API_CREDIT_LINUX_NEGATIVE_PROBE_WINDOW_REFUSED\n"):
                report["purchaseWindowRefused"] = True
                raise ProbePurchaseWindowRefused()
            require(child_exit == 0)
            if stage in ("ledger-before", "ledger-after", "observer-preparation", "payer-setup"):
                require(matches_sqlite_diagnostics(child.pid, diagnostics, b""))
            else:
                require(not diagnostics)
            if peer is not None: peer.require_running()
        require(time.monotonic() < deadline)
        report["status"] = "BOUNDED_STAGE_PROCESS_PASS"
    finally:
        with report_file:
            try:
                if child is not None and report["childObservedLive"] is None:
                    child_exit = child.poll()
                    report.update(childExit=child_exit, childObservedLive=child_exit is None)
            finally:
                report.update(inputBytesWritten=offset, stdoutBytes=sizes["stdout"], stderrBytes=sizes["stderr"])
                write_json(report_file, report)
    if capture is not None:
        return {stage + ".process.private.json": pin(canonical_line(report)),
                stage + ".stdout.private.json": dict(bytes=sizes["stdout"], sha256=capture.hexdigest()),
                stage + ".stderr.private.bin": pin(b"")}


def reject_json_constant(_value):
    raise ValueError("Non-JSON numeric constant")


def read_service_refusals(raw, preflight):
    # V6 commits to the three ordered request and authorization pins. Use the
    # already checked input pins, excluding the separate V7 public offer test.
    require(raw.endswith(b"\n") and raw.count(b"\n") == 1 and b"\r" not in raw)
    result = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_json_members,
                        parse_constant=reject_json_constant)
    require(type(result) is dict and type(result.get("observations")) is list
            and len(result["observations"]) == len(SERVICE_REFUSAL_KINDS))
    cases = []
    for kind, row in zip(SERVICE_REFUSAL_KINDS, result["observations"]):
        require(type(row) is dict)
        require_pin(row.get("requestPin"), 1, 4096)
        require_pin(row.get("authorizationPin"), 1, 1024)
        cases.append(dict(kind=kind, requestPin=row["requestPin"], authorizationPin=row["authorizationPin"]))
    selection = dict(providerSelectionDigest=preflight["providerSelectionDigest"], cases=cases,
                     inputPins={k: preflight["inputPins"][k] for k in (*PROVIDER_INPUT, "negativeProfile")})
    digest = pin(canonical_line(selection)[:-1])["sha256"]
    require(digest == preflight["negativeSelectionDigest"])
    body = pin(b'{"error":"unauthorized"}')
    expected = dict(version=6, status="SERVICE_NEGATIVE_REPLIES_MATCHED", selectionDigest=digest,
                    negativeRequests=3, observations=[dict(case, statusCode=401, bodyPin=body) for case in cases],
                    authority="NONE", mayDispatchFunding=False, additionalGrant=False, mayRetry=False,
                    physicalRelease="NOT_ESTABLISHED", negativeServiceAcceptance="NOT_ESTABLISHED",
                    changedOfferAcceptance="NOT_ESTABLISHED", differentPaymentIdentityAcceptance="NOT_ESTABLISHED",
                    G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED")
    # Compare complete records including JSON number and boolean types.
    require(canonical_line(result) == canonical_line(expected))
    return result


def require_history_record(record, version_field, fields):
    require(type(record) is dict and set(record) == {version_field, *fields}
            and type(record[version_field]) is int and record[version_field] == 1)


def require_provider_intake(observed, expectation):
    intake = observed["providerIntake"]
    require(type(intake) is dict and set(intake) == {"status", "originals", "transactionHash", "boundRowDigest",
            "officialRecordSha256", "officialPhase", "purchaseRequirementsSha256", "paymentPayloadSha256",
            "atomicSnapshot", "storeCloseReturned", "authority"})
    require(intake["status"] == "PROVIDER_ORIGINAL_INTAKE_MATCHED" and type(intake["originals"]) is int
            and intake["originals"] == 1 and intake["officialPhase"] == "SETTLED"
            and intake["transactionHash"] == expectation["transactionHash"]
            and intake["purchaseRequirementsSha256"] == expectation["purchaseRequirementsSha256"]
            and intake["paymentPayloadSha256"] == expectation["paymentPayloadSha256"]
            and intake["atomicSnapshot"] is True and intake["storeCloseReturned"] is True
            and intake["authority"] == "NONE"
            and type(intake["boundRowDigest"]) is str and re.fullmatch(r"sha256:[a-f0-9]{64}", intake["boundRowDigest"])
            and type(intake["officialRecordSha256"]) is str and re.fullmatch(r"[a-f0-9]{64}", intake["officialRecordSha256"]))


def require_stopped_provider_files(pairs, provider_ids):
    require(tuple(database[:2] for database, _journal in pairs) == provider_ids)


def refusal_provider_stage(node, repo, outdir, payload, deadline, environment, manifest, expected_node,
                           paths, expectation, startup, provider_ids):
    # Only these two stopped provider stores are selected. No buyer reopen
    # or grant lookup may follow a held buyer session.
    _, _, service, intake, _ = paths

    def identities():
        return database_identities((service, intake), (intake,))

    verify_sources(repo, manifest["sourcePins"])
    require(binary_pin(node) == expected_node)
    before = identities()
    require_stopped_provider_files(before, provider_ids)
    bounded_stage(node, repo, outdir, payload, deadline, environment, "ledger-before", refusal=True)
    raw = read_evidence(outdir, "ledger-before.stdout.private.json", 4096)
    observed = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    require_provider_intake(observed, expectation)
    require(raw == canonical_line(dict(
        version=1, status="HANDOFF_REFUSAL_STOPPED_PROVIDER_MATCHED",
        providerSelectionDigest=expectation["providerSelectionDigest"],
        ledger=dict(revision=2, offers=1, grants=0, requests=0, executions=0, pins=startup,
                    atomicSnapshot=True, storeCloseReturned=True),
        providerIntake=observed["providerIntake"], snapshotAtomicAcrossStores=False, physicalRelease="NOT_ESTABLISHED",
        authority="NONE", G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED")))
    require(identities() == before and time.monotonic() < deadline)
    return observed


def ledger_stage(node, repo, outdir, payload, deadline, environment, stage, expected_node, source_pins, expectation):
    verify_sources(repo, source_pins); require(binary_pin(node) == expected_node)
    bounded_stage(node, repo, outdir, payload, deadline, environment, stage)
    observed = json.loads(read_evidence(outdir, stage + ".stdout.private.json", 4096),
                          object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    selection_digest = expectation["signerSelectionDigest"]
    require(type(observed) is dict and set(observed) == {
        "version", "status", "selectionDigest", "providerSelectionDigest", "snapshotAtomicAcrossStores",
        "authority", "G1Acceptance", "G2Acceptance", "providerIntake", "ledger", "fundingLookups", "payerHistory", "spending", "signer"})
    require(type(observed["version"]) is int and observed["version"] == 8
            and observed["status"] == "LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED"
            and observed["selectionDigest"] == selection_digest
            and observed["providerSelectionDigest"] == expectation["providerSelectionDigest"]
            and observed["snapshotAtomicAcrossStores"] is False and observed["authority"] == "NONE")
    lookups = observed["fundingLookups"]
    require(type(lookups) is dict and set(lookups) == {
        "original", "otherTransaction", "otherIntent", "snapshotMatched", "atomicAcrossReads"})
    require(lookups["original"] == "RECORDED" and lookups["otherTransaction"] == lookups["otherIntent"] == "NOT_RECORDED"
            and lookups["snapshotMatched"] is True and lookups["atomicAcrossReads"] is False)
    require_provider_intake(observed, expectation)
    ledger = observed["ledger"]; spending = observed["spending"]
    require_history_record(ledger, "ledgerAcceptanceVersion", {
        "status", "selectionDigest", "revision", "ledgerDigest", "executionDigest", "receiptCodesDigest",
        "grants", "requests", "successfulExecutions", "totalUnits", "consumedUnits", "heldUnits", "availableUnits",
        "authority", "mayDispatchService", "serviceDelivery", "atomicSnapshot", "storeCloseReturned",
        "physicalRelease", "G1Acceptance", "G2Acceptance"})
    require_history_record(spending, "spendingAcceptanceVersion", {
        "status", "selectionDigest", "budgetSelectionDigest", "spendingDigest", "revision", "records",
        "spent", "unresolved", "totalExposure", "dailyExposure", "observationDay", "daySource", "authority",
        "mayPrepareFunding", "mayDispatchService", "atomicSnapshot", "physicalRelease", "storeCloseReturned",
        "G1Acceptance", "G2Acceptance"})
    require(all(row["G1Acceptance"] == row["G2Acceptance"] == "NOT_ESTABLISHED"
                for row in (observed, ledger, spending)))
    # Each original costs one unit. Replay and the fresh read must preserve
    # the independently selected purchase, including any unused balance.
    require(all(type(ledger.get(key)) is int for key in (
        "revision", "grants", "requests", "successfulExecutions", "totalUnits", "consumedUnits", "heldUnits", "availableUnits")))
    require(ledger["revision"] == CLEAN_LEDGER_REVISION
            and ledger["totalUnits"] == expectation["totalUnits"] and ledger["heldUnits"] == 0
            and ledger["consumedUnits"] == DISTINCT_SERVICE_REQUESTS
            and ledger["availableUnits"] == expectation["totalUnits"] - DISTINCT_SERVICE_REQUESTS)
    require(all(type(ledger.get(key)) is str and re.fullmatch(r"[a-f0-9]{64}", ledger[key])
                for key in ("ledgerDigest", "executionDigest", "receiptCodesDigest")))
    require(ledger["status"] == "LEDGER_OBSERVATION_MATCHED" and ledger["storeCloseReturned"] is True
            and ledger["mayDispatchService"] is False and ledger["serviceDelivery"] == "NOT_ESTABLISHED"
            and ledger["selectionDigest"] == expectation["ledgerSelectionDigest"]
            and ledger["authority"] == "NONE" and ledger["grants"] == 1
            and ledger["requests"] == ledger["successfulExecutions"] == DISTINCT_SERVICE_REQUESTS
            and ledger["physicalRelease"] == "NOT_ESTABLISHED" and ledger["atomicSnapshot"] is True)
    payer = observed["payerHistory"]
    require(type(payer) is dict and set(payer) == {"status", "requests", "fundingCheckpointSha256",
            "fundingRevision", "ambiguityLatched", "historyDigest", "ownerEpoch", "storeCloseReturned", "authority"})
    require(payer["status"] == "PAYER_REQUEST_HISTORY_MATCHED" and type(payer["requests"]) is int
            and payer["requests"] == ledger["requests"] and payer["storeCloseReturned"] is True
            and payer["authority"] == "NONE" and type(payer["ownerEpoch"]) is int
            and payer["ownerEpoch"] == CLEAN_PAYER_EPOCH
            and type(payer["fundingRevision"]) is int and payer["fundingRevision"] == CLEAN_FUNDING_REVISION
            and payer["ambiguityLatched"] is False
            and payer["fundingCheckpointSha256"] == expectation["fundingCheckpointSha256"]
            and type(payer["historyDigest"]) is str and re.fullmatch(r"sha256:[a-f0-9]{64}", payer["historyDigest"]))
    require(all(type(spending[key]) is int for key in ("records", "spent", "unresolved", "revision", "observationDay"))
            and spending["revision"] == CLEAN_SPENDING_REVISION and 0 <= spending["observationDay"] <= 2147483647
            and type(spending["spendingDigest"]) is str and re.fullmatch(r"[a-f0-9]{64}", spending["spendingDigest"])
            and spending.get("totalExposure") == expectation["amount"]
            and spending.get("dailyExposure") == expectation["amount"])
    require(spending["status"] == "SPENDING_OBSERVATION_MATCHED" and spending["selectionDigest"] == selection_digest
            and spending["budgetSelectionDigest"] == expectation["budgetSelectionDigest"]
            and spending["storeCloseReturned"] is True and spending["authority"] == "NONE"
            and spending["records"] == spending["spent"] == 1 and spending["unresolved"] == 0
            and spending["physicalRelease"] == "NOT_ESTABLISHED" and spending["atomicSnapshot"] is False
            and spending["daySource"] == "RECORDED_HISTORY_ONLY" and spending["mayPrepareFunding"] is False
            and spending["mayDispatchService"] is False)
    signer = observed["signer"]
    require_history_record(signer, "signerAcceptanceVersion", {
        "status", "historyDigest", "grantQueryRecordSha256", "existingFileProfile", "sharedExistingFileOwner",
        "storeCloseReturned", "agePolicyCheckedByOwner", "authority", "mayStartPayment", "maySignPayment",
        "mayDispatchFunding", "mayDispatchService", "automaticRetry", "signatureValidation",
        "physicalRelease", "signerResponseLoss"})
    require(signer["grantQueryRecordSha256"] == expectation["expectedGrantQueryRecordSha256"]
            and signer["historyDigest"] == expectation["expectedSignerHistoryDigest"])
    require(signer["status"] == "SIGNED_HISTORY_OBSERVATION_MATCHED" and signer["sharedExistingFileOwner"] is True
            and signer["storeCloseReturned"] is True and signer["existingFileProfile"] == "GRANT_RECOVERY_V1"
            and signer["agePolicyCheckedByOwner"] is True and signer["authority"] == "NONE"
            and signer["mayStartPayment"] is False and signer["automaticRetry"] is False
            and signer["maySignPayment"] is False and signer["mayDispatchFunding"] is False
            and signer["mayDispatchService"] is False and signer["physicalRelease"] == "NOT_ESTABLISHED"
            and signer["signatureValidation"] == "NOT_PERFORMED" and signer["signerResponseLoss"] == "NOT_ESTABLISHED")
    return observed


class RpcFixtureProcess:
    """Observe one local fixture child through startup, funding and EOF closure."""

    log_caps = {"stdout": 4096, "stderr": 8192}

    def __init__(self, outdir, deadline, rpc_pin, expected_calls):
        self.outdir, self.deadline = outdir, deadline
        self.owned = ExitStack()
        self.child = self.report_file = None
        self.streams = {}
        self.stdout = bytearray()
        status = dict(fixtureSha256=rpc_pin["sha256"])
        counts = {route: dict(expected=count, matched=count) for route, count in expected_calls.items()}
        self.ready = canonical_line(dict(status="LOOPBACK_RPC_READY", **status))
        matched = dict(**status, counts=counts, complete=True, refused=False)
        self.checkpoint = self.ready + canonical_line(dict(status="LOOPBACK_RPC_FUNDING_MATCHED", pendingReplies=0, **matched))
        self.result = dict(status="LOOPBACK_RPC_TRANSCRIPT_MATCHED", **matched)
        self.terminal = self.checkpoint + canonical_line(self.result)
        require(len(self.terminal) <= self.log_caps["stdout"])
        self.report = dict(status="UNKNOWN", **status, pid=None, childExit=None, childObservedLive=None,
                           launchEntered=False, launchReturned=False, readyMatched=False, fundingCheckpointMatched=False,
                           controlClosed=False, stdoutBytes=0, stderrBytes=0)

    def start(self, node, repo, scratch, environment, source_pins, runtime_pin, fixtures, *, before_launch):
        """Return the pin check interval only after the RPC fixture is ready."""
        open_output = evidence_writer(self.outdir)
        self.report_file = self.owned.enter_context(open_output(self.outdir / "rpc-fixture.process.private.json"))
        logs = {name: self.owned.enter_context(open_output(self.outdir / f"rpc-fixture.{name}.private.bin"))
                for name in self.log_caps}
        with ExitStack() as inputs:
            descriptors = {}
            for name, cap in RPC_DESCRIPTOR_CAPS.items():
                path = scratch / FILES[name]
                info = check_rpc_descriptor_file(path, cap, fixtures[name])
                fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
                inputs.callback(os.close, fd)
                require(3 <= fd <= 1023)
                actual = os.fstat(fd)
                require(actual.st_nlink == 1 and identity(actual) == identity(info))
                descriptors[name] = fd
            pin_interval = recheck_launch_pins(repo, source_pins, node, runtime_pin)
            require(time.monotonic() < self.deadline)
            before_launch()
            fixture_fd, tls_fd = descriptors["rpcFixture"], descriptors["rpcTls"]
            launch_start, _ = begin_launch(self.report, self.deadline)
            self.child = subprocess.Popen([str(node), RPC_FIXTURE_SERVER,
                "--fixture-fd", str(fixture_fd), "--fixture-sha256", fixtures["rpcFixture"]["sha256"],
                "--tls-fd", str(tls_fd), "--tls-sha256", fixtures["rpcTls"]["sha256"]],
                cwd=repo, env=environment, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                pass_fds=(fixture_fd, tls_fd), close_fds=True, shell=False)
            self.report.update(launchReturned=True, pid=self.child.pid)
            for stream in (self.child.stdin, self.child.stdout, self.child.stderr):
                self.owned.callback(stream.close)
            for name, log in logs.items():
                fd = getattr(self.child, name).fileno()
                os.set_blocking(fd, False)
                self.streams[fd] = (name, log)
        self.observe(self.ready, self.deadline, closing=False)
        self.report.update(readyMatched=True, launchToReadyUs=elapsed_since_us(launch_start))
        return pin_interval

    def require_running(self):
        require(time.monotonic() < self.deadline and not self.report["controlClosed"]
                and len(self.streams) == 2 and self.child.poll() is None)

    def observe(self, expected, deadline, *, closing):
        with selectors.DefaultSelector() as selector:
            for fd in self.streams:
                selector.register(fd, selectors.EVENT_READ)
            while self.streams and (closing or self.stdout != expected):
                remaining = deadline - time.monotonic()
                require(remaining > 0)
                for key, _ in selector.select(min(remaining, 0.05)):
                    require(time.monotonic() < deadline)
                    label, log = self.streams[key.fd]
                    try:
                        chunk = os.read(key.fd, 4096)
                    except BlockingIOError:
                        continue
                    if not chunk:
                        selector.unregister(key.fd)
                        del self.streams[key.fd]
                        continue
                    field = label + "Bytes"
                    accepted = chunk[:max(0, self.log_caps[label] - self.report[field])]
                    require(log.write(accepted) == len(accepted))
                    log.flush()
                    self.report[field] += len(chunk)
                    require(self.report[field] <= self.log_caps[label])
                    if label == "stdout":
                        self.stdout.extend(accepted)
                if expected is not None:
                    require(expected.startswith(self.stdout) and self.report["stderrBytes"] == 0)
                if not closing:
                    self.require_running()
        if expected is not None:
            require(self.stdout == expected and self.report["stderrBytes"] == 0)
        if not closing:
            self.require_running()

    def observe_funding(self):
        require(self.report["readyMatched"] and not self.report["fundingCheckpointMatched"])
        self.observe(self.checkpoint, self.deadline, closing=False)
        self.report["fundingCheckpointMatched"] = True

    def close_control(self):
        if not self.report["controlClosed"]:
            self.child.stdin.close()
            self.report["controlClosed"] = True

    def wait_after_close(self, expected, deadline):
        self.observe(expected, deadline, closing=True)
        remaining = deadline - time.monotonic()
        require(remaining > 0)
        code = self.child.wait(timeout=remaining)
        self.report.update(childExit=code, childObservedLive=False)
        return code

    def finish(self):
        require(self.report["fundingCheckpointMatched"] and time.monotonic() < self.deadline
                and self.child.poll() is None)
        self.close_control()
        require(self.wait_after_close(self.terminal, self.deadline) == 0
                and time.monotonic() < self.deadline)
        self.report["status"] = self.result["status"]
        return self.result

    def dispose(self):
        try:
            if self.child is not None and self.report["status"] == "UNKNOWN":
                try:
                    self.close_control()
                    if self.report["childObservedLive"] is not False:
                        self.wait_after_close(None, min(self.deadline, time.monotonic() + 1))
                except (OSError, ValueError, subprocess.TimeoutExpired):
                    pass
        finally:
            try:
                if self.report_file is not None:
                    if self.child is not None:
                        code = self.child.poll()
                        self.report.update(childExit=code, childObservedLive=code is None)
                    write_json(self.report_file, self.report)
            finally:
                self.owned.close()


def observe_early_input_close(selector, child, deadline, report, writer, owned_fds, readers):
    """Keep bounded failure evidence without interpreting any more replies."""
    until = min(deadline, time.monotonic() + 1)
    report.update(status="UNKNOWN", inputPipeClosedEarly=True, failedInput=writer["label"],
                  failedInputBytesWritten=writer["offset"], outputEOF=False)
    # Only anonymous pipe ends belong to owned_fds. Drop peer registrations
    # from this selector without touching the peer's descriptors.
    for fd in list(selector.get_map()):
        if fd not in readers:
            selector.unregister(fd)
    for fd in owned_fds.difference(readers):
        owned_fds.remove(fd)
        os.close(fd)
    for label, _, _, size in readers.values():
        report[label + "Bytes"] = size
    while selector.get_map():
        remaining = until - time.monotonic()
        if remaining <= 0:
            return
        for key, _ in selector.select(remaining):
            if time.monotonic() >= until:
                return
            fd = key.fd
            label, log, cap, _ = readers[fd]
            try:
                chunk = os.read(fd, 4096)
            except BlockingIOError:
                continue
            if not chunk:
                selector.unregister(fd)
                if fd in owned_fds:
                    owned_fds.remove(fd)
                    os.close(fd)
                continue
            field = label + "Bytes"
            accepted = chunk[:max(0, cap - report[field])]
            report[field] += len(chunk)
            require(log.write(accepted) == len(accepted) and report[field] <= cap)
    report["outputEOF"] = True
    remaining = until - time.monotonic()
    if remaining > 0:
        try:
            code = child.wait(timeout=remaining)
        except subprocess.TimeoutExpired:
            return
        report.update(childExit=code, childObservedLive=False)


def reads_before_writes(ready, peer=None):
    # A write cannot legitimize output already readable in this same batch.
    # Drain ready peer events before a buyer reply can enter peer.activate().
    return sorted(ready, key=lambda event: (bool(event[1] & selectors.EVENT_WRITE),
                                            peer is not None and event[0].data is not peer))


class ProviderProcess:
    """One fixed provider child, selected frames and bounded parent endpoints.

    This source has not run. A response loss cannot select another operation,
    opener or stop attempt. dispose() closes only known parent endpoints; the
    actual child exit/live observation is retained for the outer task owner.
    """
    def __init__(self, node, repo, outdir, plan, bootstrap_ms, deadline, environment, *,
                 sdk_stdout_lines=(), late_funding=None):
        self.node, self.repo, self.outdir, self.plan = node, repo, outdir, plan
        self.bootstrap_ms, self.deadline, self.environment = bootstrap_ms, deadline, environment
        self.child = None; self.fds = set(); self.readers = {}; self.writers = {}; self.logs = []
        self.report_file = None
        self.report_reservation_entered = False
        self.sdk_stdout_lines = sdk_stdout_lines
        self.late_funding = late_funding
        self.stdout_fragment = bytearray()
        self.waiting = None; self.buffer = bytearray(); self.errors = bytearray(); self.control_fd = None
        self.report = dict(status="UNKNOWN", pid=None, repliesMatched=0, commandsWritten=0,
                           signalsSent=0, activationEntered=False, closeEntered=False, childExit=None,
                           launchEntered=False, launchReturned=False, childObservedLive=None, stdoutBytes=0)

    def start(self, profile, tls):
        require(self.child is None and self.waiting is None and not self.report_reservation_entered
                and time.monotonic() < self.deadline)
        self.report_reservation_entered = True
        open_output = evidence_writer(self.outdir)
        self.report_file = open_output(self.outdir / "provider.process.private.json")
        child_ends = []
        def incoming(data, label):
            read_fd, write_fd = os.pipe(); self.fds.update((read_fd, write_fd)); child_ends.append(read_fd)
            self.writers[write_fd] = dict(data=data, offset=0, label=label)
            return read_fd
        profile_fd = incoming(profile, "profile"); tls_fd = incoming(tls, "tls")
        control_read, self.control_fd = os.pipe(); self.fds.update((control_read, self.control_fd)); child_ends.append(control_read)
        output_read, output_write = os.pipe(); self.fds.update((output_read, output_write)); child_ends.append(output_write)
        require(all(3 <= fd <= 1023 and stat.S_ISFIFO(os.fstat(fd).st_mode) for fd in child_ends))
        for label, cap in (("output", sum(len(self.plan[k]) for k in ("startupReply", "activationReply", "closeReply"))),
                           ("stdout", PROVIDER_STDOUT_CAP), ("stderr", 65536)):
            stream = open_output(self.outdir / ("provider." + label + ".private.bin")); self.logs.append(stream)
            self.readers[label] = dict(stream=stream, cap=cap, size=0, fd=None)
        self.waiting = self.plan["startupReply"]
        with ExitStack() as owned:
            channel = ()
            options = []
            if isinstance(self.outdir, _ExecutionOutputs) and self.outdir.files.mode == "owner-stores":
                channel = self.outdir.provider_descriptors(owned)
                require(len(channel) == len(set(channel)) == 6 and not self.fds.intersection(channel))
                options = ["--store-request-fd", str(channel[0]), "--store-reply-fd", str(channel[1]),
                           "--observer-request-fd", str(channel[2]), "--observer-reply-fd", str(channel[3]),
                           "--revision-request-fd", str(channel[4]), "--revision-reply-fd", str(channel[5])]
            launch_start, remaining = begin_launch(self.report, self.deadline, minimum_ms=1)
            bootstrap_ms = min(self.bootstrap_ms, remaining)
            self.child = subprocess.Popen([str(self.node), PROVIDER_ENTRY, "--profile-fd", str(profile_fd), "--tls-fd", str(tls_fd),
                "--input-fd", str(control_read), "--output-fd", str(output_write), "--bootstrap-ms", str(bootstrap_ms), *options],
                cwd=self.repo, env=self.environment, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                close_fds=True, pass_fds=(*child_ends, *channel), shell=False)
            self.report["pid"] = self.child.pid; self.report["launchReturned"] = True
        for fd in child_ends:
            os.close(fd); self.fds.remove(fd)
        for label, fd in (("output", output_read), ("stdout", self.child.stdout.fileno()), ("stderr", self.child.stderr.fileno())):
            self.readers[label]["fd"] = fd; os.set_blocking(fd, False)
        for fd in (*self.writers, self.control_fd):
            os.set_blocking(fd, False)
        self.observe(False)
        require(self.report["repliesMatched"] == 1); self.require_running()
        self.report.update(startupMatched=True, launchToReadyUs=elapsed_since_us(launch_start))

    def require_running(self):
        require(time.monotonic() < self.deadline and self.child is not None
                and self.child.poll() is None and not self.report["closeEntered"]
                and all(r["fd"] is not None for r in self.readers.values()))

    def read_fds(self):
        return {r["fd"] for r in self.readers.values() if r["fd"] is not None}

    def watch(self, selector):
        # The buyer drains this same provider's read endpoints while it runs.
        # Reconcile registrations after the single activation exchange too.
        for key in list(selector.get_map().values()):
            if key.data is self:
                selector.unregister(key.fd)
        for fd in self.read_fds():
            selector.register(fd, selectors.EVENT_READ, self)

    def pump_read(self, fd):
        label, reader = next((label, reader) for label, reader in self.readers.items() if reader["fd"] == fd)
        try:
            chunk = os.read(fd, 4096)
        except BlockingIOError:
            return
        if not chunk:
            reader["fd"] = None
            if fd in self.fds:
                os.close(fd); self.fds.remove(fd)
            require(self.report["closeEntered"])
            if label == "output":
                require(self.waiting is None and not self.writers)
            if label == "stdout":
                require(not self.stdout_fragment)
            return
        # Permit the longer diagnostic only after the complete ACTIVATE
        # write. START, clean CLOSE and broken input retain their own caps.
        cap = reader["cap"]
        late = None
        if (label == "output" and self.late_funding is not None and self.report["activationEntered"]
                and not self.report["closeEntered"] and not self.writers and self.report["commandsWritten"] == 1
                and self.waiting == self.plan["activationReply"]):
            late = self.late_funding
            cap = max(cap, len(self.plan["startupReply"]) + late.max_bytes)
        accepted = chunk[:max(0, cap - reader["size"])]
        reader["size"] += len(chunk)
        if label == "stdout":
            self.report["stdoutBytes"] = reader["size"]
        require(reader["stream"].write(accepted) == len(accepted) and reader["size"] <= cap)
        if label == "stdout":
            self.stdout_fragment.extend(chunk)
            while b"\n" in self.stdout_fragment:
                end = self.stdout_fragment.index(10) + 1
                require(bytes(self.stdout_fragment[:end]) in self.sdk_stdout_lines)
                del self.stdout_fragment[:end]
            require(not self.stdout_fragment or any(line.startswith(self.stdout_fragment) for line in self.sdk_stdout_lines))
        elif label == "stderr":
            self.errors.extend(chunk)
            require(b"HELD" not in self.errors and b"REFUSED" not in self.errors)
        else:
            # Even a partial reply must follow both bootstrap EOFs or the
            # complete operation write. Do not save an early prefix for later.
            require(self.waiting is not None and not self.writers)
            self.buffer.extend(chunk)
            if not self.waiting.startswith(self.buffer):
                require(late is not None)
                if late.complete(self.buffer):
                    self.report.update(activationReplyObserved="FUNDED_NO_NEW_GRANT",
                                       activationReplyPin=pin(self.buffer), reconciliationRequired=True)
                    # Leave the process UNKNOWN. Never count this as a
                    # successful reply or release the buyer's handoff.
                    raise ValueError("API_CREDIT_LINUX_ACCEPTANCE_REFUSED")
                return
            if bytes(self.buffer) == self.waiting:
                self.buffer.clear(); self.waiting = None; self.report["repliesMatched"] += 1

    def observe(self, closing):
        selector = selectors.DefaultSelector()
        try:
            while self.waiting is not None or self.writers or closing and self.read_fds():
                require(time.monotonic() < self.deadline)
                for key in list(selector.get_map().values()):
                    selector.unregister(key.fd)
                for fd in self.read_fds():
                    selector.register(fd, selectors.EVENT_READ)
                for fd in self.writers:
                    selector.register(fd, selectors.EVENT_WRITE)
                require(selector.get_map())
                ready = selector.select(min(0.05, max(0, self.deadline - time.monotonic())))
                for key, event in reads_before_writes(ready):
                    require(time.monotonic() < self.deadline)
                    if event & selectors.EVENT_READ:
                        self.pump_read(key.fd)
                    else:
                        writer = self.writers[key.fd]
                        if not closing and writer["label"] == "command":
                            # Readiness can arrive after the observer has closed.
                            # Recheck each fragment of the single ACTIVATE frame.
                            require_service_window(writer["window"], self.deadline, writer["pauseMs"],
                                                   self.report, "ACTIVATE", writer["offset"], recovery=True)
                        try:
                            count = os.write(key.fd, memoryview(writer["data"])[writer["offset"]:])
                        except BlockingIOError:
                            continue
                        except BrokenPipeError:
                            readers = {r["fd"]: (label, r["stream"], r["cap"], r["size"])
                                       for label, r in self.readers.items() if r["fd"] is not None}
                            observe_early_input_close(selector, self.child, self.deadline, self.report,
                                                      writer, self.fds, readers)
                            raise
                        require(count > 0); writer["offset"] += count
                        if writer["offset"] == len(writer["data"]):
                            del self.writers[key.fd]
                            if writer["label"] == "command":
                                self.report["commandsWritten"] += 1
                            if writer["label"] != "command" or closing:
                                os.close(key.fd); self.fds.remove(key.fd)
            require(not self.buffer and time.monotonic() < self.deadline)
        finally:
            selector.close()

    def activate(self, window, pause_ms):
        self.require_running()
        require(self.report["repliesMatched"] == 1 and not self.report["activationEntered"] and self.waiting is None and not self.writers)
        activation_start = time.monotonic()
        self.report["activationEntered"] = True
        self.waiting = self.plan["activationReply"]
        self.writers[self.control_fd] = dict(data=self.plan["activationCommand"], offset=0, label="command",
                                             window=window, pauseMs=pause_ms)
        self.observe(False); self.require_running()
        require(self.report["repliesMatched"] == 2 and self.report["commandsWritten"] == 1)
        self.report.update(activationMatched=True, activationUs=elapsed_since_us(activation_start))

    def close(self, receipts):
        require(self.report.get("activationMatched") is True)
        self._close(1, receipts)

    def close_before_activation(self):
        require(self.report.get("startupMatched") is True and self.report["activationEntered"] is False
                and "activationMatched" not in self.report)
        self._close(0, [])

    def _close(self, prior_commands, receipts):
        self.require_running()
        require(self.waiting is None and not self.writers and self.report["commandsWritten"] == prior_commands
                and self.report["repliesMatched"] == prior_commands + 1)
        count = DISTINCT_SERVICE_REQUESTS if prior_commands else 0
        digest = provider_execution_digest(receipts, count)
        self.report["closeEntered"] = True
        self.waiting = provider_close_reply(count, digest)
        self.writers[self.control_fd] = dict(data=self.plan["closeCommand"], offset=0, label="command")
        self.observe(True)
        remaining = self.deadline - time.monotonic()
        require(remaining > 0)
        code = self.child.wait(timeout=remaining)
        self.report.update(childExit=code, childObservedLive=False, outputEOF=True)
        require(time.monotonic() < self.deadline and code == 0
                and matches_sqlite_diagnostics(self.child.pid, self.errors, b"ISSUED_PROVIDER_CLOSED\n")
                and self.report["repliesMatched"] == prior_commands + 2 and self.report["commandsWritten"] == prior_commands + 1)
        self.report.update(status="PROVIDER_PROCESS_PROTOCOL_PASS", closeMatched=True,
                           executionCalls=count, receiptCodesDigest=digest)

    def dispose(self):
        try:
            with ExitStack() as owned:
                if self.child is not None:
                    owned.callback(self.child.stdout.close)
                    owned.callback(self.child.stderr.close)
                for stream in self.logs:
                    owned.callback(stream.close)
                self.logs.clear()
                for fd in self.fds:
                    owned.callback(os.close, fd)
                self.fds.clear()
                if self.child is not None:
                    code = self.child.poll()
                    self.report.update(childExit=code, childObservedLive=code is None)
        except Exception:
            self.report.update(status="UNKNOWN", cleanupOutcomeUnknown=True)
            raise
        finally:
            if self.report_file is not None:
                report_file, self.report_file = self.report_file, None
                with report_file:
                    write_json(report_file, self.report)
            elif not self.report_reservation_entered:
                self.report_reservation_entered = True
                save_evidence(self.outdir, "provider.process.private.json", self.report)


def sqlite_warning(pid):
    return (
        f"(node:{pid}) ExperimentalWarning: SQLite is an experimental feature and might change at any time\n"
        "(Use `node --trace-warnings ...` to show where the warning was created)\n"
    ).encode("ascii")


def matches_sqlite_diagnostics(pid, observed, expected):
    return observed == expected or observed == sqlite_warning(pid) + expected


def receipt_parts(template, *, history=False):
    """Locate only the two receipt fields in a reviewed expectation, never in process output."""
    frame = json.loads(template, object_pairs_hook=unique_json_members)
    require(type(frame) is dict and template.removesuffix(b"\n") == canonical_line(frame)[:-1])
    body = frame if history else frame.get("result")
    result = frame.get("cachedResult") if history else body
    marker = EXECUTION_RECEIPT_TEMPLATE.decode("ascii")
    response = canonical_line(dict(ok=True, resultCode=marker))[:-1].decode("ascii")
    require(type(body) is dict and type(result) is dict and result.get("resultCode") == marker
            and body.get("responseJson") == response)

    # An opaque request ID may itself contain the marker. Locate each
    # canonical member without its outer braces and preserve the final LF.
    offsets = []
    for member in (dict(resultCode=marker), dict(responseJson=response)):
        field = canonical_line(member)[1:-2]
        require(template.count(field) == 1)
        offsets.append(template.index(field) + field.index(EXECUTION_RECEIPT_TEMPLATE))
    first, second = sorted(offsets)
    width = len(EXECUTION_RECEIPT_TEMPLATE)
    return template[:first], template[first + width:second], template[second + width:]


def receipt_reply(parts, code):
    require(re.fullmatch(rb"sha256:[a-f0-9]{64}", code) is not None and code != EXECUTION_RECEIPT_TEMPLATE)
    return code.join(parts)


def clean_history_template(grant, request_id):
    """Expected V6 observation for one original with a retained intent and response."""
    marker = EXECUTION_RECEIPT_TEMPLATE.decode("ascii")
    return canonical_line(dict(
        recordedResultInspectionVersion=1, grantId=grant, requestId=request_id,
        status="CLIENT_RECONCILIATION_REQUIRED", localReconciliationRequired=True,
        backendStatus="CACHED_SUCCESS", resultAvailable=True, source="LOCAL_RESPONSE_AND_BACKEND_CACHE",
        cachedResult=dict(statusCode=200, contentType="application/json", resultCode=marker),
        responseJson=canonical_line(dict(ok=True, resultCode=marker))[:-1].decode("ascii"),
        originalCheckpointPinsMatched=True, authority="NONE", mayStartPayment=False,
        maySignPayment=False, mayDispatchService=False, deliveryConfirmed=False,
        serviceDelivery="NOT_ESTABLISHED", currentAuthority="NOT_ESTABLISHED",
        sameProcessObservationOnly=True, snapshotAtomicAcrossStores=False,
    ))[:-1]


def recorded_history_plan(data, commands):
    """Project only the original calls from the pinned transcript. The Node
    preflight still validates all command inputs and verifies their proofs.
    """
    original = json.loads(data["recoveryProfile"], object_pairs_hook=unique_json_members)
    shared = {name: original[name] for name in ("selection", "payerOptions", "backendOptions")}
    grant = shared["selection"]["selectedGrantId"]
    require(type(grant) is str and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", grant)
            and shared["selection"] == json.loads(commands[FIRST_SERVICE_REPLY - 1])["input"])
    single_base = dict(recoveryInspectionVersion=1, **shared)
    base_bytes = len(canonical_line(single_base)) - 1
    # Require the history-only operation before the buyer can start. A
    # matching proof alone cannot distinguish replay from fresh submission.
    replay_index = FIRST_SERVICE_REPLY + DISTINCT_SERVICE_REQUESTS
    require(len(commands) > replay_index)
    replay = json.loads(commands[replay_index], object_pairs_hook=unique_json_members)
    require(type(replay) is dict and replay.get("operation") == "replayService")
    requests, templates, seen = [], [], set()
    for line in commands[FIRST_SERVICE_REPLY:replay_index]:
        command = json.loads(line, object_pairs_hook=unique_json_members)
        call = command["input"]
        request_id = call["requestId"]
        require(command["operation"] == "submitService" and call["grantId"] == grant
                and type(request_id) is str and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", request_id)
                and request_id not in seen)
        proof = checked_history_authorization(call)
        seen.add(request_id)
        key = dict(grantId=grant, requestId=request_id)
        fields = dict(requestKey=key, authorizationHeader=proof)
        # The merged object joins both parts with a comma in place of two
        # braces. Avoid encoding the same payment checkpoint 100 times.
        require(base_bytes + len(canonical_line(fields)) - 2 <= CAPS["recoveryProfile"])
        # Derive each full expectation from the selected original. A reviewed
        # first row must match exactly but cannot define later results.
        row = clean_history_template(grant, request_id)
        if not requests:
            require(canonical_line(replay.get("input")) == canonical_line(call))
            require(canonical_line({**single_base, **fields})[:-1] == data["recoveryProfile"])
            require(row + b"\n" == data["recoveryReply"])
        requests.append(dict(requestId=request_id, authorizationHeader=proof))
        require(len(row) < CAPS["recoveryReply"])
        templates.append(row)
    profile = canonical_line(dict(recordedHistoryVersion=1, **shared, requests=requests))
    # Each substituted receipt is exactly as long as the placeholder.
    require(len(requests) == DISTINCT_SERVICE_REQUESTS and len(profile) - 1 <= HISTORY_LINE_BYTES
            and sum(map(len, templates)) + len(templates) + 1 <= HISTORY_LINE_BYTES)
    return profile, templates


def require_history_input_pin(observed, expected):
    require_pin(observed, 1, HISTORY_LINE_BYTES + 1)
    require(observed == expected)


def recorded_history_reply(templates, receipts):
    require(len(templates) == len(receipts) == len(set(receipts)) == DISTINCT_SERVICE_REQUESTS)
    return b"[" + b",".join(receipt_reply(receipt_parts(t, history=True), c)
                             for t, c in zip(templates, receipts, strict=True)) + b"]\n"


def buyer_receipt_parts(replies):
    require(len(replies) == BUYER_REPLY_FRAMES)
    return [receipt_parts(line) for line in replies[FIRST_SERVICE_REPLY:]]


def require_unanswered_buyer_close(commands, replies):
    require(0 < len(replies) == len(commands) - 1)
    command = json.loads(commands[-1])
    require(type(command) is dict and command.get("operation") == "close")


def capture_jsonl_object_frames(raw, count, line_bytes):
    require(raw.endswith(b"\n") and raw.count(b"\n") == count and b"\r" not in raw)
    frames = raw.splitlines(keepends=True)
    for frame in frames:
        require(len(frame) - 1 <= line_bytes)
        value = json.loads(frame.decode("utf-8"), object_pairs_hook=unique_json_members,
                           parse_constant=reject_json_constant)
        require(type(value) is dict)
    return frames


def capture_buyer_transcript(data, limits):
    # Match the fixed API-credit buyer's transport defaults and byte units.
    # Canonical profile and command admission still belong to Node preflight.
    require(type(limits) is dict and set(limits) <= {
        "maxCommands", "maxLineBytes", "maxInputBytes", "maxOutputBytes", "closeWaitMs",
    })
    close_wait = limits.get("closeWaitMs", 250)
    require(type(close_wait) is int and 1 <= close_wait <= 1000)
    command_count = limits.get("maxCommands", 128)
    line_bytes = limits.get("maxLineBytes", 262144)
    input_bytes = limits.get("maxInputBytes", 1048576)
    output_bytes = limits.get("maxOutputBytes", 1048576)
    require(type(command_count) is int and BUYER_REPLY_FRAMES + 1 <= command_count <= 128
            and type(line_bytes) is int and 256 <= line_bytes <= 262144
            and type(input_bytes) is int and max(line_bytes, len(data["commands"])) <= input_bytes <= CAPS["commands"]
            and type(output_bytes) is int and max(line_bytes, len(data["runReplies"])) <= output_bytes <= CAPS["runReplies"])
    commands = capture_jsonl_object_frames(data["commands"], BUYER_REPLY_FRAMES + 1, line_bytes)
    replies = capture_jsonl_object_frames(data["runReplies"], BUYER_REPLY_FRAMES, line_bytes)
    recovery, = capture_jsonl_object_frames(data["recoveryReply"], 1, CAPS["recoveryReply"] - 1)
    require_unanswered_buyer_close(commands, replies)
    buyer_receipt_parts(replies)
    receipt_parts(recovery, history=True)
    return commands, replies


def refusal_buyer_pins(profile, commands, replies):
    return dict(runProfile=pin(profile), commands=pin(b"".join(commands)), runReplies=pin(b"".join(replies)))


def handoff_refusal_transcript(profile, commands, replies, preflight, reviewed_digest):
    """Rebuild the alternate fourth pair locally, after the positive V7 checks."""
    selected = preflight["handoffRefusal"]
    require(type(selected) is dict and preflight[REFUSAL_PIN] == reviewed_digest
            and pin(canonical_line(selected)[:-1])["sha256"] == reviewed_digest)
    startup = selected["startupPins"]
    require(type(startup) is dict and set(startup) == {"ledger", "execution"})
    for value in startup.values():
        require_pin(value, 1, 1048576)
    require(len(commands) == BUYER_REPLY_FRAMES + 1 and len(replies) == BUYER_REPLY_FRAMES)
    handoff = json.loads(commands[3], object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    require(handoff["operation"] == "handoff" and canonical_line(handoff) == commands[3])
    binding = handoff["input"]["originalPayment"]["expectedPins"]["binding"]
    original = binding["paymentHash"]
    require(type(original) is str and re.fullmatch(r"[a-f0-9]{64}", original))
    binding["paymentHash"] = ("1" if original[0] == "0" else "0") + original[1:]
    refused = dict(version=1, id=handoff["id"], operation="handoff", outcome="INPUT_REFUSED",
                   result=dict(reason="PAYMENT_HASH_MISMATCH", authority="NONE", serviceDelivery="NOT_ESTABLISHED"))
    alternative = [*commands[:3], canonical_line(handoff)]
    expected = [*replies[:3], canonical_line(refused)]
    pins = refusal_buyer_pins(profile, alternative, expected)
    require(canonical_line(selected) == canonical_line(dict(
        version=1, referenceSelectionDigest=preflight["selectionDigest"],
        providerSelectionDigest=preflight["providerSelectionDigest"], buyerPins=pins, startupPins=startup,
        commandFrames=4, replyFrames=4, providerActivationCommands=0,
        authority="NONE", differentPaymentIdentityAcceptance="NOT_ESTABLISHED")))
    return alternative, expected


def capture_funding_window(window):
    require(type(window) is dict and set(window) == {
        "purchaseExpiresAtMs", "issuedAtSeconds", "validUntilSeconds", "maximumFutureSkewSeconds", "maximumInitialAgeSeconds",
    })
    require(all(type(value) is int and 0 <= value <= 9007199254740991 for value in window.values())
            and window["purchaseExpiresAtMs"] > 0 and window["validUntilSeconds"] > window["issuedAtSeconds"])
    return window


def read_fixture_funding_window(terms, provider_profile, observer_preparation):
    authority = json.loads(provider_profile["funding"]["authorityRecord"], object_pairs_hook=unique_json_members,
                           parse_constant=reject_json_constant)
    observer = json.loads(observer_preparation, object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    envelope = observer["attestation"]["envelope"]
    return capture_funding_window({
        "purchaseExpiresAtMs": terms["expiresAt"],
        "issuedAtSeconds": envelope["issuedAt"],
        "validUntilSeconds": envelope["validUntil"],
        "maximumFutureSkewSeconds": authority["maximumFutureSkewSeconds"],
        "maximumInitialAgeSeconds": authority["maximumInitialAgeSeconds"],
    })


def funding_start_window(window, budget_ms, service_pause_ms):
    """Half-open interval of start times in integer wall-clock milliseconds."""
    issued = window["issuedAtSeconds"]
    opens = max(0, issued - window["maximumFutureSkewSeconds"]) * 1000
    # The final allowed age second is inclusive. Both expiries are exclusive.
    closes = min(window["purchaseExpiresAtMs"] - service_pause_ms,
                 window["validUntilSeconds"] * 1000,
                 (issued + window["maximumInitialAgeSeconds"] + 1) * 1000) - budget_ms
    return opens, closes


def funding_window_covers_budget(window, now_ms, budget_ms, service_pause_ms=0):
    opens, closes = funding_start_window(window, budget_ms, service_pause_ms)
    return opens <= now_ms < closes


class LivePurchaseWindow:
    """Share one wall-clock history across the parent's live purchase checks."""

    def __init__(self, terms):
        self.terms = terms.copy()
        self._last_ms = 0

    def _sample_ms(self):
        try:
            now_ns = time.time_ns()
        except (OSError, OverflowError):
            return None
        if type(now_ns) is not int:
            return None
        now_ms = now_ns // 1_000_000
        if now_ms < self._last_ms:
            return None
        self._last_ms = now_ms
        return now_ms

    def funding_fits(self, budget_ms, pause_ms):
        now_ms = self._sample_ms()
        return now_ms is not None and funding_window_covers_budget(self.terms, now_ms, budget_ms, pause_ms)

    def service_fits(self, pause_ms=0):
        now_ms = self._sample_ms()
        return now_ms is not None and now_ms + pause_ms < self.terms["purchaseExpiresAtMs"]

    def require_probe_time(self):
        if not self.service_fits():
            raise ProbePurchaseWindowRefused()


def admission_budget_fits(deadline, required_ms, *, recovery):
    if recovery:
        return remaining_whole_ms(deadline) >= required_ms + MIN_BEFORE_HISTORY_MS
    # Compare the projected end with the deadline. Subtracting two
    # timestamps can round a boundary up to more than the allowed time.
    return time.monotonic() + required_ms / 1000 < deadline


def require_observer_window(window, report, pause_ms):
    # Funding has replied. The observer still needs a current attestation
    # and the purchase must remain live through the service pause.
    report["observerWindowRefused"] = not window.funding_fits(0, pause_ms)
    require(not report["observerWindowRefused"])


def require_service_window(window, deadline, pause_ms, report, stage, offset, *, recovery):
    # The purchase covers only live service. Stopped history needs time
    # on the same monotonic deadline but may run after purchase expiry.
    purchase_ok = window.service_fits(pause_ms)
    budget_ok = admission_budget_fits(deadline, pause_ms, recovery=recovery)
    if not purchase_ok or not budget_ok:
        report["serviceWindowRefusal"] = dict(stage=stage, frameBytesWritten=offset, requiredPauseMs=pause_ms,
                                               minimumRecoveryBootstrapMs=MIN_HISTORY_BOOTSTRAP_MS if recovery else 0,
                                               minimumBeforeHistoryMs=MIN_BEFORE_HISTORY_MS if recovery else 0,
                                               purchaseTimeRefused=not purchase_ok, deadlineRefused=not budget_ok)
    require(purchase_ok and budget_ok)


def record_buyer_timing(timings, index, launched, started, matched):
    """Keep only elapsed times from the fixed transcript, in reply order."""
    elapsed = round((matched - started) * 1_000_000)
    if index == 0:
        timings["launchToPrepared"] = round((matched - launched) * 1_000_000)
    if index < FIRST_SERVICE_REPLY:
        timings[BUYER_INITIAL_COMMANDS[index]] = elapsed
    elif index == BUYER_REPLY_FRAMES - 1:
        timings["exactReplay"] = elapsed
    else:
        timings["originals"].append(elapsed)


def summarize_original_timings(samples):
    """Nearest ranks of matched command durations, with one-based request positions."""
    def distribution(values, offset):
        ordered = sorted(values)
        count = len(ordered)
        maximum = ordered[-1]
        return {"count": count, "p50Us": ordered[(50 * count - 1) // 100],
                "p95Us": ordered[(95 * count - 1) // 100], "maxUs": maximum,
                "slowestOrdinal": offset + values.index(maximum) + 1}

    split = BUYER_SERVICE_BATCH_SIZE
    return {"firstBatch": distribution(samples[:split], 0),
            "secondBatch": distribution(samples[split:], split),
            "allOriginals": distribution(samples, 0)}


def record_service_files(report, samples, checkpoint, files):
    """Service originals can update payer and service history. Replay only reads."""
    samples[checkpoint] = files
    report["serviceDatabaseBytes"][checkpoint] = {
        role: str(files[role][4]) for role in ("payer", "service")}
    if checkpoint == "handoff":
        return
    if checkpoint == "exactReplay":
        baseline = samples["secondBatch"]
        changed = [role for role in DATABASE_ROLES if files[role] != baseline[role]]
        report["replayFileMetadataChanges"] = changed
    else:
        baseline = samples["handoff"]
        changed = [role for role in FUNDING_ONLY_ROLES if files[role] != baseline[role]]
        report["fundingFileMetadataChanges"][checkpoint] = changed
    require(not changed)


def exchange(node, repo, outdir, name, profile, credential, commands, expected, bootstrap_ms, deadline, environment,
             peer=None, receipts=None, prepare_observer=None, funding_window=None, funding_budget_ms=None,
             *, refusal_pins=None, observe_funding=None, observe_service_files=None, package_files=None):
    """Anonymous os.pipe descriptors are real FIFOs, unlike Node spawn's
    socket-backed extra stdio. Only this call's child ends are inherited.
    Every next command waits for the complete, predeclared preceding reply.
    """
    require(time.monotonic() < deadline)
    journal = name == "provider-journal"
    # Only offer-refusal uses the reviewed purchase and changed offer.
    # Both package probes stop before any credential or TLS material.
    provider_startup = name == "provider-package-startup"
    profile_refusal = name in ("offer-refusal", "package-startup") or provider_startup
    if name == "package-startup" or provider_startup:
        require(profile == b"{}")
    require((credential is None) == (journal or name == "recovery"))
    require(credential is not None or not commands and peer is None and len(expected) == 1)
    require(not profile_refusal or credential == b"" and not commands and not expected and peer is None)
    refusal = name == "handoff-refusal"
    if refusal:
        require(peer is not None and credential is not None and receipts is None and prepare_observer is None
                and callable(observe_funding) and len(commands) == len(expected) == 4
                and refusal_buyer_pins(profile, commands, expected) == refusal_pins)
    else:
        require(refusal_pins is None and observe_funding is None)
        if credential is not None and not profile_refusal:
            require_unanswered_buyer_close(commands, expected)
    pause_before = None
    require((receipts is not None) == (observe_service_files is not None))
    if receipts is not None:
        require(callable(observe_service_files))
        require(name == "run" and credential is not None and peer is not None and not receipts)
        service_parts = buyer_receipt_parts(expected)
        pause_before = FIRST_SERVICE_REPLY + BUYER_SERVICE_BATCH_SIZE
    require((peer is not None) == (refusal or prepare_observer is not None))
    require((peer is not None) == (funding_window is not None) == (funding_budget_ms is not None))
    if peer is not None:
        require((refusal or name == "run" and callable(prepare_observer))
                and credential is not None and len(expected) > FUNDING_SUBMIT_INDEX + 1
                and json.loads(commands[FUNDING_SUBMIT_INDEX])["operation"] == "submitFunding"
                and type(funding_budget_ms) is int and 1 <= funding_budget_ms <= 60000)
    writers = []
    child_ends = []
    all_fds = set()
    child = None
    report = {"phase": name, "status": "UNKNOWN", "childExit": None, "childObservedLive": None,
              "commandsWritten": 0, "repliesMatched": 0, "signalsSent": 0, "retries": 0,
              "launchEntered": False, "launchReturned": False}
    if pause_before is not None:
        report.update(serviceAdmissionPauseEntered=False, serviceAdmissionPauseMatched=False,
                      serviceTimingUs={}, serviceDatabaseBytes={}, fundingFileMetadataChanges={},
                      commandTimingUs={"originals": []})
    if peer is not None:
        report.update(fundingWindowRefused=False, fundingBudgetRefused=False,
                      fundingObservationBudgetMs=funding_budget_ms, fundingSubmitBytesWritten=0)
    if package_files is not None:
        allowed = ("offer-refusal",) if name == "offer-refusal" else ("startup", "readiness")
        require(profile_refusal and package_files.mode in allowed)
    open_output = evidence_writer(outdir) if package_files is None else package_files.open
    report_file = open_output(outdir / (name + ".process.private.json"))
    owned = ExitStack()
    try:
        output = owned.enter_context(open_output(outdir / (name + ".output.private.bin")))
        stdout = owned.enter_context(open_output(outdir / (name + ".stdout.private.bin")))
        stderr = owned.enter_context(open_output(outdir / (name + ".stderr.private.bin")))
        selector = selectors.DefaultSelector()
        owned.callback(selector.close)

        def incoming(data, label):
            read_fd, write_fd = os.pipe()
            all_fds.update((read_fd, write_fd)); child_ends.append(read_fd)
            writers.append({"fd": write_fd, "data": data, "offset": 0, "label": label})
            return read_fd

        def inputs_written():
            return all(w["offset"] == len(w["data"]) for w in writers)

        profile_fd = incoming(profile, "profile")
        if credential is not None:
            key_fd = incoming(credential, "credential")
            command_read = incoming(b"" if profile_refusal else commands[0], "command")
        output_read, output_write = os.pipe(); all_fds.update((output_read, output_write)); child_ends.append(output_write)
        require(all(3 <= fd <= 1023 and stat.S_ISFIFO(os.fstat(fd).st_mode) for fd in child_ends))
        args = [str(node), PROVIDER_ENTRY if journal or provider_startup else ENTRY]
        if credential is None:
            args += ["--initialize-journal-fd" if journal else "--recorded-history-fd", str(profile_fd), "--output-fd", str(output_write)]
        else:
            args += ["--profile-fd", str(profile_fd), "--tls-fd" if provider_startup else "--key-fd", str(key_fd),
                     "--input-fd", str(command_read), "--output-fd", str(output_write)]
        minimum = MIN_HISTORY_BOOTSTRAP_MS if name == "recovery" else 1
        require(bootstrap_ms >= minimum)
        spending_channel = name == "run" and isinstance(outdir, _ExecutionOutputs) and outdir.files.mode == "owner-stores"
        journal_channel = journal and isinstance(outdir, _ExecutionOutputs) and outdir.files.mode == "owner-stores"
        with ExitStack() as channels:
            channel = ()
            if journal_channel:
                channel = outdir.journal_descriptors(channels)
            elif spending_channel:
                channel = outdir.spending_descriptors(channels)
            require(not all_fds.intersection(channel))
            launch_start, remaining = begin_launch(report, deadline, minimum_ms=minimum)
            args += ["--bootstrap-ms", str(min(bootstrap_ms, remaining))]
            if journal_channel:
                args += ["--journal-request-fd", str(channel[0]), "--journal-reply-fd", str(channel[1])]
            elif spending_channel:
                args += ["--spending-request-fd", str(channel[0]), "--spending-reply-fd", str(channel[1])]
            child = subprocess.Popen(args, cwd=repo, env=environment, stdin=subprocess.DEVNULL,
                                     stdout=subprocess.PIPE, stderr=subprocess.PIPE, close_fds=True,
                                     pass_fds=(*child_ends, *channel), shell=False)
            owned.callback(child.stdout.close)
            owned.callback(child.stderr.close)
            report["pid"] = child.pid; report["launchReturned"] = True
        for fd in child_ends:
            os.close(fd); all_fds.remove(fd)
        for writer in writers:
            if not writer["data"]:
                # An empty key or TLS pipe alone cannot pass the profile check.
                require(profile_refusal and writer["label"] in ("credential", "command"))
                os.close(writer["fd"]); all_fds.remove(writer["fd"])
            else:
                os.set_blocking(writer["fd"], False); selector.register(writer["fd"], selectors.EVENT_WRITE, writer)
        streams = {output_read: ("output", output, sum(map(len, expected))),
                   child.stdout.fileno(): ("stdout", stdout, 0), child.stderr.fileno(): ("stderr", stderr, 65536)}
        sizes = {"output": 0, "stdout": 0, "stderr": 0}
        errors = bytearray(); reply_buffer = bytearray(); command_index = 0
        for fd in streams:
            os.set_blocking(fd, False); selector.register(fd, selectors.EVENT_READ, None)
        command_writer = next((w for w in writers if w["label"] == "command" and w["data"]), None)
        resume_service_at = None
        service_start = None
        command_start = None
        service_samples = {}

        def finish_interval(label, now):
            # These observations never grant time or advance the command stream.
            nonlocal service_start
            report["serviceTimingUs"][label] = round((now - service_start) * 1_000_000)
            service_start = now

        while any(key.data is not peer or peer is None for key in selector.get_map().values()):
            now = time.monotonic()
            require(now < deadline)
            if peer is not None:
                peer.require_running(); peer.watch(selector)
            timeout = min(0.05, deadline - now)
            if resume_service_at is not None:
                require(output_read in selector.get_map() and child.poll() is None)
                require_service_window(funding_window, deadline, 0, report, "PAUSE", 0, recovery=True)
                if now >= resume_service_at:
                    selector.register(command_writer["fd"], selectors.EVENT_WRITE, command_writer)
                    resume_service_at = None
                    report["serviceAdmissionPauseMatched"] = True
                    finish_interval("admissionPause", time.monotonic())
                else:
                    timeout = min(timeout, resume_service_at - now)
            for key, events in reads_before_writes(selector.select(timeout), peer):
                event_time = time.monotonic()
                require(event_time < deadline)
                fd = key.fd
                if peer is not None and key.data is peer:
                    peer.pump_read(fd)
                    if fd not in peer.read_fds():
                        selector.unregister(fd)
                    continue
                if events & selectors.EVENT_WRITE:
                    writer = key.data
                    funding_submit = peer is not None and writer is command_writer and command_index == FUNDING_SUBMIT_INDEX
                    if funding_submit:
                        if spending_channel and writer["offset"] == 0:
                            outdir.check_journal()
                            outdir.check_spending()
                        extra_ms = BUYER_SERVICE_PAUSE_MS if pause_before is not None else 0
                        report["fundingWindowRefused"] = not funding_window.funding_fits(funding_budget_ms, extra_ms)
                        report["fundingBudgetRefused"] = not admission_budget_fits(
                            deadline, funding_budget_ms + extra_ms, recovery=receipts is not None)
                        require(not report["fundingWindowRefused"] and not report["fundingBudgetRefused"])
                    if peer is not None and writer is command_writer and FUNDING_SUBMIT_INDEX < command_index < len(expected):
                        require(output_read in selector.get_map() and child.poll() is None)
                        remaining_pause = BUYER_SERVICE_PAUSE_MS if pause_before is not None and command_index < pause_before else 0
                        stage = "HANDOFF" if command_index == FUNDING_SUBMIT_INDEX + 1 else "SERVICE"
                        require_service_window(funding_window, deadline, remaining_pause, report, stage,
                                               writer["offset"], recovery=receipts is not None)
                    try:
                        count = os.write(fd, memoryview(writer["data"])[writer["offset"]:])
                    except BlockingIOError:
                        continue
                    except BrokenPipeError:
                        readers = {stream_fd: (label, log, cap, sizes[label])
                                   for stream_fd, (label, log, cap) in streams.items()}
                        observe_early_input_close(selector, child, deadline, report, writer, all_fds, readers)
                        raise
                    require(count > 0)
                    # Count from the first writable event that transferred bytes.
                    # A blocked attempt and subsequent fragments cannot reset it.
                    if (receipts is not None and writer is command_writer
                            and command_index < len(expected) and writer["offset"] == 0):
                        command_start = event_time
                    writer["offset"] += count
                    if funding_submit:
                        report["fundingSubmitBytesWritten"] = writer["offset"]
                    if writer["offset"] == len(writer["data"]):
                        selector.unregister(fd)
                        if writer is command_writer:
                            report["commandsWritten"] += 1
                            if command_index == len(commands) - 1:
                                os.close(fd); all_fds.remove(fd)
                        else:
                            os.close(fd); all_fds.remove(fd)
                else:
                    label, target, cap = streams[fd]
                    try:
                        chunk = os.read(fd, 65536)
                    except BlockingIOError:
                        continue
                    if not chunk:
                        selector.unregister(fd)
                        if fd == output_read:
                            os.close(fd); all_fds.remove(fd)
                            require(inputs_written() and not reply_buffer and report["repliesMatched"] == len(expected)
                                    and report["commandsWritten"] == len(commands))
                        continue
                    # Preserve the bounded offending prefix too; no unlimited drain.
                    accepted = chunk[:max(0, cap - sizes[label])]
                    sizes[label] += len(chunk)
                    require(target.write(accepted) == len(accepted) and sizes[label] <= cap)
                    if label == "stderr":
                        errors.extend(chunk)
                    if label == "output":
                        at = report["repliesMatched"]
                        require(at < len(expected) and inputs_written())
                        if command_writer is not None:
                            require(at == command_index and report["commandsWritten"] == at + 1)
                        # Only one reply is outstanding. Reject a trailing prefix
                        # before counting this reply or preparing the observer.
                        require(b"\n" not in chunk[:-1] and len(reply_buffer) + len(chunk) <= len(expected[at]))
                        reply_buffer.extend(chunk)
                        if chunk.endswith(b"\n"):
                            line = bytes(reply_buffer); reply_buffer.clear()
                            template = expected[at]
                            if receipts is None or at < FIRST_SERVICE_REPLY:
                                require(line == template)
                            elif at == len(expected) - 1:
                                require(line == receipt_reply(service_parts[-1], receipts[0]))
                            else:
                                parts = service_parts[at - FIRST_SERVICE_REPLY]
                                start = len(parts[0])
                                code = line[start:start + len(EXECUTION_RECEIPT_TEMPLATE)]
                                require(line == receipt_reply(parts, code) and code not in receipts)
                                receipts.append(code)
                            report["repliesMatched"] += 1
                            if receipts is not None:
                                matched = time.monotonic()
                                record_buyer_timing(report["commandTimingUs"], at, launch_start, command_start, matched)
                                command_start = None
                                if at == FIRST_SERVICE_REPLY - 1:
                                    service_start = matched
                                elif at + 1 == FIRST_SERVICE_REPLY + DISTINCT_SERVICE_REQUESTS:
                                    finish_interval("secondBatch", matched)
                                elif at == len(expected) - 1:
                                    finish_interval("exactReplay", matched)
                                    report["serviceTimingUs"]["remainingAtReplay"] = max(
                                        0, round((deadline - matched) * 1_000_000))
                            if command_writer is not None and at + 1 < len(commands):
                                if peer is not None and at == FUNDING_SUBMIT_INDEX:
                                    require(child.poll() is None and time.monotonic() < deadline)
                                    if refusal:
                                        observe_funding()
                                        require(child.poll() is None and time.monotonic() < deadline)
                                        report["fundingObservedBeforeRefusal"] = True
                                    else:
                                        reserved_pause = BUYER_SERVICE_PAUSE_MS if pause_before is not None else 0
                                        report["observerBudgetRefused"] = not admission_budget_fits(
                                            deadline, reserved_pause, recovery=receipts is not None)
                                        require_observer_window(funding_window, report, reserved_pause)
                                        require(not report["observerBudgetRefused"])
                                        prepare_observer()
                                        require(child.poll() is None and time.monotonic() < deadline)
                                        report["providerObserverPreparedBeforeActivation"] = True
                                        require_service_window(funding_window, deadline, reserved_pause, report,
                                                               "ACTIVATE", 0, recovery=receipts is not None)
                                        peer.activate(funding_window, reserved_pause)
                                        report["providerActivationMatchedBeforeHandoff"] = True
                                command_index = at + 1; command_writer["data"] = commands[command_index]; command_writer["offset"] = 0
                                if command_index == pause_before:
                                    pause_start = time.monotonic()
                                    resume_service_at = pause_start + BUYER_SERVICE_PAUSE_SECONDS
                                    finish_interval("firstBatch", pause_start)
                                    report["serviceAdmissionPauseEntered"] = True
                                    require_service_window(funding_window, deadline, BUYER_SERVICE_PAUSE_MS,
                                                           report, "PAUSE", 0, recovery=True)
                                else:
                                    selector.register(command_writer["fd"], selectors.EVENT_WRITE, command_writer)
                                # Sample only after a complete match, before the next command can write.
                                if receipts is not None and command_index in SERVICE_FILE_CHECKPOINTS:
                                    checkpoint = SERVICE_FILE_CHECKPOINTS[command_index]
                                    record_service_files(report, service_samples, checkpoint, observe_service_files())
        require(not reply_buffer and report["repliesMatched"] == len(expected))
        if pause_before is not None:
            require(report["serviceAdmissionPauseMatched"]
                    and set(report["serviceDatabaseBytes"]) == set(SERVICE_FILE_CHECKPOINTS.values())
                    and report["fundingFileMetadataChanges"] == {"firstBatch": [], "secondBatch": []}
                    and report.get("replayFileMetadataChanges") == [])
        require(credential is None or report["commandsWritten"] == len(commands))
        # On this path every earlier buyer poll required a live child. The
        # observer has already been waited for. Only this process is reaped
        # between samples, including for the later keyless recovery.
        measure_usage = name in ("run", "recovery")
        before_wait = waited_child_usage() if measure_usage else None
        remaining = deadline - time.monotonic(); require(remaining > 0)
        report["childExit"] = child.wait(timeout=remaining)
        report["launchToExitUs"] = elapsed_since_us(launch_start)
        if measure_usage:
            report["waitUsage"] = usage_delta(before_wait, waited_child_usage())
        if provider_startup:
            code, marker = 4, b"ISSUED_PROVIDER_PUBLIC_PROFILE_DECODE_FAILED\nISSUED_PROVIDER_HELD\n"
        elif refusal:
            code, marker = 4, b"API_CREDIT_OPERATOR_CLOSE_UNKNOWN\n"
        elif profile_refusal:
            code, marker = 1, b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n"
        else:
            code = 0
            marker = b"ISSUED_PROVIDER_JOURNAL_INITIALIZED\n" if journal else b"API_CREDIT_OPERATOR_CLOSED\n"
        require(time.monotonic() < deadline and report["childExit"] == code
                and matches_sqlite_diagnostics(child.pid, errors, marker))
        if peer is not None:
            peer.require_running()
            require(report.get("fundingObservedBeforeRefusal" if refusal else "providerActivationMatchedBeforeHandoff") is True)
        report.update(outputEOF=True, stdoutBytes=sizes["stdout"], stderrBytes=sizes["stderr"])
        if refusal:
            report.update(status="HANDOFF_REFUSAL_REPLY_MATCHED", buyerClose="UNKNOWN")
        elif provider_startup:
            report.update(status="PROVIDER_PROFILE_DECODE_FAILURE_MATCHED", providerStatus="HELD",
                          tlsBytesProvided=0, commandFramesProvided=0)
        elif profile_refusal:
            report.update(status="PUBLIC_PROFILE_REFUSAL_PROCESS_PASS", credentialBytesProvided=0,
                          commandFramesProvided=0, credentialEOFNotUsedAsRefusalEvidence=True)
        else:
            report["status"] = "PROCESS_PROTOCOL_PASS"
        if package_files is not None:
            # Both startup diagnostics may include this child's optional SQLite warning.
            report["stderrPin"] = pin(errors)
            if name == "offer-refusal":
                report["profilePin"] = pin(profile)
        return report
    finally:
        # Never kill, reopen or start recovery after an uncertain first process.
        # A live child keeps the enclosing manager process group/owned task HELD.
        with report_file:
            try:
                with owned:
                    for fd in all_fds:
                        owned.callback(os.close, fd)
                    if child is not None:
                        code = child.poll()
                        report.update(childExit=code, childObservedLive=code is None)
            except Exception:
                report.update(status="UNKNOWN", cleanupOutcomeUnknown=True)
                raise
            finally:
                # Compute once after the exchange. Keep partial lists as raw observations only.
                if pause_before is not None:
                    samples = report["commandTimingUs"]["originals"]
                    if len(samples) == DISTINCT_SERVICE_REQUESTS:
                        report["originalTimingSummary"] = summarize_original_timings(samples)
                write_json(report_file, report)


def prepare_provider_observer(node, repo, outdir, selection, deadline, environment, provider, window):
    bounded_stage(node, repo, outdir, selection, deadline, environment, "observer-preparation", peer=provider,
                  observer_window=window)
    expected = b'{"authority":"NONE","status":"RETAINED_OBSERVER_READY","version":1}\n'
    require(read_evidence(outdir, "observer-preparation.stdout.private.json", 4096) == expected)


def unique_json_members(pairs):
    value = {}
    for name, member in pairs:
        require(name not in value)
        value[name] = member
    return value


def read_retained_funding_spv_fixture(selected):
    fixture = json.loads(selected, object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    require(type(fixture) is dict and set(fixture) == {"selection", "configuration", "commitmentMomentumHash"})
    selection, configuration = fixture["selection"], fixture["configuration"]
    commitment_hash = fixture["commitmentMomentumHash"]
    require(type(selection) is dict and type(configuration) is dict
            and type(commitment_hash) is str and re.fullmatch(r"[a-f0-9]{64}", commitment_hash) is not None
            and commitment_hash != "0" * 64)
    child_timeout_ms = configuration["childTimeoutMs"]
    require(type(child_timeout_ms) is int and 1 <= child_timeout_ms <= 60000)
    return fixture, 2 * child_timeout_ms + 3000


def retained_funding_spv_selection(original, observer_preparation, selected):
    fixture, observer_budget_ms = read_retained_funding_spv_fixture(selected)
    selection = fixture["selection"]
    commitment_hash = fixture["commitmentMomentumHash"]
    attestation = json.loads(observer_preparation, object_pairs_hook=unique_json_members,
                             parse_constant=reject_json_constant)["attestation"]
    evidence = attestation["request"]["unsignedFundingEvidence"]["inclusionEvidence"]
    height = selection["commitmentMomentumHeight"]
    # Preflight already matches the committed and handed-off buyer originals
    # and independently reconstructs this provider observer candidate.
    require(type(height) is int and 0 < height <= 2**53 - 1
            and type(evidence["momentumHeight"]) is int and height == evidence["momentumHeight"]
            and commitment_hash == evidence["momentumHash"]
            and original["expectedPins"]["binding"]["paymentHash"] == evidence["transactionHash"])
    return {"input": {"serializedCheckpoint": original["serializedCheckpoint"],
                      "expectedPins": original["expectedPins"], "selection": selection},
            "configuration": fixture["configuration"], "commitmentMomentumHash": commitment_hash}, observer_budget_ms


def observe_retained_funding(node, repo, outdir, original, data, deadline, environment):
    request, observer_budget_ms = retained_funding_spv_selection(
        original, data["observerPreparation"], data[SPV_FIXTURE])
    maximum_open_ms = int((deadline - time.monotonic()) * 1000)
    require(observer_budget_ms < maximum_open_ms <= 120000)
    payload = canonical_line({**request, "maximumOpenMs": maximum_open_ms})
    require(len(payload) <= SPV_INPUT_CAP)
    selection = {"inputPin": pin(payload), "selectionPin": pin(data[SPV_FIXTURE]),
                 "observerPreparationPin": pin(data["observerPreparation"]), "maximumOpenMs": maximum_open_ms}
    save(outdir / (SPV_STAGE + ".input.private.json"), selection)
    require(admission_budget_fits(deadline, observer_budget_ms, recovery=False))
    bounded_stage(node, repo, outdir, payload, deadline, environment, SPV_STAGE)
    expected = {"version": 2, "status": "CONTENT_INCLUSION_OBSERVED", "authority": "NONE",
                "inputSha256": selection["inputPin"]["sha256"]}
    receipt = checked(outdir / (SPV_STAGE + ".stdout.private.json"), 1024, True)
    expected_line = (json.dumps(expected, separators=(",", ":")) + "\n").encode()
    require(receipt == expected_line and time.monotonic() < deadline)
    return {"result": expected, **selection}


def validate_manifest(manifest):
    require(type(manifest) is dict)
    refusal = REFUSAL_PIN in manifest
    keys = {"version", "node", "repository", "sourcePins", "fixturePins", "bootstrapMs", "totalMs"}
    if refusal:
        keys.add(REFUSAL_PIN)
        require(type(manifest[REFUSAL_PIN]) is str and re.fullmatch(r"[a-f0-9]{64}", manifest[REFUSAL_PIN])
                and type(manifest.get("fixturePins")) is dict and SPV_FIXTURE not in manifest["fixturePins"])
    require(set(manifest) == keys and type(manifest["version"]) is int
            and manifest["version"] == (REFUSAL_MANIFEST_VERSION if refusal else MANIFEST_VERSION))
    require(type(manifest["bootstrapMs"]) is int and 1 <= manifest["bootstrapMs"] <= 60000)
    require(refusal or manifest["bootstrapMs"] > HISTORY_PAUSE_MS)
    minimum = BUYER_SERVICE_PAUSE_MS + (0 if refusal else MIN_HISTORY_BOOTSTRAP_MS)
    require(type(manifest["totalMs"]) is int and minimum < manifest["totalMs"] <= 120000)
    node = manifest["node"]
    require(type(node) is dict and set(node) == {"path", "bytes", "sha256"}
            and type(node["path"]) is str and "\0" not in node["path"])
    node_path = Path(node["path"])
    require(node_path.is_absolute() and str(node_path) == node["path"] and ".." not in node_path.parts)
    require_pin({key: node[key] for key in ("bytes", "sha256")}, 1, 268435456)


def read_manifest(scratch, manifest_path, expected_digest):
    require(scratch.is_absolute() and scratch.is_dir() and scratch.stat().st_uid == os.getuid() and scratch.stat().st_mode & 0o077 == 0)
    require(manifest_path.parent == scratch)
    return decode_manifest(checked(manifest_path, MANIFEST_CAP, True), expected_digest)


def decode_manifest(raw, expected_digest):
    require(type(raw) is bytes and 0 < len(raw) <= MANIFEST_CAP)
    manifest_pin = pin(raw)
    require(manifest_pin["sha256"] == expected_digest)
    manifest = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_json_members)
    validate_manifest(manifest)
    return manifest, manifest_pin


def read_fixture_purchase_terms(run_profile):
    terms = json.loads(run_profile["purchaseExpectationJson"], object_pairs_hook=unique_json_members,
                       parse_constant=reject_json_constant)["terms"]
    units, amount = terms["totalUnits"], terms["requirement"]["amount"]
    require(type(units) is int and DISTINCT_SERVICE_REQUESTS <= units <= 9007199254740991)
    require(type(amount) is str and re.fullmatch(r"[1-9][0-9]{0,76}", amount) is not None
            and int(amount) <= MAX_ZENON_AMOUNT)
    return terms


def require_fixture_pins(fixtures):
    require(type(fixtures) is dict and set(fixtures) - {SPV_FIXTURE} == set(FILES))
    if SPV_FIXTURE in fixtures:
        require_pin(fixtures[SPV_FIXTURE], 1, SPV_INPUT_CAP)
    for name, cap in CAPS.items():
        require_pin(fixtures[name], 1, cap)
    for name, (minimum, maximum) in PRIVATE_FIXTURE_SIZES.items():
        require_pin(fixtures[name], minimum, maximum)


def prepare_candidate_manifest(repo, selection):
    require(type(selection) is dict)
    refusal = REFUSAL_PIN in selection
    keys = {"version", "node", "bootstrapMs", "totalMs", "fixturePins", "sourcePinsSha256"}
    if refusal:
        keys.add(REFUSAL_PIN)
    require(set(selection) == keys and type(selection["version"]) is int
            and selection["version"] == (2 if refusal else 1))
    require_fixture_pins(selection["fixturePins"])
    manifest = dict(version=REFUSAL_MANIFEST_VERSION if refusal else MANIFEST_VERSION,
                    repository=str(repo), sourcePins=[],
                    **{key: selection[key] for key in ("node", "bootstrapMs", "totalMs", "fixturePins")})
    if refusal:
        manifest[REFUSAL_PIN] = selection[REFUSAL_PIN]
    validate_manifest(manifest)
    require(type(selection["sourcePinsSha256"]) is str and re.fullmatch(r"[a-f0-9]{64}", selection["sourcePinsSha256"]) is not None)
    rows = (source_pin_plan(repo, retained_funding=True) if SPV_FIXTURE in selection["fixturePins"]
            else source_pin_plan(repo))
    require(pin(canonical_line(rows))["sha256"] == selection["sourcePinsSha256"])
    manifest["sourcePins"] = rows
    raw = canonical_line(manifest)
    require(len(raw) <= MANIFEST_CAP)
    return raw


def capture_buyer_commands(frames):
    commands = []
    ids = set()
    for frame in frames:
        command = json.loads(frame.decode("utf-8"), object_pairs_hook=unique_json_members,
                             parse_constant=reject_json_constant)
        require(type(command) is dict and canonical_line(command) == frame)
        identifier = command.get("id")
        require(set(command) == {"version", "id", "operation", "input"}
                and type(command["version"]) is int and command["version"] == 1
                and type(command["input"]) is dict
                and type(identifier) is str and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,63}", identifier)
                and identifier not in ids)
        ids.add(identifier)
        commands.append(command)
    require(commands[-1]["input"] == {})
    return commands


def require_expected_reply(command, line, result):
    # Compare canonical bytes, including the final LF. Python object equality
    # would accept numeric substitutes for the declared booleans.
    expected = dict(version=1, id=command["id"], operation=command["operation"],
                    outcome="CALLBACK_RETURNED", result=result)
    require(line == canonical_line(expected))


def checked_service_resource(buyer, recovery_bytes, handoff, first):
    config = buyer["configuration"]
    store = config["storeOptions"]
    service = config.get("serviceOptions")
    require(type(service) is dict and type(service.get("transportOptions")) is dict)
    origin = service["transportOptions"].get("origin")
    policy = store.get("custodyPolicy")
    require(type(origin) is str and type(policy) is dict
            and policy.get("serviceResourceUrl") == origin + "/service-credit/v1/execute")
    recovery = json.loads(recovery_bytes, object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    require(type(recovery) is dict and canonical_line(recovery.get("selection")) == canonical_line(handoff)
            and recovery.get("requestKey") == dict(grantId=handoff["selectedGrantId"], requestId=first.get("requestId"))
            and recovery.get("authorizationHeader") == first.get("authorizationHeader"))
    payer = recovery.get("payerOptions")
    require(type(payer) is dict and payer.get("selectedGrantId") == handoff["selectedGrantId"]
            and payer.get("fundingResourceUrl") == store["resourceUrl"]
            and canonical_line(payer.get("custodyPolicy")) == canonical_line(policy))
    return policy["serviceResourceUrl"]


def require_service_proof_text(proof):
    # Only the envelope bounds belong here. Node verifies the actual proof.
    require(type(proof) is str and proof.startswith("ServiceCredit ")
            and 14 < len(proof.encode()) <= 1024 and not any(c in proof for c in "\r\n\0"))


def service_request_text(grant_id, request_id, ceiling):
    """The inner descriptor uses dispatcher field order, unlike the sorted outer command."""
    require(type(ceiling) is int and 1 <= ceiling <= 2**53 - 1)
    expected = dict(modelVersion=1, grantId=grant_id, requestId=request_id,
                    method="POST", routeId="service-credit.execute.v1",
                    canonicalBodyDigest="sha256:" + hashlib.sha256(b"").hexdigest(),
                    selectedContentType="application/json", maxCostUnits=ceiling)
    return json.dumps(expected, separators=(",", ":"))


def checked_history_authorization(call):
    """Bind the declared proof to the exact original before projecting away the descriptor."""
    header = call.get("authorizationHeader")
    require_service_proof_text(header)
    token = header.removeprefix("ServiceCredit ")
    require(re.fullmatch(r"[A-Za-z0-9_-]+", token))
    raw = urlsafe_b64decode(token + "=" * (-len(token) % 4))
    proof = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    require(type(proof) is dict and set(proof) == {
        "proofVersion", "grantId", "requestId", "maxCostUnits", "publicKey", "signature"})
    require(type(proof["proofVersion"]) is int and proof["proofVersion"] == 1
            and proof["grantId"] == call["grantId"] and proof["requestId"] == call["requestId"]
            and all(type(proof[k]) is str and proof[k] for k in ("publicKey", "signature")))
    # Require canonical JSON and unpadded base64url without replacing the retained header.
    # Only the product verifier can establish the key commitment and signature.
    require(urlsafe_b64encode(canonical_line(proof)[:-1]).rstrip(b"=") == token.encode("ascii"))
    require(call.get("originalRequestJson") == service_request_text(
        call["grantId"], call["requestId"], proof["maxCostUnits"]))
    return header


def require_service_correlations(commands, replies, buyer, recovery_bytes):
    """Bind the ordered receipt slots to their original calls before any launch."""
    first = commands[FIRST_SERVICE_REPLY]["input"]
    handoff = commands[FIRST_SERVICE_REPLY - 1]["input"]
    require(type(handoff.get("selectedGrantId")) is str
            and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", handoff["selectedGrantId"]))
    resource = checked_service_resource(buyer, recovery_bytes, handoff, first)
    marker = EXECUTION_RECEIPT_TEMPLATE.decode("ascii")
    response = canonical_line(dict(ok=True, resultCode=marker))[:-1].decode("ascii")
    originals = set()
    for index in range(FIRST_SERVICE_REPLY, BUYER_REPLY_FRAMES):
        command = commands[index]
        replay = index == BUYER_REPLY_FRAMES - 1
        operation = "replayService" if replay else "submitService"
        call = command["input"]
        require(command["operation"] == operation and call.get("grantId") == handoff["selectedGrantId"]
                and type(call.get("requestId")) is str
                and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", call["requestId"]))
        require_expected_reply(command, replies[index], dict(
            apiCreditServiceResultVersion=1, grantId=call["grantId"], requestId=call["requestId"],
            resultCode=marker, responseJson=response, replayed=replay, newDispatchRequested=not replay,
            source="LOCAL_RECORDED_RESPONSE", authority="NONE", serviceDelivery="NOT_ESTABLISHED"))
        if replay:
            require(canonical_line(call) == canonical_line(first))
        else:
            require(set(call) == {"grantId", "requestId", "originalRequestJson", "originalBodyBase64",
                                  "serviceResourceUrl", "authorizationHeader"}
                    and call["serviceResourceUrl"] == resource and call["originalBodyBase64"] == "")
            require(call["requestId"] not in originals)
            originals.add(call["requestId"])


def declared_original_payment(commands, replies, buyer):
    """Reconstruct all four positive funding replies from command and profile inputs."""
    initial = commands[:FIRST_SERVICE_REPLY]
    require(tuple(command.get("operation") for command in initial) == BUYER_INITIAL_COMMANDS)
    prepare, commit, submit, handoff = initial
    original = handoff["input"].get("originalPayment")
    header = buyer.get("paymentRequiredHeader")
    challenge = prepare["input"].get("challenge")
    require(type(header) is str and 0 < len(header.encode()) <= 5464
            and type(challenge) is dict and challenge.get("paymentRequiredHeader") == header
            and handoff["input"].get("paymentRequiredHeader") == header)
    require(type(original) is dict and set(original) == {"resourceUrl", "expectedPins", "serializedCheckpoint"}
            and original["resourceUrl"] == buyer["configuration"]["storeOptions"]["resourceUrl"]
            and type(original["serializedCheckpoint"]) is str and 0 < len(original["serializedCheckpoint"].encode()) <= 32768)
    pins = original["expectedPins"]
    require(type(pins) is dict and type(pins.get("binding")) is dict)
    # Python equality alone would allow true and 1 to name the same pin.
    require(canonical_line(commit["input"].get("expectedPins")) == canonical_line(submit["input"].get("expectedPins"))
            == canonical_line(pins))
    transaction = pins["binding"].get("paymentHash")
    require(type(transaction) is str and re.fullmatch(r"[0-9a-f]{64}", transaction))
    common = dict(authority="NONE", serviceDelivery="NOT_ESTABLISHED")
    require_expected_reply(prepare, replies[0], dict(
        **common, phase="AWAITING_INDEPENDENT_PINS", transactionHash=transaction,
        paymentRequiredHeader=header, serializedCheckpoint=original["serializedCheckpoint"],
        candidatePins=pins, independentPinsRequired=True, persistence="NOT_PERFORMED"))
    require_expected_reply(commit, replies[1], dict(
        **common, phase="LOCAL_STORE_READBACK_MATCHED", transactionHash=transaction, publication="NOT_PERFORMED"))
    require_expected_reply(submit, replies[2], dict(
        **common, phase="FUNDING_INTAKE_BOUND", transactionHash=transaction, fundingIntakeStatus="BOUND",
        chainPublication="NOT_ESTABLISHED", inclusion="NOT_ESTABLISHED", grant="NOT_ESTABLISHED"))
    require_expected_reply(handoff, replies[3], dict(
        **common, phase="SERVICE_CLIENT_OPEN_ORIGINAL_RESTORED", grantActivation="NOT_ESTABLISHED"))
    return original


def require_fixture_endpoints(fixture, buyer, provider):
    # Match the three declarations without opening listeners or selecting replacement ports.
    try:
        read = buyer["loopbackRead"]
        config = buyer["configuration"]
        transport = provider["transport"]
        bind = transport["bind"]
        buyer_port, provider_port, service_port = fixture["buyerPort"], fixture["providerPort"], bind["port"]
        ports = (buyer_port, provider_port, service_port)
        require(all(type(port) is int and 1024 <= port <= 65535 for port in ports) and len(set(ports)) == 3)
        require(all(type(buyer[key]) is int and buyer[key] == 3
                    for key in ("operatorBootstrapVersion", "productProfileVersion")))
        require(read["profile"] == "LOOPBACK_QUALIFICATION_V1"
                and type(read["port"]) is int and read["port"] == buyer_port
                and provider["chain"]["rpcUrl"] == f"ws://127.0.0.1:{provider_port}/")
        origin = f"https://127.0.0.1:{service_port}"
        require(bind["host"] == "127.0.0.1" and transport["origin"] == origin
                and config["serviceOptions"]["transportOptions"]["origin"] == origin)
        funding = origin + "/funding"
        require(provider["funding"]["resourceUrl"] == funding and config["storeOptions"]["resourceUrl"] == funding
                and config["fundingOptions"]["fundingTransportOptions"]["resourceUrl"] == funding)
    except (KeyError, TypeError):
        raise ValueError("API_CREDIT_LINUX_ACCEPTANCE_REFUSED") from None


def fixture_rpc_counts(data, transaction, buyer, provider):
    # Check the same selection before staging and again on independently read files.
    require(b"\n" not in data and b"\r" not in data)
    fixture = json.loads(data, object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    require(type(fixture) is dict and set(fixture) == {"version", "buyerPort", "providerPort",
                                                       "originalTransactionHash", "transcript"})
    require(type(fixture["version"]) is int and fixture["version"] == 1
            and fixture["originalTransactionHash"] == transaction)
    require_fixture_endpoints(fixture, buyer, provider)
    routes = fixture["transcript"]
    require(type(routes) is dict and routes.keys() == RPC_ROUTE_LIMITS.keys()
            and all(type(rows) is list and 1 <= len(rows) <= RPC_ROUTE_LIMITS[route]
                    for route, rows in routes.items()))
    return {route: len(rows) for route, rows in routes.items()}


def read_fixture_attestation(raw):
    """Read the canonical v2 observer selection shared by the clean and retained paths."""
    observer = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_json_members,
                          parse_constant=reject_json_constant)
    require(type(observer) is dict and set(observer) == {"version", "observations", "attestation"}
            and type(observer["version"]) is int and observer["version"] == 2
            and canonical_line(observer) == raw)
    observations = observer["observations"]
    require(type(observations) is list and 1 <= len(observations) <= 4)
    previous = -1
    for row in observations:
        require(type(row) is dict and set(row) == {"expectedRevision", "reply"}
                and type(row["expectedRevision"]) is int
                and previous < row["expectedRevision"] <= 9007199254740991
                and type(row["reply"]) is str and row["reply"])
        previous = row["expectedRevision"]
    require(observations[0]["expectedRevision"] == 0)
    attestation = observer["attestation"]
    require(type(attestation) is dict
            and set(attestation) == {"observerRevision", "outboxRevision", "request", "envelope"}
            and type(attestation["observerRevision"]) is int
            and previous < attestation["observerRevision"] <= 9007199254740991
            and type(attestation["outboxRevision"]) is int and attestation["outboxRevision"] == 1)
    return attestation


def match_fixture_observer(data, original, terms):
    """Compare independent declarations. Node still replays the observations
    and verifies the envelope and proofs before any application can start.
    """
    attestation = read_fixture_attestation(data["observerPreparation"])
    request, envelope = attestation["request"], attestation["envelope"]
    activation = json.loads(data["providerActivation"], object_pairs_hook=unique_json_members,
                            parse_constant=reject_json_constant)
    require(type(activation) is dict and type(activation.get("argument")) is dict)
    argument = activation["argument"]
    transaction = original["expectedPins"]["binding"]["paymentHash"]
    require(type(request) is dict and type(envelope) is dict)
    require(argument.get("observerFileName") == "funding-observer-" + transaction + ".sqlite")
    for field, other in (("recordKey", argument), ("attestationId", envelope)):
        value = request.get(field)
        require(type(value) is str and re.fullmatch(r"sha256:[0-9a-f]{64}", value) and value == other.get(field))
    record = request.get("unsignedFundingEvidence")
    require(type(record) is dict and record.get("transactionId") == "zenontx:" + transaction
            and type(record.get("inclusionEvidence")) is dict
            and record["inclusionEvidence"].get("transactionHash") == transaction
            and type(record.get("expiresAt")) is int and record["expiresAt"] == terms["expiresAt"])
    return attestation


def read_clean_receipt(prepared):
    require(type(prepared) is bytes and 0 < len(prepared) <= PREFLIGHT_INPUT_CAP
            and prepared.endswith(b"\n") and prepared.count(b"\n") == 1 and b"\r" not in prepared)
    receipt = json.loads(prepared.decode("utf-8"), object_pairs_hook=unique_json_members,
                         parse_constant=reject_json_constant)
    require(type(receipt) is dict and set(receipt) == {
        "version", "status", "nativeExecutions", "fixturePins", "expectedRpcCalls",
        "minimumProviderJournalBytes", "recordedHistoryInputPin", *PREPARED_OUTPUTS,
    })
    require(type(receipt["version"]) is int and receipt["version"] == 2
            and receipt["status"] == "CLEAN_FIXTURES_PREPARED"
            and type(receipt["nativeExecutions"]) is int and receipt["nativeExecutions"] == 0)
    declared = receipt["fixturePins"]
    require(type(declared) is dict and set(declared) == {*PREPARED_PROFILES, *PREPARED_OUTPUTS})
    for name, row in declared.items():
        require_pin(row, 1, CAPS[name])
    return receipt


def prepared_fixture_bytes(profiles, receipt, pins, total_ms, observer_preparation):
    """Verify the complete clean selection before manifest assembly and again before staging."""
    require(type(profiles) is dict and set(profiles) == set(PREPARED_PROFILES))
    data = {}
    for name in (*PREPARED_PROFILES, *PREPARED_OUTPUTS):
        text = profiles[name] if name in profiles else receipt[name]
        require(type(text) is str and len(text) <= CAPS[name])
        raw = text.encode("utf-8")
        require(pin(raw) == receipt["fixturePins"][name] == pins[name])
        data[name] = raw
    require(type(observer_preparation) is bytes and len(observer_preparation) == pins["observerPreparation"]["bytes"]
            and pin(observer_preparation) == pins["observerPreparation"])
    data["observerPreparation"] = observer_preparation
    require(set(data) == set(CAPS))

    buyer = json.loads(data["runProfile"], object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    provider = json.loads(data["providerProfile"], object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    commands, replies = capture_buyer_transcript(data, buyer["limits"])
    calls = capture_buyer_commands(commands)
    original = declared_original_payment(calls, replies, buyer)
    require_service_correlations(calls, replies, buyer, data["recoveryProfile"])
    history_profile, _ = recorded_history_plan(data, commands)
    require_history_input_pin(receipt["recordedHistoryInputPin"], pin(history_profile))
    counts = fixture_rpc_counts(data["rpcFixture"], original["expectedPins"]["binding"]["paymentHash"], buyer, provider)
    require(canonical_line(counts) == canonical_line(receipt["expectedRpcCalls"]))
    required, limit = receipt["minimumProviderJournalBytes"], provider["journal"]["maxFileBytes"]
    require(type(required) is int and type(limit) is int and 0 < required <= limit)

    terms = read_fixture_purchase_terms(buyer)
    match_fixture_observer(data, original, terms)
    window = read_fixture_funding_window(terms, provider, observer_preparation)
    funding_ms = buyer["configuration"]["fundingOptions"]["deadlineMs"]
    require(type(funding_ms) is int and 1 <= funding_ms <= 60000)
    require(type(total_ms) is int and funding_ms + BUYER_SERVICE_PAUSE_MS + MIN_BEFORE_HISTORY_MS <= total_ms <= 120000)
    opens, closes = funding_start_window(window, funding_ms, BUYER_SERVICE_PAUSE_MS)
    require(opens < closes)
    encode_preflight_payload(data)
    prepare_probe_inputs(data, total_ms)
    return data, buyer


def _synthetic_binary_inputs(parts):
    """Frame only caller-supplied synthetic bytes. Both peers use captureIssuedProviderTlsFrame."""
    require(type(parts) is dict and set(parts) == set(PRIVATE_FIXTURE_SIZES))
    credential = parts["credential"]
    require(type(credential) is bytes and len(credential) == 32)
    binaries = {}
    for role in ("providerTls", "rpcTls"):
        pair = parts[role]
        require(type(pair) is dict and set(pair) == {"key", "cert"})
        key, cert = pair["key"], pair["cert"]
        require(all(type(value) is bytes and 1 <= len(value) <= TLS_PART_LIMIT for value in (key, cert)))
        binaries[role] = TLS_LENGTHS.pack(len(key), len(cert)) + key + cert
    binaries["credential"] = credential
    return binaries


def synthetic_fixture_pins(parts):
    """Only these pins may enter the compact selection. No key generation or TLS validation."""
    return {role: pin(raw) for role, raw in _synthetic_binary_inputs(parts).items()}


def check_prepared_handoff_refusal(profile, commands, replies, selected, digest):
    """Check the DATA selector's fourth pair against the complete positive reference."""
    require(type(selected) is dict)
    for value in (digest, selected["referenceSelectionDigest"], selected["providerSelectionDigest"]):
        require(type(value) is str and re.fullmatch(r"[a-f0-9]{64}", value))
    preflight = dict(handoffRefusal=selected, handoffRefusalSha256=digest,
                     selectionDigest=selected["referenceSelectionDigest"],
                     providerSelectionDigest=selected["providerSelectionDigest"])
    return handoff_refusal_transcript(profile, commands.splitlines(keepends=True),
                                      replies.splitlines(keepends=True), preflight, digest)


def check_staging_capacity(spending, required, mark_stage):
    mark_stage("STAGING_SPACE_READ")
    available = spending_available_bytes(spending)
    mark_stage("STAGING_CAPACITY")
    require_capacity(required, available)
    mark_stage("STAGING")


def stage_clean_fixtures(task, *, manifest_sha256, profiles, prepared, observer_preparation,
                         new_manifest=None, synthetic_parts=None, before_write=None, mark_stage=lambda _stage: None):
    """Stage reviewed clean inputs. Adding synthetic binaries requires a fresh manifest."""
    return _stage_fixtures(task, manifest_sha256, profiles, prepared, observer_preparation,
                           new_manifest, synthetic_parts, None, before_write, mark_stage)


def stage_handoff_refusal_fixtures(task, *, manifest_sha256, profiles, prepared, observer_preparation,
                                   new_manifest, synthetic_parts, handoff_refusal, before_write=None,
                                   mark_stage=lambda _stage: None):
    """Require a fresh, complete v12 candidate. Never replace an existing clean manifest."""
    require(new_manifest is not None and synthetic_parts is not None and type(handoff_refusal) is dict)
    return _stage_fixtures(task, manifest_sha256, profiles, prepared, observer_preparation,
                           new_manifest, synthetic_parts, handoff_refusal, before_write, mark_stage)


def _stage_fixtures(task, manifest_sha256, profiles, prepared, observer_preparation,
                    new_manifest, synthetic_parts, handoff_refusal, before_write, mark_stage):
    require(type(manifest_sha256) is str and re.fullmatch(r"[a-f0-9]{64}", manifest_sha256))
    scratch = task.scratch
    manifest_path = scratch / "manifest.private.json"
    if new_manifest is None:
        manifest, manifest_pin = read_manifest(scratch, manifest_path, manifest_sha256)
    else:
        require(scratch.is_absolute() and ".." not in scratch.parts)
        manifest, manifest_pin = decode_manifest(new_manifest, manifest_sha256)
        require(canonical_line(manifest) == new_manifest)
    pins = manifest["fixturePins"]
    require_fixture_pins(pins)
    version = REFUSAL_MANIFEST_VERSION if handoff_refusal is not None else MANIFEST_VERSION
    require(manifest["version"] == version and SPV_FIXTURE not in pins)
    binaries = {}
    if synthetic_parts is not None:
        require(new_manifest is not None)
        binaries = _synthetic_binary_inputs(synthetic_parts)
        require(all(pin(raw) == pins[role] for role, raw in binaries.items()))
    repo = Path(__file__).resolve().parents[1]
    require(manifest["repository"] == str(repo))
    require(canonical_line(manifest["sourcePins"]) == canonical_line(source_pin_plan(repo)))
    receipt = read_clean_receipt(prepared)
    data, buyer = prepared_fixture_bytes(profiles, receipt, pins, manifest["totalMs"], observer_preparation)
    if handoff_refusal is not None:
        check_prepared_handoff_refusal(data["runProfile"], data["commands"], data["runReplies"],
                                       handoff_refusal, manifest[REFUSAL_PIN])
    fixture_paths(scratch, data)
    binary_size = sum(map(len, binaries.values()))
    total = sum(map(len, data.values())) + binary_size
    spending = buyer["spendingFile"]
    if new_manifest is not None:
        require(str(private_store_directory(scratch).st_dev) == spending["filePolicy"]["expectedDevice"])
        require(optional_lstat(manifest_path) is None)
        total += len(new_manifest)
    required = spending_required_bytes(spending["filePolicy"])
    check_staging_capacity(spending, required + total, mark_stage)
    require(optional_lstat(scratch / "linux-cli-acceptance") is None)
    require(all(optional_lstat(scratch / FILES[name]) is None for name in (*data, *binaries)))

    # Include the current file in the owner's check. The task manager still
    # enforces exclusive writes and quota, and retains partial output on error.
    remaining = total

    def write(path, raw):
        nonlocal remaining
        if before_write is not None:
            before_write(remaining)
        require(task.write(path.name, raw, disposable=False) == path)
        remaining -= len(raw)

    if new_manifest is not None:
        write(manifest_path, new_manifest)
        read_manifest(scratch, manifest_path, manifest_sha256)
    for name, raw in data.items():
        write(scratch / FILES[name], raw)
    for name in data:
        require(pin(checked(scratch / FILES[name], CAPS[name], True)) == pins[name])
    read_manifest(scratch, manifest_path, manifest_sha256)
    status = "CLEAN_TEXT_INPUTS_STAGED" if new_manifest is None else "CLEAN_CANDIDATE_STAGED"
    if binaries:
        # Keep the credential last. Never reopen binary contents during staging or file-only checks.
        check_staging_capacity(spending, required + binary_size, mark_stage)
        for role, raw in binaries.items():
            path = scratch / FILES[role]
            write(path, raw)
            info = checked_stat(path, PRIVATE_FIXTURE_SIZES[role][1], True)
            require(info.st_size == len(raw) and stat.S_IMODE(info.st_mode) == 0o600
                    and str(info.st_dev) == spending["filePolicy"]["expectedDevice"])
        read_manifest(scratch, manifest_path, manifest_sha256)
        status = "SYNTHETIC_CANDIDATE_STAGED" if handoff_refusal is None else "HANDOFF_REFUSAL_CANDIDATE_STAGED"
    require(remaining == 0)
    check_staging_capacity(spending, required, mark_stage)
    return dict(version=1, status=status, manifestPin=manifest_pin,
                files=len(data) + len(binaries) + int(new_manifest is not None),
                bytes=total, applicationProgramsExecuted=0, nativeAcceptance="NOT_ESTABLISHED")


def read_fixture_inputs(scratch, pins, *, mark_stage=lambda _stage: None):
    require_fixture_pins(pins)

    def stage(name, operation):
        # Only callers below supply roles, always from the runner's constants.
        role = re.sub(r"([A-Z])", r"_\1", name).upper()
        mark_stage(f"FIXTURE_{role}_{operation}")

    for name, (_, maximum) in PRIVATE_FIXTURE_SIZES.items():
        if name not in RPC_DESCRIPTOR_CAPS:
            stage(name, "METADATA")
            require(checked_stat(scratch / FILES[name], maximum, True).st_size == pins[name]["bytes"])
    for name, cap in RPC_DESCRIPTOR_CAPS.items():
        stage(name, "METADATA")
        check_rpc_descriptor_file(scratch / FILES[name], cap, pins[name])

    def read_text(name, filename, cap):
        stage(name, "READ")
        value = checked(scratch / filename, cap, True)
        matches = pin(value) == pins[name]
        if not matches:
            stage(name, "SIZE" if len(value) != pins[name]["bytes"] else "DIGEST")
        require(matches)
        return value

    data = {name: read_text(name, FILES[name], cap) for name, cap in CAPS.items()}
    if SPV_FIXTURE in pins:
        data[SPV_FIXTURE] = read_text(SPV_FIXTURE, SPV_FIXTURE_FILE, SPV_INPUT_CAP)
    mark_stage("FIXTURE_PATHS")
    return data, fixture_paths(scratch, data)


def encode_preflight_payload(inputs):
    text = {name: raw.decode("utf-8") for name, raw in inputs.items()}
    payload = json.dumps(text, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    require(len(payload) <= PREFLIGHT_INPUT_CAP)
    return payload


def require_rpc_selection(data, selection):
    # The fixture bytes were bound to the private manifest before preflight.
    # Count the same four routes here, independently of the returned counts.
    require(type(selection) is dict and selection.get("status") == "RPC_SELECTION_MATCHED"
            and selection.get("rpcFixturePin") == pin(data))
    fixture = json.loads(data, object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    require(type(fixture) is dict)
    routes = fixture.get("transcript")
    require(type(routes) is dict and set(routes) == {"/rpc/first", "/rpc/second", "/rpc/account", "/"}
            and all(type(rows) is list and rows for rows in routes.values()))
    counts = {route: len(rows) for route, rows in routes.items()}
    expected = selection.get("expectedRpcCalls")
    require(expected == counts and all(type(value) is int for value in expected.values()))
    return counts


def acceptance_child_environment(node, scratch):
    # The optional ws accelerators are outside the reviewed catalogs. The
    # buyer and provider must use the same package profile as the RPC fixture.
    return {
        "PATH": str(node.parent), "LANG": "C", "TZ": "UTC", "TMPDIR": str(scratch),
        "NODE_DISABLE_COMPILE_CACHE": "1", "SPV_TASK_SCRATCH": str(scratch),
        "WS_NO_BUFFER_UTIL": "1", "WS_NO_UTF_8_VALIDATE": "1",
    }


def check_cli_startup(node, repo, outdir, role, deadline, environment, *, captures=None, **outputs):
    """Reach the public profile decoder on the normal CLI with no command or private input."""
    require(role in ("buyer", "provider"))
    phase = "provider-package-startup" if role == "provider" else "package-startup"
    result = exchange(node, repo, outdir, phase, b"{}", b"", [], [], 10000, deadline, environment, **outputs)
    require(result["phase"] == phase and result["childObservedLive"] is False
            and result["outputEOF"] is True and result["stdoutBytes"] == 0
            and result["commandFramesProvided"] == result["commandsWritten"] == result["repliesMatched"] == 0)
    if role == "provider":
        require(result["status"] == "PROVIDER_PROFILE_DECODE_FAILURE_MATCHED"
                and result["providerStatus"] == "HELD" and result["childExit"] == 4 and result["tlsBytesProvided"] == 0)
    else:
        require(result["status"] == "PUBLIC_PROFILE_REFUSAL_PROCESS_PASS"
                and result["childExit"] == 1 and result["credentialBytesProvided"] == 0)
    if captures is not None:
        captures.update({phase + ".process.private.json": pin(canonical_line(result)),
                         phase + ".output.private.bin": pin(b""), phase + ".stdout.private.bin": pin(b""),
                         phase + ".stderr.private.bin": result["stderrPin"]})
    return result["status"]


def _package_selection(selection, mode):
    require(sys.platform == "linux" and type(selection) is dict and mode in PACKAGE_STEPS)
    fields = {"version", "nodePath", "runtimeBinaryPin", "sourcePinsSha256", "retainedFunding"}
    # A v1 approval for a single mode cannot select the combined sequence.
    for name, value in PACKAGE_SCOPES.items():
        if mode in (name, "readiness"):
            fields.add(name)
            require(selection.get(name) == value)
    require(set(selection) == fields
            and type(selection["version"]) is int and selection["version"] == (2 if mode == "readiness" else 1)
            and type(selection["retainedFunding"]) is bool)
    require_pin(selection["runtimeBinaryPin"], 120, 268435456)
    require(re.fullmatch(r"[a-f0-9]{64}", selection["sourcePinsSha256"]))
    return absolute_host_path(selection["nodePath"])


def _reserved_slots(mode):
    if mode in EXECUTION_MODES:
        yield "inputs.private.json"
        yield "result.private.json"
        probes = ["preflight", "payer-setup"]
        exchanges = ["offer-refusal"]
        if mode in ("payer-only", "owner-stores"):
            yield PAYER_REQUEST
            yield PAYER_REPLY
        if mode == "owner-stores":
            yield JOURNAL_REQUEST
            yield JOURNAL_REPLY
            yield STORE_REQUEST
            yield STORE_REPLY
            yield OBSERVER_REQUEST
            yield OBSERVER_REPLY
            yield REVISION_REQUEST
            yield REVISION_REPLY
            yield SPENDING_REQUEST
            yield SPENDING_REPLY
        if mode != "payer-only":
            yield "rpc-fixture.process.private.json"
            yield "rpc-fixture.stdout.private.bin"
            yield "rpc-fixture.stderr.private.bin"
            probes.append("ledger-before")
            exchanges.extend(["provider-journal", "provider"])
            if mode in ("clean", "owner-stores"):
                probes.extend(["observer-preparation", "service-negatives", "ledger-after"])
                exchanges.extend(["run", "recovery"])
            else:
                exchanges.append("handoff-refusal")
    elif mode in STAGED_CHECKS:
        probes = ["preflight"]
        exchanges = ["offer-refusal"] if mode == "offer-refusal" else []
    else:
        require(mode in PACKAGE_STEPS)
        steps = PACKAGE_STEPS[mode]
        probes = ["package-links"] if "links" in steps else []
        if "admission" in steps:
            probes.extend(ADMISSION_ROLES)
        if "exports" in steps:
            probes.append("package-exports")
        exchanges = ("package-startup", "provider-package-startup") if "startup" in steps else ()
    for stage in probes:
        for suffix in ("process.private.json", "stdout.private.json", "stderr.private.bin"):
            yield stage + "." + suffix
    for stage in exchanges:
        for suffix in ("process.private.json", "output.private.bin", "stdout.private.bin", "stderr.private.bin"):
            yield stage + "." + suffix


def _directory_id(path):
    info = private_store_directory(path)
    return info.st_dev, info.st_ino


def _slot_identity(info):
    require(stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1)
    return (*identity(info), info.st_ctime_ns)


def _check_folder(root, mode):
    if mode in EXECUTION_MODES:
        return root / "linux-cli-acceptance"
    return root / (("linux-candidate-" if mode in STAGED_CHECKS else "linux-package-") + mode)


def _slot_cap(name):
    if name == REVISION_REQUEST:
        return 803
    if name == REVISION_REPLY:
        return 456
    if name in (SPENDING_REQUEST, OBSERVER_REQUEST):
        return 74
    if name in (SPENDING_REPLY, OBSERVER_REPLY):
        return 72
    if name == JOURNAL_REQUEST:
        return 73
    if name == JOURNAL_REPLY:
        return 71
    if name == STORE_REQUEST:
        return 145
    if name == STORE_REPLY:
        return 144
    if name in (PAYER_REQUEST, PAYER_REPLY):
        return 65
    if name == "selection.private.json":
        return MANIFEST_CAP
    if name in ("run.output.private.bin", "handoff-refusal.output.private.bin"):
        return CAPS["runReplies"]
    if name == "recovery.output.private.bin":
        return HISTORY_LINE_BYTES + 1
    return 65536


class _ReservedFiles:
    """The task owner registers all files before foreground capture starts."""

    def __init__(self, root, mode, digest):
        self.mode = mode
        self.root = root
        self.owner = _directory_id(root)
        self.pending = {*_reserved_slots(mode), "started.private.json"}
        self.folder = _check_folder(root, mode)
        self.directory = _directory_id(self.folder)
        require(self.directory[0] == self.owner[0])
        self.slots = {name: self.snapshot(name, 0) for name in self.pending}
        self.slots["selection.private.json"] = self.snapshot("selection.private.json", MANIFEST_CAP)
        self.raw = checked(self.folder / "selection.private.json", MANIFEST_CAP, True)
        require(pin(self.raw)["sha256"] == digest)
        self.writing = set()
        self.verify()
        self.digest = pin(canonical_line(dict(version=1, mode=mode, selection=digest, owner=self.owner,
                                             directory=self.directory, files=self.slots)))["sha256"]

    def snapshot(self, name, cap):
        info = checked_stat(self.folder / name, cap, True)
        require(info.st_dev == self.owner[0])
        return _slot_identity(info)

    def verify(self):
        require(_directory_id(self.root) == self.owner and _directory_id(self.folder) == self.directory)
        require({p.name for p in self.folder.iterdir()} == self.slots.keys())
        for name, expected in self.slots.items():
            actual = self.snapshot(name, _slot_cap(name))
            if name in self.writing:
                require(actual[:4] == expected[:4])
                self.slots[name] = actual
            else:
                require(actual == expected)
        self.writing.clear()

    def open(self, path):
        # Never create, truncate or replace a registered file. Check the
        # opened descriptor as well as the name before handing it to a writer.
        require(path.parent == self.folder and path.name in self.pending)
        expected = self.slots[path.name]
        require(self.snapshot(path.name, 0) == expected)
        fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_NOFOLLOW | os.O_NONBLOCK)
        try:
            if path.name == "started.private.json":
                os.lockf(fd, os.F_TLOCK, 0)
            require(_slot_identity(os.fstat(fd)) == expected and self.snapshot(path.name, 0) == expected)
            self.pending.remove(path.name)
            self.writing.add(path.name)
            return os.fdopen(fd, "ab")
        except BaseException:
            os.close(fd)
            raise

    def claim(self):
        with self.open(self.folder / "started.private.json") as marker:
            write_json(marker, dict(reservationSha256=self.digest))
        self.verify()

    def evidence_pins(self):
        require(not self.pending)
        return self.read_pins()

    def read_pins(self):
        self.verify()
        pins = {name: pin(checked(self.folder / name, row[4], True)) for name, row in self.slots.items()}
        self.verify()
        return pins


class _EvidenceStream:
    """Pin the bytes accepted from a producer, independently of the later readback."""

    def __init__(self, stream, name, captured):
        self.stream, self.name, self.captured = stream, name, captured
        self.size, self.digest = 0, hashlib.sha256()

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        self.close()

    def write(self, data):
        require(self.size + len(data) <= _slot_cap(self.name))
        n = self.stream.write(data)
        require(n == len(data))
        self.digest.update(data)
        self.size += n
        return n

    def flush(self):
        self.stream.flush()

    def close(self):
        self.stream.close()
        self.captured[self.name] = dict(bytes=self.size, sha256=self.digest.hexdigest())


class _ExecutionOutputs:
    """Resolve reads in one reserved directory and allow only single-use writes."""

    def __init__(self, files):
        require(files.mode in EXECUTION_MODES)
        self.files, self.captured = files, {}

    def __truediv__(self, name):
        return self.files.folder / name

    def open(self, path):
        return _EvidenceStream(self.files.open(path), path.name, self.captured)

    def payer_descriptors(self, stack):
        require(self.files.mode in ("payer-only", "owner-stores"))
        return self._channel(stack, PAYER_REQUEST, PAYER_REPLY)

    def journal_descriptors(self, stack):
        require(self.files.mode == "owner-stores" and PAYER_REPLY in self.captured)
        return self._channel(stack, JOURNAL_REQUEST, JOURNAL_REPLY)

    def provider_descriptors(self, stack):
        require(self.files.mode == "owner-stores" and JOURNAL_REPLY in self.captured)
        return (*self._channel(stack, STORE_REQUEST, STORE_REPLY),
                *self._channel(stack, OBSERVER_REQUEST, OBSERVER_REPLY),
                *self._channel(stack, REVISION_REQUEST, REVISION_REPLY))

    def spending_descriptors(self, stack):
        require(self.files.mode == "owner-stores" and STORE_REPLY in self.captured)
        return self._channel(stack, SPENDING_REQUEST, SPENDING_REPLY)

    def _channel(self, stack, output, reply):
        # Give the setup child only an append-only request and a read-only
        # reply. The task owner keeps the only writer for the reply.
        files = self.files
        request = stack.enter_context(files.open(self / output))
        path = self / reply
        require(reply in files.pending)
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        stack.callback(os.close, fd)
        require(_slot_identity(os.fstat(fd)) == files.slots[reply] == files.snapshot(reply, 0))
        require(min(fd, request.fileno()) >= 3 and fd != request.fileno())
        if output in (JOURNAL_REQUEST, STORE_REQUEST, SPENDING_REQUEST, OBSERVER_REQUEST, REVISION_REQUEST):
            require(max(fd, request.fileno()) <= 1023)
        files.pending.remove(reply)
        files.writing.add(reply)
        return request.fileno(), fd

    def check_payer(self, profile_digest, device, inode):
        require(self.files.mode in ("payer-only", "owner-stores")
                and not self.files.pending.intersection((PAYER_REQUEST, PAYER_REPLY)))
        self.files.verify()
        request = checked(self / PAYER_REQUEST, 65, True)
        reply = checked(self / PAYER_REPLY, 64, True)
        require(request == (profile_digest + "\n").encode("ascii"))
        require(re.fullmatch(rb"[0-9]{1,20}:[0-9]{1,20}:[0-9]{1,20}\n", reply)
                and reply.startswith(f"{device}:{inode}:".encode("ascii")))
        self.captured.update({PAYER_REQUEST: pin(request), PAYER_REPLY: pin(reply)})

    def check_journal(self, *, revised=False):
        digest, directory, parent, state = self.journal_selection
        require(self.files.mode == "owner-stores" and not self.files.pending.intersection((JOURNAL_REQUEST, JOURNAL_REPLY)))
        if not revised:
            current = _journal_pair(directory, parent, state)
            if JOURNAL_REPLY not in self.captured:
                self.journal_identity = current
            require(current == self.journal_identity)
        else:
            current = self.journal_identity
        if revised or REVISION_REQUEST not in self.files.pending:
            profile, limit = self.revision_selection
            requests, replies = (_capture_bytes(self.files, name) for name in (REVISION_REQUEST, REVISION_REPLY))
            if not revised:
                require((requests, replies) == _revision_open(profile, current))
            else:
                rows = _revision_history(directory, parent, state, current, profile, limit, requests, replies)
                if REVISION_REQUEST not in self.captured:
                    self.revision_rows = rows
                require(self.revision_rows == rows)
                for name, raw in ((REVISION_REQUEST, requests), (REVISION_REPLY, replies)):
                    require(self.captured.setdefault(name, pin(raw)) == pin(raw))
        for name, expected in ((JOURNAL_REQUEST, _store_requests(digest, ("journal",))),
                               (JOURNAL_REPLY, _journal_reply(current))):
            require(_capture_bytes(self.files, name) == expected)
            require(self.captured.setdefault(name, pin(expected)) == pin(expected))

    def check_provider(self, profile_digest, identities):
        self._check_stores(profile_digest, identities, STORE_ROLES, STORE_REQUEST, STORE_REPLY)

    def check_observer(self, profile_digest, path):
        row = database_identity(path)
        require(row[4] > 0)
        self._check_stores(_observer_digest(profile_digest, path), (row[:2],), ("observer",),
                           OBSERVER_REQUEST, OBSERVER_REPLY)

    def check_spending(self):
        digest, path = self.spending_selection
        row = database_identity(path)
        require(row[4] > 0)
        self._check_stores(digest, (row[:2],), ("spending",), SPENDING_REQUEST, SPENDING_REPLY)

    def _check_stores(self, profile_digest, identities, roles, output, response):
        # The other streams can still be live. Pin these two records again
        # at final readback and refuse any change since their first check.
        files = self.files
        require(files.mode == "owner-stores" and not files.pending.intersection((output, response)))
        request, reply = _capture_bytes(files, output), _capture_bytes(files, response)
        require(request == _store_requests(profile_digest, roles))
        lines = reply.splitlines(keepends=True)
        for role, (device, inode), line in zip(roles, identities, lines, strict=True):
            prefix = f"{role} {device}:{inode}:".encode("ascii")
            require(line.startswith(prefix) and re.fullmatch(rb"[0-9]{1,20}\n", line[len(prefix):]))
        for name, record in ((output, request), (response, reply)):
            current = pin(record)
            require(self.captured.setdefault(name, current) == current)

    def readback(self, selected, *, complete):
        files = self.files
        pins = files.evidence_pins() if complete else files.read_pins()
        expected = dict(self.captured)
        if not complete:
            # Only the preflight and public refusal have run. No durable
            # writer may start with a missing or changed capture.
            required = {"inputs.private.json", *_reserved_slots("offer-refusal")}
            require(expected.keys() == required)
            expected.update({name: pin(b"") for name in files.pending})
        expected["selection.private.json"] = pin(files.raw)
        expected["started.private.json"] = pin(canonical_line(dict(reservationSha256=files.digest)))
        require(pins == expected and pins["inputs.private.json"] == pin(canonical_line(selected)))
        return pins

    def finish(self, selected, *, closed_stores=None):
        return dict(_execution_result(selected, self.files.mode), registeredFiles=self.readback(selected, complete=True),
                    reservationSha256=self.files.digest, **_closed_store_binding(self.files.mode, closed_stores))


def _reserve_package_check(task, mode, selection, selection_sha256):
    require(type(selection) is bytes and 0 < len(selection) <= MANIFEST_CAP
            and pin(selection)["sha256"] == selection_sha256)
    selected = json.loads(selection.decode("utf-8"), object_pairs_hook=unique_json_members,
                          parse_constant=reject_json_constant)
    _package_selection(selected, mode)
    files, paths = _reserve_outputs(task, mode, selection, selection_sha256)
    args = ["--check-package-" + mode, "--selection-sha256", selection_sha256, "--reservation-sha256", files.digest]
    return args, files, selected, paths


def _reserve_outputs(task, mode, selection, selection_sha256):
    scratch = absolute_host_path(str(task.scratch))
    owner = _directory_id(scratch)
    require(scratch != scratch.parent)
    folder = _check_folder(scratch, mode)
    if mode in STAGED_CHECKS or mode in EXECUTION_MODES:
        require(optional_lstat(folder) is None)
        if mode in STAGED_CHECKS:
            require(optional_lstat(scratch / "linux-cli-acceptance") is None)
    else:
        require(not any(scratch.iterdir()))
    registered = {}
    directory = None
    for name in ("selection.private.json", "started.private.json", *_reserved_slots(mode)):
        require(task.scratch == scratch and _directory_id(scratch) == owner)
        if directory is not None:
            require(_directory_id(folder) == directory)
        data = selection if name == "selection.private.json" else b""
        path = task.write(folder.name + "/" + name, data, disposable=False)
        require(path == folder / name)
        if directory is None:
            directory = _directory_id(folder)
        registered[name] = _slot_identity(checked_stat(path, len(data), True))
    files = _ReservedFiles(scratch, mode, selection_sha256)
    require(files.owner == owner and task.scratch == scratch)
    if mode not in STAGED_CHECKS and mode not in EXECUTION_MODES:
        require(list(scratch.iterdir()) == [folder])
    require(files.directory == directory and files.slots == registered)
    return files, tuple(folder / name for name in registered)


def reserve_package_check(task, *, mode, selection, selection_sha256):
    """Return foreground arguments and registered paths. Never start a process."""
    args, _, _, paths = _reserve_package_check(task, mode, selection, selection_sha256)
    return args, paths


def prepare_package_check(task, *, python, mode, selection, selection_sha256):
    """Return a private command and its single-use owner callback. Never launch it."""
    interpreter = absolute_host_path(str(python))
    require(interpreter != interpreter.parent)
    args, files, selected, paths = _reserve_package_check(task, mode, selection, selection_sha256)
    expected = _package_result(selected, selection_sha256, mode)
    return _foreground_check(task, interpreter, args, files, paths, expected)


def _foreground_check(task, interpreter, args, files, paths, expected):
    command = [str(interpreter), "-I", "-S", "-B", str(Path(__file__).resolve()), *args]
    used = False

    def finish(receipt, *, closed_stores=None, capacity=None):
        nonlocal used
        require(not used and (capacity is not None) == (files.mode == "owner-stores"))
        used = True
        require(task.scratch == files.root and type(receipt) is dict and receipt.get("argv") == command
                and receipt.get("state") == "COMPLETE" and receipt.get("output_complete") is True
                and type(receipt.get("actual_exit")) is int and receipt["actual_exit"] == 0
                and "reason" in receipt and receipt["reason"] is None)
        # The child owns the writes. Allow only size and timestamps to change
        # on output slots, then freeze the entire set before consuming any path.
        files.writing.update(files.pending)
        pins = files.read_pins()
        require(pins["selection.private.json"] == pin(files.raw)
                and pins["started.private.json"] == pin(canonical_line(dict(reservationSha256=files.digest))))
        expected.update(registeredFiles=pins, reservationSha256=files.digest,
                        **_closed_store_binding(files.mode, closed_stores))
        for stream, raw in (("stdout", canonical_line(expected)), ("stderr", b"")):
            ref = receipt.get(stream)
            require_pin(ref, len(raw), len(raw))
            require(ref == pin(raw))
            task.store.object(ref["sha256"], expected_bytes=ref["bytes"])
        for path in paths:
            require(task.scratch == files.root)
            files.verify()
            ref = pins[path.name]
            if capacity is not None:
                capacity.check("CAPTURE")
            retained = task.preserve(path, expected_sha=ref["sha256"], expected_bytes=ref["bytes"])
            require_pin(retained, ref["bytes"], ref["bytes"])
            require(retained == ref)
            del files.slots[path.name]
        files.verify()
        if capacity is not None:
            capacity.check("CAPTURE_RECEIPT")
        task.record(files.folder.name + ".json", dict(result=expected, stdout=receipt["stdout"],
                                                      stderr=receipt["stderr"]))
        return expected

    return command.copy(), finish


def _package_result(selection, digest, mode):
    report = dict(version=1, selectionSha256=digest, sourcePinsSha256=selection["sourcePinsSha256"],
                  retainedFunding=selection["retainedFunding"], runtimeBinaryPin=selection["runtimeBinaryPin"],
                  nodeVersion="24.19.0", packageFilesChecked=404, nativeAcceptance="NOT_ESTABLISHED")
    if mode == "links":
        return dict(report, **_package_link_result(), linkProcesses=1, admissionProcesses=0)
    report.update(admissions={role: "READY" for role in ADMISSION_ROLES.values()}, admissionProcesses=2)
    if "exports" in PACKAGE_STEPS[mode]:
        report.update(linkProcesses=1, exportProcesses=1, exports=_package_export_result())
        if mode == "exports":
            return dict(report, status="PACKAGE_EXPORT_CHECKS_MATCHED", installedModuleExecution="EXPORT_CHECK_ONLY")
    if "startup" in PACKAGE_STEPS[mode]:
        profiles = dict(buyer="PUBLIC_PROFILE_REFUSAL_PROCESS_PASS", provider="PROVIDER_PROFILE_DECODE_FAILURE_MATCHED")
        report.update(profileChecks=profiles, applicationProcesses=2, providerStatus="HELD",
                      credentialBytesProvided=0, tlsBytesProvided=0, commandFramesProvided=0)
        if mode == "readiness":
            return dict(report, status="PACKAGE_READINESS_CHECKS_MATCHED", links=_package_link_result(),
                        installedModuleExecution="EXPORT_AND_CLI_STARTUP", packageFileIdentitiesMatched=True)
        return dict(report, status="PACKAGE_STARTUP_CHECKS_MATCHED", installedModuleExecution="CLI_STARTUP_ONLY")
    require(mode == "admission")
    return dict(report, status="PACKAGE_ADMISSIONS_MATCHED", installedModuleExecution="NOT_TESTED")


def _package_link_result():
    return dict(applicationsExecuted=0, moduleAdmission="NOT_ESTABLISHED", nodeVersion="24.19.0",
                packageFiles=404, packagesEvaluated=0, status="SELECTED_PACKAGE_SOURCES_LINKED")


def _package_export_result():
    return dict(applicationsExecuted=0, checkedEntries=8, nodeVersion="24.19.0", status="INSTALLED_EXPORTS_MATCHED")


def check_package_host(selection, digest, mark_stage, mode, *, package_files=None):
    """Run only the selected link, hook, export or public profile checks on a pinned Linux host."""
    node = _package_selection(selection, mode)
    steps = PACKAGE_STEPS[mode]
    require("exports" not in steps or package_files is not None)
    require(package_files is None or package_files.mode == mode)
    runtime = selection["runtimeBinaryPin"]
    strict_task = mode != "admission" or package_files is not None
    repo = Path(__file__).resolve().parents[1]
    mark_stage("ADMISSION_TASK")
    scratch = absolute_host_path(os.environ["SPV_TASK_SCRATCH"])
    require(scratch != scratch.parent)
    outdir = scratch / ("linux-package-" + mode)

    original = _directory_id(scratch)
    outputs = {}
    if package_files is None:
        require(optional_lstat(outdir) is None)
        if strict_task:
            require(not any(scratch.iterdir()))
    else:
        require(outdir == package_files.folder and original == package_files.owner)
        package_files.verify()
        outputs["package_files"] = package_files
    deadline = time.monotonic() + 60
    reserved = package_files.directory if package_files is not None else None

    def executable_identity():
        info = checked_stat(node, 268435456, False)
        return (*identity(info), info.st_ctime_ns)

    mark_stage("RUNTIME_PIN")
    executable = executable_identity() if strict_task else None
    identities = {} if mode == "readiness" else None

    def verify():
        files = check_installed_packages(repo, selection["sourcePinsSha256"], selection["retainedFunding"], mark_stage,
                                         identities=identities)
        mark_stage("RUNTIME_PIN")
        if strict_task:
            require(executable_identity() == executable)
        require(binary_pin(node) == runtime)
        if strict_task:
            require(executable_identity() == executable)
        mark_stage("ADMISSION_TASK")
        require(_directory_id(scratch) == original)
        if reserved is not None:
            require(_directory_id(outdir) == reserved)
            if package_files is not None:
                package_files.verify()
        elif strict_task:
            require(not any(scratch.iterdir()))
        mark_stage("ADMISSION_DEADLINE")
        require(time.monotonic() < deadline)
        return files

    files = verify()
    mark_stage("ADMISSION_TASK")
    if package_files is None:
        outdir.mkdir(mode=0o700)
        reserved = _directory_id(outdir)
    else:
        package_files.claim()
    require(_directory_id(scratch) == original)
    environment = acceptance_child_environment(node, scratch)

    captures = {} if package_files is not None else None

    def readback(*, complete=False):
        if package_files is None:
            return
        # Compare every completed producer's bytes again before another child
        # starts. Unused slots must still be empty and cannot stand in for a capture.
        mark_stage("PACKAGE_EVIDENCE")
        pins = package_files.evidence_pins() if complete else package_files.read_pins()
        require(captures.keys().isdisjoint(package_files.pending))
        expected = dict(captures)
        expected.update({name: pin(b"") for name in package_files.pending})
        expected["selection.private.json"] = pin(package_files.raw)
        expected["started.private.json"] = pin(canonical_line(dict(reservationSha256=package_files.digest)))
        require(pins == expected)
        mark_stage("ADMISSION_DEADLINE")
        require(time.monotonic() < deadline)
        return pins

    def check_line(stage, label, payload, expected):
        readback()
        mark_stage(label)
        captured = bounded_stage(node, repo, outdir, payload, deadline, environment, stage, **outputs)
        mark_stage("ADMISSION_TASK")
        require(_directory_id(scratch) == original and _directory_id(outdir) == reserved)
        if package_files is not None:
            package_files.verify()
        mark_stage(label + "_RESULT")
        raw = checked(outdir / (stage + ".stdout.private.json"), 4096, True)
        require(raw == canonical_line(expected))
        if captures is not None:
            require(captured[stage + ".stdout.private.json"] == pin(raw))
            captures.update(captured)
        require(verify() == files)

    require(files["sourcePinsSha256"] == selection["sourcePinsSha256"]
            and files["retainedFunding"] is selection["retainedFunding"] and files["packageFilesChecked"] == 404)
    if "links" in steps:
        check_line("package-links", "PACKAGE_LINKS", b"link\n", _package_link_result())
    if "admission" in steps:
        for stage, role in ADMISSION_ROLES.items():
            check_line(stage, role.upper() + "_ADMISSION", (role + "\n").encode("ascii"),
                       dict(nodeVersion="24.19.0", role=role, status="READY"))
    if "exports" in steps:
        check_line("package-exports", "PACKAGE_EXPORTS", b"exports\n", _package_export_result())
    if "startup" in steps:
        profiles = {}
        for role in ADMISSION_ROLES.values():
            readback()
            mark_stage(role.upper() + "_CLI_STARTUP")
            profiles[role] = check_cli_startup(node, repo, outdir, role, deadline, environment,
                                               captures=captures, **outputs)
            require(verify() == files)
    mark_stage(mode.upper() + "_REPORT")
    report = _package_result(selection, digest, mode)
    if "startup" in steps:
        require(profiles == report["profileChecks"])
    if package_files is not None:
        report.update(registeredFiles=readback(complete=True), reservationSha256=package_files.digest)
    return report


def _candidate_selection(manifest, manifest_pin):
    rows = sorted(manifest["sourcePins"], key=lambda row: row["path"])
    selected = dict(version=1, manifestVersion=manifest["version"], manifestPin=manifest_pin,
                    sourcePinsSha256=pin(canonical_line(rows))["sha256"],
                    runtimeBinaryPin={k: manifest["node"][k] for k in ("bytes", "sha256")})
    if REFUSAL_PIN in manifest:
        selected.update(executionMode=REFUSAL_MODE, handoffRefusalSha256=manifest[REFUSAL_PIN])
    return selected


def _staged_result(selected, mode):
    common = dict(selected, preflightProcesses=1, selectionSha256=pin(canonical_line(selected))["sha256"],
                  privateFixtureContentsChecked=False, productAcceptance="NOT_ESTABLISHED")
    if mode == "preflight":
        return dict(common, status="CANDIDATE_PREFLIGHT_MATCHED", applicationProgramsExecuted=0)
    require(mode == "offer-refusal")
    return dict(common, status="CANDIDATE_OFFER_REFUSAL_MATCHED", applicationProgramsExecuted=1,
                buyerExit=1, credentialBytesProvided=0, commandFramesProvided=0, providerStarted=False)


def _offer_selection(data):
    # Derive the expected CLI bytes from the reviewed inputs, never from a child response.
    return dict(check="PUBLIC_OFFER_REFUSAL_ONLY", changedProfilePin=pin(offer_refusal_plan(data)))


def prepare_candidate_preflight(task, *, python, manifest_sha256):
    """Reserve only the Node preflight for a staged v11 or v12. Do not launch."""
    return _prepare_staged_check(task, python, manifest_sha256, "preflight")


def prepare_candidate_offer_refusal(task, *, python, manifest_sha256):
    """Reserve the preflight and one public buyer refusal. Do not launch."""
    return _prepare_staged_check(task, python, manifest_sha256, "offer-refusal")


def _execution_result(selected, mode):
    require(mode in EXECUTION_MODES)
    if mode == "payer-only":
        return dict(selected, executionMode=PAYER_ONLY_MODE, status="PAYER_SETUP_EVIDENCE_MATCHED",
                    selectionSha256=pin(canonical_line(selected))["sha256"], payerSetupProcesses=1,
                    providerProcesses=0, rpcProcesses=0, buyerCredentialBytes=0, serviceCommands=0,
                    productAcceptance="NOT_ESTABLISHED")
    return dict(selected, executionMode=EXECUTION_MODES[mode], status="RUNNER_EVIDENCE_MATCHED",
                selectionSha256=pin(canonical_line(selected))["sha256"],
                durableFilesRegisteredByRunner=False, productAcceptance="NOT_ESTABLISHED")


def prepare_candidate_evidence(task, *, python, manifest_sha256, mode):
    """Reserve process evidence only. The owner must separately manage the durable writers."""
    require(mode in ("clean", "handoff-refusal"))
    return _prepare_staged_check(task, python, manifest_sha256, mode)


def prepare_candidate_store_evidence(task, *, python, manifest_sha256):
    """Clean v11 requires owner-managed journal exchange before any foreground launch."""
    return _prepare_staged_check(task, python, manifest_sha256, "owner-stores")


def prepare_candidate_payer_setup(task, *, python, manifest_sha256):
    """Reserve v11 evidence for a single-use setup ending before RPC and provider launch."""
    return _prepare_staged_check(task, python, manifest_sha256, "payer-only")


def prepare_candidate_journal_setup(task, *, python, manifest_sha256):
    """Run the payer check once, then let the task owner initialize and retain a fresh journal."""
    root = absolute_host_path(str(task.scratch))
    owner = _directory_id(root)
    manifest, manifest_pin = read_manifest(root, root / "manifest.private.json", manifest_sha256)
    pins = manifest["fixturePins"]
    require(manifest["version"] == MANIFEST_VERSION and SPV_FIXTURE not in pins)
    data, _ = read_fixture_inputs(root, pins)
    profile = json.loads(data["providerJournalProfile"], object_pairs_hook=unique_json_members)
    directory = absolute_host_path(profile["journal"]["directory"])
    parent = _directory_id(directory.parent)
    require(parent[0] == owner[0] and str(parent[0]) == profile["expectedDevice"])
    budget = profile["operationBudgetMs"]
    require(type(budget) is int and 1 <= budget <= 60000)
    spending = json.loads(data["runProfile"], object_pairs_hook=unique_json_members)["spendingFile"]
    required = spending_required_bytes(spending["filePolicy"])
    command, payer_once = prepare_candidate_payer_setup(task, python=python, manifest_sha256=manifest_sha256)
    used = False

    def location():
        require(task.scratch == root and _directory_id(root) == owner and _directory_id(directory.parent) == parent)

    def run(*, timeout):
        nonlocal used
        require(not used)
        used = True
        location()
        require(optional_lstat(directory) is None)
        result = payer_once(timeout=timeout)
        location()
        require(result["manifestPin"] == manifest_pin and result["status"] == "PAYER_SETUP_EVIDENCE_MATCHED")
        ref = result["registeredFiles"]["preflight.stdout.private.json"]
        require_pin(ref, 1, 8192)
        raw = checked(task.store.object(ref["sha256"], expected_bytes=ref["bytes"]), 8192, True)
        require(pin(raw) == ref)
        summary = json.loads(raw, object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
        require(summary["status"] == "PREFLIGHT_PASS"
                and summary["inputPins"]["providerJournalProfile"] == pins["providerJournalProfile"])
        state = _initial_journal_bytes(summary)
        # The closed payer has been consumed into protected storage. Recheck
        # the complete fixture namespace before entering the journal phase.
        require(read_manifest(root, root / "manifest.private.json", manifest_sha256)[1] == manifest_pin)
        read_fixture_inputs(root, pins)
        deadline = time.monotonic() + budget / 1000

        def guard():
            location()
            require_capacity(required, spending_available_bytes(spending))
            require(time.monotonic() < deadline)

        retained = _initialize_owner_journal(task, root, directory, parent, state, guard)
        evidence = dict(status="OWNER_JOURNAL_RETAINED", reservationSha256=result["reservationSha256"],
                        manifestPin=manifest_pin, profile=pins["providerJournalProfile"], preflight=ref,
                        payer=result["retainedPayer"], journal=retained, providerProcesses=0, rpcProcesses=0,
                        productAcceptance="NOT_ESTABLISHED")
        task.record("linux-journal-allocation.json", evidence)
        return evidence

    return command, run


def _sync_owner_entry(path, expected, *, directory=False):
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | (os.O_DIRECTORY if directory else 0)
    fd = os.open(path, flags)
    try:
        def verify():
            info = os.fstat(fd)
            if directory:
                require(stat.S_ISDIR(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o700
                        and info.st_uid == os.getuid() and (info.st_dev, info.st_ino) == expected == _directory_id(path))
            else:
                require(private_file_identity(info) == expected == database_identity(path))
        verify()
        os.fsync(fd)
        verify()
    finally:
        os.close(fd)


def _initial_journal_bytes(summary):
    state = summary.get("initialJournalState")
    require(type(state) is str and state.isascii())
    state = state.encode("ascii")
    # Independent review pin for the product's revision-zero serialization, including its final LF.
    require(pin(state) == dict(bytes=141, sha256="057dafbf75e4e1ddca1c8c35296fdee1562f738634ef508471967dddade428c0"))
    return state


def _initialize_owner_journal(task, root, directory, parent, state, guard, *, live=False):
    # The first exclusive task write registers the new directory and state
    # together. Never import a pre-existing directory or repair a prefix.
    entries = {}

    def verify(leaf):
        guard()
        require(_directory_id(directory) == leaf)
        names = iter(directory.iterdir())
        require({next(names, None) for _ in entries} == entries.keys() and next(names, None) is None)
        for path, (row, content) in entries.items():
            require(database_identity(path) == row and checked(path, len(content), True) == content
                    and database_identity(path) == row)
        require(_directory_id(directory) == leaf)
        guard()

    guard()
    require(optional_lstat(directory) is None)
    for name, content in (("settlement-journal.json", state), (".settlement-journal.initialized", b"")):
        path = directory / name
        require(task.write(path.relative_to(root).as_posix(), content, disposable=False) == path)
        guard()
        if not entries:
            leaf = _directory_id(directory)
            require(leaf[0] == parent[0] and leaf != parent)
            _sync_owner_entry(directory.parent, parent, directory=True)
        row = database_identity(path)
        require(row[0] == parent[0] and row[4] == len(content)
                and all(row[:2] != previous[:2] for previous, _ in entries.values()))
        entries[path] = row, content
        _sync_owner_entry(path, row)
        _sync_owner_entry(directory, leaf, directory=True)
        verify(leaf)

    if live:
        # Keep both original registrations in scratch for the running provider.
        return leaf, *(row for row, _ in entries.values())

    # Consume the marker first so that interruption cannot leave a ready
    # marker alongside a missing state. Check every remaining entry again.
    retained = {}
    while entries:
        path, (_, content) = entries.popitem()
        expected = pin(content)
        ref = task.preserve(path, expected_sha=expected["sha256"], expected_bytes=len(content))
        require_pin(ref, len(content), len(content))
        require(ref == expected)
        retained[path.name] = ref
        verify(leaf)
    return retained


def _capture_bytes(files, name, cap=None):
    if cap is None:
        cap = _slot_cap(name)
    before = files.snapshot(name, cap)
    require(before[:4] == files.slots[name][:4])
    raw = checked(files.folder / name, cap, True)
    require(before == files.snapshot(name, cap))
    return raw


def _journal_pair(directory, parent, state):
    require(_directory_id(directory.parent) == parent)
    leaf = _directory_id(directory)
    require(leaf[0] == parent[0] and leaf != parent)
    expected = {directory / "settlement-journal.json": state, directory / ".settlement-journal.initialized": b""}
    names = iter(directory.iterdir())
    require({next(names, None), next(names, None)} == expected.keys() and next(names, None) is None)
    rows = []
    for path, content in expected.items():
        row = database_identity(path)
        require(row[0] == parent[0] and row[4] == len(content) and checked(path, len(content), True) == content)
        rows.append(row)
    require([database_identity(path) for path in expected] == rows and _directory_id(directory) == leaf
            and _directory_id(directory.parent) == parent)
    return leaf, *rows


def _journal_reply(pair):
    inodes = [row[1] for row in pair]
    require(len(set(inodes)) == 3 and all(0 < inode < 10**20 for inode in inodes))
    return ("journal " + ":".join(map(str, inodes)) + "\n").encode("ascii")


def _store_requests(profile_digest, roles=STORE_ROLES):
    require(re.fullmatch("[a-f0-9]{64}", profile_digest))
    return b"".join(f"{role} {profile_digest}\n".encode("ascii") for role in roles)


def _observer_digest(profile_digest, path):
    require(re.fullmatch("[a-f0-9]{64}", profile_digest)
            and re.fullmatch(r"funding-observer-[a-f0-9]{64}\.sqlite", path.name))
    return hashlib.sha256((profile_digest + "\n" + path.name).encode("ascii")).hexdigest()


def _store_allocations(task, files, profile_digest, paths, capacity, *, channel="provider", before_write=None):
    """Keep the destination selection in the task owner, outside the runner."""
    root, folder = files.root, files.folder
    parents = tuple(_directory_id(path.parent) for path in paths)
    roles, output, response = {
        "provider": (STORE_ROLES, STORE_REQUEST, STORE_REPLY),
        "spending": (("spending",), SPENDING_REQUEST, SPENDING_REPLY),
        "observer": (("observer",), OBSERVER_REQUEST, OBSERVER_REPLY),
    }[channel]
    require(len(paths) == len(set(paths)) == len(roles) and all(row[0] == files.owner[0] for row in parents))
    messages = _store_requests(profile_digest, roles)
    identities = []
    replies = b""

    def location():
        require(task.scratch == root and _directory_id(root) == files.owner and _directory_id(folder) == files.directory)
        observed = []
        for index, path in enumerate(paths):
            require(_directory_id(path.parent) == parents[index])
            if index < len(identities):
                row = database_identity(path)
                require(row[:2] == identities[index] and row[4] > 0)
                observed.append(row)
            else:
                require(optional_lstat(path) is None)
            check_reserved_siblings(path, allow_journal=False)
        return observed

    def evidence(name, content):
        before = files.snapshot(name, len(content))
        require(before[:4] == files.slots[name][:4] and checked(folder / name, len(content), True) == content
                and files.snapshot(name, len(content)) == before)

    def serve(done, *reserved, registered):
        nonlocal replies
        marker = canonical_line(dict(reservationSha256=files.digest))
        prefix = b""
        with ExitStack() as stack:
            for role, path, line in zip(roles, paths, messages.splitlines(keepends=True), strict=True):
                prefix += line
                while capacity.waiting(done, "STORE_WAIT"):
                    row = files.snapshot(output, len(prefix))
                    require(row[:4] == files.slots[output][:4])
                    require(row[4] >= len(prefix) - len(line))
                    if row[4] == len(prefix):
                        break
                    if row[4] > len(prefix) - len(line):
                        partial = checked(folder / output, len(prefix), True)
                        require(prefix.startswith(partial) and partial.startswith(prefix[:-len(line)]))
                else:
                    return
                location()
                evidence("started.private.json", marker)
                evidence(output, prefix)
                evidence(response, replies)
                if before_write is not None:
                    before_write()
                if not identities:
                    writer = stack.enter_context(files.open(folder / response))
                capacity.check("STORE_CREATE")
                require(not done.is_set())
                require(task.write(path.relative_to(root).as_posix(), b"", disposable=False) == path)
                row = database_identity(path)
                require(row[0] == files.owner[0] and row[:2] not in [*reserved, *identities] and row[4] == 0)
                require(_directory_id(path.parent) == parents[len(identities)])
                check_reserved_siblings(path, allow_journal=False)
                registered(role)
                answer = f"{role} {row[0]}:{row[1]}:{row[6]}\n".encode("ascii")
                evidence(output, prefix)
                evidence(response, replies)
                capacity.check("STORE_REPLY")
                require(len(answer) <= 72 and database_identity(path) == row and not done.is_set())
                require(writer.write(answer) == len(answer))
                writer.flush()
                replies += answer
                identities.append(row[:2])
        return tuple(identities)

    def verify():
        require(len(identities) == len(roles))
        observed = location()
        evidence(output, messages)
        evidence(response, replies)
        return observed

    location()
    return serve, verify


def _journal_allocation(task, files, profile_bytes, capacity):
    # The request carries only the profile digest. Never use child-selected
    # paths, state or file identities to create or register a live journal.
    profile = json.loads(profile_bytes, object_pairs_hook=unique_json_members)
    directory = absolute_host_path(profile["journal"]["directory"])
    parent = _directory_id(directory.parent)
    require(files.root in directory.parents and directory.parent != files.root
            and parent[0] == files.owner[0] and str(parent[0]) == profile["expectedDevice"])
    budget = profile["operationBudgetMs"]
    require(type(budget) is int and 1 <= budget <= 60000)
    request = _store_requests(pin(profile_bytes)["sha256"], ("journal",))
    marker = canonical_line(dict(reservationSha256=files.digest))
    created = None

    def location():
        require(task.scratch == files.root and _directory_id(files.root) == files.owner
                and _directory_id(files.folder) == files.directory and _directory_id(directory.parent) == parent)

    def inputs():
        location()
        require(_capture_bytes(files, "started.private.json", 256) == marker
                and _capture_bytes(files, JOURNAL_REQUEST) == request)
        raw = _capture_bytes(files, "preflight.stdout.private.json", 8192)
        summary = json.loads(raw, object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
        require(summary["status"] == "PREFLIGHT_PASS" and summary["version"] == 7
                and summary["inputPins"]["providerJournalProfile"] == pin(profile_bytes))
        return _initial_journal_bytes(summary)

    def serve(done, payer_id):
        nonlocal created
        while capacity.waiting(done, "JOURNAL_WAIT"):
            row = files.snapshot(JOURNAL_REQUEST, len(request))
            require(row[:4] == files.slots[JOURNAL_REQUEST][:4])
            if row[4] == len(request):
                break
        else:
            return
        deadline = time.monotonic() + budget / 1000

        def guard():
            location()
            capacity.check("JOURNAL_CREATE")
            require(not done.is_set() and time.monotonic() < deadline)

        state = inputs()
        require(created is None and files.snapshot(JOURNAL_REPLY, 0) == files.slots[JOURNAL_REPLY])
        created = _initialize_owner_journal(task, files.root, directory, parent, state, guard, live=True)
        require(payer_id not in [row[:2] for row in created] and _journal_pair(directory, parent, inputs()) == created)
        reply = _journal_reply(created)
        with files.open(files.folder / JOURNAL_REPLY) as stream:
            guard()
            require(stream.write(reply) == len(reply))

    def verify(*, revised=False):
        state = inputs()
        require(created is not None and (revised or _journal_pair(directory, parent, state) == created))
        require(_capture_bytes(files, JOURNAL_REPLY) == _journal_reply(created))
        return (directory, parent, state), created

    location()
    require(optional_lstat(directory) is None)
    return serve, verify


def _revision_open(digest, pair):
    return _store_requests(digest, ("revision",)), _journal_reply(pair).replace(b"journal ", b"revision ", 1)


def _journal_name(directory, revision):
    return directory / (f".settlement-journal.{revision}.pending" if revision else "settlement-journal.json")


def _check_journal_images(directory, parent, pair, images, *, staged=False):
    """Verify the complete small directory. The live image is last, except during staging."""
    leaf, _, marker = pair
    require(_directory_id(directory.parent) == parent and _directory_id(directory) == leaf)
    # Pending names hold earlier images in revision order. Before the
    # exchange only the newest pending name still holds the candidate.
    names = [_journal_name(directory, n) for n in range(1, len(images))]
    names.append(_journal_name(directory, 0))
    if staged:
        names[-2], names[-1] = names[-1], names[-2]
    marker_path = directory / ".settlement-journal.initialized"
    expected = {marker_path, *names}

    def check_names():
        entries = iter(directory.iterdir())
        require({next(entries, None) for _ in expected} == expected and next(entries, None) is None)
        require(database_identity(marker_path) == marker)

    check_names()
    rows = []
    for path, (inode, size, digest) in zip(names, images, strict=True):
        row = database_identity(path)
        require(row[:2] == (leaf[0], inode) and row[4] == size)
        require(hashlib.sha256(checked(path, size, True)).hexdigest() == digest)
        rows.append(row)
    check_names()
    require([database_identity(path) for path in names] == rows
            and _directory_id(directory) == leaf and _directory_id(directory.parent) == parent)
    return rows


def _proposal(line, n, previous, limit):
    match = re.fullmatch(rb"reserve ([123]) ([1-9]\d{0,19}) ([0-9a-f]{64}) ([1-9]\d{0,6}) ([0-9a-f]{64})\n", line)
    require(match and int(match[1]) == n and int(match[2]) == previous[0] and match[3].decode() == previous[2])
    require(int(match[4]) <= limit and match[3] != match[5])
    return int(match[4]), match[5].decode()


def _exchange_times(line, n, inode):
    match = re.fullmatch(rb"exchange ([123]) ([1-9]\d{0,19}) ([1-9]\d{0,19}) ([1-9]\d{0,19})\n", line)
    require(match and int(match[1]) == n and int(match[2]) == inode)
    return int(match[3]), int(match[4])


def _revision_images(state, pair, digest, limit, requests, replies):
    """Reconstruct image order and content pins from the registered exchange."""
    sent, received = requests.splitlines(True), replies.splitlines(True)
    require(len(sent) == len(received) and len(sent) in (5, 7) and (sent[0], received[0]) == _revision_open(digest, pair))
    images = [(pair[1][1], len(state), pin(state)["sha256"])]
    used = {row[1] for row in pair}
    for n in range(1, len(sent) // 2 + 1):
        size, sha = _proposal(sent[2 * n - 1], n, images[-1], limit)
        match = re.fullmatch(rb"reserve ([123]) ([1-9]\d{0,19}):([1-9]\d{0,19})\n", received[2 * n - 1])
        require(match and int(match[1]) == n and int(match[2]) not in used)
        inode = int(match[2])
        used.add(inode)
        _exchange_times(sent[2 * n], n, inode)
        require(received[2 * n] == f"exchange {n} {sha}\n".encode("ascii"))
        images.append((inode, size, sha))
    return images


def _revision_history(directory, parent, state, pair, digest, limit, requests, replies):
    images = _revision_images(state, pair, digest, limit, requests, replies)
    return _check_journal_images(directory, parent, pair, images)


def _check_exchanged_rows(staged, rows):
    # In image order the same two files must survive an exchange. Renaming
    # can change ctime. No image may acquire a new modification time.
    require(rows[:-2] == staged[:-2] and rows[-2][:-1] == staged[-2][:-1]
            and rows[-1][:-1] == staged[-1][:-1])


def _check_revision_captures(task, files, sent, received):
    require(task.scratch == files.root and _directory_id(files.root) == files.owner
            and _directory_id(files.folder) == files.directory)
    marker = canonical_line(dict(reservationSha256=files.digest))
    require(_capture_bytes(files, "started.private.json", 256) == marker
            and _capture_bytes(files, REVISION_REQUEST) == sent and _capture_bytes(files, REVISION_REPLY) == received)


class _UnconfirmedExchange(Exception):
    """Keep the supervisor's last verified inputs only until the foreground exits."""

    def __init__(self, directory, parent, pair, images, staged, sent, received):
        super().__init__("MANAGED_JOURNAL_EXCHANGE_UNCONFIRMED")
        self.directory, self.parent, self.pair = directory, parent, pair
        self.images, self.staged = images, staged
        self.sent, self.received = sent, received

    def layout(self, task, files, command, receipt):
        # Never inspect a possibly active writer or retry the exchange. A
        # matching layout cannot establish durability or manager registration.
        def verify_captures():
            _check_revision_captures(task, files, self.sent, self.received)
            require(_capture_bytes(files, "selection.private.json") == files.raw
                    and _capture_bytes(files, JOURNAL_REPLY) == _journal_reply(self.pair))

        try:
            require(type(receipt) is dict and receipt.get("argv") == command
                    and receipt.get("state") == "COMPLETE" and receipt.get("output_complete") is True
                    and type(receipt.get("actual_exit")) is int and receipt["actual_exit"] == 1
                    and "reason" in receipt and receipt["reason"] is None)
            verify_captures()
            require(_directory_id(self.directory.parent) == self.parent and _directory_id(self.directory) == self.pair[0])
            live = database_identity(_journal_name(self.directory, 0))
            original = live == self.staged[-2]
            rows = _check_journal_images(self.directory, self.parent, self.pair, self.images, staged=original)
            if original:
                require(rows == self.staged)
            else:
                require(rows[-1] == live)
                _check_exchanged_rows(self.staged, rows)
            verify_captures()
            return "STAGED" if original else "EXCHANGED"
        except (OSError, ValueError):
            return "UNKNOWN"


def _serve_revisions(task, files, done, selection, pair, capacity, stores):
    """The task owns both registered names. There is no raw rename fallback."""
    directory, parent, state, digest, limit = selection
    require(type(limit) is int and 1024 <= limit <= 4194304)
    used = {row[1] for row in pair}
    images = [(pair[1][1], len(state), pin(state)["sha256"])]
    sent = received = b""

    def guard():
        require(not done.is_set())
        _check_revision_captures(task, files, sent, received)
        require(_directory_id(directory.parent) == parent and _directory_id(directory) == pair[0] and not done.is_set())

    def read_line():
        nonlocal sent
        while capacity.waiting(done, "REVISION_WAIT"):
            row = files.snapshot(REVISION_REQUEST, _slot_cap(REVISION_REQUEST))
            require(row[:4] == files.slots[REVISION_REQUEST][:4] and row[4] >= len(sent))
            if row[4] == len(sent):
                continue
            raw = _capture_bytes(files, REVISION_REQUEST)
            require(raw.startswith(sent))
            suffix = raw[len(sent):]
            if b"\n" in suffix:
                require(suffix.count(b"\n") == 1 and suffix.endswith(b"\n"))
                sent = raw
                guard()
                return suffix
        return None

    def respond(line):
        nonlocal received
        guard()
        require(len(received) + len(line) <= _slot_cap(REVISION_REPLY) and writer.write(line) == len(line))
        writer.flush()
        received += line

    initial, answer = _revision_open(digest, pair)
    require(read_line() == initial and _journal_pair(directory, parent, state) == pair)
    with files.open(files.folder / REVISION_REPLY) as writer:
        respond(answer)
        stores()
        if done.is_set():
            return None
        rows = [pair[1]]
        for n in range(1, 4):
            line = read_line()
            if line is None:
                break
            size, sha = _proposal(line, n, images[-1], limit)
            require(_check_journal_images(directory, parent, pair, images) == rows)
            live, path = _journal_name(directory, 0), _journal_name(directory, n)
            capacity.check("REVISION_RESERVE", size)
            guard()
            candidate = path.relative_to(files.root).as_posix()
            require(task.write(candidate, b"", disposable=False) == path)
            empty = database_identity(path)
            require(empty[0] == pair[0][0] and empty[1] not in used and empty[4] == 0)
            require(0 < empty[1] < 10**20 and 0 < empty[6] < 10**20)
            _sync_owner_entry(directory, pair[0], directory=True)
            require(database_identity(path) == empty)
            used.add(empty[1])
            capacity.check("REVISION_WRITE", size)
            respond(f"reserve {n} {empty[1]}:{empty[6]}\n".encode("ascii"))
            line = read_line()
            require(line is not None)
            times = _exchange_times(line, n, empty[1])
            images.append((empty[1], size, sha))
            staged = _check_journal_images(directory, parent, pair, images, staged=True)
            require(staged[:-1] == rows and times == (staged[-1][6], rows[-1][6]))
            capacity.check("REVISION_EXCHANGE")
            guard()
            try:
                require(task.exchange_registered(live.relative_to(files.root).as_posix(), candidate,
                                                 expected_live=rows[-1], expected_candidate=staged[-1]) is True)
                _sync_owner_entry(directory, pair[0], directory=True)
                rows = _check_journal_images(directory, parent, pair, images)
                _check_exchanged_rows(staged, rows)
                respond(f"exchange {n} {sha}\n".encode("ascii"))
            except Exception as error:
                raise _UnconfirmedExchange(directory, parent, pair, images, staged, sent, received) from error
    require(len(images) in (3, 4))
    return sent, received, rows


def _funding_profiles(data):
    buyer = json.loads(data["runProfile"], object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    provider = json.loads(data["providerProfile"], object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    require(type(buyer) is dict and type(provider) is dict)
    budget = buyer["configuration"]["fundingOptions"]["deadlineMs"]
    require(type(budget) is int and 1 <= budget <= 60000)
    return buyer, provider, budget


def _require_journal_exchange(task):
    if not callable(getattr(task, "exchange_registered", None)):
        raise ValueError("MANAGED_JOURNAL_EXCHANGE_UNAVAILABLE")


def _bind_store_start(task, files, paths, journal_profile, capacity):
    """Bind the destinations now. Recheck the reviewed inputs on the single launch attempt."""
    journal = json.loads(journal_profile, object_pairs_hook=unique_json_members)["journal"]
    directories = {path.parent for path in paths} | {absolute_host_path(journal["directory"]).parent}
    parents = {path: _directory_id(path) for path in directories}
    selected = json.loads(files.raw, object_pairs_hook=unique_json_members)

    def check_binding():
        if files.mode == "owner-stores":
            _require_journal_exchange(task)
        require(os.environ.get("SPV_TASK_SCRATCH", str(files.root)) == str(files.root)
                and task.scratch == files.root and _directory_id(files.root) == files.owner
                and _directory_id(files.folder) == files.directory)
        require(all(_directory_id(path) == identity for path, identity in parents.items()))

    def recheck():
        check_binding()
        manifest, manifest_pin = read_manifest(files.root, files.root / "manifest.private.json",
                                               selected["manifestPin"]["sha256"])
        require(canonical_line(_candidate_selection(manifest, manifest_pin)) == files.raw)
        repo = Path(manifest["repository"])
        require(repo / ACCEPTANCE_ENTRY == Path(__file__).resolve())
        recheck_launch_pins(repo, manifest["sourcePins"], Path(manifest["node"]["path"]), selected["runtimeBinaryPin"])
        data, observed = read_fixture_inputs(files.root, manifest["fixturePins"])
        require(observed == paths)
        buyer, provider, budget = _funding_profiles(data)
        window = read_fixture_funding_window(read_fixture_purchase_terms(buyer), provider, data["observerPreparation"])
        spending = buyer["spendingFile"]
        if capacity is not None:
            require(spending == capacity.spending)

        def admit():
            files.verify()
            require(spending_device_observation(files.root / FILES["runProfile"], CAPS["runProfile"],
                                                spending["filePolicy"]["expectedDevice"]) == "MATCH")
            if capacity is None:
                require_capacity(spending_required_bytes(spending["filePolicy"]), spending_available_bytes(spending))
            else:
                capacity.check("STORE_START")
            check_binding()
            if not funding_window_covers_budget(window, time.time_ns() // 1_000_000, budget, BUYER_SERVICE_PAUSE_MS):
                raise ValueError("MANAGED_STORE_START_WINDOW")

        admit()
        return admit

    return recheck


def _stopped_image_pin(path, expected):
    """Stream exactly the observed length, with no database or journal reader."""
    require(expected[4] >= 0 and database_identity(path) == expected)
    digest = hashlib.sha256()
    left = expected[4]
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        require(private_file_identity(os.fstat(stream.fileno())) == expected)
        while left:
            chunk = stream.read(min(left, 65536))
            require(0 < len(chunk) <= left)
            digest.update(chunk)
            left -= len(chunk)
        require(not stream.read(1) and private_file_identity(os.fstat(stream.fileno())) == expected)
    require(database_identity(path) == expected)
    return dict(bytes=expected[4], sha256=digest.hexdigest())


def _retain_stopped_stores(task, files, result, *, paths, parents, databases, origin, pair, rows, history, events, capacity):
    """Retain the already registered images after the complete foreground receipt matches."""
    directory, parent, _ = origin
    require(len(rows) == len(history) and len(rows) in (3, 4) and rows[-1][4] > 0)
    # Disable the initialized namespace first. Earlier images live under
    # numbered pending names in revision order, the last under the live name.
    images = {"journalMarker": (directory / ".settlement-journal.initialized", pair[2])}
    for n, row in enumerate(rows):
        images[f"journal{n}"] = (_journal_name(directory, n + 1 if n + 1 < len(rows) else 0), row)
    images.update({role: (path, row) for role, path, row in zip(DATABASE_ROLES, paths, databases, strict=True)})
    require(len({path for path, _ in images.values()}) == len(images)
            and len({row[:2] for _, row in images.values()}) == len(images))
    remaining = set(images)

    def check():
        files.verify()
        require(task.scratch == files.root and _directory_id(directory.parent) == parent
                and _directory_id(directory) == pair[0])
        for path, expected in zip(paths, parents, strict=True):
            require(_directory_id(path.parent) == expected)
            check_reserved_siblings(path, allow_journal=False)
        names = {path for role, (path, _) in images.items() if role in remaining and path.parent == directory}
        entries = iter(directory.iterdir())
        require({next(entries, None) for _ in names} == names and next(entries, None) is None)
        for role, (path, row) in images.items():
            if role in remaining:
                require(database_identity(path) == row)
            else:
                require(optional_lstat(path) is None)

    check()
    pins = {role: _stopped_image_pin(path, row) for role, (path, row) in images.items()}
    for n, (_, size, digest) in enumerate(history):
        require(pins[f"journal{n}"] == dict(bytes=size, sha256=digest))
    check()
    # Record the mapping before the first consuming operation. A partial
    # promotion must not be confused with a complete retained set.
    plan = dict(version=1, reservationSha256=files.digest, closedStoresSha256=result["closedStoresSha256"],
                result=result["registeredFiles"]["result.private.json"], images=pins, sqliteJournalEvents=events,
                productAcceptance="NOT_ESTABLISHED")
    capacity.check("STORE_PLAN")
    task.record("linux-store-plan.json", plan)
    for role, (path, row) in images.items():
        check()
        ref = pins[role]
        capacity.check("STORE_IMAGE")
        retained = task.preserve(path, expected_sha=ref["sha256"], expected_bytes=row[4])
        require_pin(retained, row[4], row[4])
        require(retained == ref)
        remaining.remove(role)
    check()
    for ref in pins.values():
        task.store.object(ref["sha256"], expected_bytes=ref["bytes"])
    check()
    capacity.check("STORE_RECEIPT")
    complete = dict(status="STOPPED_IMAGES_RETAINED", reservationSha256=files.digest,
                    canonicalPlanSha256=pin(canonical_line(plan))["sha256"], images=pins, sqliteJournalEvents=events,
                    spendingCapacity=capacity.summary(), productAcceptance="NOT_ESTABLISHED")
    task.record("linux-store-retention.json", complete)
    return dict(result, retainedStores=complete)


def _payer_operation(task, files, manifest, command, finish):
    # Only pinned fixtures select destinations. Preparation reserves captures only.
    root, folder = files.root, files.folder
    data, paths = read_fixture_inputs(root, manifest["fixturePins"])
    stores = files.mode == "owner-stores"
    capacity = None
    if stores:
        parents = tuple(_directory_id(path.parent) for path in paths)
        spending = json.loads(data["runProfile"], object_pairs_hook=unique_json_members)["spendingFile"]
        capacity = _StoreCapacity(spending)
        profile_digest = manifest["fixturePins"]["providerProfile"]["sha256"]
        limit = json.loads(data["providerProfile"], object_pairs_hook=unique_json_members)["journal"]["maxFileBytes"]
        serve_journal, verify_journal = _journal_allocation(task, files, data["providerJournalProfile"], capacity)
        serve_provider, verify_provider = _store_allocations(
            task, files, profile_digest, paths[2:4], capacity,
            before_write=verify_journal)
        serve_spending, verify_spending = _store_allocations(
            task, files, manifest["fixturePins"]["runProfile"]["sha256"], paths[1:2], capacity, channel="spending")
        observer_digest = _observer_digest(profile_digest, paths[4])
        serve_observer, verify_observer = _store_allocations(
            task, files, observer_digest, paths[4:5], capacity, channel="observer", before_write=verify_spending)
    recheck_start = _bind_store_start(task, files, paths, data["providerJournalProfile"], capacity)
    payer = paths[0]
    parent = _directory_id(payer.parent)
    require(parent[0] == files.owner[0])
    message = (manifest["fixturePins"]["runProfile"]["sha256"] + "\n").encode("ascii")
    used = False

    def location():
        require(task.scratch == root and _directory_id(root) == files.owner
                and _directory_id(folder) == files.directory and _directory_id(payer.parent) == parent)
        check_reserved_siblings(payer, allow_journal=False)

    def run(*, timeout):
        nonlocal used
        require(not used and type(timeout) is int and timeout > 0)
        used = True
        location()
        require(optional_lstat(payer) is None)
        files.verify()
        done = threading.Event()
        allocation = []
        revisions = []
        errors = []
        admit = recheck_start()
        ready = threading.Event()

        def serve_stores():
            provider_ids = serve_provider(done, allocation[0][0], registered=monitor.created)
            if not done.is_set():
                spending_ids = serve_spending(done, allocation[0][0], *provider_ids, registered=monitor.created)
                if not done.is_set():
                    serve_observer(done, allocation[0][0], *provider_ids, *spending_ids, registered=monitor.created)

        def serve():
            try:
                # Payer allocation must wait for the final admission in every mode.
                ready.wait()
                while not done.wait(0.01):
                    if stores:
                        capacity.check("PAYER_WAIT")
                    observed = files.snapshot(PAYER_REQUEST, len(message))
                    require(observed[:4] == files.slots[PAYER_REQUEST][:4])
                    if observed[4] < len(message):
                        continue
                    location()
                    require(checked(folder / PAYER_REQUEST, len(message), True) == message
                            and checked(folder / "started.private.json", 256, True)
                            == canonical_line(dict(reservationSha256=files.digest))
                            and files.snapshot(PAYER_REPLY, 0) == files.slots[PAYER_REPLY]
                            and optional_lstat(payer) is None and not done.is_set())
                    created = task.write(payer.relative_to(root).as_posix(), b"", disposable=False)
                    require(created == payer)
                    location()
                    row = database_identity(payer)
                    require(row[0] == parent[0] and row[4] == 0 and not done.is_set())
                    if stores:
                        monitor.created("payer")
                        capacity.check("PAYER_REPLY")
                        require(database_identity(payer) == row and not done.is_set())
                    reply = f"{row[0]}:{row[1]}:{row[6]}\n".encode("ascii")
                    require(len(reply) <= 64)
                    with files.open(folder / PAYER_REPLY) as stream:
                        require(stream.write(reply) == len(reply))
                    allocation.append((row[:2], reply))
                    if stores:
                        serve_journal(done, row[:2])
                        if done.is_set():
                            return
                        origin, pair = verify_journal()
                        revisions.append(_serve_revisions(task, files, done, (*origin, profile_digest, limit),
                                                          pair, capacity, serve_stores))
                        # A third exchange can finish well before service and recovery.
                        while capacity.waiting(done, "FOREGROUND"):
                            pass
                    return
            except Exception as error:
                errors.append(error)

        with ExitStack() as stack:
            if stores:
                monitor = _JournalEvents(stack, paths, parents)
                capacity.journals = monitor
            supervisor = threading.Thread(target=serve)
            supervisor.start()
            try:
                # Watch setup and supervisor startup can consume the rest of the window.
                admit()
                ready.set()
                receipt = task.run(command.copy(), timeout=timeout, stdout_limit=65536, retain_argv=True)
            finally:
                done.set()
                ready.set()
                supervisor.join()
            if stores and not errors:
                capacity.check("FOREGROUND_EXIT")
                require(type(receipt) is dict and type(receipt.get("actual_exit")) is int and receipt["actual_exit"] == 0)
                events = monitor.finish()
        if errors:
            if isinstance(errors[0], _UnconfirmedExchange):
                layout = errors[0].layout(task, files, command, receipt)
                raise ValueError("MANAGED_JOURNAL_HELD_LAYOUT_" + layout) from None
            raise errors[0]
        require(len(allocation) == 1)
        created, reply = allocation[0]
        location()
        require(checked(folder / PAYER_REQUEST, 65, True) == message
                and checked(folder / PAYER_REPLY, 64, True) == reply)
        final = database_identity(payer)
        if stores:
            require(final[:2] == created and final[4] > 0)
            origin, pair = verify_journal(revised=True)
            require(len(revisions) == 1 and revisions[0] is not None)
            requests, replies, rows = revisions[0]
            require(_capture_bytes(files, REVISION_REQUEST) == requests
                    and _capture_bytes(files, REVISION_REPLY) == replies)
            history = _revision_images(origin[2], pair, profile_digest, limit, requests, replies)
            require(_check_journal_images(*origin[:2], pair, history) == rows)
            databases = (final, *verify_spending(), *verify_provider(), *verify_observer())
            result = finish(receipt, closed_stores=databases, capacity=capacity)
            return _retain_stopped_stores(task, files, result, paths=paths, parents=parents, databases=databases,
                                          origin=origin, pair=pair, rows=rows, history=history, events=events,
                                          capacity=capacity)
        require(final[:2] == created and 0 < final[4] <= EMPTY_PAYER_CAP)
        payer_pin = pin(checked(payer, EMPTY_PAYER_CAP, True))
        setup = checked(folder / "payer-setup.stdout.private.json", 4096, True)
        expected = canonical_line(dict(setup=pin(setup), closedDatabase=payer_pin))
        require(checked(folder / "result.private.json", 4096, True) == expected)
        result = finish(receipt)
        location()
        require(result["registeredFiles"]["result.private.json"] == pin(expected)
                and database_identity(payer) == final)
        retained = task.preserve(payer, expected_sha=payer_pin["sha256"], expected_bytes=final[4])
        require(retained == payer_pin)
        task.record("linux-payer-allocation.json", dict(payer=retained, reservationSha256=files.digest,
                                                       reply=pin(reply), productAcceptance="NOT_ESTABLISHED"))
        return dict(result, retainedPayer=retained)

    return command.copy(), run


def _prepare_staged_check(task, python, manifest_sha256, mode):
    interpreter = absolute_host_path(str(python))
    require(sys.platform == "linux" and interpreter != interpreter.parent)
    if mode == "owner-stores":
        # An unsupported owner must not create the full capture set.
        _require_journal_exchange(task)
    scratch = absolute_host_path(str(task.scratch))
    owner = _directory_id(scratch)
    manifest, manifest_pin = read_manifest(scratch, scratch / "manifest.private.json", manifest_sha256)
    require_fixture_pins(manifest["fixturePins"])
    require(SPV_FIXTURE not in manifest["fixturePins"])
    selected = _candidate_selection(manifest, manifest_pin)
    if mode == "offer-refusal":
        pair = {}
        for role in ("runProfile", "offerRefusalProfile"):
            raw = checked(scratch / FILES[role], CAPS[role], True)
            require(pin(raw) == manifest["fixturePins"][role])
            pair[role] = raw
        selected.update(_offer_selection(pair))
    if mode in EXECUTION_MODES:
        require((mode == "handoff-refusal") == (REFUSAL_PIN in manifest))
        expected = _execution_result(selected, mode)
        command = EXECUTION_MODES[mode]
    else:
        expected = _staged_result(selected, mode)
        command = STAGED_CHECKS[mode]
    digest = expected["selectionSha256"]
    require(task.scratch == scratch and _directory_id(scratch) == owner)
    files, paths = _reserve_outputs(task, mode, canonical_line(selected), digest)
    require(files.root == scratch and files.owner == owner)
    args = [command, "--selection-sha256", digest, "--reservation-sha256", files.digest]
    if mode in ("payer-only", "owner-stores"):
        prepared, finish = _foreground_check(task, interpreter, args, files, paths, expected)
        return _payer_operation(task, files, manifest, prepared, finish)
    return _foreground_check(task, interpreter, args, files, paths, expected)


def main(mark_stage=lambda _stage: None):
    args = sys.argv[1:]
    if args in (["--source-pin-plan"], ["--source-pin-plan", "--retained-funding"]):
        mark_stage("SOURCE_PLAN")
        rows = source_pin_plan(Path(__file__).resolve().parents[1], retained_funding=len(args) == 2)
        packages = sum(row["path"].startswith("node_modules/") for row in rows)
        print(canonical_line(dict(version=1, status="SOURCE_PIN_PLAN_MATCHED", sourcePins=rows,
                                  sourcePinsSha256=pin(canonical_line(rows))["sha256"],
                                  sourceFilesChecked=len(rows) - packages, packagePinsDeclared=packages,
                                  packageFilesChecked=0, applicationProgramsExecuted=0)).decode("utf-8"), end="")
        return
    if args[:2] == ["--check-installed-packages", "--source-pins-sha256"]:
        require(len(args) == 3 or (len(args) == 4 and args[3] == "--retained-funding"))
        report = check_installed_packages(Path(__file__).resolve().parents[1], args[2], len(args) == 4, mark_stage)
        print(canonical_line(report).decode("utf-8"), end="")
        return
    reserved_run = len(args) >= 2 and args[0] in EXECUTION_MODES.values() and args[1] == "--selection-sha256"
    if reserved_run or (args and args[0] in STAGED_CHECKS.values()):
        choices = EXECUTION_MODES if reserved_run else STAGED_CHECKS
        mode = next(name for name, command in choices.items() if command == args[0])
        mark_stage("EXECUTION_RESERVATION" if reserved_run else
                   "PREFLIGHT_RESERVATION" if mode == "preflight" else "OFFER_REFUSAL_RESERVATION")
        require(sys.platform == "linux" and len(args) == 5 and args[1] == "--selection-sha256"
                and args[3] == "--reservation-sha256" and all(re.fullmatch("[0-9a-f]{64}", s) for s in args[2::2]))
        root = absolute_host_path(os.environ["SPV_TASK_SCRATCH"])
        require(root != root.parent)
        files = _ReservedFiles(root, mode, args[2])
        require(files.digest == args[4])
        files.claim()
        selected = json.loads(files.raw, object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
        require_pin(selected["manifestPin"], 1, MANIFEST_CAP)
        request = [args[0], str(root / "manifest.private.json"), "--manifest-sha256", selected["manifestPin"]["sha256"]]
        if reserved_run:
            report = _candidate(request, mark_stage, execution_files=files)
        else:
            report = _candidate(request, mark_stage, staged_files=files)
        write_json(sys.stdout.buffer, report)
        return
    selections = {"--prepare-candidate-manifest": "MANIFEST_PREPARATION", "--prepare-host-inputs": "HOST_SELECTION",
                  "--check-package-links": "LINKS_SELECTION", "--check-package-admission": "ADMISSION_SELECTION",
                  "--check-package-exports": "EXPORTS_SELECTION", "--check-package-readiness": "READINESS_SELECTION",
                  "--check-package-startup": "STARTUP_SELECTION"}
    if len(args) in (3, 5) and args[0] in selections and args[1] == "--selection-sha256":
        mark_stage(selections[args[0]])
        require(args[0] not in ("--check-package-exports", "--check-package-readiness") or len(args) == 5)
        require(re.fullmatch(r"[a-f0-9]{64}", args[2]) is not None)
        package_files = None
        if len(args) == 5:
            require(args[0].startswith("--check-package-") and args[3] == "--reservation-sha256"
                    and re.fullmatch(r"[a-f0-9]{64}", args[4]) is not None and sys.platform == "linux")
            mark_stage("PACKAGE_RESERVATION")
            root = absolute_host_path(os.environ["SPV_TASK_SCRATCH"])
            require(root != root.parent)
            package_files = _ReservedFiles(root, args[0].removeprefix("--check-package-"), args[2])
            require(package_files.digest == args[4])
            raw = package_files.raw
            mark_stage(selections[args[0]])
        else:
            raw = sys.stdin.buffer.read(MANIFEST_CAP + 1)
        require(0 < len(raw) <= MANIFEST_CAP and pin(raw)["sha256"] == args[2])
        selection = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
        if args[0].startswith("--check-package-"):
            report = check_package_host(selection, args[2], mark_stage, args[0].removeprefix("--check-package-"),
                                        package_files=package_files)
            write_json(sys.stdout.buffer, report)
            return
        if args[0] == "--prepare-host-inputs":
            report = prepare_host_inputs(selection, args[2], mark_stage)
            mark_stage("HOST_REPORT")
            write_json(sys.stdout.buffer, report)
            return
        manifest = prepare_candidate_manifest(Path(__file__).resolve().parents[1], selection)
        require(sys.stdout.buffer.write(manifest) == len(manifest))
        return
    report = _candidate(args, mark_stage)
    if report is not None:
        print(canonical_line(report).decode("utf-8"), end="")


def check_staged_candidate(scratch, manifest_sha256, mark_stage=lambda _stage: None):
    """Read a managed candidate without changing process arguments or the environment."""
    require(isinstance(scratch, Path) and scratch.anchor == "/" and scratch != scratch.parent
            and ".." not in scratch.parts)
    args = ["--check-candidate", str(scratch / "manifest.private.json"), "--manifest-sha256", manifest_sha256]
    return _candidate(args, mark_stage, task_scratch=scratch)


def _candidate(args, mark_stage, *, task_scratch=None, staged_files=None, execution_files=None):
    modes = ((STAGED_CHECKS[staged_files.mode],) if staged_files is not None
             else ("--check-candidate", "--execute-candidate", SPV_MODE, REFUSAL_MODE, PAYER_ONLY_MODE, STORE_MODE))
    require(len(args) == 4 and args[0] in modes
            and args[2] == "--manifest-sha256" and re.fullmatch(r"[a-f0-9]{64}", args[3]) is not None)
    check_only = args[0] == "--check-candidate"
    require(check_only or sys.platform == "linux")
    mark_stage("MANIFEST")
    if task_scratch is None:
        scratch = Path(os.environ["SPV_TASK_SCRATCH"])
    else:
        require(check_only and os.environ.get("SPV_TASK_SCRATCH", str(task_scratch)) == str(task_scratch))
        scratch = task_scratch
    manifest, manifest_pin = read_manifest(scratch, Path(args[1]), args[3])
    retained_funding = SPV_FIXTURE in manifest["fixturePins"]
    refusal = REFUSAL_PIN in manifest
    execution_mode = REFUSAL_MODE if refusal else SPV_MODE if retained_funding else "--execute-candidate"
    if args[0] in (PAYER_ONLY_MODE, STORE_MODE):
        require(execution_files is not None and execution_mode == "--execute-candidate")
        execution_mode = args[0]
    if staged_files is not None:
        require(not retained_funding and staged_files.root == scratch)
    else:
        require(check_only or args[0] == execution_mode)
    node = Path(manifest["node"]["path"]); repo = Path(manifest["repository"])
    require(Path(__file__).resolve() == repo / ACCEPTANCE_ENTRY)
    mark_stage("OUTPUT_RESERVATION")
    outdir = scratch / "linux-cli-acceptance"
    if execution_files is None:
        require(optional_lstat(outdir) is None)
    else:
        require(not check_only and not retained_funding and staged_files is None
                and EXECUTION_MODES[execution_files.mode] == args[0] == execution_mode
                and execution_files.root == scratch and execution_files.folder == outdir
                and execution_files.raw == canonical_line(_candidate_selection(manifest, manifest_pin)))
        execution_files.verify()

    mark_stage("RUNTIME_PIN")
    expected_node = {k: manifest["node"][k] for k in ("bytes", "sha256")}
    require(binary_pin(node) == expected_node)
    mark_stage("SOURCE_PINS")
    verify_sources(repo, manifest["sourcePins"], mark_stage=mark_stage)
    if retained_funding:
        mark_stage("RETAINED_SOURCES")
        require(SPV_SOURCES.issubset(row["path"] for row in manifest["sourcePins"]))
    mark_stage("FIXTURE_FILES")
    data, recovery_files = read_fixture_inputs(scratch, manifest["fixturePins"], mark_stage=mark_stage)
    mark_stage("FIXTURE_INPUTS")
    input_selection = _candidate_selection(manifest, manifest_pin)
    if staged_files is not None:
        if staged_files.mode == "offer-refusal":
            input_selection.update(_offer_selection(data))
        require(staged_files.raw == canonical_line(input_selection))
    run_profile, provider_profile, funding_budget_ms = _funding_profiles(data)
    funding_and_pause_ms = funding_budget_ms + BUYER_SERVICE_PAUSE_MS
    observer_budget_ms = 0
    if retained_funding:
        _, observer_budget_ms = read_retained_funding_spv_fixture(data[SPV_FIXTURE])
    history_bootstrap_ms = 0 if refusal else MIN_HISTORY_BOOTSTRAP_MS
    reserved_ms = funding_and_pause_ms + observer_budget_ms + history_bootstrap_ms
    require(manifest["totalMs"] > reserved_ms)
    terms = read_fixture_purchase_terms(run_profile)
    funding_window = read_fixture_funding_window(terms, provider_profile, data["observerPreparation"])
    # Even the first permitted start must leave time for the full funding
    # allowance and the service pause. Later starts can only reduce it.
    opens_ms, closes_ms = funding_start_window(funding_window, funding_budget_ms + observer_budget_ms,
                                               BUYER_SERVICE_PAUSE_MS)
    require(opens_ms < closes_ms)
    commands, expected = capture_buyer_transcript(data, run_profile.get("limits"))
    if not refusal:
        mark_stage("RECORDED_HISTORY_INPUT")
        history_profile, history_templates = recorded_history_plan(data, commands)
        history_input_pin = pin(history_profile)
        mark_stage("FIXTURE_INPUTS")
    preflight_data = {key: value for key, value in data.items() if key != SPV_FIXTURE}
    payload = encode_preflight_payload(preflight_data)
    probes, maximum_probe_bytes = prepare_probe_inputs(data, manifest["totalMs"])
    mark_stage("SPENDING_POLICY")
    spending = run_profile["spendingFile"]
    required_bytes = spending_required_bytes(spending["filePolicy"])
    mark_stage("SPENDING_SPACE_READ")
    available_bytes = spending_available_bytes(spending)
    expected_device = spending["filePolicy"]["expectedDevice"]
    if check_only:
        # An existing input may itself be mounted. Report the observation
        # separately from capacity and never infer how a new file will behave.
        mark_stage("STORAGE_DEVICE")
        fixture_device = spending_device_observation(scratch / FILES["runProfile"], CAPS["runProfile"], expected_device)
        mark_stage("OUTPUT_RESERVATION")
        require(optional_lstat(outdir) is None)
        selection_report = ({"executionMode": execution_mode, "retainedFundingReservedMs": reserved_ms}
                            if retained_funding else {})
        if not refusal:
            selection_report["recordedHistoryInputPin"] = history_input_pin
        now_ms = time.time_ns() // 1000000
        return {**input_selection, **selection_report, "status": "CANDIDATE_FILE_CHECKS_MATCHED",
                "spendingRequiredFreeBytes": str(required_bytes),
                "spendingAvailableFreeBytes": str(available_bytes),
                "spendingShortfallBytes": str(max(0, required_bytes - available_bytes)),
                "spendingCapacityFitsAtCheck": available_bytes >= required_bytes,
                "spendingFixtureDeviceObservation": fixture_device,
                "fundingWindowFitsAtCheck": opens_ms <= now_ms < closes_ms,
                "fundingStartWindowMs": {"opensIn": str(opens_ms - now_ms),
                                         "closesIn": str(closes_ms - now_ms)},
                "startupDeadlineAllowanceMs": manifest["totalMs"] - reserved_ms,
                "checkedSourceFiles": len(manifest["sourcePins"]), "checkedTextFixtures": len(data),
                "buyerCommandFrames": len(commands), "buyerReplyFrames": len(expected),
                "preflightPayloadBytes": len(payload),
                "maximumProbePayloadBytes": maximum_probe_bytes,
                "privateFixtureMetadataChecked": True, "privateFixtureContentsChecked": False,
                "applicationProgramsExecuted": 0, "productAcceptance": "NOT_ESTABLISHED"}
    mark_stage("SPENDING_CAPACITY")
    require_capacity(required_bytes, available_bytes)
    started = time.monotonic()
    deadline = started + manifest["totalMs"] / 1000
    durations = {}
    elapsed_us = 0
    startup_timing = {}
    startup_us = 0

    def offset_us(now):
        # Round cumulative offsets so the individual intervals sum to the total.
        # Admission continues to use the original unrounded deadline.
        return round((now - started) * 1_000_000)

    def finish_startup_step(name, pin_interval=None):
        nonlocal startup_us
        now = time.monotonic()
        offset = offset_us(now)
        row = {"total": offset - startup_us}
        if pin_interval is not None:
            before, after = pin_interval
            row["pinCheck"] = offset_us(after) - offset_us(before)
        startup_timing[name] = row
        startup_us = offset
        return now

    def finish_phase(name, now):
        nonlocal elapsed_us
        offset = offset_us(now)
        durations[name] = offset - elapsed_us
        elapsed_us = offset

    live_window = LivePurchaseWindow(funding_window)

    def require_funding_admission():
        mark_stage("FUNDING_WINDOW")
        require(live_window.funding_fits(funding_budget_ms + observer_budget_ms, BUYER_SERVICE_PAUSE_MS)
                and admission_budget_fits(deadline, funding_and_pause_ms + observer_budget_ms, recovery=not refusal))

    def admit_startup(stage):
        # Source reads, evidence writes and peer startup consume the same budget.
        mark_stage("SPENDING_SPACE_READ")
        available = spending_available_bytes(spending)
        mark_stage("SPENDING_CAPACITY")
        require_capacity(required_bytes, available)
        require_funding_admission()
        mark_stage(stage)

    require_funding_admission()
    mark_stage("OUTPUT_RESERVATION")
    outputs = {}
    if staged_files is not None:
        require(optional_lstat(outdir) is None)
        outdir = staged_files.folder
        staged_files.verify()
        input_receipt = outdir / "started.private.json"
        outputs["package_files"] = staged_files
    else:
        if execution_files is None:
            outdir.mkdir(mode=0o700)
        else:
            execution_files.verify()
            outdir = _ExecutionOutputs(execution_files)
        input_receipt = outdir / "inputs.private.json"
        save_evidence(outdir, "inputs.private.json", input_selection)
    # Reuse the first new regular file as a device observation. A receipt
    # on another volume says nothing about the selected store's mount.
    mark_stage("STORAGE_DEVICE")
    require(spending_device_observation(input_receipt, 65536, expected_device) in ("MATCH", "OTHER_DIRECTORY_DEVICE"))
    environment = acceptance_child_environment(node, scratch)
    # Pure preflight precedes both TLS material and buyer credential. Its
    # text inputs are independent; no observed response selects a pin.
    admit_startup("PREFLIGHT")
    captured = bounded_stage(node, repo, outdir, payload, deadline, environment, "preflight", refusal=refusal, **outputs)
    del payload
    preflight_bytes = read_evidence(outdir, "preflight.stdout.private.json", 8192)
    preflight = json.loads(preflight_bytes, object_pairs_hook=unique_json_members, parse_constant=reject_json_constant)
    require(preflight["status"] == "PREFLIGHT_PASS" and preflight["version"] == 7
            and preflight["spendingRequiredFreeBytes"] == str(required_bytes)
            and preflight["inputPins"] == {k: pin(v) for k, v in preflight_data.items()
                                           if k not in ("observerPreparation", "rpcFixture")}
            and preflight["observerPreparationPin"] == pin(data["observerPreparation"])
            and preflight["observerRecordIdentityMatched"] is True
            and preflight["observerCandidateMatched"] is True)
    if execution_mode == STORE_MODE:
        directory = absolute_host_path(json.loads(data["providerJournalProfile"],
                                                 object_pairs_hook=unique_json_members)["journal"]["directory"])
        outdir.journal_selection = (pin(data["providerJournalProfile"])["sha256"], directory,
                                    _directory_id(directory.parent), _initial_journal_bytes(preflight))
        outdir.revision_selection = (manifest["fixturePins"]["providerProfile"]["sha256"],
                                     provider_profile["journal"]["maxFileBytes"])
    expected_calls = require_rpc_selection(data["rpcFixture"], preflight.get("rpcSelection"))
    required_journal_bytes = preflight["rpcSelection"].get("minimumProviderJournalBytes")
    journal_limit = provider_profile["journal"]["maxFileBytes"]
    require(type(required_journal_bytes) is int and type(journal_limit) is int
            and 0 < required_journal_bytes <= journal_limit)
    max_provider_state = provider_profile["serviceStore"]["maxStateBytes"]
    require(preflight["commandFrames"] == len(commands)
            and preflight["runReplyFrames"] == len(expected)
            and preflight["afterBuyerReply"] == FUNDING_SUBMIT_INDEX
            and preflight["receiptCodesDeferred"] is True
            and preflight["originalGrantQueryProofVerified"] is True
            and type(preflight["serviceProofsVerified"]) is int
            and type(preflight["distinctRequests"]) is int
            and preflight["serviceProofsVerified"] == preflight["distinctRequests"] == DISTINCT_SERVICE_REQUESTS
            and type(preflight["minimumProviderStateBytes"]) is int
            and 0 < preflight["minimumProviderStateBytes"] <= max_provider_state)
    for key in ("ledgerSelectionDigest", "budgetSelectionDigest", "signerSelectionDigest", "providerSelectionDigest",
                "expectedGrantQueryRecordSha256", "expectedSignerHistoryDigest"):
        require(type(preflight.get(key)) is str and re.fullmatch(r"[a-f0-9]{64}", preflight[key]) is not None)
    if not refusal:
        require_history_input_pin(preflight.get("recordedHistoryInputPin"), history_input_pin)
        require(preflight.get("negativeRequestKinds") == SERVICE_REFUSAL_KINDS
                and type(preflight.get("negativeSelectionDigest")) is str
                and re.fullmatch(r"[a-f0-9]{64}", preflight["negativeSelectionDigest"]) is not None)
    original = json.loads(commands[3])["input"]["originalPayment"]
    original_pins = original["expectedPins"]
    ledger_expectation = dict(totalUnits=terms["totalUnits"], amount=terms["requirement"]["amount"],
                              ledgerSelectionDigest=preflight["ledgerSelectionDigest"],
                              signerSelectionDigest=preflight["signerSelectionDigest"],
                              providerSelectionDigest=preflight["providerSelectionDigest"],
                              expectedGrantQueryRecordSha256=preflight["expectedGrantQueryRecordSha256"],
                              expectedSignerHistoryDigest=preflight["expectedSignerHistoryDigest"],
                              budgetSelectionDigest=preflight["budgetSelectionDigest"],
                              fundingCheckpointSha256=pin(original["serializedCheckpoint"].encode("utf-8"))["sha256"],
                              transactionHash=original_pins["binding"]["paymentHash"],
                              purchaseRequirementsSha256=original_pins["digests"]["paymentRequirements"],
                              paymentPayloadSha256=original_pins["digests"]["paymentPayload"])
    plan = provider_plan(data)
    require(preflight["providerReplyPins"] == {k: pin(v) for k, v in plan.items()})
    require(preflight["predictedGrantId"] == json.loads(plan["activationReply"])["result"]["grantId"])
    require(capture_funding_window(preflight["fundingWindow"]) == funding_window)
    late_funding = None if refusal else LateFundingReply(
        data["observerPreparation"], plan["activationReply"], funding_window["purchaseExpiresAtMs"])
    if refusal:
        mark_stage("HANDOFF_REFUSAL_INPUTS")
        commands, expected = handoff_refusal_transcript(data["runProfile"], commands, expected, preflight,
                                                        manifest[REFUSAL_PIN])
    else:
        require(REFUSAL_PIN not in preflight and "handoffRefusal" not in preflight)
    finish_startup_step("preflight")

    # The real fixed CLI must reject the changed public offer before the
    # provider starts and before this parent reads TLS or credential material.
    mark_stage("OFFER_REFUSAL_INPUTS")
    rejected_profile = offer_refusal_plan(data)
    require(pin(rejected_profile) == preflight["offerRefusalProfilePin"]
            and pin(b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n") == preflight["offerRefusalMarkerPin"])
    if staged_files is not None:
        def readback(stage, *, complete):
            mark_stage(stage)
            recheck_launch_pins(repo, manifest["sourcePins"], node, expected_node)
            require(read_manifest(scratch, Path(args[1]), args[3]) == (manifest, manifest_pin))
            require(read_fixture_inputs(scratch, manifest["fixturePins"]) == (data, recovery_files))
            require(optional_lstat(scratch / "linux-cli-acceptance") is None)
            pins = staged_files.evidence_pins() if complete else staged_files.read_pins()
            slots = _reserved_slots(staged_files.mode if complete else "preflight")
            require(pins["preflight.stdout.private.json"] == pin(preflight_bytes)
                    and captured == {name: pins[name] for name in slots})
            return pins

        report = _staged_result(input_selection, staged_files.mode)
        pins = readback("PREFLIGHT_READBACK", complete=staged_files.mode == "preflight")
        if staged_files.mode == "preflight":
            admit_startup("PREFLIGHT_RESULT")
            return dict(report, registeredFiles=pins, reservationSha256=staged_files.digest)
        require(staged_files.mode == "offer-refusal" and pin(rejected_profile) == input_selection["changedProfilePin"])
    else:
        pin_interval = recheck_launch_pins(repo, manifest["sourcePins"], node, expected_node)
    admit_startup("OFFER_REFUSAL")
    offer_refusal = exchange(node, repo, outdir, "offer-refusal", rejected_profile, b"", [], [],
                             manifest["bootstrapMs"], deadline, environment, **outputs)
    require(offer_refusal["status"] == "PUBLIC_PROFILE_REFUSAL_PROCESS_PASS" and offer_refusal["childObservedLive"] is False
            and offer_refusal["credentialBytesProvided"] == offer_refusal["commandFramesProvided"] == 0)
    if staged_files is not None:
        require(offer_refusal["childExit"] == 1 and offer_refusal["outputEOF"] is True
                and offer_refusal["profilePin"] == input_selection["changedProfilePin"])
        captured.update({"offer-refusal.process.private.json": pin(canonical_line(offer_refusal)),
                         "offer-refusal.output.private.bin": pin(b""), "offer-refusal.stdout.private.bin": pin(b""),
                         "offer-refusal.stderr.private.bin": offer_refusal["stderrPin"]})
        pins = readback("OFFER_REFUSAL_READBACK", complete=True)
        admit_startup("OFFER_REFUSAL_RESULT")
        return dict(report, registeredFiles=pins, reservationSha256=staged_files.digest)

    if execution_files is not None:
        mark_stage("EXECUTION_READBACK")
        outdir.readback(input_selection, complete=False)
    finish_startup_step("offerRefusal", pin_interval)

    spv_observation = {}
    if retained_funding:
        mark_stage("RETAINED_FUNDING")
        pin_interval = recheck_launch_pins(repo, manifest["sourcePins"], node, expected_node)
        admit_startup("RETAINED_FUNDING")
        spv_deadline = deadline - (funding_and_pause_ms + history_bootstrap_ms) / 1000
        spv_observation["fundingSpvObservation"] = observe_retained_funding(
            node, repo, outdir, original, data, spv_deadline, environment)
        # Only a matching receipt releases the observer reservation.
        observer_budget_ms = 0
        finish_startup_step("retainedFunding", pin_interval)

    # The buyer opens an existing empty V6 file. Only this fresh candidate
    # may create it. Recovery and check-only mode never enter this stage.
    mark_stage("PAYER_SETUP")
    pin_interval = recheck_launch_pins(repo, manifest["sourcePins"], node, expected_node)
    payer_path = recovery_files[0]
    check_reserved_siblings(payer_path, allow_journal=False)
    require(optional_lstat(payer_path) is None)
    admit_startup("PAYER_SETUP")
    bounded_stage(node, repo, outdir, probes["payer-setup"], deadline, environment, "payer-setup")

    def payer_identity():
        return database_identities((payer_path,), (payer_path,))[0]

    prepared_payer = payer_identity()
    payer_receipt = {"payerSetupVersion": 1, "status": "EMPTY_V6_CREATED",
                     "runProfileSha256": pin(data["runProfile"])["sha256"],
                     "databaseDevice": str(prepared_payer[0][0]), "databaseInode": str(prepared_payer[0][1]),
                     "storeCloseReturned": True, "authority": "NONE", "nativeAcceptance": "NOT_ESTABLISHED"}
    require(read_evidence(outdir, "payer-setup.stdout.private.json", 4096) == canonical_line(payer_receipt))
    if execution_mode in (PAYER_ONLY_MODE, STORE_MODE):
        outdir.check_payer(payer_receipt["runProfileSha256"], *prepared_payer[0][:2])
    if execution_mode == PAYER_ONLY_MODE:
        check_reserved_siblings(payer_path, allow_journal=False)
        mark_stage("PAYER_SETUP_EVIDENCE")
        raw = checked(payer_path, EMPTY_PAYER_CAP, True)
        require(raw)
        save_evidence(outdir, "result.private.json", dict(setup=pin(canonical_line(payer_receipt)), closedDatabase=pin(raw)))
        require(payer_identity() == prepared_payer and prepared_payer[1] is None)
        require(time.monotonic() < deadline)
        return outdir.finish(input_selection)

    finish_startup_step("payerSetup", pin_interval)

    admit_startup("RPC_FIXTURE")
    rpc = RpcFixtureProcess(outdir, deadline, manifest["fixturePins"]["rpcFixture"], expected_calls)
    tls = bytearray()
    credential = bytearray()
    receipts = []
    stdout_lines = provider_sdk_stdout_lines(data["providerProfile"], ledger_expectation["transactionHash"])
    provider = ProviderProcess(node, repo, outdir, plan, manifest["bootstrapMs"], deadline, environment,
                               sdk_stdout_lines=stdout_lines, late_funding=late_funding)

    def live_provider_files():
        # Both databases are open at LISTENING. They can grow while live.
        # Sample metadata only and leave rollback journals to the stopped checks.
        return tuple(database_identity(path) for path in recovery_files[2:4])

    def require_provider_files():
        service, intake = live_provider_files()
        require((service[:2], intake[:2]) == provider_ids)
        return service, intake

    # The funding submission creates spending and observer history before
    # handoff. Bind both names alongside the three startup identities.
    service_ids = None

    def observe_service_files():
        nonlocal service_ids
        rows = tuple(database_identity(path) for path in recovery_files)
        ids = tuple(row[:2] for row in rows)
        if service_ids is None:
            require(len(set(ids)) == len(DATABASE_ROLES) and all(row[4] > 0 for row in rows))
            require(ids[0] == prepared_payer[0][:2] and ids[2:4] == provider_ids)
            service_ids = ids
        require(ids == service_ids)
        return dict(zip(DATABASE_ROLES, rows, strict=True))

    def observe_funding():
        rpc.observe_funding()
        require_provider_files()

    def check_observer_store():
        if execution_mode == STORE_MODE:
            outdir.check_observer(manifest["fixturePins"]["providerProfile"]["sha256"], recovery_files[4])

    def prepare_observer():
        mark_stage("OBSERVER_PREPARATION")
        observe_funding()
        check_observer_store()
        verify_sources(repo, manifest["sourcePins"])
        require(binary_pin(node) == expected_node)
        prepare_provider_observer(node, repo, outdir, probes["observer-preparation"], deadline, environment, provider,
                                  live_window)
        check_observer_store()
        rpc.require_running()
        mark_stage("BUYER_EXCHANGE")

    try:
        pin_interval = rpc.start(node, repo, scratch, environment, manifest["sourcePins"], expected_node,
                                 manifest["fixturePins"], before_launch=lambda: admit_startup("RPC_FIXTURE"))
        finish_startup_step("rpcFixture", pin_interval)
        mark_stage("JOURNAL_SETUP")
        # Only initialize the selected journal after both RPC listeners are ready.
        # Its observed close and exit still precede the provider's opener.
        pin_interval = recheck_launch_pins(repo, manifest["sourcePins"], node, expected_node)
        rpc.require_running()
        admit_startup("JOURNAL_SETUP")
        journal = exchange(node, repo, outdir, "provider-journal", data["providerJournalProfile"], None, [],
                           [plan["journalReply"]], manifest["bootstrapMs"], deadline, environment)
        require(journal["status"] == "PROCESS_PROTOCOL_PASS" and journal["childObservedLive"] is False)
        if execution_mode == STORE_MODE:
            outdir.check_journal()
        finish_startup_step("journalSetup", pin_interval)
        mark_stage("PROVIDER_START")
        rpc.require_running()
        admit_startup("PROVIDER_START")
        tls.extend(checked(scratch / FILES["providerTls"], 131080, True))
        require(pin(tls) == manifest["fixturePins"]["providerTls"])
        pin_interval = recheck_launch_pins(repo, manifest["sourcePins"], node, expected_node)
        rpc.require_running()
        admit_startup("PROVIDER_START")
        if execution_mode == STORE_MODE:
            outdir.check_journal()
        provider.start(data["providerProfile"], tls)
        tls[:] = b"\0" * len(tls)
        finish_startup_step("providerStart", pin_interval)
        mark_stage("BUYER_EXCHANGE")
        # An exact LISTENING reply from the selected provider must precede
        # the first buyer credential read and buyer process acquisition.
        provider.require_running()
        rpc.require_running()
        admit_startup("BUYER_EXCHANGE")
        require(payer_identity() == prepared_payer)
        provider_ids = tuple(database[:2] for database in live_provider_files())
        require(len({prepared_payer[0][:2], *provider_ids}) == 3)
        if execution_mode == STORE_MODE:
            outdir.check_journal()
            outdir.check_provider(manifest["fixturePins"]["providerProfile"]["sha256"], provider_ids)
            outdir.spending_selection = (manifest["fixturePins"]["runProfile"]["sha256"], recovery_files[1])
        admit_startup("BUYER_EXCHANGE")
        credential.extend(checked(scratch / FILES["credential"], 32, True))
        require(len(credential) == 32 and pin(credential) == manifest["fixturePins"]["credential"])
        pin_interval = recheck_launch_pins(repo, manifest["sourcePins"], node, expected_node)
        provider.require_running()
        rpc.require_running()
        admit_startup("BUYER_EXCHANGE")
        require(payer_identity() == prepared_payer)
        require_provider_files()
        admit_startup("BUYER_EXCHANGE")
        admitted = finish_startup_step("buyerAdmission", pin_interval)
        finish_phase("startup", admitted)
        if refusal:
            run = exchange(node, repo, outdir, "handoff-refusal", data["runProfile"], credential,
                           commands, expected, manifest["bootstrapMs"], deadline, environment, peer=provider,
                           funding_window=live_window, funding_budget_ms=funding_budget_ms,
                           refusal_pins=preflight["handoffRefusal"]["buyerPins"], observe_funding=observe_funding)
            require(run["status"] == "HANDOFF_REFUSAL_REPLY_MATCHED" and run["childObservedLive"] is False
                    and run["fundingSubmitBytesWritten"] == len(commands[FUNDING_SUBMIT_INDEX])
                    and run["fundingObservedBeforeRefusal"] is True and rpc.report["fundingCheckpointMatched"] is True)
            finish_phase("buyerExchange", time.monotonic())
        else:
            run = exchange(node, repo, outdir, "run", data["runProfile"], credential,
                           commands, expected, manifest["bootstrapMs"], deadline, environment, peer=provider,
                           receipts=receipts, prepare_observer=prepare_observer,
                           observe_service_files=observe_service_files,
                           funding_window=live_window, funding_budget_ms=funding_budget_ms)
            require(run["status"] == "PROCESS_PROTOCOL_PASS" and run["childObservedLive"] is False
                    and run["providerObserverPreparedBeforeActivation"] is True
                    and run["fundingSubmitBytesWritten"] == len(commands[FUNDING_SUBMIT_INDEX]))
            if execution_mode == STORE_MODE:
                outdir.check_spending()
            require(len(receipts) == len(set(receipts)) == preflight["distinctRequests"])
            finish_phase("buyerExchange", time.monotonic())
            mark_stage("SERVICE_REFUSALS")
            # No further buyer command, credential or economic operation. Three
            # preselected service proof mutations run while this provider is live.
            verify_sources(repo, manifest["sourcePins"]); require(binary_pin(node) == expected_node)
            provider.require_running()
            rpc.require_running()
            try:
                live_window.require_probe_time()
                bounded_stage(node, repo, outdir, probes["service-negatives"], deadline, environment,
                              "service-negatives", peer=provider)
                live_window.require_probe_time()
            except (ProbeHistoryBudgetRefused, ProbePurchaseWindowRefused) as refusal_reason:
                # The probe never started or its exit is known. Close the
                # original peers once under the same deadline, then stop.
                mark_stage("PROVIDER_RPC_CLOSE")
                provider.close(receipts)
                rpc.finish()
                mark_stage("SERVICE_REFUSALS_WINDOW" if isinstance(refusal_reason, ProbePurchaseWindowRefused)
                           else "SERVICE_REFUSALS")
                raise
            negative = read_service_refusals(
                read_evidence(outdir, "service-negatives.stdout.private.json", 4096), preflight)
            finish_phase("serviceRefusals", time.monotonic())
        mark_stage("PROVIDER_RPC_CLOSE")
        if refusal:
            provider.close_before_activation()
        else:
            # The buyer and probes have already been waited for. Only the
            # provider is reaped here. Sample again before waiting for RPC.
            before_provider_wait = waited_child_usage()
            provider.close(receipts)
            provider_usage = usage_delta(before_provider_wait, waited_child_usage())
            check_observer_store()
        rpc_observation = rpc.finish()
        if execution_mode == STORE_MODE:
            outdir.check_journal(revised=True)
    finally:
        credential[:] = b"\0" * len(credential)
        tls[:] = b"\0" * len(tls)
        try:
            provider.dispose()
        finally:
            rpc.dispose()
    mark_stage("LEDGER_BEFORE")
    require(provider.report["status"] == "PROVIDER_PROCESS_PROTOCOL_PASS" and provider.report["childObservedLive"] is False)
    count = 0 if refusal else DISTINCT_SERVICE_REQUESTS
    receipt_digest = provider_execution_digest(receipts, count)
    require(type(provider.report["executionCalls"]) is int and provider.report["executionCalls"] == count
            and provider.report["receiptCodesDigest"] == receipt_digest)
    finish_phase("providerAndRpcClose", time.monotonic())
    if refusal:
        require(provider.report["activationEntered"] is False and provider.report["commandsWritten"] == 1
                and provider.report["repliesMatched"] == 2 and provider.report["closeMatched"] is True)
        observed = refusal_provider_stage(node, repo, outdir, probes["ledger-before"], deadline, environment,
                                          manifest, expected_node, recovery_files, ledger_expectation,
                                          preflight["handoffRefusal"]["startupPins"], provider_ids)
        finish_phase("stoppedProvider", time.monotonic())
        require(time.monotonic() < deadline)
        mark_stage("RESULT")
        save_evidence(outdir, "result.private.json", {
            "version": 38, "status": "HANDOFF_REFUSAL_AND_STOPPED_PROVIDER_MATCHED",
            "startupTimingUs": startup_timing,
            "inputSelection": input_selection, "referencePreflight": preflight, "buyer": run,
            "publicOfferRefusal": offer_refusal, "provider": provider.report, "stoppedProvider": observed,
            "rpcFixtureObservation": rpc_observation, "providerActivationCommands": 0,
            "observerPreparationProcesses": 0, "serviceCommands": 0, "negativeProbeProcesses": 0,
            "recoveryProcesses": 0, "ledgerProbeProcesses": 1, "signalsSent": 0, "automaticRetries": 0,
            "runTimingUs": {**durations, "total": elapsed_us, "remaining": manifest["totalMs"] * 1000 - elapsed_us},
            "buyerClose": "UNKNOWN", "physicalRelease": "NOT_ESTABLISHED", "authority": "NONE",
            "differentPaymentIdentityAcceptance": "NOT_ESTABLISHED",
            "G1Acceptance": "NOT_ESTABLISHED", "G2Acceptance": "NOT_ESTABLISHED"})
        if execution_files is not None:
            mark_stage("EXECUTION_EVIDENCE")
            return outdir.finish(input_selection)
        print("API_CREDIT_LINUX_HANDOFF_REFUSAL_AND_STOPPED_PROVIDER_MATCHED")
        return

    def stopped_files():
        observed = recovery_file_identities(recovery_files)
        if execution_mode == STORE_MODE:
            # Stop before the next reader could recover or remove an
            # unregistered rollback journal or other reserved sibling.
            require(all(journal is None for _, journal in observed))
            for path in recovery_files:
                check_reserved_siblings(path, allow_journal=False)
        return observed

    if execution_mode == STORE_MODE:
        mark_stage("STOPPED_STORES")
    selected_files = stopped_files()
    require(tuple(row[:2] for row, _ in selected_files) == service_ids)
    mark_stage("LEDGER_BEFORE")
    before = ledger_stage(node, repo, outdir, probes["ledger-before"], deadline, environment, "ledger-before",
                          expected_node, manifest["sourcePins"], ledger_expectation)
    require(before["ledger"]["receiptCodesDigest"] == receipt_digest)
    finish_phase("ledgerBefore", time.monotonic())
    mark_stage("RECOVERY")
    verify_sources(repo, manifest["sourcePins"])
    require(binary_pin(node) == expected_node)
    require(stopped_files() == selected_files)
    # Only after the stopped ledger confirms the ordered buyer receipts may
    # they fill the expected result. The recovery output supplies no inputs.
    expected_history = recorded_history_reply(history_templates, receipts)
    recovery = exchange(node, repo, outdir, "recovery", history_profile, None, [],
                        [expected_history], manifest["bootstrapMs"], deadline, environment)
    require(recovery["status"] == "PROCESS_PROTOCOL_PASS" and recovery["childObservedLive"] is False
            and recovery["repliesMatched"] == 1 and recovery["commandsWritten"] == 0)
    require(stopped_files() == selected_files)
    finish_phase("recovery", time.monotonic())
    mark_stage("LEDGER_AFTER")
    after = ledger_stage(node, repo, outdir, probes["ledger-after"], deadline, environment, "ledger-after",
                         expected_node, manifest["sourcePins"], ledger_expectation)
    require(before == after and stopped_files() == selected_files)
    if execution_mode == STORE_MODE:
        outdir.check_journal(revised=True)
    matched = time.monotonic()
    require(matched < deadline)
    finish_phase("ledgerAfter", matched)
    mark_stage("RESULT")
    save_evidence(outdir, "result.private.json", {"version": 37 if retained_funding else 36, **spv_observation,
         "startupTimingUs": startup_timing,
         "recoveryResultsMatched": len(history_templates), "recoveryOutputPin": pin(expected_history),
         "buyerWaitUsage": run["waitUsage"], "providerWaitUsage": provider_usage,
         "recoveryWaitUsage": recovery["waitUsage"], "recoveryFileBytes": recovery_file_bytes(selected_files),
         "runTimingUs": {**durations, "total": elapsed_us, "remaining": manifest["totalMs"] * 1000 - elapsed_us},
         "status": "PUBLIC_OFFER_REFUSAL_PROVIDER_NEGATIVES_LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED",
         "inputSelection": input_selection, "preflight": preflight,
         "payerSetupProcesses": 1, "payerInitializedEmpty": True, "payerSetupIdentityMatched": True,
         "recoveryDatabaseCount": len(recovery_files),
         "recoveryFileIdentitiesMatched": True, "recoveryRollbackJournalMetadataMatched": True,
         "applicationProcesses": 3, "publicOfferRefusalProcesses": 1, "publicOfferRefusal": offer_refusal, "preflightProcesses": 1, "ledgerProbeProcesses": 2, "ledgerIntakePayerSpendingAndSignerObservation": after,
         "providerProcesses": 1, "journalSetupProcesses": 1, "providerActivationCommands": 1, "providerCloseBeforeLedger": True,
         "rpcFixtureProcesses": 1, "rpcFixtureAtFundingMatched": rpc.report["fundingCheckpointMatched"],
         "rpcFixtureObservation": rpc_observation,
         "observerPreparationProcesses": 1, "providerObserverPreparedBeforeActivation": True,
         "negativeProbeProcesses": 1, "serviceNegativeObservation": negative, "negativeRequests": 3,
         "providerExecutionCalls": provider.report["executionCalls"],
         "executionReceiptCodesDigest": receipt_digest, "serviceAdmissionPauseMatched": run["serviceAdmissionPauseMatched"],
         "changedOfferAcceptance": "NOT_ESTABLISHED", "differentPaymentIdentityAcceptance": "NOT_ESTABLISHED",
         "signalsSent": 0, "automaticRetries": 0, "G1Acceptance": "NOT_ESTABLISHED", "G2Acceptance": "NOT_ESTABLISHED"})
    if execution_files is not None:
        mark_stage("EXECUTION_EVIDENCE")
        closed_stores = tuple(database for database, _ in selected_files) if execution_mode == STORE_MODE else None
        return outdir.finish(input_selection, closed_stores=closed_stores)
    print("API_CREDIT_LINUX_PUBLIC_OFFER_REFUSAL_PROVIDER_NEGATIVES_LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED")


def cli():
    stage = "ARGUMENTS"

    def mark_stage(selected):
        nonlocal stage
        stage = selected

    try:
        main(mark_stage)
    except Exception as error:
        # Raw data, private paths, credentials, proofs and exception text stay private.
        if stage == "PREFLIGHT" and type(error) is PreflightRefused:
            stage = error.stage
        print(f"API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN\nstage={stage}", file=sys.stderr)
        if stage == "SPENDING_CAPACITY" and type(error) is CapacityError:
            print(f"spending-available-bytes={error.available_bytes} spending-required-bytes={error.required_bytes} "
                  f"spending-shortfall-bytes={error.shortfall_bytes}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(cli())
