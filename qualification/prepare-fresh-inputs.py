"""Prepare unsigned G1 inputs. Only the in-process owner API accepts a task or response readers."""
import base64
import io
import json
from pathlib import Path
import re
import runpy
import sys


HERE = Path(__file__).resolve().parent
GENERATOR = runpy.run_path(str(HERE / "generate-clean-fixtures.py"))
RUNNER = GENERATOR["RUNNER"]
require, pin, encode = GENERATOR["require"], GENERATOR["pin"], GENERATOR["encode"]
DOCUMENT_LIMIT = 2 * GENERATOR["LIMIT"]
RUN_LIMITS = ("reservedBytes", "maxDatabaseBytes", "bootstrapMs", "totalMs")
BUYER_LIMITS = ("fundingDeadlineMs", "serviceDeadlineMs")
PROFILE_LIMITS = ("recoveryDeadlineMs", "journalOperationBudgetMs")
INGRESS_LIMITS = ("requestResponseDeadlineMs", "idleSocketDeadlineMs", "closeGraceMs")


def read_pinned_json(stream, digest, limit):
    require(re.fullmatch(r"[0-9a-f]{64}", digest))
    raw = stream.read(limit + 1)
    require(0 < len(raw) <= limit and pin(raw)["sha256"] == digest)
    return json.loads(raw.decode("utf-8"), object_pairs_hook=RUNNER["unique_json_members"],
                      parse_constant=RUNNER["reject_json_constant"], parse_float=RUNNER["reject_json_constant"])


def read_document(stream, digest):
    document = read_pinned_json(stream, digest, DOCUMENT_LIMIT)
    require(type(document) is dict and set(document) == {"options", "selection"})
    return document["options"], document["selection"]


def check_public_limits(limits):
    """Refuse partial overrides and impossible budgets before building an example."""
    require(type(limits) is dict and set(limits) == set(RUN_LIMITS + BUYER_LIMITS + PROFILE_LIMITS))
    RUNNER["spending_required_bytes"](limits)
    for name in BUYER_LIMITS + PROFILE_LIMITS:
        require(type(limits[name]) is int and 1 <= limits[name] <= 60000)
    bootstrap, total = limits["bootstrapMs"], limits["totalMs"]
    require(type(bootstrap) is int and RUNNER["HISTORY_PAUSE_MS"] < bootstrap <= 60000)
    minimum = limits["fundingDeadlineMs"] + RUNNER["BUYER_SERVICE_PAUSE_MS"] + RUNNER["MIN_BEFORE_HISTORY_MS"]
    require(type(total) is int and minimum <= total <= 120000)


def check_confirmation(plan):
    # The provider decoder checks capacity and the full wait against the offer
    # and all four deadlines after the buyer and ingress profiles are built.
    require(type(plan) is dict and set(plan) == {"beforeConfirmation", "requestDeadlineMs", *INGRESS_LIMITS})
    polls = plan["beforeConfirmation"]
    require(type(polls) is list and all(state in ("MISSING", "PENDING") for state in polls))
    for name in ("requestDeadlineMs", *INGRESS_LIMITS):
        require(type(plan[name]) is int and 1 <= plan[name] <= 60000)


def read_public_inputs(stream, digest):
    inputs = read_pinned_json(stream, digest, 128 * 1024)
    require(type(inputs) is dict and type(inputs.get("version")) is int and inputs["version"] in (1, 2, 3, 4))
    fields = {
        "version", "payerAddress", "payerPublicKey", "capabilityPublicKey", "observerPublicKey",
        "publicCaPem", "firstStartMs", "lastStartMs"}
    if inputs["version"] >= 2:
        fields.add("ports")
    if inputs["version"] >= 3:
        fields.update(("workload", "batchSize"))
    if inputs["version"] == 4:
        fields.add("limits")
        if "confirmation" in inputs:
            fields.add("confirmation")
            check_confirmation(inputs["confirmation"])
    require(set(inputs) == fields)
    if "limits" in inputs:
        check_public_limits(inputs["limits"])
    candidate = GENERATOR["CANDIDATE"]
    if "ports" in inputs:
        candidate["scenario_ports"](inputs["ports"])
    if "workload" in inputs:
        # Reject invalid selections before starting even the example producer.
        require(type(inputs["batchSize"]) is int and 1 <= inputs["batchSize"] <= candidate["REQUEST_COUNT"])
        candidate["service_workload"](inputs["workload"])
    for name in ("capabilityPublicKey", "observerPublicKey"):
        GENERATOR["_public_bytes"](inputs[name], 32)
    require(type(inputs["payerAddress"]) is str and len(inputs["payerAddress"]) == 40)
    require(type(inputs["payerPublicKey"]) is str and len(inputs["payerPublicKey"]) == 44)
    require(all(type(inputs[name]) is int for name in ("firstStartMs", "lastStartMs")))
    # Restrict the template to one public PEM block. TLS checks belong to the peers.
    pem = inputs["publicCaPem"]
    GENERATOR["check_lookup_ca"](pem)
    match = re.fullmatch(r"-----BEGIN CERTIFICATE-----\n([A-Za-z0-9+/=\n]+)\n-----END CERTIFICATE-----\n", pem)
    require(match and all(1 <= len(line) <= 64 for line in match[1].split("\n")))
    content = match[1].replace("\n", "")
    require(base64.b64encode(base64.b64decode(content, validate=True)).decode() == content)
    return inputs


