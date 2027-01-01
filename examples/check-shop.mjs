// Looks at a shop as a buyer does, and says what would keep somebody from paying.
//
//   node examples/check-shop.mjs https://shop.example/report
//   node examples/check-shop.mjs https://shop.example/report POST
//   node examples/check-shop.mjs https://shop.example/mcp report about=Zenon count=3
//
// The last one looks at the tool `report` of an MCP server, with arguments that the tool takes. One JSON object with all of them works too,
// but Windows PowerShell removes its quotation marks. This needs no wallet and no coins, and
// the shop can be in any language. It asks for the offer, and then sends one payment from a new account that has nothing. A shop
// that works refuses it, and its facilitator has asked the node before. The exit status is 1 if there is a problem. For a
// certificate of your own, start it with NODE_EXTRA_CA_CERTS=tls-cert.pem.
import { loadDotEnv } from '../src/env.js';
import { trustExtraCertificates } from '../src/extra-certificates.js';
import { plainText } from '../src/plain-text.js';
import { checkShop } from '../src/shop-check.js';
import { showAmount } from '../src/amounts.js';

const [address, name = 'GET', ...words] = process.argv.slice(2), isMethod = /^(GET|HEAD|POST|PUT|PATCH|DELETE)$/.test(name);
/** One argument such as `about=Zenon`, or all of them as JSON. */
function readArgument(word) {
  const [, key, value] = /^([\w.-]+)=([^]*)$/.exec(word) ?? [];
  if (key === undefined) return word.startsWith('{') ? JSON.parse(word) : undefined;
  try { return { [key]: JSON.parse(value) }; } catch { return { [key]: value }; }
}
let input;
try { input = words.map(readArgument); } catch { /* The next lines say it. */ }
if (!URL.canParse(address) || input === undefined || input.includes(undefined)) {
  console.error(`Usage: node examples/check-shop.mjs https://shop.example/report [POST]
       node examples/check-shop.mjs https://shop.example/mcp <tool> [about=Zenon ...]`);
  process.exit(1);
}
loadDotEnv();
trustExtraCertificates();
const { credits, offers, isPublic, answers, problems } = await checkShop(address, isMethod ? { method: name } : { tool: name, input: Object.assign({}, ...input) });
if (credits !== undefined) console.log(plainText(`This needs a credit. Buyers get one at ${credits}`));
for (const { amount, asset, payTo } of offers) console.log(plainText(`Price: ${/^\d+$/.test(amount) ? showAmount(amount, asset) : amount}, paid to ${payTo}`));
for (const problem of problems) console.log(`Problem: ${problem}`);
// Node.js on Windows stops with an error of its own if a program calls `process.exit` right after a `fetch`.
if (problems.length > 0) process.exitCode = 1;
else {
  if (!answers) console.log('The shop refuses a payment without coins, but does not say whether its Zenon node answers');
  console.log(isPublic ? 'Buyers on the public testnet can pay here' : 'Only buyers on the same network can pay here. It is not the public testnet of today, but for example a practice network');
}
