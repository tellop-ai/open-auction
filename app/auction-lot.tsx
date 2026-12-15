/**
 * The lot card: the one auction the page shows, or a quiet note when there is
 * none to show. Drawn the same way for the example, for an auction open for
 * bids and for one that waits to be settled. It only draws what it is handed.
 *
 * The highest bid is the page's largest thing: its figure alone, very large,
 * with "test XLM" small beside it and the time left next to it. Under them
 * the bids stand as a short ruled list, and the highest bidder carries the
 * paddle mark, a small crimson square.
 */

import type { ReactNode } from 'react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

import { testXlm, testXlmParts } from './auction-words.ts';

export type LotState = 'example' | 'open' | 'ended';

function stateWords(state: LotState, locale: Locale): string {
  if (state === 'example') return t('auction.exampleBadge', locale);
  return state === 'open' ? t('auction.stateOpen', locale) : t('auction.stateEnded', locale);
}

/**
 * How large the highest bid's figure is set, by its length: a longer figure
 * takes a smaller step, so it always fits. At the smallest step the time left
 * stands under the figure, not beside it.
 */
export type FigureStep = 'large' | 'medium' | 'small';

export function figureStep(figure: string): FigureStep {
  if (figure.length <= 3) return 'large';
  return figure.length <= 6 ? 'medium' : 'small';
}

/**
 * The time left is set a step smaller once it also counts days, so that it
 * still stands on one line. Told by its length: with hours at most it has 17
 * characters ("23 sa 59 dk 59 sn"), with days at least 20.
 */
export type TimeStep = 'short' | 'long';

export function timeStep(timeLeft: string): TimeStep {
  return timeLeft.length <= 18 ? 'short' : 'long';
}

type AmountParts = ReturnType<typeof testXlmParts>;

/** The highest bid: its figure very large, the words around it ("test XLM") small. */
function BidFigure({ parts, step }: { readonly parts: AmountParts; readonly step: FigureStep }) {
  return (
    <p className="auction-figure">
      {parts.before === '' ? null : <span className="auction-unit">{parts.before}</span>}
      <span className="auction-numeral" data-step={step}>
        {parts.figure}
      </span>
      {parts.after === '' ? null : <span className="auction-unit">{parts.after}</span>}
    </p>
  );
}

export function LotCard(props: {
  readonly locale: Locale;
  readonly state: LotState;
  readonly number: number;
  /** The seller's own words: drawn as text only. */
  readonly item: string;
  readonly lowestBid: bigint;
  /** The best bid, or `null` while nobody has bid. */
  readonly bestBid: bigint | null;
  /** Who made the best bid, in words; `null` while nobody has bid. */
  readonly bestBidder: string | null;
  /** The least the next bid may be; `null` once bidding has ended. */
  readonly nextBid: bigint | null;
  /** The time left, in words; `null` once bidding has ended. */
  readonly timeLeft: string | null;
  /** When bidding ends, in words; `null` where no day is known (the example). */
  readonly ends: string | null;
  /** The day bidding ended, in words; `null` while bidding runs, and in the example. */
  readonly ended: string | null;
  readonly seller: string | null;
  /** One line under the figures: that this is an example, or what happens after the end. */
  readonly note: string | null;
  readonly children?: ReactNode;
}) {
  const { locale } = props;
  const bid = props.bestBid === null ? null : testXlmParts(props.bestBid, locale);
  const step = bid === null ? 'medium' : figureStep(bid.figure);
  return (
    <section className="auction-stage" data-lot-state={props.state}>
      <header className="auction-stage-head">
        <h2 className="auction-plate">{t('auction.lotTitle', locale, { number: String(props.number) })}</h2>
        <span className="auction-chip" data-state={props.state}>
          {stateWords(props.state, locale)}
        </span>
      </header>

      <div>
        <p className="auction-label">{t('auction.item', locale)}</p>
        <p className="auction-item">{props.item}</p>
      </div>

      <div className="auction-figures" data-step={step}>
        <div className="auction-figure-cell">
          <p className="auction-label">{t('auction.bestBid', locale)}</p>
          {bid === null ? <p className="auction-figure-words">{t('auction.noBidYet', locale)}</p> : <BidFigure parts={bid} step={step} />}
        </div>
        {props.timeLeft === null ? null : (
          <div className="auction-figure-cell">
            <p className="auction-label">{t('auction.timeLeft', locale)}</p>
            <p aria-live="off" className="auction-time" data-step={timeStep(props.timeLeft)} role="timer">
              {props.timeLeft}
            </p>
            {props.ends === null ? null : <p className="auction-soft">{props.ends}</p>}
          </div>
        )}
        {/* Once bidding has ended, the day it ended stands where the time left stood, a step smaller: it is words, not a clock. */}
        {props.ended === null ? null : (
          <div className="auction-figure-cell">
            <p className="auction-label">{t('auction.timeLeft', locale)}</p>
            <p className="auction-time" data-step="long">
              {props.ended}
            </p>
          </div>
        )}
      </div>

      <dl className="auction-facts">
        <div className="auction-fact">
          <dt>{t('auction.lowestBid', locale)}</dt>
          <dd>{testXlm(props.lowestBid, locale)}</dd>
        </div>
        {props.bestBidder === null ? null : (
          <div className="auction-fact">
            <dt>{t('auction.bestBidder', locale)}</dt>
            <dd>
              <span aria-hidden="true" className="auction-paddle" />
              {props.bestBidder}
            </dd>
          </div>
        )}
        {props.nextBid === null ? null : (
          <div className="auction-fact">
            <dt>{t('auction.nextBidFrom', locale)}</dt>
            <dd>{testXlm(props.nextBid, locale)}</dd>
          </div>
        )}
        {props.seller === null ? null : (
          <div className="auction-fact">
            <dt>{t('auction.seller', locale)}</dt>
            <dd>{props.seller}</dd>
          </div>
        )}
      </dl>

      {props.note === null ? null : <p className="auction-stage-note">{props.note}</p>}
      {props.children}
    </section>
  );
}

/** The lot card with no auction on it: a title, a few lines, and at most one button. */
export function StageNote(props: { readonly title: string | null; readonly children: ReactNode }) {
  return (
    <section className="auction-stage" data-lot-state="none">
      {props.title === null ? null : <h2 className="auction-stage-title">{props.title}</h2>}
      {props.children}
    </section>
  );
}
