/**
 * Open Auction's page drawn by React itself, on the server, from the real
 * components and the real locale files, in English and in Turkish.
 *
 * Held here: the first page before publishing (what the app is, an example
 * auction with no network, the publish guide with the test money's address
 * from the kit's own constant, and how it works); every wallet state in the
 * kit's words; the stage in each state of the contract (being read, cleared
 * test network, a failed read, no auction yet, open for bids, waiting to be
 * settled, finished); the one step each wallet is offered and no other; what
 * the contract keeps for a wallet; every refusal in its own words; a step
 * underway; and that every control is a kit piece, no bare message key
 * reaches the page, and nothing is written to the console or asked of the
 * network while any of it draws.
 *
 * The `.tsx` and `.jsx` files are turned into plain JavaScript here with
 * Next's own compiler, as `tests/chart.test.mjs` does.
 *
 * The first page takes the project's language (`getLocale()`). It draws here
 * in a language this file pins, English and then Turkish, never the one in
 * `lib/i18n/language.json`: Tellop writes "tr" there for a person who reads
 * Turkish, and `tests/i18n.test.mjs` rewrites the file for a moment while the
 * other test files run beside it.
 *
 * These checks also run on the Mac of a person who got the app, after every
 * change Tellop's AI makes there. Getting the app empties the addresses in
 * the contract's values, the person fills them in, and publishing writes the
 * contract's record. So no check here reads a value's address, and the one
 * check that draws the whole first page follows the record: every state is
 * drawn from parts that take the contract's address as a prop.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { BENEFICIARY, CONTRACT_ID, FRIEND, WALLET, captureConsole, installFakeNetwork } from './fixtures/stellar/fake-network.mjs';

const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const swc = require('next/dist/build/swc/index.js');
await swc.loadBindings();

/** The project's language as `lib/i18n/index.js` reads it, in this file only: `inLanguage` sets it; English otherwise. */
const PINNED_LANGUAGE = `data:text/javascript,${encodeURIComponent(
  `export { readWords } from ${JSON.stringify(new URL('../lib/i18n/language.node.js', import.meta.url).href)};
   export function readLanguage() { return JSON.stringify({ language: globalThis.openAuctionTestLanguage ?? 'en' }); }`,
)}`;

/** Runs `work` with the project's language pinned to `locale`. */
async function inLanguage(locale, work) {
  globalThis.openAuctionTestLanguage = locale;
  try {
    return await work();
  } finally {
    delete globalThis.openAuctionTestLanguage;
  }
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '#project-language') return { url: PINNED_LANGUAGE, shortCircuit: true };
    // `@/` is the app's own folder; the kit's pieces are `.jsx`, its plain modules `.js`.
    if (specifier.startsWith('@/')) {
      for (const ending of ['.jsx', '.js', '/index.js']) {
        const candidate = new URL(`${specifier.slice(2)}${ending}`, root);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const typed = url.endsWith('.tsx');
    if (!typed && !url.endsWith('.jsx')) return nextLoad(url, context);
    const { code } = swc.transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      filename: fileURLToPath(url),
      jsc: {
        parser: typed ? { syntax: 'typescript', tsx: true } : { syntax: 'ecmascript', jsx: true },
        transform: { react: { runtime: 'automatic' } },
        target: 'es2022',
      },
      module: { type: 'es6' },
    });
    return { format: 'module', source: code, shortCircuit: true };
  },
});

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { default: Page } = await import('../app/page.tsx');
const { AuctionHouse } = await import('../app/auction-house.tsx');
const { AuctionFloor } = await import('../app/auction-floor.tsx');
const { ChangeButton } = await import('../app/auction-step-button.tsx');
const { PublishGuide } = await import('../app/publish-guide.tsx');
const { figureStep, timeStep } = await import('../app/auction-lot.tsx');
const { countdownWords, outcomeOf, refusalWords, testXlm, testXlmParts } = await import('../app/auction-words.ts');
const { problemWords } = await import('../app/stellar-problems.ts');
const { MESSAGES, getLocale, t } = await import('../lib/i18n/index.js');
const { formatDate, formatTime } = await import('../lib/format.js');
const { AUCTION_LIMITS, AUCTION_REFUSALS } = await import('../lib/stellar/auction.ts');
const { TEST_MONEY_CONTRACT } = await import('../lib/stellar/deployment.ts');
const { loadContractRecord } = await import('../lib/stellar/server.ts');
const { explorerTxUrl } = await import('../lib/stellar/network.ts');

const LANGUAGES = ['en', 'tr'];
const XLM = 10_000_000n;
const SELLER = WALLET.publicKey();
const BIDDER = FRIEND.publicKey();
const OTHER = BENEFICIARY.publicKey();
/** The page's clock in these checks, in seconds since 1970. */
const NOW = 1_800_000_000;
const short = (address) => `${address.slice(0, 4)}…${address.slice(-4)}`;

/** Draws `element` with the network and the console watched: neither may be touched. */
function draw(element) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    return renderToString(element);
  } finally {
    quiet.restore();
    network.restore();
    assert.deepEqual(quiet.seen, [], 'something was written to the console');
    assert.deepEqual(network.requests, [], 'the network was asked something');
  }
}