def apply_public_inputs(options, selected, inputs):
    """Populate a new example only. Never replace values in an owner's existing purchase."""
    scenario = selected["scenario"]
    buyer, provider = scenario["buyer"], scenario["provider"]
    expectation = buyer["purchaseExpectation"]
    address = inputs["payerAddress"]
    record = GENERATOR["decode"](provider["authorityRecord"])
    record["publicKey"] = inputs["observerPublicKey"]
    authority = encode(record)[:-1].decode()
    requirement = provider["terms"]["requirement"]
    public = dict(address=address, publicKey=inputs["payerPublicKey"], authorityRecord=authority,
                  capabilityPublicKey=inputs["capabilityPublicKey"], toAddress=requirement["payTo"],
                  tokenStandard=requirement["asset"])
    if "ports" in inputs:
        require(provider["offer"] == expectation["offer"])
        public.update(resourceId=provider["offer"]["resourceId"], httpsPort=inputs["ports"]["https"])
    result = GENERATOR["decode"](GENERATOR["CANDIDATE"]["node_line"](
        ("qualification/prepare-clean-purchase.mjs", "--public-identities"), encode(public), 512))
    if "ports" in inputs:
        # Both sides must commit to the new funding URL before deriving any purchase bytes.
        scenario["ports"] = dict(inputs["ports"])
        binding = result.pop("resourceBinding")
        for party in (provider, expectation):
            party["offer"]["resourceBinding"] = binding
    if "workload" in inputs:
        options.update(workload=inputs["workload"], batchSize=inputs["batchSize"])
    if "limits" in inputs:
        # The issue second and both ends of the start window depend on the
        # selected funding deadline. Apply it before scheduling the observer.
        limits = inputs["limits"]
        options.update({key: limits[key] for key in RUN_LIMITS})
        options["profileLimits"].update({key: limits[key] for key in PROFILE_LIMITS})
        scenario["timing"].update({key: limits[key] for key in BUYER_LIMITS})
    if "confirmation" in inputs:
        plan = inputs["confirmation"]
        options["observations"]["provider"]["pollPlan"]["beforeConfirmation"] = plan["beforeConfirmation"]
        scenario["timing"]["client"]["requestDeadlineMs"] = plan["requestDeadlineMs"]
        scenario["timing"]["ingress"].update({key: plan[key] for key in INGRESS_LIMITS})
    require(set(result) == {"capabilityCommitment", "recordDigest"})
    buyer.update(expectedAddress=address, expectedPublicKey=inputs["payerPublicKey"], publicCaPem=inputs["publicCaPem"])
    buyer["policy"]["accountId"] = address
    provider["authorityRecord"] = authority
    expectation["authorityProfile"]["recordDigest"] = result["recordDigest"]
    for selection in (provider["selection"], expectation["selection"]):
        selection.update(holderId=address, capabilityCommitment=result["capabilityCommitment"])
    # Momentum producers are independent of the selected payer.
    observed = selected["observations"]
    observed["frontierAccountBlock"]["address"] = address
    observed["buyer"]["accountInfo"]["address"] = address
    options["observations"]["provider"]["accountInfo"]["address"] = address
    del options["issuedAt"]
    options.update(firstStartMs=inputs["firstStartMs"], lastStartMs=inputs["lastStartMs"])
    options["issuedAt"] = scheduled_issue_time(options, scenario)


