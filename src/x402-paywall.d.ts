interface PageOptions {
  appName?: string;
}

interface Challenge {
  resource?: { url: string; description?: string };
  accepts: readonly object[];
}

/**
 * The page for people who open a paid address in a browser. The official middlewares take it as their paywall,
 * and `createPaywall` of `@x402/paywall` takes it with `withNetwork`.
 */
export const zenonPaywall: {
  supports(offer: { network: string }): boolean;
  generateHtml(challenge: Challenge, options?: PageOptions): string;
  generateHtml(offer: object, challenge: Challenge, options?: PageOptions): string;
};
