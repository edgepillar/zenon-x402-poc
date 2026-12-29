/** A payment that a momentum contains. */
export interface Sale {
  /** The time of that momentum. */
  at: string;
  /** Whether the facilitator has let the payment succeed. Otherwise its buyer has not come back yet. */
  delivered: boolean;
  url: string;
  description?: string;
  /** In atomic units of the token `asset`. */
  amount: string;
  asset: string;
  payTo: string;
  payer: string;
  /** The hash of the block that pays. */
  transaction: string;
  /** The hash of the block that sent the money back, if somebody has noted one. */
  refund?: string;
  /** Only in the list of `readUndelivered`: the facilitator has sent the payment, but has not seen it in a momentum. `at` is the time of its start then. */
  isUncertain?: true;
}

/** What a facilitator has settled, the oldest first. `folder` is its own, `.runtime/facilitator` by default. */
export function readSales(folder?: string): Sale[];

/**
 * The sales for which the buyer has got nothing yet, as far as the files of the shop say. `replies` is the file or the folder in which
 * a shop in JavaScript, Python or Go keeps its replies, `.runtime/replies.sqlite` by default, and `credits` the file of `X402Credits`,
 * `.runtime/credits.sqlite` by default. If neither of them exists, only a payment whose buyer has not come back shows. Sales from
 * before the shop kept its replies are left out, because nobody knows what became of them.
 */
export function readUndelivered(files?: { folder?: string; replies?: string; credits?: string }): Promise<Sale[]>;
