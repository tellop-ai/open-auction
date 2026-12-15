'use client';

/**
 * Where the connected wallet stands in the auction: one line while it cannot
 * take part, else the one step it may take now (open, bid, settle), what the
 * contract keeps for it, and how its last step ended. A step is drawn only
 * where a press can go through; where it cannot, one line says why.
 */

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { AuctionChange } from '../lib/stellar/auction.ts';

import { BidForm, CollectStep, OpenForm, SettleStep } from './auction-forms.tsx';
import type { StepProps } from './auction-forms.tsx';
import { OutcomeLine } from './auction-step-button.tsx';
import type { Outcome } from './auction-step-button.tsx';
import { placeOf, standOf, wonLast } from './auction-view.ts';
import type { House, Kept, Phase, Stand } from './auction-view.ts';
import { shortAddress } from './auction-wallet.ts';
import type { WalletHold } from './auction-wallet.ts';
import { testXlm } from './auction-words.ts';
import { problemWords } from './stellar-problems.ts';

export type PlaceProps = {
  readonly locale: Locale;
  readonly hold: WalletHold;
  /** What the contract keeps for the connected wallet. */
  readonly kept: Kept;
  /** How the last step ended; `null` before any, and while one is tried. */
  readonly outcome: Outcome | null;
  readonly onKeptAgain: () => void;
  readonly onStart: () => void;
  readonly onEnded: (change: AuctionChange, doneWords: string) => void;
};

/** The line for the wallet that holds the highest bid, behind the paddle mark the lot card gives the highest bidder. */
function LeadLine({ amount, locale }: { readonly amount: bigint; readonly locale: Locale }) {
  return (
    <p className="auction-lead-line">
      <span aria-hidden="true" className="auction-paddle" />
      {t('auction.youLead', locale, { amount: testXlm(amount, locale) })}
    </p>
  );
}

/** The one step the connected wallet may take, with a line on where it stands. */
function PlaceSteps(props: {
  readonly house: House;
  readonly phase: Phase;
  readonly stand: Extract<Stand, { readonly kind: 'ready' }>;
  readonly kept: Kept;
  readonly step: StepProps;
  readonly onKeptAgain: () => void;
}) {
  const { house, stand, kept, step } = props;
  const { locale } = step;
  const place = placeOf(house, props.phase, stand.address, stand.holds);
  const won = wonLast(house, stand.address);
  return (
    <>
      {place.kind === 'open-auction' ? (
        <>
          <p className="m-0">{t('auction.youAreSeller', locale)}</p>
          <OpenForm {...step} />
        </>
      ) : null}
      {place.kind === 'seller-waits' ? (
        <>
          <p className="m-0">{t('auction.youAreSeller', locale)}</p>
          <p className="m-0">{t('auction.sellerWaits', locale)}</p>
        </>
      ) : null}
      {place.kind === 'bid' && house.auction !== null ? (
        <>
          {place.leads ? (
            <LeadLine amount={house.auction.bestBid} locale={locale} />
          ) : (
            <p className="m-0">{t('auction.youCanBid', locale, { amount: testXlm(place.least, locale) })}</p>
          )}
          <BidForm {...step} holds={stand.holds} key={house.auction.number} leads={place.leads} least={place.least} />
        </>
      ) : null}
      {place.kind === 'holds-too-little' && house.auction !== null ? (
        <>
          {place.leads ? <LeadLine amount={house.auction.bestBid} locale={locale} /> : null}
          <p className="m-0">
            {place.leads
              ? t('auction.raiseNeedsMore', locale, { least: testXlm(place.least, locale), holds: testXlm(place.holds, locale) })
              : t('auction.bidNeedsMore', locale, { least: testXlm(place.least, locale), holds: testXlm(place.holds, locale) })}
          </p>
        </>
      ) : null}
      {place.kind === 'settle' ? <SettleStep {...step} seller={place.seller} /> : null}
      {place.kind === 'wait-for-seller' ? (
        <p className="m-0">{t('auction.waitForSeller', locale, { wallet: shortAddress(house.seller) })}</p>
      ) : null}
      {won === null ? null : (
        <p className="m-0">{t('auction.youWonLast', locale, { number: String(won.number), amount: testXlm(won.bestBid, locale) })}</p>
      )}
      {kept.kind === 'known' && kept.amount > BigInt(0) ? <CollectStep {...step} kept={kept.amount} /> : null}
      {kept.kind === 'problem' ? (
        <div className="flex flex-col items-start gap-3">
          <p className="auction-outcome" data-kind="refusal" role="alert">
            {t('auction.keptUnknown', locale)} {problemWords(kept.reason, locale)}
          </p>
          <Button disabled={step.busy} onClick={props.onKeptAgain} variant="outline">
            {t('wallet.tryAgain', locale)}
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** Where the connected wallet stands: one line while it cannot take part, else its step. */
export function PlaceCard(props: PlaceProps & { readonly contractId: string; readonly house: House; readonly phase: Phase }) {
  const { locale, hold } = props;
  const stand = standOf(hold.wallet, hold.balance);
  return (
    <Card className="auction-paper auction-slip" data-auction-place={stand.kind}>
      <CardHeader>
        <h2 className="auction-section-title">{t('auction.placeTitle', locale)}</h2>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {/* Inside Tellop's preview the wallet's own part, just above this one, says how to open the app in a browser. It is said once. */}
        {stand.kind === 'preview' || stand.kind === 'needs-wallet' ? <p className="m-0">{t('auction.placeNeedsWallet', locale)}</p> : null}
        {stand.kind === 'no-test-money' ? <p className="m-0">{t('auction.placeNoTestMoney', locale)}</p> : null}
        {stand.kind === 'ready' ? (
          <PlaceSteps
            house={props.house}
            kept={props.kept}
            onKeptAgain={props.onKeptAgain}
            phase={props.phase}
            stand={stand}
            step={{
              contractId: props.contractId,
              wallet: stand.address,
              locale,
              busy: hold.busy,
              onBusy: hold.setBusy,
              onStart: props.onStart,
              onEnded: props.onEnded,
            }}
          />
        ) : null}
        <OutcomeLine locale={locale} outcome={props.outcome} />
      </CardContent>
    </Card>
  );
}
