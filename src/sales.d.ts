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
}

/** What a facilitator has settled, the oldest first. `folder` is its own, `.runtime/facilitator` by default. */
export function readSales(folder?: string): Sale[];
