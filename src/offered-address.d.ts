import type { ZenonWallet } from './zenon-wallet.js';

/** Whether an offer is for the address that the buyer asked for. A seller may leave out the query. */
export function isOfferFor(address: string, resource: { url: string }): boolean;

/** Fails if an offer is for another address than the one that the buyer asked for. */
export function assertOfferFor(address: string, resource: { url: string }): void;

/** Whether the site that was asked has sent the request on to another one, which gave the reply. */
export function isSentOn(address: string | URL, reply: { url: string }): boolean;

/** Fails with a sentence that names both sites. */
export function refuseSentOn(address: string | URL, reply: { url: string }): never;

/**
 * A `fetch` that fails if the reply offers something of another address for ZNN. With the wallet, the
 * next request uses the same payment again if the content of a paid reply breaks off. A payment that the network has for an earlier
 * offer of this address goes to the seller first.
 */
export function onlyOwnOffers(fetch: typeof globalThis.fetch, wallet?: ZenonWallet): typeof globalThis.fetch;

/** For the MCP client that an `x402MCPClient` gets. A paid call that ends without an answer leaves its payment for the next one. Returns the same client. */
export function leaveUnanswered<McpClient extends { callTool(...values: any[]): Promise<unknown> }>(client: McpClient, wallet: ZenonWallet): McpClient;
/** For `onAfterPayment` of the official MCP client: if a tool fails after its payment, the next call uses the same one, once. */
export function onceMoreAfterFailure(wallet: ZenonWallet): (context: { paymentPayload: object; result: object; settleResponse?: object | null }) => void;
