/**
 * The app's calls to its `auction` contract (`contracts/auction/`): one auction
 * at a time, where the contract holds every bid. Amounts are whole stroops,
 * counted as a `bigint`.
 *
 * Built on the three general calls of `contract.ts`, as `docs/stellar/contracts.md`
 * says ("Calling it from the page"):
 *
 *  - {@link readAuctionHouse}: the seller's wallet, the bid step, the running
 *    auction (or none) and the last finished auctions, four read-only
 *    questions, nothing signed;
 *  - {@link readKept}: the test XLM the contract keeps for one wallet, one read;
 *  - {@link prepareOpen}, {@link prepareBid}, {@link prepareSettle} and
 *    {@link prepareCollect}: a change prepared for the connected wallet to sign;
 *  - {@link openAuction}, {@link placeBid}, {@link settleAuction} and
 *    {@link collectKept}: prepared, signed in the wallet (`signWithWallet`) and
 *    sent (`sendCall`), each step reported through `onStage` so the page can
 *    say what it waits for.
 *
 * Every answer is `{ ok: true, ... }` or `{ ok: false, reason, code? }`, where
 * `reason` is one of `STELLAR_PROBLEMS` and `code` is a contract's own number
 * when it said no (`call-refused`); {@link refusalName} names each number this
 * contract has. Every answer the network gives is checked for its shape
 * before use.
 *
 * The contract's address comes from its record, through
 * `loadContractRecord('auction')` on the server; never written here.
 */

import { prepareCall, readContract, sendCall } from './contract.ts';
import type { ContractArgument } from './contract.ts';
import { signWithWallet } from './freighter.ts';
import { isRecord } from './http.ts';
import { STROOPS_PER_UNIT, isAccountAddress, isContractAddress } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

/* ------------------------------------------------------------------------ */
/* The contract's limits and refusals                                       */
/* ------------------------------------------------------------------------ */

/**
 * The limits the contract holds an auction to, the same numbers as the
 * constants in `contracts/auction/src/lib.rs`. A page uses them to say what a
 * form takes before anything is sent; the contract refuses what is outside
 * them whatever a page does. Change one here only together with the contract's.
 */
export const AUCTION_LIMITS = Object.freeze({
  /** An item's description is 1 to this many bytes (a letter such as "ş" is two). */
  itemMostBytes: 160,
  /** The smallest lowest bid a seller may ask: 1 test XLM, in stroops. */
  lowestBidLeast: STROOPS_PER_UNIT,
  /** An auction lasts at least this many hours. */
  hoursLeast: 1,
  /** An auction lasts at most this many hours: 7 days. */
  hoursMost: 168,
  /** How many finished auctions the contract keeps. */
  historyMost: 5,
});

/**
 * Each number a call to this contract can refuse with, and a name for it. 900
 * to 909 are the contract's own (`Error` in `contracts/auction/src/lib.rs`); 10
 * is the test money's, when a bid is more than the bidder's wallet holds.
 */
export const AUCTION_REFUSALS = Object.freeze({
  10: 'not-enough-test-xlm',
  900: 'earlier-auction-not-settled',
  901: 'item-length-wrong',
  902: 'lowest-bid-too-low',
  903: 'hours-out-of-range',
  904: 'no-auction-running',
  905: 'bidding-ended',
  906: 'seller-cannot-bid',
  907: 'bid-too-low',
  908: 'bidding-still-open',
  909: 'nothing-kept',
} as const);

export type AuctionRefusal = (typeof AUCTION_REFUSALS)[keyof typeof AUCTION_REFUSALS];

/** The name of the refusal a `call-refused` answer carries in `code`, or `null` for a number this contract does not have. */
export function refusalName(code: unknown): AuctionRefusal | null {
  if (typeof code !== 'number' || !Object.hasOwn(AUCTION_REFUSALS, code)) return null;
  return AUCTION_REFUSALS[code as keyof typeof AUCTION_REFUSALS];
}

