import { globalAgent } from 'node:https';
import { inspect } from 'node:util';

import { plainLines, plainText } from './plain-text.js';
import { PUBLIC_TESTNET_EPOCHS } from './zenon/operator-trusted-testnet-profile.js';

export const SETTINGS = 'The network settings are missing or do not match. The command examples/settings.mjs writes those of the public testnet into a file';
const NETWORK = 'The node is on another network than the one that this version knows. The public testnet is reset from time to time. '
  + 'See "When the network was reset" in docs/PUBLIC_TESTNET_PAYMENT.md';
/** Whoever has updated this repository still has the settings from before. */
function otherNetwork() {
  const { ZENON_CHAIN_PROFILE_NAME: name } = process.env, { profileName, eventId } = PUBLIC_TESTNET_EPOCHS.at(-1);
  if (name === profileName || !PUBLIC_TESTNET_EPOCHS.some(epoch => epoch.profileName === name)) return NETWORK;
  return 'The settings are for a public testnet that no longer exists. In your settings file, change these two lines to '
    + `ZENON_CHAIN_PROFILE_NAME=${profileName} and ZENON_DYNAMIC_PLASMA_EPOCH_EVENT_ID=${eventId}`;
}
/** `fetch` and the connection to the node only use the proxy of the environment if Node.js is told to. */
function silentNode({ cause }) {
  for (const reason of causesOf(cause)) {
    if (UNREACHABLE.has(reason.code)) return `The Zenon node did not answer. ${say(UNREACHABLE.get(reason.code), reason)}`;
  }
  const { HTTPS_PROXY, https_proxy: proxy = HTTPS_PROXY } = process.env;
  return !proxy || globalAgent.options.proxyEnv !== undefined ? 'The Zenon node did not answer as expected. Try again in a minute'
    : 'The Zenon node did not answer. This computer has a proxy for the internet. Start the program with NODE_USE_ENV_PROXY=1 to use it';
}
const BEHIND = 'The Zenon node has not received the newest momentum yet, which usually takes a few seconds. If this stays, it is behind the network';
const DISK = 'The disk is full';
const JOURNAL = 'The facilitator cannot write its files. The disk may be full';
const FILES = 'This program may not open any more files. Each connection counts too. A start with a higher limit helps, for example after ulimit -n 4096';
const WALLET = 'ZENON_MNEMONIC has to contain the words of a test wallet';
const CERTIFICATE = 'This computer does not trust the certificate of that address. '
  + 'For a certificate of your own, start the command with NODE_EXTRA_CA_CERTS=tls-cert.pem. From Node.js 24.5 on, this can be a line in .env';
const CLOCK = 'The certificate of that address is not good for today. Check the date and the time of this computer. '
  + 'If they are right, the certificate has expired and its owner has to renew it';

/** Only on this computer, the reader can start what does not answer. An error for several addresses has none. */
function nothingAnswers({ address, port, errors: [first] = [] }) {
  if (address === undefined) return first === undefined ? 'Nothing answers at that address' : nothingAnswers(first);
  const isHere = /^127\.|^::1$/.test(address), place = address.includes(':') ? `[${address}]` : address;
  return `Nothing answers at ${place}:${port}. ${isHere ? 'Start that program first' : 'Check the address, or try again later'}`;
}

/** Without the path, a file of the program is meant. SQLite never names it. */
function noAccess({ path, port, syscall }) {
  if (syscall === 'listen') return `This user may not use the port ${port}. Choose one above 1023`;
  return `This user may not read or write ${path ?? 'a file of this program'}. Perhaps a start with sudo or in a container has made it. `
    + 'Then make this user its owner again';
}

/** Only an error at the start names the file. */
const brokenFile = ({ path }) => `The file ${path ?? 'of a database'} is broken, for example after a power failure. Put a copy of it back. Without a copy, move it `
  + 'away. The program then begins a new one and has forgotten what was in it';

const byCode = list => new Map(list.flatMap(([sentence, codes]) => codes.map(code => [code, sentence])));
const say = (sentence, error) => (typeof sentence === 'string' ? sentence : sentence(error));

/** An error and everything that has caused it. */
function* causesOf(error) {
  for (let cause = error; cause != null; cause = cause.cause ?? cause.errors?.[0]) yield cause;
}

