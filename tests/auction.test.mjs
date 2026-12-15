/**
 * The app's calls to its auction contract (`lib/stellar/auction.ts`), against
 * the stand-in RPC service of `tests/fixtures/stellar/fake-network.mjs`.
 *
 * Held here: the auction house is four read-only reads of exactly `owner`,
 * `bid_step`, `auction` and `history`, and every answer's shape is checked,
 * each limit exactly on it and one past it; the history comes back newest
 * first; what the contract keeps for a wallet is one read of `kept_for`; the
 * least next bid follows the contract's rule; an open is
 * `open(item, lowest_bid, hours)`, a bid `bid(bidder, amount)`, a settle
 * `settle()` and a collect `collect(who)`, each prepared for the wallet that
 * signs; the contract's refusals 900 to 909 and the test money's 10 come back
 * with their number, and each number has a name; an open from a wallet that
 * is not the seller's is `needs-another-signature` before anything is signed;
 * a sent change keeps its reference only where it is, or may be, on the
 * network; and the limits and numbers written in the library are the
 * contract's own.
 *
 * Nothing reaches the network, and nothing is written to the console.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';

import {
  AUCTION_LIMITS,
  AUCTION_REFUSALS,
  collectKept,
  itemFits,
  leastBid,
  openAuction,
  placeBid,
  prepareBid,
  prepareCollect,
  prepareOpen,
  prepareSettle,
  readAuctionHouse,
  readKept,
  refusalName,
  sendSignedChange,
  settleAuction,
} from '../lib/stellar/auction.ts';
import { READ_ONLY_SOURCE } from '../lib/stellar/fundraiser.ts';
import {
  CONTRACT_ID,
  ENDPOINTS,
  FRIEND,
  WALLET,
  captureConsole,
  diagnosticContractError,
  installFakeNetwork,
  invocationOf,
  ledgerEntriesForAccount,
  readBack,
  scAddress,
  scI128,
  scU64,
  sendAnswer,
  signAs,
  simulationError,
  simulationSuccess,
  sorobanData,
  sourceAccountSignatureEntry,
  testAccount,
  transactionAnswer,
} from './fixtures/stellar/fake-network.mjs';

const SELLER = WALLET.publicKey();
const BIDDER = FRIEND.publicKey();
const OTHER = testAccount(4).publicKey();

/** One test XLM in stroops, written out here so a change to the library's unit fails a check. */
const XLM = BigInt(10_000_000);
/** A time in 2026, in seconds since 1970. */
const ENDS_AT = 1_790_086_400;

async function withNetwork(check) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    await check(network);
  } finally {
    quiet.restore();
    network.restore();
  }
  assert.deepEqual(quiet.seen, [], 'nothing was written to the console');
  assert.deepEqual(network.unexpected, [], 'every request went to an address the stand-in answers');
}

const xdrOf = (values) => values.map((value) => value.toXDR('base64'));

/* ------------------------------------------------------------------------ */
/* The contract's answers, as the network gives them                        */
/* ------------------------------------------------------------------------ */

const NOTHING = xdr.ScVal.scvVoid();

/** A record as the network gives a contract's struct: a map from each field's name to its value. */
function scRecord(fields) {
  return xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((name) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val: fields[name] })),
  );
}

/** One auction's fields as the contract answers them; `changes` replaces or (with `undefined`) removes a field. */
function auctionFields(changes = {}) {
  const fields = {
    number: xdr.ScVal.scvU32(3),
    item: xdr.ScVal.scvString('A signed poster'),
    lowest_bid: scI128(XLM * BigInt(5)),
    ends_at: scU64(ENDS_AT),
    best_bid: scI128(0),
    best_bidder: NOTHING,
    ...changes,
  };
  for (const name of Object.keys(fields)) if (fields[name] === undefined) delete fields[name];
  return fields;
}

const scAuction = (changes) => scRecord(auctionFields(changes));

