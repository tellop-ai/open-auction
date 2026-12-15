/**
 * What the auction's page decides to show, checked without drawing anything:
 * the phase by the page's clock, the countdown, where a wallet stands, the one
 * step it may take, what a form takes before anything is sent, and the words
 * for every reason a step can fail.
 *
 * Everything with an edge is tried exactly on it and one on each side. The
 * words are read from the real locale files, in English and in Turkish, never
 * from a copy written here. Nothing reaches the network.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { countdownOf, phaseOf, placeOf, readBid, readOpen, readingFrom, readsAfter, standOf, wonLast } from '../app/auction-view.ts';
import {
  bidProblemWords,
  changeProblemWords,
  countdownWords,
  itemProblemWords,
  lowestProblemWords,
  outcomeOf,
  refusalWords,
  testXlm,
} from '../app/auction-words.ts';
import { problemWords } from '../app/stellar-problems.ts';
import { afterConnect, shortAddress } from '../app/auction-wallet.ts';
import { MESSAGES, t } from '../lib/i18n/index.js';
import { AUCTION_LIMITS, AUCTION_REFUSALS } from '../lib/stellar/auction.ts';

import { BENEFICIARY, FRIEND, WALLET } from './fixtures/stellar/fake-network.mjs';

const LANGUAGES = ['en', 'tr'];
const XLM = 10_000_000n;
const SELLER = WALLET.publicKey();
const BIDDER = FRIEND.publicKey();
const OTHER = BENEFICIARY.publicKey();
const ENDS = 1_800_000_000;

function auction(over = {}) {
  return { number: 4, item: 'A brass ship’s clock', lowestBid: 5n * XLM, endsAt: ENDS, bestBid: 0n, bestBidder: null, ...over };
}

function house(over = {}) {
  return { seller: SELLER, bidStep: XLM, auction: null, history: [], ...over };
}

test('bids are open until the end, and the auction waits to be settled from the end on', () => {
  assert.equal(phaseOf(null, ENDS), 'none');
  assert.equal(phaseOf(auction(), ENDS - 1), 'open');
  assert.equal(phaseOf(auction(), ENDS), 'ended');
  assert.equal(phaseOf(auction(), ENDS + 1), 'ended');
});

test('the countdown counts whole parts and never goes under zero', () => {
  const parts = (left) => countdownOf(ENDS, ENDS - left);
  assert.deepEqual(parts(-5), { days: 0, hours: 0, minutes: 0, seconds: 0 });
  assert.deepEqual(parts(0), { days: 0, hours: 0, minutes: 0, seconds: 0 });
  assert.deepEqual(parts(1), { days: 0, hours: 0, minutes: 0, seconds: 1 });
  assert.deepEqual(parts(59), { days: 0, hours: 0, minutes: 0, seconds: 59 });
  assert.deepEqual(parts(60), { days: 0, hours: 0, minutes: 1, seconds: 0 });
  assert.deepEqual(parts(3_599), { days: 0, hours: 0, minutes: 59, seconds: 59 });
  assert.deepEqual(parts(3_600), { days: 0, hours: 1, minutes: 0, seconds: 0 });
  assert.deepEqual(parts(86_399), { days: 0, hours: 23, minutes: 59, seconds: 59 });
  assert.deepEqual(parts(86_400), { days: 1, hours: 0, minutes: 0, seconds: 0 });
  // The longest auction the contract takes: 168 hours.
  assert.deepEqual(parts(AUCTION_LIMITS.hoursMost * 3_600), { days: 7, hours: 0, minutes: 0, seconds: 0 });
});

test('the time left reads from its largest part, in both languages', () => {
  const words = (left, locale) => countdownWords(countdownOf(ENDS, ENDS - left), locale);
  assert.equal(words(9, 'en'), '9 s');
  assert.equal(words(9, 'tr'), '9 sn');
  assert.equal(words(60, 'en'), '1 min 00 s');
  assert.equal(words(60, 'tr'), '1 dk 00 sn');
  assert.equal(words(2 * 3_600 + 14 * 60 + 9, 'en'), '2 h 14 min 09 s');
  assert.equal(words(2 * 3_600 + 14 * 60 + 9, 'tr'), '2 sa 14 dk 09 sn');
  assert.equal(words(86_400 + 3_600 + 61, 'en'), '1 d 01 h 01 min 01 s');
  assert.equal(words(86_400 + 3_600 + 61, 'tr'), '1 gün 01 sa 01 dk 01 sn');
  for (const locale of LANGUAGES) {
    for (const left of [0, 1, 59, 60, 3_599, 3_600, 86_399, 86_400]) {
      assert.ok(!/[{}]/.test(words(left, locale)), `${locale} ${left}: a value was not filled in`);
    }
  }
});

test('an amount reads as test XLM in the reader’s own way of writing numbers', () => {
  assert.equal(testXlm(125_000_000n, 'en'), '12.5 test XLM');
  assert.equal(testXlm(125_000_000n, 'tr'), '12,5 test XLM');
  assert.equal(testXlm(1n, 'en'), '0.0000001 test XLM');
  assert.equal(testXlm(12_345n * XLM, 'en'), '12,345 test XLM');
  assert.equal(testXlm(12_345n * XLM, 'tr'), '12.345 test XLM');
});

test('the library’s answer becomes the page’s reading, and a cleared test network is its own state', () => {
  const ok = readingFrom({ ok: true, seller: SELLER, bidStep: XLM, auction: auction(), history: [] });
  assert.equal(ok.kind, 'ready');
  assert.equal(ok.again, false);
  assert.equal(ok.house.seller, SELLER);
  assert.deepEqual(readingFrom({ ok: false, reason: 'contract-not-found' }), { kind: 'gone' });
  assert.deepEqual(readingFrom({ ok: false, reason: 'unreachable' }), { kind: 'problem', reason: 'unreachable' });
  assert.deepEqual(readingFrom({ ok: false, reason: 'contract-archived' }), { kind: 'problem', reason: 'contract-archived' });
});

test('a wallet stands ready only once it is connected and is not known to be empty', () => {
  const funded = { kind: 'funded', testMoney: '100.0000000' };
  assert.deepEqual(standOf({ kind: 'preview' }, funded), { kind: 'preview' });
  for (const wallet of [
    { kind: 'checking' },
    { kind: 'missing' },
    { kind: 'ready', problem: null },
    { kind: 'connecting' },
    { kind: 'wrong-network', address: BIDDER, busy: false },
  ]) {
    assert.deepEqual(standOf(wallet, funded), { kind: 'needs-wallet' }, wallet.kind);
  }
  const connected = { kind: 'connected', address: BIDDER };
  assert.deepEqual(standOf(connected, { kind: 'not-funded' }), { kind: 'no-test-money', address: BIDDER });
  assert.deepEqual(standOf(connected, funded), { kind: 'ready', address: BIDDER, holds: 100n * XLM });
  // While the balance is not known, the wallet may still try: the network says so if it holds nothing.
  assert.deepEqual(standOf(connected, { kind: 'reading' }), { kind: 'ready', address: BIDDER, holds: null });
  assert.deepEqual(standOf(connected, { kind: 'problem', reason: 'unreachable' }), { kind: 'ready', address: BIDDER, holds: null });
});

test('what Varial answers to a connect becomes the wallet’s state', () => {
  assert.deepEqual(afterConnect({ ok: true, address: BIDDER }), { kind: 'connected', address: BIDDER });
  assert.deepEqual(afterConnect({ ok: false, reason: 'wrong-network', address: BIDDER }), { kind: 'wrong-network', address: BIDDER, busy: false });
  assert.deepEqual(afterConnect({ ok: false, reason: 'wallet-missing' }), { kind: 'missing' });
  assert.deepEqual(afterConnect({ ok: false, reason: 'open-in-browser' }), { kind: 'preview' });
  assert.deepEqual(afterConnect({ ok: false, reason: 'declined' }), { kind: 'ready', problem: 'declined' });
  assert.equal(shortAddress(BIDDER), `${BIDDER.slice(0, 4)}…${BIDDER.slice(-4)}`);
  assert.equal(shortAddress('GABC'), 'GABC');
});

test('each wallet is offered only the one step that can go through', () => {
  const open = house({ auction: auction() });
  const led = house({ auction: auction({ bestBid: 7n * XLM, bestBidder: BIDDER }) });

  const plenty = 100n * XLM;

  // No auction runs: the seller opens, everybody else waits.
  assert.deepEqual(placeOf(house(), 'none', SELLER, plenty), { kind: 'open-auction' });
  assert.deepEqual(placeOf(house(), 'none', BIDDER, plenty), { kind: 'wait-for-seller' });

  // Bids are open: the seller cannot bid; another wallet bids from the lowest bid, then from the best bid and the step.
  assert.deepEqual(placeOf(open, 'open', SELLER, plenty), { kind: 'seller-waits' });
  assert.deepEqual(placeOf(open, 'open', BIDDER, plenty), { kind: 'bid', least: 5n * XLM, leads: false });
  assert.deepEqual(placeOf(led, 'open', OTHER, plenty), { kind: 'bid', least: 8n * XLM, leads: false });
  assert.deepEqual(placeOf(led, 'open', BIDDER, plenty), { kind: 'bid', least: 8n * XLM, leads: true });

  // Bidding has ended: anyone settles, the seller too, and nobody bids.
  assert.deepEqual(placeOf(led, 'ended', SELLER, plenty), { kind: 'settle', seller: true });
  assert.deepEqual(placeOf(led, 'ended', BIDDER, plenty), { kind: 'settle', seller: false });
  assert.deepEqual(placeOf(open, 'ended', OTHER, plenty), { kind: 'settle', seller: false });
});

test('a wallet is offered the bid form only when it holds at least the least next bid', () => {
  const open = house({ auction: auction() });
  const led = house({ auction: auction({ bestBid: 7n * XLM, bestBidder: BIDDER }) });

  // The first bid is at least 5 test XLM: one stroop under it is no form, exactly it and one over are.
  assert.deepEqual(placeOf(open, 'open', BIDDER, 5n * XLM - 1n), { kind: 'holds-too-little', least: 5n * XLM, holds: 5n * XLM - 1n, leads: false });
  assert.deepEqual(placeOf(open, 'open', BIDDER, 5n * XLM), { kind: 'bid', least: 5n * XLM, leads: false });
  assert.deepEqual(placeOf(open, 'open', BIDDER, 5n * XLM + 1n), { kind: 'bid', least: 5n * XLM, leads: false });
  assert.deepEqual(placeOf(open, 'open', BIDDER, 0n), { kind: 'holds-too-little', least: 5n * XLM, holds: 0n, leads: false });
  // Every amount such a wallet could type is refused, which is why it gets no form.
  for (const typed of ['1', '4.9999999']) assert.deepEqual(readBid(typed, 5n * XLM, 5n * XLM - 1n, 'en'), { ok: false, problem: 'below-least' });
  for (const typed of ['5', '100']) assert.deepEqual(readBid(typed, 5n * XLM, 5n * XLM - 1n, 'en'), { ok: false, problem: 'more-than-wallet' });

  // A raise needs the whole new bid in the wallet: the best bid of 7 that the contract holds does not count.
  assert.deepEqual(placeOf(led, 'open', BIDDER, 8n * XLM - 1n), { kind: 'holds-too-little', least: 8n * XLM, holds: 8n * XLM - 1n, leads: true });
  assert.deepEqual(placeOf(led, 'open', BIDDER, 8n * XLM), { kind: 'bid', least: 8n * XLM, leads: true });

  // While what the wallet holds is not known, the form is offered and the contract decides.
  assert.deepEqual(placeOf(open, 'open', BIDDER, null), { kind: 'bid', least: 5n * XLM, leads: false });
  // What a wallet holds changes nothing for the seller, for a settle or while no auction runs.
  assert.deepEqual(placeOf(open, 'open', SELLER, 0n), { kind: 'seller-waits' });
  assert.deepEqual(placeOf(open, 'ended', BIDDER, 0n), { kind: 'settle', seller: false });
  assert.deepEqual(placeOf(house(), 'none', BIDDER, 0n), { kind: 'wait-for-seller' });
});

test('the page reads again only after a press or a step, and only what that can have changed', () => {
  // "Read again": the auction, the kept amount, and what the wallet holds (an outbid pays the wallet back with no step of its own).
  assert.deepEqual(readsAfter('press', true), { house: true, kept: true, holds: true });
  // While no auction is on the page (a failed read, a cleared test network), the kept amount is read once the auction answers, not twice.
  assert.deepEqual(readsAfter('press', false), { house: true, kept: false, holds: true });
  // A step that went through changed all three.
  assert.deepEqual(readsAfter({ ok: true, hash: 'ab'.repeat(32) }, true), { house: true, kept: true, holds: true });
  // A step that was refused moved no test XLM, but the auction may have changed under it.
  assert.deepEqual(readsAfter({ ok: false, reason: 'call-refused', code: 907, hash: null }, true), { house: true, kept: true, holds: false });
  assert.deepEqual(readsAfter({ ok: false, reason: 'still-pending', hash: 'ab'.repeat(32) }, true), { house: true, kept: true, holds: false });
  // The person said no in Varial: nothing reached the network, so nothing is read.
  assert.deepEqual(readsAfter({ ok: false, reason: 'declined', hash: null }, true), { house: false, kept: false, holds: false });
});

test('the winner of the last finished auction is known, and nobody else is', () => {
  const won = auction({ number: 3, bestBid: 9n * XLM, bestBidder: BIDDER });
  const older = auction({ number: 2, bestBid: 6n * XLM, bestBidder: OTHER });
  const finished = house({ history: [won, older] });
  assert.equal(wonLast(finished, BIDDER), won);
  // Only the newest one counts.
  assert.equal(wonLast(finished, OTHER), null);
  assert.equal(wonLast(finished, SELLER), null);
  assert.equal(wonLast(house(), BIDDER), null);
  assert.equal(wonLast(house({ history: [auction({ number: 1 })] }), BIDDER), null);
});

test('a bid is read against the least next bid and against what the wallet holds', () => {
  const least = 8n * XLM;
  assert.deepEqual(readBid('7.9999999', least, null, 'en'), { ok: false, problem: 'below-least' });
  assert.deepEqual(readBid('8', least, null, 'en'), { ok: true, amount: least });
  assert.deepEqual(readBid('8.0000001', least, null, 'en'), { ok: true, amount: least + 1n });
  // A Turkish reader writes a comma.
  assert.deepEqual(readBid('8,5', least, null, 'tr'), { ok: true, amount: 85_000_000n });
  // The whole bid leaves the wallet first, so it must be there.
  assert.deepEqual(readBid('10', least, 10n * XLM, 'en'), { ok: true, amount: 10n * XLM });
  assert.deepEqual(readBid('10.0000001', least, 10n * XLM, 'en'), { ok: false, problem: 'more-than-wallet' });
  assert.deepEqual(readBid('9.9999999', least, 10n * XLM, 'en'), { ok: true, amount: 10n * XLM - 1n });
  // What is not an amount is refused as the kit refuses it.
  assert.deepEqual(readBid('', least, null, 'en'), { ok: false, problem: 'empty' });
  assert.deepEqual(readBid('ten', least, null, 'en'), { ok: false, problem: 'not-a-number' });
  assert.deepEqual(readBid('-9', least, null, 'en'), { ok: false, problem: 'not-positive' });
  assert.deepEqual(readBid('9.12345678', least, null, 'en'), { ok: false, problem: 'too-many-decimals' });
});

test('the open form is held to the contract’s limits, each exactly on its edge', () => {
  const typed = (over = {}) => ({ item: 'A brass ship’s clock', lowest: '5', hours: '24', ...over });
  assert.deepEqual(readOpen(typed(), 'en'), { ok: true, item: 'A brass ship’s clock', lowestBid: 5n * XLM, hours: 24 });
  // Spaces around the item do not count.
  assert.equal(readOpen(typed({ item: '  A lamp  ' }), 'en').item, 'A lamp');

  // The item: 1 to 160 bytes, and a letter such as "ş" is two.
  const item = (text) => readOpen(typed({ item: text }), 'en');
  assert.equal(item('').item, 'empty');
  assert.equal(item('   ').item, 'empty');
  assert.equal(item('a').ok, true);
  assert.equal(item('a'.repeat(160)).ok, true);
  assert.equal(item('a'.repeat(161)).item, 'too-long');
  assert.equal(item('ş'.repeat(80)).ok, true);
  assert.equal(item('ş'.repeat(80) + 'a').item, 'too-long');

  // The lowest bid: at least 1 test XLM.
  const lowest = (text) => readOpen(typed({ lowest: text }), 'en');
  assert.equal(lowest('0.9999999').lowest, 'too-low');
  assert.equal(lowest('1').ok, true);
  assert.equal(lowest('1.0000001').ok, true);
  assert.equal(lowest('').lowest, 'empty');
  assert.equal(lowest('0').lowest, 'not-positive');

  // The length: whole hours from 1 to 168.
  const hours = (text) => readOpen(typed({ hours: text }), 'en');
  assert.equal(hours('0').hours, 'wrong');
  assert.equal(hours('1').hours, 1);
  assert.equal(hours('2').hours, 2);
  assert.equal(hours('167').hours, 167);
  assert.equal(hours('168').hours, 168);
  assert.equal(hours('169').hours, 'wrong');
  for (const not of ['', '1.5', '1,5', '-3', '24h', '1e2', ' ']) assert.equal(hours(not).hours, 'wrong', not);
  assert.equal(hours(' 24 ').hours, 24);

  // Every field that is wrong is named at once.
  assert.deepEqual(readOpen({ item: '', lowest: '0.5', hours: '200' }, 'en'), { ok: false, item: 'empty', lowest: 'too-low', hours: 'wrong' });
});

test('every refusal the contract has reads as its own sentence, in both languages', () => {
  const names = Object.values(AUCTION_REFUSALS);
  assert.equal(names.length, 11);
  for (const locale of LANGUAGES) {
    const sentences = names.map((name) => refusalWords(name, locale));
    assert.equal(new Set(sentences).size, names.length, `${locale}: two refusals share one sentence`);
    for (const [at, sentence] of sentences.entries()) {
      assert.ok(sentence.length > 15, `${locale} ${names[at]}: ${sentence}`);
      assert.ok(!sentence.startsWith('auction.'), `${locale} ${names[at]} has no words`);
      assert.ok(!/[{}]/.test(sentence), `${locale} ${names[at]}: a value was not filled in`);
    }
  }
  // The two that name a limit name the contract's own.
  assert.ok(refusalWords('lowest-bid-too-low', 'en').includes('1 test XLM'));
  assert.ok(refusalWords('hours-out-of-range', 'en').includes('1 to 168'));
  assert.ok(refusalWords('hours-out-of-range', 'tr').includes('1 ile 168'));
  // English and Turkish are different sentences: nothing was left untranslated.
  for (const name of names) assert.notEqual(refusalWords(name, 'tr'), refusalWords(name, 'en'), name);
});

test('a step that failed says why: the contract’s own number first, the kit’s words for the rest', () => {
  for (const locale of LANGUAGES) {
    for (const [code, name] of Object.entries(AUCTION_REFUSALS)) {
      assert.equal(changeProblemWords({ reason: 'call-refused', code: Number(code) }, locale), refusalWords(name, locale), `${locale} ${code}`);
    }
    // A number this contract does not have, and a refusal with no number.
    assert.equal(changeProblemWords({ reason: 'call-refused', code: 899 }, locale), problemWords('call-refused', locale));
    assert.equal(changeProblemWords({ reason: 'call-refused', code: 910 }, locale), problemWords('call-refused', locale));
    assert.equal(changeProblemWords({ reason: 'call-refused' }, locale), problemWords('call-refused', locale));
    // A number counts only with a refusal: another reason keeps its own words.
    assert.equal(changeProblemWords({ reason: 'declined', code: 907 }, locale), problemWords('declined', locale));
    for (const reason of ['declined', 'not-funded', 'needs-another-signature', 'still-pending', 'contract-not-found', 'contract-archived', 'wrong-account']) {
      assert.equal(changeProblemWords({ reason }, locale), problemWords(reason, locale), `${locale} ${reason}`);
    }
  }
});

test('how a step ended keeps its place on the network when it has one', () => {
  const hash = 'ab'.repeat(32);
  assert.deepEqual(outcomeOf({ ok: true, hash }, 'Done.', 'en'), { ok: true, words: 'Done.', hash });
  assert.deepEqual(outcomeOf({ ok: false, reason: 'call-refused', code: 907, hash }, 'Done.', 'en'), {
    ok: false,
    words: t('auction.refused.bidTooLow', 'en'),
    hash,
  });
  assert.deepEqual(outcomeOf({ ok: false, reason: 'declined', hash: null }, 'Done.', 'tr'), {
    ok: false,
    words: problemWords('declined', 'tr'),
    hash: null,
  });
});

test('a form’s own refusals read as sentences, in both languages', () => {
  for (const locale of LANGUAGES) {
    const least = testXlm(8n * XLM, locale);
    assert.equal(bidProblemWords('below-least', 8n * XLM, locale), t('auction.bidBelowLeast', locale, { amount: least }));
    assert.ok(bidProblemWords('below-least', 8n * XLM, locale).includes(least));
    assert.equal(bidProblemWords('more-than-wallet', 8n * XLM, locale), refusalWords('not-enough-test-xlm', locale));
    assert.equal(bidProblemWords('empty', 8n * XLM, locale), t('wallet.amountEmpty', locale));
    assert.equal(itemProblemWords('empty', locale), t('auction.itemEmpty', locale));
    assert.equal(itemProblemWords('too-long', locale), t('auction.itemTooLong', locale));
    assert.equal(lowestProblemWords('too-low', locale), refusalWords('lowest-bid-too-low', locale));
    assert.equal(lowestProblemWords('empty', locale), t('wallet.amountEmpty', locale));
  }
});

test('the auction’s words exist in English and in Turkish, and the two differ', () => {
  const keys = Object.keys(MESSAGES.en).filter((key) => key.startsWith('auction.') || key === 'app.title' || key === 'app.tagline');
  assert.ok(keys.length > 80, 'the auction has far fewer words than its pages use');
  // The two names of the contract's values are quoted from Tellop's Stellar page, which shows them the same in every language.
  const quoted = ['auction.valueOwnerName', 'auction.valueMoneyName'];
  for (const key of keys) {
    assert.equal(typeof MESSAGES.tr[key], 'string', `Turkish has no words for ${key}`);
    if (quoted.includes(key)) assert.equal(MESSAGES.tr[key], MESSAGES.en[key], `${key} is not the name that page shows`);
    else assert.notEqual(MESSAGES.tr[key], MESSAGES.en[key], `${key} reads the same in Turkish as in English`);
  }
});

/** Every file of the app's own code and of the kit's pieces, as text. */
function sourceFiles() {
  const root = path.join(import.meta.dirname, '..');
  const found = [];
  const walk = (folder) => {
    for (const entry of readdirSync(path.join(root, folder), { withFileTypes: true })) {
      const at = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (at !== path.join('lib', 'i18n', 'locales') && at !== path.join('lib', 'data', 'generated')) walk(at);
      } else if (/\.(?:ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
        found.push({ file: at, text: readFileSync(path.join(root, at), 'utf8') });
      }
    }
  };
  for (const folder of ['app', 'components', 'hooks', 'lib']) walk(folder);
  return found;
}

