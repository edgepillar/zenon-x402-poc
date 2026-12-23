import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';

const DAY_MS = 86_400_000, TEN_YEARS = 3_650 * DAY_MS;

/** One element of a certificate in DER: its kind, its length and its content. */
function der(kind, ...parts) {
  const content = Buffer.concat(parts.map(part => Buffer.from(part))), size = content.length;
  const length = size < 128 ? [size] : size < 256 ? [0x81, size] : [0x82, size >> 8, size & 255];
  return Buffer.concat([Buffer.from([kind, ...length]), content]);
}
const list = (...parts) => der(0x30, ...parts), id = (...numbers) => der(0x06, numbers);
/** The year has two digits, as in every certificate until 2049. */
const time = date => der(0x17, new Date(date).toISOString().slice(2).replace(/[-:T]|\.\d+/g, ''));
const pem = (label, bytes) => (
  `-----BEGIN ${label}-----\n${bytes.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`
);

const ECDSA_WITH_SHA256 = list(id(0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02));
const NAME = list(der(0x31, list(id(0x55, 0x04, 0x03), der(0x0c, '127.0.0.1'))));
const ADDRESSES = list(id(0x55, 0x1d, 0x11), der(0x04, list(der(0x87, [127, 0, 0, 1]), der(0x82, 'localhost'))));
const ONLY_FOR_SERVERS = list(id(0x55, 0x1d, 0x25), der(0x04, list(id(0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x01))));

/**
 * Makes a certificate for servers on this computer, for 127.0.0.1 and localhost. It signs
 * itself, so a program trusts it only if somebody tells it to, for example with
 * `NODE_EXTRA_CA_CERTS`. It cannot sign others. Returns the certificate and its secret key.
 */
export function createLocalCertificate() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), now = Date.now();
  const content = list(
    der(0xa0, der(0x02, [2])), // version 3
    der(0x02, [1], randomBytes(15)), // the serial number
    ECDSA_WITH_SHA256,
    NAME, // who signs it
    list(time(now - DAY_MS), time(now + TEN_YEARS)),
    NAME, // whose it is
    publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, list(ADDRESSES, ONLY_FOR_SERVERS)),
  );
  return {
    cert: pem('CERTIFICATE', list(content, ECDSA_WITH_SHA256, der(0x03, [0], sign('sha256', content, privateKey)))),
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
}