/** A finished auction with the number `number`, won by the bidder at 7 test XLM. */
const scFinished = (number) =>
  scAuction({ number: xdr.ScVal.scvU32(number), best_bid: scI128(XLM * BigInt(7)), best_bidder: scAddress(BIDDER) });

/** The contract's four answers for the auction house; `overrides` replaces one call's answer. */
function houseAnswers(overrides = {}) {
  return {
    owner: scAddress(SELLER),
    bid_step: scI128(XLM),
    auction: NOTHING,
    history: xdr.ScVal.scvVec([]),
    ...overrides,
  };
}

/** Answers each read-only simulation by the call it carries, and records what was asked. */
function answerReads(network, answers) {
  const asked = [];
  network.rpc('simulateTransaction', (params) => {
    const simulated = readBack(params.transaction);
    const call = invocationOf(simulated);
    asked.push({ source: simulated.source, signatures: simulated.signatures.length, ...call });
    const answer = answers[call.name];
    assert.ok(answer !== undefined, `no answer written for ${call.name}`);
    return typeof answer === 'function' ? answer(call) : simulationSuccess(answer);
  });
  return asked;
}

/* ------------------------------------------------------------------------ */
/* Reading the auction house                                                */
/* ------------------------------------------------------------------------ */

test('the auction house is four read-only reads: the seller, the bid step, the running auction and the history', async () => {
  await withNetwork(async (network) => {
    const asked = answerReads(network, houseAnswers());
    assert.deepEqual(await readAuctionHouse(CONTRACT_ID, ENDPOINTS), {
      ok: true,
      seller: SELLER,
      bidStep: XLM,
      auction: null,
      history: [],
    });
    assert.deepEqual(asked.map((call) => call.name).sort(), ['auction', 'bid_step', 'history', 'owner']);
    for (const call of asked) {
      assert.equal(call.contract, CONTRACT_ID);
      assert.equal(call.source, READ_ONLY_SOURCE, 'a read is never sent from a person’s wallet');
      assert.equal(call.signatures, 0);
      assert.deepEqual(call.args, [], `${call.name} takes no arguments`);
    }
    assert.equal(network.requests.length, 4);
  });
});

test('a running auction is read field by field, with no bid yet and with a best bid', async () => {
  await withNetwork(async (network) => {
    answerReads(network, houseAnswers({ auction: scAuction() }));
    const house = await readAuctionHouse(CONTRACT_ID, ENDPOINTS);
    assert.deepEqual(house.auction, {
      number: 3,
      item: 'A signed poster',
      lowestBid: XLM * BigInt(5),
      endsAt: ENDS_AT,
      bestBid: BigInt(0),
      bestBidder: null,
    });
  });
  await withNetwork(async (network) => {
    const best = { best_bid: scI128(XLM * BigInt(9) + BigInt(3)), best_bidder: scAddress(BIDDER) };
    answerReads(network, houseAnswers({ auction: scAuction(best) }));
    const house = await readAuctionHouse(CONTRACT_ID, ENDPOINTS);
    assert.equal(house.auction.bestBid, XLM * BigInt(9) + BigInt(3));
    assert.equal(house.auction.bestBidder, BIDDER);
  });
});

