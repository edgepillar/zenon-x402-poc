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
        "providerProfile": 262144, "providerJournalProfile": 8192, "providerActivation": 1024,
        "negativeProfile": 8192, "offerRefusalProfile": 8192, "observerPreparation": 262144}
FILES = {"runProfile": "run-profile.json", "commands": "run-commands.jsonl",
         "runReplies": "run-replies.jsonl", "recoveryProfile": "recovery-profile.json",
         "recoveryReply": "recovery-reply.jsonl", "ledgerProfile": "ledger-profile.json", "signerProfile": "signer-profile.json", "credential": "credential.bin",
         "providerProfile": "provider-profile.json", "providerJournalProfile": "provider-journal-profile.json",
         "providerActivation": "provider-activation.json", "providerTls": "provider-tls.bin",
         "negativeProfile": "negative-profile.json", "offerRefusalProfile": "offer-refusal-profile.json",
         "observerPreparation": "observer-preparation.json"}
MANIFEST_CAP = 262144
PRIVATE_FIXTURE_SIZES = {"credential": (32, 32), "providerTls": (10, 131080)}
ENTRY = "src/api-credit-cli.js"
PROVIDER_ENTRY = "src/issued-provider-cli.js"
SERVICE_LOSS_PROVIDER_ENTRY = "qualification/api-credit-linux-service-loss-provider.mjs"
SERVICE_LOSS_DOWNSTREAM = "qualification/api-credit-linux-service-loss-downstream.mjs"
LOSS_RESPONSE_ADAPTER = "qualification/api-credit-linux-loss-response.mjs"
FUNDING_LOSS_PROVIDER_ENTRY = "qualification/api-credit-linux-funding-loss-provider.mjs"
FUNDING_LOSS_DOWNSTREAM = "qualification/api-credit-linux-funding-loss-downstream.mjs"
ACCEPTANCE_ENTRY = "qualification/api-credit-linux-acceptance.py"
PREFLIGHT = "qualification/api-credit-linux-acceptance-preflight.mjs"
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
OBSERVATION_PRODUCER = "src/service-credit-zenon-funding-observation-producer.js"
CATALOG_PROFILES = {
    "src/api-credit-module-catalog.json": (ENTRY, "src/api-credit-native-package-admission.js"),
    "src/issued-provider-module-catalog.json": (PROVIDER_ENTRY, "src/issued-provider-native-package-admission.js"),
}
ADMISSION_PATHS = {admission for _, admission in CATALOG_PROFILES.values()}
FIRST_SERVICE_REPLY = 4
FUNDING_SUBMIT_INDEX = 2
EXECUTION_RECEIPT_TEMPLATE = b"sha256:" + b"0" * 64
BASE_INPUT = ("runProfile", "commands", "runReplies", "recoveryProfile", "recoveryReply", "ledgerProfile", "signerProfile")
PROVIDER_INPUT = BASE_INPUT + ("providerProfile", "providerJournalProfile", "providerActivation")
NEGATIVE_INPUT = PROVIDER_INPUT + ("negativeProfile",)
CLEAN_LEDGER_STAGES = ("ledger-before", "ledger-after")
SERVICE_LOSS_LEDGER_STAGES = ("service-loss-ledger-before", "service-loss-ledger-after")
FUNDING_ACK_LOSS_LEDGER_STAGE = "funding-ack-loss-ledger"
FUNDING_ACK_LOSS_PHASE = "funding-ack-loss"
FUNDING_ACK_LOSS_BUYER_STATUS = "FUNDING_ACK_LOSS_BUYER_STOP_OBSERVED"
FUNDING_ACK_LOSS_MODE = "--execute-funding-ack-loss"
SERVICE_COMMIT_LOSS_PHASE = "service-commit-loss"
SERVICE_COMMIT_LOSS_MARKER = b"API_CREDIT_OPERATOR_CLOSE_UNKNOWN\n"
SERVICE_COMMIT_LOSS_BUYER_STATUS = "SERVICE_COMMIT_LOSS_BUYER_STOP_OBSERVED"
SERVICE_COMMIT_LOSS_MODE = "--execute-service-commit-loss"
HANDOFF_REFUSAL_PHASE = "handoff-payment-hash-refusal"
HANDOFF_REFUSAL_MODE = "--execute-" + HANDOFF_REFUSAL_PHASE
HANDOFF_REFUSAL_BUYER_STATUS = "HANDOFF_PAYMENT_HASH_REFUSAL_OBSERVED"
HANDOFF_REFUSAL_LEDGER_STAGE = "handoff-refusal-ledger"
EXECUTION_MODES = {
    "--execute-candidate": (9, None),
    SERVICE_COMMIT_LOSS_MODE: (10, "SERVICE_COMMIT_LOSS"),
    FUNDING_ACK_LOSS_MODE: (11, "FUNDING_ACK_LOSS"),
    HANDOFF_REFUSAL_MODE: (12, "HANDOFF_PAYMENT_HASH_REFUSAL"),
}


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


def require(condition):
    if not condition:
        raise ValueError("API_CREDIT_LINUX_ACCEPTANCE_REFUSED")


def identity(s):
    return (s.st_dev, s.st_ino, s.st_uid, s.st_mode, s.st_size, s.st_mtime_ns)


def recovery_file_identities(paths):
    identities = []
    uid = os.getuid()
    for path in paths:
        require(path.is_absolute() and ".." not in path.parts)
        for ancestor in reversed(path.parents):
            require(stat.S_ISDIR(ancestor.lstat().st_mode))
        status = path.lstat()
        require(stat.S_ISREG(status.st_mode) and stat.S_IMODE(status.st_mode) == 0o600
                and status.st_uid == uid and status.st_nlink == 1)
        identities.append((*identity(status), status.st_ctime_ns))
    require(len({observed[:2] for observed in identities}) == len(paths))
    return tuple(identities)


def checked(path, cap, private=False):
    path = Path(path)
    require(path.is_absolute())
    for parent in (path, *path.parents):
        require(not stat.S_ISLNK(parent.lstat().st_mode))
    s = path.lstat()
    require(stat.S_ISREG(s.st_mode) and s.st_nlink == 1 and s.st_uid == os.getuid() and s.st_size <= cap)
    if private:
        require(s.st_mode & 0o077 == 0)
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


def source_cap(name):
    return MANIFEST_CAP if name in CATALOG_PROFILES else 2097152


def is_sha256(value):
    return type(value) is str and re.fullmatch(r"[a-f0-9]{64}", value) is not None


def require_pin(row, minimum, maximum):
    require(type(row) is dict and set(row) == {"bytes", "sha256"}
            and type(row["bytes"]) is int and minimum <= row["bytes"] <= maximum
            and is_sha256(row["sha256"]))


def source_pin_details(row):
    require(type(row) is dict and set(row) == {"path", "bytes", "sha256"})
    name = row["path"]
    require(type(name) is str and "\\" not in name and "\0" not in name
            and all(part not in ("", ".", "..") for part in name.split("/")))
    details = {"bytes": row["bytes"], "sha256": row["sha256"]}
    require_pin(details, 0, source_cap(name))
    return name, details


def unique_json_members(pairs):
    selected = {}
    for key, value in pairs:
        require(key not in selected)
        selected[key] = value
    return selected


def catalog_selection(raw, entry):
    catalog = json.loads(raw, object_pairs_hook=unique_json_members)
    require(type(catalog) is dict and type(catalog.get("version")) is int and catalog["version"] == 1
            and type(catalog.get("rows")) is list and 1 <= len(catalog["rows"]) <= 1024)
    selected, folded_paths = {}, set()
    for row in catalog["rows"]:
        require(type(row) is dict)
        name, details = source_pin_details({key: row.get(key) for key in ("path", "bytes", "sha256")})
        folded = name.lower()
        require(folded not in folded_paths)
        selected[name] = details
        folded_paths.add(folded)
    require(entry in selected and "package.json" in selected)
    return selected


def required_source_paths(service_loss, funding_loss):
    paths = {
        ENTRY, PROVIDER_ENTRY, ACCEPTANCE_ENTRY, PREFLIGHT, CONTRACT, LEDGER_CONTRACT, BUDGET_CONTRACT, SIGNER_CONTRACT,
        LEDGER_PROBE, PROVIDER_CONTRACT, NEGATIVE_CONTRACT, NEGATIVE_REPLY, NEGATIVE_PROBE, OFFER_REFUSAL_CONTRACT,
        OBSERVER_PREPARATION, OBSERVATION_PRODUCER,
        "src/api-credit-module-source-guard.js", "src/api-credit-service-command.js",
        *CATALOG_PROFILES, *ADMISSION_PATHS,
    }
    if service_loss or funding_loss:
        paths.update({SERVICE_LOSS_PROVIDER_ENTRY, SERVICE_LOSS_DOWNSTREAM, LOSS_RESPONSE_ADAPTER})
    if funding_loss:
        paths.update({FUNDING_LOSS_PROVIDER_ENTRY, FUNDING_LOSS_DOWNSTREAM})
    return paths


def verify_sources(repo, rows, *, service_loss=False, funding_loss=False, check_packages=True):
    require(type(rows) is list and 3 <= len(rows) <= 1024)
    catalogs = {}
    admissions = {}
    pins = {}
    for row in rows:
        name, details = source_pin_details(row)
        require(name not in pins)
        pins[name] = details
        if not check_packages and name.startswith("node_modules/"):
            continue
        data = checked(repo / name, source_cap(name))
        require(pin(data) == details)
        if name in CATALOG_PROFILES:
            catalogs[name] = data
        elif name in ADMISSION_PATHS:
            admissions[name] = data
    require(required_source_paths(service_loss, funding_loss).issubset(pins))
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
        selected = catalog_selection(raw, entry)
        require(all(pins.get(name) == details for name, details in selected.items()))
        # Each runtime resolves package scopes against its own catalog.
        scopes = {str(parent / "package.json") for name in selected
                  if check_packages or not name.startswith("node_modules/") for parent in PurePosixPath(name).parents}
        for scope in sorted(scopes - selected.keys()):
            try:
                (repo / scope).lstat()
            except FileNotFoundError:
                continue
            require(False)


