"""Opt-in hosted probe of the installed buyer CLI, stopping at profile decoding."""
import hashlib
import os
from pathlib import Path
import runpy
import stat
import sys
import time


HERE = Path(__file__).resolve().parent


def check_node(node, expected):
    # setup-node can select a runner-owned or a preinstalled toolchain.
    # Bind the bytes to the executable measured before npm ci.
    info = node.lstat()
    if not (node.is_absolute() and node.name == "node" and stat.S_ISREG(info.st_mode)
            and 0 < info.st_size <= 268435456 and os.access(node, os.X_OK)):
        raise ValueError
    digest = hashlib.sha256()
    with node.open("rb") as binary:
        remaining = info.st_size
        while remaining:
            chunk = binary.read(min(remaining, 65536))
            if not chunk:
                raise ValueError
            digest.update(chunk)
            remaining -= len(chunk)
        if binary.read(1) or digest.hexdigest() != expected:
            raise ValueError


def check_startup(harness, env, mark):
    require = harness["require"]
    mark("HOST")
    require(sys.platform == "linux" and env.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and env.get("GITHUB_REF") == "refs/heads/main" and env.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
            and env.get("X402_BUYER_STARTUP") == "true")
    node = Path(env["BUYER_NODE"])
    scratch = Path(env["BUYER_SCRATCH"])
    require(scratch.is_absolute() and scratch.parent == Path(env["RUNNER_TEMP"])
            and scratch.name.startswith("buyer-startup."))
    harness["private_store_directory"](scratch)
    require(not any(scratch.iterdir()))

    def verify():
        harness["check_installed_packages"](HERE.parent, env["PINS"], False, mark)
        mark("RUNTIME")
        check_node(node, env["NODE_DIGEST"])

    verify()
    mark("BUYER_PROFILE")
    # The two-byte profile is invalid by construction. Empty key and
    # command pipes cannot substitute for the decoder's specific refusal.
    result = harness["exchange"](
        node, HERE.parent, scratch, "package-startup", b"{}", b"", [], [],
        10000, time.monotonic() + 60, harness["acceptance_child_environment"](node, scratch))
    require(result["status"] == "PUBLIC_PROFILE_REFUSAL_PROCESS_PASS"
            and result["childObservedLive"] is False and result["childExit"] == 1
            and result["credentialBytesProvided"] == result["commandFramesProvided"] == 0)
    verify()


def main():
    stage = "ARGUMENTS"

    def mark(value):
        nonlocal stage
        stage = value

    try:
        if len(sys.argv) != 1:
            raise ValueError
        check_startup(runpy.run_path(str(HERE / "api-credit-linux-acceptance.py")), os.environ, mark)
    except Exception:
        print(f"BUYER_PACKAGE_STARTUP_UNKNOWN stage={stage}", file=sys.stderr)
        return 1
    print("BUYER_PACKAGE_STARTUP_PROFILE_REFUSAL_MATCHED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
