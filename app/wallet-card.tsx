'use client';

/**
 * The wallet card: the kit's own, drawn from the page's one wallet
 * (`auction-wallet.ts`). It shows every wallet state in the kit's words: inside
 * Tellop's preview, no Varial in this browser, not connected, another
 * network, no test XLM yet (with the free test XLM button), and connected.
 * The kit's form for sending test XLM to an address is not here: an auction
 * has no use for it.
 */

import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { balanceToStroops, formatTestMoney } from '../lib/stellar/network.ts';

import { ChangeButton, OutcomeLine } from './auction-step-button.tsx';
import { problemWords } from './stellar-problems.ts';
import { shortAddress } from './auction-wallet.ts';
import type { WalletHold } from './auction-wallet.ts';

const VARIAL_SITE = 'https://varialwallet.com/';

/** A balance as the network writes it ("12.5000000"), in words: "12.5 test XLM". */
function balanceWords(amount: string, locale: Locale): string {
  const stroops = balanceToStroops(amount);
  const readable = stroops === null ? amount : formatDecimal(formatTestMoney(stroops), locale);
  return t('stellar.testMoney', locale, { amount: readable });
}

export function WalletCard({ hold, locale }: { readonly hold: WalletHold; readonly locale: Locale }) {
  const { wallet, balance } = hold;
  // The line that says "connect your wallet" stands only while no wallet is connected.
  const hasWallet = wallet.kind === 'connected' || wallet.kind === 'wrong-network';
  return (
    <Card className="auction-paper" data-stellar-wallet-panel="">
      <CardHeader>
        <h2 className="auction-section-title">{t('wallet.title', locale)}</h2>
        {hasWallet ? null : <CardDescription>{t('auction.walletIntro', locale)}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {wallet.kind === 'checking' ? (
          <p className="m-0 text-muted-foreground" role="status">
            {t('wallet.checking', locale)}
          </p>
        ) : null}

        {wallet.kind === 'preview' ? <p className="m-0">{problemWords('open-in-browser', locale)}</p> : null}

        {wallet.kind === 'missing' ? (
          <div className="flex flex-col items-start gap-3">
            <p className="m-0">{problemWords('wallet-missing', locale)}</p>
            {/* What the person can do stands first, as a link in the ink button's look; the connect button rests beside it. */}
            <div className="auction-actions">
              <a className={buttonVariants({ className: 'auction-ink-button auction-link-button' })} href={VARIAL_SITE} rel="noopener noreferrer" target="_blank">
                {t('wallet.getFreighter', locale)}
              </a>
              <Button className="auction-ink-button" disabled>
                {t('wallet.connect', locale)}
              </Button>
            </div>
          </div>
        ) : null}

        {wallet.kind === 'ready' || wallet.kind === 'connecting' ? (
          <div className="flex flex-col items-start gap-3">
            {wallet.kind === 'ready' && wallet.problem !== null ? (
              <p className="auction-outcome" data-kind="refusal" role="alert">
                {problemWords(wallet.problem, locale)}
              </p>
            ) : null}
            <ChangeButton busy={wallet.kind === 'connecting'} className="auction-ink-button" locale={locale} onClick={hold.connect} wait={hold.connectWait}>
              {t('wallet.connect', locale)}
            </ChangeButton>
          </div>
        ) : null}

        {wallet.kind === 'wrong-network' ? (
          <div className="flex flex-col items-start gap-3">
            <dl className="auction-facts self-stretch">
              <div className="auction-fact">
                <dt>{t('wallet.address', locale)}</dt>
                <dd title={wallet.address}>{shortAddress(wallet.address)}</dd>
              </div>
            </dl>
            <p className="m-0" role="alert">
              {t('wallet.wrongNetwork', locale)}
            </p>
            <ChangeButton busy={wallet.busy} locale={locale} onClick={hold.connect} variant="outline" wait={hold.connectWait}>
              {t('wallet.checkAgain', locale)}
            </ChangeButton>
          </div>
        ) : null}

        {wallet.kind === 'connected' ? (
          <>
            <dl className="auction-facts">
              <div className="auction-fact">
                <dt>{t('wallet.address', locale)}</dt>
                <dd title={wallet.address}>{shortAddress(wallet.address)}</dd>
              </div>
              <div className="auction-fact">
                <dt>{t('wallet.balance', locale)}</dt>
                <dd>
                  {balance.kind === 'funded' ? balanceWords(balance.testMoney, locale) : null}
                  {balance.kind === 'not-funded' ? balanceWords('0', locale) : null}
                  {balance.kind === 'reading' ? (
                    <span className="text-muted-foreground" role="status">
                      {t('wallet.balanceReading', locale)}
                    </span>
                  ) : null}
                </dd>
              </div>
            </dl>

            <OutcomeLine locale={locale} outcome={hold.funded === null ? null : { ok: true, ...hold.funded }} />

            {balance.kind === 'not-funded' ? (
              <div className="flex flex-col items-start gap-3">
                {hold.fundingProblem === null ? null : (
                  <p className="auction-outcome" data-kind="refusal" role="alert">
                    {problemWords(hold.fundingProblem, locale)}
                  </p>
                )}
                <ChangeButton busy={hold.busy} className="auction-ink-button" locale={locale} onClick={hold.getTestMoney} wait={hold.fundingWait}>
                  {t('wallet.getTestMoney', locale)}
                </ChangeButton>
              </div>
            ) : null}

            {balance.kind === 'problem' ? (
              <div className="flex flex-col items-start gap-3">
                <p className="auction-outcome" data-kind="refusal" role="alert">
                  {problemWords(balance.reason, locale)}
                </p>
                <Button onClick={() => hold.readBalance(false)} variant="outline">
                  {t('wallet.tryAgain', locale)}
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