/** HTML with its tags and entities taken out, for looking for words. */
function text(html) {
  return html
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/** Whether the page shows these words. */
const shows = (html, words) => text(html).includes(words.replace(/\s+/g, ' '));

/** Message keys that reached the page as they are, because no word was found for them. */
const bareKeys = (html) => Object.keys(MESSAGES.en).filter((key) => text(html).includes(key));

/** Every `<button>` and `<input>` tag on the page. */
const controls = (html) => [...html.matchAll(/<(?:button|input|select|textarea)\b[^>]*>/g)].map((match) => match[0]);

/** The words on every button, in order. */
const buttonWords = (html) => [...html.matchAll(/<button\b[^>]*>(.*?)<\/button>/gs)].map((match) => text(match[1]).trim());

/** What every drawn page must hold to, whatever its state. */
function assertSound(html, label) {
  assert.deepEqual(bareKeys(html), [], `${label}: a message key reached the page`);
  assert.deepEqual(controls(html).filter((tag) => !/data-slot=/.test(tag)), [], `${label}: a control is not a kit piece`);
  assert.ok(!/stellar\.expert/.test(html), `${label}: an explorer link was drawn`);
  assert.ok(!/[{}]/.test(text(html)), `${label}: a value was not filled in`);
  assert.ok(!/[$€₺£]|\b(?:USD|EUR|TRY)\b/.test(text(html)), `${label}: a real currency is named`);
}

/** The page's wallet as `auction-wallet.ts` holds it, with nothing underway. */
function hold(wallet, balance = { kind: 'reading' }, more = {}) {
  return {
    wallet,
    balance,
    busy: false,
    setBusy() {},
    connect() {},
    connectWait: null,
    getTestMoney() {},
    fundingWait: null,
    fundingProblem: null,
    funded: null,
    readBalance() {},
    ...more,
  };
}

const connected = (address, testMoney = '100.0000000') => hold({ kind: 'connected', address }, { kind: 'funded', testMoney });

function auction(over = {}) {
  return { number: 4, item: 'A brass ship’s clock', lowestBid: 5n * XLM, endsAt: NOW + 3_600, bestBid: 0n, bestBidder: null, ...over };
}

function ready(over = {}) {
  return { kind: 'ready', again: false, house: { seller: SELLER, bidStep: XLM, auction: null, history: [], ...over } };
}

/** The working part of a published app, drawn from `props` over the ordinary ones. */
function floor(locale, props = {}) {
  return draw(
    createElement(AuctionFloor, {
      locale,
      contractId: CONTRACT_ID,
      testMoneyContract: TEST_MONEY_CONTRACT,
      hold: hold({ kind: 'ready', problem: null }),
      reading: ready(),
      kept: { kind: 'unknown' },
      now: NOW,
      outcome: null,
      onReadAgain() {},
      onKeptAgain() {},
      onStart() {},
      onEnded() {},
      ...props,
    }),
  );
}

test('the pinned language is the one the page reads, whatever language.json holds', async () => {
  assert.equal(getLocale(), 'en');
  assert.equal(await inLanguage('tr', () => getLocale()), 'tr');
  assert.equal(getLocale(), 'en');
});

for (const locale of LANGUAGES) {
  test(`${locale}: the first page says what the app is, shows its working part by the publish record, and says how it works`, async () => {
    // Tellop writes the record when the person publishes: this check holds before that day and after it.
    const { published } = await loadContractRecord('auction');
    const html = await inLanguage(locale, async () => {
      assert.equal(getLocale(), locale);
      return draw(await Page());
    });
    assertSound(html, locale);
    // Tellop looks for the marker on the outermost element.
    assert.match(html, /^<main\b[^>]*data-tellop-app-marker="ok"/);

    // In order. The masthead: the test network, that test XLM has no real value, the name
    // and what the app is. Then the working part: the example and the publish guide until
    // the contract is published, and from then on the auction as it is read. Then, at the
    // foot of the working part's rail, how it works under what the app shows about Stellar.
    const order = [
      'stellar.testNetwork', 'stellar.testMoneyApp', 'app.title', 'app.tagline',
      published ? 'auction.reading' : 'auction.exampleBadge', 'wallet.title',
      'auction.howTitle', 'auction.introStellar', 'auction.howOpen', 'auction.howBid', 'auction.howOutbid', 'auction.howSettle',
    ];
    let from = 0;
    for (const key of order) {
      const at = text(html).indexOf(t(key, locale), from);
      assert.ok(at >= from, `${key} is missing or out of order`);
      from = at;
    }
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
    assert.equal((html.match(/<li>/g) ?? []).length, 4, 'how it works has four steps');
    assert.equal(shows(html, t('auction.exampleBadge', locale)), !published);
    assert.equal(shows(html, t('auction.notPublishedTitle', locale)), !published);
    assert.equal(shows(html, t('auction.reading', locale)), published);
    // The wallet card rests until the browser has looked for Varial; no auction step is offered yet.
    assert.ok(shows(html, t('wallet.title', locale)));
    assert.ok(shows(html, t('wallet.checking', locale)));
    assert.ok(!shows(html, t('auction.placeTitle', locale)));
    assert.deepEqual(controls(html).filter((tag) => tag.startsWith('<input')), []);

    // The page is in this language, not the other one.
    const other = locale === 'en' ? 'tr' : 'en';
    assert.ok(!shows(html, t('app.title', other)));
    assert.ok(!shows(html, t('auction.howBid', other)));
    assert.match(text(html), locale === 'tr' ? /Açık Artırma/ : /Open Auction/);
  });

  test(`${locale}: before publishing, the working part shows an example auction and the publish guide, and offers no step`, () => {
    const html = draw(createElement(AuctionHouse, { contractId: null, testMoneyContract: TEST_MONEY_CONTRACT, locale }));
    assertSound(html, locale);

    // The example auction: labelled, and drawn with no network.
    for (const key of ['auction.exampleBadge', 'auction.exampleItem', 'auction.exampleNote', 'auction.exampleBidder', 'auction.bestBid', 'auction.timeLeft']) {
      assert.ok(shows(html, t(key, locale)), key);
    }
    assert.ok(shows(html, t('auction.lotTitle', locale, { number: '3' })));
    assert.ok(shows(html, testXlm(12n * XLM, locale)));
    assert.ok(shows(html, testXlm(13n * XLM, locale)));
    assert.ok(shows(html, locale === 'tr' ? '2 sa 14 dk 09 sn' : '2 h 14 min 09 s'));
    assert.ok(!shows(html, t('auction.reading', locale)));

    // The publish guide: where to publish, and what goes into each value.
    for (const key of ['auction.notPublishedTitle', 'auction.notPublished', 'auction.valuesIntro', 'auction.valueOwnerName', 'auction.valueOwner', 'auction.valueMoneyName', 'auction.valueMoney', 'auction.testMoneyAddress']) {
      assert.ok(shows(html, t(key, locale)), key);
    }
    // The test money's address is on the page whole, for copying.
    assert.ok(shows(html, TEST_MONEY_CONTRACT));

    // The wallet card rests until the browser has looked for Varial; no auction step is offered.
    assert.ok(shows(html, t('wallet.title', locale)));
    assert.ok(shows(html, t('auction.walletIntro', locale)));
    assert.ok(shows(html, t('wallet.checking', locale)));
    assert.ok(!shows(html, t('auction.placeTitle', locale)));
    assert.deepEqual(controls(html).filter((tag) => tag.startsWith('<input')), []);
    assert.deepEqual(buttonWords(html), [t('auction.copyAction', locale)]);
  });

  test(`${locale}: published, the page first says that it reads the auction`, () => {
    const html = draw(createElement(AuctionHouse, { contractId: CONTRACT_ID, testMoneyContract: TEST_MONEY_CONTRACT, locale }));
    assertSound(html, locale);
    assert.ok(shows(html, t('auction.reading', locale)));
    assert.ok(shows(html, t('wallet.checking', locale)));
    // Neither the example nor the publish guide belongs to a published app.
    assert.ok(!shows(html, t('auction.exampleBadge', locale)));
    assert.ok(!shows(html, t('auction.notPublishedTitle', locale)));
    assert.deepEqual(buttonWords(html), []);
  });

  test(`${locale}: what the page hands in as "aside" (how it works) is drawn once, before publishing and in every state after it`, () => {
    // The first page hands "How it works", with what the app shows about Stellar, to the working
    // part. The first-page check above follows the publish record, so on its own it holds only one
    // of the two layouts. Here a marker is handed in, and both layouts and every reading draw it.
    const MARK = 'aside-marker-7f3';
    const aside = createElement('p', null, MARK);
    const times = (html) => text(html).split(MARK).length - 1;

    assert.equal(times(floor(locale, { aside, contractId: null })), 1, 'before publishing');
    const readings = {
      'being read': { kind: 'reading' },
      'test network cleared': { kind: 'gone' },
      'failed read': { kind: 'problem', reason: 'unreachable' },
      'no auction yet': ready(),
      'an auction open for bids': ready({ auction: auction() }),
      'an auction that waits to be settled': ready({ auction: auction({ endsAt: NOW }) }),
    };
    for (const [label, reading] of Object.entries(readings)) {
      assert.equal(times(floor(locale, { aside, reading })), 1, `published, ${label}`);
    }
    // With a connected wallet the person's place is drawn too, and the marker still stands once.
    assert.equal(times(floor(locale, { aside, hold: connected(OTHER), reading: ready({ auction: auction() }) })), 1, 'published, connected');
    // Without one, nothing is drawn in its place.
    assert.equal(times(floor(locale, { reading: ready() })), 0);

    // The part that keeps the page's memory passes it on, published or not.
    for (const contractId of [CONTRACT_ID, null]) {
      const html = draw(createElement(AuctionHouse, { aside, contractId, testMoneyContract: TEST_MONEY_CONTRACT, locale }));
      assert.equal(times(html), 1, contractId === null ? 'the house, before publishing' : 'the house, published');
    }
  });

  test(`${locale}: every wallet state shows in the kit's words, and none offers a step it cannot take`, () => {
    const open = ready({ auction: auction() });
    const bidWords = t('auction.bidAction', locale);

    // Inside Tellop's preview: the one-line hint, said once, under "Your wallet"; the person's place says
    // that it needs a connected wallet; and there is no connect button.
    let html = floor(locale, { hold: hold({ kind: 'preview' }), reading: open });
    assertSound(html, 'preview');
    assert.equal(text(html).split(problemWords('open-in-browser', locale)).length - 1, 1);
    assert.ok(text(html).indexOf(t('wallet.title', locale)) < text(html).indexOf(problemWords('open-in-browser', locale)));
    assert.ok(text(html).indexOf(problemWords('open-in-browser', locale)) < text(html).indexOf(t('auction.placeTitle', locale)), 'the hint is not under "Your wallet"');
    assert.match(html, /data-auction-place="preview"/);
    assert.ok(shows(html, t('auction.placeNeedsWallet', locale)));
    assert.deepEqual(buttonWords(html), [t('auction.readAgain', locale)]);

    // No Varial in this browser: the words, a resting connect button and where to get it.
    html = floor(locale, { hold: hold({ kind: 'missing' }), reading: open });
    assertSound(html, 'missing');
    assert.ok(shows(html, problemWords('wallet-missing', locale)));
    assert.ok(shows(html, t('wallet.getFreighter', locale)));
    const links = [...html.matchAll(/<a\b[^>]*>(.*?)<\/a>/gs)].filter((match) => text(match[1]).trim() === t('wallet.getFreighter', locale));
    assert.equal(links.length, 1, 'the way to get Varial is one link');
    for (const part of ['href="https://varialwallet.com/"', 'target="_blank"', 'rel="noopener noreferrer"']) assert.ok(links[0][0].includes(part), part);
    assert.match(html, /<button\b[^>]*\bdisabled=""[^>]*>[^<]*<\/button>/);
    assert.deepEqual(buttonWords(html), [t('auction.readAgain', locale), t('wallet.connect', locale)]);
    assert.ok(shows(html, t('auction.placeNeedsWallet', locale)));
    assert.ok(!buttonWords(html).includes(bidWords));

    // Not connected yet: the connect button, and one line on the person's place.
    html = floor(locale, { reading: open });
    assertSound(html, 'not connected');
    assert.deepEqual(buttonWords(html), [t('auction.readAgain', locale), t('wallet.connect', locale)]);
    assert.ok(shows(html, t('auction.placeNeedsWallet', locale)));
    assert.ok(shows(html, t('auction.walletIntro', locale)));

    // The person said no in Varial: the kit's words, and the button again.
    html = floor(locale, { hold: hold({ kind: 'ready', problem: 'declined' }), reading: open });
    assert.ok(shows(html, problemWords('declined', locale)));
    assert.ok(buttonWords(html).includes(t('wallet.connect', locale)));

    // Connecting, and Varial slow to appear: the busy words and where to find it.
    html = floor(locale, { hold: hold({ kind: 'connecting' }, undefined, { connectWait: { stage: 'connecting', slow: true } }), reading: open });
    assertSound(html, 'connecting');
    for (const key of ['wallet.connecting', 'wallet.freighterOpening', 'wallet.freighterWhere']) assert.ok(shows(html, t(key, locale)), key);

    // Another network: how to switch, and a button to check again.
    html = floor(locale, { hold: hold({ kind: 'wrong-network', address: BIDDER, busy: false }), reading: open });
    assertSound(html, 'wrong network');
    assert.ok(shows(html, t('wallet.wrongNetwork', locale)));
    assert.ok(buttonWords(html).includes(t('wallet.checkAgain', locale)));
    // The wallet is named, and the line that says "connect your wallet" is gone: one is connected.
    assert.ok(shows(html, `${t('wallet.address', locale)} ${short(BIDDER)}`));
    assert.ok(!shows(html, t('auction.walletIntro', locale)));
    assert.ok(shows(html, t('auction.placeNeedsWallet', locale)));
    assert.ok(!buttonWords(html).includes(bidWords));

    // Connected with no test XLM: the kit's free test XLM button, and no bid form.
    html = floor(locale, { hold: hold({ kind: 'connected', address: BIDDER }, { kind: 'not-funded' }), reading: open });
    assertSound(html, 'no test money');
    assert.ok(buttonWords(html).includes(t('wallet.getTestMoney', locale)));
    assert.ok(shows(html, t('auction.placeNoTestMoney', locale)));
    assert.ok(!shows(html, t('auction.walletIntro', locale)), 'a connected wallet is still told to connect');
    // The sentence points at the part of the page by the title that part has.
    assert.ok(t('auction.placeNoTestMoney', locale).includes(`“${t('wallet.title', locale)}”`));
    assert.ok(t('auction.placeNoTestMoney', locale).includes(`“${t('wallet.getTestMoney', locale)}”`));
    assert.ok(shows(html, testXlm(0n, locale)));
    assert.ok(!buttonWords(html).includes(bidWords));
    assert.deepEqual(controls(html).filter((tag) => tag.startsWith('<input')), []);

    // Free test XLM on its way, then a failure to get it.
    html = floor(locale, { hold: hold({ kind: 'connected', address: BIDDER }, { kind: 'not-funded' }, { busy: true, fundingWait: { stage: 'funding', slow: false } }), reading: open });
    assert.ok(shows(html, t('wallet.gettingTestMoney', locale)));
    html = floor(locale, { hold: hold({ kind: 'connected', address: BIDDER }, { kind: 'not-funded' }, { fundingProblem: 'busy' }), reading: open });
    assert.ok(shows(html, problemWords('busy', locale)));

    // The balance could not be read: the kit's words and a button to try again.
    html = floor(locale, { hold: hold({ kind: 'connected', address: BIDDER }, { kind: 'problem', reason: 'unreachable' }), reading: open });
    assert.ok(shows(html, problemWords('unreachable', locale)));
    assert.ok(buttonWords(html).includes(t('wallet.tryAgain', locale)));

    // Connected with test XLM: the address shortened, the balance, and the bid form.
    html = floor(locale, { hold: connected(BIDDER, '42.5000000'), reading: open });
    assertSound(html, 'connected');
    assert.ok(shows(html, short(BIDDER)));
    assert.ok(shows(html, testXlm(425_000_000n, locale)));
    assert.ok(buttonWords(html).includes(bidWords));
  });

  test(`${locale}: the stage says what was read: a cleared test network, a failed read, or no auction yet`, () => {
    // The test network was cleared: an ordinary state, with what to do, and no step for the wallet.
    let html = floor(locale, { hold: connected(BIDDER), reading: { kind: 'gone' } });
    assertSound(html, 'gone');
    for (const words of [t('auction.goneTitle', locale), problemWords('contract-not-found', locale), t('auction.goneHow', locale)]) {
      assert.ok(shows(html, words), words);
    }
    assert.ok(!shows(html, t('auction.placeTitle', locale)));
    assert.deepEqual(buttonWords(html), [t('auction.readAgain', locale)]);
    assert.ok(!/role="alert"/.test(html), 'a cleared test network is not an error');

    // The read failed: the kit's words for the reason, and a button to read again.
    for (const reason of ['unreachable', 'busy', 'contract-archived', 'unexpected-answer']) {
      html = floor(locale, { reading: { kind: 'problem', reason } });
      assertSound(html, reason);
      assert.ok(shows(html, t('auction.problemTitle', locale)));
      assert.ok(shows(html, problemWords(reason, locale)), reason);
      assert.ok(buttonWords(html).includes(t('auction.readAgain', locale)));
      assert.ok(!shows(html, t('auction.placeTitle', locale)));
    }

    // Still reading, and before the page's own clock is known: no auction, no step.
    for (const props of [{ reading: { kind: 'reading' } }, { reading: ready({ auction: auction() }), now: null }]) {
      html = floor(locale, { hold: connected(BIDDER), ...props });
      assert.ok(shows(html, t('auction.reading', locale)));
      assert.ok(!shows(html, t('auction.placeTitle', locale)));
      assert.deepEqual(buttonWords(html), []);
    }

    // No auction yet: only the seller is offered the open form.
    html = floor(locale, { hold: connected(SELLER) });
    assertSound(html, 'none, seller');
    assert.ok(shows(html, t('auction.noneYet', locale)));
    assert.ok(shows(html, t('auction.historyEmpty', locale)));
    assert.ok(shows(html, t('auction.youAreSeller', locale)));
    for (const key of ['auction.openTitle', 'auction.openItem', 'auction.openLowest', 'auction.openHours']) assert.ok(shows(html, t(key, locale)), key);
    assert.ok(shows(html, t('auction.openItemHint', locale, { most: String(AUCTION_LIMITS.itemMostBytes) })));
    assert.ok(shows(html, t('auction.openLowestHint', locale, { amount: testXlm(AUCTION_LIMITS.lowestBidLeast, locale) })));
    assert.ok(shows(html, t('auction.openHoursHint', locale, { least: '1', most: '168' })));
    assert.equal(controls(html).filter((tag) => tag.startsWith('<input')).length, 3);
    assert.deepEqual(buttonWords(html), [t('auction.readAgain', locale), t('auction.openAction', locale)]);

    // Another wallet reads which wallet the seller's is, to compare with its own, and gets no form.
    html = floor(locale, { hold: connected(BIDDER) });
    assertSound(html, 'none, bidder');
    assert.ok(shows(html, t('auction.waitForSeller', locale, { wallet: short(SELLER) })));
    assert.ok(shows(html, `${t('auction.seller', locale)} ${short(SELLER)}`), 'the stage does not name the seller');
    assert.ok(shows(html, short(BIDDER)));
    assert.ok(!shows(html, t('auction.openTitle', locale)));
    assert.deepEqual(buttonWords(html), [t('auction.readAgain', locale)]);

    // With no wallet connected, the stage still names the seller.
    html = floor(locale);
    assert.ok(shows(html, `${t('auction.seller', locale)} ${short(SELLER)}`));
  });

  test(`${locale}: an auction open for bids shows the item, the best bid, the countdown and each wallet's place`, () => {
    const led = ready({ auction: auction({ bestBid: 7n * XLM, bestBidder: BIDDER, endsAt: NOW + 2 * 3_600 + 14 * 60 + 9 }) });

    // Nobody has bid: the lowest bid is the least next bid.
    let html = floor(locale, { hold: connected(BIDDER), reading: ready({ auction: auction() }) });
    assertSound(html, 'open, no bid');
    assert.match(html, /data-lot-state="open"/);
    for (const words of [
      t('auction.lotTitle', locale, { number: '4' }),
      t('auction.stateOpen', locale),
      'A brass ship’s clock',
      t('auction.noBidYet', locale),
      t('auction.nextBidFrom', locale),
      testXlm(5n * XLM, locale),
      short(SELLER),
      locale === 'tr' ? '1 sa 00 dk 00 sn' : '1 h 00 min 00 s',
      t('auction.youCanBid', locale, { amount: testXlm(5n * XLM, locale) }),
      t('auction.bidTitle', locale),
      t('auction.bidHint', locale, { amount: testXlm(5n * XLM, locale) }),
    ]) {
      assert.ok(shows(html, words), words);
    }
    assert.ok(!shows(html, t('auction.bestBidder', locale)));
    assert.deepEqual(buttonWords(html), [t('auction.readAgain', locale), t('auction.bidAction', locale)]);
    assert.match(html, /role="timer"/);

    // Somebody leads: another wallet must beat the best bid by the step.
    html = floor(locale, { hold: connected(OTHER), reading: led });
    assertSound(html, 'open, led');
    for (const words of [
      testXlm(7n * XLM, locale),
      testXlm(8n * XLM, locale),
      short(BIDDER),
      locale === 'tr' ? '2 sa 14 dk 09 sn' : '2 h 14 min 09 s',
      t('auction.youCanBid', locale, { amount: testXlm(8n * XLM, locale) }),
    ]) {
      assert.ok(shows(html, words), words);
    }
    assert.ok(!shows(html, t('auction.bestBidderYou', locale, { wallet: short(BIDDER) })));

    // The leader sees that the best bid is theirs, and may raise it.
    html = floor(locale, { hold: connected(BIDDER), reading: led });
    assertSound(html, 'open, leader');
    for (const words of [
      t('auction.bestBidderYou', locale, { wallet: short(BIDDER) }),
      t('auction.youLead', locale, { amount: testXlm(7n * XLM, locale) }),
      t('auction.raiseTitle', locale),
      t('auction.raiseHint', locale, { amount: testXlm(8n * XLM, locale) }),
    ]) {
      assert.ok(shows(html, words), words);
    }
    assert.ok(!shows(html, t('auction.bidTitle', locale) + ' ' + t('auction.bidAmount', locale)));

    // The seller cannot bid: words, and no bid form at all.
    html = floor(locale, { hold: connected(SELLER), reading: led });
    assertSound(html, 'open, seller');
    assert.ok(shows(html, t('auction.youAreSeller', locale)));
    assert.ok(shows(html, t('auction.sellerWaits', locale)));
    assert.deepEqual(controls(html).filter((tag) => tag.startsWith('<input')), []);
    assert.deepEqual(buttonWords(html), [t('auction.readAgain', locale)]);

    // The seller's words are drawn as text, never as markup.
    html = floor(locale, { reading: ready({ auction: auction({ item: '<b>Vase</b> & "lid"' }) }) });
    assert.ok(!html.includes('<b>Vase</b>'));
    assert.ok(shows(html, '<b>Vase</b> & "lid"'));
  });

  test(`${locale}: a wallet that holds less than the least next bid reads why it cannot bid, and gets no form`, () => {
    const bid = t('auction.bidAction', locale);
    const inputs = (html) => controls(html).filter((tag) => tag.startsWith('<input'));
    const open = ready({ auction: auction() });
    const least = testXlm(5n * XLM, locale);
    const holding = (testMoney, reading) => floor(locale, { hold: connected(BIDDER, testMoney), reading });

    // One step of the smallest size under the least bid: every amount this wallet could type would be refused.
    let html = holding('4.9999999', open);
    assertSound(html, 'holds too little');
    assert.ok(shows(html, t('auction.bidNeedsMore', locale, { holds: testXlm(5n * XLM - 1n, locale), least })));
    assert.ok(!shows(html, t('auction.youCanBid', locale, { amount: least })));
    assert.ok(!buttonWords(html).includes(bid));
    assert.deepEqual(inputs(html), []);

    // Exactly the least bid, and just over it: the form.
    for (const testMoney of ['5.0000000', '5.0000001']) {
      html = holding(testMoney, open);
      assert.ok(shows(html, t('auction.youCanBid', locale, { amount: least })), testMoney);
      assert.ok(buttonWords(html).includes(bid), testMoney);
      assert.equal(inputs(html).length, 1, testMoney);
    }

    // The leader keeps the line about their bid, and reads why they cannot raise it: a raise needs the whole new bid.
    const led = ready({ auction: auction({ bestBid: 7n * XLM, bestBidder: BIDDER }) });
    html = holding('7.9999999', led);
    assertSound(html, 'leader holds too little');
    assert.ok(shows(html, t('auction.youLead', locale, { amount: testXlm(7n * XLM, locale) })));
    assert.ok(shows(html, t('auction.raiseNeedsMore', locale, { holds: testXlm(8n * XLM - 1n, locale), least: testXlm(8n * XLM, locale) })));
    assert.ok(!buttonWords(html).includes(bid));
    assert.deepEqual(inputs(html), []);
    assert.ok(buttonWords(holding('8.0000000', led)).includes(bid));

    // While the wallet's test XLM is not known yet, the form stays: the contract decides.
    html = floor(locale, { hold: hold({ kind: 'connected', address: BIDDER }), reading: open });
    assert.ok(buttonWords(html).includes(bid));
  });

  test(`${locale}: the countdown ends on the page's own clock, and then only settling is offered`, () => {
    const running = auction({ bestBid: 7n * XLM, bestBidder: BIDDER, endsAt: NOW });
    const at = (now, wallet) => floor(locale, { hold: connected(wallet), reading: ready({ auction: running }), now });

    // One second before the end: still open, with one second on the clock, and no word yet that it ended.
    let html = at(NOW - 1, OTHER);
    assert.match(html, /data-lot-state="open"/);
    assert.ok(shows(html, locale === 'tr' ? '1 sn' : '1 s'));
    assert.match(html, /role="timer"/);
    assert.equal((html.match(/class="auction-time"/g) ?? []).length, 1);
    assert.ok(shows(html, t('auction.endsAt', locale, { date: formatDate(new Date(NOW * 1000), locale), time: formatTime(new Date(NOW * 1000), locale) })));
    assert.ok(!shows(html, `${t('auction.timeLeft', locale)} ${t('auction.endedOn', locale, { date: formatDate(new Date(NOW * 1000), locale) })}`));
    assert.ok(buttonWords(html).includes(t('auction.bidAction', locale)));

    // Exactly at the end, and after it: waiting to be settled, with no new read.
    for (const now of [NOW, NOW + 1]) {
      html = at(now, OTHER);
      assertSound(html, `ended at ${now - NOW}`);
      assert.match(html, /data-lot-state="ended"/);
      assert.ok(shows(html, t('auction.stateEnded', locale)));
      assert.ok(shows(html, t('auction.endedWithBid', locale)));
      assert.ok(shows(html, t('auction.settleExplain', locale)));
      // Where the time left stood, the day bidding ended; no clock, and no "Ends:" line of a running auction.
      assert.ok(shows(html, `${t('auction.timeLeft', locale)} ${t('auction.endedOn', locale, { date: formatDate(new Date(NOW * 1000), locale) })}`));
      assert.ok(!shows(html, t('auction.endsAt', locale, { date: formatDate(new Date(NOW * 1000), locale), time: formatTime(new Date(NOW * 1000), locale) })));
      assert.ok(!/role="timer"/.test(html));
      assert.ok(!shows(html, t('auction.nextBidFrom', locale)));
      assert.deepEqual(buttonWords(html), [t('auction.readAgain', locale), t('auction.settleAction', locale)]);
      assert.deepEqual(controls(html).filter((tag) => tag.startsWith('<input')), []);
    }

    // The seller is told to settle before the next auction; a wallet that is not connected gets no button.
    html = at(NOW, SELLER);
    assert.ok(shows(html, t('auction.settleFirst', locale)));
    assert.ok(buttonWords(html).includes(t('auction.settleAction', locale)));
    html = floor(locale, { reading: ready({ auction: running }) });
    assert.ok(!buttonWords(html).includes(t('auction.settleAction', locale)));

    // Ended with no bid: settling only closes it.
    html = floor(locale, { hold: connected(OTHER), reading: ready({ auction: auction({ endsAt: NOW }) }) });
    assert.ok(shows(html, t('auction.endedNoBid', locale)));
    assert.ok(shows(html, t('auction.noBidYet', locale)));
  });

  test(`${locale}: finished auctions show their result, the winner is told, and the seller may open the next`, () => {
    const won = auction({ number: 3, item: 'A walnut writing box', bestBid: 9n * XLM, bestBidder: BIDDER, endsAt: NOW - 600 });
    const unsold = auction({ number: 2, item: 'A pair of opera glasses', endsAt: NOW - 90_000 });
    const settled = ready({ history: [won, unsold] });

    let html = floor(locale, { hold: connected(BIDDER), reading: settled });
    assertSound(html, 'settled, winner');
    for (const words of [
      t('auction.noneNow', locale),
      t('auction.lastResult', locale),
      t('auction.historyTitle', locale),
      t('auction.historyNote', locale, { count: String(AUCTION_LIMITS.historyMost) }),
      'A walnut writing box',
      'A pair of opera glasses',
      t('auction.soldFor', locale, { amount: testXlm(9n * XLM, locale), wallet: t('auction.bestBidderYou', locale, { wallet: short(BIDDER) }) }),
      t('auction.closedNoBid', locale),
      t('auction.youWonLast', locale, { number: '3', amount: testXlm(9n * XLM, locale) }),
      t('auction.waitForSeller', locale, { wallet: short(SELLER) }),
      `${t('auction.seller', locale)} ${short(SELLER)}`,
    ]) {
      assert.ok(shows(html, words), words);
    }
    assert.ok(!shows(html, t('auction.historyEmpty', locale)));
    // Newest first, as the library gives them.
    assert.ok(html.lastIndexOf('A walnut writing box') < html.lastIndexOf('A pair of opera glasses'));

    // Another wallet is not told that it won; the seller gets the open form again.
    html = floor(locale, { hold: connected(OTHER), reading: settled });
    assert.ok(!shows(html, t('auction.youWonLast', locale, { number: '3', amount: testXlm(9n * XLM, locale) })));
    assert.ok(shows(html, t('auction.soldFor', locale, { amount: testXlm(9n * XLM, locale), wallet: short(BIDDER) })));
    html = floor(locale, { hold: connected(SELLER), reading: settled });
    assert.ok(buttonWords(html).includes(t('auction.openAction', locale)));
  });

  test(`${locale}: what the contract keeps for a wallet is offered only while there is something to collect`, () => {
    const collect = t('auction.collectAction', locale);
    const kept = (amount) => floor(locale, { hold: connected(BIDDER), kept: { kind: 'known', amount } });

    assert.ok(!buttonWords(kept(0n)).includes(collect));
    for (const amount of [1n, 7n * XLM]) {
      const html = kept(amount);
      assertSound(html, `kept ${amount}`);
      assert.ok(shows(html, t('auction.keptForYou', locale, { amount: testXlm(amount, locale) })));
      assert.ok(buttonWords(html).includes(collect));
    }
    assert.ok(!buttonWords(floor(locale, { hold: connected(BIDDER) })).includes(collect), 'not known yet');

    // The read of the kept amount failed: words and a button to try again, never a collect button.
    const html = floor(locale, { hold: connected(BIDDER), kept: { kind: 'problem', reason: 'contract-archived' } });
    assertSound(html, 'kept unknown');
    assert.ok(shows(html, t('auction.keptUnknown', locale)));
    assert.ok(shows(html, problemWords('contract-archived', locale)));
    assert.ok(buttonWords(html).includes(t('wallet.tryAgain', locale)));
    assert.ok(!buttonWords(html).includes(collect));
  });

  test(`${locale}: how a step ended is said on the person's place, each refusal in its own words`, () => {
    const reading = ready({ auction: auction() });
    const ended = (change) => floor(locale, { hold: connected(BIDDER), reading, outcome: outcomeOf(change, t('auction.settled', locale), locale) });

    for (const [code, name] of Object.entries(AUCTION_REFUSALS)) {
      const html = ended({ ok: false, reason: 'call-refused', code: Number(code), hash: null });
      assertSound(html, `refusal ${code}`);
      assert.ok(shows(html, refusalWords(name, locale)), `refusal ${code}`);
      assert.match(html, /role="alert"/);
      assert.ok(!shows(html, problemWords('call-refused', locale)), `refusal ${code} fell back to the general words`);
    }
    // A number the contract does not have, and the reasons that are not refusals, read in the kit's words.
    assert.ok(shows(ended({ ok: false, reason: 'call-refused', code: 42, hash: null }), problemWords('call-refused', locale)));
    for (const reason of ['declined', 'not-funded', 'needs-another-signature', 'still-pending', 'contract-not-found', 'wrong-account', 'unreachable']) {
      assert.ok(shows(ended({ ok: false, reason, hash: null }), problemWords(reason, locale)), reason);
    }

    // A step that went through says so, without an alert.
    const html = ended({ ok: true, hash: null });
    assert.ok(shows(html, t('auction.settled', locale)));
    assert.ok(!/role="alert"/.test(html));
  });

  test(`${locale}: while a step is underway every button rests, and its button says what it waits for`, () => {
    // Anything underway on the page: no button can be pressed.
    for (const reading of [ready({ auction: auction() }), ready({ auction: auction({ endsAt: NOW }) }), ready()]) {
      for (const wallet of [SELLER, BIDDER]) {
        const html = floor(locale, { hold: { ...connected(wallet), busy: true }, reading, kept: { kind: 'known', amount: XLM } });
        const buttons = [...html.matchAll(/<button\b[^>]*>/g)].map((match) => match[0]);
        assert.ok(buttons.length >= 2);
        assert.deepEqual(buttons.filter((tag) => !/\bdisabled=""/.test(tag)), []);
      }
    }
    // The stage keeps its auction while it is read again.
    const again = floor(locale, { reading: { ...ready({ auction: auction() }), again: true } });
    assert.ok(shows(again, 'A brass ship’s clock'));
    assert.ok(buttonWords(again).includes(t('auction.readingShort', locale)));

    // A step's three moments, and Varial slow to appear.
    const button = (wait) => draw(createElement(ChangeButton, { wait, locale, busy: wait !== null }, t('auction.bidAction', locale)));
    assert.deepEqual(buttonWords(button(null)), [t('auction.bidAction', locale)]);
    assert.deepEqual(buttonWords(button({ stage: 'preparing', slow: false })), [t('wallet.stepPreparing', locale)]);
    assert.deepEqual(buttonWords(button({ stage: 'sending', slow: false })), [t('wallet.stepSending', locale)]);
    const approving = button({ stage: 'approving', slow: false });
    assert.deepEqual(buttonWords(approving), [t('wallet.stepApprove', locale)]);
    assert.ok(shows(approving, t('wallet.freighterOpening', locale)));
    assert.ok(!shows(approving, t('wallet.freighterWhere', locale)));
    assert.ok(shows(button({ stage: 'approving', slow: true }), t('wallet.freighterWhere', locale)));
    assert.match(approving, /<button\b[^>]*\bdisabled=""/);
  });
}

test('a step that is on the network links to it, outside the preview only by the kit’s own address', () => {
  const hash = 'ab'.repeat(32);
  const network = installFakeNetwork();
  try {
    const html = renderToString(
      createElement(AuctionFloor, {
        locale: 'en',
        contractId: CONTRACT_ID,
        testMoneyContract: TEST_MONEY_CONTRACT,
        hold: connected(BIDDER),
        reading: ready(),
        kept: { kind: 'unknown' },
        now: NOW,
        outcome: outcomeOf({ ok: true, hash }, t('auction.settled', 'en'), 'en'),
        onReadAgain() {},
        onKeptAgain() {},
        onStart() {},
        onEnded() {},
      }),
    );
    assert.ok(html.includes(`href="${explorerTxUrl(hash)}"`));
    assert.ok(shows(html, t('wallet.seeOnExplorer', 'en')));
    assert.deepEqual(network.requests, []);
  } finally {
    network.restore();
  }
});

test('the highest bid is drawn as its figure and the words around it, and read together they are the whole amount', () => {
  for (const locale of LANGUAGES) {
    // Whatever the amount, nothing is lost or added by setting the figure apart.
    for (const stroops of [1n, 12n * XLM, 1_250n * XLM + 7_500_000n, 1_234_567_891_234n]) {
      const { before, figure, after } = testXlmParts(stroops, locale);
      assert.equal(`${before}${figure}${after}`, testXlm(stroops, locale));
      assert.match(figure, /^[0-9.,]+$/, 'the figure holds more than a number');
      assert.match(`${before}${after}`, /test XLM/i, 'the words beside the figure do not say test XLM');
    }
    // On the lot card the figure stands alone at its step, and the page still reads "12 test XLM".
    const html = floor(locale, { reading: ready({ auction: auction({ bestBid: 12n * XLM, bestBidder: BIDDER }) }) });
    assert.match(html, /<span class="auction-numeral" data-step="large">12<\/span>/);
    assert.ok(shows(html, testXlm(12n * XLM, locale)));
  }
});

test('a longer figure is set at a smaller step, and so is a time left that counts days', () => {
  // The figure: up to three characters at the largest step, up to six at the middle one, then the smallest.
  for (const [figure, step] of [['5', 'large'], ['999', 'large'], ['12.5', 'medium'], ['999.99', 'medium'], ['1,250.5', 'small'], ['123,456.7891234', 'small']]) {
    assert.equal(figureStep(figure), step, figure);
  }
  for (const locale of LANGUAGES) {
    // Hours, minutes and seconds stand at the ordinary step; with days in it, the smaller one.
    assert.equal(timeStep(countdownWords({ days: 0, hours: 23, minutes: 59, seconds: 59 }, locale)), 'short', locale);
    assert.equal(timeStep(countdownWords({ days: 0, hours: 0, minutes: 0, seconds: 1 }, locale)), 'short', locale);
    assert.equal(timeStep(countdownWords({ days: 1, hours: 0, minutes: 0, seconds: 0 }, locale)), 'long', locale);
    // The lot card carries both steps, and a long figure moves the time left under it.
    const long = floor(locale, { reading: ready({ auction: auction({ bestBid: 1_250n * XLM + 7_500_000n, bestBidder: BIDDER, endsAt: NOW + 3 * 86_400 }) }) });
    assert.match(long, /class="auction-figures" data-step="small"/);
    assert.match(long, /class="auction-time" data-step="long"/);
    const short = floor(locale, { reading: ready({ auction: auction() }) });
    assert.match(short, /class="auction-figures" data-step="medium"/, 'with no bid yet the words stand at the middle step');
    assert.match(short, /class="auction-time" data-step="short"/);
  }
});

/** How Tellop's Stellar page names a value: spaces for its underscores, small letters, and a capital first letter. */
function nameOnStellarPage(name) {
  const words = name.replace(/_+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

test('the publish guide names each value of the contract as Tellop’s Stellar page names it', () => {
  // Only the names are read. Getting the app empties the addresses in this file, and the person then fills them in.
  const values = JSON.parse(readFileSync(new URL('../stellar/contracts/auction.values.json', import.meta.url), 'utf8'));
  const names = Object.keys(values).map(nameOnStellarPage).sort();
  assert.equal(names.length, 2);
  for (const locale of LANGUAGES) {
    const html = draw(createElement(PublishGuide, { locale, testMoneyContract: TEST_MONEY_CONTRACT }));
    const drawn = [...html.matchAll(/<dt\b[^>]*>(.*?)<\/dt>/gs)].map((match) => text(match[1]).trim());
    assert.deepEqual(drawn, [t('auction.valueOwnerName', locale), t('auction.valueMoneyName', locale)]);
    assert.deepEqual([...drawn].sort(), names, `${locale}: the guide does not name the contract’s values as that page does`);
    // A name as the contract writes it, with an underscore, never reaches the page.
    assert.ok(!/[a-z]_[a-z]/.test(text(html)), `${locale}: a name with an underscore reached the page`);
  }
});

test('the test money’s address reaches a page only from the kit’s own constant', () => {
  const folder = new URL('../app/', import.meta.url);
  const files = readdirSync(folder, { recursive: true }).filter((name) => /\.(?:ts|tsx|js|jsx)$/.test(name));
  assert.ok(files.length > 15, 'the app’s files were not found, so nothing here was measured');
  for (const file of files) assert.ok(!readFileSync(new URL(file, folder), 'utf8').includes(TEST_MONEY_CONTRACT), file);
});

/** The declarations of the one rule in `app/globals.css` that has exactly this selector. */
function styleRule(selector) {
  const sheet = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((match) => match[1].trim().replace(/\s+/g, ' ') === selector);
  assert.equal(rules.length, 1, `${selector} has ${rules.length} rules`);
  const lines = rules[0][2].split(';').map((line) => line.trim()).filter((line) => line !== '');
  return Object.fromEntries(lines.map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]));
}

test('a button on the lot card is given its ground and its words together, as one of the look’s own pairs', () => {
  // The kit's outline button has a ground of its own and takes its words' colour from around it.
  // On a card of another colour that once drew "Read again" as light words on a light button.
  for (const selector of ['.auction-stage [data-slot="button"]', '.auction-stage [data-slot="button"]:hover']) {
    const rule = styleRule(selector);
    const ground = /^var\((--[a-z-]+)\)$/.exec(rule.background ?? '')?.[1];
    assert.ok(ground !== undefined, `${selector} sets no ground by name`);
    // The words made for `--background` are `--foreground`; for every other ground, its own `-foreground`.
    assert.equal(rule.color, ground === '--background' ? 'var(--foreground)' : `var(${ground}-foreground)`, selector);
  }
  // Every button the stage draws is the kit's piece, which those rules reach.
  const stages = [
    { reading: { kind: 'gone' } },
    { reading: { kind: 'problem', reason: 'unreachable' } },
    { reading: ready() },
    { reading: ready({ auction: auction() }) },
    { reading: ready({ auction: auction({ endsAt: NOW }) }) },
  ];
  for (const props of stages) {
    const stage = /<section class="auction-stage\b[\s\S]*?<\/section>/.exec(floor('en', props))?.[0] ?? '';
    const buttons = [...stage.matchAll(/<button\b[^>]*>/g)].map((match) => match[0]);
    assert.equal(buttons.length, 1, 'the stage has one button, to read again');
    assert.match(buttons[0], /data-slot="button"/);
  }
});

test('a rested button and a working button are drawn at full strength, each as one of the look’s own pairs', () => {
  // The kit rests a button at half strength. On this page that turned the crimson bid button pink and
  // left the words of a step underway ("Approve it in Varial…") too faint to read.
  const pairOf = (selector) => {
    const rule = styleRule(selector);
    return [rule.background, rule.color];
  };
  const rested = styleRule('.auction-page [data-slot="button"]:disabled');
  assert.equal(rested.opacity, '1', 'a rested button is faded again');
  assert.deepEqual([rested.background, rested.color], ['var(--muted)', 'var(--muted-foreground)']);
  // The button whose step is underway carries the kit's working mark, and keeps its own ground and words.
  const working = ':disabled:has([data-slot="spinner"])';
  assert.deepEqual(pairOf(`.auction-page [data-slot="button"]${working}`), ['var(--background)', 'var(--foreground)']);
  assert.deepEqual(pairOf(`.auction-page .auction-ink-button${working}`), ['var(--foreground)', 'var(--background)']);
  assert.deepEqual(pairOf(`.auction-page .auction-bid-button${working}`), ['var(--primary)', 'var(--primary-foreground)']);
  // That mark is what the rules look for: a step underway draws it inside its button, and a step at rest does not.
  const underway = draw(createElement(ChangeButton, { busy: true, locale: 'en', wait: { stage: 'approving', slow: false } }, 'Bid'));
  assert.match(underway, /<button\b[^>]*\bdisabled=""[^>]*>\s*<svg\b[^>]*data-slot="spinner"/);
  const waiting = draw(createElement(ChangeButton, { busy: true, locale: 'en', wait: null }, 'Bid'));
  assert.match(waiting, /<button\b[^>]*\bdisabled=""/);
  assert.ok(!/data-slot="spinner"/.test(waiting));
});
