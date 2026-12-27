"""Rehearse the clean transcript, v11 candidate or v12 handoff refusal in memory."""
import io
from base64 import b64decode, urlsafe_b64decode, urlsafe_b64encode
from functools import partial
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
CANDIDATE_CLI = (sys.executable, "-I", "-S", "-B", "qualification/prepare-clean-candidate.py")
WORKLOAD_LIMIT = 65536
NODE = ("node", "--no-addons", "--no-experimental-sqlite", "--permission",
        "--allow-fs-read=src", "--allow-fs-read=qualification")
EXAMPLE = """
import { rpcPreparationFixture, cleanFixtureInputs } from './qualification/api-credit-linux-offer-refusal.behavior.mjs';
import { closeApiCreditOperatorDataFixtures } from './qualification/api-credit-operator.behavior.mjs';
import { canonicalJson } from './src/canonical.js';
try {
  const { compact } = await rpcPreparationFixture();
  process.stdout.write(canonicalJson(await cleanFixtureInputs(compact)) + '\\n');
} finally {
  await closeApiCreditOperatorDataFixtures();
}
"""


OBSERVED_EXAMPLE = """
import { observedPurchaseExample } from './qualification/api-credit-linux-provider.behavior.mjs';
import { observedBundleExample } from './qualification/api-credit-linux-offer-refusal.behavior.mjs';
import { closeApiCreditOperatorDataFixtures } from './qualification/api-credit-operator.behavior.mjs';
import { canonicalJson } from './src/canonical.js';
try {
  const purchase = await observedPurchaseExample(true);
  process.stdout.write(canonicalJson(await observedBundleExample(purchase)) + '\\n');
} finally {
  await closeApiCreditOperatorDataFixtures();
}
"""


