// What a node of the network checks before it takes a block. The order and the words are those of
// go-zenon: `rpc/api/ledger.go`, `verifier/account_block.go`, `vm/vm.go` and `vm/plasma.go`.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { Address, EMPTY_ADDRESS, EMPTY_ZTS, QSR_ZTS, TokenStandard } from 'znn-typescript-sdk';

const SEND = 2, RECEIVE = 3, ZERO_HASH = '0'.repeat(64), NO_ADDRESS = EMPTY_ADDRESS.toString(), NO_TOKEN = EMPTY_ZTS.toString();
const PLASMA_OF_A_BLOCK = 21_000, PLASMA_OF_A_CALL = 52_500, PLASMA_OF_A_BYTE = 68, NAME_OF_A_CALL = 4;
const MAX_DATA = 16 * 1_024, QSR_UNIT = 100_000_000n, MIN_FUSED = 10n * QSR_UNIT;
export const DIFFICULTY_OF_PLASMA = 1_500, PLASMA_OF_A_QSR = 2_100;

const sha3 = (...parts) => createHash('sha3-256').update(Buffer.concat(parts)).digest();
const bytesOf = address => Address.parse(address).getBytes();
const isContract = address => bytesOf(address)[0] === 1;

const sizeOf = ({ data }) => Buffer.from(data, 'base64').length;

/** What a block has to pay, with fused QSR or with work. */
export function plasmaFor(block) {
  if (block.blockType !== SEND) return PLASMA_OF_A_BLOCK;
  return isContract(block.toAddress) ? PLASMA_OF_A_CALL + PLASMA_OF_A_BYTE * Math.max(0, sizeOf(block) - NAME_OF_A_CALL)
    : PLASMA_OF_A_BLOCK + PLASMA_OF_A_BYTE * sizeOf(block);
}

/** Dynamic Plasma counts prices in thousandths. A thousandth is also their smallest step. */
export const LOWEST_PRICE = 1_000;
const priced = (plasma, price) => Math.ceil(plasma * price / LOWEST_PRICE);

/** What a node advises for a block with this price, as `rpc/api/embedded/plasma.go` computes it. */
export function adviceFor({ price, available, fusionPrice, workPrice }) {
  const requiredFusedPlasma = priced(price, fusionPrice);
  const missing = available >= requiredFusedPlasma ? 0 : price - Math.floor(available * LOWEST_PRICE / fusionPrice);
  return { requiredFusedPlasma, requiredDifficulty: priced(missing, workPrice) * DIFFICULTY_OF_PLASMA };
}

/** Whether the next momentum can include a block, as `dp/dp.go` says. Otherwise the block waits for lower prices. */
export const paysPrices = ({ fusedPlasma, difficulty }, { price, fusionPrice, workPrice }) => (
  (fusedPlasma * workPrice + Math.floor(difficulty / DIFFICULTY_OF_PLASMA) * fusionPrice) * LOWEST_PRICE >= fusionPrice * workPrice * price
);

/** The work is for one place in one account, whatever the block contains. */
function provesWork({ address, previousHash, nonce, difficulty }) {
  const place = sha3(bytesOf(address), Buffer.from(previousHash, 'hex'));
  return sha3(Buffer.from(nonce, 'hex'), place).readBigUInt64LE() >= 2n ** 64n - 2n ** 64n / BigInt(difficulty);
}

/** A number as the network writes it: the highest byte first. */
const number = (value, bytes = 8) => Buffer.from(BigInt(value).toString(16).padStart(2 * bytes, '0'), 'hex');
const hex = (text, bytes = 32) => Buffer.from(text.padStart(2 * bytes, '0'), 'hex');

/** What the hash of a block covers. A block that somebody signs has no descendants. */
const hashOf = block => sha3(
  number(block.version), number(block.chainIdentifier), number(block.blockType), hex(block.previousHash), number(block.height),
  hex(block.momentumAcknowledged.hash), number(block.momentumAcknowledged.height), bytesOf(block.address), bytesOf(block.toAddress),
  number(block.amount, 32), TokenStandard.parse(block.tokenStandard).getBytes(), hex(block.fromBlockHash), sha3(Buffer.alloc(0)),
  sha3(Buffer.from(block.data, 'base64')), number(block.fusedPlasma), number(block.difficulty), hex(block.nonce, 8),
).toString('hex');

function isSigned({ hash, publicKey, signature }) {
  const key = createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(publicKey, 'base64').toString('base64url') } });
  return verify(null, Buffer.from(hash, 'hex'), key, Buffer.from(signature, 'base64'));
}

const isOwnKey = ({ address, publicKey }) => bytesOf(address).equals(Buffer.concat([Buffer.alloc(1), sha3(Buffer.from(publicKey, 'base64')).subarray(0, 19)]));

