"""Build an ordinary v11 candidate from one reviewed private DATA selection.

The target executable path is manifest data only. The preparation environment's
Node runs the offline request planners or the observer and bundle producers.
"""
import base64
import io
import json
import os
from pathlib import Path
import re
import runpy
import sys
import time


HERE = Path(__file__).resolve().parent
RUNNER = runpy.run_path(str(HERE / "api-credit-linux-acceptance.py"))
BUILDER = runpy.run_path(str(HERE / "prepare-clean-manifest.py"))
node_line = runpy.run_path(str(HERE / "check-clean-preparation.py"))["node_line"]
require, pin, encode = RUNNER["require"], RUNNER["pin"], RUNNER["canonical_line"]
CapacityError, require_capacity = RUNNER["CapacityError"], RUNNER["require_capacity"]
LIMIT = RUNNER["PREFLIGHT_INPUT_CAP"]
OBSERVER_LIMIT = RUNNER["CAPS"]["observerPreparation"]
REQUEST_COUNT = RUNNER["DISTINCT_SERVICE_REQUESTS"]
CHANNEL_FIELDS = frozenset(("prepareInput", "commitInput", "originalPayment", "rpcCycle"))
PLANNED_CHANNEL_FIELDS = frozenset(("fundingPlan", "originalPayment", "rpcCycle"))


def channel_fields(inputs):
    require(type(inputs) is dict)
    return PLANNED_CHANNEL_FIELDS if "fundingPlan" in inputs else CHANNEL_FIELDS


def decode(text):
    return json.loads(text, object_pairs_hook=RUNNER["unique_json_members"],
                      parse_constant=RUNNER["reject_json_constant"])


def text_bytes(text, limit):
    require(type(text) is str and 0 < len(text) <= limit)
    raw = text.encode("utf-8")
    require(len(raw) <= limit)
    return raw


def decimal(text):
    require(type(text) is str and re.fullmatch(r"0|[1-9][0-9]{0,18}", text))
    value = int(text)
    require(value <= 2**63 - 1)
    return value


def absolute(text):
    require(type(text) is str and "\0" not in text)
    path = Path(text)
    require(path.anchor == "/" and ".." not in path.parts and str(path) == text)
    return path


def task_roots(scratch):
    root = absolute(str(scratch))
    require(root != root.parent)
    return root / "budget", root / "provider"


def task_host_selection(scratch, *, node_path, reserved_bytes, max_database_bytes):
    """Build the host reader's ordinary input. This does not create or inspect directories."""
    budget, journal = task_roots(scratch)
    absolute(node_path)
    host = dict(version=1, nodePath=node_path, spendingRoot=str(budget), journalRoot=str(journal),
                reservedBytes=reserved_bytes, maxDatabaseBytes=max_database_bytes)
    RUNNER["spending_required_bytes"](host)
    raw = encode(host)
    require(len(raw) <= RUNNER["MANIFEST_CAP"])
    return raw


def purchase_selection(buyer, provider, https_port):
    expected = buyer["purchaseExpectation"]
    require(type(expected) is dict)
    terms = dict(httpsPort=https_port, purchaseExpectation=expected,
                 **{k: provider[k] for k in ("offer", "selection", "terms", "authorityRecord")})
    require(len(encode(terms)) <= 131072)
    return terms


def prepare_task_purchase(buyer, provider, https_port):
    """Send only the two parties' public terms to the clock-independent challenge builder."""
    terms = purchase_selection(buyer, provider, https_port)
    line = node_line(("qualification/prepare-clean-purchase.mjs",), encode(terms), 32768)
    pair = decode(line.decode("utf-8"))
    require(type(pair) is dict and set(pair) == {"paymentRequiredHeader", "purchaseExpectationJson"}
            and encode(pair) == line
            and pair["purchaseExpectationJson"] == encode(terms["purchaseExpectation"])[:-1].decode())
    text_bytes(pair["paymentRequiredHeader"], 5464)
    text_bytes(pair["purchaseExpectationJson"], 16384)
    return pair


def scenario_ports(ports):
    require(type(ports) is dict and set(ports) == {"https", "buyerRpc", "providerRpc"})
    require(all(type(p) is int and 1024 <= p <= 65535 for p in ports.values())
            and len(set(ports.values())) == 3)
    return ports


def scenario_fields(scenario):
    def fields(value, names):
        require(type(value) is dict and set(value) == set(names.split()))
        return value

    fields(scenario, "version ports buyer provider timing")
    require(type(scenario["version"]) is int and scenario["version"] in (1, 2))
    ports = scenario_ports(scenario["ports"])
    purchase_fields = ("paymentRequiredHeader purchaseExpectationJson" if scenario["version"] == 1
                       else "purchaseExpectation")
    buyer = fields(scenario["buyer"], purchase_fields + " publicCaPem expectedPublicKey expectedAddress "
                   "assetInfo paymentId storeId ownerId policy")
    provider = fields(scenario["provider"], "offer selection terms authorityRecord observerCatchUp "
                      "chainSelection generation ledgerDomain executionSetup")
    # Do not infer the provider's offer or the spending policy from the buyer's challenge.
    # The ordinary grant projection checks both sides with the application decoders.
    timing = fields(scenario["timing"], "client ingress fundingDeadlineMs serviceDeadlineMs readTimeoutMs "
                    "rpcTimeoutMs busyTimeoutMs selectedDurationMs operationBudgetMs closeWaitMs")
    client = fields(timing["client"], "handshakeDeadlineMs requestDeadlineMs closeGraceMs")
    ingress = fields(timing["ingress"], "tlsHandshakeDeadlineMs headerDeadlineMs requestResponseDeadlineMs "
                     "idleSocketDeadlineMs startDeadlineMs closeGraceMs")
    durations = [v for k, v in timing.items() if k not in ("client", "ingress")]
    require(all(type(v) is int and v > 0 for v in [*durations, *client.values(), *ingress.values()]))
    return ports, buyer, provider, timing, client, ingress


def purchase_operation(selected, fields, *, mode, envelope, limit):
    """Share only the reviewed purchase and the inputs of the requested operation."""
    require(set(selected) == {"version", "scenario", *fields}
            and selected["version"] == 1 and selected["scenario"]["version"] == 2)
    ports, buyer, provider, *_ = scenario_fields(selected["scenario"])
    terms = purchase_selection(buyer, provider, ports["https"])
    inputs = {k: selected[k] for k in fields}
    inputs.update(expectedAddress=buyer["expectedAddress"], expectedPublicKey=buyer["expectedPublicKey"])
    payload = encode({**terms, envelope: inputs})
    require(len(payload) <= 524288)
    line = node_line(("qualification/prepare-clean-purchase.mjs", mode), payload, limit)
    result = decode(line.decode("utf-8"))
    require(type(result) is dict and encode(result) == line)
    return result


def prepare_unsigned_block(selected):
    """Check the private unsigned projection against its independently selected inputs."""
    result = purchase_operation(selected, ("funding", "observations"),
                                mode="--unsigned-block", envelope="candidate", limit=16384)
    block = result["originalUnsignedBlock"]
    require(result == dict(originalUnsignedBlock=block, authority="NONE", keyAddressBinding="NOT_PERFORMED",
                           chainAuthentication="NOT_ESTABLISHED", signingAuthorization="NOT_ESTABLISHED"))
    scenario, observations = selected["scenario"], selected["observations"]
    buyer = scenario["buyer"]
    terms = scenario["provider"]["terms"]["requirement"]
    frontier, momentum = observations["frontierAccountBlock"], observations["frontierMomentum"]
    require(re.fullmatch(r"[0-9a-f]{64}", block["hash"]))
    intent = base64.b64decode(block["data"], validate=True)
    require(len(intent) == 32 and base64.b64encode(intent).decode() == block["data"])
    require(encode(block) == encode(dict(
        version=1, blockType=2, chainIdentifier=int(terms["extra"]["zenonChain"]["chainIdentifier"]),
        hash=block["hash"], previousHash=frontier["hash"], height=frontier["height"] + 1,
        momentumAcknowledged=dict(height=momentum["height"], hash=momentum["hash"]),
        address=buyer["expectedAddress"], publicKey=buyer["expectedPublicKey"], signature="",
        toAddress=terms["payTo"], amount=terms["amount"], tokenStandard=terms["asset"],
        fromBlockHash="0" * 64, data=block["data"], fusedPlasma=observations["buyer"]["plasma"]["basePlasma"],
        difficulty=0, nonce="0" * 16)))
    return encode(result)


def prepare_original_payment(selected):
    """Encode one synthetic checkpoint only after matching independent commit pins."""
    result = purchase_operation(selected, ("funding", "originalUnsignedBlock", "accountBlock", "expectedPins"),
                                mode="--original-payment", envelope="candidate", limit=131072)
    require(set(result) == {"originalPayment", "authority", "signatureValidation"}
            and result["authority"] == "NONE" and result["signatureValidation"] == "NOT_PERFORMED")
    text_bytes(result["originalPayment"], 65536)
    payment = decode(result["originalPayment"])
    origin = "https://127.0.0.1:" + str(selected["scenario"]["ports"]["https"])
    require(set(payment) == {"resourceUrl", "serializedCheckpoint", "expectedPins"}
            and encode(payment)[:-1].decode() == result["originalPayment"]
            and payment["resourceUrl"] == origin + "/funding"
            and payment["expectedPins"] == selected["expectedPins"])
    text_bytes(payment["serializedCheckpoint"], 32768)
    checkpoint = decode(payment["serializedCheckpoint"])
    require(set(checkpoint) == {"version", "authorization", "binding", "originalBytes", "digests"}
            and type(checkpoint["version"]) is int and checkpoint["version"] == 1
            and checkpoint["authorization"] == "NONE"
            and checkpoint["binding"] == selected["expectedPins"]["binding"]
            and checkpoint["digests"] == selected["expectedPins"]["digests"])
    # The checkpoint has its own wire order. Check each retained byte string
    # against the independent pins without reserializing the checkpoint.
    originals = checkpoint["originalBytes"]
    require(set(originals) == {"context", "requestBody", "paymentPayload", "paymentRequirements"}
            and originals["requestBody"] == ""
            and originals["context"] == selected["funding"]["originalRequest"]["contextBase64"])
    for key, text in originals.items():
        raw = base64.b64decode(text, validate=True)
        require(len(raw) <= 4096 and base64.b64encode(raw).decode() == text
                and pin(raw)["sha256"] == selected["expectedPins"]["digests"][key])
    return encode(result)


def prepare_grant_query(selected):
    """Bind the retained synthetic original before the lookup proof exists."""
    text_bytes(selected["originalPayment"], 65536)
    text_bytes(selected["requestId"], 128)
    result = purchase_operation(selected, ("originalPayment", "requestId", "expectedPins"),
                                mode="--grant-query", envelope="lookup", limit=16384)
    require(set(result) == {"originalFunding", "grant", "request"})
    buyer, provider = selected["scenario"]["buyer"], selected["scenario"]["provider"]
    identity = decode(result["originalFunding"])
    transaction = selected["expectedPins"]["binding"]["paymentHash"]
    require(set(identity) == {"transactionId", "network", "chainProfile", "asset", "amount", "payee", "offerId",
                              "offerVersion", "holderId", "capabilityCommitment", "paymentResourceDigest",
                              "paymentRequirementDigest", "paymentIntentDigest", "grantFundingCommitment"}
            and encode(identity)[:-1].decode() == result["originalFunding"]
            and identity["transactionId"] == "zenontx:" + transaction
            and identity["capabilityCommitment"] == result["grant"]["capabilityCommitment"]
            and identity["holderId"] == buyer["expectedAddress"])
    require(result["grant"] == dict(grantId="funding_lookup_" + transaction,
                                    capabilityCommitment=provider["selection"]["capabilityCommitment"]))
    digest = result["request"]["canonicalBodyDigest"]
    require(re.fullmatch("sha256:[0-9a-f]{64}", digest))
    require(encode(result["request"]) == encode(dict(
        modelVersion=1, grantId=result["grant"]["grantId"], requestId=selected["requestId"],
        method="GET", routeId="original-funding-grant-read-v1", canonicalBodyDigest=digest,
        selectedContentType="application/json", maxCostUnits=1)))
    return encode(result)


def provider_chain(scenario):
    return dict(selection=scenario["provider"]["chainSelection"],
                rpcUrl=f"ws://127.0.0.1:{scenario['ports']['providerRpc']}/",
                rpcTimeoutMs=scenario["timing"]["rpcTimeoutMs"])


def check_provider_observations(selected, unsigned, observed, mark_stage):
    """Check the provider's independent reads without a signed block or lookup response."""
    mark_stage("PROVIDER_OBSERVATIONS")
    scenario, frontiers = selected["scenario"], selected["observations"]
    provider, ports = scenario["provider"], scenario["ports"]
    timing = scenario["timing"]
    budget = dict(fundingDeadlineMs=timing["fundingDeadlineMs"],
                  requestDeadlineMs=timing["client"]["requestDeadlineMs"],
                  requestResponseDeadlineMs=timing["ingress"]["requestResponseDeadlineMs"],
                  idleSocketDeadlineMs=timing["ingress"]["idleSocketDeadlineMs"])
    raw = encode(dict(block=unsigned, accepted=provider["terms"]["requirement"], pollBudget=budget,
                      inclusion=observed["inclusion"],
                      chain=provider_chain(scenario), buyerPort=ports["buyerRpc"], providerPort=ports["providerRpc"],
                      frontierMomentum=frontiers["frontierMomentum"], frontierAccountBlock=frontiers["frontierAccountBlock"],
                      provider=observed["provider"]))
    require(len(raw) <= 2 * 1024 * 1024)
    result = node_line(("qualification/prepare-clean-purchase.mjs", "--provider-observations"), raw, 64)
    require(result == b"CLEAN_PROVIDER_OBSERVATIONS_MATCHED\n")


def task_profile_templates(scenario):
    """Build the two path-free profiles for one fresh, synthetic 100-request purchase."""
    ports, buyer, provider, timing, client, ingress = scenario_fields(scenario)
    origin = f"https://127.0.0.1:{ports['https']}"
    funding = origin + "/funding"
    if scenario["version"] == 2:
        buyer = dict(buyer, **prepare_task_purchase(buyer, provider, ports["https"]))

    def endpoint(name):
        route = dict(hostname="localhost", ipv4Address="127.0.0.1", path="/rpc/" + name)
        return dict(route=route, timeoutMs=timing["readTimeoutMs"], closeGraceMs=client["closeGraceMs"])

    reads = dict(endpoints=[endpoint("first"), endpoint("second")], accountEndpoint=endpoint("account"))
    custody = dict(policyVersion=1, maxRequests=128, serviceResourceUrl=origin + "/service-credit/v1/execute")
    configuration = dict(
        storeOptions=dict(resourceUrl=funding, custodyPolicy=custody),
        fundingOptions=dict(
            expectedPublicKey=buyer["expectedPublicKey"], expectedAddress=buyer["expectedAddress"],
            deadlineMs=timing["fundingDeadlineMs"], readSessionOptions=reads,
            fundingTransportOptions=dict(resourceUrl=funding, maxRequestStarts=1, **client)),
        serviceOptions=dict(
            assetInfo=buyer["assetInfo"], contextLimit=16, deadlineMs=timing["serviceDeadlineMs"],
            transportOptions=dict(origin=origin, maxRequestStarts=128, maxConcurrentRequests=1, **client)))
    storage = dict(version=1, mode="CREATE_NEW", storeId=buyer["storeId"],
                   ownerId=buyer["ownerId"], policy=buyer["policy"])
    run = dict(operatorBootstrapVersion=3, productProfileVersion=3, configuration=configuration, limits={},
               loopbackRead=dict(profile="LOOPBACK_QUALIFICATION_V1", port=ports["buyerRpc"]),
               spendingFile=dict(storageProfile=storage), spending=dict(paymentId=buyer["paymentId"]),
               publicCaPem=buyer["publicCaPem"], paymentRequiredHeader=buyer["paymentRequiredHeader"],
               purchaseExpectationJson=buyer["purchaseExpectationJson"])

    limits = dict(maxHeaderBytes=16384, maxHeaderCount=64, maxConcurrentSockets=8, maxConcurrentRequests=8,
                  maxConnectionStarts=128, maxRequestStarts=128, metricsCounterLimit=1000, **ingress)
    server = dict(
        providerBootstrapVersion=3, applicationMode="FRESH", recovery=None, witness=None,
        offer=provider["offer"], executionSetup=provider["executionSetup"],
        service=dict(productId="execution-receipt-v1", selectedDurationMs=timing["selectedDurationMs"]),
        funding=dict(resourceUrl=funding, selection=provider["selection"], terms=provider["terms"],
                     authorityRecord=provider["authorityRecord"], observerCatchUp=provider["observerCatchUp"],
                     pendingObservationMode="JOURNAL_ONLY", maxIntakeAttempts=1,
                     maxPendingReconciliations=2, closeBudgetMs=1000),
        chain=provider_chain(scenario),
        transport=dict(origin=origin, bind=dict(host="127.0.0.1", port=ports["https"], exclusive=True),
                       limits=limits, generation=provider["generation"]),
        serviceStore=dict(busyTimeoutMs=timing["busyTimeoutMs"], maxStateBytes=1048576,
                          maxGrants=1, maxOffers=1, maxRequests=100),
        intakeStore=dict(ledgerDomain=provider["ledgerDomain"], maxChallenges=1),
        journal=dict(maxFileBytes=4194304, maxRecords=1),
        control=dict(maxCommands=2, maxInputBytes=1048576, maxOutputBytes=1048576, maxLineBytes=16384,
                     closeWaitMs=timing["closeWaitMs"], operationBudgetMs=timing["operationBudgetMs"]))
    profiles = dict(runProfile=encode(run)[:-1].decode(), providerProfile=encode(server)[:-1].decode())
    for name, text in profiles.items():
        text_bytes(text, RUNNER["CAPS"][name])
    return profiles


