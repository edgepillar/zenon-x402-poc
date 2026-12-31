const BUY = /(?:^|,)\s*Credits\s+buy="([^"\s]+)"/i;

/** Where the shop of this reply sells the credit that it asks for, or null. A shop only names an address of its own. */
export function readCreditOffer({ status, headers, url }) {
  const [, buy] = (status === 401 && BUY.exec(headers.get('WWW-Authenticate'))) || [];
  if (buy === undefined || !URL.canParse(buy, url)) return null;
  const { href, origin } = new URL(buy, url);
  return origin === new URL(url).origin ? href : null;
}
