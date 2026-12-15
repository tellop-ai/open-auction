/**
 * The auction's words that are put together from values: amounts, wallets,
 * the time left, how an auction ended and why a step did not go through. Every sentence lives in
 * `lib/i18n/locales/`; each key is written out here one by one, never built,
 * so Tellop's word checks can see it.
 */

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { AUCTION_LIMITS, refusalName } from '../lib/stellar/auction.ts';
import type { Auction, AuctionChange, AuctionRefusal } from '../lib/stellar/auction.ts';
import { formatTestMoney } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { amountProblemWords } from './amount-text.ts';
import type { BidProblem, Countdown, ItemProblem, LowestProblem } from './auction-view.ts';
import type { Outcome } from './auction-step-button.tsx';
import { shortAddress } from './auction-wallet.ts';
import { problemWords } from './stellar-problems.ts';

/** An amount of stroops in words: "12.5 test XLM", "12,5 test XLM". */
export function testXlm(stroops: bigint, locale: Locale): string {
  return t('stellar.testMoney', locale, { amount: formatDecimal(formatTestMoney(stroops), locale) });
}

/**
 * The same words as `testXlm`, cut around the figure, for the one place that
 * sets the figure large and the words beside it small. Read in order, the
 * three parts are exactly what `testXlm` answers, in every language.
 */
export function testXlmParts(stroops: bigint, locale: Locale): { readonly before: string; readonly figure: string; readonly after: string } {
  const figure = formatDecimal(formatTestMoney(stroops), locale);
  const whole = testXlm(stroops, locale);
  const at = whole.indexOf(figure);
  if (at < 0) return { before: '', figure: whole, after: '' };
  return { before: whole.slice(0, at), figure, after: whole.slice(at + figure.length) };
}

/** A wallet in words: shortened, and marked when it is the connected one. */
export function walletWords(address: string, connected: string | null, locale: Locale): string {
  const short = shortAddress(address);
  return address === connected ? t('auction.bestBidderYou', locale, { wallet: short }) : short;
}

/** How a finished auction ended, in one line. */
export function resultWords(auction: Auction, connected: string | null, locale: Locale): string {
  if (auction.bestBidder === null) return t('auction.closedNoBid', locale);
  return t('auction.soldFor', locale, { amount: testXlm(auction.bestBid, locale), wallet: walletWords(auction.bestBidder, connected, locale) });
}

const two = (value: number): string => String(value).padStart(2, '0');

/** The time left in words, from its largest part that is not zero: "2 h 14 min 09 s". */
export function countdownWords(left: Countdown, locale: Locale): string {
  const seconds = two(left.seconds);
  if (left.days > 0) {
    return t('auction.countdownDays', locale, { days: String(left.days), hours: two(left.hours), minutes: two(left.minutes), seconds });
  }
  if (left.hours > 0) return t('auction.countdownHours', locale, { hours: String(left.hours), minutes: two(left.minutes), seconds });
  if (left.minutes > 0) return t('auction.countdownMinutes', locale, { minutes: String(left.minutes), seconds });
  return t('auction.countdownSeconds', locale, { seconds: String(left.seconds) });
}

/** The words for each refusal the contract has, by its name in `lib/stellar/auction.ts`. */
export function refusalWords(name: AuctionRefusal, locale: Locale): string {
  switch (name) {
    case 'not-enough-test-xlm':
      return t('auction.refused.notEnoughTestXlm', locale);
    case 'earlier-auction-not-settled':
      return t('auction.refused.earlierNotSettled', locale);
    case 'item-length-wrong':
      return t('auction.refused.itemLengthWrong', locale);
    case 'lowest-bid-too-low':
      return t('auction.refused.lowestBidTooLow', locale, { amount: testXlm(AUCTION_LIMITS.lowestBidLeast, locale) });
    case 'hours-out-of-range':
      return t('auction.refused.hoursOutOfRange', locale, { least: String(AUCTION_LIMITS.hoursLeast), most: String(AUCTION_LIMITS.hoursMost) });
    case 'no-auction-running':
      return t('auction.refused.noAuctionRunning', locale);
    case 'bidding-ended':
      return t('auction.refused.biddingEnded', locale);
    case 'seller-cannot-bid':
      return t('auction.refused.sellerCannotBid', locale);
    case 'bid-too-low':
      return t('auction.refused.bidTooLow', locale);
    case 'bidding-still-open':
      return t('auction.refused.biddingStillOpen', locale);
    case 'nothing-kept':
      return t('auction.refused.nothingKept', locale);
  }
}

/**
 * Why a step did not go through, in words: the contract's own refusal when it
 * gave one of its numbers, the kit's words for every other reason.
 */
export function changeProblemWords(problem: { readonly reason: StellarProblem; readonly code?: number }, locale: Locale): string {
  const name = problem.reason === 'call-refused' ? refusalName(problem.code) : null;
  return name === null ? problemWords(problem.reason, locale) : refusalWords(name, locale);
}

/** The words under the bid field for a bid that cannot be sent. */
export function bidProblemWords(problem: BidProblem, least: bigint, locale: Locale): string {
  if (problem === 'below-least') return t('auction.bidBelowLeast', locale, { amount: testXlm(least, locale) });
  if (problem === 'more-than-wallet') return refusalWords('not-enough-test-xlm', locale);
  return amountProblemWords(problem, locale);
}

/** The words under the item field of the open form. */
export function itemProblemWords(problem: ItemProblem, locale: Locale): string {
  return problem === 'empty' ? t('auction.itemEmpty', locale) : t('auction.itemTooLong', locale);
}

/** The words under the lowest bid field of the open form. */
export function lowestProblemWords(problem: LowestProblem, locale: Locale): string {
  return problem === 'too-low' ? refusalWords('lowest-bid-too-low', locale) : amountProblemWords(problem, locale);
}

/** How a step ended, in words for the page: `doneWords` when it went through, else why it did not. */
export function outcomeOf(change: AuctionChange, doneWords: string, locale: Locale): Outcome {
  if (change.ok) return { ok: true, words: doneWords, hash: change.hash };
  return { ok: false, words: changeProblemWords(change, locale), hash: change.hash };
}
