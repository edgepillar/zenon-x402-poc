"""Generate and read back one G1 fixture set inside an owner's managed task.

This is an in-process owner entry point. It has no default responses, signer,
review decisions, storage fallback or application launcher.
"""
import base64
import io
import os
from pathlib import Path
import re
import runpy
import time


if __name__ == "__main__":
    raise SystemExit("Load the selected fixture generator from the managed task owner.")


CANDIDATE = runpy.run_path(str(Path(__file__).resolve().with_name("prepare-clean-candidate.py")))
RUNNER = CANDIDATE["RUNNER"]
require, pin, decode = CANDIDATE["require"], CANDIDATE["pin"], CANDIDATE["decode"]
encode, LIMIT = CANDIDATE["encode"], CANDIDATE["LIMIT"]
check_fresh_task = CANDIDATE["check_fresh_task"]
CapacityError = CANDIDATE["CapacityError"]
LayoutCapacityError = CANDIDATE["LayoutCapacityError"]
_STAGED_CHECKS = {
    "preflight": RUNNER["prepare_candidate_preflight"],
    "offer-refusal": RUNNER["prepare_candidate_offer_refusal"],
}
_STORE_RESERVATIONS = {
    "payer-only": RUNNER["prepare_candidate_payer_setup"],
    "journal-setup": RUNNER["prepare_candidate_journal_setup"],
    "owner-stores": RUNNER["prepare_candidate_store_evidence"],
}
_UNSET = object()


def _base64url(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _public_bytes(value, size):
    require(type(value) is str and 0 < len(value) <= 2 * size)
    raw = base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)
    require(len(raw) == size and _base64url(raw) == value)
    return raw


def _lookup_key(proof, expected_commitment):
    """Reuse the lookup's declared public bytes only for the selected capability."""
    raw = _public_bytes(proof["publicKey"], 32)
    _public_bytes(proof["signature"], 64)
    commitment = pin(b"zenon-x402-service-credit-capability-key-v1\0" + raw)["sha256"]
    require(expected_commitment == "sha256:" + commitment)
    return proof["publicKey"]


def _signature_table(signatures, count):
    require(type(signatures) is dict and len(signatures) == count)
    signatures = signatures.copy()
    require(all(type(message) is bytes and type(value) is bytes and len(value) == 64
                for message, value in signatures.items()))
    return signatures


def _retained_signatures(signatures, expected):
    signatures = _signature_table(signatures, len(expected))
    require(signatures.keys() == expected)
    return signatures


def _review_observer(line, review):
    # The message covers the attestation. The complete export also binds
    # this task's channel, revision and funding window. Review it separately.
    digest = review(line)
    require(type(digest) is str and digest == pin(line)["sha256"])
    return digest


def _observer_response(exported, digest, signature):
    fields = exported["envelopeFields"]
    return dict(issuedAt=fields["issuedAt"], validUntil=fields["validUntil"],
                messageSha256=digest, signature=_base64url(signature))


def retained_message_reader(*, service_responses, observer_responses, review_observer):
    """Adapt raw synthetic responses to read_signatures for a freshly reviewed channel."""
    read, _ = _snapshot_messages(service_responses, observer_responses, review_observer)
    return read


def _snapshot_messages(service_responses, observer_responses, review_observer):
    """Keep the response values in the reader. Let fresh layout planning compare only the keys."""
    require(callable(review_observer))
    count = CANDIDATE["REQUEST_COUNT"]
    services = _signature_table(service_responses, count)
    observer = _signature_table(observer_responses, 1)
    require(services.keys().isdisjoint(observer))

    def read(messages, observer_line):
        require(len(messages) == count and services.keys() == set(messages))
        exported = decode(observer_line)
        message = base64.b64decode(exported["messageBase64"], validate=True)
        require(message in observer)
        digest = _review_observer(observer_line, review_observer)
        return services.copy(), _observer_response(exported, digest, observer[message])

    return read, (frozenset(services), next(iter(observer)))


def _retained_block_reader(block_responses):
    require(type(block_responses) is dict and len(block_responses) == 1)
    responses = block_responses.copy()
    return lambda _: responses


def prepare_fixture_funding(selection, *, selection_sha256, block_responses, review_unsigned,
                            review_block_return, mark_stage=lambda _stage: None):
    """Build the private block return and commit plan from one retained synthetic response."""
    mark_stage("FIXTURE_FUNDING")
    read_block = _retained_block_reader(block_responses)
    require(callable(review_block_return))
    _, unsigned, projection_pin = _review_unsigned(selection, selection_sha256, review_unsigned, mark_stage)
    return _collect_block(selection, selection_sha256, unsigned, projection_pin, read_block, review_block_return,
                          mark_stage)


def _review_unsigned(selection, selection_sha256, review_unsigned, mark_stage):
    require(type(selection) is bytes and 0 < len(selection) <= LIMIT)
    require(callable(review_unsigned))
    selected = CANDIDATE["read_selection"](io.BytesIO(selection), selection_sha256, mark_stage)
    mark_stage("UNSIGNED_BLOCK")
    projection = CANDIDATE["prepare_unsigned_block"](selected)
    projection_pin = pin(projection)
    mark_stage("UNSIGNED_REVIEW")
    approved = review_unsigned(projection)
    require(type(approved) is str and approved == projection_pin["sha256"])
    return selected, decode(projection)["originalUnsignedBlock"], projection_pin


def _collect_block(selection, selection_sha256, unsigned, projection_pin, read_block, review_block_return, mark_stage):
    mark_stage("BLOCK_RESPONSE")
    block_hash = bytes.fromhex(unsigned["hash"])
    response = _retained_signatures(read_block(block_hash), {block_hash})[block_hash]
    block = dict(unsigned, signature=base64.b64encode(response).decode("ascii"))
    returned = encode(dict(version=1, unsignedBlockPin=projection_pin, accountBlock=block))
    mark_stage("BLOCK_RETURN_REVIEW")
    digest = review_block_return(returned)
    require(type(digest) is str and digest == pin(returned)["sha256"])
    plan = CANDIDATE["plan_commit_pins"](io.BytesIO(returned + selection), selection_sha256, digest, mark_stage)
    return returned, plan


def _snapshot_observations(observations):
    CANDIDATE["check_purchase_observations"](observations)
    snapshot = encode(observations)
    require(len(snapshot) <= LIMIT)
    return decode(snapshot)


def _observation_plan(observations, allow_position, mark_stage):
    mark_stage("PURCHASE_OBSERVATIONS")
    bind_position = allow_position and type(observations) is dict and "inclusionPosition" in observations
    if bind_position:
        require("inclusion" not in observations)
        observations = observations.copy()
        position = observations.pop("inclusionPosition")
        require(type(position) is dict and set(position) == {"momentumHeight", "momentumHash"})
        observations["inclusion"] = position
    return _snapshot_observations(observations), bind_position


