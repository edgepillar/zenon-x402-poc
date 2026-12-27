export interface PracticePayment {
  transaction: string;
  payer: string;
  payTo: string;
  /** In atomic units. */
  amount: string;
  asset: string;
}

export interface PracticeNetwork {
  /** The environment of a shop and a buyer, with the words of a wallet that has 1000 ZNN and an address for the shop. */
  settings: Record<string, string>;
  /** A certificate for servers on this computer. */
  tls: { cert: string; key: string };
  /** Each payment that a momentum has, the oldest first. */
  payments(): PracticePayment[];
  /** Sends coins to another wallet, in atomic units. It has to receive them. */
  give(address: string, amount: string | bigint, asset?: string): void;
  /** Everything that another start needs to go on from here. It has the words of the wallet. */
  state(): object;
  stop(): Promise<void>;
}

/** Starts a Zenon network that exists only on this computer, for tests and for practice. */
export function startPracticeNetwork(options?: {
  port?: number;
  /** One second by default. The real network needs ten. */
  momentumSeconds?: number;
  saved?: object;
  onPayment?: (payment: PracticePayment) => void;
}): Promise<PracticeNetwork>;
