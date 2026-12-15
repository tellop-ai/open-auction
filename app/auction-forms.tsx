'use client';

/**
 * The auction's four wallet steps, each with its own button: bid, open,
 * settle and collect. A form reads what was typed against the contract's
 * limits first (`auction-view.ts`), then hands the step to the library
 * (`lib/stellar/auction.ts`), which prepares it, asks Varial and sends it.
 * How a step ended goes up through `onEnded`: the page shows the words and
 * reads the auction again.
 */

import { useId, useState } from 'react';
import type { FormEvent } from 'react';

import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { AUCTION_LIMITS, collectKept, openAuction, placeBid, settleAuction } from '../lib/stellar/auction.ts';
import type { AuctionChange } from '../lib/stellar/auction.ts';

import { readBid, readOpen } from './auction-view.ts';
import { bidProblemWords, itemProblemWords, lowestProblemWords, refusalWords, testXlm } from './auction-words.ts';
import { ChangeButton } from './auction-step-button.tsx';
import { useWait } from './auction-wallet.ts';

/** What every step needs: the contract, the connected wallet, and the page's say on when a step starts and ends. */
export type StepProps = {
  readonly contractId: string;
  readonly wallet: string;
  readonly locale: Locale;
  /** Whether a step is underway anywhere on the page: every button rests while one is. */
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  /** A step is about to be tried: the page clears what it said about the last one. */
  readonly onStart: () => void;
  /** The step ended. `doneWords` is what to say when it went through. */
  readonly onEnded: (change: AuctionChange, doneWords: string) => void;
};

/** A bid, or a higher bid from the wallet that already holds the best one. */
export function BidForm(props: StepProps & { readonly least: bigint; readonly leads: boolean; readonly holds: bigint | null }) {
  const { locale, least } = props;
  const ids = useId();
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const { wait, run } = useWait();
  const leastWords = testXlm(least, locale);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (props.busy) return;
    const bid = readBid(typed, least, props.holds, locale);
    setProblem(bid.ok ? null : bidProblemWords(bid.problem, least, locale));
    props.onStart();
    if (!bid.ok) return;
    const change = await run((onStage) => placeBid(props.contractId, props.wallet, bid.amount, onStage), props.onBusy);
    if (change.ok) setTyped('');
    props.onEnded(change, t('auction.bidPlaced', locale, { amount: testXlm(bid.amount, locale) }));
  };

  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={submit}>
      <h3 className="auction-form-title">{props.leads ? t('auction.raiseTitle', locale) : t('auction.bidTitle', locale)}</h3>
      <Field data-invalid={problem !== null}>
        <FieldLabel htmlFor={`${ids}-bid`}>{t('auction.bidAmount', locale)}</FieldLabel>
        <Input
          aria-invalid={problem !== null}
          autoComplete="off"
          disabled={wait !== null}
          id={`${ids}-bid`}
          inputMode="decimal"
          onChange={(event) => setTyped(event.target.value)}
          value={typed}
        />
        <FieldDescription>
          {props.leads ? t('auction.raiseHint', locale, { amount: leastWords }) : t('auction.bidHint', locale, { amount: leastWords })}
        </FieldDescription>
        {problem === null ? null : <FieldError>{problem}</FieldError>}
      </Field>
      <ChangeButton busy={props.busy} className="auction-bid-button" locale={locale} type="submit" wait={wait}>
        {t('auction.bidAction', locale)}
      </ChangeButton>
    </form>
  );
}

type OpenProblems = { readonly item: string | null; readonly lowest: string | null; readonly hours: string | null };

const NO_PROBLEMS: OpenProblems = Object.freeze({ item: null, lowest: null, hours: null });