test('the history comes back newest first, at most five auctions', async () => {
  const finished = (numbers) => xdr.ScVal.scvVec(numbers.map(scFinished));
  for (const [numbers, expected] of [
    [[1], [1]],
    [[1, 2, 3, 4], [4, 3, 2, 1]],
    [[2, 3, 4, 5, 6], [6, 5, 4, 3, 2]],
  ]) {
    await withNetwork(async (network) => {
      answerReads(network, houseAnswers({ history: finished(numbers) }));
      const house = await readAuctionHouse(CONTRACT_ID, ENDPOINTS);
      assert.equal(house.ok, true, JSON.stringify(numbers));
      assert.deepEqual(house.history.map((auction) => auction.number), expected);
      assert.equal(house.history[0].bestBidder, BIDDER);
    });
  }
  // Six is one more than the contract keeps: not the contract this page expects.
  await withNetwork(async (network) => {
    answerReads(network, houseAnswers({ history: finished([1, 2, 3, 4, 5, 6]) }));
    assert.deepEqual(await readAuctionHouse(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
  });
});

test('every answer is checked for its shape, each limit exactly on it and one past it', async () => {
  const mostBytes = 160;
  const accepted = [
    [{ bid_step: scI128(1) }, (house) => house.bidStep === BigInt(1)],
    // A seller that is a contract is a shape the contract allows; no wallet ever equals it.
    [{ owner: scAddress(CONTRACT_ID) }, (house) => house.seller === CONTRACT_ID],
    [{ auction: scAuction({ number: xdr.ScVal.scvU32(1) }) }, (house) => house.auction.number === 1],
    [{ auction: scAuction({ number: xdr.ScVal.scvU32(4_294_967_295) }) }, (house) => house.auction.number === 4_294_967_295],
    [{ auction: scAuction({ item: xdr.ScVal.scvString('a') }) }, (house) => house.auction.item === 'a'],
    [{ auction: scAuction({ item: xdr.ScVal.scvString('a'.repeat(mostBytes)) }) }, (house) => house.auction.item.length === mostBytes],
    // 80 Turkish letters are 160 bytes, the most the contract takes.
    [{ auction: scAuction({ item: xdr.ScVal.scvString('ş'.repeat(80)) }) }, (house) => house.auction.item === 'ş'.repeat(80)],
    [{ auction: scAuction({ lowest_bid: scI128(1) }) }, (house) => house.auction.lowestBid === BigInt(1)],
    [{ auction: scAuction({ ends_at: scU64(1) }) }, (house) => house.auction.endsAt === 1],
    [
      { auction: scAuction({ ends_at: scU64(Number.MAX_SAFE_INTEGER) }) },
      (house) => house.auction.endsAt === Number.MAX_SAFE_INTEGER,
    ],
    // A best bid exactly on the lowest bid.
    [
      { auction: scAuction({ best_bid: scI128(XLM * BigInt(5)), best_bidder: scAddress(BIDDER) }) },
      (house) => house.auction.bestBid === XLM * BigInt(5),
    ],
  ];
  for (const [override, holds] of accepted) {
    await withNetwork(async (network) => {
      answerReads(network, houseAnswers(override));
      const house = await readAuctionHouse(CONTRACT_ID, ENDPOINTS);
      assert.equal(house.ok, true, JSON.stringify(Object.keys(override)));
      assert.ok(holds(house), holds.toString());
    });
  }
  const refused = [
    { owner: xdr.ScVal.scvString('the seller') },
    { owner: NOTHING },
    { bid_step: scI128(0) },
    { bid_step: scI128(-1) },
    // A `u32` comes back as a number, not a `bigint`: not the contract this page expects.
    { bid_step: xdr.ScVal.scvU32(5) },
    { auction: xdr.ScVal.scvString('an auction') },
    { auction: xdr.ScVal.scvVec([]) },
    { auction: scAuction({ number: xdr.ScVal.scvU32(0) }) },
    { auction: scAuction({ number: scI128(3) }) },
    { auction: scAuction({ number: undefined }) },
    { auction: scAuction({ item: xdr.ScVal.scvString('') }) },
    { auction: scAuction({ item: xdr.ScVal.scvString('a'.repeat(mostBytes + 1)) }) },
    { auction: scAuction({ item: xdr.ScVal.scvU32(7) }) },
    { auction: scAuction({ lowest_bid: scI128(0) }) },
    { auction: scAuction({ lowest_bid: xdr.ScVal.scvU32(5) }) },
    { auction: scAuction({ ends_at: scU64(0) }) },
    { auction: scAuction({ ends_at: scU64(BigInt(Number.MAX_SAFE_INTEGER) + BigInt(1)) }) },
    { auction: scAuction({ ends_at: xdr.ScVal.scvU32(ENDS_AT) }) },
    { auction: scAuction({ best_bid: scI128(-1) }) },
    // A best bid with no bidder, a bidder with no bid, and a best bid one stroop under the lowest bid.
    { auction: scAuction({ best_bid: scI128(XLM * BigInt(5)) }) },
    { auction: scAuction({ best_bidder: scAddress(BIDDER) }) },
    { auction: scAuction({ best_bid: scI128(XLM * BigInt(5) - BigInt(1)), best_bidder: scAddress(BIDDER) }) },
    { auction: scAuction({ best_bid: scI128(XLM * BigInt(5)), best_bidder: xdr.ScVal.scvString('a bidder') }) },
    { auction: scAuction({ best_bidder: undefined }) },
    { history: NOTHING },
    { history: scFinished(1) },
    { history: xdr.ScVal.scvVec([scFinished(1), xdr.ScVal.scvU32(2)]) },
  ];
  for (const override of refused) {
    await withNetwork(async (network) => {
      answerReads(network, houseAnswers(override));
      assert.deepEqual(await readAuctionHouse(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
    });
  }
});

test('a contract that no longer answers is named as such, and so is a network that cannot be reached', async () => {
  await withNetwork(async (network) => {
    network.rpc('simulateTransaction', () => simulationError('Error(Storage, MissingValue)'));
    assert.deepEqual(await readAuctionHouse(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'contract-not-found' });
  });
  await withNetwork(async (network) => {
    network.rpc('simulateTransaction', () => Promise.reject(new TypeError('fetch failed')));
    assert.deepEqual(await readAuctionHouse(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'unreachable' });
  });
  await withNetwork(async (network) => {
    // One read refused with a number of its own: that number travels, never a made-up one.
    const ownerNotSet = 2100;
    answerReads(network, houseAnswers({ owner: () => simulationError(`Error(Contract, #${ownerNotSet})`) }));
    assert.deepEqual(await readAuctionHouse(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'call-refused', code: ownerNotSet });
  });
  await withNetwork(async () => {
    assert.deepEqual(await readAuctionHouse(SELLER, ENDPOINTS), { ok: false, reason: 'not-a-contract-address' });
  });
});

/* ------------------------------------------------------------------------ */
/* What the contract keeps for a wallet                                     */
/* ------------------------------------------------------------------------ */

test('what the contract keeps for a wallet is one read of kept_for, checked for its shape', async () => {
  await withNetwork(async (network) => {
    const asked = answerReads(network, { kept_for: scI128(XLM * BigInt(5)) });
    assert.deepEqual(await readKept(CONTRACT_ID, BIDDER, ENDPOINTS), { ok: true, kept: XLM * BigInt(5) });
    assert.equal(asked.length, 1);
    assert.equal(asked[0].source, READ_ONLY_SOURCE);
    assert.deepEqual(xdrOf(asked[0].args), xdrOf([scAddress(BIDDER)]));
  });
  for (const [answer, expected] of [
    [scI128(0), { ok: true, kept: BigInt(0) }],
    [scI128(1), { ok: true, kept: BigInt(1) }],
    [scI128(-1), { ok: false, reason: 'unexpected-answer' }],
    [xdr.ScVal.scvU32(3), { ok: false, reason: 'unexpected-answer' }],
    [xdr.ScVal.scvString('5'), { ok: false, reason: 'unexpected-answer' }],
  ]) {
    await withNetwork(async (network) => {
      answerReads(network, { kept_for: answer });
      assert.deepEqual(await readKept(CONTRACT_ID, BIDDER, ENDPOINTS), expected);
    });
  }
  await withNetwork(async (network) => {
    for (const wallet of [CONTRACT_ID, BIDDER.toLowerCase(), '', `${BIDDER.slice(0, -1)}A`]) {
      assert.deepEqual(await readKept(CONTRACT_ID, wallet, ENDPOINTS), { ok: false, reason: 'invalid-address' });
    }
    assert.equal(network.requests.length, 0, 'a wallet that is not one is refused before the network is asked');
  });
});

/* ------------------------------------------------------------------------ */
/* The rules a page shows before anything is sent                           */
/* ------------------------------------------------------------------------ */

test('the least next bid is the lowest bid at first, then the best bid plus the step', () => {
  const auction = { number: 1, item: 'A signed poster', lowestBid: XLM * BigInt(5), endsAt: ENDS_AT, bestBid: BigInt(0), bestBidder: null };
  assert.equal(leastBid(auction, XLM), XLM * BigInt(5));
  // A best bid exactly on the lowest bid, and one stroop above it.
  assert.equal(leastBid({ ...auction, bestBid: XLM * BigInt(5), bestBidder: BIDDER }, XLM), XLM * BigInt(6));
  assert.equal(leastBid({ ...auction, bestBid: XLM * BigInt(5) + BigInt(1), bestBidder: BIDDER }, XLM), XLM * BigInt(6) + BigInt(1));
  // The step is the contract's answer, whatever it is.
  assert.equal(leastBid({ ...auction, bestBid: XLM * BigInt(7), bestBidder: BIDDER }, BigInt(3)), XLM * BigInt(7) + BigInt(3));
});

test('an item fits at 1 to 160 bytes, counted as the contract counts them', () => {
  assert.equal(itemFits(''), false);
  assert.equal(itemFits('a'), true);
  assert.equal(itemFits('a'.repeat(159)), true);
  assert.equal(itemFits('a'.repeat(160)), true);
  assert.equal(itemFits('a'.repeat(161)), false);
  // A Turkish letter such as "ş" is two bytes: 80 of them fit, and one more letter does not.
  assert.equal(itemFits('ş'.repeat(80)), true);
  assert.equal(itemFits(`a${'ş'.repeat(80)}`), false);
});

/* ------------------------------------------------------------------------ */
/* Opening, bidding, settling and collecting                                */
/* ------------------------------------------------------------------------ */

/** Answers the wallet's lookup and a successful simulation, recording what was simulated. */
function answerPrepare(network, { wallet = WALLET, signatureEntries, simulate } = {}) {
  const simulated = [];
  network.rpc('getLedgerEntries', () => ledgerEntriesForAccount(wallet));
  network.rpc('simulateTransaction', (params) => {
    const transaction = readBack(params.transaction);
    simulated.push(transaction);
    if (simulate !== undefined) return simulate();
    const { name, args } = invocationOf(transaction);
    const entries = signatureEntries === undefined ? [sourceAccountSignatureEntry(CONTRACT_ID, name, args)] : signatureEntries(name, args);
    return simulationSuccess(NOTHING, { authEntries: entries });
  });
  return simulated;
}

/** The call a prepared change carries, after the checks every prepared change shares. */
function preparedCall(prepared, wallet) {
  assert.equal(prepared.ok, true, JSON.stringify(prepared));
  const change = readBack(prepared.xdr);
  assert.equal(change.source, wallet, 'the connected wallet signs and pays the small fee');
  assert.equal(change.signatures.length, 0, 'nothing is signed here');
  const call = invocationOf(change);
  assert.equal(call.contract, CONTRACT_ID);
  return call;
}

test('an open is open(item, lowest_bid, hours), prepared for the seller’s wallet to sign', async () => {
  await withNetwork(async (network) => {
    const simulated = answerPrepare(network);
    const prepared = await prepareOpen(CONTRACT_ID, SELLER, 'İmzalı afiş', XLM * BigInt(5), 24, ENDPOINTS);
    assert.equal(simulated[0].source, SELLER);
    const call = preparedCall(prepared, SELLER);
    assert.equal(call.name, 'open');
    assert.deepEqual(
      xdrOf(call.args),
      xdrOf([xdr.ScVal.scvString('İmzalı afiş'), nativeToScVal(XLM * BigInt(5), { type: 'i128' }), xdr.ScVal.scvU32(24)]),
    );
  });
});

test('an open whose length is not a whole number of hours is refused before the network is asked', async () => {
  await withNetwork(async (network) => {
    for (const hours of [1.5, Number.NaN, -1, 4_294_967_296, Number.POSITIVE_INFINITY]) {
      assert.deepEqual(await prepareOpen(CONTRACT_ID, SELLER, 'A signed poster', XLM, hours, ENDPOINTS), {
        ok: false,
        reason: 'invalid-value',
      });
    }
    assert.equal(network.requests.length, 0);
  });
});

test('a bid is bid(bidder, amount), prepared for the bidder’s wallet to sign', async () => {
  await withNetwork(async (network) => {
    answerPrepare(network, { wallet: FRIEND });
    const amount = XLM * BigInt(9) + BigInt(3);
    const call = preparedCall(await prepareBid(CONTRACT_ID, BIDDER, amount, ENDPOINTS), BIDDER);
    assert.equal(call.name, 'bid');
    assert.deepEqual(xdrOf(call.args), xdrOf([scAddress(BIDDER), scI128(amount)]));
  });
});

test('a settle is settle() with no values, prepared for whichever wallet sends it', async () => {
  for (const [keypair, wallet] of [
    [WALLET, SELLER],
    [FRIEND, BIDDER],
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network, { wallet: keypair });
      const call = preparedCall(await prepareSettle(CONTRACT_ID, wallet, ENDPOINTS), wallet);
      assert.equal(call.name, 'settle');
      assert.deepEqual(call.args, []);
    });
  }
});

test('a collect is collect(who) for the wallet that signs it', async () => {
  await withNetwork(async (network) => {
    answerPrepare(network, { wallet: FRIEND });
    const call = preparedCall(await prepareCollect(CONTRACT_ID, BIDDER, ENDPOINTS), BIDDER);
    assert.equal(call.name, 'collect');
    assert.deepEqual(xdrOf(call.args), xdrOf([scAddress(BIDDER)]));
  });
});

test('each refusal comes back with its number before anything is signed, and each number has a name', async () => {
  const names = {
    10: 'not-enough-test-xlm',
    900: 'earlier-auction-not-settled',
    901: 'item-length-wrong',
    902: 'lowest-bid-too-low',
    903: 'hours-out-of-range',
    904: 'no-auction-running',
    905: 'bidding-ended',
    906: 'seller-cannot-bid',
    907: 'bid-too-low',
    908: 'bidding-still-open',
    909: 'nothing-kept',
  };
  assert.deepEqual({ ...AUCTION_REFUSALS }, names);
  const prepares = [
    () => prepareOpen(CONTRACT_ID, SELLER, 'A signed poster', XLM, 1, ENDPOINTS),
    () => prepareBid(CONTRACT_ID, SELLER, XLM, ENDPOINTS),
    () => prepareSettle(CONTRACT_ID, SELLER, ENDPOINTS),
    () => prepareCollect(CONTRACT_ID, SELLER, ENDPOINTS),
  ];
  for (const [number, name] of Object.entries(names)) {
    const code = Number(number);
    assert.equal(refusalName(code), name);
    for (const prepare of prepares) {
      await withNetwork(async (network) => {
        answerPrepare(network, { simulate: () => simulationError(`Error(Contract, #${code})`) });
        assert.deepEqual(await prepare(), { ok: false, reason: 'call-refused', code });
        assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), 'nothing was sent');
      });
    }
  }
  // A number this contract does not have, on each side of its own, has no name.
  for (const other of [9, 11, 899, 910, undefined, '907', 907.5]) assert.equal(refusalName(other), null, String(other));
});