def scheduled_issue_time(options, scenario):
    """Select a synthetic issue second without shortening either requested bound."""
    require(type(options) is dict and "issuedAt" not in options and "validUntil" not in options)
    first, last = options["firstStartMs"], options["lastStartMs"]
    require(type(first) is int and type(last) is int and 0 <= first <= last <= 2**53 - 1)
    _, _, provider, timing, *_ = GENERATOR["CANDIDATE"]["scenario_fields"](scenario)
    authority = GENERATOR["decode"](provider["authorityRecord"])
    validity = authority["maximumValiditySeconds"]
    age = authority["maximumInitialAgeSeconds"]
    skew = authority["maximumFutureSkewSeconds"]
    require(all(type(limit) is int and 0 <= limit <= 2**53 - 1 for limit in (age, skew, validity))
            and validity > 0)

    # The budget must finish strictly before expiry, but the last allowed
    # age second is inclusive. Use future skew only if one of these limits
    # makes issuance in the first check's own second impossible.
    end_second = (last + timing["fundingDeadlineMs"]) // 1000
    issued = max(first // 1000, end_second + 1 - validity, end_second - age)
    require(issued <= first // 1000 + skew)
    return issued


def _template_pair(inputs, mark_stage):
    mark_stage("TEMPLATE")
    example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
    line, selection = example["example_fresh_inputs"](GENERATOR)
    if inputs is not None:
        mark_stage("PUBLIC_TEMPLATE")
        options, selected = json.loads(line), json.loads(selection)
        apply_public_inputs(options, selected, inputs)
        line, selection = encode(options), encode(selected)
    return line, selection, example


def generate_public_clean_fixtures(task, stream, *, public_sha256, inputs_sha256, selection_sha256,
                                   node_path, runtime_pin, source_pins_sha256, parts,
                                   read_block, read_capability_batch, read_observer,
                                   review_unsigned, review_block_return, review_commit_plan, review_lookup,
                                   review_observations, review_channel, review_observer, review_staging,
                                   mark_stage=lambda _stage: None, prepare_stores=None, staged_check=None):
    """Rebuild both reviewed lines from one public input and stage v11 on the checked host."""
    # Refuse incompatible reservations even before consuming the public stream.
    # The generator repeats these checks across the owner and response boundaries.
    GENERATOR["_check_reservation_mode"](staged_check, prepare_stores, mark_stage)
    GENERATOR["_check_store_owner"](task, prepare_stores, mark_stage, clean=True)
    mark_stage("FIXTURE_READERS")
    require(callable(read_capability_batch))
    mark_stage("PUBLIC_INPUTS")
    inputs = read_public_inputs(stream, public_sha256)
    capability = GENERATOR["_public_bytes"](inputs["capabilityPublicKey"], 32)
    line, selection, _ = _template_pair(inputs, mark_stage)
    options = GENERATOR["read_fresh_inputs"](
        io.BytesIO(line + selection), inputs_sha256=inputs_sha256,
        selection_sha256=selection_sha256, mark_stage=mark_stage)

    # The same reviewed identity owns the lookup and all service requests.
    # Readers supply message-indexed responses only, never a replacement key.
    def read_lookup(message):
        return capability, read_capability_batch((message,))

    return GENERATOR["generate_fresh_clean_fixtures"](
        task, **options, node_path=node_path, runtime_pin=runtime_pin,
        source_pins_sha256=source_pins_sha256, parts=parts,
        read_block=read_block, read_lookup=read_lookup, read_service_batch=read_capability_batch,
        read_observer=read_observer, review_unsigned=review_unsigned, review_block_return=review_block_return,
        review_commit_plan=review_commit_plan, review_lookup=review_lookup, review_observations=review_observations,
        review_channel=review_channel, review_observer=review_observer, review_staging=review_staging,
        prepare_stores=prepare_stores, staged_check=staged_check, mark_stage=mark_stage)


def main(args, stream, output):
    stage = "ARGUMENTS"

    def mark_stage(name):
        nonlocal stage
        stage = name

    try:
        refusal = len(args) == 2 and args[0] == "--rehearse-public-refusal-sha256"
        rehearse = refusal or (len(args) == 2 and args[0] == "--rehearse-public-sha256")
        public_template = rehearse or (len(args) == 2 and args[0] == "--public-template-sha256")
        template = args == ["--template"] or public_template
        require(template or (len(args) == 2 and args[0] in ("--document-sha256", "--schedule-sha256")))
        mark_stage("PRIVATE_OUTPUT")
        require(not output.isatty())
        if template:
            inputs = None
            if public_template:
                mark_stage("PUBLIC_INPUTS")
                inputs = read_public_inputs(stream, args[1])
            line, selection, example = _template_pair(inputs, mark_stage)
        else:
            mark_stage("DOCUMENT")
            options, selected = read_document(stream, args[1])
            if args[0] == "--schedule-sha256":
                mark_stage("OBSERVER_SCHEDULE")
                options["issuedAt"] = scheduled_issue_time(options, selected["scenario"])
            line, selection = encode(options), encode(selected)

        # The owner's full check derives expiry and verifies the whole range,
        # including purchase lifetime and the service pause. These internal
        # digests bind only the projection. Both outputs still need review.
        pair = line + selection
        checked = GENERATOR["read_fresh_inputs"](
            io.BytesIO(pair), inputs_sha256=pin(line)["sha256"],
            selection_sha256=pin(selection)["sha256"], mark_stage=mark_stage)
        payload = pair
        if rehearse:
            # Rehearse the exact pair that will be returned. No placeholder
            # responses, staging frames or private pins belong in this output.
            public_key = GENERATOR["_public_bytes"](inputs["capabilityPublicKey"], 32)
            summary = example["rehearse_fresh"](GENERATOR, checked, public_key, mark_stage, handoff_refusal=refusal)
            report = json.dumps(dict(summary, example=False))
        elif template:
            mark_stage("DOCUMENT")
            document = dict(options=json.loads(line), selection=json.loads(selection))
            payload = (json.dumps(document, sort_keys=True, indent=2, ensure_ascii=False, allow_nan=False)
                       + "\n").encode()
            require(len(payload) <= DOCUMENT_LIMIT)
        mark_stage("PRIVATE_OUTPUT")
        require(output.write(payload) == len(payload))
        output.flush()
        if rehearse:
            print(report, file=sys.stderr, flush=True)
        return 0
    except Exception:
        print("FRESH_INPUT_PREPARATION_UNKNOWN stage=" + stage, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:], sys.stdin.buffer, sys.stdout.buffer))