/** The seller opens the next auction: what is for sale, the lowest bid and the length in hours. */
export function OpenForm(props: StepProps) {
  const { locale } = props;
  const ids = useId();
  const [item, setItem] = useState('');
  const [lowest, setLowest] = useState('');
  const [hours, setHours] = useState('');
  const [problems, setProblems] = useState<OpenProblems>(NO_PROBLEMS);
  const { wait, run } = useWait();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (props.busy) return;
    const open = readOpen({ item, lowest, hours }, locale);
    props.onStart();
    if (!open.ok) {
      setProblems({
        item: open.item === null ? null : itemProblemWords(open.item, locale),
        lowest: open.lowest === null ? null : lowestProblemWords(open.lowest, locale),
        hours: open.hours === null ? null : refusalWords('hours-out-of-range', locale),
      });
      return;
    }
    setProblems(NO_PROBLEMS);
    const change = await run((onStage) => openAuction(props.contractId, props.wallet, open.item, open.lowestBid, open.hours, onStage), props.onBusy);
    props.onEnded(change, t('auction.opened', locale));
  };

  return (
    <form className="flex flex-col gap-4" noValidate onSubmit={submit}>
      <h3 className="auction-form-title">{t('auction.openTitle', locale)}</h3>
      <Field data-invalid={problems.item !== null}>
        <FieldLabel htmlFor={`${ids}-item`}>{t('auction.openItem', locale)}</FieldLabel>
        <Input
          aria-invalid={problems.item !== null}
          autoComplete="off"
          disabled={wait !== null}
          id={`${ids}-item`}
          onChange={(event) => setItem(event.target.value)}
          value={item}
        />
        <FieldDescription>{t('auction.openItemHint', locale, { most: String(AUCTION_LIMITS.itemMostBytes) })}</FieldDescription>
        {problems.item === null ? null : <FieldError>{problems.item}</FieldError>}
      </Field>
      <Field data-invalid={problems.lowest !== null}>
        <FieldLabel htmlFor={`${ids}-lowest`}>{t('auction.openLowest', locale)}</FieldLabel>
        <Input
          aria-invalid={problems.lowest !== null}
          autoComplete="off"
          disabled={wait !== null}
          id={`${ids}-lowest`}
          inputMode="decimal"
          onChange={(event) => setLowest(event.target.value)}
          value={lowest}
        />
        <FieldDescription>{t('auction.openLowestHint', locale, { amount: testXlm(AUCTION_LIMITS.lowestBidLeast, locale) })}</FieldDescription>
        {problems.lowest === null ? null : <FieldError>{problems.lowest}</FieldError>}
      </Field>
      <Field data-invalid={problems.hours !== null}>
        <FieldLabel htmlFor={`${ids}-hours`}>{t('auction.openHours', locale)}</FieldLabel>
        <Input
          aria-invalid={problems.hours !== null}
          autoComplete="off"
          disabled={wait !== null}
          id={`${ids}-hours`}
          inputMode="numeric"
          onChange={(event) => setHours(event.target.value)}
          value={hours}
        />
        <FieldDescription>
          {t('auction.openHoursHint', locale, { least: String(AUCTION_LIMITS.hoursLeast), most: String(AUCTION_LIMITS.hoursMost) })}
        </FieldDescription>
        {problems.hours === null ? null : <FieldError>{problems.hours}</FieldError>}
      </Field>
      <ChangeButton busy={props.busy} className="auction-ink-button" locale={locale} type="submit" wait={wait}>
        {t('auction.openAction', locale)}
      </ChangeButton>
    </form>
  );
}

/** Any wallet settles the auction once bidding has ended. */
export function SettleStep(props: StepProps & { readonly seller: boolean }) {
  const { locale } = props;
  const { wait, run } = useWait();

  const settle = async () => {
    if (props.busy) return;
    props.onStart();
    const change = await run((onStage) => settleAuction(props.contractId, props.wallet, onStage), props.onBusy);
    props.onEnded(change, t('auction.settled', locale));
  };

  return (
    <div className="flex flex-col items-start gap-3">
      <p className="m-0">{props.seller ? t('auction.settleFirst', locale) : t('auction.settleExplain', locale)}</p>
      <ChangeButton busy={props.busy} className="auction-ink-button" locale={locale} onClick={() => void settle()} wait={wait}>
        {t('auction.settleAction', locale)}
      </ChangeButton>
    </div>
  );
}

/** The connected wallet collects what the contract keeps for it. Drawn only while that is more than nothing. */
export function CollectStep(props: StepProps & { readonly kept: bigint }) {
  const { locale } = props;
  const { wait, run } = useWait();
  const keptWords = testXlm(props.kept, locale);

  const collect = async () => {
    if (props.busy) return;
    props.onStart();
    const change = await run((onStage) => collectKept(props.contractId, props.wallet, onStage), props.onBusy);
    props.onEnded(change, t('auction.collected', locale, { amount: keptWords }));
  };

  return (
    <div className="auction-kept flex flex-col items-start gap-3">
      <p className="m-0">{t('auction.keptForYou', locale, { amount: keptWords })}</p>
      <ChangeButton busy={props.busy} locale={locale} onClick={() => void collect()} variant="outline" wait={wait}>
        {t('auction.collectAction', locale)}
      </ChangeButton>
    </div>
  );
}