/* ------------------------------------------------------------------------ */
/* Shapes                                                                   */
/* ------------------------------------------------------------------------ */

/** One auction: the running one, or a finished one in the history. */
export type Auction = {
  /** Its number: the first auction is 1. */
  readonly number: number;
  /** What is for sale, in the seller's words. */
  readonly item: string;
  /** The lowest first bid the seller takes. */
  readonly lowestBid: bigint;
  /** When bidding ends, in seconds since 1970 (UTC): `new Date(endsAt * 1000)`. */
  readonly endsAt: number;
  /** The best bid, which the contract holds until the end; 0 while nobody has bid. */
  readonly bestBid: bigint;
  /** The wallet that made the best bid, or `null` while nobody has bid. */
  readonly bestBidder: string | null;
};

/** A call that did not go ahead, and why. `code` is a contract's own number when it refused. */
export type AuctionProblem = { readonly ok: false; readonly reason: StellarProblem; readonly code?: number };

export type AuctionHouseReading =
  | {
      readonly ok: true;
      /** The seller's wallet: the only one that opens an auction, and the one that never bids. */
      readonly seller: string;
      /** How much a new bid must beat the best bid by. */
      readonly bidStep: bigint;
      /** The running auction, open for bids or ended and waiting to be settled; `null` when none runs. */
      readonly auction: Auction | null;
      /** The last finished auctions, newest first, at most {@link AUCTION_LIMITS}`.historyMost`. */
      readonly history: readonly Auction[];
    }
  | AuctionProblem;

export type KeptReading = { readonly ok: true; readonly kept: bigint } | AuctionProblem;

export type PreparedChange = { readonly ok: true; readonly xdr: string } | AuctionProblem;

/** How a change ended. `hash` is set when it is, or may be, on the network. */
export type AuctionChange =
  | { readonly ok: true; readonly hash: string }
  | (AuctionProblem & { readonly hash: string | null });

/** The steps of a change, in order. */
export type AuctionStage = 'preparing' | 'approving' | 'sending';

const UNEXPECTED: AuctionProblem = Object.freeze({ ok: false, reason: 'unexpected-answer' });
const ZERO = BigInt(0);
const U32_MOST = 4_294_967_295;

const address = (value: string): ContractArgument => ({ type: 'address', value });
const stroops = (value: bigint): ContractArgument => ({ type: 'i128', value });

function problemOf(answer: { readonly reason: StellarProblem; readonly code?: number }): AuctionProblem {
  return answer.code === undefined ? { ok: false, reason: answer.reason } : { ok: false, reason: answer.reason, code: answer.code };
}

function isAddress(value: unknown): value is string {
  return isAccountAddress(value) || isContractAddress(value);
}

/** An amount of stroops that is not negative. */
function isAmount(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= ZERO;
}

/**
 * One auction as the contract answers it, or `null` when the answer has
 * another shape. An auction nobody bid on has no best bidder and a best bid
 * of 0; one with a bidder holds a bid of at least the lowest bid.
 */
function auctionFrom(value: unknown): Auction | null {
  if (!isRecord(value)) return null;
  const { number, item, lowest_bid: lowestBid, ends_at: endsAt, best_bid: bestBid, best_bidder: bestBidder } = value;
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > U32_MOST) return null;
  // Characters are never more than bytes, so every item the contract takes passes.
  if (typeof item !== 'string' || item.length === 0 || item.length > AUCTION_LIMITS.itemMostBytes) return null;
  if (!isAmount(lowestBid) || lowestBid === ZERO) return null;
  if (typeof endsAt !== 'bigint' || endsAt <= ZERO || endsAt > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  if (!isAmount(bestBid)) return null;
  if (bestBidder === null) {
    return bestBid === ZERO ? { number, item, lowestBid, endsAt: Number(endsAt), bestBid, bestBidder } : null;
  }
  if (!isAddress(bestBidder) || bestBid < lowestBid) return null;
  return { number, item, lowestBid, endsAt: Number(endsAt), bestBid, bestBidder };
}

