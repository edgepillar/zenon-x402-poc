let quiet;

/**
 * The SDK writes lines about its connections, its proofs of work and each block that it sends to the standard output. That belongs to the
 * program: it can be the protocol of an MCP server. The SDK can turn them off, but has no public name for it. Its warnings stay. A
 * bundler that puts everything into one file hides the SDK from this, and then the lines stay as well.
 */
export const keepSdkQuiet = () => quiet ??= (async () => {
  try {
    const { Logger } = await import(new URL('utilities/logger.js', import.meta.resolve('znn-typescript-sdk')));
    Logger.setLogLevel('WARNING');
  } catch { /* These lines do no harm to most programs. */ }
})();
