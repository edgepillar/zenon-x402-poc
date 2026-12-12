"""Unexecuted native Linux harness for the existing buyer/provider CLIs.

Invoke only inside an explicitly approved owned task. There is no installer,
fixture/key generator, signal sender or automatic retry. The fixed provider
CLI, independently selected fixture bytes and an external loopback synthetic
RPC are prerequisites. A complete product verdict still needs authoritative ledger,
budget, changed-offer/payment, concurrency, interruption and physical-release evidence.
"""
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import selectors
import stat
import subprocess
import sys
import time

CAPS = {"runProfile": 262144, "commands": 2097152, "runReplies": 2097152,
        "recoveryProfile": 65536, "recoveryReply": 4096, "ledgerProfile": 65536, "signerProfile": 16384,
        "providerProfile": 262144, "providerJournalProfile": 8192, "providerActivation": 1024, "negativeProfile": 8192, "offerRefusalProfile": 8192,
        "observerPreparation": 262144}
FILES = {"runProfile": "run-profile.json", "commands": "run-commands.jsonl",
         "runReplies": "run-replies.jsonl", "recoveryProfile": "recovery-profile.json",
         "recoveryReply": "recovery-reply.jsonl", "ledgerProfile": "ledger-profile.json", "signerProfile": "signer-profile.json", "credential": "credential.bin",
         "providerProfile": "provider-profile.json", "providerJournalProfile": "provider-journal-profile.json",
         "providerActivation": "provider-activation.json", "providerTls": "provider-tls.bin", "negativeProfile": "negative-profile.json", "offerRefusalProfile": "offer-refusal-profile.json",
         "observerPreparation": "observer-preparation.json"}
SECRET_INPUT_SIZES = {"credential": (32, 32), "providerTls": (10, 131080)}
ENTRY = "src/api-credit-cli.js"
PROVIDER_ENTRY = "src/issued-provider-cli.js"
ACCEPTANCE_ENTRY = "qualification/api-credit-linux-acceptance.py"
PREFLIGHT = "qualification/api-credit-linux-acceptance-preflight.mjs"
FIXTURE_PREFLIGHT_MODE = "--check-fixture-preflight"
FIXTURE_PREFLIGHT_STAGE = "fixture-preflight"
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
FUNDING_ACK_LOSS_GATE = "qualification/funding-bound-response-loss-gate.mjs"
FUNDING_ACK_LOSS_DOWNSTREAM = "qualification/api-credit-linux-funding-loss-downstream.mjs"
FUNDING_ACK_LOSS_PROVIDER_ENTRY = "qualification/api-credit-linux-funding-loss-provider.mjs"
LOSS_RESPONSE_ADAPTER = "qualification/api-credit-linux-loss-response.mjs"
SERVICE_COMMIT_LOSS_DOWNSTREAM = "qualification/api-credit-linux-service-loss-downstream.mjs"
OBSERVER_PREPARATION = "qualification/api-credit-linux-observer-preparation.mjs"
OBSERVATION_PRODUCER = "src/service-credit-zenon-funding-observation-producer.js"
NATIVE_CATALOG_ADMISSION = {
    "src/api-credit-module-catalog.json": "src/api-credit-native-package-admission.js",
    "src/issued-provider-module-catalog.json": "src/issued-provider-native-package-admission.js",
}
CATALOG_PATHS = tuple(NATIVE_CATALOG_ADMISSION)
ADMISSION_PATHS = frozenset(NATIVE_CATALOG_ADMISSION.values())
ACCEPTANCE_SOURCE_PINS = frozenset({
    ENTRY, PROVIDER_ENTRY, ACCEPTANCE_ENTRY, "package-lock.json", PREFLIGHT, CONTRACT,
    LEDGER_CONTRACT, BUDGET_CONTRACT, SIGNER_CONTRACT,
    LEDGER_PROBE, PROVIDER_CONTRACT, NEGATIVE_CONTRACT, NEGATIVE_REPLY, NEGATIVE_PROBE, OFFER_REFUSAL_CONTRACT,
    FUNDING_ACK_LOSS_GATE, FUNDING_ACK_LOSS_DOWNSTREAM, FUNDING_ACK_LOSS_PROVIDER_ENTRY,
    LOSS_RESPONSE_ADAPTER, SERVICE_COMMIT_LOSS_DOWNSTREAM,
    OBSERVER_PREPARATION, OBSERVATION_PRODUCER, *ADMISSION_PATHS, "src/api-credit-module-source-guard.js",
    "src/api-credit-service-command.js", *CATALOG_PATHS,
})
FUNDING_SPV_ENTRY = "qualification/funding-spv-local-observer-cli.mjs"
FUNDING_SPV_SOURCE_PINS = frozenset({FUNDING_SPV_ENTRY, "src/zenon/funding-spv-local-observer.js",
                                    "src/zenon/funding-spv-commitment-expectations.js"})
FUNDING_SPV_COMMANDS = {"funding-spv-local": "--observe", "funding-spv-bundle-check": "--check-bundle"}
FUNDING_SPV_INPUT_CAP = 256 * 1024
FUNDING_SUBMIT_COMMAND = 2
FIRST_SERVICE_REPLY = 4
HANDOFF_REFUSAL_PHASE = "handoff-payment-hash-refusal"
HANDOFF_REFUSAL_MODE = "--execute-" + HANDOFF_REFUSAL_PHASE
HANDOFF_REFUSAL_STATUS = "HANDOFF_PAYMENT_HASH_REFUSAL_OBSERVED"
HANDOFF_REFUSAL_LEDGER_STAGE = "handoff-refusal-ledger"
FUNDING_ACK_LOSS_PHASE = "funding-ack-loss"
FUNDING_ACK_LOSS_MODE = "--execute-" + FUNDING_ACK_LOSS_PHASE
FUNDING_ACK_LOSS_BUYER_STATUS = "FUNDING_ACK_LOSS_BUYER_STOP_OBSERVED"
FUNDING_ACK_LOSS_STATUS = "FUNDING_ACK_LOSS_OBSERVATIONS_MATCHED"
FUNDING_ACK_LOSS_LEDGER_STAGE = "funding-ack-loss-ledger"
SERVICE_COMMIT_LOSS_PHASE = "service-commit-loss"
SERVICE_COMMIT_LOSS_BUYER_STATUS = "SERVICE_COMMIT_LOSS_BUYER_STOP_OBSERVED"
CLOSE_UNKNOWN_MARKER = b"API_CREDIT_OPERATOR_CLOSE_UNKNOWN\n"
PRE_GRANT_LEDGER_ARGUMENTS = {
    HANDOFF_REFUSAL_LEDGER_STAGE: "--handoff-refusal",
    FUNDING_ACK_LOSS_LEDGER_STAGE: "--funding-ack-loss",
}
EXECUTION_RECEIPT_TEMPLATE = b"sha256:" + b"0" * 64
BASE_INPUT = ("runProfile", "commands", "runReplies", "recoveryProfile", "recoveryReply", "ledgerProfile", "signerProfile")
PROVIDER_INPUT = BASE_INPUT + ("providerProfile", "providerJournalProfile", "providerActivation")
NEGATIVE_INPUT = PROVIDER_INPUT + ("negativeProfile",)


def canonical_line(value):
    return (json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")) + "\n").encode()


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
        "closeCommand": canonical_line(dict(version=1, id="acceptance-close", operation="CLOSE", argument=None)),
        "closeReply": reply("acceptance-close", "CLOSE", dict(status="CLOSED")),
    }


def offer_refusal_plan(data):
    # Same preselected purchase, with exactly one explicit offer-version drift.
    # The JS preflight binds these bytes and requires the actual decoder refusal.
    run = json.loads(data["runProfile"]); purchase = json.loads(run["purchaseExpectationJson"])
    selected = json.loads(data["offerRefusalProfile"])
    purchase["offer"]["offerVersion"] = selected["offerVersion"]
    run["purchaseExpectationJson"] = canonical_line(purchase).decode()[:-1]
    return canonical_line(run)[:-1]


def handoff_refusal_plan(commands, expected, selected):
    handoff = json.loads(commands[3])
    require(handoff["operation"] == "handoff")
    binding = handoff["input"]["originalPayment"]["expectedPins"]["binding"]
    payment_hash = binding["paymentHash"]
    require(type(payment_hash) is str and re.fullmatch(r"[a-f0-9]{64}", payment_hash) is not None)
    binding["paymentHash"] = ("1" if payment_hash[0] == "0" else "0") + payment_hash[1:]
    command = canonical_line(handoff)
    reply = canonical_line(dict(version=1, id=handoff["id"], operation="handoff", outcome="INPUT_REFUSED",
        result=dict(reason="PAYMENT_HASH_MISMATCH", authority="NONE", serviceDelivery="NOT_ESTABLISHED")))
    require(selected == {"command": pin(command), "reply": pin(reply)})
    return [*commands[:3], command], [*expected[:3], reply]


def funding_ack_loss_provider_profile(data, original_payment, preflight):
    digest = preflight["fundingAckLossProviderSelectionDigest"]
    require(type(digest) is str and re.fullmatch(r"[a-f0-9]{64}", digest) is not None)
    selected_pin = preflight["fundingAckLossCutpointPin"]
    require_funding_ack_loss_cutpoint_pin(selected_pin)
    selection = dict(providerProfile=data["providerProfile"].decode("utf-8"), originalPayment=original_payment,
                     providerSelectionDigest=digest, cutpointPin=selected_pin)
    profile = canonical_line(selection)[:-1]
    require(len(profile) <= CAPS["providerProfile"])
    return profile


def funding_ack_loss_plan(commands, expected, selected):
    prefix = commands[:3]
    require(len(prefix) == 3 and len(expected) >= 2)
    prepare, commit, submit = [json.loads(command) for command in prefix]
    require([command.get("operation") for command in (prepare, commit, submit)]
            == ["prepare", "commit", "submitFunding"])
    replies = expected[:2]
    require(funding_ack_loss_transcript_pins(prefix, replies) == selected)
    return prefix, replies


def funding_ack_loss_transcript_pins(commands, replies):
    return loss_transcript_pins(commands, replies, FUNDING_SUBMIT_COMMAND)


def service_commit_loss_plan(commands, expected, selected):
    prefix = commands[:5]
    require(len(prefix) == 5 and len(expected) >= 4)
    require([json.loads(command)["operation"] for command in prefix]
            == ["prepare", "commit", "submitFunding", "handoff", "submitService"])
    replies = expected[:4]
    require(loss_transcript_pins(prefix, replies, FIRST_SERVICE_REPLY) == selected)
    return prefix, replies


def loss_transcript_pins(commands, replies, submit_index):
    return dict(commands=pin(b"".join(commands)), submitCommand=pin(commands[submit_index]),
                replies=pin(b"".join(replies)), marker=pin(CLOSE_UNKNOWN_MARKER))


def require(condition):
    if not condition:
        raise ValueError("API_CREDIT_LINUX_ACCEPTANCE_REFUSED")


def identity(s):
    return (s.st_dev, s.st_ino, s.st_uid, s.st_mode, s.st_size, s.st_mtime_ns)


def private_recovery_identity(status, uid):
    require(stat.S_ISREG(status.st_mode) and stat.S_IMODE(status.st_mode) == 0o600
            and status.st_uid == uid and status.st_nlink == 1)
    return (*identity(status), status.st_ctime_ns)


def recovery_databases(data):
    recovery = json.loads(data["recoveryProfile"])
    signer = json.loads(data["signerProfile"])
    provider = json.loads(data["providerProfile"])
    return {
        "payer": Path(recovery["payerOptions"]["databasePath"]),
        "serviceLedger": Path(recovery["backendOptions"]["databasePath"]),
        "spendingAndSigner": Path(signer["spendingFile"]["storageProfile"]["databasePath"]),
        "providerIntake": Path(provider["intakeStore"]["databasePath"]),
    }


def recovery_file_identities(paths):
    identities = []
    uid = os.getuid()
    for path in paths:
        require(path.is_absolute())
        for ancestor in reversed(path.parents):
            require(stat.S_ISDIR(ancestor.lstat().st_mode))
        database = private_recovery_identity(path.lstat(), uid)
        try:
            journal_status = path.with_name(path.name + "-journal").lstat()
        except FileNotFoundError:
            journal = None
        else:
            journal = private_recovery_identity(journal_status, uid)
            require(journal[0] == database[0])
        # All selected stores use the DELETE journal profile.
        for suffix in ("-wal", "-shm"):
            try:
                path.with_name(path.name + suffix).lstat()
            except FileNotFoundError:
                continue
            require(False)
        identities.append((database, journal))
    existing = [value for pair in identities for value in pair if value is not None]
    require(len({value[:2] for value in existing}) == len(existing))
    return tuple(identities)


def checked_file_stat(path, cap, private):
    require(path.is_absolute())
    for parent in reversed(path.parents):
        require(stat.S_ISDIR(parent.lstat().st_mode))
    s = path.lstat()
    require(stat.S_ISREG(s.st_mode) and s.st_nlink == 1 and s.st_uid == os.getuid() and s.st_size <= cap)
    if private:
        require(s.st_mode & 0o077 == 0)
    return s


def checked(path, cap, private=False):
    path = Path(path)
    s = checked_file_stat(path, cap, private)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as stream:
        require(identity(os.fstat(stream.fileno())) == identity(s))
        data = stream.read(cap + 1)
        require(len(data) == s.st_size and identity(os.fstat(stream.fileno())) == identity(s))
    require(identity(path.lstat()) == identity(s))
    return data