def bind_task_paths(buyer, provider, host, task_scratch):
    """Fill only absent fields on the two decoded version-3 templates."""
    root = Path(host["spendingRoot"]).parent
    require(task_scratch is None or root == task_scratch)
    budget, journal = task_roots(root)
    require(str(budget) == host["spendingRoot"] and str(journal) == host["journalRoot"])

    def put(section, **paths):
        require(type(section) is dict and section.keys().isdisjoint(paths))
        section.update({key: str(path) for key, path in paths.items()})

    funding = root / "funding"
    put(buyer["configuration"]["storeOptions"], allowedRoot=funding, databasePath=funding / "checkpoint.sqlite")
    put(buyer["spendingFile"], allowedRoot=budget)
    put(buyer["spendingFile"]["storageProfile"], databasePath=budget / "account.sqlite")
    put(provider["serviceStore"], allowedRoot=funding, databasePath=funding / "backend.sqlite")
    put(provider["intakeStore"], allowedRoot=journal, databasePath=journal / "intake.sqlite")
    put(provider["journal"], allowedRoot=journal, directory=journal / "journal")
    put(provider["funding"], observerRoot=journal / "observers")


def check_fresh_profiles(templates, scratch, policy, mark_stage):
    """Decode the future task paths and public profiles before collecting any responses."""
    run, serve = _checked_fresh_profiles(templates, scratch, policy, mark_stage)
    return len(run) + len(serve)


def _checked_fresh_profiles(templates, scratch, policy, mark_stage):
    mark_stage("TASK_PROFILES")
    buyer, provider = (decode(templates[name]) for name in ("runProfile", "providerProfile"))
    budget, journal = task_roots(scratch)
    bind_task_paths(buyer, provider, dict(spendingRoot=str(budget), journalRoot=str(journal)), scratch)
    buyer["spendingFile"]["filePolicy"] = policy
    run, serve = encode(buyer), encode(provider)
    require(len(run) <= RUNNER["CAPS"]["runProfile"] + 1 and len(serve) <= RUNNER["CAPS"]["providerProfile"] + 1)
    result = node_line(("qualification/prepare-clean-purchase.mjs", "--task-profiles"), run + serve, 64)
    require(result == b"CLEAN_TASK_PROFILES_MATCHED\n")
    # Neither transport LF is part of the file pinned by task_profile_pins.
    return run[:-1], serve[:-1]


def _host_line(raw, runtime, policy, required, available):
    return encode(dict(version=1, status="HOST_INPUTS_PREPARED", selectionSha256=pin(raw)["sha256"],
                       runtimeBinaryPin=runtime, filePolicy=policy, requiredFreeBytes=str(required),
                       availableBytes=str(available), applicationProgramsExecuted=0,
                       nativeAcceptance="NOT_ESTABLISHED"))


def bind_host(selection, task_scratch=None, *, planning_requests=False):
    raw = text_bytes(selection["hostSelection"], RUNNER["MANIFEST_CAP"])
    host = decode(raw.decode("utf-8"))
    require(type(host) is dict and set(host) == {"version", "nodePath", "spendingRoot", "journalRoot",
                                                "reservedBytes", "maxDatabaseBytes"})
    require(type(host["version"]) is int and host["version"] == 1)
    for name in ("nodePath", "spendingRoot", "journalRoot"):
        absolute(host[name])
    require(host["spendingRoot"] != host["journalRoot"])

    receipt = text_bytes(selection["hostReceipt"], 65536)
    observed = decode(receipt.decode("utf-8"))
    require(type(observed) is dict)
    runtime = observed["runtimeBinaryPin"]
    # The host reader requires the ELF64 header and at least one program header.
    RUNNER["require_pin"](runtime, 64 + 56, 268435456)
    device = observed["filePolicy"]["expectedDevice"]
    decimal(device)
    policy = dict(expectedDevice=device, reservedBytes=host["reservedBytes"],
                  maxDatabaseBytes=host["maxDatabaseBytes"])
    required = RUNNER["spending_required_bytes"](policy)
    available = decimal(observed["availableBytes"])
    require(available >= required)
    # Compare the exact host record, including integer types and the final LF.
    require(receipt == _host_line(raw, runtime, policy, required, available))
    inputs = _bind_profiles(selection, host, policy, task_scratch, planning_requests=planning_requests)
    return dict(path=host["nodePath"], **runtime), inputs, available - required


def _bind_profiles(selection, host, policy, task_scratch, *, planning_requests):
    """Only paths and the spending policy enter the DATA producers."""
    inputs = selection["bundleInput"]
    names = {"runProfile", "providerProfile", "originalFunding"}
    if not planning_requests:
        names.update(("requestPlan", *channel_fields(inputs), "serviceAuthorizations", "profilePlan"))
    if planning_requests or selection["version"] == 1:
        names.add("inclusion")
    require(type(inputs) is dict and set(inputs) == names and all(type(v) is str for v in inputs.values()))
    buyer = decode(inputs["runProfile"])
    require(encode(buyer)[:-1].decode("utf-8") == inputs["runProfile"])
    provider = decode(inputs["providerProfile"])
    if selection["version"] == 3:
        require(encode(provider)[:-1].decode("utf-8") == inputs["providerProfile"])
        bind_task_paths(buyer, provider, host, task_scratch)
        inputs = dict(inputs, providerProfile=encode(provider)[:-1].decode("utf-8"))
    spending = buyer["spendingFile"]
    require(spending["allowedRoot"] == host["spendingRoot"] and "filePolicy" not in spending)
    require(provider["journal"]["allowedRoot"] == host["journalRoot"])
    spending["filePolicy"] = policy
    return {**inputs, "runProfile": encode(buyer)[:-1].decode("utf-8")}


def prepare_observer(inputs, source):
    """Use the bundle's provider and retain the reviewed order and exact raw replies."""
    require(type(source) is dict and set(source) == {"request", "envelope", "replies"})
    for value in source.values():
        text_bytes(value, OBSERVER_LIMIT)
    plan = decode(inputs["profilePlan"])
    require(type(plan) is dict and "observerRecordKey" not in plan
            and encode(plan)[:-1].decode() == inputs["profilePlan"])
    payload = encode(dict(source, providerProfile=inputs["providerProfile"]))
    require(len(payload) <= LIMIT)
    report = decode(node_line((RUNNER["PREFLIGHT"], "--prepare-observer-fixture"), payload, LIMIT))
    observer = text_bytes(report["observerPreparation"], OBSERVER_LIMIT)
    attestation = RUNNER["read_fixture_attestation"](observer)
    request = attestation["request"]
    replies = [item["reply"] for item in decode(observer)["observations"]]
    for key, value in (("request", request), ("envelope", attestation["envelope"]), ("replies", replies)):
        require(encode(value)[:-1].decode() == source[key])

    # Derive both bundle fields from the retained request and compare the whole
    # receipt, including integer types and the digest of the exact observer line.
    evidence = request["unsignedFundingEvidence"]
    position = {k: evidence["inclusionEvidence"][k] for k in ("transactionHash", "momentumHeight", "momentumHash")}
    require(evidence["transactionId"] == "zenontx:" + position["transactionHash"]
            == decode(inputs["originalFunding"])["transactionId"])
    inclusion = encode(position)[:-1].decode()
    plan["observerRecordKey"] = request["recordKey"]
    require(encode(report) == encode(dict(
        version=1, status="OBSERVER_FIXTURE_PREPARED", nativeExecutions=0, authority="NONE",
        attestationVerification="NOT_ESTABLISHED", observerRecordKey=request["recordKey"], inclusion=inclusion,
        observerPreparation=observer.decode(), observerPreparationPin=pin(observer))))
    return observer, dict(inputs, inclusion=inclusion, profilePlan=encode(plan)[:-1].decode())


def read_selection(stream, selection_sha256, mark_stage):
    mark_stage("SELECTION")
    require(type(selection_sha256) is str and re.fullmatch(r"[0-9a-f]{64}", selection_sha256))
    raw = stream.read(LIMIT + 1)
    require(0 < len(raw) <= LIMIT and pin(raw)["sha256"] == selection_sha256)
    selected = decode(raw.decode("utf-8"))
    require(type(selected) is dict and type(selected.get("version")) is int and selected["version"] in (1, 2, 3, 4))
    return selected


def check_source(selected, mark_stage):
    mark_stage("SOURCE_PLAN")
    require(pin(encode(RUNNER["source_pin_plan"](HERE.parent)))["sha256"] == selected["sourcePinsSha256"])


