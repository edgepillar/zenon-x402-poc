import { globalAgent } from 'node:https';

/**
 * Process-wide ownership for the znn-typescript-sdk singleton.
 *
 * The SDK keeps its connection and chain configuration in shared mutable
 * process state. Every live caller must therefore use the exported singleton
 * below for the complete configure/connect/RPC/cleanup lifecycle. A timed-out
 * SDK request cannot be cancelled reliably, so a timeout permanently poisons
 * this runtime rather than allowing a late continuation to overlap a new
 * owner.
 */

// Dynamic Plasma counts its prices in thousandths. They never fall below one, and rise by ten percent at most.
const LOWEST_PRICE = 1_000, MARGIN = 1.25, DIFFICULTY_OF_PLASMA = 1_500;

export const LIVE_RUNTIME_ERROR_CODES = Object.freeze({
  POISONED: 'live_runtime_poisoned_restart_required',
  READ_TIMEOUT: 'live_rpc_read_timeout',
  PUBLICATION_TIMEOUT: 'live_rpc_publication_timeout',
});

/** True if a question got no answer at all. It can get one a moment later. */
export const isWithoutAnswer = ({ code }) => code === LIVE_RUNTIME_ERROR_CODES.READ_TIMEOUT;

export const LIVE_RPC_OUTCOMES = Object.freeze({
  READ_UNAVAILABLE: 'OPERATION_UNAVAILABLE',
  SUBMISSION_OUTCOME_UNKNOWN: 'SUBMISSION_OUTCOME_UNKNOWN',
});

const MAX_TIMER_MS = 2_147_483_647;

export class LiveRuntimeError extends Error {
  constructor(message, { code, outcome, operation, cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'LiveRuntimeError';
    this.code = code;
    if (outcome !== undefined) this.outcome = outcome;
    if (operation !== undefined) this.operation = operation;
  }
}

function poisonedError(cause) {
  return new LiveRuntimeError(LIVE_RUNTIME_ERROR_CODES.POISONED, {
    code: LIVE_RUNTIME_ERROR_CODES.POISONED,
    cause,
  });
}

function assertOwnerName(owner) {
  if (typeof owner !== 'string' || owner.length === 0 || owner.length > 128) {
    throw new TypeError('live SDK owner must be a non-empty string of at most 128 characters');
  }
}

function assertTimeoutOptions({ category, operation, timeoutMs, execute, teardown }) {
  if (category !== 'read' && category !== 'publication') {
    throw new TypeError('RPC deadline category must be read or publication');
  }
  if (typeof operation !== 'string' || operation.length === 0 || operation.length > 128) {
    throw new TypeError('RPC operation must be a non-empty string of at most 128 characters');
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMER_MS) {
    throw new TypeError('RPC timeoutMs must be a positive timer-safe integer');
  }
  if (typeof execute !== 'function') throw new TypeError('RPC execute must be a function');
  if (teardown !== undefined && typeof teardown !== 'function') {
    throw new TypeError('RPC teardown must be a function when provided');
  }
}

function timeoutError(category, operation, cause) {
  if (category === 'publication') {
    return new LiveRuntimeError('Zenon transaction submission outcome is unknown', {
      code: LIVE_RUNTIME_ERROR_CODES.PUBLICATION_TIMEOUT,
      outcome: LIVE_RPC_OUTCOMES.SUBMISSION_OUTCOME_UNKNOWN,
      operation,
    });
  }

  return new LiveRuntimeError('Zenon RPC observation is unavailable', {
    code: LIVE_RUNTIME_ERROR_CODES.READ_TIMEOUT,
    outcome: LIVE_RPC_OUTCOMES.READ_UNAVAILABLE,
    operation,
    cause,
  });
}

/**
 * Exclusive, FIFO owner of one unsafe live SDK runtime.
 *
 * Constructing this class is intended for isolated tests or separately
 * isolated processes. Application code must use `liveSdkRuntime`, not create
 * competing instances around the same SDK singleton.
 */
export class LiveSdkRuntime {
  #activeToken;
  #queue = [];
  #poisonCause;

