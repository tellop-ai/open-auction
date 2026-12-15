'use client';

/**
 * The auction's working part, laid out from what the page knows. On the left
 * the lot card with the auction on it, and under it the finished auctions.
 * On the right the rail: the wallet, the connected wallet's place
 * (`auction-place.tsx`) and whatever the page hands in as `aside` (how the
 * auction works). It holds nothing itself and asks nothing of the network;
 * `auction-house.tsx` does both.
 *
 * Before the contract is published it draws an example auction with the
 * publish guide under it instead, with no network at all.
 */

import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

import { formatDate, formatTime } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { leastBid } from '../lib/stellar/auction.ts';
import type { Auction } from '../lib/stellar/auction.ts';

import { EXAMPLE_AUCTION } from './auction-example.ts';
import { AuctionHistory } from './auction-history.tsx';
import { LotCard, StageNote } from './auction-lot.tsx';
import { PlaceCard } from './auction-place.tsx';
import type { PlaceProps } from './auction-place.tsx';
import { countdownOf, phaseOf } from './auction-view.ts';
import type { House, Phase, Reading } from './auction-view.ts';
import { shortAddress } from './auction-wallet.ts';
import { countdownWords, resultWords, walletWords } from './auction-words.ts';
import { PublishGuide } from './publish-guide.tsx';
import { problemWords } from './stellar-problems.ts';
import { WalletCard } from './wallet-card.tsx';

export type FloorProps = PlaceProps & {
  /** The published contract's address, or `null` before it is published. */
  readonly contractId: string | null;
  readonly testMoneyContract: string;
  readonly reading: Reading;
  /** The page's own clock, in seconds since 1970; `null` until the page is in the browser. */
  readonly now: number | null;
  readonly onReadAgain: () => void;
  /** What stands at the foot of the rail: the page's own words on how the auction works. */
  readonly aside?: ReactNode;
};

function ExampleLot({ locale }: { readonly locale: Locale }) {
  return (
    <LotCard
      bestBid={EXAMPLE_AUCTION.bestBid}
      bestBidder={t('auction.exampleBidder', locale)}
      ended={null}
      ends={null}
      item={t('auction.exampleItem', locale)}
      locale={locale}
      lowestBid={EXAMPLE_AUCTION.lowestBid}
      nextBid={EXAMPLE_AUCTION.nextBid}
      note={t('auction.exampleNote', locale)}
      number={EXAMPLE_AUCTION.number}
      seller={null}
      state="example"
      timeLeft={countdownWords(EXAMPLE_AUCTION.left, locale)}
    />
  );
}

function ReadAgain(props: { readonly again: boolean; readonly busy: boolean; readonly locale: Locale; readonly onReadAgain: () => void }) {
  return (
    <div>
      <Button disabled={props.again || props.busy} onClick={props.onReadAgain} size="sm" variant="outline">
        {props.again ? t('auction.readingShort', props.locale) : t('auction.readAgain', props.locale)}
      </Button>
    </div>
  );
}

/** The running auction on the stage: open for bids with its countdown, or ended and waiting to be settled. */
function RunningLot(props: {
  readonly auction: Auction;
  readonly house: House;
  readonly phase: Phase;
  readonly now: number;
  readonly connected: string | null;
  readonly locale: Locale;
  readonly children: ReactNode;
}) {
  const { auction, locale } = props;
  const open = props.phase === 'open';
  const end = new Date(auction.endsAt * 1000);
  const endedWords = auction.bestBidder === null ? t('auction.endedNoBid', locale) : t('auction.endedWithBid', locale);
  return (
    <LotCard
      bestBid={auction.bestBidder === null ? null : auction.bestBid}
      bestBidder={auction.bestBidder === null ? null : walletWords(auction.bestBidder, props.connected, locale)}
      ended={open ? null : t('auction.endedOn', locale, { date: formatDate(end, locale) })}
      ends={t('auction.endsAt', locale, { date: formatDate(end, locale), time: formatTime(end, locale) })}
      item={auction.item}
      locale={locale}
      lowestBid={auction.lowestBid}
      nextBid={open ? leastBid(auction, props.house.bidStep) : null}
      note={open ? null : endedWords}
      number={auction.number}
      seller={shortAddress(props.house.seller)}
      state={open ? 'open' : 'ended'}
      timeLeft={open ? countdownWords(countdownOf(auction.endsAt, props.now), locale) : null}
    >
      {props.children}
    </LotCard>
  );
}