def service_workload(spec):
    """Keep original order. The first call also selects the replay and stopped recovery."""
    require(type(spec) is dict)
    if set(spec) == {"originals"}:
        rows = spec["originals"]
        require(type(rows) is list and len(rows) == REQUEST_COUNT)
    else:
        require(set(spec) == {"firstRequestId", "remainingIdPrefix", "maxCostUnits"})
        prefix = spec["remainingIdPrefix"]
        require(type(prefix) is str and 1 <= len(prefix) <= 126)
        ids = [spec["firstRequestId"], *(prefix + str(i) for i in range(1, REQUEST_COUNT))]
        rows = [dict(requestId=key, maxCostUnits=spec["maxCostUnits"]) for key in ids]

    seen, originals = set(), []
    for row in rows:
        require(type(row) is dict and set(row) == {"requestId", "maxCostUnits"})
        key, ceiling = row["requestId"], row["maxCostUnits"]
        require(type(key) is str and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", key) and key not in seen)
        require(type(ceiling) is int and 1 <= ceiling <= 2**53 - 1)
        seen.add(key)
        originals.append(dict(requestId=key, maxCostUnits=ceiling))
    return originals


def plan_service_requests(stream, selection_sha256, mark_stage=lambda _stage: None, *, channel=False):
    """Project exact original bytes from the task templates before collecting any service headers."""
    selected = read_selection(stream, selection_sha256, mark_stage)
    return project_service_requests(selected, selection_sha256, mark_stage, channel=channel)


def channel_summary(commands, replies, rpc, service=None):
    """Measure a funding prefix plus projected service bytes, or the entire emitted channel."""
    n = RUNNER["FIRST_SERVICE_REPLY"]
    size = dict(input=sum(map(len, commands)), output=sum(map(len, replies)),
                longestLine=max(map(len, commands + replies)) - 1)
    if service is not None:
        size["input"] += service["input"]
        size["output"] += service["output"]
        size["longestLine"] = max(size["longestLine"], service["longestLine"])
    return dict(buyerChannelBytes=size, fundingCommandsPin=pin(b"".join(commands[:n])),
                fundingRepliesPin=pin(b"".join(replies[:n])),
                rpcFixturePin=pin(text_bytes(rpc["rpcFixture"], RUNNER["CAPS"]["rpcFixture"])),
                expectedRpcCalls=rpc["expectedRpcCalls"], minimumProviderJournalBytes=rpc["minimumProviderJournalBytes"])


def channel_required_bytes(policy, plan, profile_pins, private_bytes):
    """Minimum space already known before any service responses or layout writes."""
    # The output count includes the funding replies. Service headers may
    # be shorter than projected, so only charge the fixed command prefix.
    fixed = (plan["fundingCommandsPin"], plan["rpcFixturePin"], *profile_pins.values())
    return (RUNNER["spending_required_bytes"](policy) + private_bytes
            + sum(row["bytes"] for row in fixed) + plan["buyerChannelBytes"]["output"])


def _project_channel(inputs, projection, cycle, mark_stage):
    """Keep the expanded transcript private while checking the channel summary."""
    require(projection["expectationsOnly"] is True)
    buyer, provider = decode(inputs["runProfile"]), decode(inputs["providerProfile"])
    line_cap = buyer["limits"].get("maxLineBytes", 262144)
    n = RUNNER["FIRST_SERVICE_REPLY"]

    def frames(key, cap):
        data = text_bytes(projection[key], RUNNER["CAPS"][cap])
        return RUNNER["capture_jsonl_object_frames"](data, n, line_cap)

    commands = frames("fundingCommands", "commands")
    replies = frames("fundingReplies", "runReplies")
    original = RUNNER["declared_original_payment"]([decode(line) for line in commands], replies, buyer)
    require(encode(original)[:-1].decode() == inputs["originalPayment"])

    mark_stage("RPC_CYCLE")
    fields = {key: inputs[key] for key in ("runProfile", "providerProfile", "inclusion")}
    payload = encode(dict(fields, fundingCommands=projection["fundingCommands"], rpcCycle=cycle))
    require(len(payload) <= LIMIT)
    rpc = decode(node_line((RUNNER["PREFLIGHT"], "--prepare-rpc-fixture"), payload, LIMIT))
    fixture = text_bytes(rpc["rpcFixture"], RUNNER["CAPS"]["rpcFixture"])
    counts = RUNNER["fixture_rpc_counts"](fixture, original["expectedPins"]["binding"]["paymentHash"], buyer, provider)
    minimum = rpc["minimumProviderJournalBytes"]
    require(type(minimum) is int and 0 < minimum <= provider["journal"]["maxFileBytes"])
    require(encode(rpc) == encode(dict(version=1, status="RPC_FIXTURE_PREPARED", nativeExecutions=0,
        rpcFixture=fixture.decode(), fixturePins=dict(rpcFixture=pin(fixture)), expectedRpcCalls=counts,
        minimumProviderJournalBytes=minimum)))
    summary = channel_summary(commands, replies, rpc, projection["buyerServiceBytes"])
    require(encode(summary["buyerChannelBytes"]) == encode(projection["buyerChannelBytes"]))
    return summary, fixture


def request_templates(bundle, mark_stage):
    if type(bundle) is not dict or "scenario" not in bundle:
        return bundle
    mark_stage("TASK_PROFILES")
    require(set(bundle) == {"scenario", "originalFunding", "inclusion"})
    return dict(task_profile_templates(bundle["scenario"]),
                originalFunding=bundle["originalFunding"], inclusion=bundle["inclusion"])


def task_profile_pins(inputs):
    return {name: pin(inputs[name].encode()) for name in ("runProfile", "providerProfile")}


def expand_observer_pages(channel, inclusion, *, fixture=None):
    """Build synthetic replies from contiguous pages and the final provider poll."""
    raw = text_bytes(channel["observerPages"], OBSERVER_LIMIT)
    selection = decode(raw)
    require(type(selection) is dict and set(selection) == {"version", "checkpoint", "pages"}
            and type(selection["version"]) is int and selection["version"] == 1 and encode(selection)[:-1] == raw)
    pages, cursor = selection["pages"], selection["checkpoint"]
    require(type(pages) is list and 1 <= len(pages) <= 4 and type(cursor) is dict and type(cursor["height"]) is int)
    cycle = decode(text_bytes(channel["rpcCycle"], 1024 * 1024))
    require(type(cycle["version"]) is int)
    if fixture is None:
        require(cycle["version"] == 2)
        polls = cycle["provider"]["polls"]
        require(type(polls) is list and polls and type(polls[-1]) is dict)
        block = polls[-1]
    else:
        # Only the RPC producer restores the retained transaction. Use its
        # checked lookup result, never a second block supplied to the observer.
        require(cycle["version"] == 3)
        lookup = decode(fixture)["transcript"]["/"][-1]
        require(lookup["method"] == "ledger.getAccountBlockByHash"
                and lookup["params"] == [cycle["originalTransactionHash"]])
        block = lookup["result"]
        poll = cycle["provider"]["pollPlan"]
        require(encode(block["confirmationDetail"]) == encode(poll["confirmationDetail"])
                and encode(block["basePlasma"]) == encode(poll["basePlasma"]))
    detail = block["confirmationDetail"]
    require(type(detail) is dict and type(detail["numConfirmations"]) is int)
    position = dict(transactionHash=block["hash"], momentumHeight=detail["momentumHeight"],
                    momentumHash=detail["momentumHash"])
    require(encode(position)[:-1].decode() == inclusion and block["hash"] == cycle["originalTransactionHash"])

    included = None
    replies = []
    for page in pages:
        require(type(page) is list and page)
        checkpoint = cursor
        for item in page:
            require(type(item["height"]) is int and item["height"] == cursor["height"] + 1
                    and item["previousHash"] == cursor["hash"])
            if item["height"] == detail["momentumHeight"]:
                require(item["hash"] == detail["momentumHash"] and item["timestamp"] == detail["momentumTimestamp"])
                included = item
            cursor = item
        # The page ends at its own synthetic frontier. Do not expose the
        # final lookup before inclusion or carry its count back in time.
        observed = None
        if included is not None:
            depth = cursor["height"] - included["height"] + 1
            observed = dict(block, confirmationDetail=dict(detail, numConfirmations=depth))
        reply = dict(checkpoint=checkpoint, frontier=cursor, momentums=dict(count=len(page), list=page),
                     inclusionMomentum=included, accountBlock=observed)
        encoded = encode(reply)[:-1]
        require(len(encoded) <= OBSERVER_LIMIT)
        replies.append(encoded.decode())
    require(included is not None and cursor["height"] - included["height"] + 1 == detail["numConfirmations"])
    result = encode(replies)[:-1]
    require(len(result) <= OBSERVER_LIMIT)
    return result.decode()


def check_purchase_input(purchase):
    """Accept only independent inputs for a fresh synthetic purchase and a stable RPC cycle."""
    names = {"scenario", "funding", "observations", "accountBlock", "expectedPins", "query", "transport",
             "inclusion", "provider", "observerPages"}
    require(type(purchase) is dict and set(purchase) == names and all(type(v) is dict for v in purchase.values()))
    require(purchase["scenario"]["version"] == 2 and set(purchase["funding"]) == {
        "originalRequest", "compiledSporkIds", "policy", "runtimeContextDigest"})
    require(set(purchase["observations"]) == {"frontierMomentum", "frontierAccountBlock", "buyer"}
            and set(purchase["inclusion"]) == {"transactionHash", "momentumHeight", "momentumHash"}
            and set(purchase["query"]) == {"requestId", "proof"}
            and set(purchase["transport"]) == {"handshakeDeadlineMs", "requestDeadlineMs", "closeGraceMs"}
            and "pollPlan" in purchase["provider"] and "polls" not in purchase["provider"])


def _reviewed_unsigned(selection, unsigned_pin, mark_stage):
    # Keep the returned block and provider observations out of the unsigned projection.
    mark_stage("UNSIGNED_BLOCK")
    unsigned_line = prepare_unsigned_block(selection)
    if unsigned_pin is not None:
        require(encode(unsigned_pin) == encode(pin(unsigned_line)))
    return decode(unsigned_line)["originalUnsignedBlock"]


def _purchase_lookup(selection, account_block, pins, request_id, mark_stage, *, unsigned_pin=None, inclusion=None):
    unsigned = _reviewed_unsigned(selection, unsigned_pin, mark_stage)
    mark_stage("ORIGINAL_PAYMENT")
    require(unsigned["hash"] == pins["binding"]["paymentHash"])
    if inclusion is not None:
        require(unsigned["hash"] == inclusion["transactionHash"])
    scenario = selection["scenario"]
    payment = decode(prepare_original_payment(dict(version=1, scenario=scenario, funding=selection["funding"],
                                                   originalUnsignedBlock=unsigned, accountBlock=account_block,
                                                   expectedPins=pins)))["originalPayment"]
    mark_stage("GRANT_QUERY")
    lookup = prepare_grant_query(dict(version=1, scenario=scenario, originalPayment=payment,
                                      expectedPins=pins, requestId=request_id))
    return payment, lookup


def _read_block_return(stream, selection_sha256, material_sha256, mark_stage, *, lookup):
    """Read the private return line and the original unsigned selection through EOF."""
    mark_stage("PURCHASE_MATERIAL")
    line = stream.readline(LIMIT + 1)
    require(0 < len(line) <= LIMIT and line.endswith(b"\n") and pin(line)["sha256"] == material_sha256)
    material = decode(line.decode("utf-8"))
    fields = {"version", "unsignedBlockPin", "accountBlock"}
    if lookup:
        fields.update(("expectedPins", "requestId"))
    require(type(material) is dict and set(material) == fields)
    require(type(material["version"]) is int and material["version"] == 1
            and type(material["accountBlock"]) is dict)
    RUNNER["require_pin"](material["unsignedBlockPin"], 1, 16384)
    if lookup:
        require(type(material["expectedPins"]) is dict)
        text_bytes(material["requestId"], 128)
    return read_selection(stream, selection_sha256, mark_stage), material


def _fixture_base64(text):
    text_bytes(text, 5464)
    raw = base64.b64decode(text, validate=True)
    require(0 < len(raw) <= 4096 and base64.b64encode(raw).decode() == text)
    return raw


def _payment_payload_bytes(unsigned, block, challenge):
    """Independent wire projection for a fresh synthetic fixture. No checkpoint input or output."""
    require(len(_fixture_base64(block["signature"])) == 64)
    require(encode(block) == encode(dict(unsigned, signature=block["signature"])))
    accepted, = challenge["accepts"]
    subject = encode(dict(x402Version=2, resource=challenge["resource"], accepted=accepted))[:-1]
    intent = pin(subject)["sha256"]
    require(_fixture_base64(unsigned["data"]).hex() == intent)

    # The payload has wire order, unlike canonical plan JSON. The resource
    # and requirement are sorted snapshots, but the UserSend has fixed DTO
    # order regardless of the property order in the returned block.
    fields = ("version chainIdentifier blockType hash previousHash height momentumAcknowledged address "
              "toAddress amount tokenStandard fromBlockHash data fusedPlasma difficulty nonce publicKey signature").split()
    transaction = {key: block[key] for key in fields}
    ack = block["momentumAcknowledged"]
    transaction["momentumAcknowledged"] = dict(hash=ack["hash"], height=ack["height"])
    snapshot = decode(subject)
    payload = dict(x402Version=2, resource=snapshot["resource"], accepted=snapshot["accepted"],
                   payload=dict(transaction=transaction, intentDigest=intent))
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    require(len(raw) <= 4096)
    return raw


def plan_commit_pins(stream, selection_sha256, material_sha256, mark_stage=lambda _stage: None):
    """Propose binding and digests for separate review without calling the payment encoder."""
    selection, material = _read_block_return(stream, selection_sha256, material_sha256, mark_stage, lookup=False)
    unsigned = _reviewed_unsigned(selection, material["unsignedBlockPin"], mark_stage)
    mark_stage("COMMIT_PINS")
    ports, buyer, provider, *_ = scenario_fields(selection["scenario"])
    pair = prepare_task_purchase(buyer, provider, ports["https"])
    requirements = _fixture_base64(pair["paymentRequiredHeader"])
    challenge = decode(requirements.decode("utf-8"))
    origin = "https://127.0.0.1:" + str(ports["https"])
    require(set(challenge) == {"x402Version", "resource", "accepts"} and challenge["x402Version"] == 2
            and challenge["resource"]["url"] == origin + "/funding"
            and encode(challenge["accepts"]) == encode([provider["terms"]["requirement"]]))
    payload = _payment_payload_bytes(unsigned, material["accountBlock"], challenge)
    request = selection["funding"]["originalRequest"]
    require(request["requestBodyBase64"] == "")
    binding = dict(requestId=request["requestId"], contextId=request["contextId"],
                   paymentHash=unsigned["hash"], origin=origin)
    originals = dict(requestBody=b"", context=_fixture_base64(request["contextBase64"]),
                     paymentRequirements=requirements, paymentPayload=payload)
    digests = {name: pin(raw)["sha256"] for name, raw in originals.items()}
    return encode(dict(version=1, status="COMMIT_PINS_PLANNED", authority="NONE", signatureValidation="NOT_PERFORMED",
                       selectionSha256=selection_sha256, materialSha256=material_sha256,
                       candidatePins=dict(binding=binding, digests=digests)))


def _read_purchase_lookup(stream, selection_sha256, material_sha256, mark_stage):
    selection, material = _read_block_return(stream, selection_sha256, material_sha256, mark_stage, lookup=True)
    _, lookup = _purchase_lookup(selection, material["accountBlock"], material["expectedPins"],
                                 material["requestId"], mark_stage, unsigned_pin=material["unsignedBlockPin"])
    return selection, material, lookup


def plan_fixture_lookup(selection, block_return, *, selection_sha256, block_return_sha256,
                        commit_plan_sha256, request_id, mark_stage=lambda _stage: None):
    """Use only the pins from an independently reviewed, reproduced commit plan."""
    mark_stage("FIXTURE_LOOKUP")
    require(type(selection) is bytes and 0 < len(selection) <= LIMIT)
    require(type(block_return) is bytes and 0 < len(block_return) <= LIMIT
            and block_return.endswith(b"\n") and block_return.count(b"\n") == 1)
    require(all(type(digest) is str and re.fullmatch(r"[0-9a-f]{64}", digest)
                for digest in (selection_sha256, block_return_sha256, commit_plan_sha256)))
    text_bytes(request_id, 128)
    plan = plan_commit_pins(io.BytesIO(block_return + selection), selection_sha256, block_return_sha256, mark_stage)
    mark_stage("COMMIT_REVIEW")
    require(pin(plan)["sha256"] == commit_plan_sha256)
    material = encode(dict(decode(block_return), requestId=request_id, expectedPins=decode(plan)["candidatePins"]))
    require(len(material) <= LIMIT)
    # Both lines still need review. Only the subsequent, independently pinned
    # prepare_lookup_message call may export the request to the response reader.
    _, _, lookup = _read_purchase_lookup(io.BytesIO(material + selection), selection_sha256,
                                         pin(material)["sha256"], mark_stage)
    return material, lookup


def _capability_bytes(request):
    # The proof covers sorted request fields, not the dispatcher's wire order or the line ending.
    return b"zenon-x402-service-credit-request-v1\0" + encode(request)[:-1]


def _capability_messages(requests, mark_stage):
    """Compare the application codec with an independent projection before releasing any message."""
    mark_stage("CAPABILITY_MESSAGES")
    payload = encode(requests)
    require(len(requests) in (1, REQUEST_COUNT) and len(payload) <= 524288)
    raw = node_line(("qualification/prepare-clean-purchase.mjs", "--capability-messages"), payload, 131072)
    messages = decode(raw)
    require(type(messages) is list and encode(messages) == raw)
    result = []
    for request, message in zip(requests, messages, strict=True):
        expected = _capability_bytes(request)
        require(message == base64.b64encode(expected).decode("ascii"))
        fields = {name: request[name] for name in ("grantId", "requestId", "maxCostUnits")}
        result.append(dict(proofFields=dict(proofVersion=1, **fields), messageBase64=message))
    return result


def prepare_lookup_message(stream, *, selection_sha256, material_sha256, lookup_sha256,
                           mark_stage=lambda _stage: None):
    """Reproduce the reviewed lookup without passing its checkpoint or funding identity to the codec."""
    _, _, line = _read_purchase_lookup(stream, selection_sha256, material_sha256, mark_stage)
    mark_stage("LOOKUP_REVIEW")
    require(pin(line)["sha256"] == lookup_sha256)
    lookup = decode(line)
    message, = _capability_messages([lookup["request"]], mark_stage)
    return encode(dict(version=1, authority="NONE", lookupSha256=lookup_sha256,
                       capabilityCommitment=lookup["grant"]["capabilityCommitment"], **message))


def _check_lookup_proof_fields(proof, lookup):
    require(proof["grantId"] == lookup["grant"]["grantId"] and proof["requestId"] == lookup["request"]["requestId"]
            and encode(proof["maxCostUnits"]) == encode(lookup["request"]["maxCostUnits"]))


def synthetic_observer_pages(plan, scenario, block, inclusion, provider):
    """Expand a single-member synthetic lineage. Never change the independent position or poll."""
    require(type(plan) is dict and set(plan) == {"version", "checkpointPreviousHash", "checkpointTimestamp", "pages"}
            and type(plan["version"]) is int and plan["version"] == 1)
    require(type(inclusion) is dict and set(inclusion) == {"transactionHash", "momentumHeight", "momentumHash"}
            and inclusion["transactionHash"] == block["hash"] and type(inclusion["momentumHeight"]) is int)
    config = scenario["provider"]
    authority = decode(config["authorityRecord"])
    start = authority["bootstrapCheckpoint"]
    acknowledged = block["momentumAcknowledged"]
    minimum = authority["confirmationPolicy"]["minimumConfirmations"]
    limits = config["observerCatchUp"]
    require(type(start["height"]) is int and start["height"] >= acknowledged["height"]
            and (start["height"] != acknowledged["height"] or start["hash"] == acknowledged["hash"])
            and type(minimum) is int and minimum >= 1
            and type(limits["maximumPageEntries"]) is int and type(limits["maximumBackfillSpan"]) is int
            and type(limits["maximumMembersPerMomentum"]) is int and limits["maximumMembersPerMomentum"] >= 1)
    page_limit = min(64, limits["maximumPageEntries"], limits["maximumBackfillSpan"])
    pages = plan["pages"]
    require(type(pages) is list and 1 <= len(pages) <= 4)
    previous = plan["checkpointPreviousHash"]
    require(type(previous) is str and re.fullmatch(r"[0-9a-f]{64}", previous))
    seen = {previous}

    def momentum(height, digest, parent, timestamp, content):
        require(type(digest) is str and re.fullmatch(r"[0-9a-f]{64}", digest) and digest not in seen
                and 0 < height <= 2**53 - 1 and type(timestamp) is int and 0 < timestamp <= 2**53 - 1)
        seen.add(digest)
        # These are declared DATA labels, with the same inert fields as the independent example.
        return dict(version=1, chainIdentifier=block["chainIdentifier"], height=height, hash=digest,
                    previousHash=parent, timestamp=timestamp, content=content, changesHash="0" * 64,
                    data="", producer="producer.fixture", publicKey="", signature="")

    checkpoint = momentum(start["height"], start["hash"], previous, plan["checkpointTimestamp"], [])
    cursor, included, expanded = checkpoint, None, []
    for page in pages:
        require(type(page) is list and 1 <= len(page) <= page_limit)
        rows = []
        for entry in page:
            require(type(entry) is dict and set(entry) == {"hash", "timestamp"})
            height = cursor["height"] + 1
            content = []
            if height == inclusion["momentumHeight"]:
                require(entry["hash"] == inclusion["momentumHash"])
                content.append({k: block[k] for k in ("address", "hash", "height")})
            row = momentum(height, entry["hash"], cursor["hash"], entry["timestamp"], content)
            require(row["timestamp"] > cursor["timestamp"])
            if content:
                included = row
            rows.append(row)
            cursor = row
        expanded.append(rows)
    require(included is not None)
    depth = cursor["height"] - included["height"] + 1
    require(depth >= minimum)
    expected = dict(momentumHeight=included["height"], momentumHash=included["hash"],
                    momentumTimestamp=included["timestamp"], numConfirmations=depth)
    require(encode(provider["pollPlan"]["confirmationDetail"]) == encode(expected))
    result = dict(version=1, checkpoint=checkpoint, pages=expanded)
    require(len(encode(result)) - 1 <= OBSERVER_LIMIT)
    return result


def purchase_input_from_lookup(stream, *, selection_sha256, material_sha256, lookup_sha256, proof, transport,
                               inclusion, provider, observer_pages=None, observer_plan=None, mark_stage=lambda _stage: None):
    """Join separately supplied observations and proof metadata to the reviewed read request."""
    selection, material, line = _read_purchase_lookup(stream, selection_sha256, material_sha256, mark_stage)
    mark_stage("LOOKUP_REVIEW")
    require(pin(line)["sha256"] == lookup_sha256)
    _check_lookup_proof_fields(proof, decode(line))
    mark_stage("OBSERVER_PLAN")
    require((observer_pages is None) != (observer_plan is None))
    if observer_plan is not None:
        observer_pages = synthetic_observer_pages(observer_plan, selection["scenario"], material["accountBlock"],
                                                   inclusion, provider)
    mark_stage("PURCHASE_INPUT")
    purchase = dict(scenario=selection["scenario"], funding=selection["funding"], observations=selection["observations"],
                    accountBlock=material["accountBlock"], expectedPins=material["expectedPins"],
                    query=dict(requestId=material["requestId"], proof=proof), transport=transport,
                    inclusion=inclusion, provider=provider, observerPages=observer_pages)
    check_purchase_input(purchase)
    require(inclusion["transactionHash"] == material["expectedPins"]["binding"]["paymentHash"])
    raw = encode(purchase)
    require(len(raw) <= LIMIT)
    return decode(raw)


def check_purchase_observations(observations):
    """Check the independently selected fields before adding lookup data."""
    require(type(observations) is dict and set(observations) == {"transport", "inclusion", "provider", "observerPlan"}
            and all(type(value) is dict for value in observations.values()))
    require(set(observations["transport"]) == {"handshakeDeadlineMs", "requestDeadlineMs", "closeGraceMs"})
    provider = observations["provider"]
    provider_fields = {"networkInfo", "syncInfo", "heightTwo", "accountInfo", "unconfirmed", "pollPlan"}
    require(set(provider) in (provider_fields, provider_fields | {"token"})
            and type(provider["pollPlan"]) is dict
            and set(provider["pollPlan"]) == {"beforeConfirmation", "basePlasma", "confirmationDetail"})


def assemble_purchase_input(stream, selection_sha256, material_sha256, observations_sha256, mark_stage):
    """Join a reviewed synthetic observation line to the original two lookup inputs."""
    mark_stage("PURCHASE_OBSERVATIONS")
    line = stream.readline(LIMIT + 1)
    require(0 < len(line) <= LIMIT and line.endswith(b"\n") and pin(line)["sha256"] == observations_sha256)
    supplied = decode(line.decode("utf-8"))
    require(type(supplied) is dict and set(supplied) == {
        "version", "lookupSha256", "proof", "transport", "inclusion", "provider", "observerPlan"})
    require(type(supplied["version"]) is int and supplied["version"] == 1
            and type(supplied["lookupSha256"]) is str and re.fullmatch(r"[0-9a-f]{64}", supplied["lookupSha256"]))
    check_purchase_observations({k: supplied[k] for k in ("transport", "inclusion", "provider", "observerPlan")})
    proof = supplied["proof"]
    require(type(proof) is dict and set(proof) == {
        "proofVersion", "grantId", "requestId", "maxCostUnits", "publicKey", "signature"}
        and type(proof["proofVersion"]) is int and proof["proofVersion"] == 1)
    text_bytes(proof["signature"], 256)
    text_bytes(proof["publicKey"], 256)
    result = purchase_input_from_lookup(
        stream, selection_sha256=selection_sha256, material_sha256=material_sha256,
        lookup_sha256=supplied["lookupSha256"], proof=proof, transport=supplied["transport"],
        inclusion=supplied["inclusion"], provider=supplied["provider"], observer_plan=supplied["observerPlan"],
        mark_stage=mark_stage)
    return encode(result)


def expand_purchase_request(selected, mark_stage):
    """Derive the ordinary channel in memory. Always pin and retain the unexpanded selection."""
    if "purchaseInput" not in selected:
        return selected
    mark_stage("PURCHASE_INPUT")
    common = {"version", "hostSelection", "hostReceipt", "sourcePinsSha256", "workload"}
    require(selected["version"] == 3 and set(selected) == common | {"purchaseInput"})
    purchase = selected["purchaseInput"]
    check_purchase_input(purchase)
    service_workload(selected["workload"])
    check_source(selected, mark_stage)
    bundle, inputs = _purchase_channel_fields(purchase, mark_stage)
    expanded = dict({k: selected[k] for k in common}, bundleInput=bundle, channelInput=inputs)
    mark_stage("PURCHASE_INPUT")
    require(len(encode(expanded)) <= LIMIT)
    return expanded


def _purchase_channel_fields(purchase, mark_stage):
    """Reconstruct the same funding, RPC and observer inputs with or without a host."""
    scenario, funding, observations = (purchase[k] for k in ("scenario", "funding", "observations"))
    pins, query, inclusion = (purchase[k] for k in ("expectedPins", "query", "inclusion"))

    selection = dict(version=1, scenario=scenario, funding=funding, observations=observations)
    payment, line = _purchase_lookup(selection, purchase["accountBlock"], pins, query["requestId"], mark_stage,
                                     inclusion=inclusion)
    lookup = decode(line)
    _check_lookup_proof_fields(query["proof"], lookup)

    def canonical(value):
        return encode(value)[:-1].decode()

    plan = dict(version=1, **funding, expectedPins=pins, query=query, transport=purchase["transport"])
    cycle = dict(version=3, **observations, provider=purchase["provider"],
                 originalTransactionHash=inclusion["transactionHash"])
    bundle = dict(scenario=scenario, originalFunding=lookup["originalFunding"], inclusion=canonical(inclusion))
    inputs = dict(originalPayment=payment, fundingPlan=canonical(plan), rpcCycle=canonical(cycle),
                  observerPages=canonical(purchase["observerPages"]))
    return bundle, inputs


def project_service_requests(selected, selection_sha256, mark_stage, task_scratch=None, *, channel=False):
    if channel:
        selected = expand_purchase_request(selected, mark_stage)
    report, _ = _project_service_requests(selected, selection_sha256, mark_stage, task_scratch, channel=channel)
    return report


def _project_service_requests(selected, selection_sha256, mark_stage, task_scratch, *, channel):
    """Return the public shape of the private plan and any separate observer replay material."""
    originals, templates, extra = _request_fields(selected, mark_stage, channel=channel)
    mark_stage("HOST_INPUTS")
    _, inputs, _ = bind_host(dict(selected, bundleInput=templates), task_scratch, planning_requests=True)
    report, replies = _project_bound_requests(selected, originals, inputs, extra, mark_stage, channel=channel)
    report["selectionSha256"] = selection_sha256
    return report, replies


def _request_fields(selected, mark_stage, *, channel):
    names = {"version", "hostSelection", "hostReceipt", "sourcePinsSha256", "bundleInput", "workload"}
    extra = {}
    if channel:
        names.add("channelInput")
        extra = selected["channelInput"]
        required = channel_fields(extra)
        require(set(extra) in (required, required | {"observerReplies"}, required | {"observerPages"})
                and all(type(v) is str for v in extra.values()))
    require(selected["version"] == 3 and set(selected) == names)
    originals = service_workload(selected["workload"])
    templates = request_templates(selected["bundleInput"], mark_stage)
    return originals, templates, extra


def _project_bound_requests(selected, originals, inputs, extra, mark_stage, *, channel):
    """Project once. The caller binds the exact selection after checking the host receipt."""
    check_source(selected, mark_stage)

    def project(flag, status, source):
        payload = encode(source)
        require(len(payload) <= LIMIT)
        result = decode(node_line((RUNNER["PREFLIGHT"], flag), payload, LIMIT))
        require(type(result) is dict and result["status"] == status and type(result["version"]) is int
                and result["version"] == 1 and type(result["nativeExecutions"]) is int
                and result["nativeExecutions"] == 0 and result["authority"] == "NONE"
                and result["grantActivation"] == "NOT_ESTABLISHED")
        return result

    grant_inputs = dict(inputs)
    observer_plan = {}

    def project_observer(replies):
        mark_stage("OBSERVER_REQUEST")
        projected = project("--plan-observer-request", "OBSERVER_REQUEST_PLANNED", dict(grant_inputs, replies=replies))
        request = projected["observerRequest"]
        text_bytes(request, OBSERVER_LIMIT)
        record = decode(request)
        evidence = record["unsignedFundingEvidence"]
        position = evidence["inclusionEvidence"]
        revision = projected["observerRevision"]
        require(encode(record)[:-1].decode() == request and projected["attestationVerification"] == "NOT_ESTABLISHED"
                and type(revision) is int and 0 < revision <= 2**53 - 1
                and evidence["transactionId"] == decode(inputs["originalFunding"])["transactionId"]
                and encode({k: position[k] for k in ("transactionHash", "momentumHeight", "momentumHash")})[:-1].decode()
                == inputs["inclusion"])
        observer_plan.update(observerRequest=request, observerRevision=revision, attestationVerification="NOT_ESTABLISHED")
        return projected

    # V2 supplies the final poll up front. V3 requires the funding frames
    # and RPC producer first, then an independent observer projection.
    pages = "observerPages" in extra
    pages_from_fixture = False
    replies = None
    if pages:
        mark_stage("OBSERVER_PAGES")
        pages_from_fixture = decode(text_bytes(extra["rpcCycle"], 1024 * 1024))["version"] == 3
        if not pages_from_fixture:
            replies = expand_observer_pages(extra, inputs["inclusion"])
    elif "observerReplies" in extra:
        replies = extra["observerReplies"]
    if replies is not None:
        projected = project_observer(replies)
    else:
        mark_stage("GRANT_PROJECTION")
        projected = project("--plan-clean-grant", "CLEAN_GRANT_PROJECTED", inputs)
    grant = projected["predictedGrantId"]
    require(type(grant) is str and re.fullmatch(r"grant_[0-9a-f]{64}", grant))
    plan = encode(dict(selectedGrantId=grant, originals=originals))[:-1].decode()
    inputs["requestPlan"] = plan
    if channel:
        mark_stage("FUNDING_FRAMES")
        inputs.update({key: extra[key] for key in channel_fields(extra) - {"rpcCycle"}})
        projection = project("--prepare-funding-frames", "FUNDING_FRAMES_PREPARED", inputs)
    else:
        mark_stage("REQUEST_PROJECTION")
        projection = project("--plan-clean-requests", "CLEAN_REQUESTS_PLANNED", inputs)
    requests = projection["originalRequests"]
    require(projection["predictedGrantId"] == grant and type(requests) is list and len(requests) == REQUEST_COUNT)
    for item, text in zip(originals, requests, strict=True):
        require(text == RUNNER["service_request_text"](grant, item["requestId"], item["maxCostUnits"]))
    header_keys = {"funding", "grantLookup"} if channel else {"fundingMinimum", "grantLookupMinimum"}
    for name, keys in (("buyerServiceBytes", {"input", "output", "longestLine"}),
                       ("providerHeaderBytes", {*header_keys, "largestService"})):
        sizes = projection[name]
        require(type(sizes) is dict and set(sizes) == keys
                and all(type(size) is int and 0 < size <= 2**53 - 1 for size in sizes.values()))
    minimum = projection["minimumProviderStateBytes"]
    require(type(minimum) is int and 0 < minimum <= 2**53 - 1)
    report = dict(version=1, status="TASK_SERVICE_REQUESTS_PLANNED",
                  requestPlan=plan, originalRequests=requests, predictedGrantId=grant,
                  minimumProviderStateBytes=minimum, buyerServiceBytes=projection["buyerServiceBytes"],
                  providerHeaderBytes=projection["providerHeaderBytes"],
                  authority="NONE", grantActivation="NOT_ESTABLISHED", nativeExecutions=0)
    if "scenario" in selected["bundleInput"]:
        report["taskProfilePins"] = task_profile_pins(inputs)
    if channel:
        summary, fixture = _project_channel(inputs, projection, extra["rpcCycle"], mark_stage)
        if pages_from_fixture:
            mark_stage("OBSERVER_PAGES")
            replies = expand_observer_pages(extra, inputs["inclusion"], fixture=fixture)
            require(project_observer(replies)["predictedGrantId"] == grant)
        if pages:
            observer_plan["observerRepliesPin"] = pin(replies.encode())
        report.update(status="TASK_CHANNEL_PLANNED", expectationsOnly=True, **observer_plan, **summary)
    check_source(selected, mark_stage)
    return report, replies


def bind_service_plan(selected, task_scratch, mark_stage):
    """Rebuild the reviewed plan from its exact input. No profile or request list is copied by the owner."""
    mark_stage("SERVICE_PLAN")
    expected = selected["servicePlanSha256"]
    require(type(expected) is str and re.fullmatch(r"[0-9a-f]{64}", expected))
    headers = selected["serviceHeadersById"]
    require(type(headers) is dict and len(headers) == REQUEST_COUNT)
    for header in headers.values():
        RUNNER["require_service_proof_text"](header)
    raw = text_bytes(selected["requestInput"], LIMIT)
    digest = pin(raw)["sha256"]
    request = read_selection(io.BytesIO(raw), digest, mark_stage)
    request = expand_purchase_request(request, mark_stage)
    mark_stage("SERVICE_PLAN")
    channel = "channelInput" in request
    extra = selected["bundleInput"]
    names = {"profilePlan"} if channel else {"profilePlan", *channel_fields(extra)}
    require(type(extra) is dict and set(extra) == names and all(type(v) is str for v in extra.values()))
    report, replies = _project_service_requests(request, digest, mark_stage, task_scratch, channel=channel)
    mark_stage("SERVICE_PLAN")
    require(pin(encode(report))["sha256"] == expected)
    plan = report["requestPlan"]
    ids = [item["requestId"] for item in decode(plan)["originals"]]
    require(set(ids) == set(headers))
    ordered = [headers[key] for key in ids]
    base = dict(request_templates(request["bundleInput"], mark_stage))
    retained = selected["observerInput"]
    if channel:
        fields = request["channelInput"]
        if "observerRequest" in report:
            mark_stage("PLANNED_OBSERVER")
            require(retained["request"] == report["observerRequest"])
            if "observerPages" in fields:
                require(set(retained) == {"request", "envelope"})
                require(pin(replies.encode()) == report["observerRepliesPin"])
                retained = dict(retained, replies=replies)
            else:
                require(retained["replies"] == fields["observerReplies"])
        base.update({key: fields[key] for key in channel_fields(fields)})
    inclusion = base.pop("inclusion")
    inputs = dict(base, **extra, requestPlan=plan, serviceAuthorizations=encode(ordered)[:-1].decode())
    common = {key: request[key] for key in ("version", "hostSelection", "hostReceipt", "sourcePinsSha256")}
    remaining = {key: selected[key] for key in ("privatePins", "bootstrapMs", "totalMs")}
    calls = list(zip(report["originalRequests"], ordered, strict=True))
    return dict(common, **remaining, observerInput=retained, bundleInput=inputs), inclusion, calls, report


def check_planned_calls(bundle, expected, channel_plan=None):
    """Compare the emitted originals, not just the inputs to the bundle producer."""
    _, prepared = BUILDER["read_bundle"](bundle, RUNNER)
    receipt = RUNNER["read_clean_receipt"](prepared)
    lines = text_bytes(receipt["commands"], RUNNER["CAPS"]["commands"]).splitlines(keepends=True)
    calls = RUNNER["capture_buyer_commands"](lines)
    originals = [call["input"] for call in calls if call["operation"] == "submitService"]
    # The manifest reader separately requires one exact replay of the entire first input.
    require([(item["originalRequestJson"], item["authorizationHeader"]) for item in originals] == expected)
    if channel_plan is not None:
        replies = text_bytes(receipt["runReplies"], RUNNER["CAPS"]["runReplies"]).splitlines(keepends=True)
        measured = channel_summary(lines, replies, receipt)
        # Inert DATA headers can be shorter than the projected full-width proofs.
        # Only input and the longest line depend on those headers.
        size = measured.pop("buyerChannelBytes")
        budget = channel_plan["buyerChannelBytes"]
        require(size["input"] <= budget["input"] and size["longestLine"] <= budget["longestLine"]
                and size["output"] == budget["output"])
        require(encode(measured) == encode({key: channel_plan[key] for key in measured}))


def prepare_candidate(stream, selection_sha256, mark_stage=lambda _stage: None, *,
                      include_manifest=False, include_private=False, task_scratch=None, require_channel=False):
    """Return the manifest and three v2 frames for separate review and staging."""
    selected = read_selection(stream, selection_sha256, mark_stage)
    recorded = selected["version"] != 1
    planned = selected["version"] == 4
    fields = {"version", "bundleInput", "privatePins", "bootstrapMs", "totalMs",
              "observerInput" if recorded else "observerPreparation"}
    fields.update(("requestInput", "servicePlanSha256", "serviceHeadersById") if planned else
                  ("hostSelection", "hostReceipt", "sourcePinsSha256"))
    require(set(selected) == fields)
    if require_channel:
        # Only a reviewed full channel leaves the profile plan as the sole supplement.
        require(planned and type(selected["bundleInput"]) is dict and set(selected["bundleInput"]) == {"profilePlan"})
    if not recorded:
        mark_stage("OBSERVER")
        observer = text_bytes(selected["observerPreparation"], OBSERVER_LIMIT)
        RUNNER["read_fixture_attestation"](observer)
    mark_stage("PRIVATE_PINS")
    private = selected["privatePins"]
    require(type(private) is dict and set(private) == set(RUNNER["PRIVATE_FIXTURE_SIZES"]))
    for name, (low, high) in RUNNER["PRIVATE_FIXTURE_SIZES"].items():
        RUNNER["require_pin"](private[name], low, high)
    if planned:
        selected, planned_inclusion, planned_calls, report = bind_service_plan(selected, task_scratch, mark_stage)
    mark_stage("HOST_INPUTS")
    runtime, inputs, room = bind_host(selected, task_scratch)
    if planned and "taskProfilePins" in report:
        mark_stage("PLANNED_PROFILES")
        require(task_profile_pins(inputs) == report["taskProfilePins"])
    # Check this checkout before invoking Node. The manifest builder repeats
    # the comparison after the projection, before exposing any output.
    check_source(selected, mark_stage)
    if recorded:
        mark_stage("OBSERVER_REPLIES")
        observer, inputs = prepare_observer(inputs, selected["observerInput"])
        if planned:
            if "observerRevision" in report:
                mark_stage("PLANNED_OBSERVER")
                require(RUNNER["read_fixture_attestation"](observer)["observerRevision"] == report["observerRevision"])
            mark_stage("PLANNED_INCLUSION")
            require(inputs["inclusion"] == planned_inclusion)
    mark_stage("BUNDLE")
    payload = encode(inputs)
    require(len(payload) <= LIMIT)
    bundle = node_line((RUNNER["PREFLIGHT"], "--prepare-clean-bundle"), payload, LIMIT)
    mark_stage("MANIFEST")
    options = {key: selected[key] for key in ("sourcePinsSha256", "bootstrapMs", "totalMs", "privatePins")}
    line = encode(dict(version=2, node=runtime, bundlePin=pin(bundle), observerPin=pin(observer), **options))
    frames = line + bundle + observer
    manifest = BUILDER["build_manifest"](io.BytesIO(frames), pin(line)["sha256"], RUNNER)
    pins = decode(manifest)["fixturePins"]
    for name in ("runProfile", "providerProfile"):
        require(pins[name] == pin(inputs[name].encode("utf-8")))
    if planned:
        mark_stage("PLANNED_REQUESTS")
        check_planned_calls(bundle, planned_calls, report if report["status"] == "TASK_CHANNEL_PLANNED" else None)
    mark_stage("STAGING_CAPACITY")
    require(not include_private or include_manifest)
    names = RUNNER["FILES"] if include_private else RUNNER["CAPS"]
    needed = sum(pins[name]["bytes"] for name in names)
    if include_manifest:
        needed += len(manifest)
    require(needed <= room)
    return manifest, frames


def start_window(buyer, provider, observer):
    terms = RUNNER["read_fixture_purchase_terms"](buyer)
    window = RUNNER["read_fixture_funding_window"](terms, provider, observer)
    budget = buyer["configuration"]["fundingOptions"]["deadlineMs"]
    return RUNNER["funding_start_window"](window, budget, RUNNER["BUYER_SERVICE_PAUSE_MS"])


def staging_report(manifest, frames, selection_sha256, *, complete):
    """Project a private, clock-independent review from the assembled candidate."""
    selected = decode(manifest)
    pins = selected["fixturePins"]
    stream = io.BytesIO(frames)
    header = stream.readline()
    staged = RUNNER["FILES"] if complete else RUNNER["CAPS"]
    separate = set(pins) - set(staged)
    status = "SYNTHETIC_STAGING_PLANNED" if complete else "CLEAN_STAGING_PLANNED"
    plan = dict(version=1, status=status, selectionSha256=selection_sha256,
                headerPin=pin(header), manifestPin=pin(manifest),
                stagingFiles=1 + len(staged), stagingBytes=len(manifest) + sum(pins[k]["bytes"] for k in staged),
                separateFiles=len(separate), separateBytes=sum(pins[k]["bytes"] for k in separate),
                applicationProgramsExecuted=0, nativeAcceptance="NOT_ESTABLISHED")
    if not complete:
        return plan

    profiles, _ = BUILDER["read_bundle"](stream.read(decode(header)["bundlePin"]["bytes"]), RUNNER)
    buyer, provider = (decode(profiles[k]) for k in ("runProfile", "providerProfile"))
    opens, closes = start_window(buyer, provider, stream.read())
    policy = buyer["spendingFile"]["filePolicy"]
    required = RUNNER["spending_required_bytes"](policy)
    # Match the managed writer's order, including the manifest first and credential last.
    roles = (*RUNNER["PREPARED_PROFILES"], *RUNNER["PREPARED_OUTPUTS"], "observerPreparation",
             "providerTls", "rpcTls", "credential")
    require(len(roles) == len(pins) and set(roles) == set(pins))
    writes = [dict(name="manifest.private.json", role="manifest", **plan["manifestPin"])]
    writes.extend(dict(name=staged[k], role=k, **pins[k]) for k in roles)
    return dict(plan, version=2, writes=writes, manifestVersion=selected["version"],
                runtimeBinaryPin={k: selected["node"][k] for k in ("bytes", "sha256")},
                sourcePinsSha256=pin(encode(selected["sourcePins"]))["sha256"],
                expectedDevice=policy["expectedDevice"], requiredBeforeStagingBytes=str(required + plan["stagingBytes"]),
                requiredAfterStagingBytes=str(required), bootstrapMs=selected["bootstrapMs"], totalMs=selected["totalMs"],
                fundingStartWindowMs=dict(opensAt=str(opens), closesBefore=str(closes)))


def staging_plan(stream, selection_sha256, mark_stage=lambda _stage: None, *, complete=False, task_scratch=None):
    """Report logical input sizes and review pins without emitting the private frames."""
    manifest, frames = prepare_candidate(stream, selection_sha256, mark_stage,
                                         include_manifest=True, include_private=complete, task_scratch=task_scratch)
    return staging_report(manifest, frames, selection_sha256, complete=complete)


def reviewed_candidate_inputs(stream, *, selection_sha256, header_sha256, manifest_sha256, complete=False,
                              task_scratch=None, mark_stage=lambda _stage: None, require_channel=False):
    """Rebuild a reviewed compact selection for one fresh managed staging operation."""
    require(all(type(value) is str and re.fullmatch(r"[0-9a-f]{64}", value)
                for value in (header_sha256, manifest_sha256)))
    manifest, frames = prepare_candidate(stream, selection_sha256, mark_stage, include_manifest=True,
                                         include_private=complete, task_scratch=task_scratch,
                                         require_channel=require_channel)
    mark_stage("REVIEWED_PINS")
    require(pin(manifest)["sha256"] == manifest_sha256)
    inputs = BUILDER["reviewed_staging_inputs"](
        io.BytesIO(frames), selection_sha256=header_sha256, manifest_sha256=manifest_sha256, runner=RUNNER)
    return dict(new_manifest=manifest, **inputs)


def stage_synthetic_candidate(task, stream, *, selection_sha256, header_sha256, manifest_sha256, parts):
    """Only a managed task owner supplies the separate synthetic bytes. Never exposed as a CLI mode."""
    require(type(parts) is dict)
    inputs = reviewed_candidate_inputs(stream, selection_sha256=selection_sha256, header_sha256=header_sha256,
                                       manifest_sha256=manifest_sha256, complete=True, task_scratch=task.scratch)
    return RUNNER["stage_clean_fixtures"](task, synthetic_parts=parts, **inputs)


LAYOUT_STEPS = (("budget",), ("funding",), ("provider", "provider/observers"))
LAYOUT_NAMES = tuple(name for step in LAYOUT_STEPS for name in step)
LAYOUT_BYTES = encode(dict(version=1, directories=list(LAYOUT_NAMES)))


def task_layout(task, scratch, expected=None):
    """Bind each directory to its path in memory, including after files start arriving."""
    require(task.scratch == scratch and os.environ.get("SPV_TASK_SCRATCH", str(scratch)) == str(scratch))
    require(absolute(str(scratch)) == scratch and scratch != scratch.parent)
    rows = []
    for root in (scratch, *(scratch / name for name in LAYOUT_NAMES)):
        info = RUNNER["private_store_directory"](root)
        rows.append((root, info.st_dev, info.st_ino))
    require(all(dev == rows[0][1] for _, dev, _ in rows))
    require(len({ino for _, _, ino in rows}) == len(rows))
    observed = tuple(rows)
    require(expected is None or observed == expected)
    return observed


def _check_layout(task, scratch, directories, identities, marker=None):
    """Expect only the parents just registered by the task and at most one inventory."""
    require(task.scratch == scratch and os.environ.get("SPV_TASK_SCRATCH", str(scratch)) == str(scratch))
    for root in directories:
        info = RUNNER["private_store_directory"](root)
        identity = (info.st_dev, info.st_ino)
        require(identities.setdefault(root, identity) == identity and info.st_dev == identities[scratch][0])
        expected = {child for child in directories if child.parent == root}
        if marker is not None and marker.parent == root:
            expected.add(marker)
        for child in root.iterdir():
            require(child in expected)
            expected.remove(child)
        require(not expected)
    require(len(set(identities.values())) == len(directories))


def _fresh_layout_inputs(task, scratch, selection, runtime_pin, source_sha256, mark_stage):
    """Observe the empty task without claiming that any store directory exists."""
    identities = {}

    def observe_empty(stage):
        mark_stage(stage)
        require(sys.platform == "linux" and callable(getattr(task, "write", None))
                and callable(getattr(task, "preserve", None)))
        _check_layout(task, scratch, [scratch], identities)

    # Bind the scratch identity before scanning either catalog. A replacement
    # on the same device must not become our initial observation.
    observe_empty("FRESH_TASK")
    installation = _check_installation(runtime_pin, source_sha256, mark_stage)
    mark_stage("RUNTIME_MATCH")
    runtime = RUNNER["binary_pin"](Path(selection["nodePath"]))
    require(runtime == runtime_pin)
    mark_stage("LAYOUT_DEVICE")
    device = identities[scratch][0]
    require(0 <= device <= 2**63 - 1)
    policy = dict(expectedDevice=str(device), reservedBytes=selection["reservedBytes"],
                  maxDatabaseBytes=selection["maxDatabaseBytes"])
    required, available = _check_layout_capacity(scratch, policy, mark_stage)
    observe_empty("FRESH_TASK_IDENTITY")
    report = dict(version=1, status="FRESH_TASK_INPUTS_MATCHED", installation=installation,
                  runtimeBinaryPin=runtime, filePolicy=policy, layoutRequiredBytes=str(required),
                  availableBytes=str(available), applicationProgramsExecuted=0, nativeAcceptance="NOT_ESTABLISHED")
    return identities, report


def check_fresh_task(task, *, node_path, runtime_pin, source_pins_sha256, reserved_bytes,
                     max_database_bytes, mark_stage=lambda _stage: None):
    """Check a fresh v11 task without purchase inputs, response readers, writes or a Node launch."""
    report, _ = bind_fresh_task(task, node_path=node_path, runtime_pin=runtime_pin,
                                source_pins_sha256=source_pins_sha256, reserved_bytes=reserved_bytes,
                                max_database_bytes=max_database_bytes, mark_stage=mark_stage)
    return report


def bind_fresh_task(task, *, node_path, runtime_pin, source_pins_sha256, reserved_bytes,
                    max_database_bytes, mark_stage=lambda _stage: None):
    """Keep the original empty directory and capacity policy through response collection."""
    mark_stage("HOST_SELECTION")
    scratch = task.scratch
    host = task_host_selection(scratch, node_path=node_path, reserved_bytes=reserved_bytes,
                               max_database_bytes=max_database_bytes)
    require(type(runtime_pin) is dict)
    identities, report = _fresh_layout_inputs(task, scratch, decode(host), dict(runtime_pin),
                                               source_pins_sha256, mark_stage)
    policy = report["filePolicy"].copy()

    def recheck():
        mark_stage("FRESH_TASK_IDENTITY")
        require(callable(getattr(task, "write", None)) and callable(getattr(task, "preserve", None)))
        _check_layout(task, scratch, [scratch], identities)
        _, available = _check_layout_capacity(scratch, policy, mark_stage)
        return available

    return report, recheck


class LayoutCapacityError(CapacityError):
    """Preserve the distinct failure for the initial task layout."""


def _check_layout_capacity(scratch, policy, mark_stage):
    mark_stage("LAYOUT_SPACE_READ")
    spending = dict(allowedRoot=str(scratch), filePolicy=policy)
    required = RUNNER["spending_required_bytes"](policy) + 2 * len(LAYOUT_BYTES)
    available = RUNNER["spending_available_bytes"](spending)
    mark_stage("LAYOUT_CAPACITY")
    if available < required:
        raise LayoutCapacityError(required, available)
    return required, available


def _provision_layout(task, scratch, identities, policy, mark_stage, closes_before_ms, channel_required):
    """Use registered writes and promotion so empty parents stay owned by the task."""
    directories = [scratch]
    inventory = pin(LAYOUT_BYTES)
    for step in LAYOUT_STEPS:
        _, available = _check_layout_capacity(scratch, policy, mark_stage)
        mark_stage("CHANNEL_CAPACITY")
        require_capacity(channel_required, available)
        mark_stage("LAYOUT_WRITE")
        require(callable(getattr(task, "write", None)) and callable(getattr(task, "preserve", None)))
        _check_layout(task, scratch, directories, identities)
        relative = step[-1] + "/layout.json"
        marker = scratch / relative
        # Projection and the previous promotion can consume the last permitted
        # start. Finish any write already begun, but do not start the next one.
        if closes_before_ms is not None and time.time_ns() // 1_000_000 >= closes_before_ms:
            mark_stage("FUNDING_WINDOW")
            require(False)
        require(task.write(relative, LAYOUT_BYTES, disposable=False) == marker)
        directories.extend(scratch / name for name in step)
        mark_stage("LAYOUT_PRESERVE")
        _check_layout(task, scratch, directories, identities, marker)
        require(RUNNER["checked"](marker, len(LAYOUT_BYTES), True) == LAYOUT_BYTES)
        retained = task.preserve(marker, expected_sha=inventory["sha256"], expected_bytes=inventory["bytes"])
        RUNNER["require_pin"](retained, len(LAYOUT_BYTES), len(LAYOUT_BYTES))
        require(retained == inventory)
        _check_layout(task, scratch, directories, identities)


def _check_installation(runtime_pin, source_sha256, mark_stage):
    mark_stage("HOST_SELECTION")
    RUNNER["require_pin"](runtime_pin, 120, 268435456)
    return RUNNER["check_installed_packages"](HERE.parent, source_sha256, False, mark_stage)


def _observe_task_host(scratch, host, runtime_pin, mark_stage, *, layout=None):
    mark_stage("HOST_SELECTION")
    receipt = RUNNER["prepare_host_inputs"](decode(host), pin(host)["sha256"], mark_stage, task_scratch=scratch)
    mark_stage("RUNTIME_MATCH")
    require(receipt["runtimeBinaryPin"] == runtime_pin)
    mark_stage("TASK_LAYOUT")
    if layout is not None:
        fresh_task, identities = layout
        _check_layout(fresh_task, scratch, list(identities), identities)
    observers = scratch / "provider" / "observers"
    RUNNER["private_store_directory"](scratch / "funding")
    RUNNER["private_store_directory"](observers)
    require(next(observers.iterdir(), None) is None)
    return receipt


def installed_task_host(scratch, host, runtime_pin, source_sha256, mark_stage):
    _check_installation(runtime_pin, source_sha256, mark_stage)
    return _observe_task_host(scratch, host, runtime_pin, mark_stage)


def _check_layout_messages(templates, report, retained, mark_stage):
    """Check only unsigned message identity. The actual channel still needs both codec checks and review."""
    mark_stage("RETAINED_SERVICES")
    require(type(retained) is dict and set(retained) == {"services", "observer", "issuedAt", "validUntil"}
            and type(retained["services"]) is frozenset and type(retained["observer"]) is bytes)
    expected = {_capability_bytes(decode(text)) for text in report["originalRequests"]}
    require(len(expected) == REQUEST_COUNT and retained["services"] == expected)
    _, _, _, message = _observer_payload(templates, report, retained["issuedAt"], retained["validUntil"], mark_stage)
    mark_stage("RETAINED_OBSERVER")
    require(retained["observer"] == message)


def _plan_fresh_channel(task, scratch, host, runtime_pin, request, mark_stage, closes_before_ms, layout_messages,
                        before_layout, private_bytes):
    """Validate the entire DATA channel before registering the first directory."""
    source = request["sourcePinsSha256"]
    selection = decode(host)
    identities, observation = _fresh_layout_inputs(task, scratch, selection, runtime_pin, source, mark_stage)
    policy = observation["filePolicy"]

    # Reserve room for even the longest possible post-registration free-space
    # measurement. This size bound is never used as an observation.
    mark_stage("SELECTION")
    required = RUNNER["spending_required_bytes"](policy)
    bound = _host_line(host, runtime_pin, policy, required, 2**63 - 1).decode()
    require(len(encode(dict(request, hostReceipt=bound))) <= LIMIT)
    expanded = expand_purchase_request(request, mark_stage)
    if expanded is not request:
        require(len(encode(dict(expanded, hostReceipt=bound))) <= LIMIT)
    originals, templates, extra = _request_fields(expanded, mark_stage, channel=True)
    mark_stage("HOST_INPUTS")
    profiles = _bind_profiles(dict(expanded, bundleInput=templates), selection, policy, scratch, planning_requests=True)
    report, _ = _project_bound_requests(expanded, originals, dict(profiles), extra, mark_stage, channel=True)
    # Expanded inputs have no taskProfilePins in the public report. In both
    # forms the exact bound profile texts are available here.
    channel_required = channel_required_bytes(policy, report, task_profile_pins(profiles), private_bytes)
    if layout_messages is not None:
        _check_layout_messages(templates, report, layout_messages, mark_stage)

    # DATA projection can take time. Recheck the pins and keep the original
    # scratch identity across the entire interval, including the first write.
    _check_installation(runtime_pin, source, mark_stage)
    mark_stage("RUNTIME_MATCH")
    require(RUNNER["binary_pin"](Path(selection["nodePath"])) == runtime_pin)
    if before_layout is not None:
        # The owner may have bound the task before collecting the purchase.
        # Its original identity must agree with this second installation scan.
        before_layout()
    _provision_layout(task, scratch, identities, policy, mark_stage, closes_before_ms, channel_required)
    observed = _observe_task_host(scratch, host, runtime_pin, mark_stage, layout=(task, identities))
    mark_stage("CHANNEL_CAPACITY")
    require_capacity(channel_required, int(observed["availableBytes"]))
    mark_stage("HOST_INPUTS")
    complete = dict(request, hostReceipt=encode(observed).decode())
    _, actual, _ = bind_host(dict(complete, bundleInput=templates), scratch, planning_requests=True)
    require(actual == profiles)
    check_source(complete, mark_stage)
    raw = encode(complete)
    require(len(raw) <= LIMIT)
    report["selectionSha256"] = pin(raw)["sha256"]
    layout = tuple((path, *identity) for path, identity in identities.items())
    return raw, encode(report), layout


def plan_installed_channel(task, *, node_path, runtime_pin, source_pins_sha256, reserved_bytes,
                           max_database_bytes, workload, bundle_input=None, channel_input=None,
                           purchase_input=None, provision_layout=False, layout_closes_before_ms=None,
                           layout_messages=None, before_layout=None, layout_private_bytes=0,
                           mark_stage=lambda _stage: None, include_layout=False):
    """Return the review bytes and optionally the in-process directory identities."""
    # Validate and snapshot the selection before any optional layout writes.
    mark_stage("WORKLOAD")
    originals = service_workload(workload)
    workload = dict(originals=originals) if "originals" in workload else dict(workload)
    mark_stage("PURCHASE_INPUT")
    if purchase_input is None:
        require(type(bundle_input) is dict and type(channel_input) is dict)
        inputs = dict(bundleInput=bundle_input, channelInput=channel_input)
    else:
        require(bundle_input is None and channel_input is None)
        check_purchase_input(purchase_input)
        inputs = dict(purchaseInput=purchase_input)
    snapshot = encode(inputs)
    require(len(snapshot) <= LIMIT)
    inputs = decode(snapshot)
    mark_stage("HOST_SELECTION")
    require(type(provision_layout) is bool and type(include_layout) is bool)
    require(type(layout_private_bytes) is int and layout_private_bytes >= 0
            and (provision_layout or layout_private_bytes == 0))
    require(layout_messages is None or provision_layout)
    require(before_layout is None or (provision_layout and callable(before_layout)))
    require(layout_closes_before_ms is None or
            (provision_layout and type(layout_closes_before_ms) is int and layout_closes_before_ms > 0))
    scratch = task.scratch
    host = task_host_selection(scratch, node_path=node_path, reserved_bytes=reserved_bytes,
                               max_database_bytes=max_database_bytes)
    request = dict(version=3, hostSelection=host.decode(), hostReceipt=None,
                   sourcePinsSha256=source_pins_sha256, workload=workload, **inputs)
    if provision_layout:
        require(type(runtime_pin) is dict)
        raw, line, layout = _plan_fresh_channel(
            task, scratch, host, dict(runtime_pin), request, mark_stage,
            layout_closes_before_ms, layout_messages, before_layout, layout_private_bytes)
    else:
        mark_stage("TASK_LAYOUT")
        layout = task_layout(task, scratch)
        observed = installed_task_host(scratch, host, runtime_pin, source_pins_sha256, mark_stage)
        mark_stage("SELECTION")
        raw = encode(dict(request, hostReceipt=encode(observed).decode()))
        line = encode(plan_service_requests(io.BytesIO(raw), pin(raw)["sha256"], mark_stage, channel=True))
    mark_stage("TASK_LAYOUT")
    task_layout(task, scratch, layout)
    return (raw, line, layout) if include_layout else (raw, line)


def clean_profile_plan(buyer, originals, limits):
    """Derive the one-unit check and distinct refusal fixtures from the reviewed purchase."""
    require(type(limits) is dict and set(limits) == {
        "recoveryDeadlineMs", "journalOperationBudgetMs", "maximumUnresolvedAgeDays"})
    # These fields feed the stopped recovery reader, journal setup and
    # uncertainty-age policy. Their upper bounds are below MAX_SAFE_INTEGER.
    require(all(type(n) is int and n >= 1 for n in limits.values()))
    require(limits["recoveryDeadlineMs"] <= 60000 and limits["journalOperationBudgetMs"] <= 60000
            and limits["maximumUnresolvedAgeDays"] <= 2**31 - 1)
    require(len(originals) == REQUEST_COUNT)
    version = decode(buyer["purchaseExpectationJson"])["offer"]["offerVersion"]
    require(type(version) is int and 1 <= version <= 2**53 - 1)
    ids = {row["requestId"] for row in originals}
    # At least one of these 101 choices is absent from the 100 originals.
    for i in range(REQUEST_COUNT + 1):
        changed = "acceptance.tampered" if i == 0 else f"acceptance.tampered.{i}"
        if changed not in ids:
            break
    plan = dict(version=1, expectedCostUnits=1, foreignGrantId="acceptance.foreign", changedRequestId=changed,
                changedMaxCostUnits=2 if originals[0]["maxCostUnits"] == 1 else 1,
                refusedOfferVersion=2 if version == 1 else 1, **limits)
    return encode(plan)[:-1].decode()


def _proof_header(proof, remaining, grant):
    """Encode an existing proof. Only check the declared binding, never the signature."""
    require(type(proof) is dict and set(proof) == {
        "proofVersion", "grantId", "requestId", "maxCostUnits", "publicKey", "signature"})
    key = proof["requestId"]
    require(type(key) is str and key in remaining and proof["grantId"] == grant
            and type(proof["proofVersion"]) is int and proof["proofVersion"] == 1
            and type(proof["maxCostUnits"]) is int and proof["maxCostUnits"] == remaining[key])
    text_bytes(proof["publicKey"], 256)
    text_bytes(proof["signature"], 256)
    header = "ServiceCredit " + base64.urlsafe_b64encode(encode(proof)[:-1]).rstrip(b"=").decode("ascii")
    RUNNER["require_service_proof_text"](header)
    return header


def _batch_headers_by_id(batches, originals, grant):
    """Read declared bindings for routing only. Keep every header intact for the bundle checks."""
    require(type(batches) in (list, tuple) and 0 < len(batches) <= REQUEST_COUNT)
    require(type(grant) is str and re.fullmatch(r"grant_[0-9a-f]{64}", grant))
    remaining = {row["requestId"]: row["maxCostUnits"] for row in originals}
    by_id = {}
    for batch in batches:
        require(type(batch) in (list, tuple) and 0 < len(batch) <= len(remaining))
        for header in batch:
            RUNNER["require_service_proof_text"](header)
            token = header.removeprefix("ServiceCredit ")
            require(re.fullmatch(r"[A-Za-z0-9_-]+", token))
            raw = base64.urlsafe_b64decode(token + "=" * (-len(token) % 4))
            proof = decode(raw.decode("utf-8"))
            require(_proof_header(proof, remaining, grant) == header)
            key = proof["requestId"]
            by_id[key] = header
            del remaining[key]
    require(not remaining)
    return by_id


def _channel_inputs(request_input, channel_line, service_plan_sha256, mark_stage):
    mark_stage("CHANNEL_REVIEW")
    require(type(channel_line) is bytes and 0 < len(channel_line) <= LIMIT
            and type(service_plan_sha256) is str and pin(channel_line)["sha256"] == service_plan_sha256)
    report = decode(channel_line.decode("utf-8"))
    require(type(report) is dict and encode(report) == channel_line and report.get("status") == "TASK_CHANNEL_PLANNED"
            and report.get("expectationsOnly") is True and report.get("authority") == "NONE"
            and report.get("nativeExecutions") == 0 and report.get("grantActivation") == "NOT_ESTABLISHED")
    require(type(request_input) is bytes and 0 < len(request_input) <= LIMIT)
    source = read_selection(io.BytesIO(request_input), report.get("selectionSha256"), mark_stage)
    source = expand_purchase_request(source, mark_stage)
    mark_stage("PLANNED_OBSERVER")
    fields = source.get("channelInput")
    require(type(fields) is dict and ("observerPages" in fields) != ("observerReplies" in fields)
            and "observerRequest" in report and report.get("attestationVerification") == "NOT_ESTABLISHED")
    return source, report


def _service_batches(source, grant, digest, batch_size):
    """Keep only the exact unsigned originals and their public commitment in the private handoff."""
    require(type(batch_size) is int and 1 <= batch_size <= REQUEST_COUNT)
    require(type(grant) is str and re.fullmatch(r"grant_[0-9a-f]{64}", grant))
    commitment = decode(source["bundleInput"]["originalFunding"])["capabilityCommitment"]
    require(type(commitment) is str and re.fullmatch(r"sha256:[0-9a-f]{64}", commitment))
    originals = service_workload(source["workload"])
    for offset in range(0, REQUEST_COUNT, batch_size):
        group = originals[offset:offset + batch_size]
        requests = [RUNNER["service_request_text"](grant, row["requestId"], row["maxCostUnits"]) for row in group]
        line = encode(dict(version=1, channelSha256=digest, batchSize=batch_size, capabilityCommitment=commitment,
                           originalRequests=requests, authority="NONE"))
        yield line, {row["requestId"]: row["maxCostUnits"] for row in group}


def _reviewed_channel(request_input, channel_line, service_plan_sha256, mark_stage):
    source, report = _channel_inputs(request_input, channel_line, service_plan_sha256, mark_stage)
    rebuilt, _ = _project_service_requests(source, report["selectionSha256"], mark_stage, None, channel=True)
    mark_stage("CHANNEL_REVIEW")
    require(encode(rebuilt) == channel_line)
    return source, report


def observer_window(templates, issued, until, mark_stage):
    """Check the time selection before provisioning a task or exporting any messages."""
    mark_stage("OBSERVER_WINDOW")
    buyer, provider = (decode(templates[k]) for k in ("runProfile", "providerProfile"))
    authority = decode(provider["funding"]["authorityRecord"])
    require(type(issued) is int and type(until) is int and 0 <= issued < until <= 2**53 - 1
            and until - issued <= authority["maximumValiditySeconds"])
    timing = dict(issuedAt=issued, validUntil=until)
    opens, closes = start_window(buyer, provider, encode(dict(attestation=dict(envelope=timing))))
    require(opens < closes)
    return authority, timing, dict(opensAt=str(opens), closesBefore=str(closes))


def plan_observer_window(templates, issued, start_range_ms, mark_stage):
    """Find the shortest whole-second validity covering both inclusive start bounds."""
    mark_stage("OBSERVER_RANGE")
    require(type(start_range_ms) is tuple and len(start_range_ms) == 2)
    first, last = start_range_ms
    require(all(type(value) is int and 0 <= value <= 2**53 - 1 for value in (issued, first, last))
            and first <= last)
    buyer = decode(templates["runProfile"])
    budget = buyer["configuration"]["fundingOptions"]["deadlineMs"]
    require(type(budget) is int and 1 <= budget <= 60000)
    # Expiry is exclusive even if the full budget ends exactly on a second.
    until = max(issued + 1, (last + budget) // 1000 + 1)
    authority, timing, window = observer_window(templates, issued, until, mark_stage)
    mark_stage("OBSERVER_RANGE")
    require(int(window["opensAt"]) <= first and last < int(window["closesBefore"]))
    return authority, timing, window


def prepare_observer_timing(selected, mark_stage):
    """Emit the exact timing line consumed by --prepare-observer-message."""
    mark_stage("OBSERVER_RANGE")
    require(set(selected) == {"version", "scenario", "issuedAt", "firstStartMs", "lastStartMs"}
            and selected["version"] == 1 and selected["scenario"]["version"] == 2)
    bounds = selected["firstStartMs"], selected["lastStartMs"]
    mark_stage("TASK_PROFILES")
    templates = task_profile_templates(selected["scenario"])
    _, timing, _ = plan_observer_window(templates, selected["issuedAt"], bounds, mark_stage)
    return encode(dict(version=1, **timing))


def _observer_payload(templates, report, issued, until, mark_stage):
    """Project the attestation independently of the later, host-bound channel digest."""
    authority, timing, window = observer_window(templates, issued, until, mark_stage)
    mark_stage("OBSERVER_MESSAGE")
    request = decode(text_bytes(report["observerRequest"], OBSERVER_LIMIT))
    require(request["keyId"] == authority["keyId"] and len(encode(request)) - 1 <= authority["maximumCanonicalBytes"])
    fields = dict(envelopeVersion=1, attestationId=request["attestationId"], keyId=request["keyId"], **timing)
    # Reserve the canonical unpadded width of the external signature.
    require(len(encode(dict(fields, signature=""))) - 1 + 86 <= authority["maximumAttestationBytes"])
    selected = dict(request=request, **timing)
    payload = encode(dict(signaturePayloadVersion=1, algorithm="Ed25519", **selected))[:-1]
    message = b"zenon-x402:funding-provider-attestation-signature-v1\0" + payload
    return fields, window, selected, message


def _checked_observer_fields(templates, report, issued, until, mark_stage):
    """Compare with the application codec before exporting any message for independent review."""
    fields, window, selected, message = _observer_payload(templates, report, issued, until, mark_stage)
    expected = base64.b64encode(message).decode("ascii")
    raw = node_line(("qualification/prepare-clean-purchase.mjs", "--observer-message"),
                    encode(selected), 2 * OBSERVER_LIMIT)
    require(raw == encode(expected))
    return dict(observerRevision=report["observerRevision"],
                envelopeFields=fields, messageBase64=expected, authority="NONE", attestationVerification="NOT_ESTABLISHED",
                fundingStartWindowMs=window)


def _observer_message(templates, report, digest, issued, until, mark_stage):
    return dict(version=1, channelSha256=digest, **_checked_observer_fields(templates, report, issued, until, mark_stage))


def project_purchase_messages(purchase, templates, originals, policy, source_digest, issued, until, mark_stage):
    """Derive private message keys without a host receipt or a channel approval."""
    bundle, extra = _purchase_channel_fields(purchase, mark_stage)
    selected = dict(sourcePinsSha256=source_digest, bundleInput=bundle)
    mark_stage("PURCHASE_INPUT")
    require(len(encode(dict(selected, channelInput=extra, workload=dict(originals=originals)))) <= LIMIT)
    # Only the DATA decoders see these simulated paths. Never export profile
    # pins, a channel digest or a host receipt for this projection.
    run, serve = _checked_fresh_profiles(templates, Path("/simulated/new-task"), policy, mark_stage)
    inputs = dict(runProfile=run.decode(), providerProfile=serve.decode(),
                  originalFunding=bundle["originalFunding"], inclusion=bundle["inclusion"])
    report, _ = _project_bound_requests(selected, originals, inputs, extra, mark_stage, channel=True)
    requests = [decode(text) for text in report["originalRequests"]]
    messages = _capability_messages(requests, mark_stage)
    observer = _checked_observer_fields(templates, report, issued, until, mark_stage)
    check_source(selected, mark_stage)
    return report["predictedGrantId"], messages, observer


def _returned_observer_envelope(templates, report, digest, reply, mark_stage):
    """Bind the response to the entire exported line. No signature verification here."""
    mark_stage("OBSERVER_RESPONSE")
    require(type(reply) is dict and set(reply) == {"issuedAt", "validUntil", "messageSha256", "signature"})
    signature = reply["signature"]
    require(type(signature) is str and re.fullmatch(r"[A-Za-z0-9_-]{86}", signature))
    decoded = base64.urlsafe_b64decode(signature + "==")
    require(len(decoded) == 64 and base64.urlsafe_b64encode(decoded).decode("ascii") == signature + "==")
    message = _observer_message(templates, report, digest, reply["issuedAt"], reply["validUntil"], mark_stage)
    mark_stage("OBSERVER_RESPONSE")
    require(reply["messageSha256"] == pin(encode(message))["sha256"])
    return encode(dict(message["envelopeFields"], signature=signature))[:-1].decode("utf-8")


def prepare_service_batches(request_input, channel_line, *, service_plan_sha256, batch_size,
                            mark_stage=lambda _stage: None):
    """Rebuild the entire reviewed plan before returning any unsigned request lines."""
    mark_stage("SERVICE_BATCHES")
    require(type(batch_size) is int and 1 <= batch_size <= REQUEST_COUNT)
    source, report = _reviewed_channel(request_input, channel_line, service_plan_sha256, mark_stage)
    mark_stage("SERVICE_BATCHES")
    return tuple(line for line, _ in _service_batches(source, report["predictedGrantId"], service_plan_sha256, batch_size))


def prepare_service_messages(request_input, channel_line, *, service_plan_sha256, batch_size,
                             mark_stage=lambda _stage: None):
    """Project all originals together and preserve the original version-1 batch identities for replies."""
    lines = prepare_service_batches(request_input, channel_line, service_plan_sha256=service_plan_sha256,
                                    batch_size=batch_size, mark_stage=mark_stage)
    return _service_messages(lines, mark_stage)


def prepare_channel_messages(request_input, channel_line, *, service_plan_sha256, batch_size,
                             issued_at, valid_until, mark_stage=lambda _stage: None):
    """Use a single validated channel projection for both private exports."""
    mark_stage("SERVICE_BATCHES")
    require(type(batch_size) is int and 1 <= batch_size <= REQUEST_COUNT)
    source, report = _reviewed_channel(request_input, channel_line, service_plan_sha256, mark_stage)
    templates = request_templates(source["bundleInput"], mark_stage)
    observer = _observer_message(templates, report, service_plan_sha256, issued_at, valid_until, mark_stage)
    mark_stage("SERVICE_BATCHES")
    lines = tuple(line for line, _ in _service_batches(source, report["predictedGrantId"], service_plan_sha256, batch_size))
    return _service_messages(lines, mark_stage), encode(observer)


def _service_messages(lines, mark_stage):
    batches = [decode(line) for line in lines]
    requests = [decode(text) for batch in batches for text in batch["originalRequests"]]
    require(len(requests) == REQUEST_COUNT)
    messages = _capability_messages(requests, mark_stage)
    output = []
    offset = 0
    for line, batch in zip(lines, batches, strict=True):
        end = offset + len(batch.pop("originalRequests"))
        output.append(encode(dict(**batch, batchSha256=pin(line)["sha256"], messages=messages[offset:end])))
        offset = end
    require(offset == len(messages))
    return tuple(output)


def _returned_proofs(source, grant, digest, returned):
    """Bind each group to one exported line, even if replies and proofs arrive out of order."""
    require(type(returned) is dict and set(returned) == {"batchSize", "replies"})
    expected = {pin(line)["sha256"]: group
                for line, group in _service_batches(source, grant, digest, returned["batchSize"])}
    replies = returned["replies"]
    require(type(replies) is list and len(replies) == len(expected))
    by_id, public_keys = {}, set()
    for reply in replies:
        require(type(reply) is dict and set(reply) == {"batchSha256", "proofs"})
        batch = reply["batchSha256"]
        require(type(batch) is str and batch in expected)
        group = expected.pop(batch)
        proofs = reply["proofs"]
        require(type(proofs) is list and len(proofs) == len(group))
        for proof in proofs:
            header = _proof_header(proof, group, grant)
            public_keys.add(proof["publicKey"])
            require(len(public_keys) == 1)
            key = proof["requestId"]
            by_id[key] = header
            del group[key]
        require(not group)
    require(not expected and len(by_id) == REQUEST_COUNT)
    return by_id


def _channel_supplement(request_input, channel_line, *, service_plan_sha256, observer_envelope, profile_limits,
                        mark_stage, service_headers=None, service_header_batches=None, service_proof_batches=None,
                        observer_response=None):
    """Bind the responses to the exact reviewed channel and its original request bytes."""
    source, report = _channel_inputs(request_input, channel_line, service_plan_sha256, mark_stage)
    fields = source["channelInput"]
    if observer_response is None:
        text_bytes(observer_envelope, OBSERVER_LIMIT)
    else:
        require(observer_envelope is None and service_proof_batches is not None)
    originals = service_workload(source["workload"])
    if service_proof_batches is not None:
        mark_stage("SERVICE_PROOF_BATCHES")
        require(service_headers is None and service_header_batches is None)
        by_id = _returned_proofs(source, report["predictedGrantId"], service_plan_sha256, service_proof_batches)
    elif service_header_batches is not None:
        mark_stage("SERVICE_HEADER_BATCHES")
        require(service_headers is None)
        by_id = _batch_headers_by_id(service_header_batches, originals, report["predictedGrantId"])
    else:
        mark_stage("SERVICE_HEADERS")
        require(type(service_headers) in (list, tuple) and len(service_headers) == REQUEST_COUNT)
        by_id = {}
        for row, header in zip(originals, service_headers, strict=True):
            RUNNER["require_service_proof_text"](header)
            by_id[row["requestId"]] = header
    templates = request_templates(source["bundleInput"], mark_stage)
    if observer_response is not None:
        observer_envelope = _returned_observer_envelope(templates, report, service_plan_sha256, observer_response,
                                                       mark_stage)
        text_bytes(observer_envelope, OBSERVER_LIMIT)
    observer = dict(request=report["observerRequest"], envelope=observer_envelope)
    if "observerReplies" in fields:
        observer["replies"] = fields["observerReplies"]
    mark_stage("PROFILE_LIMITS")
    profile = clean_profile_plan(decode(templates["runProfile"]), originals, profile_limits)
    return dict(service_headers_by_id=by_id, profile_plan=profile, observer_input=observer)


def plan_installed_from_channel(task, request_input, channel_line, *, service_plan_sha256,
                                service_headers=None, service_header_batches=None, service_proof_batches=None,
                                observer_envelope=None, observer_response=None, profile_limits, bootstrap_ms, total_ms, parts,
                                refusal=False, review_reference=None, mark_stage=lambda _stage: None):
    """Expand reviewed channel data into the ordinary v4 selection, then rebuild it before returning."""
    supplement = _channel_supplement(
        request_input, channel_line, service_plan_sha256=service_plan_sha256, service_headers=service_headers,
        service_header_batches=service_header_batches, service_proof_batches=service_proof_batches,
        observer_envelope=observer_envelope, observer_response=observer_response,
        profile_limits=profile_limits, mark_stage=mark_stage)
    return plan_installed_candidate(
        task, request_input, service_plan_sha256=service_plan_sha256, **supplement,
        bootstrap_ms=bootstrap_ms, total_ms=total_ms, parts=parts, refusal=refusal,
        review_reference=review_reference, mark_stage=mark_stage)


def plan_installed_candidate(task, request_input, *, service_plan_sha256, service_headers_by_id,
                             profile_plan, observer_input, bootstrap_ms, total_ms, parts,
                             refusal=False, review_reference=None, mark_stage=lambda _stage: None):
    """Keep binary contents in the owner process. Only their pins enter the version 4 selection."""
    mark_stage("SERVICE_PLAN")
    require(type(refusal) is bool and type(request_input) is bytes and 0 < len(request_input) <= LIMIT)
    require(review_reference is None or (refusal and callable(review_reference)))
    mark_stage("PRIVATE_PINS")
    raw, staging, _ = _channel_candidate(
        request_input, service_plan_sha256=service_plan_sha256, service_headers_by_id=service_headers_by_id,
        profile_plan=profile_plan, observer_input=observer_input, bootstrap_ms=bootstrap_ms, total_ms=total_ms,
        private_pins=RUNNER["synthetic_fixture_pins"](parts), task_scratch=task.scratch,
        refusal=refusal, review_reference=review_reference, mark_stage=mark_stage)
    return raw, staging


def _refusal_manifest(reference, frames):
    """Derive the v12 selection from the rebuilt positive bundle, never from an alternative supplied by the caller."""
    stream = io.BytesIO(frames)
    header = decode(stream.readline())
    profiles, prepared = BUILDER["read_bundle"](stream.read(header["bundlePin"]["bytes"]), RUNNER)
    receipt = RUNNER["read_clean_receipt"](prepared)
    payload = encode(dict(profiles, commands=receipt["commands"], runReplies=receipt["runReplies"]))
    require(len(payload) <= LIMIT)
    result = decode(node_line((RUNNER["PREFLIGHT"], "--prepare-handoff-refusal"), payload, 8192))
    selected, digest = result["handoffRefusal"], result["handoffRefusalSha256"]
    require(encode(result) == encode(dict(version=1, status="HANDOFF_REFUSAL_SELECTED", nativeExecutions=0,
                                           handoffRefusal=selected, handoffRefusalSha256=digest)))
    RUNNER["check_prepared_handoff_refusal"](profiles["runProfile"].encode(), receipt["commands"].encode(),
                                             receipt["runReplies"].encode(), selected, digest)
    doc = decode(reference)
    require(doc["version"] == RUNNER["MANIFEST_VERSION"])
    options = {k: doc[k] for k in ("node", "bootstrapMs", "totalMs", "fixturePins")}
    manifest = RUNNER["prepare_candidate_manifest"](HERE.parent, dict(
        version=2, sourcePinsSha256=pin(encode(doc["sourcePins"]))["sha256"], handoffRefusalSha256=digest, **options))
    require(manifest == encode(dict(doc, version=RUNNER["REFUSAL_MANIFEST_VERSION"], handoffRefusalSha256=digest)))
    return manifest, selected, digest


def _channel_plan(reference, frames, raw, mark_stage, *, refusal):
    manifest = reference
    if refusal:
        mark_stage("HANDOFF_REFUSAL")
        manifest, selected, digest = _refusal_manifest(reference, frames)
    mark_stage("STAGING_PLAN")
    plan = staging_report(manifest, frames, pin(raw)["sha256"], complete=True)
    if refusal:
        plan.update(version=3, status="HANDOFF_REFUSAL_STAGING_PLANNED", referenceManifestPin=pin(reference),
                    handoffRefusal=selected, handoffRefusalSha256=digest)
        # The positive capacity check did not include the extra manifest field.
        mark_stage("STAGING_CAPACITY")
        request = decode(decode(raw)["requestInput"])
        require(decimal(decode(request["hostReceipt"])["availableBytes"]) >= decimal(plan["requiredBeforeStagingBytes"]))
    return manifest, plan


def _channel_candidate(request_input, *, service_plan_sha256, service_headers_by_id, profile_plan, observer_input,
                       bootstrap_ms, total_ms, private_pins, task_scratch, mark_stage, refusal=False,
                       review_reference=None):
    """Rebuild the channel and fourteen text fixtures. The three private inputs remain pins."""
    mark_stage("SELECTION")
    raw = encode(dict(version=4, requestInput=request_input.decode(), servicePlanSha256=service_plan_sha256,
                      serviceHeadersById=service_headers_by_id, bundleInput=dict(profilePlan=profile_plan),
                      observerInput=observer_input, privatePins=private_pins, bootstrapMs=bootstrap_ms, totalMs=total_ms))
    digest = pin(raw)["sha256"]
    manifest, frames = prepare_candidate(io.BytesIO(raw), digest, mark_stage, include_manifest=True,
                                         include_private=True, task_scratch=task_scratch, require_channel=True)
    if review_reference is not None:
        mark_stage("HANDOFF_REFERENCE_REVIEW")
        approved = review_reference(manifest)
        require(type(approved) is str and approved == pin(manifest)["sha256"])
    manifest, plan = _channel_plan(manifest, frames, raw, mark_stage, refusal=refusal)
    staging = encode(plan)
    require(len(staging) <= RUNNER["MANIFEST_CAP"])
    return raw, staging, manifest


def _channel_lines(stream, channel_sha256, material_sha256, mark_stage):
    mark_stage("CHANNEL_REVIEW")
    channel = stream.readline(LIMIT + 1)
    require(0 < len(channel) <= LIMIT and channel.endswith(b"\n") and pin(channel)["sha256"] == channel_sha256)
    mark_stage("CHANNEL_MATERIAL")
    line = stream.readline(LIMIT + 1)
    require(0 < len(line) <= LIMIT and line.endswith(b"\n") and pin(line)["sha256"] == material_sha256)
    material = decode(line.decode("utf-8"))
    require(type(material) is dict and type(material.get("version")) is int)
    return channel, material


def prepare_observer_message(stream, channel_sha256, material_sha256, mark_stage=lambda _stage: None):
    channel, timing = _channel_lines(stream, channel_sha256, material_sha256, mark_stage)
    require(timing["version"] == 1 and set(timing) == {"version", "issuedAt", "validUntil"})
    mark_stage("SELECTION")
    source, report = _reviewed_channel(stream.read(LIMIT + 1), channel, channel_sha256, mark_stage)
    templates = request_templates(source["bundleInput"], mark_stage)
    return encode(_observer_message(templates, report, channel_sha256, timing["issuedAt"], timing["validUntil"],
                                    mark_stage))


def assemble_task_channel(stream, channel_sha256, material_sha256, mark_stage=lambda _stage: None, *, refusal=False):
    """Read two pinned lines and the exact request through EOF. No task handle or binary contents."""
    channel, material = _channel_lines(stream, channel_sha256, material_sha256, mark_stage)
    version = material["version"]
    require(version in (1, 2, 3, 4))
    header_field = {1: "serviceHeaders", 2: "serviceHeaderBatches"}.get(version, "serviceProofBatches")
    observer_field = "observerResponse" if version == 4 else "observerEnvelope"
    fields = {"version", header_field, observer_field, "profileLimits", "bootstrapMs", "totalMs", "privatePins"}
    require(set(material) == fields)
    if version == 4:
        require(type(material[observer_field]) is dict)
    if version == 2:
        require(type(material[header_field]) is list)
    elif version >= 3:
        require(type(material[header_field]) is dict)
    mark_stage("SELECTION")
    request = stream.read(LIMIT + 1)
    require(0 < len(request) <= LIMIT)
    supplement = _channel_supplement(
        request, channel, service_plan_sha256=channel_sha256, service_headers=material.get("serviceHeaders"),
        service_header_batches=material.get("serviceHeaderBatches"),
        service_proof_batches=material.get("serviceProofBatches"),
        observer_envelope=material.get("observerEnvelope"), observer_response=material.get("observerResponse"),
        profile_limits=material["profileLimits"], mark_stage=mark_stage)
    return _channel_candidate(
        request, service_plan_sha256=channel_sha256, **supplement, bootstrap_ms=material["bootstrapMs"],
        total_ms=material["totalMs"], private_pins=material["privatePins"], task_scratch=None, mark_stage=mark_stage,
        refusal=refusal)


def stage_installed_candidate(task, stream, *, selection_sha256, header_sha256, manifest_sha256,
                              parts, mark_stage=lambda _stage: None):
    """Repeat the installation and live host checks after assembly and before the first managed write."""
    mark_stage("PRIVATE_PINS")
    require(type(parts) is dict)
    scratch = task.scratch
    mark_stage("STAGED_TASK")
    layout = task_layout(task, scratch)
    inputs = reviewed_candidate_inputs(stream, selection_sha256=selection_sha256, header_sha256=header_sha256,
                                       manifest_sha256=manifest_sha256, complete=True, task_scratch=scratch,
                                       mark_stage=mark_stage, require_channel=True)
    return _stage_installed(task, scratch, inputs, parts, mark_stage, layout)


def _reviewed_plan(selection_bytes, staging_line, staging_sha256, mark_stage, *, refusal=False):
    mark_stage("STAGING_REVIEW")
    require(type(staging_sha256) is str and re.fullmatch(r"[0-9a-f]{64}", staging_sha256))
    require(type(staging_line) is bytes and 0 < len(staging_line) <= RUNNER["MANIFEST_CAP"])
    require(pin(staging_line)["sha256"] == staging_sha256)
    reviewed = decode(staging_line.decode("utf-8"))
    version, status = (3, "HANDOFF_REFUSAL_STAGING_PLANNED") if refusal else (2, "SYNTHETIC_STAGING_PLANNED")
    require(type(reviewed) is dict and type(reviewed.get("version")) is int and reviewed["version"] == version
            and reviewed.get("status") == status and encode(reviewed) == staging_line)
    require(type(selection_bytes) is bytes and 0 < len(selection_bytes) <= LIMIT
            and pin(selection_bytes)["sha256"] == reviewed["selectionSha256"])
    return reviewed


def _check_handoff_review(plan, digest, mark_stage):
    mark_stage("HANDOFF_REVIEW")
    require(type(digest) is str and plan["handoffRefusalSha256"] == digest
            and pin(encode(plan["handoffRefusal"])[:-1])["sha256"] == digest)


def _read_channel_capture(output, assembly_exit, staging_sha256, parts, mark_stage, *, refusal_digest=None):
    """Consume one complete private CLI result before accessing the task or running any planners."""
    mark_stage("CHANNEL_CAPTURE")
    cap = RUNNER["MANIFEST_CAP"]
    require(type(assembly_exit) is int and assembly_exit == 0)
    require(type(output) is bytes and 0 < len(output) <= LIMIT + 2 * cap
            and output.endswith(b"\n") and output.count(b"\n") == 3 and b"\r" not in output)
    selection, staging, manifest = output.splitlines(keepends=True)
    require(len(selection) <= LIMIT and len(staging) <= cap and len(manifest) <= cap)
    refusal = refusal_digest is not None
    reviewed = _reviewed_plan(selection, staging, staging_sha256, mark_stage, refusal=refusal)
    mark_stage("CHANNEL_MANIFEST")
    expected = reviewed["manifestPin"]
    RUNNER["require_pin"](expected, 1, cap)
    document, actual = RUNNER["decode_manifest"](manifest, expected["sha256"])
    version = RUNNER["REFUSAL_MANIFEST_VERSION"] if refusal else RUNNER["MANIFEST_VERSION"]
    require(actual == expected and encode(document) == manifest and document["version"] == version)
    if refusal:
        _check_handoff_review(reviewed, refusal_digest, mark_stage)
        require(document["handoffRefusalSha256"] == refusal_digest)
        reference = dict(document, version=RUNNER["MANIFEST_VERSION"])
        del reference["handoffRefusalSha256"]
        require(encode(pin(encode(reference))) == encode(reviewed["referenceManifestPin"]))
    fixtures = document["fixturePins"]
    RUNNER["require_fixture_pins"](fixtures)
    require(set(fixtures) == set(RUNNER["FILES"]))
    mark_stage("PRIVATE_PINS")
    require(all(fixtures[role] == value for role, value in RUNNER["synthetic_fixture_pins"](parts).items()))
    return selection, reviewed, manifest


def stage_reviewed_installation(task, selection_bytes, staging_line, *, staging_sha256, parts,
                                mark_stage=lambda _stage: None):
    """Stage the full channel only when the rebuilt private v2 plan matches one independent review."""
    reviewed = _reviewed_plan(selection_bytes, staging_line, staging_sha256, mark_stage)
    return _stage_reviewed(task, selection_bytes, reviewed, parts, mark_stage)


def _stage_reviewed(task, selection_bytes, reviewed, parts, mark_stage, captured_manifest=None, *, layout=None):
    require(type(parts) is dict)
    digest = reviewed["selectionSha256"]
    mark_stage("FUNDING_WINDOW")
    require(time.time_ns() // 1000000 < decimal(reviewed["fundingStartWindowMs"]["closesBefore"]))
    scratch = task.scratch
    mark_stage("STAGED_TASK")
    layout = task_layout(task, scratch, layout)
    reference, frames = prepare_candidate(io.BytesIO(selection_bytes), digest, mark_stage, include_manifest=True,
                                          include_private=True, task_scratch=scratch, require_channel=True)
    refusal = reviewed["version"] == 3
    manifest, plan = _channel_plan(reference, frames, selection_bytes, mark_stage, refusal=refusal)
    if captured_manifest is not None:
        mark_stage("CHANNEL_MANIFEST")
        require(manifest == captured_manifest)
    mark_stage("STAGING_REVIEW")
    require(encode(plan) == encode(reviewed))
    inputs = BUILDER["reviewed_staging_inputs"](
        io.BytesIO(frames), selection_sha256=plan["headerPin"]["sha256"],
        manifest_sha256=pin(reference)["sha256"], runner=RUNNER)
    if refusal:
        # Only the positive bundle is an input to the builder. Write the reviewed v12 manifest once.
        inputs.update(manifest_sha256=plan["manifestPin"]["sha256"], handoff_refusal=plan["handoffRefusal"])
    result = _stage_installed(task, scratch, dict(new_manifest=manifest, **inputs), parts, mark_stage, layout)
    mark_stage("STAGING_RECEIPT")
    status = "HANDOFF_REFUSAL_CANDIDATE_STAGED" if refusal else "SYNTHETIC_CANDIDATE_STAGED"
    expected = dict(version=1, status=status, manifestPin=plan["manifestPin"],
                    files=plan["stagingFiles"], bytes=plan["stagingBytes"],
                    applicationProgramsExecuted=0, nativeAcceptance="NOT_ESTABLISHED")
    require(encode(result) == encode(expected))
    return result


def stage_assembled_channel(task, output, *, assembly_exit, staging_sha256, parts, mark_stage=lambda _stage: None):
    """Stage and read back one reviewed --assemble-task-channel capture in its original managed task."""
    selection, plan, manifest = _read_channel_capture(output, assembly_exit, staging_sha256, parts, mark_stage)
    return _stage_and_check(task, selection, plan, parts, mark_stage, manifest)


def stage_assembled_handoff_refusal(task, output, *, assembly_exit, staging_sha256, handoff_refusal_sha256,
                                    parts, mark_stage=lambda _stage: None):
    """Only accept the dedicated v3 plan and an independently reviewed refusal digest."""
    mark_stage("HANDOFF_REVIEW")
    require(type(handoff_refusal_sha256) is str and re.fullmatch(r"[0-9a-f]{64}", handoff_refusal_sha256))
    selection, plan, manifest = _read_channel_capture(
        output, assembly_exit, staging_sha256, parts, mark_stage, refusal_digest=handoff_refusal_sha256)
    return _stage_and_check(task, selection, plan, parts, mark_stage, manifest)


def stage_and_check_installation(task, selection_bytes, staging_line, *, staging_sha256, parts,
                                 mark_stage=lambda _stage: None, expected_layout=None):
    """Stage once, then read the finished files through the acceptance runner without executing them."""
    plan = _reviewed_plan(selection_bytes, staging_line, staging_sha256, mark_stage)
    return _stage_and_check(task, selection_bytes, plan, parts, mark_stage, expected_layout=expected_layout)


def stage_and_check_handoff_refusal(task, selection_bytes, staging_line, *, staging_sha256,
                                    handoff_refusal_sha256, parts, mark_stage=lambda _stage: None, expected_layout=None):
    """Rebuild both manifests from the approved plan and stage only the separately reviewed refusal."""
    plan = _reviewed_plan(selection_bytes, staging_line, staging_sha256, mark_stage, refusal=True)
    _check_handoff_review(plan, handoff_refusal_sha256, mark_stage)
    return _stage_and_check(task, selection_bytes, plan, parts, mark_stage, expected_layout=expected_layout)


def _stage_and_check(task, selection_bytes, plan, parts, mark_stage, captured_manifest=None, *, expected_layout=None):
    mark_stage("STAGED_TASK")
    scratch = task.scratch
    layout = task_layout(task, scratch, expected_layout)
    require(str(layout[0][1]) == plan["expectedDevice"])
    staged = _stage_reviewed(task, selection_bytes, plan, parts, mark_stage, captured_manifest, layout=layout)
    return staged, check_reviewed_files(task, layout, plan, mark_stage)


def check_reviewed_files(task, layout, plan, mark_stage):
    """Read the staged bytes against the original review without reserving outputs."""
    scratch = layout[0][0]
    mark_stage("STAGED_TASK")
    task_layout(task, scratch, layout)
    report = RUNNER["check_staged_candidate"](scratch, plan["manifestPin"]["sha256"], mark_stage)
    mark_stage("STAGED_FILE_CHECK")
    task_layout(task, scratch, layout)
    require(report["status"] == "CANDIDATE_FILE_CHECKS_MATCHED"
            and report["spendingRequiredFreeBytes"] == plan["requiredAfterStagingBytes"])
    for field in ("manifestVersion", "manifestPin", "runtimeBinaryPin", "sourcePinsSha256"):
        require(report[field] == plan[field])
    if plan["version"] == 3:
        require(report["executionMode"] == RUNNER["REFUSAL_MODE"]
                and report["handoffRefusalSha256"] == plan["handoffRefusalSha256"]
                and "recordedHistoryInputPin" not in report)
    return report


def _stage_installed(task, scratch, inputs, parts, mark_stage, layout):
    manifest = decode(inputs["new_manifest"])
    mark_stage("PRIVATE_PINS")
    require(all(manifest["fixturePins"][key] == value
                for key, value in RUNNER["synthetic_fixture_pins"](parts).items()))
    buyer = decode(inputs["profiles"]["runProfile"])
    provider = decode(inputs["profiles"]["providerProfile"])
    mark_stage("FUNDING_WINDOW")
    _, closes = start_window(buyer, provider, inputs["observer_preparation"])
    require(time.time_ns() // 1000000 < closes)
    spending = buyer["spendingFile"]
    policy = spending["filePolicy"]
    mark_stage("STAGED_TASK")
    task_layout(task, scratch, layout)
    runtime = manifest["node"]
    host = task_host_selection(scratch, node_path=runtime["path"], reserved_bytes=policy["reservedBytes"],
                               max_database_bytes=policy["maxDatabaseBytes"])
    observed = installed_task_host(scratch, host, {k: runtime[k] for k in ("bytes", "sha256")},
                                   pin(encode(manifest["sourcePins"]))["sha256"], mark_stage)
    require(observed["filePolicy"] == policy and task.scratch == scratch)
    roots = decode(host)
    require(spending["allowedRoot"] == roots["spendingRoot"]
            and provider["journal"]["allowedRoot"] == roots["journalRoot"])
    mark_stage("STAGING_CAPACITY")
    total = len(inputs["new_manifest"]) + sum(row["bytes"] for row in manifest["fixturePins"].values())
    required = int(observed["requiredFreeBytes"])
    require_capacity(required + total, int(observed["availableBytes"]))

    def before_write(remaining):
        # Source checks, readback and earlier registered writes can consume
        # the last permitted start or the spare space on this device.
        mark_stage("STAGED_TASK")
        task_layout(task, scratch, layout)
        RUNNER["check_staging_capacity"](spending, required + remaining, mark_stage)
        mark_stage("STAGED_TASK")
        task_layout(task, scratch, layout)
        if time.time_ns() // 1_000_000 >= closes:
            mark_stage("FUNDING_WINDOW")
            require(False)

    # A future start is still useful. Once the last permitted start has
    # passed, preserve the empty task instead of staging expired material.
    mark_stage("FUNDING_WINDOW")
    require(time.time_ns() // 1000000 < closes)
    mark_stage("STAGING")
    writer = "stage_handoff_refusal_fixtures" if "handoff_refusal" in inputs else "stage_clean_fixtures"
    result = RUNNER[writer](task, synthetic_parts=parts, before_write=before_write, mark_stage=mark_stage, **inputs)
    mark_stage("STAGED_TASK")
    task_layout(task, scratch, layout)
    return result


def main():
    stage = "ARGUMENTS"

    def mark_stage(name):
        nonlocal stage
        stage = name

    try:
        if sys.argv[1:2] in (["--plan-commit-pins"], ["--prepare-purchase-lookup"], ["--prepare-lookup-message"],
                             ["--assemble-purchase-input"]):
            flags = ["--selection-sha256", "--material-sha256"]
            if sys.argv[1] == "--assemble-purchase-input":
                flags.append("--observations-sha256")
            elif sys.argv[1] == "--prepare-lookup-message":
                flags.append("--lookup-sha256")
            require(len(sys.argv) == 2 + len(flags) * 2 and sys.argv[2::2] == flags
                    and all(re.fullmatch(r"[0-9a-f]{64}", value) for value in sys.argv[3::2]))
            stage = "PRIVATE_OUTPUT"
            require(not sys.stdout.buffer.isatty())
            if sys.argv[1] == "--plan-commit-pins":
                output = plan_commit_pins(sys.stdin.buffer, sys.argv[3], sys.argv[5], mark_stage)
            elif sys.argv[1] == "--assemble-purchase-input":
                output = assemble_purchase_input(sys.stdin.buffer, sys.argv[3], sys.argv[5], sys.argv[7], mark_stage)
            elif sys.argv[1] == "--prepare-lookup-message":
                output = prepare_lookup_message(sys.stdin.buffer, selection_sha256=sys.argv[3],
                                                material_sha256=sys.argv[5], lookup_sha256=sys.argv[7],
                                                mark_stage=mark_stage)
            else:
                _, _, output = _read_purchase_lookup(sys.stdin.buffer, sys.argv[3], sys.argv[5], mark_stage)
        elif sys.argv[1:2] in (["--prepare-service-batches"], ["--prepare-service-messages"]):
            require(len(sys.argv) == 6 and sys.argv[2] == "--channel-sha256"
                    and re.fullmatch(r"[0-9a-f]{64}", sys.argv[3]) and sys.argv[4] == "--batch-size")
            size = decimal(sys.argv[5])
            require(1 <= size <= REQUEST_COUNT)
            stage = "PRIVATE_OUTPUT"
            require(not sys.stdout.buffer.isatty())
            stage = "CHANNEL_REVIEW"
            channel = sys.stdin.buffer.readline(LIMIT + 1)
            require(len(channel) <= LIMIT and channel.endswith(b"\n") and pin(channel)["sha256"] == sys.argv[3])
            stage = "SELECTION"
            request = sys.stdin.buffer.read(LIMIT + 1)
            require(0 < len(request) <= LIMIT)
            export = prepare_service_messages if sys.argv[1] == "--prepare-service-messages" else prepare_service_batches
            output = b"".join(export(request, channel, service_plan_sha256=sys.argv[3],
                                     batch_size=size, mark_stage=mark_stage))
            require(len(output) <= LIMIT)
        elif sys.argv[1:2] in (["--assemble-task-channel"], ["--assemble-handoff-refusal"],
                               ["--prepare-observer-message"]):
            require(len(sys.argv) == 6 and sys.argv[2] == "--channel-sha256" and sys.argv[4] == "--material-sha256"
                    and all(re.fullmatch(r"[0-9a-f]{64}", value) for value in (sys.argv[3], sys.argv[5])))
            stage = "PRIVATE_OUTPUT"
            require(not sys.stdout.buffer.isatty())
            if sys.argv[1] == "--prepare-observer-message":
                output = prepare_observer_message(sys.stdin.buffer, sys.argv[3], sys.argv[5], mark_stage)
            else:
                output = b"".join(assemble_task_channel(sys.stdin.buffer, sys.argv[3], sys.argv[5], mark_stage,
                                                         refusal=sys.argv[1] == "--assemble-handoff-refusal"))
        else:
            private_modes = (["--prepare-task-profiles"], ["--prepare-observer-timing"], ["--prepare-unsigned-block"],
                             ["--prepare-original-payment"], ["--prepare-grant-query"])
            require(len(sys.argv) >= 3 and sys.argv[1] == "--selection-sha256"
                    and sys.argv[3:] in (*private_modes, [], ["--staging-plan"], ["--synthetic-staging-plan"],
                                        ["--plan-service-requests"], ["--plan-task-channel"]))
            if sys.argv[3:] in private_modes:
                stage = "PRIVATE_OUTPUT"
                require(not sys.stdout.buffer.isatty())
                selected = read_selection(sys.stdin.buffer, sys.argv[2], mark_stage)
                if sys.argv[3] == "--prepare-observer-timing":
                    output = prepare_observer_timing(selected, mark_stage)
                elif sys.argv[3] == "--prepare-unsigned-block":
                    stage = "UNSIGNED_BLOCK"
                    output = prepare_unsigned_block(selected)
                elif sys.argv[3] == "--prepare-original-payment":
                    stage = "ORIGINAL_PAYMENT"
                    output = prepare_original_payment(selected)
                elif sys.argv[3] == "--prepare-grant-query":
                    stage = "GRANT_QUERY"
                    output = prepare_grant_query(selected)
                else:
                    stage = "TASK_PROFILES"
                    require(selected["version"] == 2)
                    output = encode(task_profile_templates(selected))
                require(len(output) <= LIMIT)
            elif sys.argv[3:] in (["--plan-service-requests"], ["--plan-task-channel"]):
                output = encode(plan_service_requests(sys.stdin.buffer, sys.argv[2], mark_stage,
                                                      channel=sys.argv[3] == "--plan-task-channel"))
                require(len(output) <= LIMIT)
            elif sys.argv[3:]:
                output = encode(staging_plan(sys.stdin.buffer, sys.argv[2], mark_stage,
                                             complete=sys.argv[3] == "--synthetic-staging-plan"))
            else:
                output, _ = prepare_candidate(sys.stdin.buffer, sys.argv[2], mark_stage)
        stage = "OUTPUT"
        require(sys.stdout.buffer.write(output) == len(output))
        sys.stdout.buffer.flush()
    except Exception:
        print(f"CLEAN_CANDIDATE_PREPARATION_UNKNOWN\nstage={stage}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