/** The contract's history, oldest first, as this library gives it: newest first. `null` for another shape. */
function historyFrom(value: unknown): readonly Auction[] | null {
  if (!Array.isArray(value) || value.length > AUCTION_LIMITS.historyMost) return null;
  const newestFirst: Auction[] = [];
  for (const entry of value) {
    const auction = auctionFrom(entry);
    if (auction === null) return null;
    newestFirst.unshift(auction);
  }
  return newestFirst;
}

/* ------------------------------------------------------------------------ */
/* The rules a page shows before anything is sent                           */
/* ------------------------------------------------------------------------ */

/**
 * The smallest amount the next bid may be, by the contract's own rule: the
 * seller's lowest bid while nobody has bid, then the best bid plus the step.
 */
export function leastBid(auction: Auction, bidStep: bigint): bigint {
  return auction.bestBidder === null ? auction.lowestBid : auction.bestBid + bidStep;
}

/** Whether an item's description has a length the contract takes: 1 to 160 bytes, counted as the contract counts them. */
export function itemFits(item: string): boolean {
  const bytes = new TextEncoder().encode(item).length;
  return bytes >= 1 && bytes <= AUCTION_LIMITS.itemMostBytes;
}

/* ------------------------------------------------------------------------ */
/* Reading                                                                  */
/* ------------------------------------------------------------------------ */

/** The seller, the bid step, the running auction and the history: four reads, nothing signed. */
export async function readAuctionHouse(contractId: string, endpoints?: Endpoints): Promise<AuctionHouseReading> {
  const [seller, bidStep, running, finished] = await Promise.all([
    readContract(contractId, 'owner', [], endpoints),
    readContract(contractId, 'bid_step', [], endpoints),
    readContract(contractId, 'auction', [], endpoints),
    readContract(contractId, 'history', [], endpoints),
  ]);
  if (!seller.ok) return problemOf(seller);
  if (!bidStep.ok) return problemOf(bidStep);
  if (!running.ok) return problemOf(running);
  if (!finished.ok) return problemOf(finished);
  if (!isAddress(seller.value)) return UNEXPECTED;
  if (!isAmount(bidStep.value) || bidStep.value === ZERO) return UNEXPECTED;
  // The contract answers nothing (`null`) when no auction runs.
  const auction = running.value === null ? null : auctionFrom(running.value);
  if (running.value !== null && auction === null) return UNEXPECTED;
  const history = historyFrom(finished.value);
  if (history === null) return UNEXPECTED;
  return { ok: true, seller: seller.value, bidStep: bidStep.value, auction, history };
}

/** The test XLM the contract keeps for `wallet` (`G...`) to collect: one read, nothing signed. */
export async function readKept(contractId: string, wallet: string, endpoints?: Endpoints): Promise<KeptReading> {
  if (!isAccountAddress(wallet)) return { ok: false, reason: 'invalid-address' };
  const reading = await readContract(contractId, 'kept_for', [address(wallet)], endpoints);
  if (!reading.ok) return problemOf(reading);
  return isAmount(reading.value) ? { ok: true, kept: reading.value } : UNEXPECTED;
}

/* ------------------------------------------------------------------------ */
/* Changes                                                                  */
/* ------------------------------------------------------------------------ */

async function prepared(
  contractId: string,
  method: string,
  args: readonly ContractArgument[],
  wallet: string,
  endpoints?: Endpoints,
): Promise<PreparedChange> {
  const answer = await prepareCall(contractId, method, args, wallet, endpoints);
  return answer.ok ? { ok: true, xdr: answer.xdr } : problemOf(answer);
}

/**
 * The seller's open of the next auction, prepared for the seller's wallet to
 * sign: `item` for sale, first bids from `lowestBid`, for `hours` whole hours
 * from the moment the network takes the call. From any other wallet it is
 * `needs-another-signature`.
 */