test('a change on a contract whose record needs restoring is contract-archived, before anything is signed', async () => {
  const restore = { restorePreamble: { minResourceFee: '1000', transactionData: sorobanData('1000').toXDR('base64') } };
  for (const prepare of [
    () => prepareBid(CONTRACT_ID, SELLER, XLM, ENDPOINTS),
    () => prepareCollect(CONTRACT_ID, SELLER, ENDPOINTS),
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network, { simulate: () => ({ ...simulationSuccess(NOTHING), ...restore }) });
      assert.deepEqual(await prepare(), { ok: false, reason: 'contract-archived' });
    });
  }
});

/** An entry asking `address` itself to sign `name`, as the network gives one when another wallet must sign. */
function addressSignatureEntry(address, name, args) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(address).toScAddress(),
        nonce: new xdr.Int64(7),
        signatureExpirationLedger: 0,
        signature: NOTHING,
      }),
    ),
    rootInvocation: sourceAccountSignatureEntry(CONTRACT_ID, name, args).rootInvocation(),
  });
}

test('an open from a wallet that is not the seller’s is needs-another-signature, and the wallet is never asked', async () => {
  // The contract asks the seller to sign every open: from another wallet, that is another wallet's signature.
  const sellerMustSign = (name, args) => [addressSignatureEntry(SELLER, name, args)];
  await withNetwork(async (network) => {
    answerPrepare(network, { wallet: FRIEND, signatureEntries: sellerMustSign });
    assert.deepEqual(await prepareOpen(CONTRACT_ID, BIDDER, 'A signed poster', XLM, 1, ENDPOINTS), {
      ok: false,
      reason: 'needs-another-signature',
    });
  });
  await withNetwork(async (network) => {
    answerPrepare(network, { wallet: FRIEND, signatureEntries: sellerMustSign });
    const stages = [];
    const change = await openAuction(CONTRACT_ID, BIDDER, 'A signed poster', XLM, 1, (stage) => stages.push(stage), ENDPOINTS);
    assert.deepEqual(change, { ok: false, reason: 'needs-another-signature', hash: null });
    assert.deepEqual(stages, ['preparing'], 'the wallet was never asked to approve');
    assert.deepEqual(network.requests.map((request) => request.json.method), ['getLedgerEntries', 'simulateTransaction']);
  });
});