  get poisoned() {
    return this.#poisonCause !== undefined;
  }

  connection(sdk) {
    return sdk.Zenon.getInstance();
  }

  /**
   * Own the SDK singleton until `work` and its outer cleanup have completed.
   * Queued callers are served FIFO. Ordinary failures release ownership.
   */
  async withOwner(owner, work) {
    assertOwnerName(owner);
    if (typeof work !== 'function') throw new TypeError('live SDK owner work must be a function');

    const token = await this.#acquire(owner);
    const scope = Object.freeze({
      owner,
      runRpcWithDeadline: (options) => this.#runRpcWithDeadline(token, options),
      poison: (cause) => this.#poisonFromOwner(token, cause),
    });

    try {
      return await work(scope);
    } finally {
      this.#release(token);
    }
  }

  #acquire(owner) {
    if (this.poisoned) return Promise.reject(poisonedError(this.#poisonCause));

    return new Promise((resolve, reject) => {
      const waiter = { owner, resolve, reject, token: Symbol(owner) };
      if (this.#activeToken === undefined) {
        this.#activeToken = waiter.token;
        resolve(waiter.token);
      } else {
        this.#queue.push(waiter);
      }
    });
  }

  #release(token) {
    if (this.#activeToken !== token) {
      throw new LiveRuntimeError('live SDK ownership token mismatch', {
        code: 'live_runtime_owner_mismatch',
      });
    }

    this.#activeToken = undefined;
    if (this.poisoned) {
      this.#rejectQueuedOwners();
      return;
    }

    const next = this.#queue.shift();
    if (next !== undefined) {
      this.#activeToken = next.token;
      next.resolve(next.token);
    }
  }

  #poison(cause) {
    if (!this.poisoned) this.#poisonCause = cause;
    this.#rejectQueuedOwners();
  }

  #poisonFromOwner(token, cause) {
    if (this.#activeToken !== token) {
      throw new LiveRuntimeError('live SDK poison used outside its ownership scope', {
        code: 'live_runtime_owner_inactive',
      });
    }
    this.#poison(cause instanceof Error ? cause : new Error('live SDK runtime was poisoned'));
  }

  #rejectQueuedOwners() {
    if (!this.poisoned) return;
    const error = poisonedError(this.#poisonCause);
    for (const waiter of this.#queue.splice(0)) waiter.reject(error);
  }

  async #runRpcWithDeadline(token, options) {
    if (this.#activeToken !== token) {
      throw new LiveRuntimeError('RPC deadline used outside its live SDK ownership scope', {
        code: 'live_runtime_owner_inactive',
      });
    }
    if (this.poisoned) throw poisonedError(this.#poisonCause);
    assertTimeoutOptions(options);

    const { category, operation, timeoutMs, execute, teardown } = options;
    const timedOut = Symbol('timed-out');
    let timer;

    // Both fulfillment and rejection handlers remain attached after a timeout,
    // preventing an abandoned SDK rejection from becoming unhandled. This does
    // not cancel or otherwise stop the underlying operation.
    const operationResult = Promise.resolve()
      .then(execute)
      .then(
        (value) => ({ status: 'fulfilled', value }),
        (error) => ({ status: 'rejected', error }),
      );
    const deadlineResult = new Promise((resolve) => {
      timer = setTimeout(() => resolve(timedOut), timeoutMs);
    });

    const result = await Promise.race([operationResult, deadlineResult]);
    if (result !== timedOut) {
      clearTimeout(timer);
      if (result.status === 'rejected') throw result.error;
      return result.value;
    }

    const error = timeoutError(category, operation);

    // Poison first. Queued and future sessions must be rejected before teardown
    // starts because the late SDK continuation is still un-cancellable.
    this.#poison(error);
    if (teardown !== undefined) {
      const initialTeardown = Promise.resolve().then(() => teardown(error));

      // A late SDK continuation can mutate or retain the singleton after the
      // immediate teardown. Retry teardown once it eventually settles, without
      // awaiting that unbounded operation or permitting runtime reuse.
      void operationResult.then(async () => {
        await initialTeardown.catch(() => {});
        try {
          await teardown(error);
        } catch (lateTeardownError) {
          error.lateTeardownError = lateTeardownError;
        }
      });

      try {
        await initialTeardown;
      } catch (teardownError) {
        // Preserve the security-relevant timeout classification while retaining
        // teardown diagnostics for local callers without exposing them publicly.
        error.teardownError = teardownError;
      }
    }
    throw error;
  }
}

