'use client';

/**
 * The button of a wallet step, and the line that says how the step ended.
 * Both come from the kit's wallet card, so that the card and the auction's
 * forms draw a step the same way.
 */

import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { insideTellopPreview } from '../lib/stellar/freighter.ts';
import { explorerTxUrl } from '../lib/stellar/network.ts';

import { waitView } from './wallet-wait.ts';
import type { ChangeWait } from './wallet-wait.ts';

/** How a step ended, already in the reader's words. `hash` is set when the step is, or may be, on the network. */
export type Outcome = { readonly ok: boolean; readonly words: string; readonly hash: string | null };

/**
 * A wallet button: its own words at rest; while it works, a working mark and
 * its busy words instead, and under it the lines about Varial. Those sit in a
 * status area that is always there, so a screen reader hears each line once.
 */
export function ChangeButton(props: {
  readonly wait: ChangeWait | null;
  readonly locale: Locale;
  /** Whether the button rests, as it does while anything on the page is underway. */
  readonly busy: boolean;
  readonly variant?: 'outline';
  readonly className?: string;
  readonly onClick?: () => void;
  readonly type?: 'submit';
  readonly children: ReactNode;
}) {
  const view = waitView(props.wait, props.locale);
  return (
    <div className="auction-step flex flex-col items-start">
      <Button className={props.className} disabled={props.busy} onClick={props.onClick} type={props.type} variant={props.variant}>
        {view.working ? (
          <Spinner
            aria-hidden="true"
            aria-label={undefined}
            className="motion-reduce:animate-none"
            data-icon="inline-start"
            role={undefined}
          />
        ) : null}
        {view.step ?? props.children}
      </Button>
      <div aria-atomic="false" role="status">
        {view.lines.map((line) => (
          <p className="m-0 mt-2 text-sm text-muted-foreground" key={line}>
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}

/** How the last step ended: plain words when it went through, an alert when it did not, and the explorer link outside the preview. */
export function OutcomeLine({ outcome, locale }: { readonly outcome: Outcome | null; readonly locale: Locale }) {
  if (outcome === null) return null;
  const link = outcome.hash !== null && !insideTellopPreview() ? explorerTxUrl(outcome.hash) : null;
  return (
    <div className="flex flex-col items-start gap-2">
      {outcome.ok ? (
        <p className="auction-outcome" data-kind="done" role="status">
          {outcome.words}
        </p>
      ) : (
        <p className="auction-outcome" data-kind="refusal" role="alert">
          {outcome.words}
        </p>
      )}
      {link === null ? null : (
        <a className="text-sm underline underline-offset-4" href={link} rel="noopener noreferrer" target="_blank">
          {t('wallet.seeOnExplorer', locale)}
        </a>
      )}
    </div>
  );
}