/** Why a connection to a shop, a facilitator or a node cannot open. */
const UNREACHABLE = byCode([
  [CERTIFICATE, ['DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE']],
  [CLOCK, ['CERT_NOT_YET_VALID', 'CERT_HAS_EXPIRED']],
  ['The certificate of that address is for another name. Check the address', ['ERR_TLS_CERT_ALTNAME_INVALID']],
  [nothingAnswers, ['ECONNREFUSED']],
  [({ hostname }) => `This computer cannot find ${hostname}. Check the address and your connection to the internet`, ['ENOTFOUND', 'EAI_AGAIN']],
  ['That address does not answer. Check your connection to the internet, or try again later', [
    'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT',
  ]],
]);

/** What a person can do about the usual problems, by the code or the message of the error. */
const SENTENCES = new Map([...UNREACHABLE, ...byCode([
  [SETTINGS, [
    'operator_trusted_local_devnet_execution_invalid', 'operator_trusted_testnet_acknowledgement_invalid',
    'operator_trusted_testnet_profile_selection_invalid', 'testnet_live_acknowledgement_invalid',
    'public_testnet_epoch_selection_invalid', 'live_mode_not_acknowledged', 'configured_network_is_not_testnet',
    'operator_trusted_dynamic_plasma_reset_epoch_rpc_policy_mismatch', 'operator_trusted_dynamic_plasma_epoch_rpc_policy_mismatch',
    'operator_trusted_local_devnet_rpc_policy_mismatch', 'operator_trusted_local_devnet_rpc_invalid', 'invalid_rpc_timeout',
    'invalid_rpc_url', 'invalid_rpc_protocol', 'rpc_url_must_not_contain_credentials_or_parameters',
  ]],
  [otherNetwork, [
    'operator_trusted_chain_observation_unavailable', 'operator_trusted_chain_observation_invalid', 'node_chain_identifier_mismatch',
    'connected_node_chain_profile_mismatch',
  ]],
  [silentNode, [
    'node_connection_unavailable', 'node_health_unavailable', 'live_rpc_read_timeout',
    'live_runtime_poisoned_restart_required', 'sdk_connection_cleanup_failed', 'node_network_identity_unavailable',
    'dynamic_plasma_compatibility_guard_failed', 'asset_lookup_failed', 'account_lookup_failed', 'frontier_lookup_failed',
    'payer_balance_lookup_failed', 'payer_balance_observation_unavailable', 'unconfirmed_lookup_failed', 'unconfirmed_snapshot_changed',
    'incomplete_unconfirmed_snapshot', 'malformed_unconfirmed_blocks', 'too_many_unconfirmed_blocks', 'malformed_node_network_info',
    'malformed_frontier_momentum', 'malformed_frontier_account_block', 'malformed_observed_account_block', 'malformed_confirmation_detail', 'observed_transaction_mismatch',
  ]],
  [BEHIND, ['node_behind_payment', 'node_not_synchronized']],
  ['The network is busy, and its price for Plasma has just risen. Try again in a minute', ['insufficient_plasma']],
  ['The connection ended before the whole answer was there. The other side may have stopped or started again. Try again', ['ECONNRESET', 'UND_ERR_SOCKET']],
  ['Nothing came from that address for five minutes. Try again later', ['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']],
  ['That address does not answer with HTTPS. Perhaps it begins with http, or another program listens there', ['ERR_SSL_WRONG_VERSION_NUMBER', 'ERR_SSL_PACKET_LENGTH_TOO_LONG']],
  // The words are messages of SQLite.
  [DISK, ['ENOSPC', 'database or disk is full']],
  [FILES, ['EMFILE', 'ENFILE']],
  [brokenFile, ['file is not a database', 'database disk image is malformed']],
  ['What the facilitator has kept for this payment is broken, so it cannot say whether the payment was used. Other payments work', [
    'journal_corrupt', 'journal_marker_corrupt', 'journal_state_missing', 'journal_unsafe_file',
  ]],
  [noAccess, ['EACCES', 'EPERM', 'EROFS', 'unable to open database file', 'attempt to write a readonly database']],
  [JOURNAL, ['journal_write_failed', 'journal_marker_write_failed', 'journal_marker_sync_failed', 'journal_directory_sync_failed', 'journal_directory_unavailable']],
  ['The facilitator cannot read its files. It may not open any more of them, or they belong to another user', ['journal_read_failed', 'journal_marker_read_failed']],
  [WALLET, ['mnemonic_not_configured', 'mnemonic_invalid']],
  ['The wallet does not have enough coins. docs/PUBLIC_TESTNET_PAYMENT.md shows how to get some for free', [
    'insufficient_payer_balance',
  ]],
  ['The last transaction of the wallet still waits for the network. Try again in half a minute', ['payer_block_unconfirmed']],
  ['ZENON_PAY_TO has to be the address that receives the money', ['ZENON_PAY_TO must be configured for live mode']],
  ['A payment needs an address that starts with https', ['live_resource_requires_https']],
  ['The shop uses extensions of x402, which this command does not know. Buy with examples/official-client.mjs', [
    'PaymentRequired.extensions is unsupported',
  ]],
  [({ port }) => `Another program uses the port ${port}. Stop it, or choose another port`, ['EADDRINUSE']],
  [({ path }) => `The file ${path} is missing`, ['ENOENT']],
  [({ path }) => `The file ${path} exists already`, ['EEXIST']],
  // The last one has the address that the shop wrote into its offer.
  [({ message }) => plainText(message), ['spending_limit', 'no_offer', 'offer_for_other_address', 'route_invalid', 'no_content', 'seller_not_allowed', 'seller_invalid']],
  ['The shop asks for a payment, but not in the way of version 2 of x402', ['Invalid payment required response']],
  // Node.js takes 16 KB for all of them together. The offer of a shop is one, with the examples of its extensions.
  ['The headers of that answer are too large for this program. A shop can shorten the examples in its offer', ['UND_ERR_HEADERS_OVERFLOW']],
  ['The network does not know the token of this offer', ['asset_not_found']],
  ['The shop is on another Zenon network than this wallet', ['operator_trusted_profile_mismatch']],
  ['The offer of the shop is for another Zenon network than the one of its facilitator. After a reset of the testnet, start both again', [
    'operator_trusted_chain_policy_invalid',
  ]],
  [({ cause }) => `This wallet cannot pay the offer of the shop${cause === undefined ? '' : `: ${cause.message}`}`, ['malformed_requirements']],
])]);