def pin(data):
    return {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def binary_pin(path):
    # Do not materialize the complete runtime binary or create another copy.
    for parent in (path, *path.parents):
        require(not stat.S_ISLNK(parent.lstat().st_mode))
    s = path.lstat()
    require(path.is_absolute() and stat.S_ISREG(s.st_mode) and s.st_uid == os.getuid()
            and s.st_nlink == 1 and s.st_size <= 268435456)
    digest = hashlib.sha256(); size = 0
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as stream:
        require(identity(os.fstat(stream.fileno())) == identity(s))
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


def catalog_source_pins(catalogs):
    pins = {}
    for catalog in catalogs.values():
        require(catalog["version"] == 1 and type(catalog["rows"]) is list and len(catalog["rows"]) <= 1024)
        for row in catalog["rows"]:
            name = row["path"]
            require(type(name) is str and re.fullmatch(r"[A-Za-z0-9_@.+/-]{1,512}", name) is not None
                    and all(part not in ("", ".", "..") for part in name.split("/")))
            expected = {key: row[key] for key in ("bytes", "sha256")}
            require(pins.setdefault(name, expected) == expected)
    return pins


def unlisted_catalog_package_scopes(catalogs):
    missing = set()
    for catalog in catalogs.values():
        files = {row["path"] for row in catalog["rows"]}
        scopes = {str(parent / "package.json") for name in files for parent in PurePosixPath(name).parents}
        # Each runtime admits its own catalog. A scope listed by the other
        # runtime cannot satisfy this runtime's preflight.
        missing.update(scopes - files)
    return sorted(missing)


def verify_native_catalog_bindings(pins, admissions):
    # Both native entry points compare their fixed declarations before hooks
    # or packages load. Inspect those declarations without importing the modules.
    for catalog, admission in NATIVE_CATALOG_ADMISSION.items():
        source = admissions[admission]
        catalog_pin = pins[catalog]
        path = re.findall(rb"^const CATALOG = '([^'\r\n]+)';\r?$", source, re.MULTILINE)
        size = re.findall(rb"^const CATALOG_BYTES = ([0-9]+);[^\r\n]*\r?$", source, re.MULTILINE)
        digest = re.findall(rb"^const CATALOG_SHA256 = '([0-9a-f]{64})';\r?$", source, re.MULTILINE)
        require(path == [catalog.encode("ascii")] and size == [str(catalog_pin["bytes"]).encode("ascii")]
                and digest == [catalog_pin["sha256"].encode("ascii")])


def verify_sources(repo, rows, extra_sources=(), *, check_packages=True):
    require(type(rows) is list and 3 <= len(rows) <= 1024)
    catalogs = {}
    admissions = {}
    pins = {}
    for row in rows:
        require(type(row) is dict and set(row) == {"path", "bytes", "sha256"})
        name = row["path"]
        require(type(name) is str and name not in pins and "\\" not in name)
        parts = name.split("/")
        require(all(part not in ("", ".", "..") for part in parts) and not Path(name).is_absolute())
        cap = 262144 if name in CATALOG_PATHS else 2097152
        require(type(row["bytes"]) is int and 0 <= row["bytes"] <= cap
                and type(row["sha256"]) is str and re.fullmatch(r"[a-f0-9]{64}", row["sha256"]) is not None)
        pins[name] = {"bytes": row["bytes"], "sha256": row["sha256"]}
        if not check_packages and name.startswith("node_modules/"):
            continue
        data = checked(repo / name, cap)
        require(pin(data) == pins[name])
        if name in CATALOG_PATHS:
            catalogs[name] = json.loads(data)
        elif name in ADMISSION_PATHS:
            admissions[name] = data
    require(ACCEPTANCE_SOURCE_PINS.union(extra_sources).issubset(pins))
    require(all(pins.get(name) == expected for name, expected in catalog_source_pins(catalogs).items()))
    verify_native_catalog_bindings(pins, admissions)
    for scope in unlisted_catalog_package_scopes(catalogs):
        if not check_packages and scope.startswith("node_modules/"):
            continue
        try:
            (repo / scope).lstat()
        except FileNotFoundError:
            continue
        require(False)


def git_bytes(repo, args, input_bytes=b""):
    command = ["git", "--no-replace-objects", "--literal-pathspecs", *args]
    return subprocess.run(command, cwd=repo, env={**os.environ, "GIT_NO_LAZY_FETCH": "1"},
                          input=input_bytes, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          check=True, timeout=30).stdout


def committed_sources(repo, revision, paths):
    require(0 < len(paths) <= 1024)
    listing = git_bytes(repo, ["ls-tree", "-r", "-l", "-z", "--full-tree", revision, "--", *sorted(paths)])
    require(listing.endswith(b"\0") and len(listing) <= 1024 * 640)
    objects = {}
    total = 0
    for entry in listing[:-1].split(b"\0"):
        match = re.fullmatch(rb"100(?:644|755) blob ([0-9a-f]{40}) +([0-9]+)\t(.+)", entry)
        require(match is not None)
        oid, size_text, path_bytes = match.groups()
        path, size = path_bytes.decode("ascii"), int(size_text)
        cap = 262144 if path in CATALOG_PATHS else 2097152
        total += size
        require(path in paths and path not in objects and size <= cap and total <= 16777216)
        objects[path] = (oid, size_text, size)
    require(objects.keys() == paths)
    response = git_bytes(repo, ["cat-file", "--batch"], b"".join(oid + b"\n" for oid, _, _ in objects.values()))
    require(len(response) <= total + 80 * len(objects))
    pins = {}
    catalogs = {}
    admissions = {}
    offset = 0
    for path, (oid, size_text, size) in objects.items():
        header = oid + b" blob " + size_text + b"\n"
        start = offset + len(header)
        end = start + size
        require(response.startswith(header, offset) and response[end:end + 1] == b"\n")
        data = response[start:end]
        pins[path] = pin(data)
        if path in CATALOG_PATHS:
            catalogs[path] = json.loads(data)
        elif path in ADMISSION_PATHS:
            admissions[path] = data
        offset = end + 1
    require(offset == len(response))
    return pins, catalogs, admissions


def emit_source_pins(repo, manifest_version, revision):
    require(manifest_version in ("9", "10") and re.fullmatch(r"[0-9a-f]{40}", revision) is not None)
    require(git_bytes(repo, ["rev-parse", "--verify", "--end-of-options", revision + "^{commit}"])
            == revision.encode("ascii") + b"\n")
    first_pins, catalogs, _ = committed_sources(repo, revision, set(CATALOG_PATHS))
    selected = catalog_source_pins(catalogs)
    for expected in selected.values():
        require(type(expected["bytes"]) is int and 0 <= expected["bytes"] <= 1048576
                and type(expected["sha256"]) is str and re.fullmatch(r"[a-f0-9]{64}", expected["sha256"]) is not None)
    scopes = unlisted_catalog_package_scopes(catalogs)
    require(set(scopes).isdisjoint(selected))
    tracked = ACCEPTANCE_SOURCE_PINS.union(name for name in selected if not name.startswith("node_modules/"))
    if manifest_version == "10":
        tracked = tracked.union(FUNDING_SPV_SOURCE_PINS)
    require(len(tracked.union(selected)) <= 1024)
    pins, _, admissions = committed_sources(repo, revision, tracked)
    require(all(pins[path] == first_pins[path] for path in CATALOG_PATHS))
    verify_native_catalog_bindings(pins, admissions)
    for start in range(0, len(scopes), 128):
        # Keep the argument vector bounded even for deeply nested catalogs.
        require(git_bytes(repo, ["ls-tree", "-z", "--full-tree", revision, "--", *scopes[start:start + 128]]) == b"")
    for name, expected in selected.items():
        if name.startswith("node_modules/"):
            pins[name] = expected
        else:
            require(pins[name] == expected)
    return [{"path": path, **pins[path]} for path in sorted(pins)]



def fixture_paths(scratch, data):
    # A future approved synthetic fixture may only select databases inside
    # this task's own scratch, never an existing operator/user data directory.
    run = json.loads(data["runProfile"]); recovery = json.loads(data["recoveryProfile"])
    payer = run["configuration"]["storeOptions"]
    spending = run["spendingFile"]
    paths = [payer[k] for k in ("databasePath", "allowedRoot")]
    paths += [spending["storageProfile"]["databasePath"], spending["allowedRoot"]]
    paths += [recovery["payerOptions"][k] for k in ("databasePath", "allowedRoot")]
    paths += [recovery["backendOptions"]["databasePath"]]
    signer = json.loads(data["signerProfile"])["spendingFile"]
    paths += [signer["storageProfile"]["databasePath"], signer["allowedRoot"]]
    provider = json.loads(data["providerProfile"])
    for store in (provider["serviceStore"], provider["intakeStore"]):
        paths += [store["databasePath"], store["allowedRoot"]]
    paths += [provider["funding"]["observerRoot"], provider["journal"]["directory"], provider["journal"]["allowedRoot"]]
    for text in paths:
        path = Path(text)
        require(path.is_absolute() and path != scratch and scratch in path.parents
                and ".." not in path.parts and str(path) == text)
        for ancestor in reversed((path, *path.parents)):
            try:
                status = ancestor.lstat()
            except FileNotFoundError:
                break
            require(not stat.S_ISLNK(status.st_mode))

    def private_directory(directory, permission_mask=0o7777):
        status = directory.lstat()
        require(stat.S_ISDIR(status.st_mode) and (status.st_mode & permission_mask) == 0o700 and status.st_uid == os.getuid())
        return status

    databases = [Path(payer["databasePath"]), Path(spending["storageProfile"]["databasePath"]),
                 Path(provider["serviceStore"]["databasePath"]), Path(provider["intakeStore"]["databasePath"])]
    payer_root, spending_root, service_root, intake_root = (
        Path(store["allowedRoot"]) for store in (payer, spending, provider["serviceStore"], provider["intakeStore"])
    )
    require(databases[0].parent == payer_root and databases[1].parent == spending_root and databases[3].parent == intake_root)
    require(service_root in databases[2].parents)
    private_directory(payer_root)
    spending_status = private_directory(spending_root, permission_mask=0o777)
    private_directory(intake_root)
    for directory in databases[2].parents:
        private_directory(directory)
        if directory == service_root:
            break

    journal = Path(provider["journal"]["directory"])
    journal_root = Path(provider["journal"]["allowedRoot"])
    require(journal.parent == journal_root)
    journal_status = private_directory(journal_root)
    observer_root = Path(provider["funding"]["observerRoot"])
    private_directory(observer_root)
    require(observer_root != spending_root)
    require(next(observer_root.iterdir(), None) is None and next(spending_root.iterdir(), None) is None)
    require(all(spending_root not in path.parents for path in (databases[0], databases[2], databases[3], journal)))

    # No fresh SQLite role may use another role's database or sidecar path.
    sidecars = {path.with_name(path.name + suffix) for path in databases for suffix in ("-journal", "-wal", "-shm")}
    fresh_paths = {*databases, journal}
    require(len(fresh_paths) == 5 and fresh_paths.isdisjoint(sidecars))
    for path in fresh_paths | sidecars:
        try:
            path.lstat()
        except FileNotFoundError:
            continue
        require(False)

    if sys.platform == "linux":
        journal_expected = json.loads(data["providerJournalProfile"])["expectedDevice"]
        require(str(spending_status.st_dev) == spending["filePolicy"]["expectedDevice"]
                and str(journal_status.st_dev) == journal_expected)


def bounded_stage(node, repo, outdir, payload, deadline, environment, stage, peer=None):
    # Popen.communicate/run timeout helpers are deliberately avoided: run's
    # timeout can kill the child, and communicate accumulates complete output.
    spv_command = FUNDING_SPV_COMMANDS.get(stage)
    preflight = stage in ("preflight", FIXTURE_PREFLIGHT_STAGE)
    require(spv_command is not None or preflight or stage in PRE_GRANT_LEDGER_ARGUMENTS
            or stage in ("ledger-before", "ledger-after", "service-negatives", "observer-preparation"))
    require((peer is not None) == (stage in ("service-negatives", "observer-preparation")))
    require(time.monotonic() < deadline)
    strict_stderr = preflight or spv_command is not None
    if not strict_stderr:
        remaining = int((deadline - time.monotonic()) * 1000)
        require(1 <= remaining <= 120000)
        payload = json.dumps({"version": 1, "maximumOpenMs": remaining, "selection": json.loads(payload)},
                             ensure_ascii=True, separators=(",", ":")).encode()
    if spv_command is not None:
        arguments = [str(node)]
        if spv_command == "--check-bundle":
            arguments.append("--no-experimental-sqlite")
        arguments.extend((FUNDING_SPV_ENTRY, spv_command))
    elif preflight:
        arguments = ([str(node), "--no-experimental-sqlite", PREFLIGHT, FIXTURE_PREFLIGHT_MODE]
                     if stage == FIXTURE_PREFLIGHT_STAGE else [str(node), PREFLIGHT])
    else:
        entry = {"service-negatives": NEGATIVE_PROBE, "observer-preparation": OBSERVER_PREPARATION}.get(stage, LEDGER_PROBE)
        arguments = [str(node), entry]
        if stage in PRE_GRANT_LEDGER_ARGUMENTS:
            arguments.append(PRE_GRANT_LEDGER_ARGUMENTS[stage])
    require(time.monotonic() < deadline)
    report = dict(status="UNKNOWN", pid=None, signalsSent=0, childExit=None, childObservedLive=None,
                  launchEntered=False, launchReturned=False, inputPipeClosedEarly=False, outputEOF=False)
    child = None
    offset = 0
    sizes = {"stdout": 0, "stderr": 0}
    # Reserve all evidence files before acquiring a process.
    report_file = fresh_file(outdir / (stage + ".process.private.json"))
    try:
        with ExitStack() as owned:
            out = owned.enter_context(fresh_file(outdir / (stage + ".stdout.private.json")))
            err = owned.enter_context(fresh_file(outdir / (stage + ".stderr.private.bin")))
            selector = selectors.DefaultSelector()
            owned.callback(selector.close)
            if peer is not None:
                peer.require_running()
            require(time.monotonic() < deadline)
            report["launchEntered"] = True
            child = subprocess.Popen(arguments, cwd=repo, env=environment,
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                     close_fds=True, shell=False)
            report.update(pid=child.pid, launchReturned=True)
            pipes = (child.stdin, child.stdout, child.stderr)
            for stream in pipes:
                owned.callback(stream.close)
            stdout_cap = 1024 if spv_command is not None else (8192 if preflight else 4096)
            stderr_cap = 128 if strict_stderr else 65536
            streams = {child.stdout.fileno(): (out, "stdout", stdout_cap), child.stderr.fileno(): (err, "stderr", stderr_cap)}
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
            report["outputEOF"] = True
            remaining = deadline - time.monotonic()
            require(remaining > 0)
            child_exit = child.wait(timeout=remaining)
            report.update(childExit=child_exit, childObservedLive=False)
            require(time.monotonic() < deadline and offset == len(payload)
                    and not report["inputPipeClosedEarly"] and child_exit == 0)
            require(not strict_stderr or sizes["stderr"] == 0)
            if peer is not None: peer.require_running()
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


def ledger_stage(node, repo, outdir, payload, deadline, environment, stage, expected_node, source_pins, expectation):
    verify_sources(repo, source_pins); require(binary_pin(node) == expected_node)
    bounded_stage(node, repo, outdir, payload, deadline, environment, stage)
    return validate_ledger_observation(checked(outdir / (stage + ".stdout.private.json"), 4096, True), expectation)


def pre_grant_ledger_stage(node, repo, outdir, data, deadline, environment, expected_node, source_pins, expectation, stage,
                          *, cutpoint_receipt=None, buyer_report=None, provider_report=None):
    require(stage in PRE_GRANT_LEDGER_ARGUMENTS)
    acknowledgement_lost = stage == FUNDING_ACK_LOSS_LEDGER_STAGE
    if acknowledgement_lost:
        bound_row_digest = validate_funding_ack_loss_cutpoint(cutpoint_receipt, expectation.get("cutpointPin"))
        validate_funding_ack_loss_processes(buyer_report, provider_report, expectation.get("transcriptPins"))
        require(provider_report.get("fundingAckLossReceiptPin") == pin(canonical_line(cutpoint_receipt)))
    else:
        require(cutpoint_receipt is None and buyer_report is None and provider_report is None)
    provider_profile = data["providerProfile"]
    paths = tuple(recovery_databases(data).values())
    verify_sources(repo, source_pins)
    require(binary_pin(node) == expected_node)
    before = recovery_file_identities(paths)
    payload = canonical_line({name: data[name].decode("utf-8") for name in PROVIDER_INPUT})
    bounded_stage(node, repo, outdir, payload, deadline, environment, stage)
    raw = checked(outdir / (stage + ".stdout.private.json"), 4096, True)
    observed = json.loads(raw)
    sections = {"version", "ledger", "providerIntake", "payerFunding", "snapshotAtomicAcrossStores"}
    if acknowledgement_lost:
        sections.update(("spending", "signer"))
    require(type(observed) is dict and canonical_line(observed) == raw
            and set(observed) == sections
            and type(observed["version"]) is int and observed["version"] == (4 if acknowledgement_lost else 2)
            and observed["snapshotAtomicAcrossStores"] is False)
    ledger_status = ("FUNDING_ACK_LOSS_PROVIDER_LEDGER_MATCHED" if acknowledgement_lost
                     else "HANDOFF_REFUSAL_PROVIDER_LEDGER_MATCHED")
    expected = dict(version=1, status=ledger_status, profilePin=pin(provider_profile),
                    revision=2, offers=1, grants=0, requests=0, executions=0, atomicSnapshot=True,
                    storeCloseReturned=True, authority="NONE", physicalRelease="NOT_ESTABLISHED")
    ledger = observed["ledger"]
    require(type(ledger) is dict)
    for name in ("ledgerDigest", "executionDigest"):
        value = ledger.get(name)
        require(type(value) is str and re.fullmatch(r"[a-f0-9]{64}", value) is not None)
        expected[name] = value
    require(canonical_line(expected) == canonical_line(ledger))
    validate_intake_observation(observed["providerIntake"], expectation, stopped_before_grant=True)
    payer = observed["payerFunding"]
    payer_status = ("FUNDING_ACK_LOSS_PAYER_ORIGINAL_MATCHED" if acknowledgement_lost
                    else "HANDOFF_REFUSAL_PAYER_FUNDING_MATCHED")
    expected_payer = dict(status=payer_status, localStatus="OUTCOME_UNKNOWN" if acknowledgement_lost else "BOUND", revision=3,
                          paymentHash=expectation["transactionHash"], fundingCheckpointSha256=expectation["fundingCheckpointSha256"],
                          serviceRecordsAbsent=True, ambiguityLatched=acknowledgement_lost, storeCloseObserved=True, authority="NONE")
    require(canonical_line(expected_payer) == canonical_line(payer))
    if acknowledgement_lost:
        require(observed["providerIntake"]["boundRowDigest"] == bound_row_digest)
        purchase = json.loads(json.loads(data["runProfile"])["purchaseExpectationJson"])
        validate_funding_ack_loss_spending(observed["spending"], expectation, purchase["terms"]["requirement"]["amount"])
        signer = observed["signer"]
        require(type(signer) is dict and set(signer) == {"signerAcceptanceVersion", "status", "historyDigest",
                "grantQueryRecordSha256", "existingFileProfile", "sharedExistingFileOwner", "storeCloseReturned",
                "agePolicyCheckedByOwner", "authority", "mayStartPayment", "maySignPayment", "mayDispatchFunding",
                "mayDispatchService", "automaticRetry", "signatureValidation", "physicalRelease", "signerResponseLoss"}
                and type(signer["signerAcceptanceVersion"]) is int and signer["signerAcceptanceVersion"] == 1)
        validate_signer_history_observation(signer)
    require(recovery_file_identities(paths) == before and time.monotonic() < deadline)
    return observed


def validate_funding_ack_loss_processes(buyer, provider, transcript_pins):
    require(type(buyer) is dict and type(provider) is dict and type(transcript_pins) is dict
            and set(transcript_pins) == {"commands", "submitCommand", "replies", "marker"}
            and transcript_pins["marker"] == pin(CLOSE_UNKNOWN_MARKER))
    for frame in transcript_pins.values():
        require(type(frame) is dict and set(frame) == {"bytes", "sha256"}
                and type(frame["bytes"]) is int and 0 < frame["bytes"] <= 2097152
                and type(frame["sha256"]) is str and re.fullmatch(r"[a-f0-9]{64}", frame["sha256"]) is not None)
    expected_buyer = dict(phase=FUNDING_ACK_LOSS_PHASE, status=FUNDING_ACK_LOSS_BUYER_STATUS, childExit=4,
                          childObservedLive=False, commandsWritten=3, repliesMatched=2, signalsSent=0,
                          retries=0, launchEntered=True, launchReturned=True, outputEOF=True, stdoutBytes=0,
                          fundingWindowRefused=False, fundingBudgetRefused=False,
                          fundingSubmitBytesWritten=transcript_pins["submitCommand"]["bytes"],
                          fundingAckLossTranscriptPins=transcript_pins)
    require(canonical_line({name: buyer.get(name) for name in expected_buyer}) == canonical_line(expected_buyer)
            and buyer.get("providerActivationMatchedBeforeHandoff", False) is False)
    expected_provider = dict(status="PROVIDER_PROCESS_PROTOCOL_PASS", startupMatched=True, activationEntered=False,
                             closeEntered=True, closeMatched=True, commandsWritten=1, repliesMatched=2, signalsSent=0,
                             launchEntered=True, launchReturned=True, outputEOF=True, childExit=0, childObservedLive=False)
    require(canonical_line({name: provider.get(name) for name in expected_provider}) == canonical_line(expected_provider)
            and provider.get("activationMatched", False) is False and buyer.get("pid") != provider.get("pid")
            and all(type(report.get("pid")) is int and report["pid"] > 0 for report in (buyer, provider)))


def require_funding_ack_loss_cutpoint_pin(selected_pin):
    require(type(selected_pin) is dict and set(selected_pin) == {"bytes", "sha256"}
            and type(selected_pin["bytes"]) is int and 0 < selected_pin["bytes"] <= 8192
            and type(selected_pin["sha256"]) is str and re.fullmatch(r"[a-f0-9]{64}", selected_pin["sha256"]) is not None)


def validate_funding_ack_loss_cutpoint(receipt, selected_pin):
    require_funding_ack_loss_cutpoint_pin(selected_pin)
    require(type(receipt) is dict)
    bound_digest = receipt.get("boundRowDigest")
    require(type(bound_digest) is str and re.fullmatch(r"sha256:[a-f0-9]{64}", bound_digest) is not None)
    expected = dict(version=1, status="BOUND_STOP_REQUESTED", cutpointPin=selected_pin, boundRowDigest=bound_digest,
                    authority="NONE", nativeDeliveryLoss="NOT_ESTABLISHED", physicalResourceRelease="NOT_QUALIFIED")
    require(canonical_line(expected) == canonical_line(receipt))
    return bound_digest


def validate_intake_observation(intake, expectation, *, stopped_before_grant=False):
    require(type(intake) is dict and set(intake) == {"status", "originals", "transactionHash", "boundRowDigest",
            "officialRecordSha256", "officialPhase", "purchaseRequirementsSha256", "paymentPayloadSha256",
            "atomicSnapshot", "storeCloseReturned", "authority"})
    accepted_phases = ("SETTLED", "PENDING") if stopped_before_grant else ("SETTLED",)
    require(intake["status"] == "PROVIDER_ORIGINAL_INTAKE_MATCHED" and type(intake["originals"]) is int
            and intake["originals"] == 1 and intake["officialPhase"] in accepted_phases
            and intake["transactionHash"] == expectation["transactionHash"]
            and intake["purchaseRequirementsSha256"] == expectation["purchaseRequirementsSha256"]
            and intake["paymentPayloadSha256"] == expectation["paymentPayloadSha256"]
            and intake["atomicSnapshot"] is True and intake["storeCloseReturned"] is True
            and intake["authority"] == "NONE"
            and type(intake["boundRowDigest"]) is str and re.fullmatch(r"sha256:[a-f0-9]{64}", intake["boundRowDigest"])
            and type(intake["officialRecordSha256"]) is str and re.fullmatch(r"[a-f0-9]{64}", intake["officialRecordSha256"]))


def validate_funding_ack_loss_spending(spending, expectation, amount):
    require(type(spending) is dict and type(amount) is str and re.fullmatch(r"[1-9][0-9]{0,76}", amount) is not None)
    digest = spending.get("spendingDigest")
    day = spending.get("observationDay")
    require(type(digest) is str and re.fullmatch(r"[a-f0-9]{64}", digest) is not None
            and type(day) is int and 0 <= day <= 2147483647)
    expected = dict(spendingAcceptanceVersion=1, status="FUNDING_ACK_LOSS_SPENDING_MATCHED",
                    selectionDigest=expectation["selectionDigest"], budgetSelectionDigest=expectation["budgetSelectionDigest"],
                    spendingDigest=digest, revision=2, records=1, spent=0, unresolved=1, totalExposure=amount,
                    dailyExposure=amount, observationDay=day, daySource="RECORDED_HISTORY_ONLY", authority="NONE",
                    mayPrepareFunding=False, mayDispatchService=False, atomicSnapshot=False,
                    physicalRelease="NOT_ESTABLISHED", G1Acceptance="NOT_ESTABLISHED",
                    G2Acceptance="NOT_ESTABLISHED", storeCloseReturned=True)
    require(canonical_line(expected) == canonical_line(spending))


def validate_signer_history_observation(signer):
    for key in ("historyDigest", "grantQueryRecordSha256"):
        require(type(signer.get(key)) is str and re.fullmatch(r"[a-f0-9]{64}", signer[key]) is not None)
    require(signer["status"] == "SIGNED_HISTORY_OBSERVATION_MATCHED" and signer["sharedExistingFileOwner"] is True
            and signer["storeCloseReturned"] is True and signer["existingFileProfile"] == "GRANT_RECOVERY_V1"
            and signer["agePolicyCheckedByOwner"] is True and signer["authority"] == "NONE"
            and signer["mayStartPayment"] is False and signer["automaticRetry"] is False
            and signer["maySignPayment"] is False and signer["mayDispatchFunding"] is False
            and signer["mayDispatchService"] is False and signer["physicalRelease"] == "NOT_ESTABLISHED"
            and signer["signatureValidation"] == "NOT_PERFORMED" and signer["signerResponseLoss"] == "NOT_ESTABLISHED")


def validate_ledger_observation(raw, expectation):
    observed = json.loads(raw)
    require(type(observed) is dict and canonical_line(observed) == raw)
    selection_digest = expectation["selectionDigest"]
    total_units = expectation["totalUnits"]
    require(observed["version"] == 7 and observed["status"] == "LEDGER_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED"
            and observed["selectionDigest"] == selection_digest and observed["snapshotAtomicAcrossStores"] is False
            and observed["authority"] == "NONE"
            and observed.get("G1Acceptance") == observed.get("G2Acceptance") == "NOT_ESTABLISHED")
    ledger, payer, spending, signer = (observed[name] for name in ("ledger", "payerHistory", "spending", "signer"))
    validate_intake_observation(observed.get("providerIntake"), expectation)
    for section, fields in ((ledger, ("ledgerDigest", "executionDigest", "receiptCodesDigest")),
                            (spending, ("spendingDigest",))):
        require(all(type(section.get(key)) is str and re.fullmatch(r"[a-f0-9]{64}", section[key]) for key in fields))
    require(ledger["status"] == "LEDGER_OBSERVATION_MATCHED" and ledger["storeCloseReturned"] is True
            and ledger["authority"] == "NONE" and ledger["grants"] == 1
            and ledger["requests"] == ledger["successfulExecutions"] == 100
            and type(ledger.get("revision")) is int and ledger["revision"] > 0
            and all(type(ledger.get(key)) is int for key in ("totalUnits", "availableUnits", "consumedUnits", "heldUnits"))
            and ledger["totalUnits"] == total_units and ledger["availableUnits"] == total_units - 100
            and ledger["consumedUnits"] == 100 and ledger["heldUnits"] == 0
            and ledger.get("mayDispatchService") is False
            and ledger["physicalRelease"] == "NOT_ESTABLISHED" and ledger["atomicSnapshot"] is True)
    require(payer["status"] == "PAYER_REQUEST_HISTORY_MATCHED" and payer["requests"] == ledger["requests"]
            and payer["storeCloseReturned"] is True and payer["authority"] == "NONE"
            and type(payer["ownerEpoch"]) is int and 1 <= payer["ownerEpoch"] <= 9007199254740991
            and payer["fundingCheckpointSha256"] == expectation["fundingCheckpointSha256"]
            and re.fullmatch(r"sha256:[a-f0-9]{64}", payer["historyDigest"]) is not None)
    require(spending["status"] == "SPENDING_OBSERVATION_MATCHED" and spending["selectionDigest"] == selection_digest
            and spending["budgetSelectionDigest"] == expectation["budgetSelectionDigest"]
            and spending["storeCloseReturned"] is True and spending["authority"] == "NONE"
            and spending["records"] == spending["spent"] == 1 and spending["unresolved"] == 0
            and type(spending.get("revision")) is int and spending["revision"] >= 2
            and spending["physicalRelease"] == "NOT_ESTABLISHED" and spending["atomicSnapshot"] is False
            and spending["daySource"] == "RECORDED_HISTORY_ONLY" and spending["mayPrepareFunding"] is False
            and spending["mayDispatchService"] is False)
    validate_signer_history_observation(signer)
    return observed


class ProviderProcess:
    """One fixed provider child, selected frames and bounded parent endpoints.

    This source has not run. A response loss cannot select another operation,
    opener or stop attempt. dispose() closes only known parent endpoints; the
    actual child exit/live observation is retained for the outer task owner.
    """
    def __init__(self, node, repo, outdir, plan, bootstrap_ms, deadline, environment, *, funding_loss_pin=None):
        self.node, self.repo, self.outdir, self.plan = node, repo, outdir, plan
        self.bootstrap_ms, self.deadline, self.environment = bootstrap_ms, deadline, environment
        self.child = None; self.fds = set(); self.readers = {}; self.writers = {}; self.logs = []
        self.waiting = None; self.buffer = bytearray(); self.errors = bytearray(); self.control_fd = None
        self.report_file = None
        self.funding_loss_pin = funding_loss_pin
        self.funding_loss_stdout = bytearray()
        self.funding_loss_receipt = None
        self.report = dict(status="UNKNOWN", pid=None, repliesMatched=0, commandsWritten=0,
                           signalsSent=0, activationEntered=False, closeEntered=False, childExit=None,
                           launchEntered=False, launchReturned=False, childObservedLive=None)

    def start(self, profile, tls):
        require(self.report_file is None and self.child is None and self.waiting is None and time.monotonic() < self.deadline)
        self.report_file = fresh_file(self.outdir / "provider.process.private.json")
        stdout_cap = 8192 if self.funding_loss_pin is not None else 0
        for label, cap in (("output", sum(len(self.plan[k]) for k in ("startupReply", "activationReply", "closeReply"))),
                           ("stdout", stdout_cap), ("stderr", 65536)):
            stream = fresh_file(self.outdir / ("provider." + label + ".private.bin")); self.logs.append(stream)
            self.readers[label] = dict(stream=stream, cap=cap, size=0, fd=None)
        child_ends = []
        def incoming(data, label):
            read_fd, write_fd = os.pipe(); self.fds.update((read_fd, write_fd)); child_ends.append(read_fd)
            self.writers[write_fd] = dict(data=data, offset=0, label=label)
            return read_fd
        profile_fd = incoming(profile, "profile"); tls_fd = incoming(tls, "tls")
        control_read, self.control_fd = os.pipe(); self.fds.update((control_read, self.control_fd)); child_ends.append(control_read)
        output_read, output_write = os.pipe(); self.fds.update((output_read, output_write)); child_ends.append(output_write)
        require(all(3 <= fd <= 1023 and stat.S_ISFIFO(os.fstat(fd).st_mode) for fd in child_ends))
        require(time.monotonic() < self.deadline)
        self.waiting = self.plan["startupReply"]
        self.report["launchEntered"] = True
        entry = FUNDING_ACK_LOSS_PROVIDER_ENTRY if self.funding_loss_pin is not None else PROVIDER_ENTRY
        self.child = subprocess.Popen([str(self.node), entry, "--profile-fd", str(profile_fd), "--tls-fd", str(tls_fd),
            "--input-fd", str(control_read), "--output-fd", str(output_write), "--bootstrap-ms", str(self.bootstrap_ms)],
            cwd=self.repo, env=self.environment, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            close_fds=True, pass_fds=tuple(child_ends), shell=False)
        self.report["pid"] = self.child.pid; self.report["launchReturned"] = True
        for fd in child_ends:
            os.close(fd); self.fds.remove(fd)
        for label, fd in (("output", output_read), ("stdout", self.child.stdout.fileno()), ("stderr", self.child.stderr.fileno())):
            self.readers[label]["fd"] = fd; os.set_blocking(fd, False)
        for fd in (*self.writers, self.control_fd):
            os.set_blocking(fd, False)
        self.observe(False)
        require(self.report["repliesMatched"] == 1); self.require_running()
        self.report["startupMatched"] = True

    def require_running(self):
        require(self.child is not None and self.child.poll() is None and not self.report["closeEntered"]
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
        reader = next(r for r in self.readers.values() if r["fd"] == fd)
        try:
            chunk = os.read(fd, 4096)
        except BlockingIOError:
            return
        if not chunk:
            reader["fd"] = None
            if fd in self.fds:
                os.close(fd); self.fds.remove(fd)
            require(self.report["closeEntered"])
            return
        accepted = chunk[:max(0, reader["cap"] - reader["size"])]
        reader["size"] += len(chunk)
        require(reader["stream"].write(accepted) == len(accepted) and reader["size"] <= reader["cap"])
        require(time.monotonic() < self.deadline)
        if reader is self.readers["stderr"]:
            self.errors.extend(chunk)
            require(b"HELD" not in self.errors and b"REFUSED" not in self.errors)
        if reader is self.readers["stdout"] and self.funding_loss_pin is not None:
            require(self.report["closeEntered"])
            self.funding_loss_stdout.extend(chunk)
        if reader is self.readers["output"]:
            require(self.waiting is not None)
            self.buffer.extend(chunk)
            require(self.waiting.startswith(self.buffer))
            if bytes(self.buffer) == self.waiting:
                # Startup requires both bootstrap writers to have reached EOF;
                # an operation response requires its complete command write.
                require(not self.writers)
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
                for key, event in selector.select(min(0.05, max(0, self.deadline - time.monotonic()))):
                    require(time.monotonic() < self.deadline)
                    if event & selectors.EVENT_READ:
                        self.pump_read(key.fd)
                    else:
                        writer = self.writers[key.fd]
                        try:
                            count = os.write(key.fd, memoryview(writer["data"])[writer["offset"]:])
                        except BlockingIOError:
                            continue
                        require(count > 0); writer["offset"] += count
                        if writer["offset"] == len(writer["data"]):
                            del self.writers[key.fd]
                            if writer["label"] == "command":
                                self.report["commandsWritten"] += 1
                            if writer["label"] != "command" or closing:
                                os.close(key.fd); self.fds.remove(key.fd)
            require(time.monotonic() < self.deadline and not self.buffer)
        finally:
            selector.close()

    def activate(self):
        require(self.funding_loss_pin is None)
        self.require_running()
        require(self.report["repliesMatched"] == 1 and not self.report["activationEntered"] and self.waiting is None and not self.writers)
        self.report["activationEntered"] = True
        self.waiting = self.plan["activationReply"]
        self.writers[self.control_fd] = dict(data=self.plan["activationCommand"], offset=0, label="command")
        self.observe(False); self.require_running()
        require(self.report["repliesMatched"] == 2 and self.report["commandsWritten"] == 1)
        self.report["activationMatched"] = True

    def close(self, *, activated=True):
        require(self.funding_loss_pin is None or activated is False)
        self.require_running()
        require(self.waiting is None and not self.writers)
        require(self.report["startupMatched"] is True and self.report["activationEntered"] is activated
                and self.report.get("activationMatched", False) is activated
                and self.report["commandsWritten"] == int(activated)
                and self.report["repliesMatched"] == 1 + int(activated))
        self.report["closeEntered"] = True
        self.waiting = self.plan["closeReply"]
        self.writers[self.control_fd] = dict(data=self.plan["closeCommand"], offset=0, label="command")
        self.observe(True)
        remaining = self.deadline - time.monotonic()
        require(remaining > 0)
        child_exit = self.child.wait(timeout=remaining)
        require(time.monotonic() < self.deadline and child_exit == 0
                and bytes(self.errors) == b"ISSUED_PROVIDER_CLOSED\n"
                and self.report["repliesMatched"] == 2 + int(activated)
                and self.report["commandsWritten"] == 1 + int(activated))
        if self.funding_loss_pin is not None:
            raw = bytes(self.funding_loss_stdout)
            receipt = json.loads(raw)
            require(raw == canonical_line(receipt))
            validate_funding_ack_loss_cutpoint(receipt, self.funding_loss_pin)
            self.report["fundingAckLossReceiptPin"] = pin(raw)
            self.funding_loss_receipt = receipt
        self.report.update(status="PROVIDER_PROCESS_PROTOCOL_PASS", outputEOF=True, closeMatched=True)

    def dispose(self):
        try:
            with ExitStack() as owned:
                for stream in self.logs:
                    owned.callback(stream.close)
                if self.child is not None:
                    owned.callback(self.child.stdout.close)
                    owned.callback(self.child.stderr.close)
                try:
                    if self.child is not None:
                        self.report["childExit"] = self.child.poll()
                        self.report["childObservedLive"] = self.report["childExit"] is None
                finally:
                    for fd in self.fds:
                        try:
                            os.close(fd)
                        except OSError:
                            pass
                    self.fds.clear()
        except BaseException:
            self.report["status"] = "UNKNOWN"
            raise
        finally:
            if self.report_file is not None:
                with self.report_file:
                    write_json(self.report_file, self.report)


def sqlite_warning(pid):
    return (
        f"(node:{pid}) ExperimentalWarning: SQLite is an experimental feature and might change at any time\n"
        "(Use `node --trace-warnings ...` to show where the warning was created)\n"
    ).encode("ascii")


def receipt_reply(template, code):
    require(template.count(EXECUTION_RECEIPT_TEMPLATE) == 2
            and re.fullmatch(rb"sha256:[a-f0-9]{64}", code) is not None
            and code != EXECUTION_RECEIPT_TEMPLATE)
    return template.replace(EXECUTION_RECEIPT_TEMPLATE, code)


def funding_window_is_open(window, now_ms):
    now_seconds = now_ms // 1000
    return (0 <= now_ms < window["purchaseExpiresAtMs"]
            and now_seconds < window["validUntilSeconds"]
            and window["issuedAtSeconds"] - now_seconds <= window["maximumFutureSkewSeconds"]
            and now_seconds - window["issuedAtSeconds"] <= window["maximumInitialAgeSeconds"])


def funding_observation_time_available(deadline, budget_ms):
    return deadline - time.monotonic() > budget_ms / 1000


def capture_funding_window(window):
    require(type(window) is dict and set(window) == {
        "purchaseExpiresAtMs", "issuedAtSeconds", "validUntilSeconds", "maximumFutureSkewSeconds", "maximumInitialAgeSeconds",
    })
    require(all(type(value) is int and 0 <= value <= 9007199254740991 for value in window.values())
            and window["purchaseExpiresAtMs"] > 0 and window["validUntilSeconds"] > window["issuedAtSeconds"])
    return window


def exchange(node, repo, outdir, name, profile, credential, commands, expected, bootstrap_ms, deadline, environment,
             peer=None, receipts=None, prepare_observer=None, funding_window=None, funding_budget_ms=None, *,
             funding_ack_loss_pins=None, service_commit_loss_pins=None):
    """Anonymous os.pipe descriptors are real FIFOs, unlike Node spawn's
    socket-backed extra stdio. Only this call's child ends are inherited.
    Every next command waits for the complete, predeclared preceding reply.
    """
    require(time.monotonic() < deadline)
    journal = name == "provider-journal"
    offer_refusal = name == "offer-refusal"
    handoff_refusal = name == HANDOFF_REFUSAL_PHASE
    acknowledgement_lost = name == FUNDING_ACK_LOSS_PHASE
    service_lost = name == SERVICE_COMMIT_LOSS_PHASE
    stopped_before_grant = handoff_refusal or acknowledgement_lost
    terminal_hold = stopped_before_grant or service_lost
    require(not journal or credential is None and not commands and peer is None)
    require(not offer_refusal or credential == b"" and not commands and not expected and peer is None)
    require(acknowledgement_lost == (funding_ack_loss_pins is not None))
    require(service_lost == (service_commit_loss_pins is not None))
    if service_lost:
        require(credential is not None and peer is not None and receipts is None and prepare_observer is not None
                and funding_window is not None
                and service_commit_loss_plan(commands, expected, service_commit_loss_pins) == (commands, expected))
        peer.require_running()
    elif stopped_before_grant:
        expected_operations = ["prepare", "commit", "submitFunding"]
        if handoff_refusal:
            expected_operations.append("handoff")
        reply_count = len(expected_operations) - int(acknowledgement_lost)
        require(credential is not None and peer is not None and receipts is None and prepare_observer is None
                and funding_window is not None and len(commands) == len(expected_operations) and len(expected) == reply_count)
        require([json.loads(line)["operation"] for line in commands] == expected_operations)
        if acknowledgement_lost:
            require(funding_ack_loss_plan(commands, expected, funding_ack_loss_pins) == (commands, expected))
            peer.require_running()
    elif credential is not None and not offer_refusal:
        # The buyer acknowledges each command except the terminal close.
        require(0 < len(expected) == len(commands) - 1)
        close_command = json.loads(commands[-1])
        require(type(close_command) is dict and close_command.get("operation") == "close")
    if receipts is not None:
        require(name == "run" and credential is not None and not receipts
                and len(expected) > FIRST_SERVICE_REPLY + 1
                and all(line.count(EXECUTION_RECEIPT_TEMPLATE) == 2 for line in expected[FIRST_SERVICE_REPLY:]))
    require(prepare_observer is None or name in ("run", SERVICE_COMMIT_LOSS_PHASE) and credential is not None and peer is not None)
    require((funding_window is None) == (funding_budget_ms is None))
    if funding_window is not None:
        require((name == "run" or terminal_hold) and credential is not None and len(commands) > FUNDING_SUBMIT_COMMAND
                and (acknowledgement_lost or len(expected) > FUNDING_SUBMIT_COMMAND)
                and json.loads(commands[FUNDING_SUBMIT_COMMAND])["operation"] == "submitFunding")
        require(type(funding_budget_ms) is int and 1 <= funding_budget_ms <= 60000)
    writers = []
    child_ends = []
    all_fds = set()
    child = None
    report = {"phase": name, "status": "UNKNOWN", "childExit": None, "childObservedLive": None,
              "commandsWritten": 0, "repliesMatched": 0, "signalsSent": 0, "retries": 0,
              "launchEntered": False, "launchReturned": False}
    if funding_window is not None:
        report.update(fundingWindowRefused=False, fundingBudgetRefused=False,
                      fundingObservationBudgetMs=funding_budget_ms, fundingSubmitBytesWritten=0)
    if service_lost:
        report["serviceSubmitBytesWritten"] = 0
    owned = ExitStack()
    report_file = fresh_file(outdir / (name + ".process.private.json"))
    try:
        output = owned.enter_context(fresh_file(outdir / (name + ".output.private.bin")))
        stdout = owned.enter_context(fresh_file(outdir / (name + ".stdout.private.bin")))
        stderr = owned.enter_context(fresh_file(outdir / (name + ".stderr.private.bin")))
        selector = selectors.DefaultSelector()
        owned.callback(selector.close)

        def incoming(data):
            read_fd, write_fd = os.pipe()
            all_fds.update((read_fd, write_fd)); child_ends.append(read_fd)
            writers.append({"fd": write_fd, "data": data, "offset": 0, "commands": False})
            return read_fd

        profile_fd = incoming(profile)
        if credential is not None:
            key_fd = incoming(credential)
            command_read, command_write = os.pipe(); all_fds.update((command_read, command_write))
            child_ends.append(command_read)
            writers.append({"fd": command_write, "data": b"" if offer_refusal else commands[0], "offset": 0, "commands": not offer_refusal})
        output_read, output_write = os.pipe(); all_fds.update((output_read, output_write)); child_ends.append(output_write)
        require(all(3 <= fd <= 1023 and stat.S_ISFIFO(os.fstat(fd).st_mode) for fd in child_ends))
        args = [str(node), PROVIDER_ENTRY if journal else ENTRY]
        if credential is None:
            args += ["--initialize-journal-fd" if journal else "--recorded-result-fd", str(profile_fd), "--output-fd", str(output_write)]
        else:
            args += ["--profile-fd", str(profile_fd), "--key-fd", str(key_fd),
                     "--input-fd", str(command_read), "--output-fd", str(output_write)]
        args += ["--bootstrap-ms", str(bootstrap_ms)]
        require(time.monotonic() < deadline)
        report["launchEntered"] = True
        child = subprocess.Popen(args, cwd=repo, env=environment, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, close_fds=True,
                                 pass_fds=tuple(child_ends), shell=False)
        owned.callback(child.stdout.close)
        owned.callback(child.stderr.close)
        report["pid"] = child.pid; report["launchReturned"] = True
        for fd in child_ends:
            os.close(fd); all_fds.remove(fd)
        for writer in writers:
            if not writer["data"]:
                # Only the pre-key refusal child gets empty EOFs. No credential
                # file is read, and a later credential EOF cannot pass its marker.
                require(offer_refusal and not writer["commands"])
                os.close(writer["fd"]); all_fds.remove(writer["fd"])
            else:
                os.set_blocking(writer["fd"], False); selector.register(writer["fd"], selectors.EVENT_WRITE, writer)
        streams = {output_read: ("output", output, sum(map(len, expected))),
                   child.stdout.fileno(): ("stdout", stdout, 0), child.stderr.fileno(): ("stderr", stderr, 65536)}
        sizes = {"output": 0, "stdout": 0, "stderr": 0}
        errors = bytearray(); reply_buffer = bytearray(); command_index = 0
        for fd in streams:
            os.set_blocking(fd, False); selector.register(fd, selectors.EVENT_READ, None)
        command_writer = next((w for w in writers if w["commands"]), None)
        while any(key.data is not peer or peer is None for key in selector.get_map().values()):
            require(time.monotonic() < deadline)
            if peer is not None:
                peer.require_running(); peer.watch(selector)
            for key, events in selector.select(min(0.05, max(0, deadline - time.monotonic()))):
                require(time.monotonic() < deadline)
                fd = key.fd
                if peer is not None and key.data is peer:
                    peer.pump_read(fd)
                    if fd not in peer.read_fds():
                        selector.unregister(fd)
                    continue
                if events & selectors.EVENT_WRITE:
                    writer = key.data
                    funding_submit = (funding_window is not None and writer["commands"]
                                      and command_index == FUNDING_SUBMIT_COMMAND)
                    if funding_submit:
                        report["fundingWindowRefused"] = not funding_window_is_open(funding_window, time.time_ns() // 1000000)
                        report["fundingBudgetRefused"] = not funding_observation_time_available(deadline, funding_budget_ms)
                        require(not report["fundingWindowRefused"] and not report["fundingBudgetRefused"])
                    try:
                        count = os.write(fd, memoryview(writer["data"])[writer["offset"]:])
                    except BlockingIOError:
                        continue
                    require(count > 0); writer["offset"] += count
                    if funding_submit:
                        report["fundingSubmitBytesWritten"] = writer["offset"]
                    if service_lost and writer["commands"] and command_index == FIRST_SERVICE_REPLY:
                        report["serviceSubmitBytesWritten"] = writer["offset"]
                    if writer["offset"] == len(writer["data"]):
                        selector.unregister(fd)
                        if writer["commands"]:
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
                        continue
                    # Preserve the bounded offending prefix too; no unlimited drain.
                    accepted = chunk[:max(0, cap - sizes[label])]
                    sizes[label] += len(chunk)
                    require(target.write(accepted) == len(accepted) and sizes[label] <= cap)
                    require(time.monotonic() < deadline)
                    if label == "stderr":
                        errors.extend(chunk)
                    if label == "output":
                        reply_buffer.extend(chunk)
                        while b"\n" in reply_buffer:
                            end = reply_buffer.index(10) + 1; line = bytes(reply_buffer[:end]); del reply_buffer[:end]
                            at = report["repliesMatched"]
                            require(at < len(expected))
                            if credential is not None:
                                # A reply for a command not fully written is not a barrier.
                                require(at < report["commandsWritten"] and at == command_index)
                            template = expected[at]
                            if receipts is None or at < FIRST_SERVICE_REPLY:
                                require(line == template)
                            elif at == len(expected) - 1:
                                # The replay cannot select a new result.
                                require(line == receipt_reply(template, receipts[0]))
                            else:
                                start = template.index(EXECUTION_RECEIPT_TEMPLATE)
                                code = line[start:start + len(EXECUTION_RECEIPT_TEMPLATE)]
                                require(line == receipt_reply(template, code))
                                receipts.append(code)
                            report["repliesMatched"] += 1
                            if command_writer is not None and at + 1 < len(commands):
                                if peer is not None and at == FUNDING_SUBMIT_COMMAND and not stopped_before_grant:
                                    # BOUND provisions the observer. Commit the
                                    # independently selected evidence before ACTIVATE.
                                    if prepare_observer is not None:
                                        prepare_observer()
                                        require(child.poll() is None and time.monotonic() < deadline)
                                        report["providerObserverPreparedBeforeActivation"] = True
                                    peer.activate()
                                    report["providerActivationMatchedBeforeHandoff"] = True
                                command_index = at + 1; command_writer["data"] = commands[command_index]; command_writer["offset"] = 0
                                selector.register(command_writer["fd"], selectors.EVENT_WRITE, command_writer)
        require(not reply_buffer and report["repliesMatched"] == len(expected))
        require(credential is None or report["commandsWritten"] == len(commands))
        remaining = deadline - time.monotonic(); require(remaining > 0)
        report["childExit"] = child.wait(timeout=remaining)
        require(time.monotonic() < deadline)
        marker = (b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n" if offer_refusal else
                  CLOSE_UNKNOWN_MARKER if terminal_hold else
                  b"ISSUED_PROVIDER_JOURNAL_INITIALIZED\n" if journal else b"API_CREDIT_OPERATOR_CLOSED\n")
        require(report["childExit"] == (1 if offer_refusal else 4 if terminal_hold else 0)
                and bytes(errors) in (marker, sqlite_warning(child.pid) + marker))
        if acknowledgement_lost or service_lost:
            require(sizes["stdout"] == 0)
        if peer is not None:
            peer.require_running()
            require(report.get("providerActivationMatchedBeforeHandoff", False) is not stopped_before_grant)
        status = ("PUBLIC_PROFILE_REFUSAL_PROCESS_PASS" if offer_refusal else
                  FUNDING_ACK_LOSS_BUYER_STATUS if acknowledgement_lost else
                  SERVICE_COMMIT_LOSS_BUYER_STATUS if service_lost else
                  HANDOFF_REFUSAL_STATUS if handoff_refusal else "PROCESS_PROTOCOL_PASS")
        report.update(status=status, outputEOF=True, stdoutBytes=sizes["stdout"], stderrBytes=sizes["stderr"])
        if acknowledgement_lost:
            report["fundingAckLossTranscriptPins"] = funding_ack_loss_transcript_pins(commands, expected)
        if service_lost:
            report["serviceCommitLossTranscriptPins"] = loss_transcript_pins(commands, expected, FIRST_SERVICE_REPLY)
        if offer_refusal: report.update(credentialBytesProvided=0, commandFramesProvided=0, credentialEOFNotUsedAsRefusalEvidence=True)
        return report
    finally:
        with report_file:
            try:
                with owned:
                    try:
                        if child is not None:
                            report["childExit"] = child.poll()
                            report["childObservedLive"] = report["childExit"] is None
                    finally:
                        for fd in all_fds:
                            try:
                                os.close(fd)
                            except OSError:
                                pass
            except BaseException:
                report["status"] = "UNKNOWN"
                raise
            finally:
                # A live child keeps the enclosing managed task HELD.
                write_json(report_file, report)


def require_selected_observer_pages(preparation, tip, limits, decode):
    # Project the clean observation sequence. The producer still owns complete
    # DTO validation, store transitions, and the final outbox request.
    def cursor(momentum):
        require(type(momentum) is dict and {"height", "hash"} <= momentum.keys())
        height, digest = momentum["height"], momentum["hash"]
        require(type(height) is int and 0 <= height <= 9007199254740991
                and type(digest) is str and re.fullmatch(r"[0-9a-f]{64}", digest) is not None)
        return height, digest

    observations, attestation = preparation["observations"], preparation["attestation"]
    request = attestation["request"]
    evidence = request["unsignedFundingEvidence"]
    require(type(observations) is list and 1 <= len(observations) <= 4)
    current = cursor(request["bootstrapCheckpoint"])
    expected_tip = cursor(tip)
    page_entries, backfill_span = limits["maximumPageEntries"], limits["maximumBackfillSpan"]
    require(type(page_entries) is int and page_entries > 0 and type(backfill_span) is int and backfill_span > 0)
    page_limit = min(page_entries, backfill_span)
    require(expected_tip[0] - current[0] <= page_limit * len(observations))
    inclusion = evidence["inclusionEvidence"]
    inclusion_height = inclusion["momentumHeight"]
    minimum = evidence["confirmationPolicy"]["minimumConfirmations"]
    observed = inclusion["observedConfirmations"]
    require(current[0] < inclusion_height and type(minimum) is int and 1 <= minimum <= observed)
    first_threshold = None
    included = False
    expected_revision = 0
    max_v1_height = min_v2_height = None
    steps = []
    for observation in observations:
        require(type(observation["expectedRevision"]) is int and observation["expectedRevision"] == expected_revision)
        page = decode(observation["reply"])
        require(cursor(page["checkpoint"]) == current)
        frontier = cursor(page["frontier"])
        entries = page["momentums"]["list"]
        require(type(entries) is list and frontier[0] >= current[0]
                and len(entries) == min(page_limit, frontier[0] - current[0]))
        block, inclusion_momentum = page["accountBlock"], page["inclusionMomentum"]
        require(block is None or type(block) is dict)
        confirmation = None if block is None else block.get("confirmationDetail")
        require((confirmation is None) == (inclusion_momentum is None))
        if block is not None:
            require(block["hash"] == inclusion["transactionHash"] and block["address"] == evidence["payer"]
                    and type(block["height"]) is int and block["height"] > 0)
        momentums = [page["checkpoint"], page["frontier"], *entries]
        if confirmation is not None:
            require(type(confirmation) is dict
                    and type(confirmation["momentumHeight"]) is int and confirmation["momentumHeight"] == inclusion_height
                    and confirmation["momentumHash"] == inclusion["momentumHash"]
                    and cursor(inclusion_momentum) == (inclusion_height, inclusion["momentumHash"])
                    and type(confirmation["momentumTimestamp"]) is int
                    and confirmation["momentumTimestamp"] == inclusion_momentum["timestamp"])
            members = inclusion_momentum["content"]
            require(type(members) is list and any(type(member) is dict
                    and member.get("hash") == block["hash"] and member.get("address") == block["address"]
                    and member.get("height") == block["height"] for member in members))
            momentums.append(inclusion_momentum)

        v1, v2 = [], []
        for momentum in momentums:
            height, _ = cursor(momentum)
            require(type(momentum["version"]) is int and momentum["version"] in (1, 2))
            (v1 if momentum["version"] == 1 else v2).append(height)
        observed_bounds = (max(v1, default=None), min(v2, default=None))
        if max_v1_height is not None:
            v1.append(max_v1_height)
        if min_v2_height is not None:
            v2.append(min_v2_height)
        version_bounds = (max(v1, default=None), min(v2, default=None))
        require(None in version_bounds or version_bounds[0] < version_bounds[1])
        revision_step = int(version_bounds != (max_v1_height, min_v2_height))
        max_v1_height, min_v2_height = version_bounds

        projected_entries = []
        for entry in entries:
            height, digest = cursor(entry)
            require(height == current[0] + 1 and height <= expected_tip[0]
                    and entry["previousHash"] == current[1])
            members = entry["content"]
            require(type(members) is list)
            target_members = [member for member in members
                              if type(member) is dict and member.get("hash") == inclusion["transactionHash"]]
            require(bool(target_members) == (height == inclusion_height))
            if height == inclusion_height:
                require(confirmation is not None and digest == inclusion["momentumHash"]
                        and all(member.get("address") == block["address"] and member.get("height") == block["height"]
                                for member in target_members))
            projected_entries.append(dict(height=height, hash=digest, previousHash=entry["previousHash"],
                                          containsOriginal=bool(target_members)))
            current = height, digest
        require(current[0] != frontier[0] or current == frontier)
        revision_step += int(bool(entries))
        if current[0] >= inclusion_height:
            require(confirmation is not None)
            revision_step += int(not included)
            included = True
        require(revision_step > 0)  # The runner accepts only APPLIED observations.
        steps.append(dict(expectedRevision=expected_revision, maxV1Height=observed_bounds[0],
                          minV2Height=observed_bounds[1], frontier=dict(height=frontier[0], hash=frontier[1]),
                          entries=projected_entries, confirmed=confirmation is not None))
        expected_revision += revision_step
        confirmations = current[0] - inclusion_height + 1
        if first_threshold is None and confirmations >= minimum:
            first_threshold = confirmations
    require(first_threshold == observed and current == expected_tip
            and type(attestation["observerRevision"]) is int and attestation["observerRevision"] == expected_revision
            and type(attestation["outboxRevision"]) is int and attestation["outboxRevision"] == 1)
    return steps


def funding_spv_payload(data, selected_fixture):
    def unique(pairs):
        result = dict(pairs)
        require(len(result) == len(pairs))
        return result

    def decode(raw):
        return json.loads(raw, object_pairs_hook=unique)

    def encode(value, *, sort_keys=False):
        return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=sort_keys,
                          separators=(",", ":")).encode()

    selected = decode(selected_fixture)
    require(type(selected) is dict and set(selected) == {"selection", "configuration"})
    selection, configuration = selected["selection"], selected["configuration"]
    require(type(selection) is dict and type(configuration) is dict)
    frames = data["commands"].split(b"\n", 4)
    require(len(frames) == 5)
    commit, handoff = decode(frames[1]), decode(frames[3])
    require(commit["operation"] == "commit" and handoff["operation"] == "handoff")
    original = decode(commit["input"]["originalGrantQueryProfile"])["originalPayment"]
    require(encode(original["expectedPins"], sort_keys=True) == encode(commit["input"]["expectedPins"], sort_keys=True)
            and encode(original, sort_keys=True) == encode(handoff["input"]["originalPayment"], sort_keys=True))
    preparation = decode(data["observerPreparation"])
    request = preparation["attestation"]["request"]
    evidence = request["unsignedFundingEvidence"]
    inclusion = evidence["inclusionEvidence"]
    payment_hash = original["expectedPins"]["binding"]["paymentHash"]
    require(inclusion["state"] == "MOMENTUM_INCLUDED" and inclusion["transactionHash"] == payment_hash
            and evidence["transactionId"] == "zenontx:" + payment_hash
            and encode(selection["chainProfile"], sort_keys=True) == encode(evidence["chainProfile"], sort_keys=True))
    tip = selection["verificationTip"]
    require(type(tip) is dict and set(tip) == {"hash", "height"}
            and type(tip["hash"]) is str and re.fullmatch(r"[0-9a-f]{64}", tip["hash"]) is not None
            and tip["hash"] != "0" * 64)
    height = selection["commitmentMomentumHeight"]
    commitment_hash = inclusion["momentumHash"]
    confirmations = inclusion["observedConfirmations"]
    require(type(height) is int and height > 0 and type(tip["height"]) is int
            and height <= tip["height"] <= 9007199254740991
            and type(inclusion["momentumHeight"]) is int and height == inclusion["momentumHeight"]
            and type(commitment_hash) is str and re.fullmatch(r"[0-9a-f]{64}", commitment_hash) is not None
            and commitment_hash != "0" * 64
            and type(confirmations) is int and 1 <= confirmations <= tip["height"] - height + 1)
    limits = decode(data["providerProfile"])["funding"]["observerCatchUp"]
    observer_steps = require_selected_observer_pages(preparation, tip, limits, decode)
    timeout = configuration["childTimeoutMs"]
    require(type(timeout) is int and 1 <= timeout <= 60000)
    payload = dict(input=dict(serializedCheckpoint=original["serializedCheckpoint"],
                              expectedPins=original["expectedPins"], selection=selection),
                   configuration=configuration, commitmentMomentumHash=commitment_hash)
    return {"request": payload, "process_ms": 2 * timeout + 3000, "tip": tip, "observer_steps": observer_steps}


def run_funding_spv_stage(node, repo, outdir, scratch, prepared, deadline, environment, stage):
    remaining_ms = int((deadline - time.monotonic()) * 1000)
    require(1 <= remaining_ms <= 120000)
    if stage == "funding-spv-local":
        require(prepared["process_ms"] < remaining_ms)
    request = {**prepared["request"], "maximumOpenMs": remaining_ms}
    payload = json.dumps(request, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode() + b"\n"
    require(len(payload) <= FUNDING_SPV_INPUT_CAP)
    bounded_stage(node, repo, outdir, payload, deadline,
                  {**environment, "SPV_TASK_SCRATCH": str(scratch)}, stage)
    return pin(payload), checked(outdir / (stage + ".stdout.private.json"), 1024, True)


def observe_selected_funding_spv(node, repo, outdir, scratch, prepared, deadline, environment):
    input_pin, captured = run_funding_spv_stage(node, repo, outdir, scratch, prepared, deadline, environment, "funding-spv-local")
    receipt = dict(version=2, status="CONTENT_INCLUSION_OBSERVED", authority="NONE", inputSha256=input_pin["sha256"])
    expected = json.dumps(receipt, separators=(",", ":")).encode() + b"\n"
    require(captured == expected)
    tip = prepared["tip"]
    target = {"height": prepared["request"]["input"]["selection"]["commitmentMomentumHeight"],
              "hash": prepared["request"]["commitmentMomentumHash"]}
    return {"result": receipt, "selectionPin": prepared["selection_pin"], "inputPin": input_pin,
            "verificationTipPin": pin(canonical_line(tip)), "commitmentMomentumPin": pin(canonical_line(target))}, tip


def check_selected_funding_spv_bundle(node, repo, outdir, scratch, prepared, deadline, environment):
    input_pin, captured = run_funding_spv_stage(node, repo, outdir, scratch, prepared, deadline, environment, "funding-spv-bundle-check")
    receipt = dict(version=1, status="PINNED_LOCAL_BUNDLE_INPUTS_MATCH", checkedFiles=9,
                   nativeExecutions=0, authority="NONE", inputSha256=input_pin["sha256"])
    require(captured == json.dumps(receipt, separators=(",", ":")).encode() + b"\n")
    require(time.monotonic() < deadline)
    return {**receipt, "selectionPin": prepared["selection_pin"], "inputPin": input_pin}


def prepare_provider_observer(node, repo, outdir, data, deadline, environment, provider, spv_tip=None):
    payload = {key: data[key].decode("utf-8")
               for key in ("providerProfile", "providerActivation", "observerPreparation")}
    expected = {"authority": "NONE", "status": "RETAINED_OBSERVER_READY", "version": 1}
    if spv_tip is not None:
        payload["spvVerificationTip"] = spv_tip
        expected.update(version=2, spvTipMatched=True)
    bounded_stage(node, repo, outdir, canonical_line(payload), deadline, environment, "observer-preparation", peer=provider)
    require(checked(outdir / "observer-preparation.stdout.private.json", 4096, True) == canonical_line(expected))


def read_manifest(scratch, manifest_path):
    require(scratch.is_absolute() and scratch.is_dir() and scratch.stat().st_uid == os.getuid() and scratch.stat().st_mode & 0o077 == 0)
    require(manifest_path.parent == scratch)
    raw = checked(manifest_path, 262144, True)
    manifest = json.loads(raw)
    require(set(manifest) == {"version", "node", "repository", "sourcePins", "fixturePins", "bootstrapMs", "totalMs"}
            and type(manifest["version"]) is int and manifest["version"] in (9, 10))
    require(type(manifest["bootstrapMs"]) is int and 1 <= manifest["bootstrapMs"] <= 60000)
    require(type(manifest["totalMs"]) is int and 1 <= manifest["totalMs"] <= 120000)
    require(set(manifest["node"]) == {"path", "bytes", "sha256"})
    return manifest, pin(raw)


def read_installation(manifest, *, check_packages=True):
    node = Path(manifest["node"]["path"]); repo = Path(manifest["repository"])
    require(Path(__file__).resolve() == repo / ACCEPTANCE_ENTRY)
    expected_node = {k: manifest["node"][k] for k in ("bytes", "sha256")}
    require(binary_pin(node) == expected_node)
    verify_sources(repo, manifest["sourcePins"], FUNDING_SPV_SOURCE_PINS if manifest["version"] == 10 else (),
                   check_packages=check_packages)
    return repo, node, expected_node


def read_fixture_inputs(scratch, manifest):
    spv_selected = manifest["version"] == 10
    pins = manifest["fixturePins"]
    require(type(pins) is dict and set(pins) == set(FILES) | ({"fundingSpv"} if spv_selected else set()))
    for name, (minimum, maximum) in SECRET_INPUT_SIZES.items():
        row = pins[name]
        require(type(row) is dict and set(row) == {"bytes", "sha256"}
                and type(row["bytes"]) is int and minimum <= row["bytes"] <= maximum
                and type(row["sha256"]) is str and re.fullmatch(r"[a-f0-9]{64}", row["sha256"]) is not None)
    data = {}
    for name, cap in CAPS.items():
        value = checked(scratch / FILES[name], cap, True)
        require(pin(value) == pins[name])
        data[name] = value
    fixture_paths(scratch, data)
    if not spv_selected:
        return data, None
    selected = checked(scratch / "funding-spv.json", FUNDING_SPV_INPUT_CAP, True)
    selection_pin = pin(selected)
    require(selection_pin == pins["fundingSpv"])
    prepared = funding_spv_payload(data, selected)
    require(prepared["process_ms"] < manifest["totalMs"])
    return data, {**prepared, "selection_pin": selection_pin}


def source_pins_digest(rows):
    return pin(canonical_line(sorted(rows, key=lambda row: row["path"])))["sha256"]


def child_environment(node, scratch):
    return {"PATH": str(node.parent), "LANG": "C", "TZ": "UTC", "TMPDIR": str(scratch),
            "NODE_DISABLE_COMPILE_CACHE": "1", "SPV_TASK_SCRATCH": str(scratch)}


def main():
    if sys.argv[1:2] == ["--emit-source-pins"]:
        require(len(sys.argv) == 4)
        repo = Path(__file__).resolve().parents[1]
        rows = emit_source_pins(repo, sys.argv[2], sys.argv[3])
        print(canonical_line(rows).decode("utf-8"), end="")
        return
    require(len(sys.argv) == 3 and sys.argv[1] in (
        "--check-installation", "--check-fixture-inputs", "--check-funding-spv-bundle", "--execute-candidate", HANDOFF_REFUSAL_MODE,
        FUNDING_ACK_LOSS_MODE, FIXTURE_PREFLIGHT_MODE,
    ))
    mode = sys.argv[1]
    require(mode not in ("--execute-candidate", HANDOFF_REFUSAL_MODE, FUNDING_ACK_LOSS_MODE) or sys.platform == "linux")
    scratch = Path(os.environ["SPV_TASK_SCRATCH"])
    manifest, manifest_pin = read_manifest(scratch, Path(sys.argv[2]))
    check_spv = mode == "--check-funding-spv-bundle"
    require(not check_spv or manifest["version"] == 10)
    if mode == "--check-fixture-inputs":
        data, spv = read_fixture_inputs(scratch, manifest)
        selected = {name: manifest["fixturePins"][name] for name in data}
        if spv is not None:
            selected["fundingSpv"] = spv["selection_pin"]
        print(canonical_line({
            "version": 2,
            "status": "PINNED_FIXTURE_INPUTS_MATCH",
            "manifestVersion": manifest["version"],
            "manifestPin": manifest_pin,
            "fixturePinsSha256": pin(canonical_line(selected))["sha256"],
            "checkedFixtureFiles": len(selected),
            "fundingSpvProjection": "MATCHED" if spv is not None else "NOT_SELECTED",
            "credentialOpened": False,
            "tlsMaterialOpened": False,
            "applicationProgramsExecuted": 0,
            "productAcceptance": "NOT_ESTABLISHED",
            "authority": "NONE",
        }).decode("utf-8"), end="")
        return
    fixture_preflight = mode == FIXTURE_PREFLIGHT_MODE
    repo, node, expected_node = read_installation(manifest, check_packages=not fixture_preflight)
    source_digest = source_pins_digest(manifest["sourcePins"])
    if mode == "--check-installation":
        rows = manifest["sourcePins"]
        print(canonical_line({
            "version": 2,
            "status": "PINNED_INSTALLATION_INPUTS_MATCH",
            "manifestPin": manifest_pin,
            "sourcePinsSha256": source_digest,
            "checkedFiles": len(rows),
            "checkedPackageFiles": sum(row["path"].startswith("node_modules/") for row in rows),
            "runtimeBinaryPin": expected_node,
            "installedNamespace": "NOT_ESTABLISHED",
            "applicationProgramsExecuted": 0,
            "authority": "NONE",
        }).decode("utf-8"), end="")
        return
    data, spv = read_fixture_inputs(scratch, manifest)
    outdir = scratch / ("linux-cli-fixture-preflight" if fixture_preflight else
                        "linux-cli-spv-bundle-check" if check_spv else "linux-cli-acceptance")
    outdir.mkdir(mode=0o700)
    deadline = time.monotonic() + manifest["totalMs"] / 1000
    input_selection = {"version": 1, "manifestVersion": manifest["version"], "manifestPin": manifest_pin,
                       "sourcePinsSha256": source_digest, "runtimeBinaryPin": expected_node}
    save(outdir / "inputs.private.json", input_selection)
    if fixture_preflight:
        selection = run_selected_preflight(node, repo, outdir, data, spv, deadline, child_environment(node, scratch),
                                           FIXTURE_PREFLIGHT_STAGE)
        print(canonical_line({
            "version": 1, "status": "PINNED_FIXTURE_PREFLIGHT_PASS",
            "inputSelection": input_selection, "preflightPin": selection["preflightPin"],
            "serviceProofsVerified": selection["summary"]["serviceProofsVerified"],
            "originalGrantQueryProofVerified": True,
            "fundingSpvProjection": "MATCHED" if spv is not None else "NOT_SELECTED",
            "credentialOpened": False, "tlsMaterialOpened": False, "installedPackageFilesRead": 0,
            "applicationProgramsExecuted": 0, "productAcceptance": "NOT_ESTABLISHED", "authority": "NONE",
        }).decode("utf-8"), end="")
        return
    if check_spv:
        verify_sources(repo, manifest["sourcePins"], FUNDING_SPV_SOURCE_PINS)
        require(binary_pin(node) == expected_node)
        bundle = check_selected_funding_spv_bundle(node, repo, outdir, scratch, spv, deadline, child_environment(node, scratch))
        print(canonical_line({**bundle, "inputSelection": input_selection,
                              "bundleCheckProcesses": 1, "applicationProgramsExecuted": 0,
                              "productAcceptance": "NOT_ESTABLISHED"}).decode("utf-8"), end="")
        return
    attempt = {"version": 1, "status": "UNKNOWN", "stage": "preflight", "inputSelection": input_selection}
    if mode == HANDOFF_REFUSAL_MODE:
        attempt["scenario"] = HANDOFF_REFUSAL_PHASE
    elif mode == FUNDING_ACK_LOSS_MODE:
        attempt["scenario"] = FUNDING_ACK_LOSS_PHASE
    with fresh_file(outdir / "attempt.private.json") as report:
        try:
            execute_candidate(repo, node, scratch, outdir, manifest, data, spv, attempt=attempt, deadline=deadline)
            attempt.update(status="OBSERVATIONS_MATCHED", stage="complete")
        finally:
            write_json(report, attempt)
    print("API_CREDIT_LINUX_" + FUNDING_ACK_LOSS_STATUS if mode == FUNDING_ACK_LOSS_MODE else
          "API_CREDIT_LINUX_" + HANDOFF_REFUSAL_STATUS if mode == HANDOFF_REFUSAL_MODE else
          "API_CREDIT_LINUX_PUBLIC_OFFER_REFUSAL_PROVIDER_NEGATIVES_LEDGER_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED")


def run_selected_preflight(node, repo, outdir, data, spv, deadline, environment, stage):
    preflight_input = {k: v.decode("utf-8") for k, v in data.items()}
    if spv is not None:
        preflight_input["observerSteps"] = spv["observer_steps"]
    payload = json.dumps(preflight_input, ensure_ascii=True, separators=(",", ":")).encode()
    bounded_stage(node, repo, outdir, payload, deadline, environment, stage)
    raw = checked(outdir / (stage + ".stdout.private.json"), 8192, True)
    preflight = json.loads(raw)
    require(preflight["status"] == "PREFLIGHT_PASS" and preflight["version"] == 7
            and preflight["inputPins"] == {k: pin(v) for k, v in data.items() if k != "observerPreparation"}
            and preflight["observerPreparationPin"] == pin(data["observerPreparation"])
            and preflight["observerRecordIdentityMatched"] is True
            and preflight["observerCandidateMatched"] is (spv is not None))
    commands = data["commands"].splitlines(keepends=True)
    expected = data["runReplies"].splitlines(keepends=True)
    max_provider_state = json.loads(data["providerProfile"])["serviceStore"]["maxStateBytes"]
    require(preflight["commandFrames"] == len(commands)
            and preflight["runReplyFrames"] == len(expected)
            and preflight["handoffPaymentPinCheck"] == "EXACT_ACCEPTED_CHANGED_REFUSED_DATA"
            and preflight["serviceProofsVerified"] == preflight["distinctRequests"] == 100
            and preflight["originalGrantQueryProofVerified"] is True
            and type(preflight["minimumProviderStateBytes"]) is int
            and 0 < preflight["minimumProviderStateBytes"] <= max_provider_state
            and preflight["receiptCodesDeferred"] is True
            and 0 < len(expected) == len(commands) - 1
            and all(line.count(EXECUTION_RECEIPT_TEMPLATE) == 2 for line in expected[FIRST_SERVICE_REPLY:])
            and data["recoveryReply"].count(EXECUTION_RECEIPT_TEMPLATE) == 2)
    run_profile = json.loads(data["runProfile"])
    purchase = json.loads(run_profile["purchaseExpectationJson"])
    funding_budget_ms = run_profile["configuration"]["fundingOptions"]["deadlineMs"]
    require(type(funding_budget_ms) is int and 1 <= funding_budget_ms <= 60000)
    funding_window = capture_funding_window(preflight["fundingWindow"])
    require(funding_window["purchaseExpiresAtMs"] == purchase["terms"]["expiresAt"])
    plan = provider_plan(data)
    require(preflight["providerReplyPins"] == {k: pin(v) for k, v in plan.items()})
    require(preflight["predictedGrantId"] == json.loads(plan["activationReply"])["result"]["grantId"])
    return dict(summary=preflight, preflightPin=pin(raw), commands=commands, expected=expected, purchase=purchase,
                fundingWindow=funding_window, fundingBudgetMs=funding_budget_ms, providerPlan=plan)


def execute_candidate(repo, node, scratch, outdir, manifest, data, spv, *, attempt, deadline):
    environment = child_environment(node, scratch)
    input_selection = attempt["inputSelection"]
    expected_node = input_selection["runtimeBinaryPin"]
    # Check the staged secret-file metadata before the first child. The bytes
    # and digests are checked later at each file's existing read barrier.
    attempt["stage"] = "secret-file-metadata"
    for name, (_, maximum) in SECRET_INPUT_SIZES.items():
        status = checked_file_stat(scratch / FILES[name], maximum, True)
        require(status.st_size == manifest["fixturePins"][name]["bytes"])
    attempt["stage"] = "preflight"
    selected = run_selected_preflight(node, repo, outdir, data, spv, deadline, environment, "preflight")
    preflight = selected["summary"]
    commands, expected = selected["commands"], selected["expected"]
    purchase = selected["purchase"]
    funding_window, funding_budget_ms = selected["fundingWindow"], selected["fundingBudgetMs"]
    plan = selected["providerPlan"]
    refusal = (handoff_refusal_plan(commands, expected, preflight["handoffRefusalPins"])
               if attempt.get("scenario") == HANDOFF_REFUSAL_PHASE else None)
    original = json.loads(commands[3])["input"]["originalPayment"]
    funding_loss = None
    provider_profile = data["providerProfile"]
    funding_loss_pin = None
    if attempt.get("scenario") == FUNDING_ACK_LOSS_PHASE:
        funding_loss = funding_ack_loss_plan(commands, expected, preflight["fundingAckLossTranscriptPins"])
        provider_profile = funding_ack_loss_provider_profile(data, original, preflight)
        funding_loss_pin = preflight["fundingAckLossCutpointPin"]
    original_pins = original["expectedPins"]
    ledger_expectation = dict(selectionDigest=preflight["signerSelectionDigest"],
                              budgetSelectionDigest=preflight["budgetSelectionDigest"],
                              cutpointPin=preflight.get("fundingAckLossCutpointPin"),
                              transcriptPins=preflight.get("fundingAckLossTranscriptPins"),
                              totalUnits=purchase["terms"]["totalUnits"],
                              fundingCheckpointSha256=pin(original["serializedCheckpoint"].encode("utf-8"))["sha256"],
                              transactionHash=original_pins["binding"]["paymentHash"],
                              purchaseRequirementsSha256=original_pins["digests"]["paymentRequirements"],
                              paymentPayloadSha256=original_pins["digests"]["paymentPayload"])
    # The real fixed CLI must reject the changed public offer before the
    # provider starts and before this parent reads TLS or credential material.
    attempt["stage"] = "offer-refusal"
    rejected_profile = offer_refusal_plan(data)
    require(pin(rejected_profile) == preflight["offerRefusalProfilePin"]
            and pin(b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n") == preflight["offerRefusalMarkerPin"])
    verify_sources(repo, manifest["sourcePins"]); require(binary_pin(node) == expected_node)
    offer_refusal = exchange(node, repo, outdir, "offer-refusal", rejected_profile, b"", [], [],
                             manifest["bootstrapMs"], deadline, environment)
    require(offer_refusal["status"] == "PUBLIC_PROFILE_REFUSAL_PROCESS_PASS" and offer_refusal["childObservedLive"] is False
            and offer_refusal["credentialBytesProvided"] == offer_refusal["commandFramesProvided"] == 0)
    funding_spv = {}
    spv_tip = None
    if spv is not None:
        attempt["stage"] = "funding-spv"
        verify_sources(repo, manifest["sourcePins"], FUNDING_SPV_SOURCE_PINS)
        require(binary_pin(node) == expected_node)
        funding_spv["fundingSpvObservation"], spv_tip = observe_selected_funding_spv(
            node, repo, outdir, scratch, spv, deadline, environment)
    attempt["stage"] = "funding-window-after-spv"
    require(funding_window_is_open(funding_window, time.time_ns() // 1000000))
    attempt["stage"] = "funding-budget-after-spv"
    require(funding_observation_time_available(deadline, funding_budget_ms))
    # Explicitly initialize only the selected new private journal. The known
    # close/exit barrier precedes the provider's opener for that same journal.
    attempt["stage"] = "provider-journal"
    verify_sources(repo, manifest["sourcePins"]); require(binary_pin(node) == expected_node)
    journal = exchange(node, repo, outdir, "provider-journal", data["providerJournalProfile"], None, [],
                       [plan["journalReply"]], manifest["bootstrapMs"], deadline, environment)
    require(journal["status"] == "PROCESS_PROTOCOL_PASS" and journal["childObservedLive"] is False)
    attempt["stage"] = "provider-start"
    tls = bytearray(checked(scratch / FILES["providerTls"], 131080, True))
    credential = bytearray()
    receipts = []
    provider = ProviderProcess(node, repo, outdir, plan, manifest["bootstrapMs"], deadline, environment,
                               funding_loss_pin=funding_loss_pin)

    def prepare_observer():
        attempt["stage"] = "observer-preparation"
        verify_sources(repo, manifest["sourcePins"])
        require(binary_pin(node) == expected_node)
        prepare_provider_observer(node, repo, outdir, data, deadline, environment, provider, spv_tip)
        if spv_tip is not None:
            funding_spv["fundingSpvObservation"]["providerTipMatched"] = True
        attempt["stage"] = "buyer-run"

    try:
        require(pin(tls) == manifest["fixturePins"]["providerTls"])
        verify_sources(repo, manifest["sourcePins"]); require(binary_pin(node) == expected_node)
        provider.start(provider_profile, tls)
        tls[:] = b"\0" * len(tls)
        # An exact LISTENING reply from the selected provider must precede
        # the first buyer credential read and buyer process acquisition.
        provider.require_running()
        attempt["stage"] = "buyer-credential"
        require(funding_window_is_open(funding_window, time.time_ns() // 1000000))
        require(funding_observation_time_available(deadline, funding_budget_ms))
        credential.extend(checked(scratch / FILES["credential"], 32, True))
        require(len(credential) == 32 and pin(credential) == manifest["fixturePins"]["credential"])
        verify_sources(repo, manifest["sourcePins"]); require(binary_pin(node) == expected_node)
        provider.require_running()
        if funding_loss is not None:
            attempt["stage"] = FUNDING_ACK_LOSS_PHASE
            stopped = exchange(node, repo, outdir, FUNDING_ACK_LOSS_PHASE, data["runProfile"], credential,
                               *funding_loss, manifest["bootstrapMs"], deadline, environment, peer=provider,
                               funding_window=funding_window, funding_budget_ms=funding_budget_ms,
                               funding_ack_loss_pins=preflight["fundingAckLossTranscriptPins"])
            require(stopped["status"] == FUNDING_ACK_LOSS_BUYER_STATUS and stopped["childObservedLive"] is False)
        elif refusal is not None:
            attempt["stage"] = HANDOFF_REFUSAL_PHASE
            refused = exchange(node, repo, outdir, HANDOFF_REFUSAL_PHASE, data["runProfile"], credential,
                               *refusal, manifest["bootstrapMs"], deadline, environment, peer=provider,
                               funding_window=funding_window, funding_budget_ms=funding_budget_ms)
            require(refused["status"] == HANDOFF_REFUSAL_STATUS and refused["childObservedLive"] is False
                    and refused["fundingWindowRefused"] is False and refused["fundingBudgetRefused"] is False
                    and refused["fundingSubmitBytesWritten"] == len(commands[FUNDING_SUBMIT_COMMAND]))
        else:
            attempt["stage"] = "buyer-run"
            run = exchange(node, repo, outdir, "run", data["runProfile"], credential,
                           commands, expected, manifest["bootstrapMs"], deadline, environment, peer=provider,
                           receipts=receipts, prepare_observer=prepare_observer, funding_window=funding_window,
                           funding_budget_ms=funding_budget_ms)
            require(run["status"] == "PROCESS_PROTOCOL_PASS" and run["childObservedLive"] is False
                    and run["providerObserverPreparedBeforeActivation"] is True and run["fundingWindowRefused"] is False
                    and run["fundingBudgetRefused"] is False
                    and run["fundingSubmitBytesWritten"] == len(commands[FUNDING_SUBMIT_COMMAND]))
            require(len(receipts) == len(set(receipts)) == preflight["distinctRequests"])
            # No further buyer command, credential or economic operation.
            attempt["stage"] = "service-negatives"
            verify_sources(repo, manifest["sourcePins"]); require(binary_pin(node) == expected_node)
            provider.require_running()
            negative_payload = json.dumps({k: data[k].decode("utf-8") for k in NEGATIVE_INPUT}, ensure_ascii=True, separators=(",", ":")).encode()
            bounded_stage(node, repo, outdir, negative_payload, deadline, environment, "service-negatives", peer=provider)
            negative = json.loads(checked(outdir / "service-negatives.stdout.private.json", 4096, True))
            require(negative["version"] == 6 and negative["status"] == "SERVICE_NEGATIVE_REPLIES_MATCHED"
                    and negative["selectionDigest"] == preflight["negativeSelectionDigest"] and negative["negativeRequests"] == 3
                    and [row["kind"] for row in negative["observations"]] == preflight["negativeRequestKinds"]
                    and all(row["statusCode"] == 401 for row in negative["observations"])
                    and negative["authority"] == "NONE" and negative["mayDispatchFunding"] is False
                    and negative["additionalGrant"] is False and negative["mayRetry"] is False
                    and negative["physicalRelease"] == "NOT_ESTABLISHED")
        attempt["stage"] = "provider-close"
        provider.close(activated=refusal is None and funding_loss is None)
    finally:
        credential[:] = b"\0" * len(credential)
        tls[:] = b"\0" * len(tls)
        provider.dispose()
    require(provider.report["status"] == "PROVIDER_PROCESS_PROTOCOL_PASS" and provider.report["childObservedLive"] is False)
    if funding_loss is not None:
        attempt["stage"] = FUNDING_ACK_LOSS_LEDGER_STAGE
        observation = pre_grant_ledger_stage(node, repo, outdir, data, deadline, environment,
                                             expected_node, manifest["sourcePins"], ledger_expectation,
                                             FUNDING_ACK_LOSS_LEDGER_STAGE, cutpoint_receipt=provider.funding_loss_receipt,
                                             buyer_report=stopped, provider_report=provider.report)
        attempt["stage"] = "result"
        require(time.monotonic() < deadline)
        save(outdir / "funding-ack-loss-result.private.json", {
            "version": 1, "status": FUNDING_ACK_LOSS_STATUS, "inputSelection": input_selection,
            "preflightPin": selected["preflightPin"], "buyer": stopped, "provider": provider.report,
            "cutpoint": provider.funding_loss_receipt, "observation": observation,
            "recoveryFileIdentitiesMatched": True, "authority": "NONE", "physicalRelease": "NOT_ESTABLISHED",
            "automaticRetries": 0, "G1Acceptance": "NOT_ESTABLISHED", "G2Acceptance": "NOT_ESTABLISHED", **funding_spv,
        })
        return
    if refusal is not None:
        attempt["stage"] = HANDOFF_REFUSAL_LEDGER_STAGE
        observation = pre_grant_ledger_stage(node, repo, outdir, data, deadline, environment,
                                             expected_node, manifest["sourcePins"], ledger_expectation,
                                             HANDOFF_REFUSAL_LEDGER_STAGE)
        attempt["stage"] = "result"
        require(time.monotonic() < deadline)
        save(outdir / "handoff-refusal-result.private.json", {
            "version": 3, "status": HANDOFF_REFUSAL_STATUS, "inputSelection": input_selection,
            "handoffRefusalPins": preflight["handoffRefusalPins"], "buyer": refused, "provider": provider.report,
            "providerLedger": observation["ledger"], "providerIntake": observation["providerIntake"],
            "payerFunding": observation["payerFunding"], "snapshotAtomicAcrossStores": False,
            "recoveryFileIdentitiesMatched": True,
            "authority": "NONE", "physicalRelease": "NOT_ESTABLISHED", "automaticRetries": 0,
            "G1Acceptance": "NOT_ESTABLISHED", "G2Acceptance": "NOT_ESTABLISHED", **funding_spv,
        })
        return
    attempt["stage"] = "ledger-before"
    databases = recovery_databases(data)
    recovery_files = tuple(databases.values())
    selected_files = recovery_file_identities(recovery_files)
    ledger_payload = json.dumps({k: data[k].decode("utf-8") for k in PROVIDER_INPUT}, ensure_ascii=True, separators=(",", ":")).encode()
    before = ledger_stage(node, repo, outdir, ledger_payload, deadline, environment, "ledger-before",
                          expected_node, manifest["sourcePins"], ledger_expectation)
    receipt_digest = pin(canonical_line([code.decode("ascii") for code in receipts])[:-1])["sha256"]
    require(before["ledger"]["receiptCodesDigest"] == receipt_digest)
    attempt["stage"] = "recovery"
    verify_sources(repo, manifest["sourcePins"])
    require(binary_pin(node) == expected_node)
    require(recovery_file_identities(recovery_files) == selected_files)
    recovery = exchange(node, repo, outdir, "recovery", data["recoveryProfile"], None, [],
                        [receipt_reply(data["recoveryReply"], receipts[0])], manifest["bootstrapMs"], deadline, environment)
    require(recovery["status"] == "PROCESS_PROTOCOL_PASS" and recovery["childObservedLive"] is False)
    require(recovery_file_identities(recovery_files) == selected_files)
    attempt["stage"] = "ledger-after"
    after = ledger_stage(node, repo, outdir, ledger_payload, deadline, environment, "ledger-after",
                         expected_node, manifest["sourcePins"], ledger_expectation)
    require(before == after)
    require(recovery_file_identities(recovery_files) == selected_files and time.monotonic() < deadline)
    attempt["stage"] = "result"
    save(outdir / "result.private.json", {"version": 17, "status": "PUBLIC_OFFER_REFUSAL_PROVIDER_NEGATIVES_LEDGER_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED",
         "inputSelection": input_selection, "preflight": preflight,
         "applicationProcesses": 3, "publicOfferRefusalProcesses": 1, "publicOfferRefusal": offer_refusal, "preflightProcesses": 1, "ledgerProbeProcesses": 2, "ledgerPayerSpendingAndSignerObservation": after,
         "recoveryDatabaseRoles": list(databases), "recoveryFileIdentitiesMatched": True, "recoveryRollbackJournalMetadataMatched": True,
         "providerProcesses": 1, "journalSetupProcesses": 1, "providerActivationCommands": 1, "providerCloseBeforeLedger": True,
         "observerPreparationProcesses": 1, "providerObserverPreparedBeforeActivation": True,
         "negativeProbeProcesses": 1, "serviceNegativeObservation": negative, "negativeRequests": 3,
         "executionReceiptCodesDigest": receipt_digest,
         "changedOfferAcceptance": "NOT_ESTABLISHED", "differentPaymentIdentityAcceptance": "NOT_ESTABLISHED",
         "signalsSent": 0, "automaticRetries": 0, "G1Acceptance": "NOT_ESTABLISHED", "G2Acceptance": "NOT_ESTABLISHED",
         **funding_spv})


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # Raw data, private paths, credentials, proofs and exception text stay private.
        marker = {
            "--check-installation": "API_CREDIT_INSTALLATION_CHECK_REFUSED",
            "--check-fixture-inputs": "API_CREDIT_FIXTURE_INPUTS_CHECK_REFUSED",
            FIXTURE_PREFLIGHT_MODE: "API_CREDIT_FIXTURE_PREFLIGHT_CHECK_REFUSED",
            "--check-funding-spv-bundle": "API_CREDIT_FUNDING_SPV_BUNDLE_CHECK_UNKNOWN",
            "--emit-source-pins": "API_CREDIT_SOURCE_PIN_SELECTION_REFUSED",
            HANDOFF_REFUSAL_MODE: "API_CREDIT_LINUX_HANDOFF_PAYMENT_HASH_REFUSAL_UNKNOWN",
            FUNDING_ACK_LOSS_MODE: "API_CREDIT_LINUX_FUNDING_ACK_LOSS_UNKNOWN",
        }.get(sys.argv[1] if len(sys.argv) > 1 else "", "API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN")
        print(marker, file=sys.stderr)
        sys.exit(1)