def check_lookup_ca(pem):
    # The grant query carries the entire ASCII PEM in an 8192-character
    # Base64 field. Count wrappers and line endings, not just the payload.
    require(type(pem) is str and 0 < len(pem) <= 8192 // 4 * 3 and pem.isascii())


def _check_observations(selected, unsigned, observed, bind_position, mark_stage):
    # Only the private snapshot may acquire the projected transaction hash.
    mark_stage("OBSERVER_PLAN")
    if bind_position:
        observed["inclusion"]["transactionHash"] = unsigned["hash"]
        require(len(encode(observed)) <= LIMIT)
    CANDIDATE["synthetic_observer_pages"](observed["observerPlan"], selected["scenario"], unsigned,
                                           observed["inclusion"], observed["provider"])
    CANDIDATE["check_provider_observations"](selected, unsigned, observed, mark_stage)
    # The original grant lookup must fit the buyer's service deadline.
    # The complete handoff still decodes and checks the returned query.
    mark_stage("LOOKUP_TRANSPORT")
    check_lookup_ca(selected["scenario"]["buyer"]["publicCaPem"])
    transport = observed["transport"]
    require(all(type(value) is int and value > 0 for value in transport.values()))
    deadline, grace = transport["requestDeadlineMs"], transport["closeGraceMs"]
    require(transport["handshakeDeadlineMs"] <= deadline and grace <= 30000
            and deadline + grace <= min(60000, selected["scenario"]["timing"]["serviceDeadlineMs"]))


def prepare_fixture_purchase(selection, block_return, *, selection_sha256, block_return_sha256,
                             commit_plan_sha256, request_id, observations, review_lookup, read_lookup,
                             mark_stage=lambda _stage: None):
    """Prepare the two private lines for either generator before opening a task."""
    mark_stage("PURCHASE_OBSERVATIONS")
    require(callable(review_lookup) and callable(read_lookup))
    observed = _snapshot_observations(observations)
    material, lookup = CANDIDATE["plan_fixture_lookup"](
        selection, block_return, selection_sha256=selection_sha256, block_return_sha256=block_return_sha256,
        commit_plan_sha256=commit_plan_sha256, request_id=request_id, mark_stage=mark_stage)
    # The reproduced commit plan matched every unsigned field to the
    # returned block. Keep the response itself out of the read projection.
    unsigned = dict(decode(material)["accountBlock"], signature="")
    _check_observations(decode(selection), unsigned, observed, False, mark_stage)
    return _collect_lookup(selection, selection_sha256, material, lookup, observed, review_lookup, read_lookup, mark_stage)


def _collect_lookup(selection, selection_sha256, material, lookup, observed, review_lookup, read_lookup, mark_stage):
    mark_stage("LOOKUP_REVIEW")
    approval = review_lookup(material, lookup)
    require(type(approval) is tuple and len(approval) == 2)
    material_digest, lookup_digest = approval
    require(type(material_digest) is str and material_digest == pin(material)["sha256"]
            and type(lookup_digest) is str and lookup_digest == pin(lookup)["sha256"])
    exported = decode(CANDIDATE["prepare_lookup_message"](
        io.BytesIO(material + selection), selection_sha256=selection_sha256, material_sha256=material_digest,
        lookup_sha256=lookup_digest, mark_stage=mark_stage))
    mark_stage("LOOKUP_RESPONSE")
    message = base64.b64decode(exported["messageBase64"], validate=True)
    response = read_lookup(message)
    require(type(response) is tuple and len(response) == 2)
    key, returned = response
    require(type(key) is bytes and len(key) == 32)
    signature = _retained_signatures(returned, {message})[message]
    proof = dict(exported["proofFields"], publicKey=_base64url(key), signature=_base64url(signature))
    mark_stage("LOOKUP_CAPABILITY")
    _lookup_key(proof, exported["capabilityCommitment"])
    mark_stage("PURCHASE_OBSERVATIONS")
    line = encode(dict(observed, version=1, lookupSha256=lookup_digest, proof=proof))
    require(len(line) <= LIMIT)
    return line, material


def prepare_fixture_messages(stream, *, selection_sha256, material_sha256, observations_sha256,
                             source_pins_sha256, reserved_bytes, max_database_bytes, workload, batch_size,
                             profile_limits, bootstrap_ms, total_ms, issued_at, valid_until=_UNSET,
                             start_range_ms=_UNSET, mark_stage=lambda _stage: None):
    """Return one private line for collecting synthetic responses before task acquisition."""
    CANDIDATE["check_source"](dict(sourcePinsSha256=source_pins_sha256), mark_stage)
    mark_stage("FIXTURE_INPUTS")
    _, originals, limits = _workload_inputs(workload, batch_size, profile_limits, bootstrap_ms)
    mark_stage("SPENDING_POLICY")
    policy = dict(expectedDevice="1", reservedBytes=reserved_bytes, maxDatabaseBytes=max_database_bytes)
    RUNNER["spending_required_bytes"](policy)
    purchase = decode(CANDIDATE["assemble_purchase_input"](
        stream, selection_sha256, material_sha256, observations_sha256, mark_stage))
    mark_stage("LOOKUP_CAPABILITY")
    commitment = purchase["scenario"]["provider"]["selection"]["capabilityCommitment"]
    _lookup_key(purchase["query"]["proof"], commitment)
    _, templates, until = _profile_window(purchase["scenario"], originals, limits, total_ms,
                                          issued_at, valid_until, mark_stage, start_range_ms=start_range_ms)
    grant, messages, observer = CANDIDATE["project_purchase_messages"](
        purchase, templates, originals, policy, source_pins_sha256, issued_at, until, mark_stage)
    mark_stage("FIXTURE_MESSAGES")
    keys = {row["messageBase64"] for row in messages}
    require(len(keys) == len(messages) == CANDIDATE["REQUEST_COUNT"] and observer["messageBase64"] not in keys)
    batches = [messages[i:i + batch_size] for i in range(0, len(messages), batch_size)]
    line = encode(dict(version=1, status="PURCHASE_MESSAGES_PLANNED", authority="NONE", nativeExecutions=0,
                       selectionSha256=selection_sha256, materialSha256=material_sha256,
                       observationsSha256=observations_sha256, sourcePinsSha256=source_pins_sha256,
                       predictedGrantId=grant, capabilityCommitment=commitment,
                       batchSize=batch_size, serviceBatches=batches, observer=observer))
    require(len(line) <= LIMIT)
    return line


def prepare_planned_clean_fixtures(purchase_bytes, *, messages_sha256, service_responses, observer_responses,
                                   review_observer, workload, batch_size, profile_limits, bootstrap_ms,
                                   mark_stage=lambda _stage: None, **options):
    """Bind both response tables to a reviewed message plan before acquiring a fresh task."""
    require(type(purchase_bytes) is bytes and 0 < len(purchase_bytes) <= 3 * LIMIT)
    require(type(messages_sha256) is str and re.fullmatch(r"[0-9a-f]{64}", messages_sha256))
    reader, keys = _snapshot_messages(service_responses, observer_responses, review_observer)
    workload, _, limits = _workload_inputs(workload, batch_size, profile_limits, bootstrap_ms)
    options.update(workload=workload, batch_size=batch_size, profile_limits=limits, bootstrap_ms=bootstrap_ms,
                   mark_stage=mark_stage)
    return _planned_stage(purchase_bytes, options, lambda _: messages_sha256, lambda *_: (reader, keys))


def _planned_stage(purchase_bytes, options, review_messages, responses, *, review_reference=None, review_refusal=None,
                   response_clock=None):
    """Project once. Match either retained or newly collected responses to that exact projection."""
    mark_stage = options["mark_stage"]
    with io.BytesIO(purchase_bytes) as stream:
        line = prepare_fixture_messages(stream, **options)
    mark_stage("MESSAGES_REVIEW")
    approved = review_messages(line)
    require(type(approved) is str and pin(line)["sha256"] == approved)
    plan = decode(line)
    batches = [tuple(base64.b64decode(item["messageBase64"], validate=True) for item in batch)
               for batch in plan["serviceBatches"]]
    message = base64.b64decode(plan["observer"]["messageBase64"], validate=True)
    reader, keys = responses(batches, message)
    mark_stage("PLANNED_SERVICES")
    require(keys[0] == frozenset(_originals(batches)))
    mark_stage("PLANNED_OBSERVER")
    require(keys[1] == message)
    options.pop("start_range_ms", None)
    options["valid_until"] = plan["observer"]["envelopeFields"]["validUntil"]

    def read_groups(groups, observer, check_owner):
        # Set equality alone would allow a different first request for replay and recovery.
        mark_stage("PLANNED_SERVICES")
        require(groups == batches)
        originals = _originals(groups)
        check_owner("FIXTURE_RESPONSES")
        return reader(originals, observer)

    pending = [(purchase_bytes, read_groups, keys)]

    def stage(task, *, node_path, runtime_pin, parts, review_channel, review_staging, prepare_stores=None,
              staged_check=None):
        require(bool(pending))
        raw, read, retained = pending.pop()
        with io.BytesIO(raw) as stream:
            return _generate_fixtures(
                task, stream, **options, node_path=node_path, runtime_pin=runtime_pin, parts=parts,
                review_channel=review_channel, review_staging=review_staging, provision_layout=True,
                prepare_stores=prepare_stores, staged_check=staged_check, response_clock=response_clock,
                read_groups=read, retained_keys=retained, review_before_read=None,
                review_reference=review_reference, review_refusal=review_refusal)

    return stage


def prepare_retained_clean_fixtures(selection, *, selection_sha256, request_id, observations,
                                    block_responses, lookup_public_key, lookup_responses,
                                    service_responses, observer_responses, review_unsigned, review_block_return,
                                    review_commit_plan, review_lookup, review_observations, review_observer,
                                    mark_stage=lambda _stage: None):
    """Review one synthetic purchase before acquiring a task. Return a single-use v11 staging call."""
    mark_stage("RETAINED_RESPONSES")
    require(all(callable(review) for review in (review_unsigned, review_block_return, review_commit_plan,
                                                review_lookup, review_observations, review_observer)))
    require(type(lookup_public_key) is bytes and len(lookup_public_key) == 32)
    lookup = _signature_table(lookup_responses, 1)
    reader, keys = _snapshot_messages(service_responses, observer_responses, review_observer)
    return _prepare_clean_stage(
        selection, selection_sha256, request_id, observations, read_block=_retained_block_reader(block_responses),
        read_lookup=lambda _: (lookup_public_key, lookup), read_groups=_all_at_once(reader), retained_keys=keys,
        review_unsigned=review_unsigned, review_block_return=review_block_return, review_commit_plan=review_commit_plan,
        review_lookup=review_lookup, review_observations=review_observations, review_before_read=None,
        mark_stage=mark_stage)


def prepare_clean_fixture_flow(selection, **options):
    """Collect synthetic responses at their reviewed messages, without a prior task or channel."""
    return _prepare_fixture_flow(selection, review_reference=None, review_refusal=None, response_clock=None, **options)


def _read_batches(groups, message, read_service_batch, read_observer, check_owner):
    # Copy and match each table before requesting another batch or the observer.
    require(all(message not in group for group in groups))
    services = {}
    for index, group in enumerate(groups, 1):
        check_owner(f"SERVICE_RESPONSES_{index:03d}")
        services.update(_retained_signatures(read_service_batch(group), set(group)))
    check_owner("OBSERVER_RESPONSE")
    return services, _retained_signatures(read_observer(message), {message})


def _prepare_fixture_flow(selection, *, selection_sha256, request_id, observations,
                          read_block, read_lookup, read_messages=None, read_service_batch=None, read_observer=None,
                          review_unsigned, review_block_return,
                          review_commit_plan, review_lookup, review_observations, review_observer,
                          review_reference, review_refusal, response_clock, mark_stage=lambda _stage: None):
    mark_stage("FIXTURE_READERS")
    require(all(callable(callback) for callback in (
        read_block, read_lookup, review_unsigned, review_block_return,
        review_commit_plan, review_lookup, review_observations, review_observer)))
    require((callable(read_messages) and read_service_batch is None and read_observer is None)
            or (read_messages is None and callable(read_service_batch) and callable(read_observer)))

    def read(groups, observer_line, check_owner):
        exported = decode(observer_line)
        message = base64.b64decode(exported["messageBase64"], validate=True)
        if read_messages is not None:
            originals = _originals(groups)
            check_owner("FIXTURE_RESPONSES")
            result = read_messages(originals, message)
            require(type(result) is tuple and len(result) == 2)
            services, observer = result
            observer = _retained_signatures(observer, {message})
        else:
            services, observer = _read_batches(groups, message, read_service_batch, read_observer, check_owner)
        return services, _observer_response(exported, pin(observer_line)["sha256"], observer[message])

    return _prepare_clean_stage(
        selection, selection_sha256, request_id, observations, read_block=read_block,
        read_lookup=read_lookup, read_groups=read, retained_keys=None, allow_position=True,
        review_unsigned=review_unsigned, review_block_return=review_block_return, review_commit_plan=review_commit_plan,
        review_lookup=review_lookup, review_observations=review_observations, review_before_read=review_observer,
        review_reference=review_reference, review_refusal=review_refusal, response_clock=response_clock,
        mark_stage=mark_stage)


def generate_fresh_clean_fixtures(task, selection, **options):
    """Check the host before collecting responses. Optionally return a one-use reservation after v11 staging."""
    return _generate_fresh_fixtures(task, selection, review_reference=None, review_refusal=None, **options)


def generate_fresh_handoff_refusal_fixtures(task, selection, *, review_reference, review_handoff_refusal, **options):
    """Review v11 in memory and stage only v12 in a separate fresh task."""
    require(callable(review_reference) and callable(review_handoff_refusal))
    return _generate_fresh_fixtures(task, selection, review_reference=review_reference,
                                    review_refusal=review_handoff_refusal, **options)


def _require_request_id(value):
    require(type(value) is str and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", value))


def read_fresh_inputs(stream, *, inputs_sha256, selection_sha256, mark_stage=lambda _stage: None):
    """Check two private inputs before acquiring a host. Return fresh generator arguments only."""
    options, _ = _fresh_inputs_and_cutoff(stream, inputs_sha256, selection_sha256, mark_stage)
    return options


def _fresh_inputs_and_cutoff(stream, inputs_sha256, selection_sha256, mark_stage):
    mark_stage("FRESH_INPUTS")
    require(type(inputs_sha256) is str and re.fullmatch(r"[0-9a-f]{64}", inputs_sha256))
    line = stream.readline(LIMIT + 1)
    require(0 < len(line) <= LIMIT and line.endswith(b"\n") and pin(line)["sha256"] == inputs_sha256)
    spec = decode(line.decode("utf-8"))
    require(type(spec) is dict and encode(spec) == line and type(spec.get("version")) is int
            and spec["version"] == 1)
    fields = {"version", "requestId", "observations", "workload", "batchSize", "profileLimits",
              "bootstrapMs", "totalMs", "issuedAt", "reservedBytes", "maxDatabaseBytes"}
    if "validUntil" in spec:
        require(set(spec) == fields | {"validUntil"})
        timing = dict(valid_until=spec["validUntil"])
    else:
        require(set(spec) == fields | {"firstStartMs", "lastStartMs"})
        timing = dict(start_range_ms=(spec["firstStartMs"], spec["lastStartMs"]))
    _require_request_id(spec["requestId"])
    workload, originals, limits = _workload_inputs(
        spec["workload"], spec["batchSize"], spec["profileLimits"], spec["bootstrapMs"])
    observed, bind_position = _observation_plan(spec["observations"], True, mark_stage)
    mark_stage("SELECTION")
    selection = stream.read(LIMIT + 1)
    selected = CANDIDATE["read_selection"](io.BytesIO(selection), selection_sha256, mark_stage)
    policy = dict(expectedDevice="1", reservedBytes=spec["reservedBytes"], maxDatabaseBytes=spec["maxDatabaseBytes"])
    mark_stage("SPENDING_POLICY")
    RUNNER["spending_required_bytes"](policy)
    window, templates, _ = _profile_window(
        selected["scenario"], originals, limits, spec["totalMs"], spec["issuedAt"],
        timing.get("valid_until", _UNSET), mark_stage, start_range_ms=timing.get("start_range_ms", _UNSET))
    # Exercise the decoders with simulated paths. Never export those paths,
    # the device, projection or derived inclusion in the owner's arguments.
    CANDIDATE["check_fresh_profiles"](templates, Path("/simulated/new-task"), policy, mark_stage)
    mark_stage("UNSIGNED_BLOCK")
    unsigned = decode(CANDIDATE["prepare_unsigned_block"](selected))["originalUnsignedBlock"]
    _check_observations(selected, unsigned, observed, bind_position, mark_stage)
    options = dict(selection=selection, selection_sha256=selection_sha256, request_id=spec["requestId"],
                   observations=spec["observations"], workload=workload, batch_size=spec["batchSize"],
                   profile_limits=limits, bootstrap_ms=spec["bootstrapMs"], total_ms=spec["totalMs"],
                   issued_at=spec["issuedAt"], reserved_bytes=spec["reservedBytes"],
                   max_database_bytes=spec["maxDatabaseBytes"], **timing)
    return options, int(window["closesBefore"])


class _ResponseClock:
    """Keep one history of observed whole milliseconds through collection and staging."""

    def __init__(self, closes):
        self.closes = closes
        self.last_ms = 0

    def _fits(self):
        try:
            now = time.time_ns()
        except (OSError, OverflowError):
            return False
        if type(now) is not int:
            return False
        ms = now // 1_000_000
        if not self.last_ms <= ms < self.closes:
            return False
        self.last_ms = ms
        return True

    def check(self, mark_stage, response_stage=None, check_binding=None):
        mark_stage("FUNDING_WINDOW")
        require(self._fits())
        if response_stage is not None:
            # A recorder can consume the last millisecond or lose the owner.
            # Leave no further callback between the final sample and the read.
            mark_stage(response_stage)
            if check_binding is not None:
                check_binding()
            if not self._fits():
                mark_stage("FUNDING_WINDOW")
                require(False)


def _guarded_reader(reader, name, check_pending, mark_stage):
    def read(message):
        check_pending(name)
        result = reader(message)
        check_pending()
        mark_stage(name)
        return result
    return read


def prepare_clean_from_fresh_inputs(stream, **options):
    """Collect the full synthetic purchase from two reviewed lines before opening a v11 task."""
    return _prepare_from_fresh_inputs(stream, review_reference=None, review_refusal=None, **options)


def prepare_handoff_refusal_from_fresh_inputs(stream, *, review_reference, review_handoff_refusal, **options):
    """Collect once for a separate v12 task. Bind both reviews before requesting any response."""
    require(callable(review_reference) and callable(review_handoff_refusal))
    return _prepare_from_fresh_inputs(stream, review_reference=review_reference,
                                      review_refusal=review_handoff_refusal, **options)


def _prepare_from_fresh_inputs(stream, *, inputs_sha256, selection_sha256, source_pins_sha256,
                               read_block, read_lookup, read_service_batch, read_observer,
                               review_unsigned, review_block_return, review_commit_plan, review_lookup,
                               review_observations, review_messages, review_observer,
                               review_reference, review_refusal, mark_stage=lambda _stage: None):
    mark_stage("FIXTURE_READERS")
    require(all(callable(callback) for callback in (
        read_block, read_lookup, read_service_batch, read_observer, review_unsigned, review_block_return,
        review_commit_plan, review_lookup, review_observations, review_messages, review_observer)))
    source = dict(sourcePinsSha256=source_pins_sha256)
    CANDIDATE["check_source"](source, mark_stage)
    options, closes = _fresh_inputs_and_cutoff(stream, inputs_sha256, selection_sha256, mark_stage)

    clock = _ResponseClock(closes)

    def check_window(response_stage=None):
        clock.check(mark_stage, response_stage)

    check_window()
    purchase, pins = _reviewed_purchase(
        options.pop("selection"), selection_sha256, options.pop("request_id"), options.pop("observations"),
        read_block=_guarded_reader(read_block, "BLOCK_RESPONSE", check_window, mark_stage),
        read_lookup=_guarded_reader(read_lookup, "LOOKUP_RESPONSE", check_window, mark_stage),
        review_unsigned=review_unsigned,
        review_block_return=review_block_return, review_commit_plan=review_commit_plan,
        review_lookup=review_lookup, review_observations=review_observations, allow_position=True,
        mark_stage=mark_stage)
    check_window()
    options.update(pins, source_pins_sha256=source_pins_sha256, mark_stage=mark_stage)

    def responses(batches, message):
        CANDIDATE["check_source"](source, mark_stage)
        services, observer = _read_batches(batches, message, read_service_batch, read_observer, check_window)
        # Review the full observer export only once the installed channel exists.
        return _snapshot_messages(services, observer, review_observer)

    stage = _planned_stage(purchase, options, review_messages, responses,
                           review_reference=review_reference, review_refusal=review_refusal, response_clock=clock)
    check_window()
    return stage


def _check_reservation_mode(staged_check, prepare_stores, mark_stage):
    if staged_check is not None and not (
            prepare_stores is None and type(staged_check) is str and staged_check in _STAGED_CHECKS):
        mark_stage("CHECK_SELECTION")
        require(False)


def _check_store_owner(task, prepare_stores, mark_stage, *, clean):
    if prepare_stores is None:
        return
    # The two setup commands stop before the provider can replace journal state.
    # Custom owner callbacks keep the full store requirements.
    if type(prepare_stores) is str:
        supported = (prepare_stores in _STORE_RESERVATIONS
                     and all(callable(getattr(task, key, None)) for key in ("write", "preserve", "run", "record"))
                     and callable(getattr(getattr(task, "store", None), "object", None)))
        needs_exchange = prepare_stores == "owner-stores"
    else:
        supported = callable(prepare_stores)
        needs_exchange = True
    if not clean or not supported or (needs_exchange and not callable(getattr(task, "exchange_registered", None))):
        mark_stage("STORE_OWNER")
        require(False)


def _generate_fresh_fixtures(task, selection, *, selection_sha256, request_id, observations,
                             node_path, runtime_pin, source_pins_sha256, reserved_bytes, max_database_bytes,
                             workload, batch_size, issued_at, valid_until=_UNSET, start_range_ms=_UNSET,
                             profile_limits, bootstrap_ms, total_ms,
                             parts, read_block, read_lookup, read_messages=None, read_service_batch=None,
                             read_observer=None, review_unsigned, review_block_return,
                             review_commit_plan, review_lookup, review_observations, review_channel,
                             review_observer, review_staging, review_reference, review_refusal,
                             mark_stage=lambda _stage: None, prepare_stores=None, staged_check=None):
    # This route collects the first two responses before entering the
    # staging helper. Reject an incompatible owner before either review.
    _check_reservation_mode(staged_check, prepare_stores, mark_stage)
    _check_store_owner(task, prepare_stores, mark_stage, clean=review_refusal is None)
    mark_stage("FIXTURE_INPUTS")
    require(callable(read_block) and callable(read_lookup))
    _require_request_id(request_id)
    require(type(selection) is bytes and 0 < len(selection) <= LIMIT)
    workload, originals, profile_limits, runtime_pin, private_pins = _fixture_inputs(
        workload, batch_size, profile_limits, bootstrap_ms, runtime_pin, parts,
        review_channel, review_staging, mark_stage)
    selected = CANDIDATE["read_selection"](io.BytesIO(selection), selection_sha256, mark_stage)
    host = dict(node_path=node_path, runtime_pin=runtime_pin, source_pins_sha256=source_pins_sha256,
                reserved_bytes=reserved_bytes, max_database_bytes=max_database_bytes)
    report, recheck = CANDIDATE["bind_fresh_task"](task, **host, mark_stage=mark_stage)
    window, templates, valid_until = _profile_window(
        selected["scenario"], originals, profile_limits, total_ms, issued_at, valid_until, mark_stage,
        start_range_ms=start_range_ms)
    profile_bytes = CANDIDATE["check_fresh_profiles"](templates, task.scratch, report["filePolicy"], mark_stage)
    minimum = (RUNNER["spending_required_bytes"](report["filePolicy"]) + profile_bytes
               + sum(row["bytes"] for row in private_pins.values()))
    closes = int(window["closesBefore"])

    def check_binding():
        _check_store_owner(task, prepare_stores, mark_stage, clean=review_refusal is None)

    clock = _ResponseClock(closes)

    def check_pending(response_stage=None):
        available = recheck()
        mark_stage("PURCHASE_CAPACITY")
        CANDIDATE["require_capacity"](minimum, available)
        mark_stage("PRIVATE_PINS")
        require(RUNNER["synthetic_fixture_pins"](parts) == private_pins)
        check_binding()
        clock.check(mark_stage, response_stage, check_binding)

    check_pending()
    stage = _prepare_fixture_flow(
        selection, selection_sha256=selection_sha256, request_id=request_id, observations=observations,
        read_block=_guarded_reader(read_block, "BLOCK_RESPONSE", check_pending, mark_stage),
        read_lookup=_guarded_reader(read_lookup, "LOOKUP_RESPONSE", check_pending, mark_stage),
        read_messages=read_messages, read_service_batch=read_service_batch, read_observer=read_observer,
        response_clock=clock,
        review_unsigned=review_unsigned, review_block_return=review_block_return,
        review_commit_plan=review_commit_plan, review_lookup=review_lookup, review_observations=review_observations,
        review_observer=review_observer, review_reference=review_reference, review_refusal=review_refusal,
        mark_stage=mark_stage)
    check_pending()
    # The normal fresh layout path checks the installation again and owns
    # the transition from empty scratch to registered directories.
    return stage(task, **host, workload=workload, batch_size=batch_size, issued_at=issued_at, valid_until=valid_until,
                 profile_limits=profile_limits, bootstrap_ms=bootstrap_ms, total_ms=total_ms, parts=parts,
                 review_channel=review_channel, review_staging=review_staging, provision_layout=True,
                 before_layout=check_pending, prepare_stores=prepare_stores, staged_check=staged_check)


def _reviewed_purchase(selection, selection_sha256, request_id, observations, *, read_block, read_lookup,
                       review_unsigned, review_block_return, review_commit_plan, review_lookup,
                       review_observations, mark_stage, allow_position=False):
    observed, bind_position = _observation_plan(observations, allow_position, mark_stage)
    mark_stage("FIXTURE_FUNDING")
    selected, unsigned, projection_pin = _review_unsigned(selection, selection_sha256, review_unsigned, mark_stage)
    _check_observations(selected, unsigned, observed, bind_position, mark_stage)
    returned, plan = _collect_block(selection, selection_sha256, unsigned, projection_pin, read_block,
                                    review_block_return, mark_stage)
    mark_stage("COMMIT_REVIEW")
    commit_digest = review_commit_plan(plan)
    require(type(commit_digest) is str and commit_digest == pin(plan)["sha256"])

    # This private snapshot already passed the provider and transport
    # checks before the block response. Reproduce the reviewed commit pins.
    material, lookup = CANDIDATE["plan_fixture_lookup"](
        selection, returned, selection_sha256=selection_sha256, block_return_sha256=pin(returned)["sha256"],
        commit_plan_sha256=commit_digest, request_id=request_id, mark_stage=mark_stage)
    line, material = _collect_lookup(selection, selection_sha256, material, lookup, observed,
                                     review_lookup, read_lookup, mark_stage)
    mark_stage("OBSERVATIONS_REVIEW")
    observations_digest = review_observations(line)
    require(type(observations_digest) is str and observations_digest == pin(line)["sha256"])
    return line + material + selection, dict(material_sha256=pin(material)["sha256"],
                                             observations_sha256=observations_digest)


def _prepare_clean_stage(selection, selection_sha256, request_id, observations, *, read_groups, retained_keys,
                         review_before_read, mark_stage, review_reference=None, review_refusal=None,
                         response_clock=None, **purchase):
    raw, pins = _reviewed_purchase(selection, selection_sha256, request_id, observations,
                                   mark_stage=mark_stage, **purchase)
    pending = [(raw, read_groups, retained_keys, review_before_read)]

    def stage(task, *, node_path, runtime_pin, source_pins_sha256, reserved_bytes, max_database_bytes,
              workload, batch_size, issued_at, valid_until, profile_limits, bootstrap_ms, total_ms,
              parts, review_channel, review_staging, provision_layout=False, before_layout=None, prepare_stores=None,
              staged_check=None):
        # Consume before entering task code, even if a later review refuses.
        require(bool(pending))
        raw, read_groups, retained_keys, review_before_read = pending.pop()
        with io.BytesIO(raw) as stream:
            return _generate_fixtures(
                task, stream, selection_sha256=selection_sha256, **pins, read_groups=read_groups,
                retained_keys=retained_keys, review_refusal=review_refusal, review_reference=review_reference,
                review_before_read=review_before_read,
                node_path=node_path, runtime_pin=runtime_pin, source_pins_sha256=source_pins_sha256,
                reserved_bytes=reserved_bytes, max_database_bytes=max_database_bytes, workload=workload,
                batch_size=batch_size, issued_at=issued_at, valid_until=valid_until, profile_limits=profile_limits,
                bootstrap_ms=bootstrap_ms, total_ms=total_ms, parts=parts, review_channel=review_channel,
                review_staging=review_staging, provision_layout=provision_layout, before_layout=before_layout,
                mark_stage=mark_stage, prepare_stores=prepare_stores, staged_check=staged_check,
                response_clock=response_clock)

    return stage


def _originals(groups):
    return tuple(message for group in groups for message in group)


def _all_at_once(read_signatures):
    """Keep the original two-argument reader for retained or combined responses."""
    if read_signatures is None:
        return None
    require(callable(read_signatures))

    def read(groups, observer, check_owner):
        originals = _originals(groups)
        check_owner("FIXTURE_RESPONSES")
        return read_signatures(originals, observer)

    return read


def _service_responses(services, observer, public_key, batch_size, read_groups, check_owner):
    """Rebuild full proof batches from the reviewed exports and a message-indexed table."""
    batches = [decode(line) for line in services]
    count = CANDIDATE["REQUEST_COUNT"]
    groups = []
    for batch, offset in zip(batches, range(0, count, batch_size), strict=True):
        require(type(batch["batchSize"]) is int and batch["batchSize"] == batch_size
                and len(batch["messages"]) == min(batch_size, count - offset))
        groups.append(tuple(base64.b64decode(item["messageBase64"], validate=True) for item in batch["messages"]))
    expected = set(_originals(groups))
    require(len(expected) == count)
    signatures, response = read_groups(groups, observer, check_owner)
    signatures = _retained_signatures(signatures, expected)

    replies = []
    for batch, group in zip(batches, groups, strict=True):
        proofs = [dict(item["proofFields"], publicKey=public_key, signature=_base64url(signatures[message]))
                  for item, message in zip(batch["messages"], group, strict=True)]
        replies.append(dict(batchSha256=batch["batchSha256"], proofs=proofs))
    return dict(batchSize=batch_size, replies=replies), response


def generate_clean_fixtures(task, stream, *, read_signatures=None, **options):
    """Prepare the positive v11 candidate with channel and staging reviews."""
    return _generate_fixtures(task, stream, review_refusal=None, review_reference=None,
                              read_groups=_all_at_once(read_signatures), retained_keys=None,
                              review_before_read=None, response_clock=None, **options)


def generate_handoff_refusal_fixtures(task, stream, *, review_handoff_refusal, read_signatures=None, **options):
    """Prepare v12 in a separate task. Review the canonical selector bytes without a trailing LF."""
    require(callable(review_handoff_refusal))
    return _generate_fixtures(task, stream, review_refusal=review_handoff_refusal, retained_keys=None,
                              read_groups=_all_at_once(read_signatures),
                              review_before_read=None, review_reference=None, response_clock=None, **options)


def _workload_inputs(workload, batch_size, profile_limits, bootstrap_ms):
    require(type(batch_size) is int and 1 <= batch_size <= CANDIDATE["REQUEST_COUNT"])
    require(type(bootstrap_ms) is int and RUNNER["HISTORY_PAUSE_MS"] < bootstrap_ms <= 60000)
    require(type(profile_limits) is dict)
    profile_limits = dict(profile_limits)
    originals = CANDIDATE["service_workload"](workload)
    workload = dict(originals=originals) if "originals" in workload else dict(workload)
    return workload, originals, profile_limits


def _fixture_inputs(workload, batch_size, profile_limits, bootstrap_ms, runtime_pin, parts,
                    review_channel, review_staging, mark_stage):
    require(callable(review_channel) and callable(review_staging))
    workload, originals, profile_limits = _workload_inputs(workload, batch_size, profile_limits, bootstrap_ms)
    require(type(runtime_pin) is dict)
    runtime_pin = dict(runtime_pin)
    mark_stage("PRIVATE_PINS")
    return workload, originals, profile_limits, runtime_pin, RUNNER["synthetic_fixture_pins"](parts)


def _profile_window(scenario, originals, profile_limits, total_ms, issued_at, valid_until, mark_stage,
                    *, start_range_ms=_UNSET):
    mark_stage("PROFILE_LIMITS")
    templates = CANDIDATE["task_profile_templates"](scenario)
    # The stopped recovery reader admits a smaller timeout than the provider.
    require(scenario["timing"]["busyTimeoutMs"] <= 5000)
    buyer = decode(templates["runProfile"])
    CANDIDATE["clean_profile_plan"](buyer, originals, profile_limits)
    funding_ms = buyer["configuration"]["fundingOptions"]["deadlineMs"]
    minimum = funding_ms + RUNNER["BUYER_SERVICE_PAUSE_MS"] + RUNNER["MIN_BEFORE_HISTORY_MS"]
    require(type(total_ms) is int and minimum <= total_ms <= 120000)
    if start_range_ms is _UNSET:
        _, timing, window = CANDIDATE["observer_window"](templates, issued_at, valid_until, mark_stage)
    else:
        mark_stage("OBSERVER_RANGE")
        require(valid_until is _UNSET)
        _, timing, window = CANDIDATE["plan_observer_window"](templates, issued_at, start_range_ms, mark_stage)
    return window, templates, timing["validUntil"]


def _channel_space(root, request, channel, private_bytes):
    """Count only bytes already fixed by this purchase and the two bound profiles."""
    host = decode(decode(request)["hostReceipt"])
    budget, _ = CANDIDATE["task_roots"](root)
    spending = dict(allowedRoot=str(budget), filePolicy=host["filePolicy"])
    plan = decode(channel)
    minimum = CANDIDATE["channel_required_bytes"](spending["filePolicy"], plan, plan["taskProfilePins"], private_bytes)
    CANDIDATE["require_capacity"](minimum, int(host["availableBytes"]))
    return spending, minimum


def _store_handoff(task, layout, plan, spending, prepare_stores, mark_stage):
    require(plan["version"] == 2 and plan["manifestVersion"] == RUNNER["MANIFEST_VERSION"])
    return _checked_handoff(task, layout, plan, spending, prepare_stores, mark_stage, stores=True)


def _checked_handoff(task, layout, plan, spending, prepare, mark_stage, *, stores):
    """Bind one deferred reservation to the reviewed task. Never launch the command."""
    prefix = "STORE_" if stores else "CHECK_"
    root = layout[0][0]
    required = int(plan["requiredAfterStagingBytes"])
    opens = int(plan["fundingStartWindowMs"]["opensAt"])
    closes = int(plan["fundingStartWindowMs"]["closesBefore"])
    builtin = stores and type(prepare) is str
    pending = [prepare]

    def check_binding(selection):
        if stores:
            _check_store_owner(task, selection, mark_stage, clean=True)
        CANDIDATE["task_layout"](task, root, layout)

    def check_owner(selection, *, reserving):
        mark_stage(prefix + "OWNER")
        check_binding(selection)
        mark_stage(prefix + "SPACE_READ")
        available = RUNNER["spending_available_bytes"](spending)
        mark_stage(prefix + "CAPACITY")
        CANDIDATE["require_capacity"](required, available)
        mark_stage(prefix + "OWNER")
        check_binding(selection)
        mark_stage(prefix + "WINDOW")
        require(opens <= time.time_ns() // 1_000_000 < closes)
        if reserving:
            # The stage recorder can also consume time. Leave no callback
            # between the last binding and clock checks and the reservation.
            mark_stage(prefix + "RESERVATION")
            check_binding(selection)
            require(opens <= time.time_ns() // 1_000_000 < closes)

    def reserve(**options):
        require(bool(pending))
        selection = pending.pop()
        reserve_files = _STORE_RESERVATIONS[selection] if builtin else selection
        # Staging may precede the start window. Never reuse the old observations.
        report = CANDIDATE["check_reviewed_files"](task, layout, plan, mark_stage)
        mark_stage(prefix + "DEVICE")
        require(report["spendingFixtureDeviceObservation"] == "MATCH")
        mark_stage(prefix + "CAPACITY")
        CANDIDATE["require_capacity"](required, int(report["spendingAvailableFreeBytes"]))
        require(report["spendingCapacityFitsAtCheck"] is True)
        mark_stage(prefix + "WINDOW")
        require(report["fundingWindowFitsAtCheck"] is True)
        check_owner(selection, reserving=True)
        result = reserve_files(task, manifest_sha256=plan["manifestPin"]["sha256"], **options)
        check_owner(selection, reserving=False)
        return result

    if stores and not builtin:
        return lambda: reserve()
    return lambda *, python: reserve(python=python)


def _generate_fixtures(task, stream, *, selection_sha256, material_sha256, observations_sha256,
                       node_path, runtime_pin, source_pins_sha256, reserved_bytes, max_database_bytes,
                       workload, batch_size, issued_at, valid_until, profile_limits, bootstrap_ms, total_ms,
                       parts, review_channel, review_staging, review_refusal, read_responses=None, read_groups,
                       retained_keys, review_before_read, review_reference, provision_layout=False, before_layout=None,
                       mark_stage=lambda _stage: None, prepare_stores=None, staged_check=None, response_clock=None):
    """Use the compact purchase stream, independent reviews and synthetic responses.

    Select exactly one reader. read_responses receives service batch lines,
    read_groups receives the grouped messages and the task check.
    Both receive the observer line. Any refusal escapes the task without retry.
    A staged_check of "preflight" or "offer-refusal" adds a single-use
    reserve(*, python) to the result and excludes a store reservation.
    For a fresh v11 layout, prepare_stores can select "payer-only",
    "journal-setup" or "owner-stores" for a separate reserve(*, python).
    No returned reservation starts the selected command.
    """
    mark_stage("FIXTURE_INPUTS")
    _check_reservation_mode(staged_check, prepare_stores, mark_stage)
    clean_layout = review_refusal is None and provision_layout is True
    _check_store_owner(task, prepare_stores, mark_stage, clean=clean_layout)
    require((read_responses is None and callable(read_groups))
            or (read_groups is None and callable(read_responses)))
    workload, originals, profile_limits, runtime_pin, private_pins = _fixture_inputs(
        workload, batch_size, profile_limits, bootstrap_ms, runtime_pin, parts,
        review_channel, review_staging, mark_stage)
    purchase = decode(CANDIDATE["assemble_purchase_input"](
        stream, selection_sha256, material_sha256, observations_sha256, mark_stage))
    if read_groups is not None:
        mark_stage("LOOKUP_CAPABILITY")
        public_key = _lookup_key(purchase["query"]["proof"],
                                 purchase["scenario"]["provider"]["selection"]["capabilityCommitment"])
    window, _, _ = _profile_window(purchase["scenario"], originals, profile_limits, total_ms,
                                   issued_at, valid_until, mark_stage)
    closes_before_ms = int(window["closesBefore"])
    layout_messages = None
    if provision_layout is True and retained_keys is not None:
        services, observer = retained_keys
        layout_messages = dict(services=services, observer=observer, issuedAt=issued_at, validUntil=valid_until)

    mark_stage("FIXTURE_TASK")
    root = task.scratch
    initial = RUNNER["private_store_directory"](root)
    layout = None
    required_bytes = None

    def check_binding():
        _check_store_owner(task, prepare_stores, mark_stage, clean=clean_layout)

    if response_clock is None:
        response_clock = _ResponseClock(closes_before_ms)
    require(type(response_clock) is _ResponseClock and response_clock.closes == closes_before_ms)

    def check_owner(response_stage=None):
        check_binding()
        mark_stage("FIXTURE_TASK")
        require(task.scratch == root and os.environ.get("SPV_TASK_SCRATCH", str(root)) == str(root))
        current = RUNNER["private_store_directory"](root)
        require((current.st_dev, current.st_ino) == (initial.st_dev, initial.st_ino))
        if layout is not None:
            CANDIDATE["task_layout"](task, root, layout)
        mark_stage("PRIVATE_PINS")
        require(RUNNER["synthetic_fixture_pins"](parts) == private_pins)
        if required_bytes is not None:
            mark_stage("FIXTURE_SPACE_READ")
            available = RUNNER["spending_available_bytes"](spending)
            mark_stage("FIXTURE_CAPACITY")
            CANDIDATE["require_capacity"](required_bytes, available)
        response_clock.check(mark_stage, response_stage, check_binding)

    check_owner()
    private_bytes = sum(row["bytes"] for row in private_pins.values())
    request, channel, layout = CANDIDATE["plan_installed_channel"](
        task, node_path=node_path, runtime_pin=runtime_pin, source_pins_sha256=source_pins_sha256,
        reserved_bytes=reserved_bytes, max_database_bytes=max_database_bytes, workload=workload,
        purchase_input=purchase, provision_layout=provision_layout, mark_stage=mark_stage, include_layout=True,
        layout_closes_before_ms=closes_before_ms if provision_layout else None, layout_messages=layout_messages,
        before_layout=before_layout, layout_private_bytes=private_bytes if provision_layout else 0)
    mark_stage("CHANNEL_CAPACITY")
    spending, required_bytes = _channel_space(root, request, channel, private_bytes)
    check_owner()
    mark_stage("CHANNEL_REVIEW")
    channel_digest = review_channel(request, channel)
    require(type(channel_digest) is str and channel_digest == pin(channel)["sha256"])

    check_owner()
    services, observer = CANDIDATE["prepare_channel_messages"](
        request, channel, service_plan_sha256=channel_digest, batch_size=batch_size,
        issued_at=issued_at, valid_until=valid_until, mark_stage=mark_stage)
    check_owner()
    if review_before_read is not None:
        mark_stage("OBSERVER_REVIEW")
        _review_observer(observer, review_before_read)
        check_owner()
    if read_groups is None:
        check_owner("FIXTURE_RESPONSES")
        batches, response = read_responses(services, observer)
    else:
        mark_stage("FIXTURE_RESPONSES")
        batches, response = _service_responses(services, observer, public_key, batch_size, read_groups, check_owner)
    require(type(batches) is dict and batches.get("batchSize") == batch_size)
    require(type(response) is dict and response.get("messageSha256") == pin(observer)["sha256"])

    reviewed_pin = None

    def checked_reference(manifest):
        nonlocal reviewed_pin
        check_owner()
        mark_stage("HANDOFF_REFERENCE_REVIEW")
        require(reviewed_pin is None)
        reviewed_pin = pin(manifest)
        digest = review_reference(manifest)
        check_owner()
        mark_stage("HANDOFF_REFERENCE_REVIEW")
        return digest

    check_owner()
    selection, staging = CANDIDATE["plan_installed_from_channel"](
        task, request, channel, service_plan_sha256=channel_digest, service_proof_batches=batches,
        observer_response=response, profile_limits=profile_limits, bootstrap_ms=bootstrap_ms, total_ms=total_ms,
        parts=parts, refusal=review_refusal is not None, mark_stage=mark_stage,
        review_reference=checked_reference if review_reference is not None else None)
    mark_stage("STAGING_REVIEW")
    plan = decode(staging)
    # The manifest and all 17 inputs are now known, including the larger
    # manifest in the separate handoff refusal flow.
    total = int(plan["requiredBeforeStagingBytes"])
    require(total >= required_bytes)
    required_bytes = total
    check_owner()
    mark_stage("STAGING_REVIEW")
    if review_reference is not None:
        mark_stage("HANDOFF_REFERENCE_REVIEW")
        require(reviewed_pin is not None and encode(plan.get("referenceManifestPin")) == encode(reviewed_pin))
        mark_stage("STAGING_REVIEW")
    require(plan["fundingStartWindowMs"] == window)
    staging_digest = review_staging(selection, staging)
    require(type(staging_digest) is str and staging_digest == pin(staging)["sha256"])
    check_owner()
    if review_refusal is not None:
        mark_stage("HANDOFF_REVIEW")
        selector_digest = review_refusal(encode(plan["handoffRefusal"])[:-1])
        check_owner()
        staged = CANDIDATE["stage_and_check_handoff_refusal"](
            task, selection, staging, staging_sha256=staging_digest, handoff_refusal_sha256=selector_digest,
            parts=parts, mark_stage=mark_stage, expected_layout=layout)
    else:
        staged = CANDIDATE["stage_and_check_installation"](
            task, selection, staging, staging_sha256=staging_digest, parts=parts, mark_stage=mark_stage,
            expected_layout=layout)
    if staged_check is not None:
        return (*staged, _checked_handoff(task, layout, plan, spending, _STAGED_CHECKS[staged_check],
                                         mark_stage, stores=False))
    if prepare_stores is None:
        return staged
    _check_store_owner(task, prepare_stores, mark_stage, clean=clean_layout)
    return (*staged, _store_handoff(task, layout, plan, spending, prepare_stores, mark_stage))
