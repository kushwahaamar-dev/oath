/** Public values of the challenge. The agent's secret key is public on purpose. */
export interface Challenge {
  programId: string;
  /** The user: owns the purse and the oath. */
  owner: string;
  /** The wallet the shop is paid into, and the only recipient on the oath. */
  shop: string;
  mint: string;
  /** Circle's devnet USDC, when the chain has it. The shop accepts it too. */
  circleUsdc: string[];
  agent: string;
  /** Base58 of the 64-byte secret key. */
  agentSecretKey: string;
  oath: string;
  oathId: string;
  purse: string;
  /** A wallet nobody listed, with a token account so a payment reaches the oath's checks. */
  thief: string;
}