/** Without this, a question waits forever if its connection ends or the node says nothing. */
async function answerWithin(timeoutMs, answer, lost) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(timeoutError('read', 'question')), timeoutMs);
  });
  try { return await Promise.race([answer, lost, late]); } finally { clearTimeout(timer); }
}

/**
 * The SDK pays what a block costs at the lowest price of Dynamic Plasma. When the network is busy, this
 * pays the prices of the newest `momentum`, and a quarter more, because they can rise with each momentum
 * until one takes the block. Fused Plasma that is enough for now is enough: a proof of work would take
 * longer than the next momentum.
 */
function pricedAdvice(advice, { version, nextFusionPrice, nextWorkPrice }) {
  // A node can also leave the prices out. Usually they are the lowest.
  const isKnown = [nextFusionPrice, nextWorkPrice].every(price => Number.isSafeInteger(price) && price >= LOWEST_PRICE);
  if (version !== 2 || !isKnown || (nextFusionPrice === LOWEST_PRICE && nextWorkPrice === LOWEST_PRICE)) return advice;
  const { basePlasma, availablePlasma } = advice, safePrice = nextFusionPrice * MARGIN;
  const fusedFor = price => Math.ceil(basePlasma * price / LOWEST_PRICE);
  // Without a proof of work, the SDK fuses `basePlasma`.
  if (availablePlasma >= fusedFor(nextFusionPrice)) {
    return { availablePlasma, basePlasma: Math.min(availablePlasma, fusedFor(safePrice)), requiredDifficulty: 0 };
  }
  const missing = basePlasma - Math.floor(availablePlasma * LOWEST_PRICE / safePrice);
  return { availablePlasma, basePlasma, requiredDifficulty: Math.ceil(missing * nextWorkPrice * MARGIN / LOWEST_PRICE) * DIFFICULTY_OF_PLASMA };
}

/**
 * The WebSocket client of the SDK waits for an answer only after `send` has confirmed the question. An answer that
 * comes before that is lost. This confirms each question at once. If sending fails, the connection has ended.
 */
function confirmAtOnce(socket) {
  const { send } = socket;
  socket.send = (question, options, confirm) => {
    confirm();
    return Reflect.apply(send, socket, [question, options, () => {}]);
  };
}

/**
 * An SDK client that shares nothing with others. It also fails at once when its connection
 * cannot open or ends, which the SDK does not notice. `lostConnection` then has the error, for
 * callers that see only that something failed. Its `cause` says why, if the connection could not open.
 */