/** The official client explains these with the names of its own settings. */
const OFFICIAL = [
  ['All payment requirements were rejected by spendControls', 'This wallet has no limit for a token that the shop takes, or the price is higher'],
  ['No network/scheme registered for x402 version: 2', 'The shop makes no offer that this wallet can pay'],
];

/** The official `fetch` and axios wrappers put this in front of our message and drop the rest of the error. */
const WRAPPED = /^Failed to create payment payload: /;

/** One sentence about a usual problem, or null. */
export function explainFailure(error) {
  for (const cause of causesOf(error)) {
    const sentence = SENTENCES.get(cause.code) ?? SENTENCES.get(String(cause.message).replace(WRAPPED, ''))
      ?? OFFICIAL.find(([start]) => String(cause.message).startsWith(start))?.[1]
      ?? (cause.name === 'HTTPParserError' ? 'That address does not answer with HTTP. Perhaps it begins with https, or another program listens there' : undefined)
      // The SDK gives this name to an answer of the node.
      ?? (cause.name === 'ZnnClientException' ? `The Zenon node refused a question: ${plainText(cause.message)}` : undefined);
    if (sentence !== undefined) return say(sentence, cause);
  }
  return null;
}

/** The same error with this sentence as its message, for programs that only show that. Its `code` stays. */
export function explained(error) {
  const sentence = explainFailure(error);
  return sentence === null ? error : Object.assign(new Error(sentence, { cause: error }), { code: error.code });
}

/** Ends a command with that sentence instead of a stack trace. Other errors keep their trace. */
export function explainFailures(platform = process.platform) {
  let isEnding = false;
  process.on('uncaughtException', error => {
    if (isEnding) return;
    isEnding = true;
    const sentence = explainFailure(error);
    console.error(sentence === null ? plainLines(inspect(error)) : `Stopped: ${sentence}`);
    // Node.js on Windows stops with an error of its own, and with another exit status, if a program ends in the same moment as a `fetch`.
    if (platform === 'win32') setTimeout(() => process.exit(1), 100);
    else process.exit(1);
  });
}
