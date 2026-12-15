/**
 * The short list of finished auctions, newest first, as the contract keeps
 * it. An auction somebody won says for how much and to which wallet; one
 * nobody bid on says that it just closed.
 */

import { formatDate } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { AUCTION_LIMITS } from '../lib/stellar/auction.ts';
import type { Auction } from '../lib/stellar/auction.ts';

import { resultWords } from './auction-words.ts';

export function AuctionHistory(props: { readonly history: readonly Auction[]; readonly connected: string | null; readonly locale: Locale }) {
  const { history, locale } = props;
  return (
    <section aria-labelledby="auction-history-title" className="auction-history auction-order-history">
      <h2 className="auction-section-title" id="auction-history-title">
        {t('auction.historyTitle', locale)}
      </h2>
      <p className="auction-soft">{t('auction.historyNote', locale, { count: String(AUCTION_LIMITS.historyMost) })}</p>
      {history.length === 0 ? (
        <p className="auction-history-empty">{t('auction.historyEmpty', locale)}</p>
      ) : (
        <ol className="auction-history-list">
          {history.map((auction) => (
            <li key={auction.number}>
              <span className="auction-label">{t('auction.lotTitle', locale, { number: String(auction.number) })}</span>
              <span className="auction-history-item">{auction.item}</span>
              <span className="auction-history-result">{resultWords(auction, props.connected, locale)}</span>
              <span className="auction-soft auction-history-day">{t('auction.endedOn', locale, { date: formatDate(new Date(auction.endsAt * 1000), locale) })}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
