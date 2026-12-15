'use client';

/**
 * What the page shows in place of the auction's controls until the contract
 * is published: who publishes it and where, and what goes into each of its
 * two values (`stellar/contracts/auction.values.json`). Each value stands
 * under the name Tellop's Stellar page gives it, which is the same in every
 * language: `owner` reads "Owner" there, and `money_contract` reads "Money
 * contract". Getting the app empties every address in the values, so the test
 * money's address is shown here for copying. It comes from the kit's own
 * constant, handed down by the server page; it is never typed into this app.
 */

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

type Copy = 'not-yet' | 'copied' | 'failed';

export function PublishGuide({ locale, testMoneyContract }: { readonly locale: Locale; readonly testMoneyContract: string }) {
  const [copy, setCopy] = useState<Copy>('not-yet');

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(testMoneyContract);
      setCopy('copied');
    } catch {
      // A browser may refuse: the address stays on the page to select by hand.
      setCopy('failed');
    }
  };

  return (
    <Card className="auction-paper auction-guide">
      <CardHeader>
        <h2 className="auction-section-title">{t('auction.notPublishedTitle', locale)}</h2>
        <CardDescription>{t('auction.notPublished', locale)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <p className="m-0">{t('auction.valuesIntro', locale)}</p>
        <dl className="auction-values">
          <div>
            <dt>{t('auction.valueOwnerName', locale)}</dt>
            <dd>{t('auction.valueOwner', locale)}</dd>
          </div>
          <div>
            <dt>{t('auction.valueMoneyName', locale)}</dt>
            <dd>
              {t('auction.valueMoney', locale)}
              <p className="auction-values-label">{t('auction.testMoneyAddress', locale)}</p>
              <p className="auction-address">{testMoneyContract}</p>
              <Button onClick={() => void copyAddress()} variant="outline">
                {t('auction.copyAction', locale)}
              </Button>
              <p className="m-0 mt-2 text-sm text-muted-foreground" role="status">
                {copy === 'copied' ? t('auction.copied', locale) : null}
                {copy === 'failed' ? t('auction.copyFailed', locale) : null}
              </p>
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}