/** The stage once the contract is published: what was read, or why nothing could be. */
function LiveStage(props: {
  readonly reading: Reading;
  readonly now: number | null;
  readonly connected: string | null;
  readonly busy: boolean;
  readonly locale: Locale;
  readonly onReadAgain: () => void;
}) {
  const { reading, locale } = props;
  if (reading.kind === 'gone') {
    return (
      <StageNote title={t('auction.goneTitle', locale)}>
        <p className="auction-stage-line">{problemWords('contract-not-found', locale)}</p>
        <p className="auction-stage-line">{t('auction.goneHow', locale)}</p>
        <ReadAgain again={false} busy={props.busy} locale={locale} onReadAgain={props.onReadAgain} />
      </StageNote>
    );
  }
  if (reading.kind === 'problem') {
    return (
      <StageNote title={t('auction.problemTitle', locale)}>
        <p className="auction-stage-line" role="alert">
          {problemWords(reading.reason, locale)}
        </p>
        <ReadAgain again={false} busy={props.busy} locale={locale} onReadAgain={props.onReadAgain} />
      </StageNote>
    );
  }
  if (reading.kind === 'reading' || props.now === null) {
    return (
      <StageNote title={null}>
        <p className="auction-stage-reading" role="status">
          <Spinner aria-hidden="true" aria-label={undefined} className="motion-reduce:animate-none" role={undefined} />
          {t('auction.reading', locale)}
        </p>
      </StageNote>
    );
  }
  const { house } = reading;
  const again = <ReadAgain again={reading.again} busy={props.busy} locale={locale} onReadAgain={props.onReadAgain} />;
  if (house.auction === null) {
    const last = house.history[0];
    return (
      <StageNote title={null}>
        <p className="auction-stage-lead">{last === undefined ? t('auction.noneYet', locale) : t('auction.noneNow', locale)}</p>
        {last === undefined ? null : (
          <div className="auction-last">
            <p className="auction-label">{t('auction.lastResult', locale)}</p>
            <p className="auction-stage-line">
              {t('auction.lotTitle', locale, { number: String(last.number) })}: {last.item}
            </p>
            <p className="auction-stage-line">{resultWords(last, props.connected, locale)}</p>
          </div>
        )}
        <dl className="auction-facts">
          <div className="auction-fact">
            <dt>{t('auction.seller', locale)}</dt>
            <dd>{shortAddress(house.seller)}</dd>
          </div>
        </dl>
        {again}
      </StageNote>
    );
  }
  return (
    <RunningLot
      auction={house.auction}
      connected={props.connected}
      house={house}
      locale={locale}
      now={props.now}
      phase={phaseOf(house.auction, props.now)}
    >
      {again}
    </RunningLot>
  );
}

export function AuctionFloor(props: FloorProps) {
  const { locale, contractId, hold, reading, now } = props;
  const connected = hold.wallet.kind === 'connected' ? hold.wallet.address : null;

  if (contractId === null) {
    return (
      <section className="auction-floor">
        <div className="auction-floor-stage">
          <ExampleLot locale={locale} />
          <PublishGuide locale={locale} testMoneyContract={props.testMoneyContract} />
        </div>
        <div className="auction-floor-desk">
          <WalletCard hold={hold} locale={locale} />
          {props.aside}
        </div>
      </section>
    );
  }

  const house = reading.kind === 'ready' && now !== null ? reading.house : null;
  return (
    <section className="auction-floor">
      <div className="auction-floor-stage">
        <LiveStage busy={hold.busy} connected={connected} locale={locale} now={now} onReadAgain={props.onReadAgain} reading={reading} />
        {house === null ? null : <AuctionHistory connected={connected} history={house.history} locale={locale} />}
      </div>
      <div className="auction-floor-desk">
        <WalletCard hold={hold} locale={locale} />
        {house === null || now === null ? null : <PlaceCard {...props} contractId={contractId} house={house} phase={phaseOf(house.auction, now)} />}
        {props.aside}
      </div>
    </section>
  );
}
