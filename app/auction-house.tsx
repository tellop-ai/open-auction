'use client';

/**
 * The auction's working part with its memory: the page's one wallet, what was
 * read from the contract, the page's own clock for the countdown, and how the
 * last step ended. `auction-floor.tsx` draws all of it.
 *
 * What it asks of the network, and when:
 *  - as the page loads, the published contract's own reading, once
 *    (`readAuctionHouse`), and nothing at all before it is published;
 *  - after the person connects, what the contract keeps for their wallet;
 *  - after a step ends, the same readings again, once (`readsAfter`);
 *  - on a press of "Read again", those and what the wallet holds: an outbid
 *    pays the wallet back with no step of its own.
 * Never on a timer: the timer here only redraws the countdown from the end
 * the contract gave, and at zero the page shows "waits to be settled" with no
 * new read.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import type { Locale } from '../lib/i18n/index.js';
import { readAuctionHouse, readKept } from '../lib/stellar/auction.ts';
import type { AuctionChange, AuctionHouseReading } from '../lib/stellar/auction.ts';

import { AuctionFloor } from './auction-floor.tsx';
import { readingFrom, readsAfter } from './auction-view.ts';
import type { Kept, Reading, Reads } from './auction-view.ts';
import { outcomeOf } from './auction-words.ts';
import type { Outcome } from './auction-step-button.tsx';
import { useWallet } from './auction-wallet.ts';

const UNEXPECTED: AuctionHouseReading = Object.freeze({ ok: false, reason: 'unexpected-answer' });

/** A reading that always answers: a failure nobody foresaw reads as an answer the app did not expect. */
function reads(contractId: string): Promise<AuctionHouseReading> {
  return readAuctionHouse(contractId).catch(() => UNEXPECTED);
}

/**
 * The reading as the page loads, shared while it is underway: React's strict
 * mode, on while an app is being made, mounts a new page twice, and the
 * contract is still read once.
 */
const underway = new Map<string, Promise<AuctionHouseReading>>();

function firstReading(contractId: string): Promise<AuctionHouseReading> {
  const shared = underway.get(contractId);
  if (shared !== undefined) return shared;
  const reading = reads(contractId).finally(() => underway.delete(contractId));
  underway.set(contractId, reading);
  return reading;
}

/** The page's own clock, in whole seconds since 1970. */
const clock = (): number => Math.floor(Date.now() / 1000);

export function AuctionHouse(props: {
  readonly contractId: string | null;
  readonly testMoneyContract: string;
  readonly locale: Locale;
  /** The page's own words on how the auction works: drawn at the foot of the rail, as they are. */
  readonly aside?: ReactNode;
}) {
  const { contractId, locale } = props;
  const hold = useWallet(locale);
  const [reading, setReading] = useState<Reading>({ kind: 'reading' });
  const [keptFor, setKeptFor] = useState<{ readonly wallet: string | null; readonly kept: Kept }>({ wallet: null, kept: { kind: 'unknown' } });
  const [now, setNow] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const houseTurn = useRef(0);
  const keptTurn = useRef(0);

  const takeHouse = useCallback(async (asked: Promise<AuctionHouseReading>) => {
    houseTurn.current += 1;
    const turn = houseTurn.current;
    // The last auction stays on the stage while it is read again.
    setReading((last) => (last.kind === 'ready' ? { ...last, again: true } : { kind: 'reading' }));
    const answer = await asked;
    // A later read has started: this answer is about an older moment.
    if (turn === houseTurn.current) setReading(readingFrom(answer));
  }, []);

  const takeKept = useCallback(
    async (wallet: string) => {
      if (contractId === null) return;
      keptTurn.current += 1;
      const turn = keptTurn.current;
      const answer = await readKept(contractId, wallet).catch(() => null);
      if (turn !== keptTurn.current) return;
      if (answer === null) setKeptFor({ wallet, kept: { kind: 'problem', reason: 'unexpected-answer' } });
      else setKeptFor({ wallet, kept: answer.ok ? { kind: 'known', amount: answer.kept } : { kind: 'problem', reason: answer.reason } });
    },
    [contractId],
  );

  useEffect(() => {
    if (contractId !== null) void takeHouse(firstReading(contractId));
  }, [contractId, takeHouse]);

  const connected = hold.wallet.kind === 'connected' ? hold.wallet.address : null;
  const answered = reading.kind === 'ready';
  useEffect(() => {
    if (connected !== null && answered) void takeKept(connected);
  }, [connected, answered, takeKept]);

  // The countdown: redrawn each second while bids are open, from the page's own clock.
  const endsAt = reading.kind === 'ready' && reading.house.auction !== null ? reading.house.auction.endsAt : null;
  useEffect(() => {
    setNow(clock());
    if (endsAt === null) return undefined;
    const timer = setInterval(() => {
      const at = clock();
      setNow(at);
      if (at >= endsAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [endsAt]);

  /** Reads again what `again` names. Only a press or the end of a step calls this, never a timer. */
  const readAgain = (again: Reads) => {
    if (contractId === null) return;
    if (again.house) void takeHouse(reads(contractId));
    if (again.kept && connected !== null) void takeKept(connected);
    if (again.holds) hold.readBalance(true);
  };

  const onPress = () => readAgain(readsAfter('press', answered));

  const onEnded = (change: AuctionChange, doneWords: string) => {
    setOutcome(outcomeOf(change, doneWords, locale));
    readAgain(readsAfter(change, answered));
  };

  return (
    <AuctionFloor
      aside={props.aside}
      contractId={contractId}
      hold={hold}
      kept={keptFor.wallet === connected ? keptFor.kept : { kind: 'unknown' }}
      locale={locale}
      now={now}
      onEnded={onEnded}
      onKeptAgain={onPress}
      onReadAgain={onPress}
      onStart={() => setOutcome(null)}
      outcome={outcome}
      reading={reading}
      testMoneyContract={props.testMoneyContract}
    />
  );
}