def source_pin_plan(repo, execution_mode):
    require(type(execution_mode) is str and execution_mode in EXECUTION_MODES)
    service_loss = execution_mode == SERVICE_COMMIT_LOSS_MODE
    funding_loss = execution_mode == FUNDING_ACK_LOSS_MODE
    pins = {}
    for path, (entry, _) in CATALOG_PROFILES.items():
        raw = checked(repo / path, source_cap(path))
        pins[path] = pin(raw)
        for name, details in catalog_selection(raw, entry).items():
            require(name == "package.json" or name.startswith(("src/", "node_modules/")))
            require(pins.setdefault(name, details) == details)
    for name in sorted(required_source_paths(service_loss, funding_loss) - pins.keys()):
        pins[name] = pin(checked(repo / name, source_cap(name)))
    require(len({name.lower() for name in pins}) == len(pins))
    rows = [dict(path=name, **pins[name]) for name in sorted(pins)]
    verify_sources(repo, rows, service_loss=service_loss, funding_loss=funding_loss, check_packages=False)
    return rows


def validate_manifest(manifest, execution_mode):
    version, scenario = EXECUTION_MODES[execution_mode]
    fields = {"version", "node", "repository", "sourcePins", "fixturePins", "bootstrapMs", "totalMs"}
    if scenario is not None:
        fields.add("scenario")
    require(type(manifest) is dict and set(manifest) == fields and type(manifest["version"]) is int
            and manifest["version"] == version and manifest.get("scenario") == scenario)
    require(type(manifest["bootstrapMs"]) is int and 1 <= manifest["bootstrapMs"] <= 60000)
    require(type(manifest["totalMs"]) is int and 1 <= manifest["totalMs"] <= 120000)
    node = manifest["node"]
    require(type(node) is dict and set(node) == {"path", "bytes", "sha256"}
            and type(node["path"]) is str and "\0" not in node["path"] and Path(node["path"]).is_absolute())
    require_pin({"bytes": node["bytes"], "sha256": node["sha256"]}, 1, 268435456)
    fixtures = manifest["fixturePins"]
    require(type(fixtures) is dict and set(fixtures) == set(FILES))
    for name, cap in CAPS.items():
        require_pin(fixtures[name], 1, cap)
    for name, (minimum, maximum) in PRIVATE_FIXTURE_SIZES.items():
        require_pin(fixtures[name], minimum, maximum)


def prepare_candidate_manifest(repo, selection):
    require(type(selection) is dict and set(selection) == {
        "version", "executionMode", "node", "fixturePins", "sourcePinsSha256", "bootstrapMs", "totalMs",
    } and type(selection["version"]) is int and selection["version"] == 1)
    mode = selection["executionMode"]
    require(type(mode) is str and mode in EXECUTION_MODES and is_sha256(selection["sourcePinsSha256"]))
    version, scenario = EXECUTION_MODES[mode]
    manifest = dict(version=version, repository=str(repo), sourcePins=[],
                    **{key: selection[key] for key in ("node", "fixturePins", "bootstrapMs", "totalMs")})
    if scenario is not None:
        manifest["scenario"] = scenario
    validate_manifest(manifest, mode)
    rows = source_pin_plan(repo, mode)
    require(pin(canonical_line(rows))["sha256"] == selection["sourcePinsSha256"])
    manifest["sourcePins"] = rows
    raw = canonical_line(manifest)
    require(len(raw) <= MANIFEST_CAP)
    return raw


def read_candidate_manifest(scratch, manifest_path, execution_mode, expected_digest):
    require(scratch.is_absolute() and scratch.is_dir() and scratch.stat().st_uid == os.getuid()
            and scratch.stat().st_mode & 0o077 == 0)
    require(manifest_path.parent == scratch)
    raw = checked(manifest_path, MANIFEST_CAP, True)
    if expected_digest is not None:
        require(pin(raw)["sha256"] == expected_digest)
    manifest = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_json_members)
    validate_manifest(manifest, execution_mode)
    return manifest


def fixture_paths(scratch, data):
    # A future approved synthetic fixture may only select databases inside
    # this task's own scratch, never an existing operator/user data directory.
    run = json.loads(data["runProfile"]); recovery = json.loads(data["recoveryProfile"])
    paths = [run["configuration"]["storeOptions"][k] for k in ("databasePath", "allowedRoot")]
    paths += [run["spendingFile"]["storageProfile"]["databasePath"], run["spendingFile"]["allowedRoot"]]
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
        for ancestor in (path, *path.parents):
            if ancestor.exists() or ancestor.is_symlink():
                require(not stat.S_ISLNK(ancestor.lstat().st_mode))
    databases = [run["configuration"]["storeOptions"]["databasePath"], run["spendingFile"]["storageProfile"]["databasePath"],
                 provider["serviceStore"]["databasePath"], provider["intakeStore"]["databasePath"]]
    require(len(set(databases)) == 4 and all(not Path(path).exists() for path in databases))
    require(not Path(provider["journal"]["directory"]).exists())
    observer_root = Path(provider["funding"]["observerRoot"])
    require(observer_root.is_dir() and observer_root.stat().st_uid == os.getuid()
            and observer_root.stat().st_mode & 0o077 == 0 and next(observer_root.iterdir(), None) is None)


def bounded_stage(node, repo, outdir, payload, deadline, environment, stage, peer=None):
    # Popen.communicate/run timeout helpers are deliberately avoided: run's
    # timeout can kill the child, and communicate accumulates complete output.
    entries = {"preflight": [PREFLIGHT], **{name: [LEDGER_PROBE] for name in CLEAN_LEDGER_STAGES},
               "service-negatives": [NEGATIVE_PROBE], "observer-preparation": [OBSERVER_PREPARATION],
               **{name: [LEDGER_PROBE, "--service-commit-loss"] for name in SERVICE_LOSS_LEDGER_STAGES},
               FUNDING_ACK_LOSS_LEDGER_STAGE: [LEDGER_PROBE, "--funding-ack-loss"],
               HANDOFF_REFUSAL_LEDGER_STAGE: [LEDGER_PROBE, "--handoff-refusal"]}
    require(stage in entries)
    require((peer is not None) == (stage in ("service-negatives", "observer-preparation")))
    require(time.monotonic() < deadline)
    if stage != "preflight":
        remaining = int((deadline - time.monotonic()) * 1000)
        require(1 <= remaining <= 120000)
        payload = json.dumps({"version": 1, "maximumOpenMs": remaining, "selection": json.loads(payload)},
                             ensure_ascii=True, separators=(",", ":")).encode()
    args = [str(node), *entries[stage]]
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
            child = subprocess.Popen(args, cwd=repo, env=environment,
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                     close_fds=True, shell=False)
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
            report["outputEOF"] = True
            remaining = deadline - time.monotonic()
            require(remaining > 0)
            child_exit = child.wait(timeout=remaining)
            report.update(childExit=child_exit, childObservedLive=False)
            require(time.monotonic() < deadline and offset == len(payload)
                    and not report["inputPipeClosedEarly"] and child_exit == 0)
            require(stage != "preflight" or sizes["stderr"] == 0)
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
    require(stage in (*CLEAN_LEDGER_STAGES, *SERVICE_LOSS_LEDGER_STAGES, FUNDING_ACK_LOSS_LEDGER_STAGE, HANDOFF_REFUSAL_LEDGER_STAGE))
    verify_sources(repo, source_pins); require(binary_pin(node) == expected_node)
    bounded_stage(node, repo, outdir, payload, deadline, environment, stage)
    raw = checked(outdir / (stage + ".stdout.private.json"), 4096, True)
    if stage in SERVICE_LOSS_LEDGER_STAGES:
        return validate_service_loss_ledger_observation(raw, expectation)
    if stage == FUNDING_ACK_LOSS_LEDGER_STAGE:
        return validate_funding_ack_loss_observation(raw, expectation)
    if stage == HANDOFF_REFUSAL_LEDGER_STAGE:
        return validate_handoff_refusal_observation(raw, expectation)
    return validate_ledger_observation(raw, expectation)


def validate_provider_intake(intake, expectation, *, acknowledgement_lost=False):
    fields = {"status", "originals", "transactionHash", "boundRowDigest",
            "officialRecordSha256", "officialPhase", "purchaseRequirementsSha256", "paymentPayloadSha256",
            "atomicSnapshot", "storeCloseReturned", "authority"}
    if acknowledgement_lost:
        fields.add("officialObservations")
    require(type(intake) is dict and set(intake) == fields)
    if acknowledgement_lost:
        require(type(intake["officialObservations"]) is int and intake["officialObservations"] == 0
                and intake["officialPhase"] in ("PENDING", "SETTLED"))
    else:
        require(intake["officialPhase"] == "SETTLED")
    require(intake["status"] == "PROVIDER_ORIGINAL_INTAKE_MATCHED" and type(intake["originals"]) is int
            and intake["originals"] == 1
            and intake["transactionHash"] == expectation["transactionHash"]
            and intake["purchaseRequirementsSha256"] == expectation["purchaseRequirementsSha256"]
            and intake["paymentPayloadSha256"] == expectation["paymentPayloadSha256"]
            and intake["atomicSnapshot"] is True and intake["storeCloseReturned"] is True
            and intake["authority"] == "NONE"
            and type(intake["boundRowDigest"]) is str and re.fullmatch(r"sha256:[a-f0-9]{64}", intake["boundRowDigest"])
            and type(intake["officialRecordSha256"]) is str and re.fullmatch(r"[a-f0-9]{64}", intake["officialRecordSha256"]))


