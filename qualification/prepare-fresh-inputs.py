"""Prepare private, unsigned G1 inputs without acquiring a task or collecting responses."""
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


def read_document(stream, digest):
    require(re.fullmatch(r"[0-9a-f]{64}", digest))
    raw = stream.read(DOCUMENT_LIMIT + 1)
    require(0 < len(raw) <= DOCUMENT_LIMIT and pin(raw)["sha256"] == digest)
    document = json.loads(raw.decode("utf-8"), object_pairs_hook=RUNNER["unique_json_members"],
                          parse_constant=RUNNER["reject_json_constant"], parse_float=RUNNER["reject_json_constant"])
    require(type(document) is dict and set(document) == {"options", "selection"})
    return document["options"], document["selection"]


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


def main(args, stream, output):
    stage = "ARGUMENTS"

    def mark_stage(name):
        nonlocal stage
        stage = name

    try:
        template = args == ["--template"]
        require(template or (len(args) == 2 and args[0] in ("--document-sha256", "--schedule-sha256")))
        mark_stage("PRIVATE_OUTPUT")
        require(not output.isatty())
        if template:
            mark_stage("TEMPLATE")
            example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
            line, selection = example["example_fresh_inputs"](GENERATOR)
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
        GENERATOR["read_fresh_inputs"](io.BytesIO(pair), inputs_sha256=pin(line)["sha256"],
                                      selection_sha256=pin(selection)["sha256"], mark_stage=mark_stage)
        mark_stage("PRIVATE_OUTPUT")
        if template:
            document = dict(options=json.loads(line), selection=json.loads(selection))
            payload = (json.dumps(document, sort_keys=True, indent=2, ensure_ascii=False, allow_nan=False)
                       + "\n").encode()
            require(len(payload) <= DOCUMENT_LIMIT)
        else:
            payload = pair
        require(output.write(payload) == len(payload))
        output.flush()
        return 0
    except Exception:
        print("FRESH_INPUT_PREPARATION_UNKNOWN stage=" + stage, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:], sys.stdin.buffer, sys.stdout.buffer))
