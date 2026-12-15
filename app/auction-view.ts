/**
 * What the auction's page shows, decided from what it knows. Everything here
 * is pure: no network, no clock of its own and no React, so the page and the
 * checks in `tests/` run the same code.
 *
 * The contract's own rules stay in the contract; these functions only keep a
 * person from pressing where the contract would say no.
 */

import { AUCTION_LIMITS, itemFits, leastBid } from '../lib/stellar/auction.ts';
import type { Auction, AuctionChange, AuctionHouseReading } from '../lib/stellar/auction.ts';
import { balanceToStroops } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';
import type { Locale } from '../lib/i18n/index.js';

import { readAmount } from './amount-text.ts';
import type { AmountProblem } from './amount-text.ts';
import type { Balance, Wallet } from './auction-wallet.ts';

/* ------------------------------------------------------------------------ */
/* What was read from the contract                                          */
/* ------------------------------------------------------------------------ */

/** The auction house as the contract answered it. */
export type House = {
  readonly seller: string;
  readonly bidStep: bigint;
  /** The running auction, open for bids or waiting to be settled; `null` when none runs. */
  readonly auction: Auction | null;
  /** The last finished auctions, newest first. */
  readonly history: readonly Auction[];
};

/** The page's reading of the published contract. */
export type Reading =
  /** The first read is underway. */
  | { readonly kind: 'reading' }
  /** The contract answered. `again` is true while a new read is underway and the last one still shows. */
  | { readonly kind: 'ready'; readonly house: House; readonly again: boolean }
  /** The contract is not on the test network any more: the network was cleared. An ordinary state. */
  | { readonly kind: 'gone' }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

/** The page's reading, from the library's answer. */
export function readingFrom(answer: AuctionHouseReading): Reading {
  if (answer.ok) {
    return { kind: 'ready', again: false, house: { seller: answer.seller, bidStep: answer.bidStep, auction: answer.auction, history: answer.history } };
  }
  return answer.reason === 'contract-not-found' ? { kind: 'gone' } : { kind: 'problem', reason: answer.reason };
}

/** What the contract keeps for the connected wallet to collect. */
export type Kept =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'known'; readonly amount: bigint }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

/** What the page asks the network for again: the auction, what the contract keeps for the wallet, and what the wallet holds. */
export type Reads = { readonly house: boolean; readonly kept: boolean; readonly holds: boolean };

/**
 * What to read again after a press of "Read again" (`'press'`) or after a
 * step ended. A step the person said no to in Varial reached no network, so
 * nothing is read. A press also reads what the wallet holds: when somebody
 * bids more, the contract pays this wallet back with no step of its own.
 * `answered` is whether the auction is on the page now. While it is not, the
 * page reads the kept amount once the auction answers, so it is not asked for
 * here as well.
 */
export function readsAfter(moment: 'press' | AuctionChange, answered: boolean): Reads {
  if (moment !== 'press' && !moment.ok && moment.reason === 'declined') return { house: false, kept: false, holds: false };
  return { house: true, kept: answered, holds: moment === 'press' || moment.ok };
}

/* ------------------------------------------------------------------------ */
/* Time                                                                     */
/* ------------------------------------------------------------------------ */

/** Where the house stands: no auction runs, bids are open, or bidding has ended and the auction waits to be settled. */
export type Phase = 'none' | 'open' | 'ended';

/**
 * The phase at `now` (seconds since 1970), by the contract's own edges: a bid
 * counts while `now` is before the end, and a settle counts from the end on.
 */
export function phaseOf(auction: Auction | null, now: number): Phase {
  if (auction === null) return 'none';
  return now < auction.endsAt ? 'open' : 'ended';
}

/** The time left, in whole parts. */
export type Countdown = { readonly days: number; readonly hours: number; readonly minutes: number; readonly seconds: number };

/** The time from `now` to `endsAt`, both in seconds since 1970; all zeros at the end and after it. */
export function countdownOf(endsAt: number, now: number): Countdown {
  const left = Math.max(0, Math.floor(endsAt - now));
  return {
    days: Math.floor(left / 86_400),
    hours: Math.floor((left % 86_400) / 3_600),
    minutes: Math.floor((left % 3_600) / 60),
    seconds: left % 60,
  };
}

/* ------------------------------------------------------------------------ */
/* The connected wallet                                                     */
/* ------------------------------------------------------------------------ */

/** Whether the wallet can take part, and if not, which one line says why. */
export type Stand =
  /** Inside Tellop's preview, where no wallet can run. */
  | { readonly kind: 'preview' }
  /** No wallet, not connected yet, or set to another network: the wallet card says which. */
  | { readonly kind: 'needs-wallet' }
  /** Connected, with no test XLM to pay even the network's small fee. */
  | { readonly kind: 'no-test-money'; readonly address: string }
  /** Connected. `holds` is its test XLM in stroops, or `null` while that is not known. */
  | { readonly kind: 'ready'; readonly address: string; readonly holds: bigint | null };

