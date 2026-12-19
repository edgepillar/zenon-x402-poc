"""Generate and read back one G1 fixture set inside an owner's managed task.

This is an in-process owner entry point. It has no default responses, signer,
review decisions, storage fallback or application launcher.
"""
import os
from pathlib import Path
import runpy
import time


if __name__ == "__main__":
    raise SystemExit("Load generate_clean_fixtures from the managed task owner.")


CANDIDATE = runpy.run_path(str(Path(__file__).resolve().with_name("prepare-clean-candidate.py")))
RUNNER = CANDIDATE["RUNNER"]
require, pin, decode = CANDIDATE["require"], CANDIDATE["pin"], CANDIDATE["decode"]


def generate_clean_fixtures(task, stream, *, selection_sha256, material_sha256, observations_sha256,
                            node_path, runtime_pin, source_pins_sha256, reserved_bytes, max_database_bytes,
                            workload, batch_size, issued_at, valid_until, profile_limits, bootstrap_ms, total_ms,
                            parts, review_channel, read_responses, review_staging, provision_layout=False,
                            mark_stage=lambda _stage: None):
    """Use the compact purchase stream, two independent reviews and retained synthetic responses.

    The three owner callbacks receive immutable bytes. The response reader sees
    only the two message exports. Any refusal escapes the task without retry.
    """
    mark_stage("FIXTURE_INPUTS")
    require(all(callable(port) for port in (review_channel, read_responses, review_staging)))
    require(type(batch_size) is int and 1 <= batch_size <= CANDIDATE["REQUEST_COUNT"])
    require(type(bootstrap_ms) is int and RUNNER["HISTORY_PAUSE_MS"] < bootstrap_ms <= 60000)
    require(type(profile_limits) is dict)
    profile_limits = dict(profile_limits)
    originals = CANDIDATE["service_workload"](workload)
    workload = dict(originals=originals) if "originals" in workload else dict(workload)
    require(type(runtime_pin) is dict)
    runtime_pin = dict(runtime_pin)
    mark_stage("PRIVATE_PINS")
    private_pins = RUNNER["synthetic_fixture_pins"](parts)
    purchase = decode(CANDIDATE["assemble_purchase_input"](
        stream, selection_sha256, material_sha256, observations_sha256, mark_stage))
    mark_stage("PROFILE_LIMITS")
    templates = CANDIDATE["task_profile_templates"](purchase["scenario"])
    buyer = decode(templates["runProfile"])
    CANDIDATE["clean_profile_plan"](buyer, originals, profile_limits)
    funding_ms = buyer["configuration"]["fundingOptions"]["deadlineMs"]
    minimum = funding_ms + RUNNER["BUYER_SERVICE_PAUSE_MS"] + RUNNER["HISTORY_PAUSE_MS"]
    require(type(total_ms) is int and minimum < total_ms <= 120000)
    _, _, window = CANDIDATE["observer_window"](templates, issued_at, valid_until, mark_stage)

    mark_stage("FIXTURE_TASK")
    root = task.scratch
    initial = RUNNER["private_store_directory"](root)

    def check_owner():
        mark_stage("FIXTURE_TASK")
        require(task.scratch == root and os.environ.get("SPV_TASK_SCRATCH", str(root)) == str(root))
        current = RUNNER["private_store_directory"](root)
        require((current.st_dev, current.st_ino) == (initial.st_dev, initial.st_ino))
        mark_stage("PRIVATE_PINS")
        require(RUNNER["synthetic_fixture_pins"](parts) == private_pins)
        mark_stage("FUNDING_WINDOW")
        require(time.time_ns() // 1_000_000 < int(window["closesBefore"]))

    check_owner()
    request, channel = CANDIDATE["plan_installed_channel"](
        task, node_path=node_path, runtime_pin=runtime_pin, source_pins_sha256=source_pins_sha256,
        reserved_bytes=reserved_bytes, max_database_bytes=max_database_bytes, workload=workload,
        purchase_input=purchase, provision_layout=provision_layout, mark_stage=mark_stage)
    check_owner()
    mark_stage("CHANNEL_REVIEW")
    channel_digest = review_channel(request, channel)
    require(type(channel_digest) is str and channel_digest == pin(channel)["sha256"])

    check_owner()
    services, observer = CANDIDATE["prepare_channel_messages"](
        request, channel, service_plan_sha256=channel_digest, batch_size=batch_size,
        issued_at=issued_at, valid_until=valid_until, mark_stage=mark_stage)
    check_owner()
    mark_stage("FIXTURE_RESPONSES")
    batches, response = read_responses(services, observer)
    require(type(batches) is dict and batches.get("batchSize") == batch_size)
    require(type(response) is dict and response.get("messageSha256") == pin(observer)["sha256"])

    check_owner()
    selection, staging = CANDIDATE["plan_installed_from_channel"](
        task, request, channel, service_plan_sha256=channel_digest, service_proof_batches=batches,
        observer_response=response, profile_limits=profile_limits, bootstrap_ms=bootstrap_ms, total_ms=total_ms,
        parts=parts, mark_stage=mark_stage)
    check_owner()
    mark_stage("STAGING_REVIEW")
    require(decode(staging)["fundingStartWindowMs"] == window)
    staging_digest = review_staging(selection, staging)
    require(type(staging_digest) is str and staging_digest == pin(staging)["sha256"])
    check_owner()
    return CANDIDATE["stage_and_check_installation"](
        task, selection, staging, staging_sha256=staging_digest, parts=parts, mark_stage=mark_stage)
