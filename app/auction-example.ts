/**
 * The example auction the page draws before the contract is published. It is
 * made up here, needs no network, and is always labelled as an example. Its
 * item and its bidder are words in `lib/i18n/locales/` (`auction.exampleItem`,
 * `auction.exampleBidder`).
 */

import { STROOPS_PER_UNIT } from '../lib/stellar/network.ts';
import type { Countdown } from './auction-view.ts';

export type ExampleAuction = {
  readonly number: number;
  readonly lowestBid: bigint;
  readonly bestBid: bigint;
  /** The least the next bid may be: the best bid and the contract's step of 1 test XLM. */
  readonly nextBid: bigint;
  /** A time left that never runs: an example has no clock. */
  readonly left: Countdown;
};

const testXlm = (whole: number): bigint => BigInt(whole) * STROOPS_PER_UNIT;

export const EXAMPLE_AUCTION: ExampleAuction = Object.freeze({
  number: 3,
  lowestBid: testXlm(5),
  bestBid: testXlm(12),
  nextBid: testXlm(13),
  left: Object.freeze({ days: 0, hours: 2, minutes: 14, seconds: 9 }),
});
