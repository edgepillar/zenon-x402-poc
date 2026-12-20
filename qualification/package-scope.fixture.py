"""Synthetic bytes for the two memory-only Linux installation fixtures."""


# Explicit declarations independent of the format checker. In particular the
# hashes package uses CommonJS at the root and ESM under its esm/ directory.
MODULE_SCOPES = {
    "node_modules/" + directory + "/package.json"
    for directory in ("@noble/ed25519", "@noble/hashes/esm", "@open-rpc/client-js", "@scure/base/lib/esm",
                      "@scure/bip39/esm", "uuid", "znn-typescript-sdk", "zod")
}


def package_bytes(name, size):
    if not name.endswith("/package.json"):
        return bytes(size)
    raw = b'{"type":"module"}' if name in MODULE_SCOPES else b'{}'
    return raw.ljust(size)