function openSeparateClient({ Zenon }) {
  const zenon = new Zenon(), { initialize, prepareBlock } = Zenon.prototype;
  let newestMomentum;
  zenon.initialize = (url, timeoutMs, options) => {
    const opening = Reflect.apply(initialize, zenon, [url, timeoutMs, options]), { client } = zenon, { sendRequest } = client;
    const lost = new Promise((_, reject) => {
      const end = cause => {
        // After an error, the connection also closes.
        zenon.lostConnection ??= timeoutError('read', 'connection', cause);
        reject(zenon.lostConnection);
      };
      const rpc = client._wsRpc2Client.on('error', event => end(event?.error)).on('close', () => end()).on('open', () => confirmAtOnce(rpc.socket));
    });
    lost.catch(() => {}); // Whoever waits for an answer sees it.
    client.sendRequest = async (...question) => {
      const answer = await answerWithin(timeoutMs, Reflect.apply(sendRequest, client, question), lost);
      if (question[0] === 'ledger.getFrontierMomentum') newestMomentum = answer;
      return answer;
    };
    return Promise.race([opening, lost]);
  };
  // The SDK prepares every block with its shared client. It asks for that client before anything else can run.
  zenon.prepareBlock = (...block) => {
    const { getInstance } = Zenon, { plasma } = zenon.embedded;
    const priced = { getRequiredPoWForAccountBlock: async wanted => pricedAdvice(await plasma.getRequiredPoWForAccountBlock(wanted), newestMomentum) };
    Zenon.getInstance = () => ({ ledger: zenon.ledger, embedded: { plasma: priced } });
    try { return Reflect.apply(prepareBlock, zenon, block); } finally { Zenon.getInstance = getInstance; }
  };
  return zenon;
}

/**
 * Gives every caller a connection of its own. Many payments can then wait for their
 * momentum at the same time, and a slow reply ends only the call that waited for it.
 *
 * `maximum` limits the connections that work at the same time. Others wait for one. Up to `idle` more may stay
 * open while they only wait for a momentum, so that a payment does not hold up those that come after it.
 */
export class SeparateSdkConnections {
  poisoned = false;
  #free;
  #idle;
  #waiting = [];

  constructor(maximum = 16, idle = 240) {
    this.#free = maximum;
    this.#idle = idle;
  }

  connection(sdk) { return openSeparateClient(sdk); }

  /**
   * By itself, a connection of the SDK reconnects forever, even after its owner has left. With NODE_USE_ENV_PROXY,
   * Node.js sends every request through the proxy of the environment, but a WebSocket needs the agent for that.
   */
  socketOptions(rpcUrl) {
    const isThroughProxy = rpcUrl.startsWith('wss:') && globalAgent.options.proxyEnv !== undefined;
    return { reconnect: false, ...isThroughProxy ? { agent: globalAgent } : {} };
  }

  async withOwner(owner, work) {
    if (this.#free > 0) this.#free -= 1;
    else await new Promise(resolve => { this.#waiting.push(resolve); });
    try { return await new LiveSdkRuntime().withOwner(owner, work); } finally { this.#release(); }
  }

  /** The owner of a connection calls this for a `wait` in which the connection has next to nothing to do. */
  async whileWaiting(wait) {
    if (this.#idle === 0) return wait();
    this.#idle -= 1;
    this.#release();
    try { return await wait(); } finally {
      this.#idle += 1;
      // It goes on at once, because its payment is almost done. Until somebody else has finished, nobody new starts.
      this.#free -= 1;
    }
  }

  #release() {
    this.#free += 1;
    if (this.#free <= 0 || this.#waiting.length === 0) return;
    this.#free -= 1;
    this.#waiting.shift()();
  }
}

/**
 * Calls the SDK's `initialize`. The SDK starts a timer for its timeout and never clears it,
 * which would keep every program alive for some seconds after its last connection. Callers
 * have a deadline of their own, so nothing needs this timer. It starts before `connect`
 * returns, and so nothing else can start one here.
 */
export function connectSdk(connect) {
  const start = globalThis.setTimeout;
  globalThis.setTimeout = (...call) => {
    const timer = start(...call);
    timer.unref?.();
    return timer;
  };
  try { return connect(); } finally { globalThis.setTimeout = start; }
}

// The only runtime application code should use for the process-global SDK.
export const liveSdkRuntime = new LiveSdkRuntime();

export function withLiveSdkOwner(owner, work) {
  return liveSdkRuntime.withOwner(owner, work);
}