export function prepareOpen(
  contractId: string,
  seller: string,
  item: string,
  lowestBid: bigint,
  hours: number,
  endpoints?: Endpoints,
): Promise<PreparedChange> {
  // Written as text, so a number that is not whole is `invalid-value` before the network is asked.
  const length: ContractArgument = { type: 'u32', value: String(hours) };
  return prepared(contractId, 'open', [{ type: 'string', value: item }, stroops(lowestBid), length], seller, endpoints);
}

/** A bid of `amount` from `bidder`, prepared for that wallet to sign: the amount moves into the contract. */
export function prepareBid(contractId: string, bidder: string, amount: bigint, endpoints?: Endpoints): Promise<PreparedChange> {
  return prepared(contractId, 'bid', [address(bidder), stroops(amount)], bidder, endpoints);
}

/** The settle of an auction whose bidding has ended, prepared for `wallet` to sign: any wallet may send it. */
export function prepareSettle(contractId: string, wallet: string, endpoints?: Endpoints): Promise<PreparedChange> {
  return prepared(contractId, 'settle', [], wallet, endpoints);
}

/** The collect of what the contract keeps for `wallet`, prepared for that wallet to sign. */
export function prepareCollect(contractId: string, wallet: string, endpoints?: Endpoints): Promise<PreparedChange> {
  return prepared(contractId, 'collect', [address(wallet)], wallet, endpoints);
}

/**
 * Sends what the wallet signed and waits a bounded time. One that may still go
 * through is `still-pending` with its `hash`; one refused on the network keeps
 * its `hash` too (it is on the explorer). One the network never took has none.
 */
export async function sendSignedChange(signedXdr: string, endpoints?: Endpoints): Promise<AuctionChange> {
  const sent = await sendCall(signedXdr, endpoints);
  if (sent.ok) return { ok: true, hash: sent.hash };
  const hash = sent.hash ?? null;
  if (sent.status === 'pending') return { ok: false, reason: 'still-pending', hash };
  return { ...problemOf(sent), hash: sent.status === 'failed' ? hash : null };
}

async function prepareSignSend(
  wallet: string,
  prepare: () => Promise<PreparedChange>,
  onStage: (stage: AuctionStage) => void,
  endpoints?: Endpoints,
): Promise<AuctionChange> {
  onStage('preparing');
  const change = await prepare();
  if (!change.ok) return { ...change, hash: null };
  onStage('approving');
  const signed = await signWithWallet(change.xdr, wallet);
  if (!signed.ok) return { ok: false, reason: signed.reason, hash: null };
  onStage('sending');
  return sendSignedChange(signed.signedXdr, endpoints);
}

const NO_STAGES = (): void => {};

/** The seller opens the next auction: prepared, signed in the seller's wallet, sent. */
export function openAuction(
  contractId: string,
  seller: string,
  item: string,
  lowestBid: bigint,
  hours: number,
  onStage: (stage: AuctionStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<AuctionChange> {
  return prepareSignSend(seller, () => prepareOpen(contractId, seller, item, lowestBid, hours, endpoints), onStage, endpoints);
}

/** `bidder` bids `amount`: prepared, signed in their wallet, sent. */
export function placeBid(
  contractId: string,
  bidder: string,
  amount: bigint,
  onStage: (stage: AuctionStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<AuctionChange> {
  return prepareSignSend(bidder, () => prepareBid(contractId, bidder, amount, endpoints), onStage, endpoints);
}

/** `wallet` settles the ended auction: prepared, signed in that wallet, sent. */
export function settleAuction(
  contractId: string,
  wallet: string,
  onStage: (stage: AuctionStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<AuctionChange> {
  return prepareSignSend(wallet, () => prepareSettle(contractId, wallet, endpoints), onStage, endpoints);
}

/** `wallet` collects what the contract keeps for it: prepared, signed in that wallet, sent. */
export function collectKept(
  contractId: string,
  wallet: string,
  onStage: (stage: AuctionStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<AuctionChange> {
  return prepareSignSend(wallet, () => prepareCollect(contractId, wallet, endpoints), onStage, endpoints);
}