def _capture(command, payload, limit):
    env = {name: os.environ[name] for name in ("PATH", "LANG") if name in os.environ}
    with subprocess.Popen(command, cwd=ROOT, env=env, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as child:
        child.stdin.write(payload)
        child.stdin.close()
        raw = child.stdout.read(limit + 1)
    return child.returncode, raw


def node_line(args, payload, limit):
    status, raw = _capture((*NODE, *args), payload, limit)
    if (status or not 0 < len(raw) <= limit or not raw.endswith(b"\n")
            or raw.count(b"\n") != 1 or b"\r" in raw):
        raise ValueError()
    return raw


def check():
    runner = runpy.run_path(str(ROOT / "qualification/api-credit-linux-acceptance.py"))
    require, pin = runner["require"], runner["pin"]

    def decode(raw):
        return json.loads(raw.decode("utf-8"), object_pairs_hook=runner["unique_json_members"],
                          parse_constant=runner["reject_json_constant"])

    limit = runner["PREFLIGHT_INPUT_CAP"]
    source = node_line(("--input-type=module", "--eval", EXAMPLE), b"", limit)
    inputs = decode(source)
    require(type(inputs) is dict and len(inputs) == 15 and all(type(v) is str for v in inputs.values()))
    prepared = node_line(("qualification/api-credit-linux-acceptance-preflight.mjs",
                          "--prepare-clean-fixtures"), source, limit)
    receipt = decode(prepared)
    require(type(receipt["version"]) is int and receipt["version"] == 2
            and receipt["status"] == "CLEAN_FIXTURES_PREPARED"
            and type(receipt["nativeExecutions"]) is int and receipt["nativeExecutions"] == 0)
    # Take ten profiles from the original selection and only the three
    # generated files from the receipt. Never use a transcript as a profile.
    names = set(runner["CAPS"]) - {"observerPreparation"}
    data = {name: (receipt if name in ("commands", "runReplies", "rpcFixture") else inputs)[name].encode()
            for name in names}
    require(len(data) == 13 and set(receipt["fixturePins"]) == names)
    for name, raw in data.items():
        expected = receipt["fixturePins"][name]
        runner["require_pin"](expected, 1, runner["CAPS"][name])
        require(pin(raw) == expected)
    commands, replies = runner["capture_buyer_transcript"](data, decode(data["runProfile"])["limits"])
    profile, rows = runner["recorded_history_plan"](data, commands)
    runner["require_history_input_pin"](receipt["recordedHistoryInputPin"], pin(profile))
    require((len(commands), len(replies), len(rows)) == (106, 105, 100))
    return dict(status="CLEAN_PREPARATION_DATA_MATCHED", fixturePins=len(data), commands=len(commands),
                replies=len(replies), originals=len(rows), nativeExecutions=0, G1="OPEN")


def example_binary_parts():
    """Deliberately invalid TLS material and an inert 32-byte stand-in. No key generation."""
    return dict(credential=bytes(32), providerTls=dict(key=b"provider", cert=b"provider placeholder"),
                rpcTls=dict(key=b"rpc", cert=b"rpc placeholder"))


def example_selection(runner, *, task_host=None):
    """Use declarations for the host and private file pins. No files are staged."""
    encode, pin = runner["canonical_line"], runner["pin"]
    raw = node_line(("--input-type=module", "--eval", OBSERVED_EXAMPLE), b"", runner["PREFLIGHT_INPUT_CAP"])
    source = json.loads(raw)
    inputs = source["bundleInput"]
    buyer = json.loads(inputs["runProfile"])
    spending = buyer["spendingFile"]
    policy = spending.pop("filePolicy")
    provider = json.loads(inputs["providerProfile"])
    if task_host is None:
        host = encode(dict(version=1, nodePath="/declared/node", spendingRoot=spending["allowedRoot"],
                           journalRoot=provider["journal"]["allowedRoot"], reservedBytes=policy["reservedBytes"],
                           maxDatabaseBytes=policy["maxDatabaseBytes"]))
    else:
        host = task_host(node_path="/declared/node", reserved_bytes=policy["reservedBytes"],
                         max_database_bytes=policy["maxDatabaseBytes"])
        for store in (buyer["configuration"]["storeOptions"], provider["serviceStore"], provider["intakeStore"]):
            del store["allowedRoot"], store["databasePath"]
        del spending["allowedRoot"], spending["storageProfile"]["databasePath"]
        del provider["journal"]["allowedRoot"], provider["journal"]["directory"], provider["funding"]["observerRoot"]
        inputs["providerProfile"] = encode(provider)[:-1].decode()
    inputs["runProfile"] = encode(buyer)[:-1].decode()
    required = runner["spending_required_bytes"](policy)
    receipt = encode(dict(version=1, status="HOST_INPUTS_PREPARED", selectionSha256=pin(host)["sha256"],
                          runtimeBinaryPin=pin(bytes(120)), filePolicy=policy, requiredFreeBytes=str(required),
                          availableBytes=str(required + runner["PREFLIGHT_INPUT_CAP"]), applicationProgramsExecuted=0,
                          nativeAcceptance="NOT_ESTABLISHED"))
    return dict(version=2 if task_host is None else 3, **source, hostSelection=host.decode(), hostReceipt=receipt.decode(),
                sourcePinsSha256=pin(encode(runner["source_pin_plan"](ROOT)))["sha256"],
                privatePins=runner["synthetic_fixture_pins"](example_binary_parts()),
                bootstrapMs=5000, totalMs=15000)


def example_request_selection(selection, encode, *, channel=False):
    """Keep the templates and declared inclusion separate from optional funding and RPC inputs."""
    inputs = selection["bundleInput"]
    cycle = json.loads(inputs["rpcCycle"])
    detail = cycle["provider"]["polls"][0]["confirmationDetail"]
    inclusion = dict(transactionHash=cycle["originalTransactionHash"], momentumHeight=detail["momentumHeight"],
                     momentumHash=detail["momentumHash"])
    templates = {key: inputs[key] for key in ("runProfile", "providerProfile", "originalFunding")}
    common = {key: selection[key] for key in ("version", "hostSelection", "hostReceipt", "sourcePinsSha256")}
    request = dict(common, bundleInput=dict(templates, inclusion=encode(inclusion)[:-1].decode()),
                   workload=dict(firstRequestId="request.1", remainingIdPrefix="item.", maxCostUnits=1))
    if channel:
        request["channelInput"] = {k: inputs[k] for k in ("prepareInput", "commitInput", "originalPayment", "rpcCycle")}
    return request


def example_scenario_input(templates, *, derive_purchase=False):
    """Keep the independently authored DATA profiles as the reference for this example."""
    buyer = json.loads(templates["runProfile"])
    provider = json.loads(templates["providerProfile"])
    config = buyer["configuration"]
    payer = config["fundingOptions"]
    storage = buyer["spendingFile"]["storageProfile"]
    funding = provider["funding"]
    purchase = (dict(purchaseExpectation=json.loads(buyer["purchaseExpectationJson"])) if derive_purchase
                else dict(paymentRequiredHeader=buyer["paymentRequiredHeader"],
                          purchaseExpectationJson=buyer["purchaseExpectationJson"]))
    scenario = dict(
        version=2 if derive_purchase else 1, ports=dict(https=4443, buyerRpc=4444, providerRpc=35997),
        buyer=dict(**purchase, publicCaPem=buyer["publicCaPem"],
                   expectedAddress=payer["expectedAddress"], expectedPublicKey=payer["expectedPublicKey"],
                   assetInfo=config["serviceOptions"]["assetInfo"], paymentId=buyer["spending"]["paymentId"],
                   storeId=storage["storeId"], ownerId=storage["ownerId"], policy=storage["policy"]),
        provider=dict(offer=provider["offer"], selection=funding["selection"], terms=funding["terms"],
                      authorityRecord=funding["authorityRecord"], observerCatchUp=funding["observerCatchUp"],
                      chainSelection=provider["chain"]["selection"], generation=provider["transport"]["generation"],
                      ledgerDomain=provider["intakeStore"]["ledgerDomain"], executionSetup=provider["executionSetup"]),
        timing=dict(fundingDeadlineMs=500, serviceDeadlineMs=500, readTimeoutMs=200, rpcTimeoutMs=1000,
                    busyTimeoutMs=20, selectedDurationMs=100, operationBudgetMs=1000, closeWaitMs=100,
                    client=dict(handshakeDeadlineMs=100, requestDeadlineMs=250, closeGraceMs=100),
                    ingress=dict(tlsHandshakeDeadlineMs=50, headerDeadlineMs=50, requestResponseDeadlineMs=100,
                                 idleSocketDeadlineMs=100, startDeadlineMs=100, closeGraceMs=200)))
    return dict(scenario=scenario, originalFunding=templates["originalFunding"], inclusion=templates["inclusion"])


def example_funding_inputs(inputs):
    prepare = json.loads(inputs["prepareInput"])
    read = prepare["plannerContext"]["readInput"]
    return dict(originalRequest=prepare["originalRequest"], compiledSporkIds=read["compiledSporkIds"],
                policy=read["policy"], runtimeContextDigest=read["runtimeContextDigest"])


def example_payment_selection(scenario, inputs, encode):
    """Select both blocks from the inert fixture record, never from the reference checkpoint."""
    script = """
import { createApiCreditLinuxProviderDataFixture } from './qualification/api-credit-linux-provider.fixture.mjs';
import { closeApiCreditOperatorDataFixtures } from './qualification/api-credit-operator.behavior.mjs';
import { canonicalJson } from './src/canonical.js';
try {
  let text = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
  const { signerRecord } = await createApiCreditLinuxProviderDataFixture(() => JSON.parse(text));
  const record = JSON.parse(signerRecord);
  process.stdout.write(canonicalJson({ originalUnsignedBlock: JSON.parse(record.unsignedBlockJson),
    accountBlock: JSON.parse(record.signedBlockJson) }) + '\\n');
} finally {
  await closeApiCreditOperatorDataFixtures();
}
"""
    authority = json.loads(scenario["provider"]["authorityRecord"])
    pair = json.loads(node_line(("--input-type=module", "--eval", script), encode(authority), 32768))
    return dict(version=1, scenario=scenario, funding=example_funding_inputs(inputs),
                expectedPins=json.loads(inputs["commitInput"])["expectedPins"], **pair)


def example_funding_plan(inputs, encode):
    """Select only the independent inputs from the example's reference commands."""
    commit = json.loads(inputs["commitInput"])
    lookup = json.loads(commit["originalGrantQueryProfile"])
    spec = dict(version=1, **example_funding_inputs(inputs), expectedPins=commit["expectedPins"],
                query={key: lookup["query"][key] for key in ("requestId", "proof")},
                transport={key: lookup["transport"][key] for key in
                           ("handshakeDeadlineMs", "requestDeadlineMs", "closeGraceMs")})
    return encode(spec)[:-1].decode()


def example_poll_cycle(cycle_text, encode):
    """Keep the final observation independent. Do not copy the transaction into the new input."""
    cycle = json.loads(cycle_text)
    final, = cycle["provider"].pop("polls")
    cycle["version"] = 3
    cycle["provider"]["pollPlan"] = dict(beforeConfirmation=[], basePlasma=final["basePlasma"],
                                         confirmationDetail=final["confirmationDetail"])
    return encode(cycle)[:-1].decode()


def example_observer_pages(selection, encode):
    """Select only the starting checkpoint and ordered lists from an independent DATA example."""
    replies = [json.loads(text) for text in json.loads(selection["observerInput"]["replies"])]
    return encode(dict(version=1, checkpoint=replies[0]["checkpoint"],
                       pages=[reply["momentums"]["list"] for reply in replies]))[:-1].decode()


def example_purchase_request(request, account_block):
    """Select just the reviewed purchase inputs from the independent expanded example."""
    bundle, channel = request["bundleInput"], request["channelInput"]
    plan = json.loads(channel["fundingPlan"])
    cycle = json.loads(channel["rpcCycle"])
    purchase = dict(
        scenario=bundle["scenario"], accountBlock=account_block, inclusion=json.loads(bundle["inclusion"]),
        funding={k: plan[k] for k in ("originalRequest", "compiledSporkIds", "policy", "runtimeContextDigest")},
        expectedPins=plan["expectedPins"], query=plan["query"], transport=plan["transport"],
        observations={k: cycle[k] for k in ("frontierMomentum", "frontierAccountBlock", "buyer")},
        provider=cycle["provider"], observerPages=json.loads(channel["observerPages"]))
    return dict({k: request[k] for k in ("version", "hostSelection", "hostReceipt", "sourcePinsSha256", "workload")},
                purchaseInput=purchase)


def example_observer_plan(pages):
    """Select the labels and page breaks only. The independent reference retains the complete headers."""
    return dict(version=1, checkpointTimestamp=pages["checkpoint"]["timestamp"],
                checkpointPreviousHash=pages["checkpoint"]["previousHash"],
                pages=[[dict(hash=row["hash"], timestamp=row["timestamp"]) for row in page] for page in pages["pages"]])


def example_purchase_observations(purchase, lookup_sha256):
    return dict(version=1, lookupSha256=lookup_sha256, proof=purchase["query"]["proof"],
                transport=purchase["transport"], inclusion=purchase["inclusion"],
                provider=purchase["provider"], observerPlan=example_observer_plan(purchase["observerPages"]))


def example_fresh_inputs(generator):
    """Extract the pre-response inputs only from the built-in DATA reference."""
    encode = generator["encode"]
    host = partial(generator["CANDIDATE"]["task_host_selection"], Path("/simulated/new-task"))
    reference = example_selection(generator["RUNNER"], task_host=host)
    request = example_request_selection(reference, encode, channel=True)
    scenario = example_scenario_input(request["bundleInput"], derive_purchase=True)["scenario"]
    inputs = request["channelInput"]
    cycle = json.loads(example_poll_cycle(inputs["rpcCycle"], encode))
    selection = dict(version=1, scenario=scenario, funding=example_funding_inputs(inputs),
                     observations={k: cycle[k] for k in ("frontierMomentum", "frontierAccountBlock", "buyer")})
    grant = json.loads(example_funding_plan(inputs, encode))
    pages = json.loads(example_observer_pages(reference, encode))
    inclusion, = [row for page in pages["pages"] for row in page if row["content"]]
    observed = dict(transport=grant["transport"], provider=cycle["provider"], observerPlan=example_observer_plan(pages),
                    inclusionPosition=dict(momentumHeight=inclusion["height"], momentumHash=inclusion["hash"]))
    policy = json.loads(reference["hostSelection"])
    options = dict(version=1, requestId=grant["query"]["requestId"], observations=observed,
                   workload=request["workload"], batchSize=25, bootstrapMs=reference["bootstrapMs"],
                   totalMs=reference["totalMs"], issuedAt=15, firstStartMs=10000, lastStartMs=74499,
                   reservedBytes=policy["reservedBytes"], maxDatabaseBytes=policy["maxDatabaseBytes"],
                   profileLimits=dict(recoveryDeadlineMs=500, journalOperationBudgetMs=1000, maximumUnresolvedAgeDays=1))
    return encode(options), encode(selection)


def example_planned_candidate(selection, request_input, projected, candidate):
    """Pair the example's inert headers by ID. JSON key order carries no request order."""
    inputs = selection["bundleInput"]
    headers = json.loads(inputs["serviceAuthorizations"])
    ids = [item["requestId"] for item in json.loads(inputs["requestPlan"])["originals"]]
    by_id = dict(zip(ids, headers, strict=True))
    supplemental = dict(profilePlan=inputs["profilePlan"])
    if projected["status"] == "TASK_SERVICE_REQUESTS_PLANNED":
        supplemental.update({k: inputs[k] for k in candidate["CHANNEL_FIELDS"]})
    remaining = {key: selection[key] for key in ("privatePins", "bootstrapMs", "totalMs", "observerInput")}
    if "observerRepliesPin" in projected:
        remaining["observerInput"] = {key: selection["observerInput"][key] for key in ("request", "envelope")}
    return dict(version=4, requestInput=request_input.decode(),
                servicePlanSha256=candidate["pin"](candidate["encode"](projected))["sha256"],
                serviceHeadersById=by_id, bundleInput=supplemental, **remaining)


def _select_example_workload(candidate, inputs, originals, limits):
    """Use only the fixed example grant and visibly invalid, full-width DATA fields."""
    encode = candidate["encode"]
    grant = json.loads(inputs["requestPlan"])["selectedGrantId"]
    headers = []
    for row in originals:
        # Dots cannot encode a key or signature in base64url. Match the
        # planner's byte budget without importing or generating either one.
        inert = dict(row, proofVersion=1, grantId=grant, publicKey="." * 43, signature="." * 86)
        token = urlsafe_b64encode(encode(inert)[:-1]).rstrip(b"=").decode("ascii")
        headers.append("ServiceCredit " + token)
    inputs["requestPlan"] = encode(dict(selectedGrantId=grant, originals=originals))[:-1].decode()
    inputs["serviceAuthorizations"] = encode(headers)[:-1].decode()
    inputs["profilePlan"] = candidate["clean_profile_plan"](json.loads(inputs["runProfile"]), originals, limits)


def _example_files(runner, manifest, pins, data, review):
    """Match every planned write in order, using only fixed placeholders for the private parts."""
    contents = dict(manifest=manifest, **data, **runner["_synthetic_binary_inputs"](example_binary_parts()))
    names = dict(manifest="manifest.private.json", **runner["FILES"])
    expected = dict(manifest=review["manifestPin"], **pins)
    files = {}
    for row in review["writes"]:
        role = row["role"]
        value = contents.pop(role)
        runner["require"](row == dict(role=role, name=names[role], **expected[role])
                          and runner["pin"](value) == expected[role])
        files[names[role]] = value
    runner["require"](not contents and len(files) == 18 and sum(map(len, files.values())) == review["stagingBytes"])
    return files


def _check_channel_cli(candidate, raw, channel, material, request, mode, expected_manifest, expected_review,
                       *, refusal_digest=None):
    """Rebuild the selected channel with the CLI and compare the complete output in memory."""
    encode, pin, require = candidate["encode"], candidate["pin"], candidate["require"]
    command = (*CANDIDATE_CLI, mode, "--channel-sha256", pin(channel)["sha256"],
               "--material-sha256", pin(material)["sha256"])
    status, output = _capture(command, channel + material + request,
                              candidate["LIMIT"] + 2 * candidate["RUNNER"]["MANIFEST_CAP"])
    selected, checked, supplied = candidate["_read_channel_capture"](
        output, status, pin(encode(expected_review))["sha256"], example_binary_parts(), lambda _stage: None,
        refusal_digest=refusal_digest)
    require(selected == raw and encode(checked) == encode(expected_review) and supplied == expected_manifest)


def _refusal_example(candidate, raw, frames, assemble, summary, files):
    """Keep all 17 reference fixtures intact. Only the planned buyer exchange is shorter."""
    runner = candidate["RUNNER"]
    encode, pin, require = runner["canonical_line"], runner["pin"], runner["require"]
    reference = files["manifest.private.json"]
    manifest, review = candidate["_channel_plan"](reference, frames, raw, lambda _stage: None, refusal=True)
    digest = review["handoffRefusalSha256"]
    require(review["referenceManifestPin"] == pin(reference))
    require(manifest == encode(dict(json.loads(reference), version=12, handoffRefusalSha256=digest)))
    assemble("--assemble-handoff-refusal", manifest, review, refusal_digest=digest)

    data = {role: files[name] for role, name in runner["FILES"].items() if role in runner["CAPS"]}
    alternative = _example_files(runner, manifest, json.loads(reference)["fixturePins"], data, review)
    require(alternative == {**files, "manifest.private.json": manifest})
    selector = review["handoffRefusal"]
    commands, replies = runner["check_prepared_handoff_refusal"](
        data["runProfile"], data["commands"], data["runReplies"], selector, digest)
    reply = json.loads(replies[-1])
    expected = dict(commands=len(commands), replies=len(replies), outcome=reply["outcome"],
                    reason=reply["result"]["reason"], providerActivationCommands=selector["providerActivationCommands"])
    require(expected == dict(commands=4, replies=4, outcome="INPUT_REFUSED",
                             reason="PAYMENT_HASH_MISMATCH", providerActivationCommands=0))
    return dict(status="HANDOFF_REFUSAL_CANDIDATE_DATA_MATCHED", manifestVersion=12,
                reference=summary, expectedHandoff=expected, plannedWrites=len(alternative),
                stagingBytes=review["stagingBytes"], stagedFiles=0, host="SIMULATED",
                nativeExecutions=0, G1="OPEN"), alternative


def build_example_fixtures(workload=None, *, handoff_refusal=False):
    """Return the checked summary and named bytes in memory. No task, signer or target executable."""
    candidate = runpy.run_path(str(ROOT / "qualification/prepare-clean-candidate.py"))
    runner = candidate["RUNNER"]
    encode, pin, require = runner["canonical_line"], runner["pin"], runner["require"]
    require(type(handoff_refusal) is bool)
    # Validate and copy the entire workload before invoking a DATA producer.
    rows = candidate["service_workload"](workload) if workload is not None else None
    limits = dict(recoveryDeadlineMs=500, journalOperationBudgetMs=1000, maximumUnresolvedAgeDays=1)

    def prepare(option, selected, limit):
        raw = encode(selected)
        status, line = _capture((sys.executable, "-I", "-S", "-B", "qualification/prepare-clean-candidate.py",
                                 "--selection-sha256", pin(raw)["sha256"], option), raw, limit)
        require(status == 0 and 0 < len(line) <= limit)
        result = candidate["decode"](line)
        require(encode(result) == line)
        return result

    scratch = Path("/simulated/new-task")
    task_host = partial(candidate["task_host_selection"], scratch)
    selection = example_selection(runner, task_host=task_host)
    request = example_request_selection(selection, encode, channel=True)
    if rows is not None:
        request["workload"] = dict(originals=rows)
        _select_example_workload(candidate, selection["bundleInput"], rows, limits)
    reference = request["channelInput"]
    request["channelInput"] = dict(fundingPlan=example_funding_plan(reference, encode),
                                   rpcCycle=example_poll_cycle(reference["rpcCycle"], encode),
                                   observerPages=example_observer_pages(selection, encode))
    templates = request["bundleInput"]
    request["bundleInput"] = example_scenario_input(templates, derive_purchase=True)
    scenario = request["bundleInput"]["scenario"]
    pair = prepare("--prepare-task-profiles", scenario, candidate["LIMIT"])
    require(set(pair) == {"runProfile", "providerProfile"})
    require(all(pair[name] == templates[name] for name in ("runProfile", "providerProfile")))
    blocks = example_payment_selection(scenario, reference, encode)
    cycle = json.loads(reference["rpcCycle"])
    observations = {key: cycle[key] for key in ("frontierMomentum", "frontierAccountBlock", "buyer")}
    selection_input = dict(version=1, scenario=scenario, funding=blocks["funding"], observations=observations)
    unsigned = prepare("--prepare-unsigned-block", selection_input, 16384)
    require(unsigned["authority"] == "NONE" and unsigned["originalUnsignedBlock"] == blocks["originalUnsignedBlock"])
    blocks["originalUnsignedBlock"] = unsigned["originalUnsignedBlock"]
    # Project from the block alone, then compare with the existing independent
    # fixture. Never fill the reference or the payment command from this result.
    original = encode(selection_input)
    returned = dict(version=1, unsignedBlockPin=pin(encode(unsigned)), accountBlock=blocks["accountBlock"])
    line = encode(returned)
    command = (sys.executable, "-I", "-S", "-B", "qualification/prepare-clean-candidate.py",
               "--plan-commit-pins", "--selection-sha256", pin(original)["sha256"],
               "--material-sha256", pin(line)["sha256"])
    status, planned = _capture(command, line + original, 4096)
    require(status == 0 and planned == encode(dict(
        version=1, status="COMMIT_PINS_PLANNED", authority="NONE", signatureValidation="NOT_PERFORMED",
        selectionSha256=pin(original)["sha256"], materialSha256=pin(line)["sha256"],
        candidatePins=blocks["expectedPins"])))
    payment = prepare("--prepare-original-payment", blocks, 131072)
    require(payment["authority"] == "NONE"
            and payment["signatureValidation"] == "NOT_PERFORMED"
            and payment["originalPayment"] == reference["originalPayment"])
    request["channelInput"]["originalPayment"] = payment["originalPayment"]
    # Derive the funding identity without sending the existing proof, grant
    # identity or expected query digest to the preparation command.
    commit = json.loads(reference["commitInput"])
    query = json.loads(commit["originalGrantQueryProfile"])["query"]
    lookup = dict(version=1, scenario=scenario, originalPayment=payment["originalPayment"],
                  expectedPins=commit["expectedPins"], requestId=query["requestId"])
    result = prepare("--prepare-grant-query", lookup, 16384)
    require(result["originalFunding"] == templates["originalFunding"]
            and result["request"]["canonicalBodyDigest"] == query["expectedQueryDigest"]
            and result["grant"]["grantId"] == query["proof"]["grantId"])
    request["bundleInput"]["originalFunding"] = result["originalFunding"]
    compact = example_purchase_request(request, blocks["accountBlock"])
    # Use the original unsigned selection again. The shorter route must
    # reproduce both the independent lookup line and the compact request.
    material = encode(dict(returned, expectedPins=commit["expectedPins"], requestId=query["requestId"]))
    cli = CANDIDATE_CLI
    pins = ("--selection-sha256", pin(original)["sha256"], "--material-sha256", pin(material)["sha256"])
    command = (*cli, "--prepare-purchase-lookup", *pins)
    status, line = _capture(command, material + original, 16384)
    require(status == 0 and line == encode(result))

    def example_proof(message, descriptor, reference_proof):
        # Retain only the two inert stand-ins. Rebuild every other proof field from the export.
        require(set(message) == {"messageBase64", "proofFields"})
        require(b64decode(message["messageBase64"], validate=True)
                == b"zenon-x402-service-credit-request-v1\0" + encode(descriptor)[:-1])
        proof = dict(**message["proofFields"], publicKey=reference_proof["publicKey"],
                     signature=reference_proof["signature"])
        require(encode(proof) == encode(reference_proof))
        return proof

    independent = compact["purchaseInput"]
    lookup_digest = pin(line)["sha256"]
    export = (*cli, "--prepare-lookup-message", *pins, "--lookup-sha256", lookup_digest)
    status, output = _capture(export, material + original, 16384)
    require(status == 0)
    lookup_message = candidate["decode"](output)
    require(output == encode(lookup_message))
    details = example_purchase_observations(independent, lookup_digest)
    fields = {key: lookup_message.pop(key) for key in ("messageBase64", "proofFields")}
    require(lookup_message == dict(version=1, authority="NONE", lookupSha256=lookup_digest,
                                   capabilityCommitment=result["grant"]["capabilityCommitment"]))
    details["proof"] = example_proof(fields, result["request"], details["proof"])
    observations = encode(details)
    command = (*cli, "--assemble-purchase-input", *pins, "--observations-sha256", pin(observations)["sha256"])
    status, purchase = _capture(command, observations + material + original, candidate["LIMIT"])
    require(status == 0 and purchase == encode(independent))
    request_input = encode(dict(compact, purchaseInput=json.loads(purchase)))
    require(request_input == encode(compact))
    projected = prepare("--plan-task-channel", compact, candidate["LIMIT"])
    require(projected["selectionSha256"] == pin(request_input)["sha256"])
    reference_input = encode(request)
    expanded = candidate["plan_service_requests"](io.BytesIO(reference_input), pin(reference_input)["sha256"], channel=True)
    require(encode(projected) == encode(dict(expanded, selectionSha256=pin(request_input)["sha256"])))
    require(projected["status"] == "TASK_CHANNEL_PLANNED" and projected["expectationsOnly"] is True)
    require(projected["requestPlan"] == selection["bundleInput"]["requestPlan"])
    require(projected["observerRequest"] == selection["observerInput"]["request"])
    # Derive the expected review from the explicit selection, independently
    # of the CLI capture. A real owner supplies the approved plan digest.
    raw = encode(example_planned_candidate(selection, request_input, projected, candidate))
    manifest, frames = candidate["prepare_candidate"](io.BytesIO(raw), pin(raw)["sha256"],
                                                       include_manifest=True, include_private=True,
                                                       task_scratch=scratch, require_channel=True)
    review = candidate["staging_report"](manifest, frames, pin(raw)["sha256"], complete=True)
    channel_line = encode(projected)
    # Reproduce the independent envelope from just the time selection and the inert response.
    reference_envelope = candidate["decode"](selection["observerInput"]["envelope"])
    timing = {key: reference_envelope[key] for key in ("issuedAt", "validUntil")}
    timing_line = encode(dict(version=1, **timing))
    export = (*cli, "--prepare-observer-message", "--channel-sha256", pin(channel_line)["sha256"],
              "--material-sha256", pin(timing_line)["sha256"])
    status, message = _capture(export, channel_line + timing_line + request_input, candidate["LIMIT"])
    require(status == 0)
    observer = candidate["decode"](message)
    require(message == encode(observer) and observer["fundingStartWindowMs"] == review["fundingStartWindowMs"])
    require(dict(observer["envelopeFields"], signature=reference_envelope["signature"]) == reference_envelope)
    response = dict(**timing, messageSha256=pin(message)["sha256"], signature=reference_envelope["signature"])
    # Rebuild the original batch pins independently and return the replay target last.
    export = (sys.executable, "-I", "-S", "-B", "qualification/prepare-clean-candidate.py",
              "--prepare-service-messages", "--channel-sha256", pin(channel_line)["sha256"], "--batch-size", "25")
    status, output = _capture(export, channel_line + request_input, candidate["LIMIT"])
    lines = output.splitlines(keepends=True)
    require(status == 0 and len(output) <= candidate["LIMIT"] and len(lines) == 4)
    headers = json.loads(selection["bundleInput"]["serviceAuthorizations"])
    batches = []
    for index, line in enumerate(lines):
        start = index * 25
        descriptors = projected["originalRequests"][start:start + 25]
        common = dict(version=1, authority="NONE", batchSize=25, channelSha256=pin(channel_line)["sha256"],
                      capabilityCommitment=result["grant"]["capabilityCommitment"])
        digest = pin(encode(dict(common, originalRequests=descriptors)))["sha256"]
        messages = candidate["decode"](line)["messages"]
        require(line == encode(dict(common, batchSha256=digest, messages=messages)))
        proofs = []
        for header, message, text in zip(headers[start:start + 25], messages, descriptors, strict=True):
            token = header.removeprefix("ServiceCredit ")
            inert = candidate["decode"](urlsafe_b64decode(token + "=" * (-len(token) % 4)))
            proofs.append(example_proof(message, json.loads(text), inert))
        batches.append(dict(batchSha256=digest, proofs=proofs[::-1]))
    material = encode(dict(
        version=4, serviceProofBatches=dict(batchSize=25, replies=batches[::-1]), observerResponse=response,
        profileLimits=limits,
        bootstrapMs=selection["bootstrapMs"], totalMs=selection["totalMs"], privatePins=selection["privatePins"]))

    assemble = partial(_check_channel_cli, candidate, raw, channel_line, material, request_input)
    assemble("--assemble-task-channel", manifest, review)
    summary, files = _inspect_candidate(candidate, manifest, frames, review, projected, len(batches),
                                        selection["privatePins"], reference=reference, measure=rows is not None)
    if handoff_refusal:
        return _refusal_example(candidate, raw, frames, assemble, summary, files)
    return summary, files


def _inspect_candidate(candidate, manifest, frames, review, projected, batch_count, private_pins, *,
                       reference=None, measure=True):
    """Read the v11 frames back. Only the built-in reference has an independent funding transcript."""
    runner = candidate["RUNNER"]
    encode, pin, require = candidate["encode"], candidate["pin"], candidate["require"]
    first = io.BytesIO(frames).readline()
    inputs = candidate["BUILDER"]["reviewed_staging_inputs"](
        io.BytesIO(frames), selection_sha256=pin(first)["sha256"], manifest_sha256=pin(manifest)["sha256"],
        runner=runner)
    plan = json.loads(manifest)
    pins = plan["fixturePins"]
    require(plan["version"] == 11 and len(pins) == 17 and plan["sourcePins"] == runner["source_pin_plan"](ROOT))
    writes = review["writes"]
    require(review["version"] == 2 and len(writes) == review["stagingFiles"] == 18)
    require(writes[0]["role"] == "manifest" and writes[-1]["role"] == "credential")
    require(review["stagingBytes"] == int(review["requiredBeforeStagingBytes"]) - int(review["requiredAfterStagingBytes"]))
    require(projected["taskProfilePins"] == {name: pins[name] for name in ("runProfile", "providerProfile")})
    require(all(pins[k] == value for k, value in private_pins.items()))
    receipt = runner["read_clean_receipt"](inputs["prepared"])
    data, buyer = runner["prepared_fixture_bytes"](inputs["profiles"], receipt, pins, plan["totalMs"],
                                                    inputs["observer_preparation"])
    commands, replies = runner["capture_buyer_transcript"](data, buyer["limits"])
    _, history = runner["recorded_history_plan"](data, commands)
    calls = runner["capture_buyer_commands"](commands)
    if reference is not None:
        for call, key in zip(calls[:2], ("prepareInput", "commitInput"), strict=True):
            require(encode(call["input"])[:-1].decode() == reference[key])
    originals = [call["input"] for call in calls if call["operation"] == "submitService"]
    replays = [call["input"] for call in calls if call["operation"] == "replayService"]
    require(len(originals) == 100 and encode(replays) == encode(originals[:1]))
    require(projected["originalRequests"] == [row["originalRequestJson"] for row in originals])
    observer = json.loads(data["observerPreparation"])
    observer_replies = [item["reply"] for item in observer["observations"]]
    final_poll = json.loads(data["rpcFixture"])["transcript"]["/"][-1]["result"]
    if reference is not None:
        require(encode(final_poll) == encode(json.loads(reference["rpcCycle"])["provider"]["polls"][-1]))
    require(encode(json.loads(observer_replies[-1])["accountBlock"]) == encode(final_poll))
    require(pin(encode(observer_replies)[:-1]) == projected["observerRepliesPin"])
    revisions = [item["expectedRevision"] for item in observer["observations"]]
    revisions.append(observer["attestation"]["observerRevision"])
    require(projected["observerRevision"] == revisions[-1])
    if reference is not None:
        require(revisions == [0, 3, 5])
    require((len(data), len(commands), len(replies), len(history)) == (14, 106, 105, 100))
    summary = dict(status="CLEAN_CANDIDATE_DATA_MATCHED", manifestVersion=plan["version"], textFiles=len(data),
                   placeholderPrivatePins=len(private_pins), plannedWrites=len(writes),
                   stagedFiles=0, host="SIMULATED", commands=len(commands),
                   replies=len(replies), originals=len(history), exactReplays=len(replays), observerRevisions=revisions,
                   serviceBatches=batch_count, signaturesVerified=0,
                   sourcePins=len(plan["sourcePins"]), installedPackagesChecked=0,
                   attestationVerification="NOT_ESTABLISHED", nativeExecutions=0, G1="OPEN")
    if measure:
        measured = dict(input=len(data["commands"]), output=len(data["runReplies"]),
                        longestLine=max(map(len, commands + replies)) - 1)
        require(measured == projected["buyerChannelBytes"])
        summary.update(buyerChannelBytes=measured, stagingBytes=review["stagingBytes"])
    files = _example_files(runner, manifest, pins, data, review)
    return summary, files


def check_candidate(workload=None, *, handoff_refusal=False):
    return build_example_fixtures(workload, handoff_refusal=handoff_refusal)[0]


def _check_rehearsed_limits(runner, options, policy, files, review):
    """Compare the files with the original selection, independently of the rebuilt manifest."""
    require, encode = runner["require"], runner["canonical_line"]

    def profile(role):
        return json.loads(files[runner["FILES"][role]])

    buyer = profile("runProfile")
    for owner in (buyer, profile("signerProfile")):
        require(encode(owner["spendingFile"]["filePolicy"]) == encode(policy))
    require(review["requiredAfterStagingBytes"] == str(runner["spending_required_bytes"](policy)))
    for record in (json.loads(files["manifest.private.json"]), review):
        require(record["bootstrapMs"] == options["bootstrap_ms"] and record["totalMs"] == options["total_ms"])

    timing = json.loads(options["selection"])["scenario"]["timing"]
    config = buyer["configuration"]
    require(config["fundingOptions"]["deadlineMs"] == timing["fundingDeadlineMs"]
            and config["serviceOptions"]["deadlineMs"] == timing["serviceDeadlineMs"])
    for client in (config["fundingOptions"]["fundingTransportOptions"], config["serviceOptions"]["transportOptions"]):
        require(client["requestDeadlineMs"] == timing["client"]["requestDeadlineMs"])
    ingress = profile("providerProfile")["transport"]["limits"]
    require(all(ingress[key] == value for key, value in timing["ingress"].items()))
    limits = options["profile_limits"]
    require(profile("recoveryProfile")["payerOptions"]["deadlineMs"] == limits["recoveryDeadlineMs"]
            and profile("providerJournalProfile")["operationBudgetMs"] == limits["journalOperationBudgetMs"])

    # Only the lookups after publication belong to the confirmation plan.
    plan = options["observations"]["provider"]["pollPlan"]
    rows = profile("rpcFixture")["transcript"]["/"]
    publication, = (i for i, row in enumerate(rows) if row["method"] == "ledger.publishRawTransaction")
    polls = rows[publication + 1:]
    require(polls and all(row["method"] == "ledger.getAccountBlockByHash" for row in polls))
    confirmed = polls[-1]["result"]
    require(encode(confirmed["confirmationDetail"]) == encode(plan["confirmationDetail"]))
    pending = dict(confirmed, confirmationDetail=None)
    for row, state in zip(polls[:-1], plan["beforeConfirmation"], strict=True):
        require(encode(row["result"]) == encode(None if state == "MISSING" else pending))


def rehearse_fresh(generator, options, public_key, mark_stage, *, handoff_refusal=False):
    """Use inert responses only. Never pass these inputs to an installed owner or export any frames."""
    candidate, runner = generator["CANDIDATE"], generator["RUNNER"]
    encode, pin, require = generator["encode"], generator["pin"], generator["require"]

    def digest(raw):
        return pin(raw)["sha256"]

    def placeholder(message):
        return {message: bytes(64)}

    # Only the simulated path supplies these digest callbacks. Each private
    # pair is checked unchanged, including its capability commitment.
    mark_stage("SOURCE_PLAN")
    source_pin = digest(encode(runner["source_pin_plan"](ROOT)))
    selection, selected_pin = options["selection"], options["selection_sha256"]
    purchase_bytes, pins = generator["_reviewed_purchase"](
        selection, selected_pin, options["request_id"], options["observations"],
        read_block=placeholder, read_lookup=lambda message: (public_key, placeholder(message)),
        review_unsigned=digest, review_block_return=digest, review_commit_plan=digest,
        review_lookup=lambda material, lookup: (digest(material), digest(lookup)),
        review_observations=digest, allow_position=True, mark_stage=mark_stage)
    purchase = candidate["decode"](candidate["assemble_purchase_input"](
        io.BytesIO(purchase_bytes), selected_pin, pins["material_sha256"], pins["observations_sha256"], mark_stage))

    mark_stage("SIMULATED_HOST")
    host = candidate["task_host_selection"](
        Path("/simulated/new-task"), node_path="/declared/node",
        reserved_bytes=options["reserved_bytes"], max_database_bytes=options["max_database_bytes"])
    policy = dict(expectedDevice="1", reservedBytes=options["reserved_bytes"],
                  maxDatabaseBytes=options["max_database_bytes"])
    required = runner["spending_required_bytes"](policy)
    receipt = candidate["_host_line"](host, pin(bytes(120)), policy, required, required + runner["PREFLIGHT_INPUT_CAP"])
    request = encode(dict(version=3, hostSelection=host.decode(), hostReceipt=receipt.decode(),
                          sourcePinsSha256=source_pin, workload=options["workload"], purchaseInput=purchase))
    plan = candidate["plan_service_requests"](io.BytesIO(request), digest(request), mark_stage, channel=True)
    channel = encode(plan)
    originals = candidate["service_workload"](options["workload"])
    templates = candidate["task_profile_templates"](purchase["scenario"])
    issued = options["issued_at"]
    if "start_range_ms" in options:
        _, timing, window = candidate["plan_observer_window"](templates, issued, options["start_range_ms"], mark_stage)
    else:
        _, timing, window = candidate["observer_window"](templates, issued, options["valid_until"], mark_stage)
    size = options["batch_size"]
    services, observer = candidate["prepare_channel_messages"](
        request, channel, service_plan_sha256=digest(channel), batch_size=size,
        issued_at=issued, valid_until=timing["validUntil"], mark_stage=mark_stage)

    def inert_groups(groups, line, _check_owner):
        replies = dict.fromkeys(generator["_originals"](groups), bytes(64))
        return replies, generator["_observer_response"](candidate["decode"](line), digest(line), bytes(64))

    batches, response = generator["_service_responses"](
        services, observer, generator["_base64url"](public_key), size, inert_groups, None)
    private = runner["synthetic_fixture_pins"](example_binary_parts())
    material = encode(dict(version=4, serviceProofBatches=batches, observerResponse=response,
                           profileLimits=options["profile_limits"], bootstrapMs=options["bootstrap_ms"],
                           totalMs=options["total_ms"], privatePins=private))
    raw, staging, manifest = candidate["assemble_task_channel"](
        io.BytesIO(channel + material + request), digest(channel), digest(material), mark_stage)
    rebuilt, frames = candidate["prepare_candidate"](io.BytesIO(raw), digest(raw), mark_stage,
                                                      include_manifest=True, include_private=True, require_channel=True)
    mark_stage("REHEARSAL_READBACK")
    require(manifest == rebuilt)
    review = candidate["staging_report"](rebuilt, frames, digest(raw), complete=True)
    require(staging == encode(review) and review["fundingStartWindowMs"] == window)
    for expected, text in zip(originals, plan["originalRequests"], strict=True):
        actual = candidate["decode"](text)
        require(all(actual[k] == v for k, v in expected.items()))
    summary, files = _inspect_candidate(candidate, manifest, frames, review, plan, len(services), private)
    _check_rehearsed_limits(runner, options, policy, files, review)
    del summary["observerRevisions"]
    summary.update(status="FRESH_REHEARSAL_DATA_MATCHED", authority="NONE", responsesCollected=0)
    if handoff_refusal:
        mark_stage("REHEARSAL_HANDOFF_REFUSAL")
        assemble = partial(_check_channel_cli, candidate, raw, channel, material, request)
        result, _ = _refusal_example(candidate, raw, frames, assemble, summary, files)
        return dict(result, status="FRESH_HANDOFF_REFUSAL_DATA_MATCHED", authority="NONE", responsesCollected=0)
    return summary


def _rehearsal_example(generator):
    # The older example uses a short opaque proof. Bind a full-width
    # public placeholder to both sides of this example only.
    line, selection = example_fresh_inputs(generator)
    public_key = bytes([249]) * 32
    commitment = generator["pin"](b"zenon-x402-service-credit-capability-key-v1\0" + public_key)["sha256"]
    selected = json.loads(selection)
    scenario = selected["scenario"]
    for party in (scenario["provider"], scenario["buyer"]["purchaseExpectation"]):
        party["selection"]["capabilityCommitment"] = "sha256:" + commitment
    return line, generator["encode"](selected), public_key


def check_fresh(args, stream, mark_stage, *, rehearse=False, handoff_refusal=False):
    generator = runpy.run_path(str(ROOT / "qualification/generate-clean-fixtures.py"))
    if args == ["--fresh-example"]:
        if rehearse:
            line, selection, public_key = _rehearsal_example(generator)
        else:
            line, selection = example_fresh_inputs(generator)
        inputs_sha256, selection_sha256 = (generator["pin"](raw)["sha256"] for raw in (line, selection))
        stream = io.BytesIO(line + selection)
    elif len(args) == 4 and args[0] == "--fresh-inputs-sha256" and args[2] == "--selection-sha256":
        inputs_sha256, selection_sha256 = args[1], args[3]
        if rehearse:
            mark_stage("PUBLIC_CAPABILITY")
            key = stream.readline(45)
            generator["require"](len(key) == 44 and key.endswith(b"\n"))
            public_key = generator["_public_bytes"](key[:-1].decode("ascii"), 32)
    else:
        raise ValueError()
    result = generator["read_fresh_inputs"](stream, inputs_sha256=inputs_sha256, selection_sha256=selection_sha256,
                                           mark_stage=mark_stage)
    if rehearse:
        summary = rehearse_fresh(generator, result, public_key, mark_stage, handoff_refusal=handoff_refusal)
        return dict(summary, example=args[0] == "--fresh-example")
    count = generator["CANDIDATE"]["REQUEST_COUNT"]
    return dict(status="FRESH_INPUTS_DATA_MATCHED", example=args[0] == "--fresh-example",
                originals=count, serviceBatches=(count + result["batch_size"] - 1) // result["batch_size"],
                host="SIMULATED", responsesCollected=0, installedPackagesChecked=0, stagedFiles=0,
                nativeExecutions=0, authority="NONE", G1="OPEN")


def run_example(args, stream, mark_stage=lambda _stage: None):
    if not args:
        return check()
    if args[0] in ("--rehearse-fresh", "--rehearse-fresh-refusal"):
        return check_fresh(args[1:], stream, mark_stage, rehearse=True,
                           handoff_refusal=args[0] == "--rehearse-fresh-refusal")
    if args[0] in ("--fresh-inputs-sha256", "--fresh-example"):
        return check_fresh(args, stream, mark_stage)
    if args[0] not in ("--candidate", "--handoff-refusal"):
        raise ValueError()
    refusal = args[0] == "--handoff-refusal"
    if len(args) == 1:
        return check_candidate(handoff_refusal=refusal)
    if len(args) != 3 or args[1] != "--workload-sha256":
        raise ValueError()
    runner = runpy.run_path(str(ROOT / "qualification/api-credit-linux-acceptance.py"))
    raw = stream.read(WORKLOAD_LIMIT + 1)
    runner["require"](0 < len(raw) <= WORKLOAD_LIMIT and runner["pin"](raw)["sha256"] == args[2])
    workload = json.loads(raw.decode("utf-8"), object_pairs_hook=runner["unique_json_members"],
                          parse_constant=runner["reject_json_constant"])
    runner["require"](type(workload) is dict)
    return check_candidate(workload, handoff_refusal=refusal)


if __name__ == "__main__":
    # The Python of macOS is older.
    if sys.version_info < (3, 10):
        sys.exit("This needs Python 3.10 or later, and here is " + sys.version.split()[0])
    stages = []
    try:
        print(json.dumps(run_example(sys.argv[1:], sys.stdin.buffer, stages.append)))
    except Exception:
        detail = " stage=" + stages[-1] if stages else ""
        print("CLEAN_PREPARATION_DATA_UNKNOWN" + detail, file=sys.stderr)
        sys.exit(1)
