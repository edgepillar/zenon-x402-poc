// This module needs nothing else, so it also runs where the SDK does not, for example in a Cloudflare Worker.

/** Both coins of the network, with their tokens. Each has eight decimals. */
export const COINS = { ZNN: 'zts1znnxxxxxxxxxxxxx9z4ulx', QSR: 'zts1qsrxxxxxxxxxxxxxmrhjll' };

/** An amount for a person. Of another token than these two, this shows the smallest units. */
export const showCoins = (amount, coin) => (
  Object.hasOwn(COINS, coin) ? `${(Number(amount) / 1e8).toFixed(8).replace(/\.?0+$/, '')} ${coin}` : `${amount} of ${coin}`
);
/** The same for the address of a token. */
export const showAmount = (amount, asset) => showCoins(amount, Object.keys(COINS).find(name => COINS[name] === asset) ?? asset);
