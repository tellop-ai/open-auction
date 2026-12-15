import { Badge } from '@/components/ui/badge';

import { getLocale, t } from '../lib/i18n/index.js';
import { TEST_MONEY_CONTRACT } from '../lib/stellar/deployment.ts';
import { loadContractRecord } from '../lib/stellar/server.ts';

import { AuctionHouse } from './auction-house.tsx';

/**
 * The first page: Open Auction, one auction at a time on Stellar's test
 * network. It opens with a masthead (the test network, the test money line,
 * the name and what the app is), then the working part. How it works, in
 * four steps under what the app shows about Stellar, is written here and
 * handed to the working part, which draws it at the foot of its rail.
 *
 * `data-tellop-app-marker` is what Tellop looks for to know the page really
 * drew: keep it on the outermost element.
 *
 * The auction's contract is in `contracts/auction/`. Its address comes only
 * from its record, which Tellop writes when the person publishes it: this
 * page reads that record on every request (never imports it) and hands the
 * address, or `null` before publishing, to the one client part. The test
 * money's address for the publish guide comes from the kit's own constant.
 * The server reaches no network.
 */
export const dynamic = 'force-dynamic';

export default async function Page() {
  const locale = getLocale();
  const record = await loadContractRecord('auction');
  const contractId = record.published ? record.contractId : null;

  const how = (
    <section aria-labelledby="auction-how-title" className="auction-how">
      <h2 className="auction-section-title" id="auction-how-title">
        {t('auction.howTitle', locale)}
      </h2>
      <p className="auction-how-lead">{t('auction.introStellar', locale)}</p>
      <ol className="auction-steps">
        <li>{t('auction.howOpen', locale)}</li>
        <li>{t('auction.howBid', locale)}</li>
        <li>{t('auction.howOutbid', locale)}</li>
        <li>{t('auction.howSettle', locale)}</li>
      </ol>
    </section>
  );

  return (
    <main className="auction-page" data-tellop-app-marker="ok">
      <div className="auction-shell">
        <header className="auction-masthead">
          <div className="auction-masthead-line">
            <Badge className="auction-badge" variant="outline">
              {t('stellar.testNetwork', locale)}
            </Badge>
            <p className="auction-masthead-note">{t('stellar.testMoneyApp', locale)}</p>
          </div>
          <div className="auction-masthead-title">
            <h1 className="auction-title">{t('app.title', locale)}</h1>
            <p className="auction-lead">{t('app.tagline', locale)}</p>
          </div>
        </header>

        <AuctionHouse aside={how} contractId={contractId} locale={locale} testMoneyContract={TEST_MONEY_CONTRACT} />
      </div>
    </main>
  );
}