test('a prepared change waits for the wallet, and without one nothing is sent', async () => {
  // These checks run in Node, where no Varial can be: the wallet step answers that, and nothing goes out.
  for (const [label, change] of [
    ['open', (onStage) => openAuction(CONTRACT_ID, SELLER, 'A signed poster', XLM, 1, onStage, ENDPOINTS)],
    ['bid', (onStage) => placeBid(CONTRACT_ID, SELLER, XLM, onStage, ENDPOINTS)],
    ['settle', (onStage) => settleAuction(CONTRACT_ID, SELLER, onStage, ENDPOINTS)],
    ['collect', (onStage) => collectKept(CONTRACT_ID, SELLER, onStage, ENDPOINTS)],
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network);
      const stages = [];
      assert.deepEqual(await change((stage) => stages.push(stage)), { ok: false, reason: 'wallet-missing', hash: null }, label);
      assert.deepEqual(stages, ['preparing', 'approving'], label);
      assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), `${label}: nothing was sent`);
    });
  }
});

/** A bid prepared against the stand-in and signed by the bidder's wallet, for the test network. */
async function signedBid() {
  const setup = installFakeNetwork();
  try {
    answerPrepare(setup, { wallet: FRIEND });
    const prepared = await prepareBid(CONTRACT_ID, BIDDER, XLM * BigInt(5), ENDPOINTS);
    assert.equal(prepared.ok, true);
    return { signedXdr: signAs(FRIEND, prepared.xdr), hash: readBack(prepared.xdr).hash().toString('hex') };
  } finally {
    setup.restore();
  }
}

