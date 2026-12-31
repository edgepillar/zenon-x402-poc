const ADDRESS = /^z1[0-9a-z]{38}$/;
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };

/** The origin of a shop such as `https://shop.example`, or a Zenon address. */
function readSeller(entry) {
  if (ADDRESS.test(entry)) return entry;
  const url = URL.canParse(entry) ? new URL(entry) : null;
  if (url?.protocol === 'https:' && url.href === `${url.origin}/`) return url.origin;
  return fail('seller_invalid', `"${entry}" is no seller. Write the address of a shop without a path, such as https://shop.example, or the Zenon address that it is paid to`);
}

/**
 * Lets a wallet pay only some sellers. `sellers` has the origins of shops, their Zenon addresses, or both. An offer is good if it names one of
 * them. Returns a function that throws for each other offer. Without `sellers`, everybody can get money, within the limits.
 *
 * An AI agent reads texts of others, and such a text can talk it into a purchase. The limits say how much that can cost, and this says who can get it.
 */
export function allowOnly(sellers) {
  if (sellers === undefined) return () => {};
  const allowed = new Set(sellers.map(readSeller));
  return ({ url }, { payTo }) => {
    // The name of a tool of an MCP server is no address of a shop.
    const isShop = URL.canParse(url) && new URL(url).protocol === 'https:', shop = isShop ? new URL(url).origin : url;
    if (allowed.has(payTo) || (isShop && allowed.has(shop))) return;
    fail('seller_not_allowed', `This wallet may not pay ${shop}, which wants the money at ${payTo}. It pays only the sellers that its owner has named`);
  };
}

/** The sellers in a setting, with spaces or commas between them. An empty one is none. */
export function sellersIn(setting = '') {
  const sellers = setting.split(/[\s,]+/).filter(Boolean);
  return sellers.length === 0 ? undefined : sellers;
}