test('every word a file asks for exists, and every auction word is asked for by a file', () => {
  const files = sourceFiles();
  assert.ok(files.length > 50, 'the app’s files were not found, so nothing here was measured');
  const asked = new Map();
  for (const { file, text } of files) {
    for (const match of text.matchAll(/\bt\(\s*'([A-Za-z0-9_.]+)'/g)) asked.set(match[1], file);
  }
  assert.ok(asked.size > 100, 'too few words were found in the code, so nothing here was measured');
  // A word taken out of the locale files while a file still asks for it would show as a bare key.
  const missing = [...asked].filter(([key]) => !Object.hasOwn(MESSAGES.en, key)).map(([key, file]) => `${key} (${file})`);
  assert.deepEqual(missing, []);
  // The words of the kit's start page that went with its notes card and its send form are asked for nowhere.
  // (`notes.headingFor` stays: the kit's own `tests/i18n.test.mjs` reads it.)
  for (const gone of ['notes.headingYours', 'notes.empty', 'notes.older', 'wallet.introStart', 'wallet.sendTitle', 'wallet.sendTo', 'wallet.sendToHint', 'wallet.amount', 'wallet.sendAction', 'wallet.sent']) {
    assert.ok(!asked.has(gone), `${gone} is still asked for by ${asked.get(gone)}`);
    assert.ok(!Object.hasOwn(MESSAGES.en, gone) && !Object.hasOwn(MESSAGES.tr, gone), `${gone} is still in the locale files`);
  }
  const unused = Object.keys(MESSAGES.en).filter((key) => key.startsWith('auction.') && !asked.has(key));
  assert.deepEqual(unused, []);
});

test('the auction’s words name no machinery, no real money, no main network and no promise about the contract', () => {
  const never = [
    /transaction/i, /\bhash/i, /\bxdr\b/i, /smart contract/i, /\btoken/i, /soroban/i, /stroop/i, /lumen/i, /\bwasm\b/i, /horizon/i, /friendbot/i,
    /main network/i, /mainnet/i, /ana ağ/i, /audit/i, /denetle/i, /\bsafe/i, /güvenli/i, /reviewed/i, /approved/i, /onaylan/i, /verified/i, /doğrulan/i,
    /[$€₺£]/, /\b(?:USD|EUR|TRY)\b/, /\b(?:dollars?|euros?|lira)\b/i, /satır/i, /\bişlem/i, /jeton/i,
  ];
  let read = 0;
  for (const locale of LANGUAGES) {
    for (const [key, words] of Object.entries(MESSAGES[locale])) {
      if (!key.startsWith('auction.') && key !== 'app.title' && key !== 'app.tagline') continue;
      read += 1;
      for (const pattern of never) assert.ok(!pattern.test(words), `${locale} ${key}: ${words}`);
      // Money in the app's own words is always test XLM.
      if (/XLM/.test(words)) assert.match(words, /test XLM/i, `${locale} ${key}`);
    }
  }
  assert.ok(read > 160, 'too few words were read, so nothing here was measured');
  // The check does catch what it looks for.
  assert.ok(never.some((pattern) => pattern.test('Your transaction was sent.')));
  assert.ok(never.some((pattern) => pattern.test('Bu sözleşme denetlendi.')));
});