/** Each rule with its words. The first one that is true refuses the block. */
const rulesFor = (block, chain) => {
  const { chainIdentifier, blockType, height, previousHash, momentumAcknowledged: seen, address, toAddress, tokenStandard, fromBlockHash } = block;
  const amount = BigInt(block.amount), isSend = blockType === SEND, sent = isSend ? undefined : chain.transfer(fromBlockHash);
  return [
    [() => chainIdentifier !== 0 && chainIdentifier !== chain.chainIdentifier,
      `the block has a different network Id (${chainIdentifier}) from the node (${chain.chainIdentifier})`],
    [() => isContract(address), 'cannot publish a block for an embedded contract address'],
    [() => tokenStandard !== NO_TOKEN && !chain.hasToken(tokenStandard), 'data non existent'],
    [() => height === 0, 'account-block height must be higher than 0'],
    [() => height === 1 && previousHash !== ZERO_HASH, 'account-block prevHash must be zero'],
    [() => height !== 1 && previousHash === ZERO_HASH, 'account-block prevHash must not be zero'],
    [() => seen.height === 0 && seen.hash === ZERO_HASH, 'account-block momentum-acknowledged missing'],
    [() => chain.isTaken && chain.hasPrevious, 'account-block prevHash exists but it has a cemented block on top of it'],
    [() => chain.isTaken, 'account-block prevHeight is cemented but has different hash'],
    [() => !chain.hasPrevious, 'account-block previous block is missing'],
    [() => block.version === 0, 'account-block version is missing'],
    [() => block.version !== 1, 'account-block version is invalid'],
    [() => chainIdentifier === 0, 'momentum chain-identifier is missing'],
    [() => blockType === 0, 'account-block type is missing'],
    [() => blockType === 1, 'account-block type must not be genesis'],
    [() => ![SEND, RECEIVE].includes(blockType), 'account-block type is not suitable for user-blocks'],
    [() => isSend && amount > 0n && tokenStandard === NO_TOKEN, 'account-block zts is missing (non-zero amount)'],
    [() => isSend && fromBlockHash !== ZERO_HASH, 'account-block from-block-hash must be zero'],
    [() => !isSend && amount !== 0n, 'account-block amount must be zero'],
    [() => !isSend && tokenStandard !== NO_TOKEN, 'account-block zts must be zero'],
    [() => !isSend && toAddress !== NO_ADDRESS, 'account-block to-address must be zero'],
    [() => !isSend && fromBlockHash === ZERO_HASH, 'account-block from-block-hash is not provided'],
    [() => block.difficulty !== 0 && !provesWork(block), 'account-block nonce/difficulty is invalid'],
    [() => chain.momentumHash(seen.height) !== seen.hash, 'account-block momentum-acknowledged points to missing momentum'],
    [() => seen.height < chain.previousSeen, 'account-block momentum-acknowledged points to an older momentum than previous'],
    [() => !isSend && !(sent?.includedAt <= seen.height), 'account-block from-block doesn\'t exist'],
    [() => !isSend && sent.toAddress !== address, 'account-block from-block receiver mismatch'],
    [() => !isSend && sent.isReceived, 'account-block from-block already received'],
    [() => !isSend && block.data !== '' && chain.dynamicPlasma, 'account-block data must be empty on receive blocks'],
    [() => block.fusedPlasma > chain.plasmaAt(seen.height), 'not enough plasma on account'],
    [() => sizeOf(block) > MAX_DATA, 'account-block data field is too big'],
    [() => isSend && isContract(toAddress) && sizeOf(block) < NAME_OF_A_CALL, 'method not found in the abi'],
    [() => block.fusedPlasma + Math.floor(block.difficulty / DIFFICULTY_OF_PLASMA) < chain.price, 'not enough TotalPlasma provided for account-block (PoW + Fused)'],
    // The only contract that the programs here call takes QSR.
    [() => isSend && isContract(toAddress) && (tokenStandard !== QSR_ZTS.toString() || amount < MIN_FUSED || amount % QSR_UNIT !== 0n), 'invalid token or amount'],
    [() => isSend && tokenStandard !== NO_TOKEN && amount > chain.balance, 'insufficient balance for transfer'],
    [() => block.hash === ZERO_HASH, 'account-block hash must not be zero'],
    [() => hashOf(block) !== block.hash, 'account-block hash is different than the one computed'],
    [() => block.signature === '', 'account-block signature is missing'],
    [() => block.publicKey === '', 'account-block publicKey is missing'],
    [() => !isSigned(block), 'account-block signature is invalid'],
    [() => !isOwnKey(block), 'account-block publicKey doesn\'t correspond to the address'],
    [() => block.descendantBlocks?.length > 0, 'account-block descendant blocks must be empty'],
  ];
};

/** The words with which a node refuses the block, or null. `chain` is what the node knows about its account. */
export const refusalOf = (block, chain) => rulesFor(block, chain).find(([isBroken]) => isBroken())?.[1] ?? null;
