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
  /** Somebody has begun to send the money back, so the payment is good for nothing any more. No refund is noted yet. */
  isClosed?: true;
  /** Only in the list of `readUndelivered`: the facilitator has sent the payment, but has not seen it in a momentum. `at` is the time of its start then. */
  isUncertain?: true;
}

/** A payment that no list can show, because its file is broken. */
export interface BrokenSale { path: string; transaction: string }

/**
 * What a facilitator has settled, the oldest first. `folder` is its own, `.runtime/facilitator` by default. `onBroken` hears of each payment
 * whose file is broken. Without it, Node.js shows a warning.
 */
export function readSales(folder?: string, onBroken?: (sale: BrokenSale) => void): Sale[];

/**
 * The sales for which the buyer has got nothing yet, as far as the files of the shop say, and those that are closed for a refund
 * that nobody has noted yet. `replies` is the file or the folder in which
 * a shop in JavaScript, Python or Go keeps its replies, `.runtime/replies.sqlite` by default, and `credits` the file of `X402Credits`,
 * `.runtime/credits.sqlite` by default. If neither of them exists, only a payment whose buyer has not come back shows. Sales from
 * before the shop kept its replies are left out, because nobody knows what became of them.
 */
export function readUndelivered(files?: {
  folder?: string; replies?: string; credits?: string; onBroken?: (sale: BrokenSale) => void;
}): Promise<Sale[]>;

/**
 * Makes one line of each sale that is older than so many `days`, and removes its folder. All lists still have it. A sale whose buyer can still come back for something
 * keeps its folder. Choose more `days` than the shop keeps its replies, and name its files if they are elsewhere. The shop can go on meanwhile.
 */
export function compactSales(files: {
  days: number; folder?: string; replies?: string; credits?: string; onBroken?: (sale: BrokenSale) => void;
}): Promise<{ compacted: number; kept: number }>;

/** A credit whose buyer can still ask for something. Without the files of the facilitator, the parts of its sale are missing. */
export type UnusedCreditSale = Partial<Sale> & { transaction: string; requests: number; left: number };

/** The credits whose buyers can still ask for something, the oldest first. `credits` is the file of `X402Credits`, `.runtime/credits.sqlite` by default. */
export function readUnusedCredits(files?: {
  folder?: string; credits?: string; onBroken?: (sale: BrokenSale) => void;
}): Promise<UnusedCreditSale[]>;