test('a signed change is sent once and confirmed, and keeps its reference only where it is or may be on the network', async () => {
  const { signedXdr, hash } = await signedBid();
  await withNetwork(async (network) => {
    network.rpc('sendTransaction', (params) => {
      assert.equal(params.transaction, signedXdr);
      return sendAnswer('PENDING', hash);
    });
    const answers = ['NOT_FOUND', 'SUCCESS'];
    network.rpc('getTransaction', () => transactionAnswer(answers.shift(), hash));
    assert.deepEqual(await sendSignedChange(signedXdr, ENDPOINTS), { ok: true, hash });
  });
  await withNetwork(async (network) => {
    // Refused on the network with the contract's number (someone else bid first): on the explorer too.
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () =>
      transactionAnswer('FAILED', hash, { diagnosticEventsXdr: [diagnosticContractError(907).toXDR('base64')] }),
    );
    assert.deepEqual(await sendSignedChange(signedXdr, ENDPOINTS), { ok: false, reason: 'call-refused', code: 907, hash });
  });
  await withNetwork(async (network) => {
    // Never confirmed within the wait: it may still go through, so it keeps its reference.
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () => transactionAnswer('NOT_FOUND', hash));
    assert.deepEqual(await sendSignedChange(signedXdr, ENDPOINTS), { ok: false, reason: 'still-pending', hash });
  });
  await withNetwork(async (network) => {
    // The network did not take it: nothing to see on the explorer.
    network.rpc('sendTransaction', () => sendAnswer('TRY_AGAIN_LATER', hash));
    assert.deepEqual(await sendSignedChange(signedXdr, ENDPOINTS), { ok: false, reason: 'busy', hash: null });
  });
  await withNetwork(async (network) => {
    assert.deepEqual(await sendSignedChange('', ENDPOINTS), { ok: false, reason: 'not-a-transaction', hash: null });
    assert.equal(network.requests.length, 0);
  });
});

