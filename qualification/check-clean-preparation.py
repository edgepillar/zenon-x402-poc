"""Compare the offline clean preparation CLI with the Python history reader."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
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


def node_line(args, payload, limit):
    env = {name: os.environ[name] for name in ("PATH", "LANG") if name in os.environ}
    with subprocess.Popen((*NODE, *args), cwd=ROOT, env=env, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as child:
        child.stdin.write(payload)
        child.stdin.close()
        raw = child.stdout.read(limit + 1)
    if (child.returncode or not 0 < len(raw) <= limit or not raw.endswith(b"\n")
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


if __name__ == "__main__":
    try:
        print(json.dumps(check()))
    except Exception:
        print("CLEAN_PREPARATION_DATA_UNKNOWN", file=sys.stderr)
        sys.exit(1)
