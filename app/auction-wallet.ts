'use client';

/**
 * The page's one wallet: what is known about the person's Varial (formerly
 * Freighter), and the two things a person does with it before any auction
 * call, connect it and get free test XLM.
 *
 * This is the kit's wallet flow, moved out of the wallet card so that the card
 * (`wallet-card.tsx`) and the auction (`auction-house.tsx`) read the same
 * wallet. Nothing here knows about the auction.
 *
 * As the page loads, the one wallet call is `freighterStatus()`, and only its
 * `available` is used. The balance is read only after the person connects.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { connectWallet, freighterStatus, insideTellopPreview } from '../lib/stellar/freighter.ts';
import type { ConnectResult } from '../lib/stellar/freighter.ts';
import { fundWithTestMoney } from '../lib/stellar/friendbot.ts';
import { loadBalances } from '../lib/stellar/horizon.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { watchChanges } from './wallet-wait.ts';
import type { ChangeWait } from './wallet-wait.ts';

/** The person's wallet, as far as the page has found out. */
export type Wallet =
  /** Not looked yet: the first paint, on the server and in the browser alike. */
  | { readonly kind: 'checking' }
  /** Inside Tellop's preview, where no wallet can run. */
  | { readonly kind: 'preview' }
  /** No Varial in this browser. */
  | { readonly kind: 'missing' }
  /** Varial is here; the person has not connected it on this visit. */
  | { readonly kind: 'ready'; readonly problem: StellarProblem | null }
  /** Waiting for the person to answer Varial. */
  | { readonly kind: 'connecting' }
  | { readonly kind: 'wrong-network'; readonly address: string; readonly busy: boolean }
  | { readonly kind: 'connected'; readonly address: string };

/** The connected wallet's test XLM. */
export type Balance =
  | { readonly kind: 'reading' }
  | { readonly kind: 'not-funded' }
  | { readonly kind: 'funded'; readonly testMoney: string }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

/** Everything the wallet card draws and the auction needs to know. */
export type WalletHold = {
  readonly wallet: Wallet;
  readonly balance: Balance;
  /** Whether a change is underway anywhere on the page: every button rests while it is. */
  readonly busy: boolean;
  readonly setBusy: (busy: boolean) => void;
  readonly connect: () => void;
  readonly connectWait: ChangeWait | null;
  readonly getTestMoney: () => void;
  readonly fundingWait: ChangeWait | null;
  readonly fundingProblem: StellarProblem | null;
  /** The words after free test XLM arrived, with the payment's id for the explorer link. */
  readonly funded: { readonly words: string; readonly hash: string | null } | null;
  /** Reads the connected wallet's test XLM again; `keep` leaves the last figure showing meanwhile. */
  readonly readBalance: (keep: boolean) => void;
};

/** The wallet after Varial answered a connect. Pure. */
export function afterConnect(answer: ConnectResult): Wallet {
  if (answer.ok) return { kind: 'connected', address: answer.address };
  if (answer.reason === 'wrong-network') return { kind: 'wrong-network', address: answer.address, busy: false };
  if (answer.reason === 'wallet-missing') return { kind: 'missing' };
  if (answer.reason === 'open-in-browser') return { kind: 'preview' };
  return { kind: 'ready', problem: answer.reason };
}

/** A wallet address shortened for reading: its first and last four characters. */
export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/**
 * One button's wait (`wallet-wait.ts`): followed while the button is on the
 * page, and ended however its work ends.
 */
export function useWait() {
  const [wait, setWait] = useState<ChangeWait | null>(null);
  const [watch] = useState(() => watchChanges(setWait));
  useEffect(() => {
    watch.start();
    return watch.stop;
  }, [watch]);
  return { wait, run: watch.run };
}

/** The page's wallet, held for as long as the page is open. */
export function useWallet(locale: Locale): WalletHold {
  const [wallet, setWallet] = useState<Wallet>({ kind: 'checking' });
  const [balance, setBalance] = useState<Balance>({ kind: 'reading' });
  const [fundingProblem, setFundingProblem] = useState<StellarProblem | null>(null);
  const [funded, setFunded] = useState<WalletHold['funded']>(null);
  const [busy, setBusy] = useState(false);
  const connectWait = useWait();
  const fundingWait = useWait();
  const balanceTurn = useRef(0);

  useEffect(() => {
    if (insideTellopPreview()) {
      setWallet({ kind: 'preview' });
      return undefined;
    }
    let wanted = true;
    void freighterStatus().then((status) => {
      if (wanted) setWallet(status.available ? { kind: 'ready', problem: null } : { kind: 'missing' });
    });
    return () => {
      wanted = false;
    };
  }, []);

  const readBalanceOf = useCallback((address: string, keep: boolean) => {
    balanceTurn.current += 1;
    const turn = balanceTurn.current;
    if (!keep) setBalance({ kind: 'reading' });
    void loadBalances(address).then((answer) => {
      // A later read has started: this answer is about an older moment.
      if (turn !== balanceTurn.current) return;
      if (!answer.ok) setBalance({ kind: 'problem', reason: answer.reason });
      else setBalance(answer.state === 'funded' ? { kind: 'funded', testMoney: answer.testMoney } : { kind: 'not-funded' });
    });
  }, []);

  const connect = async () => {
    setWallet(wallet.kind === 'wrong-network' ? { ...wallet, busy: true } : { kind: 'connecting' });
    const answer = await connectWait.run((onStage) => {
      onStage('connecting');
      return connectWallet();
    });
    const next = afterConnect(answer);
    setWallet(next);
    if (next.kind === 'connected') readBalanceOf(next.address, false);
  };

  const getTestMoney = async () => {
    if (wallet.kind !== 'connected') return;
    const { address } = wallet;
    setFundingProblem(null);
    const answer = await fundingWait.run((onStage) => {
      onStage('funding');
      return fundWithTestMoney(address);
    }, setBusy);
    setFundingProblem(answer.ok ? null : answer.reason);
    if (!answer.ok) return;
    if (answer.state === 'funded') setFunded({ words: t('wallet.funded', locale), hash: answer.hash });
    readBalanceOf(address, true);
  };

  return {
    wallet,
    balance,
    busy,
    setBusy,
    connect: () => void connect(),
    connectWait: connectWait.wait,
    getTestMoney: () => void getTestMoney(),
    fundingWait: fundingWait.wait,
    fundingProblem,
    funded,
    readBalance: (keep) => {
      if (wallet.kind === 'connected') readBalanceOf(wallet.address, keep);
    },
  };
}
