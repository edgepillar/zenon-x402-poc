// Blocks of a new account that no node takes: each breaks one rule. Nothing can happen to them, because
// the account is empty, and those that send nothing have no valid signature.
import { createHash } from 'node:crypto';
import { EMPTY_ADDRESS, EMPTY_ZTS, EmbeddedApi, KeyStore, PLASMA_ADDRESS, QSR_ZTS, TokenStandard, ZNN_ZTS } from 'znn-typescript-sdk';

import { DIFFICULTY_OF_PLASMA, plasmaFor } from '../src/practice-block-rules.js';
import { findProofOfWork } from '../src/proof-of-work.js';
import { accountBlockHashHex } from './phase2a-account-block-preimage.js';

const NOBODY = 'f'.repeat(64), ZERO = '0'.repeat(64);
const token = ZNN_ZTS.toString(), noToken = EMPTY_ZTS.toString(), noAddress = EMPTY_ADDRESS.toString();
const CONTRACT = PLASMA_ADDRESS.toString();

/** Gives a block its hash and its signature. */
export async function signBlock(block, key) {
  const hash = accountBlockHashHex(block), base64 = bytes => Buffer.from(bytes).toString('base64');
  return { ...block, hash, signature: base64(await key.sign(Buffer.from(hash, 'hex'))), publicKey: base64(await key.getPublicKey()) };
}

/** On a network of the tests, everything costs less by the `discount`. `words` is what a node says. */
export async function refusedBlocks({ chainIdentifier, momentum, discount = 1 }) {
  const wallet = KeyStore.newRandom(), [own, other] = [0, 1].map(index => wallet.getKeyPair(index));
  const address = own.getAddress().toString(), toAddress = other.getAddress().toString();
  const place = createHash('sha3-256').update(Buffer.concat([own.getAddress().getBytes(), Buffer.alloc(32)])).digest('hex');
  const fuse = { toAddress: CONTRACT, data: new EmbeddedApi().plasma.fuse(own.getAddress(), 1n).data.toString('base64') };
  // The work for the most expensive block is good for the others too.
  const plasma = Math.ceil(plasmaFor({ blockType: 2, ...fuse }) / discount), difficulty = plasma * DIFFICULTY_OF_PLASMA;
  const nonce = await findProofOfWork(place, difficulty);
  const create = async (fields, { signer = own, change = {} } = {}) => ({
    ...await signBlock({
      version: 1, chainIdentifier, blockType: 2, hash: ZERO, previousHash: ZERO, height: 1, momentumAcknowledged: momentum, address, toAddress,
      amount: '1', tokenStandard: token, fromBlockHash: ZERO, descendantBlocks: [], data: '', fusedPlasma: 0, difficulty, nonce,
      changesHash: ZERO, basePlasma: 0, usedPlasma: 0, ...fields,
    }, signer),
    ...change,
  });
  const nothing = { amount: '0', tokenStandard: noToken }, receive = { ...nothing, blockType: 3, toAddress: noAddress, fromBlockHash: NOBODY };
  const blocks = [
    ['nothing at all', 'account block must not be null', null],
    ['another network', `the block has a different network Id (${chainIdentifier + 1}) from the node (${chainIdentifier})`, create({ chainIdentifier: chainIdentifier + 1 })],
    ['no network', 'momentum chain-identifier is missing', create({ chainIdentifier: 0 })],
    ['the address of a contract', 'cannot publish a block for an embedded contract address', create({ address: CONTRACT })],
    ['an unknown token', 'data non existent', create({ tokenStandard: TokenStandard.fromCore(Buffer.alloc(10, 3)).toString() })],
    ['no height', 'account-block height must be higher than 0', create({ height: 0 })],
    ['a first block with one before it', 'account-block prevHash must be zero', create({ previousHash: NOBODY })],
    ['a second block with nothing before it', 'account-block prevHash must not be zero', create({ height: 2 })],
    ['a block before it that nobody knows', 'account-block previous block is missing', create({ height: 2, previousHash: NOBODY })],
    ['no momentum', 'account-block momentum-acknowledged missing', create({ momentumAcknowledged: { height: 0, hash: ZERO } })],
    ['a momentum that nobody knows', 'account-block momentum-acknowledged points to missing momentum', create({ momentumAcknowledged: { ...momentum, hash: NOBODY } })],
    ['a momentum of the future', 'account-block momentum-acknowledged points to missing momentum', create({ momentumAcknowledged: { ...momentum, height: momentum.height + 1_000_000 } })],
    ['no version', 'account-block version is missing', create({ version: 0 })],
    ['another version', 'account-block version is invalid', create({ version: 2 })],
    ['no type', 'account-block type is missing', create({ blockType: 0 })],
    ['the type of the first blocks', 'account-block type must not be genesis', create({ blockType: 1 })],
    ['the type of a contract', 'account-block type is not suitable for user-blocks', create({ blockType: 5 })],
    ['an amount of nothing', 'account-block zts is missing (non-zero amount)', create({ tokenStandard: noToken })],
    ['a transfer that also receives', 'account-block from-block-hash must be zero', create({ fromBlockHash: NOBODY })],
    ['a receipt with an amount', 'account-block amount must be zero', create({ ...receive, amount: '1' })],
    ['a receipt with a token', 'account-block zts must be zero', create({ ...receive, tokenStandard: token })],
    ['a receipt with a recipient', 'account-block to-address must be zero', create({ ...receive, toAddress })],
    ['a receipt for nothing', 'account-block from-block-hash is not provided', create({ ...receive, fromBlockHash: ZERO })],
    ['a receipt for a transfer that nobody knows', 'account-block from-block doesn\'t exist', create(receive)],
    ['work for another place', 'account-block nonce/difficulty is invalid', create({ nonce: '0102030405060708' })],
    ['too little work', 'not enough TotalPlasma provided for account-block (PoW + Fused)', create({ difficulty: 0, nonce: '0'.repeat(16) })],
    ['Plasma that the account does not have', 'not enough plasma on account', create({ fusedPlasma: plasma, difficulty: 0, nonce: '0'.repeat(16) })],
    ['more than the account has', 'insufficient balance for transfer', create({})],
    ['too much data', 'account-block data field is too big', create({ data: Buffer.alloc(16 * 1_024 + 1).toString('base64') })],
    ['a contract and no call', 'method not found in the abi', create({ toAddress: CONTRACT })],
    ['ZNN for the contract that takes QSR', 'invalid token or amount', create({ ...fuse, amount: '1000000000' })],
    ['too few QSR for the contract', 'invalid token or amount', create({ ...fuse, amount: '900000000', tokenStandard: QSR_ZTS.toString() })],
    ['a part of a QSR for the contract', 'invalid token or amount', create({ ...fuse, amount: '1000000001', tokenStandard: QSR_ZTS.toString() })],
    ['no hash', 'account-block hash must not be zero', create(nothing, { change: { hash: ZERO } })],
    ['the hash of another block', 'account-block hash is different than the one computed', create(nothing, { change: { hash: NOBODY } })],
    ['no signature', 'account-block signature is missing', create(nothing, { change: { signature: '' } })],
    ['no key', 'account-block publicKey is missing', create(nothing, { change: { publicKey: '' } })],
    ['the signature of another block', 'account-block signature is invalid', create(nothing, { change: { signature: Buffer.alloc(64, 1).toString('base64') } })],
    ['the key of somebody else', 'account-block publicKey doesn\'t correspond to the address', create(nothing, { signer: other })],
  ];
  return Promise.all(blocks.map(async ([name, words, block]) => ({ name, words, block: await block })));
}