export function standOf(wallet: Wallet, balance: Balance): Stand {
  if (wallet.kind === 'preview') return { kind: 'preview' };
  if (wallet.kind !== 'connected') return { kind: 'needs-wallet' };
  if (balance.kind === 'not-funded') return { kind: 'no-test-money', address: wallet.address };
  const holds = balance.kind === 'funded' ? balanceToStroops(balance.testMoney) : null;
  return { kind: 'ready', address: wallet.address, holds };
}

/** The one thing the connected wallet may do now. A control is drawn only where a press can go through. */
export type Place =
  /** The seller, and no auction runs: the open form. */
  | { readonly kind: 'open-auction' }
  /** The seller, while bids are open: nothing to press. */
  | { readonly kind: 'seller-waits' }
  /** Any other wallet, while bids are open: the bid form. `leads` when this wallet holds the best bid. */
  | { readonly kind: 'bid'; readonly least: bigint; readonly leads: boolean }
  /** Such a wallet that holds less than the least next bid: no form, because every bid it could type would be refused. */
  | { readonly kind: 'holds-too-little'; readonly least: bigint; readonly holds: bigint; readonly leads: boolean }
  /** Any wallet, once bidding has ended: settle. */
  | { readonly kind: 'settle'; readonly seller: boolean }
  /** Any other wallet, and no auction runs: nothing to press. */
  | { readonly kind: 'wait-for-seller' };

/** `holds` is the wallet's test XLM in stroops, or `null` while that is not known (the contract then decides). */
export function placeOf(house: House, phase: Phase, wallet: string, holds: bigint | null): Place {
  const seller = wallet === house.seller;
  if (house.auction === null || phase === 'none') return seller ? { kind: 'open-auction' } : { kind: 'wait-for-seller' };
  if (phase === 'ended') return { kind: 'settle', seller };
  if (seller) return { kind: 'seller-waits' };
  const least = leastBid(house.auction, house.bidStep);
  const leads = house.auction.bestBidder === wallet;
  // The whole bid leaves the wallet before anything comes back, a raise too.
  if (holds !== null && holds < least) return { kind: 'holds-too-little', least, holds, leads };
  return { kind: 'bid', least, leads };
}

/** The last finished auction, when `wallet` won it; otherwise `null`. */
export function wonLast(house: House, wallet: string): Auction | null {
  const last = house.history[0];
  return last !== undefined && last.bestBidder === wallet ? last : null;
}

/* ------------------------------------------------------------------------ */
/* The forms                                                                */
/* ------------------------------------------------------------------------ */

export type BidProblem = AmountProblem | 'below-least' | 'more-than-wallet';

export type BidReading = { readonly ok: true; readonly amount: bigint } | { readonly ok: false; readonly problem: BidProblem };

/**
 * A typed bid: at least `least`, and no more than the wallet `holds` when that
 * is known (the whole bid leaves the wallet before anything comes back).
 */
export function readBid(typed: string, least: bigint, holds: bigint | null, locale: Locale): BidReading {
  const amount = readAmount(typed, locale);
  if (!amount.ok) return { ok: false, problem: amount.problem };
  if (amount.stroops < least) return { ok: false, problem: 'below-least' };
  if (holds !== null && amount.stroops > holds) return { ok: false, problem: 'more-than-wallet' };
  return { ok: true, amount: amount.stroops };
}

export type ItemProblem = 'empty' | 'too-long';
export type LowestProblem = AmountProblem | 'too-low';

export type OpenReading =
  | { readonly ok: true; readonly item: string; readonly lowestBid: bigint; readonly hours: number }
  | { readonly ok: false; readonly item: ItemProblem | null; readonly lowest: LowestProblem | null; readonly hours: 'wrong' | null };

/** Whole hours in digits only: "24", never "24.5" or "1e2". */
const HOURS_SHAPE = /^[0-9]{1,4}$/;

function hoursFrom(typed: string): number | null {
  const text = typed.trim();
  if (!HOURS_SHAPE.test(text)) return null;
  const hours = Number(text);
  return hours >= AUCTION_LIMITS.hoursLeast && hours <= AUCTION_LIMITS.hoursMost ? hours : null;
}

/** The open form as typed, held to the contract's limits before anything is sent. */
export function readOpen(typed: { readonly item: string; readonly lowest: string; readonly hours: string }, locale: Locale): OpenReading {
  const item = typed.item.trim();
  const itemProblem: ItemProblem | null = item === '' ? 'empty' : itemFits(item) ? null : 'too-long';
  const lowest = readAmount(typed.lowest, locale);
  const lowestProblem: LowestProblem | null = !lowest.ok ? lowest.problem : lowest.stroops < AUCTION_LIMITS.lowestBidLeast ? 'too-low' : null;
  const hours = hoursFrom(typed.hours);
  if (itemProblem === null && lowest.ok && lowestProblem === null && hours !== null) {
    return { ok: true, item, lowestBid: lowest.stroops, hours };
  }
  return { ok: false, item: itemProblem, lowest: lowestProblem, hours: hours === null ? 'wrong' : null };
}
