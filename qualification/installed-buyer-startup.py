"""Opt-in hosted profile probes. Each invocation checks one installed CLI."""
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


def check_startup(harness, env, mark, *, provider=False):
    require = harness["require"]
    mark("HOST")
    role = "PROVIDER" if provider else "BUYER"
    require(sys.platform == "linux" and env.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and env.get("GITHUB_REF") == "refs/heads/main" and env.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
            and env.get(f"X402_{role}_STARTUP") == "true")
    node = Path(env[f"{role}_NODE"])
    scratch = Path(env[f"{role}_SCRATCH"])
    require(scratch.is_absolute() and scratch.parent == Path(env["RUNNER_TEMP"])
            and scratch.name.startswith(role.lower() + "-startup."))
    harness["private_store_directory"](scratch)
    require(not any(scratch.iterdir()))

    def verify():
        harness["check_installed_packages"](HERE.parent, env["PINS"], False, mark)
        mark("RUNTIME")
        check_node(node, env["NODE_DIGEST"])

    verify()
    mark(role + "_PROFILE")
    # Empty credential and command pipes cannot substitute for the
    # role-specific diagnostic after decoding this invalid public profile.
    phase = "provider-package-startup" if provider else "package-startup"
    result = harness["exchange"](
        node, HERE.parent, scratch, phase, b"{}", b"", [], [],
        10000, time.monotonic() + 60, harness["acceptance_child_environment"](node, scratch))
    require(result["childObservedLive"] is False and result["commandFramesProvided"] == 0)
    if provider:
        require(result["status"] == "PROVIDER_PROFILE_DECODE_FAILURE_MATCHED"
                and result["providerStatus"] == "HELD" and result["childExit"] == 4 and result["tlsBytesProvided"] == 0)
    else:
        require(result["status"] == "PUBLIC_PROFILE_REFUSAL_PROCESS_PASS"
                and result["childExit"] == 1 and result["credentialBytesProvided"] == 0)
    verify()


def main():
    stage = "ARGUMENTS"

    def mark(value):
        nonlocal stage
        stage = value

    provider = sys.argv[1:] == ["--provider"]
    role = "PROVIDER" if provider else "BUYER"
    try:
        if len(sys.argv) != 1 and not provider:
            raise ValueError
        check_startup(runpy.run_path(str(HERE / "api-credit-linux-acceptance.py")), os.environ, mark, provider=provider)
    except Exception:
        print(f"{role}_PACKAGE_STARTUP_UNKNOWN stage={stage}", file=sys.stderr)
        return 1
    print("PROVIDER_PACKAGE_STARTUP_DECODE_FAILURE_MATCHED" if provider else "BUYER_PACKAGE_STARTUP_PROFILE_REFUSAL_MATCHED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
