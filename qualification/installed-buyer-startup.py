"""Opt-in hosted profile probes. Each invocation checks one installed CLI."""
import hashlib
import os
from pathlib import Path
import runpy
import stat
import sys
import time


HERE = Path(__file__).resolve().parent


def check_node(harness, node, expected, mark):
    # setup-node can select a runner-owned or a preinstalled toolchain.
    # Use the G1 format check without requiring runner ownership of Node.
    require = harness["require"]

    def identity(info):
        return (*harness["identity"](info), info.st_nlink, info.st_ctime_ns)

    def selected():
        for parent in reversed(node.parents):
            require(stat.S_ISDIR(parent.lstat().st_mode))
        info = node.lstat()
        require(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= 268435456 and os.access(node, os.X_OK))
        return info

    mark("RUNTIME_IDENTITY")
    info = selected()
    before = identity(info)
    digest = hashlib.sha256()
    with os.fdopen(os.open(node, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as binary:
        require(identity(os.fstat(binary.fileno())) == before)
        mark("RUNTIME_ELF")
        header = binary.read(64)
        harness["check_runtime_elf_header"](header, info.st_size)
        mark("RUNTIME_DIGEST")
        digest.update(header)
        remaining = info.st_size - len(header)
        while remaining:
            chunk = binary.read(min(remaining, 65536))
            require(chunk)
            digest.update(chunk)
            remaining -= len(chunk)
        require(not binary.read(1) and digest.hexdigest() == expected)
        mark("RUNTIME_IDENTITY")
        require(identity(os.fstat(binary.fileno())) == before)
    require(identity(selected()) == before)
    return before


def check_startup(harness, env, mark, *, provider=False):
    require = harness["require"]
    mark("HOST")
    role = "PROVIDER" if provider else "BUYER"
    require(sys.platform == "linux" and env.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and env.get("GITHUB_REF") == "refs/heads/main" and env.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
            and env.get(f"X402_{role}_STARTUP") == "true")

    def absolute(key):
        path = Path(env[key])
        require(path.anchor == "/" and ".." not in path.parts and str(path) == env[key])
        return path

    mark("RUNTIME_IDENTITY")
    node = absolute(f"{role}_NODE")
    require(node.name == "node")
    mark(role + "_SCRATCH")
    scratch = absolute(f"{role}_SCRATCH")
    require(scratch.parent == absolute("RUNNER_TEMP") and scratch.name.startswith(role.lower() + "-startup."))

    def directory(*, empty):
        mark(role + "_SCRATCH")
        info = harness["private_store_directory"](scratch)
        if empty:
            require(not any(scratch.iterdir()))
        return info.st_dev, info.st_ino

    def verify():
        harness["check_installed_packages"](HERE.parent, env["PINS"], False, mark)
        return check_node(harness, node, env["NODE_DIGEST"], mark)

    original = directory(empty=True)
    runtime = verify()
    require(directory(empty=True) == original)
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
    # The exchange leaves its own observations in this directory.
    require(directory(empty=False) == original)
    require(verify() == runtime)
    require(directory(empty=False) == original)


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
