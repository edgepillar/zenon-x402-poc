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
    return encode(document["options"]), encode(document["selection"])


def main(args, stream, output):
    stage = "ARGUMENTS"

    def mark_stage(name):
        nonlocal stage
        stage = name

    try:
        template = args == ["--template"]
        require(template or (len(args) == 2 and args[0] == "--document-sha256"))
        mark_stage("PRIVATE_OUTPUT")
        require(not output.isatty())
        if template:
            mark_stage("TEMPLATE")
            example = runpy.run_path(str(HERE / "check-clean-preparation.py"))
            line, selection = example["example_fresh_inputs"](GENERATOR)
        else:
            mark_stage("DOCUMENT")
            line, selection = read_document(stream, args[1])

        # Reuse the owner's complete input check. These internal digests bind
        # the projection only. The owner still reviews and pins both outputs.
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