/* ------------------------------------------------------------------------ */
/* The library's numbers are the contract's own                             */
/* ------------------------------------------------------------------------ */

test('the limits and the refusal numbers written in the library are the ones in the contract', () => {
  // Read from the contract's own source, so a change to one side alone fails here. The
  // contract's tests prove what each number does; this only keeps the two files in step.
  const source = readFileSync(new URL('../contracts/auction/src/lib.rs', import.meta.url), 'utf8');
  const constant = (name) => {
    const found = new RegExp(`^const ${name}: (?:u32|u64|i128) = ([0-9_]+|ONE_TEST_XLM);$`, 'm').exec(source);
    assert.ok(found !== null, `the contract has the constant ${name}`);
    return found[1] === 'ONE_TEST_XLM' ? constant('ONE_TEST_XLM') : BigInt(found[1].replaceAll('_', ''));
  };
  assert.equal(constant('ONE_TEST_XLM'), XLM);
  assert.equal(BigInt(AUCTION_LIMITS.itemMostBytes), constant('ITEM_MOST_BYTES'));
  assert.equal(AUCTION_LIMITS.lowestBidLeast, constant('LOWEST_BID_LEAST'));
  assert.equal(BigInt(AUCTION_LIMITS.hoursLeast), constant('HOURS_LEAST'));
  assert.equal(BigInt(AUCTION_LIMITS.hoursMost), constant('HOURS_MOST'));
  assert.equal(BigInt(AUCTION_LIMITS.historyMost), constant('HISTORY_MOST'));

  // `EarlierAuctionNotSettled = 900,` becomes `[900, 'earlier-auction-not-settled']`.
  const refusals = [...source.matchAll(/^ {4}([A-Z][A-Za-z]+) = (9\d\d),$/gm)].map(([, name, number]) => [
    Number(number),
    name.replace(/[A-Z]/g, (letter, at) => `${at === 0 ? '' : '-'}${letter.toLowerCase()}`),
  ]);
  assert.equal(refusals.length, 10);
  for (const [number, name] of refusals) assert.equal(refusalName(number), name, `${number}`);
});