def validate_signer_history(signer):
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
    selection_digest = expectation["signerSelectionDigest"]
    total_units = expectation["totalUnits"]
    require(observed["version"] == 6 and observed["status"] == "LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED"
            and observed["selectionDigest"] == selection_digest
            and observed["providerSelectionDigest"] == expectation["providerSelectionDigest"]
            and observed["snapshotAtomicAcrossStores"] is False and observed["authority"] == "NONE"
            and observed.get("G1Acceptance") == observed.get("G2Acceptance") == "NOT_ESTABLISHED")
    validate_provider_intake(observed["providerIntake"], expectation)
    ledger, spending, signer = (observed[name] for name in ("ledger", "spending", "signer"))
    for section, digests in ((ledger, ("ledgerDigest", "executionDigest", "receiptCodesDigest")),
                             (spending, ("spendingDigest",)), (signer, ("historyDigest", "grantQueryRecordSha256"))):
        require(all(type(section.get(key)) is str and re.fullmatch(r"[a-f0-9]{64}", section[key]) for key in digests))
    require(ledger["status"] == "LEDGER_OBSERVATION_MATCHED" and ledger["storeCloseReturned"] is True
            and ledger["selectionDigest"] == expectation["ledgerSelectionDigest"]
            and ledger["authority"] == "NONE" and ledger["grants"] == 1
            and ledger["requests"] == ledger["successfulExecutions"] == 100
            and type(ledger.get("revision")) is int and ledger["revision"] > 0
            and all(type(ledger.get(key)) is int for key in ("totalUnits", "availableUnits", "consumedUnits", "heldUnits"))
            and ledger["totalUnits"] == total_units and ledger["availableUnits"] == total_units - 100
            and ledger["consumedUnits"] == 100 and ledger["heldUnits"] == 0 and ledger.get("mayDispatchService") is False
            and ledger["physicalRelease"] == "NOT_ESTABLISHED" and ledger["atomicSnapshot"] is True)
    payer = observed["payerHistory"]
    require(type(payer) is dict and set(payer) == {"status", "requests", "fundingCheckpointSha256",
            "historyDigest", "ownerEpoch", "storeCloseReturned", "authority"})
    require(payer["status"] == "PAYER_REQUEST_HISTORY_MATCHED" and type(payer["requests"]) is int
            and payer["requests"] == ledger["requests"] and payer["storeCloseReturned"] is True
            and payer["authority"] == "NONE" and type(payer["ownerEpoch"]) is int
            and 1 <= payer["ownerEpoch"] <= 9007199254740991
            and payer["fundingCheckpointSha256"] == expectation["fundingCheckpointSha256"]
            and type(payer["historyDigest"]) is str and re.fullmatch(r"sha256:[a-f0-9]{64}", payer["historyDigest"]))
    require(spending["status"] == "SPENDING_OBSERVATION_MATCHED" and spending["selectionDigest"] == selection_digest
            and spending["budgetSelectionDigest"] == expectation["budgetSelectionDigest"]
            and spending["storeCloseReturned"] is True and spending["authority"] == "NONE"
            and spending["records"] == spending["spent"] == 1 and spending["unresolved"] == 0
            and type(spending.get("revision")) is int and spending["revision"] >= 2
            and spending["physicalRelease"] == "NOT_ESTABLISHED" and spending["atomicSnapshot"] is False
            and spending["daySource"] == "RECORDED_HISTORY_ONLY" and spending["mayPrepareFunding"] is False
            and spending["mayDispatchService"] is False)
    validate_signer_history(signer)
    return observed


def validate_handoff_refusal_observation(raw, expectation):
    observed = json.loads(raw)
    fixed = dict(version=1, status="HANDOFF_REFUSAL_STOPPED_PROVIDER_MATCHED",
                 providerSelectionDigest=expectation["providerSelectionDigest"], snapshotAtomicAcrossStores=False,
                 authority="NONE", G1Acceptance="NOT_ESTABLISHED")
    require(type(observed) is dict and canonical_line(observed) == raw
            and set(observed) == set(fixed) | {"ledger", "providerIntake"}
            and canonical_line({name: observed[name] for name in fixed}) == canonical_line(fixed))
    validate_provider_intake(observed["providerIntake"], expectation, acknowledgement_lost=True)
    ledger = observed["ledger"]
    original = dict(version=1, status="HANDOFF_REFUSAL_PROVIDER_LEDGER_MATCHED", revision=2,
                    selectionDigest=expectation["ledgerSelectionDigest"], offers=1, grants=0, requests=0, executions=0,
                    atomicSnapshot=True, storeCloseReturned=True, authority="NONE", physicalRelease="NOT_ESTABLISHED")
    require(type(ledger) is dict and set(ledger) == set(original) | {"ledgerDigest", "executionDigest"}
            and canonical_line({key: ledger[key] for key in original}) == canonical_line(original)
            and all(type(ledger[key]) is str and re.fullmatch(r"[a-f0-9]{64}", ledger[key])
                    for key in ("ledgerDigest", "executionDigest")))
    return observed


