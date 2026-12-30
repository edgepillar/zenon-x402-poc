import { showAmount } from './amounts.js';

const NETWORK = 'zenon:testnet';
// Somebody who has never heard of x402 finds a purchase in one minute there.
const ABOUT = '<a href="https://github.com/edgepillar/zenon-x402-poc#readme" rel="noreferrer">x402</a>';
const GUIDES = 'https://github.com/edgepillar/zenon-x402-poc/blob/main/docs/';
const STYLE = `
  :root { color-scheme: light dark; font: 1rem/1.5 system-ui, sans-serif; }
  main { max-width: 34rem; margin: 12vh auto; padding: 0 1.25rem; }
  h1 { font-size: 1.5rem; line-height: 1.25; margin: 0; overflow-wrap: anywhere; }
  .price { font-size: 1.25rem; font-weight: 600; margin: .5rem 0 0; }
  .price + p { margin: 0; opacity: .7; }
  code { display: block; padding: .75rem; border: 1px solid; border-color: color-mix(in srgb, currentColor 25%, transparent); border-radius: .5rem; overflow-wrap: anywhere; user-select: all; }
`;

/** The texts come from the shop, and the address in part from whoever made the link. */
const escaped = text => String(text).replace(/[&<>"']/g, character => `&#${character.codePointAt()};`);

const GUIDE_LINKS = `<ul>
<li><a href="${GUIDES}AGENT_WALLET.md" rel="noreferrer">A wallet for your AI agent</a></li>
<li><a href="${GUIDES}OFFICIAL_X402_CLIENT.md" rel="noreferrer">Pay from your own program</a></li>
</ul>`;

function pageOf({ resource, accepts }, { appName } = {}) {
  const own = accepts.filter(({ network }) => network === NETWORK), prices = own.map(({ amount, asset }) => showAmount(amount, asset));
  const others = accepts.length > own.length ? ' The shop also takes coins of other networks.' : '';
  const cost = own.length === 0 ? '<p>This costs coins of another network.</p>' : `<p class="price">${escaped(prices.join(' or '))}</p>
<p>These are coins of the Zenon testnet. They are free and have no value.${others}</p>`;
  const title = escaped(resource.description || new URL(resource.url).pathname);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${appName ? `<p>${escaped(appName)}</p>\n` : ''}<h1>${title}</h1>
${cost}
<p>A browser cannot pay by itself. Programs and AI agents can, with ${own.length === 0 ? 'x402' : ABOUT}. Give them this address:</p>
<code>${escaped(resource.url)}</code>
${own.length === 0 ? '' : GUIDE_LINKS}
</main>
</body>
</html>
`;
}

/**
 * What a person sees who opens a paid address in a browser: what it costs, and who can buy it. Without
 * this, the official server shows a note for the developer of the shop.
 *
 * It is a provider for the official middlewares, and also a handler for `createPaywall` of `@x402/paywall`,
 * which gives the chosen offer first.
 */
export const zenonPaywall = Object.freeze({
  supports: ({ network }) => network === NETWORK,
  generateHtml: (...values) => pageOf(...values.slice(values[0].accepts === undefined ? 1 : 0)),
});
