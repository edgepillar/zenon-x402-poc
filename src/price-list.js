import { showAmount } from './amounts.js';

/**
 * What a shop tells programs and AI agents about itself, made from the routes of `readRoutes`. There is no standard for this in x402. Indexes of
 * shops read `/openapi.json`, and language models read `/llms.txt`.
 */

const NOTES = 'https://github.com/edgepillar/zenon-x402-poc/blob/main/docs/CREDITS.md';
const costOf = ({ cost }) => `${cost} request${cost === 1 ? '' : 's'} of a credit`;
/** In OpenAPI, a part of a path that can be anything has a name. */
const templateOf = path => path.replace(/\*$/, '{rest}');

/** The list in the form of OpenAPI. `x-payment-info` is what indexes of paid services look for. */
export function openApiOf({ origin, routes, asset }) {
  const paths = {}, hasCredits = routes.some(({ isCredit }) => isCredit);
  for (const route of routes) {
    const { method, path, amount, requests, description } = route, isCreditSold = requests !== undefined, [price, currency] = route.isCredit ? [] : showAmount(amount, asset).split(' ');
    const parameters = [
      ...path.endsWith('*') ? [{ name: 'rest', in: 'path', required: true, schema: { type: 'string' } }] : [],
      ...isCreditSold ? [{ name: 'key', in: 'query', required: true, description: 'Your public key (Ed25519, base64url). Only its owner can use the credit', schema: { type: 'string', pattern: '^[\\w-]{43}$' } }] : [],
    ];
    (paths[templateOf(path)] ??= {})[method.toLowerCase()] = {
      summary: description ?? `${method} ${path}`,
      description: route.isCredit ? `Costs ${costOf(route)}, which ${origin}/credits sells` : `Costs ${price} ${currency}${isCreditSold ? ` for ${requests} requests` : ''}`,
      ...parameters.length === 0 ? {} : { parameters },
      ...route.isCredit ? { security: [{ credit: [] }] } : { 'x-payment-info': { protocols: ['x402'], price: { mode: 'fixed', currency, amount: price } } },
      responses: {
        200: { description: isCreditSold ? 'The credit' : 'The answer' },
        ...route.isCredit ? { 401: { description: 'Needs a credit. The header WWW-Authenticate says where to buy one' } } : { 402: { description: 'Needs a payment. The header PAYMENT-REQUIRED has the offer' } },
      },
    };
  }
  return {
    openapi: '3.1.0', info: { title: new URL(origin).host, version: '1', description: 'A shop that sells over x402 on Zenon. This works only on the testnet' }, servers: [{ url: origin }], paths,
    ...hasCredits ? { components: { securitySchemes: { credit: { type: 'http', scheme: 'Credits', description: `One payment for many requests: ${NOTES}` } } } } : {},
  };
}

/** The same in words. */
export function plainListOf({ origin, routes, asset }) {
  const lines = routes.map(route => {
    const { method, path, amount, requests, description } = route, price = route.isCredit ? costOf(route) : showAmount(amount, asset);
    return `- ${method} ${origin}${path}: ${description === undefined ? '' : `${description}. `}Costs ${price}${requests === undefined || description === `${requests} requests` ? '' : ` for ${requests} requests`}`;
  });
  return [
    `# ${new URL(origin).host}`, '', 'This shop sells over x402 on the testnet of Zenon. An address with a price answers 402, with the offer in its header PAYMENT-REQUIRED.', '', ...lines,
    ...routes.some(({ isCredit }) => isCredit) ? ['', `A credit is one payment for many requests. This page says how it works: ${NOTES}`] : [], '', `As OpenAPI: ${origin}/openapi.json`, '',
  ].join('\n');
}