def validate_funding_ack_loss_observation(raw, expectation):
    observed = json.loads(raw)
    require(type(observed) is dict and canonical_line(observed) == raw)
    fixed = dict(version=1, status="FUNDING_ACK_LOSS_STOPPED_ORIGINAL_OBSERVATIONS_MATCHED",
                 selectionDigest=expectation["signerSelectionDigest"], providerSelectionDigest=expectation["providerSelectionDigest"],
                 snapshotAtomicAcrossStores=False, authority="NONE", maySubmitFunding=False, mayActivateGrant=False,
                 mayDispatchService=False, G2Acceptance="NOT_ESTABLISHED")
    sections = {"ledger", "providerIntake", "settlementJournal", "payerFunding", "spending", "signer"}
    require(set(observed) == set(fixed) | sections
            and canonical_line({name: observed[name] for name in fixed}) == canonical_line(fixed))
    validate_provider_intake(observed["providerIntake"], expectation, acknowledgement_lost=True)
    journal = observed["settlementJournal"]
    selected_journal = dict(status="FUNDING_ACK_LOSS_SETTLEMENT_JOURNAL_MATCHED", schemaVersion=1,
                            originalSha256=expectation["fundingJournalOriginalSha256"], authority="NONE",
                            currentCanonicality="NOT_ESTABLISHED")
    require(type(journal) is dict and set(journal) == set(selected_journal) | {"revision", "records", "evidenceState", "recordSha256"}
            and canonical_line({name: journal[name] for name in selected_journal}) == canonical_line(selected_journal)
            and type(journal["revision"]) is int and 0 <= journal["revision"] <= 9007199254740991
            and type(journal["records"]) is int and journal["records"] in (0, 1))
    if journal["records"] == 0:
        require(observed["providerIntake"]["officialPhase"] == "PENDING"
                and journal["revision"] == 0 and journal["evidenceState"] is None and journal["recordSha256"] is None)
    else:
        require(journal["revision"] > 0 and type(journal["recordSha256"]) is str
                and re.fullmatch(r"[a-f0-9]{64}", journal["recordSha256"])
                and journal["evidenceState"] in ("VALIDATED", "SUBMISSION_OUTCOME_UNKNOWN", "SUBMISSION_ACKNOWLEDGED", "MOMENTUM_INCLUDED")
                and (observed["providerIntake"]["officialPhase"] != "SETTLED" or journal["evidenceState"] == "MOMENTUM_INCLUDED"))
    expected_payer = dict(status="FUNDING_ACK_LOSS_PAYER_ORIGINAL_MATCHED", localStatus="OUTCOME_UNKNOWN", revision=3,
                          paymentHash=expectation["transactionHash"], fundingCheckpointSha256=expectation["fundingCheckpointSha256"],
                          serviceRecordsAbsent=True, ambiguityLatched=True, storeCloseObserved=True, authority="NONE")
    require(canonical_line(observed["payerFunding"]) == canonical_line(expected_payer))
    expected_ledger = dict(version=1, status="FUNDING_ACK_LOSS_PROVIDER_LEDGER_MATCHED",
                           selectionDigest=expectation["ledgerSelectionDigest"], revision=2, offers=1, grants=0,
                           requests=0, executions=0, atomicSnapshot=True, authority="NONE",
                           physicalRelease="NOT_ESTABLISHED", storeCloseReturned=True)
    amount = expectation["fundingAmount"]
    require(type(amount) is str and re.fullmatch(r"[1-9][0-9]{0,76}", amount))
    expected_spending = dict(spendingAcceptanceVersion=1, status="FUNDING_ACK_LOSS_SPENDING_MATCHED",
                             selectionDigest=expectation["signerSelectionDigest"], budgetSelectionDigest=expectation["budgetSelectionDigest"],
                             revision=2, records=1, spent=0, unresolved=1, totalExposure=amount, dailyExposure=amount,
                             daySource="RECORDED_HISTORY_ONLY", authority="NONE", mayPrepareFunding=False, mayDispatchService=False,
                             atomicSnapshot=False, physicalRelease="NOT_ESTABLISHED", storeCloseReturned=True,
                             G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED")
    for name, expected, extras in (("ledger", expected_ledger, {"ledgerDigest", "executionDigest"}),
                                  ("spending", expected_spending, {"spendingDigest", "observationDay"})):
        actual = observed[name]
        require(type(actual) is dict and set(actual) == set(expected) | extras
                and canonical_line({key: actual[key] for key in expected}) == canonical_line(expected))
    day = observed["spending"]["observationDay"]
    require(type(day) is int and 0 <= day <= 9007199254740991)
    signer = observed["signer"]
    require(type(signer) is dict and set(signer) == {"signerAcceptanceVersion", "status", "historyDigest", "grantQueryRecordSha256",
            "existingFileProfile", "sharedExistingFileOwner", "storeCloseReturned", "agePolicyCheckedByOwner", "authority",
            "mayStartPayment", "maySignPayment", "mayDispatchFunding", "mayDispatchService", "automaticRetry",
            "signatureValidation", "physicalRelease", "signerResponseLoss"}
            and type(signer["signerAcceptanceVersion"]) is int and signer["signerAcceptanceVersion"] == 1)
    for section, digests in ((observed["ledger"], ("ledgerDigest", "executionDigest")), (observed["spending"], ("spendingDigest",)),
                             (signer, ("historyDigest", "grantQueryRecordSha256"))):
        require(all(type(section.get(key)) is str and re.fullmatch(r"[a-f0-9]{64}", section[key]) for key in digests))
    validate_signer_history(signer)
    return observed


def validate_funding_ack_loss_stop(buyer, provider, receipt, transcript_pins, cutpoint_pin, transaction_hash):
    expected_buyer = dict(phase=FUNDING_ACK_LOSS_PHASE, status=FUNDING_ACK_LOSS_BUYER_STATUS,
                          childExit=4, childObservedLive=False, outputEOF=True, stdoutBytes=0, signalsSent=0, retries=0,
                          commandsWritten=3, repliesMatched=3, fundingWindowRefused=False, fundingBudgetRefused=False,
                          fundingSubmitBytesWritten=transcript_pins["submitCommand"]["bytes"], fundingAckLossTranscriptPins=transcript_pins)
    expected_provider = dict(status="PROVIDER_PROCESS_PROTOCOL_PASS", startupMatched=True, activationEntered=False,
                             closeMatched=True, childExit=0, childObservedLive=False, outputEOF=True,
                             signalsSent=0, commandsWritten=1, repliesMatched=2)
    require("providerActivationMatchedBeforeHandoff" not in buyer and "providerObserverPreparedBeforeActivation" not in buyer
            and "activationMatched" not in provider)
    for observed, expected in ((buyer, expected_buyer), (provider, expected_provider)):
        require(type(observed) is dict
                and canonical_line({key: observed.get(key) for key in expected}) == canonical_line(expected))
    expected_receipt = dict(version=1, status="FUNDING_ACK_LOSS_STOP_REQUESTED", commandPin=transcript_pins["submitCommand"],
                            cutpointPin=cutpoint_pin, transactionHash=transaction_hash, authority="NONE",
                            nativeDeliveryLoss="NOT_ESTABLISHED")
    require(type(receipt) is dict and set(receipt) == set(expected_receipt) | {"boundRowDigest", "officialRecordSha256"}
            and canonical_line({key: receipt[key] for key in expected_receipt}) == canonical_line(expected_receipt)
            and type(receipt["boundRowDigest"]) is str and re.fullmatch(r"sha256:[a-f0-9]{64}", receipt["boundRowDigest"])
            and type(receipt["officialRecordSha256"]) is str and re.fullmatch(r"[a-f0-9]{64}", receipt["officialRecordSha256"]))


def validate_service_loss_ledger_observation(raw, expectation):
    observed = json.loads(raw)
    require(type(observed) is dict and set(observed) == {
        "version", "status", "providerSelectionDigest", "ledger", "recoveryReply", "providerIntake",
        "snapshotAtomicAcrossStores", "authority", "G2Acceptance",
    } and canonical_line(observed) == raw)
    require(type(observed["version"]) is int and observed["version"] == 1
            and observed["status"] == "SERVICE_COMMIT_LOSS_PROVIDER_SNAPSHOT_MATCHED"
            and observed["providerSelectionDigest"] == expectation["providerSelectionDigest"]
            and observed["snapshotAtomicAcrossStores"] is False and observed["authority"] == "NONE"
            and observed["G2Acceptance"] == "NOT_ESTABLISHED")
    validate_provider_intake(observed["providerIntake"], expectation)

    ledger = observed["ledger"]
    total = expectation["totalUnits"]
    fixed = dict(ledgerAcceptanceVersion=1, status="SERVICE_COMMIT_LOSS_LEDGER_MATCHED",
                 selectionDigest=expectation["ledgerSelectionDigest"], grants=1, requests=1,
                 successfulExecutions=1, totalUnits=total, consumedUnits=1, heldUnits=0, availableUnits=total - 1,
                 authority="NONE", mayDispatchService=False, serviceDelivery="NOT_ESTABLISHED",
                 atomicSnapshot=True, physicalRelease="NOT_ESTABLISHED", storeCloseReturned=True,
                 G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED")
    require(type(ledger) is dict and set(ledger) == set(fixed) | {
        "revision", "ledgerDigest", "executionDigest", "receiptCodesDigest", "resultCode",
    } and canonical_line({key: ledger[key] for key in fixed}) == canonical_line(fixed))
    require(type(ledger["revision"]) is int and 1 <= ledger["revision"] <= 9007199254740991
            and all(type(ledger[key]) is str and re.fullmatch(r"[a-f0-9]{64}", ledger[key])
                    for key in ("ledgerDigest", "executionDigest")))
    code = ledger["resultCode"]
    require(type(code) is str and re.fullmatch(r"sha256:[a-f0-9]{64}", code)
            and ledger["receiptCodesDigest"] == pin(canonical_line([code])[:-1])["sha256"])

    # Compare the whole expected application frame, including the absence of
    # local response bytes and the selected original from the command plan.
    expected_reply = canonical_line(dict(
        recordedResultInspectionVersion=1, grantId=expectation["grantId"], requestId=expectation["requestId"],
        status="CLIENT_RECONCILIATION_REQUIRED", backendStatus="CACHED_SUCCESS", resultAvailable=True,
        cachedResult=dict(statusCode=200, contentType="application/json", resultCode=code),
        responseJson=None, source="BACKEND_CACHE", originalCheckpointPinsMatched=True,
        localReconciliationRequired=True, authority="NONE", mayStartPayment=False, maySignPayment=False,
        mayDispatchService=False, deliveryConfirmed=False, serviceDelivery="NOT_ESTABLISHED",
        currentAuthority="NOT_ESTABLISHED", sameProcessObservationOnly=True, snapshotAtomicAcrossStores=False,
    ))
    require(type(observed["recoveryReply"]) is str and observed["recoveryReply"].encode() == expected_reply)
    return observed


def validate_service_loss_stop(evidence):
    require(type(evidence) is dict and set(evidence) == {"transcriptPins", "buyer", "provider", "cutpoint"})
    selected, buyer, provider, cutpoint = (evidence[name] for name in ("transcriptPins", "buyer", "provider", "cutpoint"))
    require(type(selected) is dict and set(selected) == {"commands", "submitCommand", "replies", "marker"}
            and selected["marker"] == pin(SERVICE_COMMIT_LOSS_MARKER))
    for frame_pin in selected.values():
        require(type(frame_pin) is dict and set(frame_pin) == {"bytes", "sha256"}
                and type(frame_pin["bytes"]) is int and 0 < frame_pin["bytes"] <= CAPS["commands"]
                and type(frame_pin["sha256"]) is str and re.fullmatch(r"[a-f0-9]{64}", frame_pin["sha256"]))
    expected_buyer = dict(phase=SERVICE_COMMIT_LOSS_PHASE, status=SERVICE_COMMIT_LOSS_BUYER_STATUS,
                          childExit=4, childObservedLive=False, outputEOF=True, stdoutBytes=0, signalsSent=0, retries=0,
                          providerObserverPreparedBeforeActivation=True, providerActivationMatchedBeforeHandoff=True,
                          commandsWritten=FIRST_SERVICE_REPLY + 1, repliesMatched=FIRST_SERVICE_REPLY,
                          serviceSubmitBytesWritten=selected["submitCommand"]["bytes"],
                          serviceCommitLossTranscriptPins=selected)
    expected_provider = dict(status="PROVIDER_PROCESS_PROTOCOL_PASS", closeMatched=True,
                             childExit=0, childObservedLive=False, outputEOF=True)
    for observed, expected in ((buyer, expected_buyer), (provider, expected_provider)):
        require(type(observed) is dict
                and canonical_line({key: observed.get(key) for key in expected}) == canonical_line(expected))
    require(type(cutpoint) is dict and set(cutpoint) == {"version", "status", "commandPin", "ledgerSelectionDigest",
            "revision", "ledgerDigest", "executionDigest", "responsePin", "authority", "nativeDeliveryLoss"}
            and type(cutpoint["version"]) is int and cutpoint["version"] == 1
            and cutpoint["status"] == "SERVICE_COMMIT_STOP_REQUESTED"
            and cutpoint["authority"] == "NONE" and cutpoint["nativeDeliveryLoss"] == "NOT_ESTABLISHED"
            and canonical_line(cutpoint["commandPin"]) == canonical_line(selected["submitCommand"]))
    return cutpoint


def confirm_keyless_recovery(read_ledger, sample_files, recover, deadline, *, loss_evidence=None,
                             clean_reply=None, clean_receipt_digest=None):
    """Compare a new read-only recovery process with two closed ledger probes."""
    cutpoint = None
    if loss_evidence is not None:
        require(clean_reply is None and clean_receipt_digest is None)
        cutpoint = validate_service_loss_stop(loss_evidence)
        before_stage, after_stage = SERVICE_LOSS_LEDGER_STAGES
    else:
        require(type(clean_reply) is bytes and type(clean_receipt_digest) is str)
        before_stage, after_stage = CLEAN_LEDGER_STAGES
    selected = sample_files()
    before = read_ledger(before_stage)
    require(sample_files() == selected and time.monotonic() < deadline)
    if cutpoint is not None:
        ledger = before["ledger"]
        body = canonical_line(dict(ok=True, resultCode=ledger["resultCode"]))[:-1]
        require(cutpoint["ledgerSelectionDigest"] == ledger["selectionDigest"]
                and type(cutpoint["revision"]) is int and cutpoint["revision"] == ledger["revision"]
                and cutpoint["ledgerDigest"] == ledger["ledgerDigest"] and cutpoint["executionDigest"] == ledger["executionDigest"]
                and canonical_line(cutpoint["responsePin"]) == canonical_line(pin(body)))
        reply = before["recoveryReply"].encode()
    else:
        require(before["ledger"]["receiptCodesDigest"] == clean_receipt_digest)
        reply = clean_reply
    recovery = recover(reply)
    require(recovery["status"] == "PROCESS_PROTOCOL_PASS" and recovery["childObservedLive"] is False
            and sample_files() == selected and time.monotonic() < deadline)
    after = read_ledger(after_stage)
    require(canonical_line(before) == canonical_line(after)
            and sample_files() == selected and time.monotonic() < deadline)
    return after


class ProviderProcess:
    """One fixed provider child, selected frames and bounded parent endpoints.

    This source has not run. A response loss cannot select another operation,
    opener or stop attempt. dispose() closes only known parent endpoints; the
    actual child exit/live observation is retained for the outer task owner.
    """
    def __init__(self, node, repo, outdir, plan, bootstrap_ms, deadline, environment, *, funding_loss=False):
        self.node, self.repo, self.outdir, self.plan = node, repo, outdir, plan
        self.bootstrap_ms, self.deadline, self.environment = bootstrap_ms, deadline, environment
        self.child = None; self.fds = set(); self.readers = {}; self.writers = {}; self.logs = []
        self.waiting = None; self.buffer = bytearray(); self.errors = bytearray(); self.control_fd = None
        self.report_file = None
        self.loss_output = None
        self.cutpoint = None
        self.funding_loss = funding_loss
        self.report = dict(status="UNKNOWN", pid=None, repliesMatched=0, commandsWritten=0,
                           signalsSent=0, activationEntered=False, closeEntered=False, childExit=None,
                           launchEntered=False, launchReturned=False, childObservedLive=None)

    def start(self, profile, tls, *, loss_selection=None):
        require(self.report_file is None and self.child is None and self.waiting is None and time.monotonic() < self.deadline)
        require(not self.funding_loss or loss_selection is not None)
        if loss_selection is not None:
            cap = 524288 if self.funding_loss else 9 * 1024 * 1024
            require(type(loss_selection) is bytes and 0 < len(loss_selection) <= cap)
            self.loss_output = bytearray()
        self.report_file = fresh_file(self.outdir / "provider.process.private.json")
        for label, cap in (("output", sum(len(self.plan[k]) for k in ("startupReply", "activationReply", "closeReply"))),
                           ("stdout", 0 if self.loss_output is None else 4096), ("stderr", 65536)):
            stream = fresh_file(self.outdir / ("provider." + label + ".private.bin")); self.logs.append(stream)
            self.readers[label] = dict(stream=stream, cap=cap, size=0, fd=None)
        child_ends = []
        def incoming(data, label):
            read_fd, write_fd = os.pipe(); self.fds.update((read_fd, write_fd)); child_ends.append(read_fd)
            self.writers[write_fd] = dict(data=data, offset=0, label=label)
            return read_fd
        profile_fd = incoming(profile, "profile"); tls_fd = incoming(tls, "tls")
        selection_fd = None if loss_selection is None else incoming(loss_selection, "loss-selection")
        control_read, self.control_fd = os.pipe(); self.fds.update((control_read, self.control_fd)); child_ends.append(control_read)
        output_read, output_write = os.pipe(); self.fds.update((output_read, output_write)); child_ends.append(output_write)
        require(all(3 <= fd <= 1023 and stat.S_ISFIFO(os.fstat(fd).st_mode) for fd in child_ends))
        require(time.monotonic() < self.deadline)
        self.waiting = self.plan["startupReply"]
        self.report["launchEntered"] = True
        entry = FUNDING_LOSS_PROVIDER_ENTRY if self.funding_loss else PROVIDER_ENTRY if selection_fd is None else SERVICE_LOSS_PROVIDER_ENTRY
        self.child = subprocess.Popen([str(self.node), entry, "--profile-fd", str(profile_fd), "--tls-fd", str(tls_fd),
            "--input-fd", str(control_read), "--output-fd", str(output_write), "--bootstrap-ms", str(self.bootstrap_ms)],
            cwd=self.repo, env=self.environment, stdin=subprocess.DEVNULL if selection_fd is None else selection_fd,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, close_fds=True,
            pass_fds=tuple(fd for fd in child_ends if fd != selection_fd), shell=False)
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
        if reader is self.readers["stdout"]:
            require(self.loss_output is not None and self.report["closeEntered"])
            self.loss_output.extend(chunk)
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
        self.require_running()
        require(not self.funding_loss)
        require(self.report["repliesMatched"] == 1 and not self.report["activationEntered"] and self.waiting is None and not self.writers)
        self.report["activationEntered"] = True
        self.waiting = self.plan["activationReply"]
        self.writers[self.control_fd] = dict(data=self.plan["activationCommand"], offset=0, label="command")
        self.observe(False); self.require_running()
        require(self.report["repliesMatched"] == 2 and self.report["commandsWritten"] == 1)
        self.report["activationMatched"] = True

    def close(self, *, activated=None):
        self.require_running()
        if activated is None:
            activated = not self.funding_loss
        require(type(activated) is bool and (not self.funding_loss or not activated)
                and self.report["activationEntered"] is activated)
        require(self.report.get("activationMatched", False) is activated and self.waiting is None and not self.writers)
        self.report["closeEntered"] = True
        self.waiting = self.plan["closeReply"]
        self.writers[self.control_fd] = dict(data=self.plan["closeCommand"], offset=0, label="command")
        self.observe(True)
        self.report["outputEOF"] = True
        remaining = self.deadline - time.monotonic()
        require(remaining > 0)
        child_exit = self.child.wait(timeout=remaining)
        self.report.update(childExit=child_exit, childObservedLive=False)
        require(time.monotonic() < self.deadline and child_exit == 0
                and bytes(self.errors) == b"ISSUED_PROVIDER_CLOSED\n"
                and self.report["repliesMatched"] == (3 if activated else 2)
                and self.report["commandsWritten"] == (2 if activated else 1))
        if self.loss_output is not None:
            receipt = json.loads(self.loss_output)
            require(type(receipt) is dict and canonical_line(receipt) == self.loss_output)
            self.cutpoint = receipt
        self.report.update(status="PROVIDER_PROCESS_PROTOCOL_PASS", closeMatched=True)

    def dispose(self):
        try:
            with ExitStack() as owned:
                for stream in self.logs:
                    owned.callback(stream.close)
                if self.child is not None:
                    owned.callback(self.child.stdout.close)
                    owned.callback(self.child.stderr.close)
                try:
                    if self.child is not None and self.report["childObservedLive"] is None:
                        child_exit = self.child.poll()
                        self.report.update(childExit=child_exit, childObservedLive=child_exit is None)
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


def capture_funding_window(window):
    require(type(window) is dict and set(window) == {
        "purchaseExpiresAtMs", "issuedAtSeconds", "validUntilSeconds", "maximumFutureSkewSeconds", "maximumInitialAgeSeconds",
    })
    require(all(type(value) is int and 0 <= value <= 9007199254740991 for value in window.values())
            and window["purchaseExpiresAtMs"] > 0 and window["validUntilSeconds"] > window["issuedAtSeconds"])
    return window


def funding_window_is_open(window, now_ms):
    now_seconds = now_ms // 1000
    return (0 <= now_ms < window["purchaseExpiresAtMs"]
            and now_seconds < window["validUntilSeconds"]
            and window["issuedAtSeconds"] - now_seconds <= window["maximumFutureSkewSeconds"]
            and now_seconds - window["issuedAtSeconds"] <= window["maximumInitialAgeSeconds"])


def service_commit_loss_plan(commands, expected, selected):
    return loss_transcript(commands, expected, selected, ["prepare", "commit", "submitFunding", "handoff", "submitService"])


def funding_ack_loss_plan(commands, expected, selected):
    require(len(commands) > FUNDING_SUBMIT_INDEX)
    submit = json.loads(commands[FUNDING_SUBMIT_INDEX])
    transaction_hash = submit["input"]["expectedPins"]["binding"]["paymentHash"]
    require(type(transaction_hash) is str and re.fullmatch(r"[a-f0-9]{64}", transaction_hash))
    # Derive the terminal local callback from the submitted original. Neither
    # incoming bytes nor a provider response can select this expectation.
    funding_reply = canonical_line(dict(version=1, id=submit["id"], operation="submitFunding", outcome="CALLBACK_RETURNED",
        result=dict(phase="SUBMISSION_OUTCOME_UNKNOWN", fundingIntakeStatus="OUTCOME_UNKNOWN", transactionHash=transaction_hash,
                    authority="NONE", chainPublication="NOT_ESTABLISHED", inclusion="NOT_ESTABLISHED",
                    grant="NOT_ESTABLISHED", serviceDelivery="NOT_ESTABLISHED")))
    return loss_transcript(commands, expected, selected, ["prepare", "commit", "submitFunding"], terminal_reply=funding_reply)


def loss_transcript(commands, expected, selected, operations, *, terminal_reply=None):
    prefix = commands[:len(operations)]
    replies = expected[:len(operations) - 1]
    require(len(prefix) == len(operations) and len(replies) == len(operations) - 1)
    require([json.loads(command)["operation"] for command in prefix] == operations)
    if terminal_reply is not None:
        replies = [*replies, terminal_reply]
    actual = dict(commands=pin(b"".join(prefix)), submitCommand=pin(prefix[-1]),
                  replies=pin(b"".join(replies)), marker=pin(SERVICE_COMMIT_LOSS_MARKER))
    require(canonical_line(actual) == canonical_line(selected))
    return prefix, replies


def handoff_refusal_pins(commands, expected):
    operations = ["prepare", "commit", "submitFunding", "handoff"]
    require(len(commands) == len(expected) == len(operations)
            and [json.loads(frame)["operation"] for frame in commands] == operations)
    return dict(commands=pin(b"".join(commands)), replies=pin(b"".join(expected)), marker=pin(SERVICE_COMMIT_LOSS_MARKER))


def handoff_refusal_plan(commands, expected, selected):
    require(len(commands) >= 4 and len(expected) >= 3)
    handoff = json.loads(commands[3])
    binding = handoff["input"]["originalPayment"]["expectedPins"]["binding"]
    payment_hash = binding["paymentHash"]
    require(type(payment_hash) is str and re.fullmatch(r"[a-f0-9]{64}", payment_hash))
    binding["paymentHash"] = ("1" if payment_hash[0] == "0" else "0") + payment_hash[1:]
    refused = canonical_line(dict(version=1, id=handoff["id"], operation="handoff", outcome="INPUT_REFUSED",
        result=dict(reason="PAYMENT_HASH_MISMATCH", authority="NONE", serviceDelivery="NOT_ESTABLISHED")))
    frames = [*commands[:3], canonical_line(handoff)]
    replies = [*expected[:3], refused]
    require(canonical_line(handoff_refusal_pins(frames, replies)) == canonical_line(selected))
    return frames, replies


def exchange(node, repo, outdir, name, profile, credential, commands, expected, bootstrap_ms, deadline, environment,
             peer=None, receipts=None, prepare_observer=None, funding_window=None, funding_budget_ms=None, *,
             service_commit_loss_pins=None, funding_ack_loss_pins=None, handoff_refusal_transcript_pins=None):
    """Anonymous os.pipe descriptors are real FIFOs, unlike Node spawn's
    socket-backed extra stdio. Only this call's child ends are inherited.
    Every next command waits for the complete, predeclared preceding reply.
    """
    require(time.monotonic() < deadline)
    journal = name == "provider-journal"
    offer_refusal = name == "offer-refusal"
    service_loss = name == SERVICE_COMMIT_LOSS_PHASE
    funding_loss = name == FUNDING_ACK_LOSS_PHASE
    handoff_refusal = name == HANDOFF_REFUSAL_PHASE
    before_activation = funding_loss or handoff_refusal
    require(not journal or credential is None and not commands and peer is None)
    require(not offer_refusal or credential == b"" and not commands and not expected and peer is None)
    require(service_loss == (service_commit_loss_pins is not None) and funding_loss == (funding_ack_loss_pins is not None)
            and handoff_refusal == (handoff_refusal_transcript_pins is not None))
    if service_loss or funding_loss:
        require(credential is not None and peer is not None and receipts is None)
        plan_loss = funding_ack_loss_plan if funding_loss else service_commit_loss_plan
        selected = funding_ack_loss_pins if funding_loss else service_commit_loss_pins
        require(plan_loss(commands, expected, selected) == (commands, expected))
        peer.require_running()
    elif handoff_refusal:
        require(credential is not None and peer is not None and receipts is None
                and canonical_line(handoff_refusal_pins(commands, expected)) == canonical_line(handoff_refusal_transcript_pins))
        peer.require_running()
    elif credential is not None and not offer_refusal:
        require(0 < len(expected) == len(commands) - 1)
        close_command = json.loads(commands[-1])
        require(type(close_command) is dict and close_command.get("operation") == "close")
    if receipts is not None:
        require(name == "run" and credential is not None and not receipts
                and len(expected) > FIRST_SERVICE_REPLY + 1
                and all(line.count(EXECUTION_RECEIPT_TEMPLATE) == 2 for line in expected[FIRST_SERVICE_REPLY:]))
    require((peer is not None and not before_activation) == (prepare_observer is not None))
    require((peer is not None) == (funding_window is not None) == (funding_budget_ms is not None))
    if peer is not None:
        require((name == "run" or service_loss or before_activation) and credential is not None
                and (before_activation or len(expected) > FUNDING_SUBMIT_INDEX + 1 and callable(prepare_observer))
                and json.loads(commands[FUNDING_SUBMIT_INDEX])["operation"] == "submitFunding"
                and type(funding_budget_ms) is int and 1 <= funding_budget_ms <= 60000)
    writers = []
    child_ends = []
    all_fds = set()
    child = None
    report = {"phase": name, "status": "UNKNOWN", "childExit": None, "childObservedLive": None,
              "commandsWritten": 0, "repliesMatched": 0, "signalsSent": 0, "retries": 0,
              "launchEntered": False, "launchReturned": False}
    if peer is not None:
        report.update(fundingWindowRefused=False, fundingBudgetRefused=False,
                      fundingObservationBudgetMs=funding_budget_ms, fundingSubmitBytesWritten=0)
    if service_loss:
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
                    funding_submit = peer is not None and writer["commands"] and command_index == FUNDING_SUBMIT_INDEX
                    if funding_submit:
                        report["fundingWindowRefused"] = not funding_window_is_open(funding_window, time.time_ns() // 1000000)
                        report["fundingBudgetRefused"] = deadline - time.monotonic() <= funding_budget_ms / 1000
                        require(not report["fundingWindowRefused"] and not report["fundingBudgetRefused"])
                    try:
                        count = os.write(fd, memoryview(writer["data"])[writer["offset"]:])
                    except BlockingIOError:
                        continue
                    require(count > 0); writer["offset"] += count
                    if funding_submit:
                        report["fundingSubmitBytesWritten"] = writer["offset"]
                    if service_loss and writer["commands"] and command_index == FIRST_SERVICE_REPLY:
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
                                require(line == receipt_reply(template, receipts[0]))
                            else:
                                start = template.index(EXECUTION_RECEIPT_TEMPLATE)
                                code = line[start:start + len(EXECUTION_RECEIPT_TEMPLATE)]
                                require(line == receipt_reply(template, code))
                                receipts.append(code)
                            report["repliesMatched"] += 1
                            if command_writer is not None and at + 1 < len(commands):
                                if peer is not None and at == FUNDING_SUBMIT_INDEX and not before_activation:
                                    # BOUND provisions the original observer. Only
                                    # its prepared, closed record can precede ACTIVATE.
                                    require(child.poll() is None and time.monotonic() < deadline)
                                    prepare_observer()
                                    require(child.poll() is None and time.monotonic() < deadline)
                                    report["providerObserverPreparedBeforeActivation"] = True
                                    peer.activate()
                                    report["providerActivationMatchedBeforeHandoff"] = True
                                command_index = at + 1; command_writer["data"] = commands[command_index]; command_writer["offset"] = 0
                                selector.register(command_writer["fd"], selectors.EVENT_WRITE, command_writer)
        require(not reply_buffer and report["repliesMatched"] == len(expected))
        require(credential is None or report["commandsWritten"] == len(commands))
        report.update(outputEOF=True, stdoutBytes=sizes["stdout"], stderrBytes=sizes["stderr"])
        remaining = deadline - time.monotonic(); require(remaining > 0)
        child_exit = child.wait(timeout=remaining)
        report.update(childExit=child_exit, childObservedLive=False)
        require(time.monotonic() < deadline)
        marker = (b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n" if offer_refusal else
                  SERVICE_COMMIT_LOSS_MARKER if service_loss or before_activation else
                  b"ISSUED_PROVIDER_JOURNAL_INITIALIZED\n" if journal else b"API_CREDIT_OPERATOR_CLOSED\n")
        require(report["childExit"] == (1 if offer_refusal else 4 if service_loss or before_activation else 0)
                and bytes(errors) in (marker, sqlite_warning(child.pid) + marker))
        if peer is not None:
            peer.require_running()
            require(report.get("providerActivationMatchedBeforeHandoff", False) is not before_activation)
        report["status"] = ("PUBLIC_PROFILE_REFUSAL_PROCESS_PASS" if offer_refusal else
                            SERVICE_COMMIT_LOSS_BUYER_STATUS if service_loss else
                            FUNDING_ACK_LOSS_BUYER_STATUS if funding_loss else
                            HANDOFF_REFUSAL_BUYER_STATUS if handoff_refusal else "PROCESS_PROTOCOL_PASS")
        if service_loss:
            report["serviceCommitLossTranscriptPins"] = service_commit_loss_pins
        if funding_loss:
            report["fundingAckLossTranscriptPins"] = funding_ack_loss_pins
        if handoff_refusal:
            report["handoffRefusalPins"] = handoff_refusal_transcript_pins
        if offer_refusal: report.update(credentialBytesProvided=0, commandFramesProvided=0, credentialEOFNotUsedAsRefusalEvidence=True)
        return report
    finally:
        with report_file:
            try:
                with owned:
                    try:
                        if child is not None and report["childObservedLive"] is None:
                            child_exit = child.poll()
                            report.update(childExit=child_exit, childObservedLive=child_exit is None)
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
                # A still-live child keeps the enclosing managed task HELD.
                write_json(report_file, report)


def prepare_provider_observer(node, repo, outdir, data, deadline, environment, provider):
    payload = canonical_line({key: data[key].decode("utf-8")
                              for key in ("providerProfile", "providerActivation", "observerPreparation")})
    bounded_stage(node, repo, outdir, payload, deadline, environment, "observer-preparation", peer=provider)
    expected = b'{"authority":"NONE","status":"RETAINED_OBSERVER_READY","version":1}\n'
    require(checked(outdir / "observer-preparation.stdout.private.json", 4096, True) == expected)


def main():
    if len(sys.argv) == 4 and sys.argv[1:3] == ["--prepare-candidate-manifest", "--selection-sha256"]:
        require(is_sha256(sys.argv[3]))
        raw = sys.stdin.buffer.read(MANIFEST_CAP + 1)
        require(0 < len(raw) <= MANIFEST_CAP and pin(raw)["sha256"] == sys.argv[3])
        selection = json.loads(raw.decode("utf-8"), object_pairs_hook=unique_json_members)
        manifest = prepare_candidate_manifest(Path(__file__).resolve().parents[1], selection)
        require(sys.stdout.buffer.write(manifest) == len(manifest))
        return
    if len(sys.argv) == 3 and sys.argv[1] == "--source-pin-plan":
        mode = sys.argv[2]
        rows = source_pin_plan(Path(__file__).resolve().parents[1], mode)
        version, scenario = EXECUTION_MODES[mode]
        packages = sum(row["path"].startswith("node_modules/") for row in rows)
        report = dict(version=1, status="SOURCE_PIN_PLAN_MATCHED", executionMode=mode,
                      manifestVersion=version, scenario=scenario, sourcePins=rows,
                      sourcePinsSha256=pin(canonical_line(rows))["sha256"],
                      sourceFilesChecked=len(rows) - packages, packagePinsDeclared=packages,
                      packageFilesChecked=0, applicationProgramsExecuted=0)
        print(canonical_line(report).decode("utf-8"), end="")
        return
    require(sys.platform == "linux" and len(sys.argv) in (3, 5) and sys.argv[1] in EXECUTION_MODES)
    expected_manifest_digest = None
    if len(sys.argv) == 5:
        require(sys.argv[3] == "--manifest-sha256" and is_sha256(sys.argv[4]))
        expected_manifest_digest = sys.argv[4]
    _, scenario = EXECUTION_MODES[sys.argv[1]]
    service_loss = sys.argv[1] == SERVICE_COMMIT_LOSS_MODE
    funding_loss = sys.argv[1] == FUNDING_ACK_LOSS_MODE
    handoff_refusal = sys.argv[1] == HANDOFF_REFUSAL_MODE
    before_activation = funding_loss or handoff_refusal
    short_run = scenario is not None
    scratch = Path(os.environ["SPV_TASK_SCRATCH"])
    manifest = read_candidate_manifest(scratch, Path(sys.argv[2]), sys.argv[1], expected_manifest_digest)
    node = Path(manifest["node"]["path"]); repo = Path(manifest["repository"])
    require(Path(__file__).resolve() == repo / ACCEPTANCE_ENTRY)
    expected_node = {k: manifest["node"][k] for k in ("bytes", "sha256")}
    require(binary_pin(node) == expected_node)
    verify_sources(repo, manifest["sourcePins"], service_loss=service_loss, funding_loss=funding_loss)
    data = {}
    for name in CAPS:
        value = checked(scratch / FILES[name], CAPS[name], True)
        require(pin(value) == manifest["fixturePins"][name]); data[name] = value
    fixture_paths(scratch, data)
    outdir = scratch / "linux-cli-acceptance"; outdir.mkdir(mode=0o700)
    environment = {"PATH": str(node.parent), "LANG": "C", "TZ": "UTC", "TMPDIR": str(scratch),
                   "NODE_DISABLE_COMPILE_CACHE": "1", "SPV_TASK_SCRATCH": str(scratch)}
    deadline = time.monotonic() + manifest["totalMs"] / 1000
    # Pure preflight precedes both TLS material and buyer credential. Its
    # text inputs are independent; no observed response selects a pin.
    payload = json.dumps({k: v.decode("utf-8") for k, v in data.items()}, ensure_ascii=True, separators=(",", ":")).encode()
    bounded_stage(node, repo, outdir, payload, deadline, environment, "preflight")
    preflight = json.loads(checked(outdir / "preflight.stdout.private.json", 8192, True))
    require(preflight["status"] == "PREFLIGHT_PASS" and preflight["version"] == 7
            and preflight["inputPins"] == {k: pin(v) for k, v in data.items() if k != "observerPreparation"}
            and preflight["observerPreparationPin"] == pin(data["observerPreparation"]))
    commands = data["commands"].splitlines(keepends=True)
    expected = data["runReplies"].splitlines(keepends=True)
    original = json.loads(commands[3])["input"]["originalPayment"]
    original_pins = original["expectedPins"]
    service_pins = preflight["serviceCommitLossTranscriptPins"] if service_loss else None
    funding_pins = preflight["fundingAckLossTranscriptPins"] if funding_loss else None
    refusal_pins = preflight["handoffRefusalPins"] if handoff_refusal else None
    run_commands, run_replies = commands, expected
    if funding_loss:
        run_commands, run_replies = funding_ack_loss_plan(commands, expected, funding_pins)
    elif service_loss:
        run_commands, run_replies = service_commit_loss_plan(commands, expected, service_pins)
    elif handoff_refusal:
        run_commands, run_replies = handoff_refusal_plan(commands, expected, refusal_pins)
    provider_profile = json.loads(data["providerProfile"])
    max_provider_state = provider_profile["serviceStore"]["maxStateBytes"]
    if funding_loss:
        journal_original_sha256 = preflight["fundingAckLossJournalOriginalSha256"]
        require(type(journal_original_sha256) is str and re.fullmatch(r"[a-f0-9]{64}", journal_original_sha256))
    require(preflight["commandFrames"] == len(commands)
            and preflight["runReplyFrames"] == len(expected)
            and preflight["afterBuyerReply"] == FUNDING_SUBMIT_INDEX
            and preflight["receiptCodesDeferred"] is True
            and preflight["originalGrantQueryProofVerified"] is True
            and type(preflight["serviceProofsVerified"]) is int
            and preflight["serviceProofsVerified"] == preflight["distinctRequests"] == 100
            and type(preflight["minimumProviderStateBytes"]) is int
            and 0 < preflight["minimumProviderStateBytes"] <= max_provider_state
            and len(expected) == len(commands) - 1
            and all(line.count(EXECUTION_RECEIPT_TEMPLATE) == 2 for line in expected[FIRST_SERVICE_REPLY:])
            and data["recoveryReply"].count(EXECUTION_RECEIPT_TEMPLATE) == 2)
    plan = provider_plan(data)
    require(preflight["providerReplyPins"] == {k: pin(v) for k, v in plan.items()})
    require(preflight["predictedGrantId"] == json.loads(plan["activationReply"])["result"]["grantId"])
    run_profile = json.loads(data["runProfile"])
    purchase = json.loads(run_profile["purchaseExpectationJson"])
    funding_window = capture_funding_window(preflight["fundingWindow"])
    funding_budget_ms = run_profile["configuration"]["fundingOptions"]["deadlineMs"]
    require(funding_window["purchaseExpiresAtMs"] == purchase["terms"]["expiresAt"]
            and type(funding_budget_ms) is int and 1 <= funding_budget_ms <= 60000)
    if not short_run:
        # The clean acceptance profile includes the real changed-offer
        # refusal before provider startup or credential acquisition.
        rejected_profile = offer_refusal_plan(data)
        require(pin(rejected_profile) == preflight["offerRefusalProfilePin"]
                and pin(b"API_CREDIT_OPERATOR_PUBLIC_PROFILE_REFUSED\n") == preflight["offerRefusalMarkerPin"])
        verify_sources(repo, manifest["sourcePins"]); require(binary_pin(node) == expected_node)
        offer_refusal = exchange(node, repo, outdir, "offer-refusal", rejected_profile, b"", [], [],
                                 manifest["bootstrapMs"], deadline, environment)
        require(offer_refusal["status"] == "PUBLIC_PROFILE_REFUSAL_PROCESS_PASS" and offer_refusal["childObservedLive"] is False
                and offer_refusal["credentialBytesProvided"] == offer_refusal["commandFramesProvided"] == 0)
    require(funding_window_is_open(funding_window, time.time_ns() // 1000000)
            and deadline - time.monotonic() > funding_budget_ms / 1000)
    # Explicitly initialize only the selected new private journal. The known
    # close/exit barrier precedes the provider's opener for that same journal.
    verify_sources(repo, manifest["sourcePins"]); require(binary_pin(node) == expected_node)
    journal = exchange(node, repo, outdir, "provider-journal", data["providerJournalProfile"], None, [],
                       [plan["journalReply"]], manifest["bootstrapMs"], deadline, environment)
    require(journal["status"] == "PROCESS_PROTOCOL_PASS" and journal["childObservedLive"] is False)
    tls = bytearray(checked(scratch / FILES["providerTls"], 131080, True))
    credential = bytearray()
    receipts = []
    provider = ProviderProcess(node, repo, outdir, plan, manifest["bootstrapMs"], deadline, environment,
                               funding_loss=funding_loss)
    provider_inputs = {k: data[k].decode("utf-8") for k in PROVIDER_INPUT}
    provider_payload = canonical_line(provider_inputs)
    loss_selection = provider_payload if service_loss else None
    if funding_loss:
        cutpoint_pin = preflight["fundingAckLossCutpointPin"]
        loss_selection = canonical_line(dict(providerProfile=data["providerProfile"].decode(), originalPayment=original,
                                             providerSelectionDigest=preflight["providerSelectionDigest"],
                                             commandPin=funding_pins["submitCommand"], cutpointPin=cutpoint_pin))

    def prepare_observer():
        verify_sources(repo, manifest["sourcePins"])
        require(binary_pin(node) == expected_node)
        prepare_provider_observer(node, repo, outdir, data, deadline, environment, provider)

    try:
        require(pin(tls) == manifest["fixturePins"]["providerTls"])
        verify_sources(repo, manifest["sourcePins"]); require(binary_pin(node) == expected_node)
        provider.start(data["providerProfile"], tls, loss_selection=loss_selection)
        tls[:] = b"\0" * len(tls)
        # An exact LISTENING reply from the selected provider must precede
        # the first buyer credential read and buyer process acquisition.
        provider.require_running()
        require(funding_window_is_open(funding_window, time.time_ns() // 1000000)
                and deadline - time.monotonic() > funding_budget_ms / 1000)
        credential.extend(checked(scratch / FILES["credential"], 32, True))
        require(len(credential) == 32 and pin(credential) == manifest["fixturePins"]["credential"])
        verify_sources(repo, manifest["sourcePins"]); require(binary_pin(node) == expected_node)
        provider.require_running()
        phase = (FUNDING_ACK_LOSS_PHASE if funding_loss else SERVICE_COMMIT_LOSS_PHASE if service_loss
                 else HANDOFF_REFUSAL_PHASE if handoff_refusal else "run")
        run = exchange(node, repo, outdir, phase, data["runProfile"], credential,
                       run_commands, run_replies, manifest["bootstrapMs"], deadline, environment, peer=provider,
                       receipts=None if short_run else receipts, prepare_observer=None if before_activation else prepare_observer,
                       funding_window=funding_window, funding_budget_ms=funding_budget_ms,
                       service_commit_loss_pins=service_pins, funding_ack_loss_pins=funding_pins,
                       handoff_refusal_transcript_pins=refusal_pins)
        expected_buyer_status = (FUNDING_ACK_LOSS_BUYER_STATUS if funding_loss else
                                 SERVICE_COMMIT_LOSS_BUYER_STATUS if service_loss else
                                 HANDOFF_REFUSAL_BUYER_STATUS if handoff_refusal else "PROCESS_PROTOCOL_PASS")
        require(run["status"] == expected_buyer_status and run["childObservedLive"] is False
                and (before_activation or run["providerObserverPreparedBeforeActivation"] is True)
                and run["fundingSubmitBytesWritten"] == len(commands[FUNDING_SUBMIT_INDEX]))
        if not short_run:
            require(len(receipts) == len(set(receipts)) == preflight["distinctRequests"])
            # The clean profile includes three independent authorization refusals.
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
        if handoff_refusal:
            provider.close(activated=False)
        else:
            provider.close()
    finally:
        credential[:] = b"\0" * len(credential)
        tls[:] = b"\0" * len(tls)
        provider.dispose()
    require(provider.report["status"] == "PROVIDER_PROCESS_PROTOCOL_PASS" and provider.report["childObservedLive"] is False)
    recovery_profile = json.loads(data["recoveryProfile"])
    signer_profile = json.loads(data["signerProfile"])
    recovery_files = (
        Path(recovery_profile["payerOptions"]["databasePath"]),
        Path(recovery_profile["backendOptions"]["databasePath"]),
        Path(signer_profile["spendingFile"]["storageProfile"]["databasePath"]),
        Path(provider_profile["intakeStore"]["databasePath"]),
    )
    first_request = json.loads(commands[FIRST_SERVICE_REPLY])["input"]
    ledger_expectation = dict(signerSelectionDigest=preflight["signerSelectionDigest"],
                              providerSelectionDigest=preflight["providerSelectionDigest"],
                              budgetSelectionDigest=preflight["budgetSelectionDigest"],
                              ledgerSelectionDigest=preflight["ledgerSelectionDigest"],
                              totalUnits=purchase["terms"]["totalUnits"],
                              grantId=first_request["grantId"], requestId=first_request["requestId"],
                              fundingCheckpointSha256=pin(original["serializedCheckpoint"].encode("utf-8"))["sha256"],
                              transactionHash=original_pins["binding"]["paymentHash"],
                              purchaseRequirementsSha256=original_pins["digests"]["paymentRequirements"],
                              paymentPayloadSha256=original_pins["digests"]["paymentPayload"])
    def read_ledger(stage):
        return ledger_stage(node, repo, outdir, provider_payload, deadline, environment, stage,
                            expected_node, manifest["sourcePins"], ledger_expectation)

    def recover(reply):
        verify_sources(repo, manifest["sourcePins"])
        require(binary_pin(node) == expected_node)
        return exchange(node, repo, outdir, "recovery", data["recoveryProfile"], None, [],
                        [reply], manifest["bootstrapMs"], deadline, environment)

    def sample_files():
        return recovery_file_identities(recovery_files)

    if handoff_refusal:
        require(run["handoffRefusalPins"] == refusal_pins and run["repliesMatched"] == run["commandsWritten"] == 4
                and run["childExit"] == 4 and run["outputEOF"] is True and run["stdoutBytes"] == 0
                and run["signalsSent"] == run["retries"] == 0
                and provider.report["childExit"] == 0 and provider.report["outputEOF"] is True
                and provider.report["startupMatched"] is True and provider.report["closeMatched"] is True
                and provider.report["activationEntered"] is False and provider.report["commandsWritten"] == 1
                and provider.report["repliesMatched"] == 2 and provider.report["signalsSent"] == 0)
        provider_files = (recovery_files[1], recovery_files[3])
        selected_files = recovery_file_identities(provider_files)
        observed = read_ledger(HANDOFF_REFUSAL_LEDGER_STAGE)
        require(recovery_file_identities(provider_files) == selected_files and time.monotonic() < deadline)
        save(outdir / "result.private.json", dict(version=1, status="HANDOFF_REFUSAL_OBSERVATIONS_MATCHED",
             sourcePins=pin(canonical_line(manifest["sourcePins"])), preflight=preflight, buyer=run, provider=provider.report,
             observation=observed, buyerProcesses=1, providerProcesses=1, ledgerProbeProcesses=1, fundingSubmitCommands=1,
             handoffCommands=1, serviceCommands=0, activationCommands=0, signalsSent=0, automaticRetries=0,
             physicalRelease="NOT_ESTABLISHED", G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED"))
        print("API_CREDIT_LINUX_HANDOFF_REFUSAL_OBSERVATIONS_MATCHED")
        return

    if funding_loss:
        validate_funding_ack_loss_stop(run, provider.report, provider.cutpoint, funding_pins, cutpoint_pin,
                                       ledger_expectation["transactionHash"])
        ledger_expectation["fundingAmount"] = purchase["terms"]["requirement"]["amount"]
        ledger_expectation["fundingJournalOriginalSha256"] = journal_original_sha256
        journal_directory = Path(provider_profile["journal"]["directory"])
        recovery_files += (journal_directory / "settlement-journal.json", journal_directory / ".settlement-journal.initialized")
        selected_files = sample_files()
        observed = read_ledger(FUNDING_ACK_LOSS_LEDGER_STAGE)
        intake = observed["providerIntake"]
        require(sample_files() == selected_files and time.monotonic() < deadline
                and intake["boundRowDigest"] == provider.cutpoint["boundRowDigest"]
                and intake["officialRecordSha256"] == provider.cutpoint["officialRecordSha256"])
        save(outdir / "result.private.json", dict(version=1, status="FUNDING_ACK_LOSS_OBSERVATIONS_MATCHED",
             sourcePins=pin(canonical_line(manifest["sourcePins"])), preflight=preflight, buyer=run,
             provider=provider.report, cutpoint=provider.cutpoint, observation=observed,
             buyerProcesses=1, providerProcesses=1, ledgerProbeProcesses=1, fundingSubmitCommands=1, serviceCommands=0,
             activationCommands=0, signalsSent=0, automaticRetries=0, physicalRelease="NOT_ESTABLISHED",
             G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED"))
        print("API_CREDIT_LINUX_FUNDING_ACK_LOSS_OBSERVATIONS_MATCHED")
        return

    if service_loss:
        loss_evidence = dict(transcriptPins=service_pins, buyer=run, provider=provider.report, cutpoint=provider.cutpoint)
        after = confirm_keyless_recovery(read_ledger, sample_files, recover, deadline, loss_evidence=loss_evidence)
        save(outdir / "result.private.json", dict(version=1, status="SERVICE_COMMIT_LOSS_REOPEN_OBSERVATIONS_MATCHED",
             sourcePins=pin(canonical_line(manifest["sourcePins"])), preflight=preflight, lossEvidence=loss_evidence,
             providerLedgerAndIntake=after, buyerProcesses=2, providerProcesses=1, ledgerProbeProcesses=2,
             originalServiceCommands=1, signalsSent=0, automaticRetries=0, physicalRelease="NOT_ESTABLISHED",
             G1Acceptance="NOT_ESTABLISHED", G2Acceptance="NOT_ESTABLISHED"))
        print("API_CREDIT_LINUX_SERVICE_COMMIT_LOSS_REOPEN_OBSERVATIONS_MATCHED")
        return

    receipt_digest = pin(canonical_line([code.decode("ascii") for code in receipts])[:-1])["sha256"]
    after = confirm_keyless_recovery(read_ledger, sample_files, recover,
                                    deadline, clean_reply=receipt_reply(data["recoveryReply"], receipts[0]),
                                    clean_receipt_digest=receipt_digest)
    save(outdir / "result.private.json", {"version": 12, "status": "PUBLIC_OFFER_REFUSAL_PROVIDER_NEGATIVES_LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED", "preflight": preflight,
         "applicationProcesses": 3, "publicOfferRefusalProcesses": 1, "publicOfferRefusal": offer_refusal, "preflightProcesses": 1, "ledgerProbeProcesses": 2, "ledgerIntakePayerSpendingAndSignerObservation": after,
         "providerProcesses": 1, "journalSetupProcesses": 1, "providerActivationCommands": 1, "providerCloseBeforeLedger": True,
         "observerPreparationProcesses": 1, "providerObserverPreparedBeforeActivation": True,
         "recoveryFileIdentitiesMatched": True,
         "negativeProbeProcesses": 1, "serviceNegativeObservation": negative, "negativeRequests": 3,
         "executionReceiptCodesDigest": receipt_digest,
         "changedOfferAcceptance": "NOT_ESTABLISHED", "differentPaymentIdentityAcceptance": "NOT_ESTABLISHED",
         "signalsSent": 0, "automaticRetries": 0, "G1Acceptance": "NOT_ESTABLISHED", "G2Acceptance": "NOT_ESTABLISHED"})
    print("API_CREDIT_LINUX_PUBLIC_OFFER_REFUSAL_PROVIDER_NEGATIVES_LEDGER_INTAKE_PAYER_SPENDING_AND_SIGNER_OBSERVATIONS_MATCHED")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # Raw data, private paths, credentials, proofs and exception text stay private.
        print("API_CREDIT_LINUX_ACCEPTANCE_UNKNOWN", file=sys.stderr); sys.exit(1)
