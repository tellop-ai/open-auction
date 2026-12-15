//! One test for each promise of the auction contract: the publish, the
//! seller's open, a bid, the settle, the collect and every refusal, each limit
//! exactly on it and one on each side. The test money that goes in and out is
//! counted to the last stroop, and time moves with `set_timestamp`. No test
//! reaches the network or reads a file.
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, EnvTestConfig, IssuerFlags, Ledger as _, MockAuth, MockAuthInvoke, StellarAssetIssuer,
    },
    token::{StellarAssetClient, TokenClient},
    xdr::{AccountId, PublicKey, ScAddress, Uint256},
    IntoVal, InvokeError, TryFromVal,
};

/// A test environment that writes no snapshot files.
fn new_env() -> Env {
    Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    })
}

// Every number is written out here, not taken from the contract's constants,
// so a change to one of them fails a test.

/// A ledger time in 2026, so "now" is realistic.
const START: u64 = 1_790_000_000;
const HOUR: u64 = 3_600;
/// One test XLM in stroops.
const XLM: i128 = 10_000_000;
/// What every test wallet starts with.
const POCKET: i128 = 1_000 * XLM;
const ONE_DAY: u32 = 17_280;
const THIRTY_DAYS: u32 = 30 * ONE_DAY;
/// The test money's own refusals that these tests meet.
const NOT_ENOUGH_MONEY: u32 = 10;
const CANNOT_RECEIVE: u32 = 11;

/// One published auction contract on a registered test money contract, with
/// every signature mocked unless a test says otherwise.
struct Fixture {
    e: Env,
    seller: Address,
    id: Address,
    house: AuctionHouseClient<'static>,
    money: TokenClient<'static>,
    minter: StellarAssetClient<'static>,
    issuer: StellarAssetIssuer,
}

impl Fixture {
    fn new() -> Self {
        Fixture::sold_by(|e| Address::generate(e))
    }

    /// A fixture whose seller is the wallet that `seller` makes.
    fn sold_by(seller: impl FnOnce(&Env) -> Address) -> Self {
        let e = new_env();
        e.ledger().set_timestamp(START);
        let seller = seller(&e);
        let sac = e.register_stellar_asset_contract_v2(Address::generate(&e));
        // Registered before any signature is mocked: a constructor that asked for one fails here, as at publish.
        let id = e.register(AuctionHouse, AuctionHouseArgs::__constructor(&seller, &sac.address()));
        e.mock_all_auths();
        Fixture {
            house: AuctionHouseClient::new(&e, &id),
            money: TokenClient::new(&e, &sac.address()),
            minter: StellarAssetClient::new(&e, &sac.address()),
            issuer: sac.issuer(),
            e,
            seller,
            id,
        }
    }

    /// A fixture whose auction 1 is open: "A signed poster", first bids from `lowest_bid`, for `hours` hours.
    fn with_auction(lowest_bid: i128, hours: u32) -> Self {
        let f = Fixture::new();
        assert_eq!(f.open(lowest_bid, hours), 1);
        f
    }

    fn text(&self, words: &str) -> String {
        String::from_str(&self.e, words)
    }

    /// The seller opens an auction for "A signed poster" and gets its number.
    fn open(&self, lowest_bid: i128, hours: u32) -> u32 {
        self.house.open(&self.text("A signed poster"), &lowest_bid, &hours)
    }

    /// A new wallet holding 1,000 test XLM.
    fn wallet(&self) -> Address {
        let who = Address::generate(&self.e);
        self.minter.mint(&who, &POCKET);
        who
    }

    fn at(&self, time: u64) {
        self.e.ledger().set_timestamp(time);
    }

    fn holds(&self, who: &Address) -> i128 {
        self.money.balance(who)
    }

    /// The test money the contract holds.
    fn held(&self) -> i128 {
        self.money.balance(&self.id)
    }

    fn running(&self) -> Auction {
        self.house.auction().expect("an auction is running")
    }

    /// Makes the test money refuse to pay `who`, as a stand-in for a wallet
    /// that cannot receive (on the test network: an account that is gone).
    fn cannot_receive(&self, who: &Address) {
        self.issuer.set_flag(IssuerFlags::RevocableFlag);
        self.minter.set_authorized(who, &false);
    }

    fn can_receive(&self, who: &Address) {
        self.minter.set_authorized(who, &true);
    }

    /// `open` carrying exactly `signer`'s signature: whether it went through.
    fn open_signed_by(&self, signer: &Address) -> bool {
        let item = self.text("A signed poster");
        self.house
            .mock_auths(&[MockAuth {
                address: signer,
                invoke: &MockAuthInvoke {
                    contract: &self.id,
                    fn_name: "open",
                    args: (&item, 5 * XLM, 24_u32).into_val(&self.e),
                    sub_invokes: &[],
                },
            }])
            .try_open(&item, &(5 * XLM), &24)
            .is_ok()
    }

    /// `bid(bidder, amount)` carrying exactly `signer`'s signature, for the bid and the payment inside it: whether it went through.
    fn bid_signed_by(&self, signer: &Address, bidder: &Address, amount: i128) -> bool {
        let payment = [MockAuthInvoke {
            contract: &self.money.address,
            fn_name: "transfer",
            args: (bidder, &self.id, amount).into_val(&self.e),
            sub_invokes: &[],
        }];
        self.house
            .mock_auths(&[MockAuth {
                address: signer,
                invoke: &MockAuthInvoke {
                    contract: &self.id,
                    fn_name: "bid",
                    args: (bidder, amount).into_val(&self.e),
                    sub_invokes: &payment,
                },
            }])
            .try_bid(bidder, &amount)
            .is_ok()
    }

    /// `collect(who)` carrying exactly `signer`'s signature: whether it went through.
    fn collect_signed_by(&self, signer: &Address, who: &Address) -> bool {
        self.house
            .mock_auths(&[MockAuth {
                address: signer,
                invoke: &MockAuthInvoke {
                    contract: &self.id,
                    fn_name: "collect",
                    args: (who,).into_val(&self.e),
                    sub_invokes: &[],
                },
            }])
            .try_collect(who)
            .is_ok()
    }

    fn instance_ttl(&self) -> u32 {
        self.e.as_contract(&self.id, || self.e.storage().instance().get_ttl())
    }

    fn kept_ttl(&self, who: &Address) -> u32 {
        self.e
            .as_contract(&self.id, || self.e.storage().persistent().get_ttl(&DataKey::AuctionKept(who.clone())))
    }
}

// ----------------------------------------------------------------- publishing

#[test]
fn t01_publish_asks_no_signature_and_stores_the_seller() {
    let e = new_env();
    let seller = Address::generate(&e);
    let sac = e.register_stellar_asset_contract_v2(Address::generate(&e));
    // Nothing is mocked: a constructor that asked for any signature would fail this register.
    let id = e.register(AuctionHouse, AuctionHouseArgs::__constructor(&seller, &sac.address()));
    assert!(e.auths().is_empty());
    let house = AuctionHouseClient::new(&e, &id);
    // Every read answers with no signature mocked, and shows an empty start.
    assert_eq!(house.owner(), seller);
    assert_eq!(house.auction(), None);
    assert_eq!(house.history().len(), 0);
    assert_eq!(house.bid_step(), XLM);
    assert_eq!(house.kept_for(&seller), 0);
}

// -------------------------------------------------------------------- opening

#[test]
fn t02_the_seller_opens_auction_one_and_its_end_is_counted_from_the_call() {
    let f = Fixture::new();
    let number = f.house.open(&f.text("A signed poster"), &(5 * XLM), &24);
    assert_eq!(number, 1);
    assert_eq!(
        f.house.auction(),
        Some(Auction {
            number: 1,
            item: f.text("A signed poster"),
            lowest_bid: 5 * XLM,
            ends_at: START + 24 * HOUR,
            best_bid: 0,
            best_bidder: None,
        })
    );
    // Opening moves no money and is not history yet.
    assert_eq!(f.held(), 0);
    assert_eq!(f.house.history().len(), 0);
}

#[test]
fn t03_only_the_seller_opens() {
    let f = Fixture::new();
    let stranger = f.wallet();
    // Signed by another wallet, and signed by nobody: refused, and nothing opens.
    assert!(!f.open_signed_by(&stranger));
    assert_eq!(
        f.house.mock_auths(&[]).try_open(&f.text("A signed poster"), &(5 * XLM), &24),
        Err(Err(InvokeError::Abort))
    );
    assert_eq!(f.house.auction(), None);
    // Control: the same call signed by the seller goes through.
    assert!(f.open_signed_by(&f.seller));
    assert_eq!(f.running().number, 1);
}

#[test]
fn t04_an_item_description_is_1_to_160_bytes() {
    let opened_with = |item: &str| {
        let f = Fixture::new();
        f.house.try_open(&f.text(item), &(5 * XLM), &24)
    };
    assert_eq!(opened_with(""), Err(Ok(Error::ItemLengthWrong)));
    assert_eq!(opened_with("a"), Ok(Ok(1)));
    assert_eq!(opened_with("ab"), Ok(Ok(1)));
    assert_eq!(opened_with(&"a".repeat(159)), Ok(Ok(1)));
    assert_eq!(opened_with(&"a".repeat(160)), Ok(Ok(1)));
    assert_eq!(opened_with(&"a".repeat(161)), Err(Ok(Error::ItemLengthWrong)));
    // The limit counts bytes: a Turkish letter such as "ş" is two of them.
    assert_eq!(opened_with(&"ş".repeat(80)), Ok(Ok(1)));
    assert_eq!(opened_with(&std::format!("a{}", "ş".repeat(80))), Err(Ok(Error::ItemLengthWrong)));
}

#[test]
fn t05_the_lowest_bid_is_at_least_one_test_xlm() {
    let opened_with = |lowest_bid: i128| {
        let f = Fixture::new();
        f.house.try_open(&f.text("A signed poster"), &lowest_bid, &24)
    };
    assert_eq!(opened_with(-XLM), Err(Ok(Error::LowestBidTooLow)));
    assert_eq!(opened_with(0), Err(Ok(Error::LowestBidTooLow)));
    assert_eq!(opened_with(XLM - 1), Err(Ok(Error::LowestBidTooLow)));
    assert_eq!(opened_with(XLM), Ok(Ok(1)));
    assert_eq!(opened_with(XLM + 1), Ok(Ok(1)));
}

#[test]
fn t06_an_auction_lasts_1_to_168_hours() {
    let opened_for = |hours: u32| {
        let f = Fixture::new();
        let answer = f.house.try_open(&f.text("A signed poster"), &(5 * XLM), &hours);
        (answer, f.house.auction().map(|auction| auction.ends_at))
    };
    assert_eq!(opened_for(0), (Err(Ok(Error::HoursOutOfRange)), None));
    assert_eq!(opened_for(1), (Ok(Ok(1)), Some(START + HOUR)));
    assert_eq!(opened_for(2), (Ok(Ok(1)), Some(START + 2 * HOUR)));
    assert_eq!(opened_for(167), (Ok(Ok(1)), Some(START + 167 * HOUR)));
    assert_eq!(opened_for(168), (Ok(Ok(1)), Some(START + 168 * HOUR)));
    assert_eq!(opened_for(169), (Err(Ok(Error::HoursOutOfRange)), None));
    assert_eq!(opened_for(u32::MAX), (Err(Ok(Error::HoursOutOfRange)), None));
}

#[test]
fn t07_one_auction_at_a_time_until_the_earlier_one_is_settled() {
    let f = Fixture::with_auction(5 * XLM, 1);
    let again = || f.house.try_open(&f.text("A second poster"), &(5 * XLM), &1);
    // While it takes bids.
    assert_eq!(again(), Err(Ok(Error::EarlierAuctionNotSettled)));
    // After its end, while nobody has settled it.
    f.at(START + HOUR);
    assert_eq!(again(), Err(Ok(Error::EarlierAuctionNotSettled)));
    assert_eq!(f.running().item, f.text("A signed poster"));
    // Once settled, the next auction takes the next number.
    f.house.settle();
    assert_eq!(again(), Ok(Ok(2)));
    assert_eq!(f.running().number, 2);
    assert_eq!(f.running().ends_at, START + 2 * HOUR);
}

// -------------------------------------------------------------------- bidding

#[test]
fn t08_a_first_bid_is_at_least_the_lowest_bid() {
    let first_bid = |amount: i128| {
        let f = Fixture::with_auction(5 * XLM, 24);
        let ada = f.wallet();
        (f.house.try_bid(&ada, &amount), f.held(), f.holds(&ada))
    };
    assert_eq!(first_bid(5 * XLM - 1), (Err(Ok(Error::BidTooLow)), 0, POCKET));
    assert_eq!(first_bid(5 * XLM), (Ok(Ok(())), 5 * XLM, POCKET - 5 * XLM));
    assert_eq!(first_bid(5 * XLM + 1), (Ok(Ok(())), 5 * XLM + 1, POCKET - 5 * XLM - 1));
    assert_eq!(first_bid(0), (Err(Ok(Error::BidTooLow)), 0, POCKET));
    assert_eq!(first_bid(-5 * XLM), (Err(Ok(Error::BidTooLow)), 0, POCKET));
}

#[test]
fn t09_a_later_bid_beats_the_best_bid_by_at_least_one_test_xlm() {
    let second_bid = |amount: i128| {
        let f = Fixture::with_auction(5 * XLM, 24);
        let (ada, bo) = (f.wallet(), f.wallet());
        f.house.bid(&ada, &(7 * XLM));
        (f.house.try_bid(&bo, &amount), f.running().best_bid)
    };
    // The same amount, and one stroop short of the step: the best bid stays.
    assert_eq!(second_bid(7 * XLM), (Err(Ok(Error::BidTooLow)), 7 * XLM));
    assert_eq!(second_bid(8 * XLM - 1), (Err(Ok(Error::BidTooLow)), 7 * XLM));
    assert_eq!(second_bid(8 * XLM), (Ok(Ok(())), 8 * XLM));
    assert_eq!(second_bid(8 * XLM + 1), (Ok(Ok(())), 8 * XLM + 1));
}

#[test]
fn t10_the_contract_holds_the_best_bid_and_pays_an_outbid_bidder_back_in_the_same_call() {
    let f = Fixture::with_auction(5 * XLM, 24);
    let (ada, bo) = (f.wallet(), f.wallet());

    f.house.bid(&ada, &(5 * XLM));
    assert_eq!((f.holds(&ada), f.holds(&bo), f.held()), (POCKET - 5 * XLM, POCKET, 5 * XLM));
    assert_eq!(f.running().best_bidder, Some(ada.clone()));

    // Bo's better bid comes in, and Ada has all of hers again at once.
    f.house.bid(&bo, &(9 * XLM + 3));
    assert_eq!((f.holds(&ada), f.holds(&bo), f.held()), (POCKET, POCKET - 9 * XLM - 3, 9 * XLM + 3));
    assert_eq!(f.running().best_bid, 9 * XLM + 3);
    assert_eq!(f.running().best_bidder, Some(bo.clone()));
    // Nothing had to be kept, and the seller has nothing before the end.
    assert_eq!((f.house.kept_for(&ada), f.house.kept_for(&bo)), (0, 0));
    assert_eq!(f.holds(&f.seller), 0);
}

#[test]
fn t11_the_best_bidder_may_raise_their_own_bid() {
    let f = Fixture::with_auction(5 * XLM, 24);
    let ada = f.wallet();
    f.house.bid(&ada, &(5 * XLM));
    // Not by less than the step, even against their own bid.
    assert_eq!(f.house.try_bid(&ada, &(6 * XLM - 1)), Err(Ok(Error::BidTooLow)));
    // The new bid goes in and the old one comes back: the contract holds only the new one.
    f.house.bid(&ada, &(8 * XLM));
    assert_eq!((f.holds(&ada), f.held()), (POCKET - 8 * XLM, 8 * XLM));
    assert_eq!(f.house.kept_for(&ada), 0);
}

#[test]
fn t12_the_seller_cannot_bid() {
    let f = Fixture::with_auction(5 * XLM, 24);
    f.minter.mint(&f.seller, &POCKET);
    assert_eq!(f.house.try_bid(&f.seller, &(5 * XLM)), Err(Ok(Error::SellerCannotBid)));
    assert_eq!((f.holds(&f.seller), f.held()), (POCKET, 0));
    assert_eq!(f.running().best_bidder, None);
}

#[test]
fn t13_a_bid_needs_the_bidders_own_signature() {
    let f = Fixture::with_auction(5 * XLM, 24);
    let (ada, mallory) = (f.wallet(), f.wallet());
    // Signed by another wallet, and signed by nobody: refused, and no money moves.
    assert!(!f.bid_signed_by(&mallory, &ada, 5 * XLM));
    assert_eq!(f.house.mock_auths(&[]).try_bid(&ada, &(5 * XLM)), Err(Err(InvokeError::Abort)));
    assert_eq!((f.holds(&ada), f.held()), (POCKET, 0));
    assert_eq!(f.running().best_bidder, None);
    // Control: the same bid signed by the bidder goes through.
    assert!(f.bid_signed_by(&ada, &ada, 5 * XLM));
    assert_eq!((f.holds(&ada), f.held()), (POCKET - 5 * XLM, 5 * XLM));
}

#[test]
fn t14_a_bid_or_a_settle_with_no_auction_running_is_refused() {
    let f = Fixture::new();
    let ada = f.wallet();
    // Before the first auction.
    assert_eq!(f.house.try_bid(&ada, &(5 * XLM)), Err(Ok(Error::NoAuctionRunning)));
    assert_eq!(f.house.try_settle(), Err(Ok(Error::NoAuctionRunning)));
    // After an auction was settled: a second settle too.
    f.open(5 * XLM, 1);
    f.at(START + HOUR);
    f.house.settle();
    assert_eq!(f.house.try_bid(&ada, &(5 * XLM)), Err(Ok(Error::NoAuctionRunning)));
    assert_eq!(f.house.try_settle(), Err(Ok(Error::NoAuctionRunning)));
    assert_eq!((f.holds(&ada), f.held()), (POCKET, 0));
}

#[test]
fn t15_bids_stop_exactly_at_the_end() {
    let bid_at = |time: u64| {
        let f = Fixture::with_auction(5 * XLM, 2);
        let ada = f.wallet();
        f.at(time);
        (f.house.try_bid(&ada, &(5 * XLM)), f.held())
    };
    let end = START + 2 * HOUR;
    assert_eq!(bid_at(end - 1), (Ok(Ok(())), 5 * XLM));
    assert_eq!(bid_at(end), (Err(Ok(Error::BiddingEnded)), 0));
    assert_eq!(bid_at(end + 1), (Err(Ok(Error::BiddingEnded)), 0));
}

#[test]
fn t16_a_bid_above_what_the_wallet_holds_is_the_test_moneys_refusal_and_changes_nothing() {
    let f = Fixture::with_auction(5 * XLM, 24);
    let (ada, bo) = (f.wallet(), f.wallet());
    f.house.bid(&ada, &(5 * XLM));
    // Bo holds exactly 1,000 test XLM: that much is a bid, one stroop more is not.
    assert_eq!(
        f.house.try_bid(&bo, &(POCKET + 1)),
        Err(Err(InvokeError::Contract(NOT_ENOUGH_MONEY)))
    );
    assert_eq!((f.holds(&ada), f.holds(&bo), f.held()), (POCKET - 5 * XLM, POCKET, 5 * XLM));
    assert_eq!(f.running().best_bidder, Some(ada.clone()));
    f.house.bid(&bo, &POCKET);
    assert_eq!((f.holds(&ada), f.holds(&bo), f.held()), (POCKET, 0, POCKET));
}

// --------------------------------------- a payment that cannot go through

#[test]
fn t17_an_outbid_bidder_who_cannot_be_paid_does_not_block_the_auction_and_collects_later() {
    let f = Fixture::with_auction(5 * XLM, 24);
    let (ada, bo) = (f.wallet(), f.wallet());
    f.house.bid(&ada, &(5 * XLM));
    f.cannot_receive(&ada);

    // Bo's bid still goes through: the contract keeps Ada's 5 test XLM for her.
    f.house.bid(&bo, &(6 * XLM));
    assert_eq!(f.running().best_bidder, Some(bo.clone()));
    assert_eq!(f.house.kept_for(&ada), 5 * XLM);
    assert_eq!((f.holds(&ada), f.holds(&bo), f.held()), (POCKET - 5 * XLM, POCKET - 6 * XLM, 11 * XLM));

    // While her wallet still cannot receive, a collect fails whole and the amount stays kept.
    assert_eq!(f.house.try_collect(&ada), Err(Err(InvokeError::Contract(CANNOT_RECEIVE))));
    assert_eq!(f.house.kept_for(&ada), 5 * XLM);
    assert_eq!(f.held(), 11 * XLM);

    // Once it can, she collects all of it, once.
    f.can_receive(&ada);
    assert_eq!(f.house.collect(&ada), 5 * XLM);
    assert_eq!(f.house.kept_for(&ada), 0);
    assert_eq!((f.holds(&ada), f.held()), (POCKET, 6 * XLM));
    assert_eq!(f.house.try_collect(&ada), Err(Ok(Error::NothingKept)));
}

#[test]
fn t18_amounts_kept_for_one_wallet_add_up() {
    let f = Fixture::with_auction(5 * XLM, 24);
    let (ada, bo) = (f.wallet(), f.wallet());
    f.house.bid(&ada, &(5 * XLM));
    f.cannot_receive(&ada);
    f.house.bid(&bo, &(6 * XLM));
    // Ada can pay again, bids again, then cannot be paid again.
    f.can_receive(&ada);
    f.house.bid(&ada, &(7 * XLM));
    f.cannot_receive(&ada);
    f.house.bid(&bo, &(8 * XLM + 1));
    assert_eq!(f.house.kept_for(&ada), 12 * XLM);
    assert_eq!(f.held(), 12 * XLM + 8 * XLM + 1);
    f.can_receive(&ada);
    assert_eq!(f.house.collect(&ada), 12 * XLM);
    assert_eq!((f.holds(&ada), f.holds(&bo), f.held()), (POCKET, POCKET - 8 * XLM - 1, 8 * XLM + 1));
}

#[test]
fn t19_only_the_wallet_itself_collects_and_only_what_is_kept_for_it() {
    let f = Fixture::with_auction(5 * XLM, 24);
    let (ada, bo, mallory) = (f.wallet(), f.wallet(), f.wallet());
    f.house.bid(&ada, &(5 * XLM));
    f.cannot_receive(&ada);
    f.house.bid(&bo, &(6 * XLM));
    f.can_receive(&ada);

    // A wallet with nothing kept, the best bidder included, collects nothing.
    assert_eq!(f.house.try_collect(&mallory), Err(Ok(Error::NothingKept)));
    assert_eq!(f.house.try_collect(&bo), Err(Ok(Error::NothingKept)));
    // Signed by another wallet, and signed by nobody: refused.
    assert!(!f.collect_signed_by(&mallory, &ada));
    assert_eq!(f.house.mock_auths(&[]).try_collect(&ada), Err(Err(InvokeError::Abort)));
    assert_eq!((f.house.kept_for(&ada), f.held()), (5 * XLM, 11 * XLM));
    // Control: signed by Ada herself, it goes through.
    assert!(f.collect_signed_by(&ada, &ada));
    assert_eq!((f.holds(&ada), f.holds(&mallory), f.held()), (POCKET, POCKET, 6 * XLM));
}

// ------------------------------------------------------------------- settling

#[test]
fn t20_settling_starts_exactly_at_the_end() {
    let settled_at = |time: u64| {
        let f = Fixture::with_auction(5 * XLM, 2);
        f.at(time);
        (f.house.try_settle(), f.house.history().len())
    };
    let end = START + 2 * HOUR;
    assert_eq!(settled_at(end - 1), (Err(Ok(Error::BiddingStillOpen)), 0));
    assert_eq!(settled_at(end), (Ok(Ok(())), 1));
    assert_eq!(settled_at(end + 1), (Ok(Ok(())), 1));
}

#[test]
fn t21_anyone_settles_and_the_seller_receives_the_best_bid_to_the_last_stroop() {
    let f = Fixture::with_auction(5 * XLM, 24);
    let (ada, bo) = (f.wallet(), f.wallet());
    f.house.bid(&ada, &(5 * XLM));
    f.house.bid(&bo, &(9 * XLM + 3));
    f.at(START + 24 * HOUR);

    // No signature at all is given: the call is anyone's.
    f.house.mock_auths(&[]).settle();
    assert_eq!(f.holds(&f.seller), 9 * XLM + 3);
    assert_eq!((f.holds(&ada), f.holds(&bo), f.held()), (POCKET, POCKET - 9 * XLM - 3, 0));
    // Every stroop that came in went out: two wallets started with 1,000 test XLM each.
    assert_eq!(f.holds(&f.seller) + f.holds(&ada) + f.holds(&bo) + f.held(), 2 * POCKET);

    // The auction is history now, as it stood at the end, and none is running.
    assert_eq!(f.house.auction(), None);
    let history = f.house.history();
    assert_eq!(history.len(), 1);
    assert_eq!(
        history.get_unchecked(0),
        Auction {
            number: 1,
            item: f.text("A signed poster"),
            lowest_bid: 5 * XLM,
            ends_at: START + 24 * HOUR,
            best_bid: 9 * XLM + 3,
            best_bidder: Some(bo.clone()),
        }
    );
}

#[test]
fn t22_an_auction_with_no_bid_just_closes() {
    let f = Fixture::with_auction(5 * XLM, 1);
    f.at(START + HOUR);
    f.house.settle();
    assert_eq!((f.holds(&f.seller), f.held()), (0, 0));
    assert_eq!(f.house.auction(), None);
    let closed = f.house.history().get_unchecked(0);
    assert_eq!((closed.number, closed.best_bid, closed.best_bidder), (1, 0, None));
}

#[test]
fn t23_a_seller_who_cannot_be_paid_does_not_block_the_settle_and_collects_later() {
    let f = Fixture::with_auction(5 * XLM, 1);
    let ada = f.wallet();
    f.house.bid(&ada, &(5 * XLM));
    f.cannot_receive(&f.seller);
    f.at(START + HOUR);

    // The auction still settles: the best bid is kept for the seller.
    f.house.settle();
    assert_eq!(f.house.auction(), None);
    assert_eq!(f.house.history().len(), 1);
    assert_eq!((f.house.kept_for(&f.seller), f.holds(&f.seller), f.held()), (5 * XLM, 0, 5 * XLM));
    // The seller may open the next auction meanwhile, and collects once the wallet can receive.
    assert_eq!(f.open(5 * XLM, 1), 2);
    f.can_receive(&f.seller);
    assert_eq!(f.house.collect(&f.seller), 5 * XLM);
    assert_eq!((f.house.kept_for(&f.seller), f.holds(&f.seller), f.held()), (0, 5 * XLM, 0));
}

// -------------------------------------------------------------------- history

/// Runs `count` auctions to their end, one hour each, the first with a bid, and gives the numbers the history holds.
fn history_after(count: u32) -> std::vec::Vec<u32> {
    let f = Fixture::new();
    let ada = f.wallet();
    for round in 1..=count {
        assert_eq!(f.open(5 * XLM, 1), round);
        if round == 1 {
            f.house.bid(&ada, &(5 * XLM));
        }
        f.at(START + u64::from(round) * HOUR);
        f.house.settle();
    }
    f.house.history().iter().map(|auction| auction.number).collect()
}

#[test]
fn t24_the_history_keeps_the_last_five_finished_auctions_oldest_first() {
    assert_eq!(history_after(1), [1]);
    assert_eq!(history_after(4), [1, 2, 3, 4]);
    assert_eq!(history_after(5), [1, 2, 3, 4, 5]);
    // The sixth pushes the first out; the numbers go on.
    assert_eq!(history_after(6), [2, 3, 4, 5, 6]);
    assert_eq!(history_after(7), [3, 4, 5, 6, 7]);
}

// ---------------------------------------------------- the whole way, counted

#[test]
fn t25_across_auctions_every_stroop_is_in_a_wallet_or_in_the_contract() {
    let f = Fixture::new();
    let (ada, bo, cem) = (f.wallet(), f.wallet(), f.wallet());
    let everywhere = || f.holds(&f.seller) + f.holds(&ada) + f.holds(&bo) + f.holds(&cem) + f.held();
    let owed = || f.house.kept_for(&f.seller) + f.house.kept_for(&ada) + f.house.kept_for(&bo) + f.house.kept_for(&cem);
    // What the contract holds is always the best bid plus what it keeps for wallets.
    let balanced = |best_bid: i128| {
        assert_eq!(everywhere(), 3 * POCKET);
        assert_eq!(f.held(), best_bid + owed());
    };

    f.open(2 * XLM, 3);
    balanced(0);
    f.house.bid(&ada, &(2 * XLM));
    balanced(2 * XLM);
    f.house.bid(&bo, &(3 * XLM + 7));
    balanced(3 * XLM + 7);
    f.cannot_receive(&bo);
    f.house.bid(&cem, &(40 * XLM + 1));
    balanced(40 * XLM + 1);
    f.house.bid(&ada, &(41 * XLM + 1));
    balanced(41 * XLM + 1);
    f.at(START + 3 * HOUR);
    f.house.settle();
    balanced(0);
    assert_eq!(f.holds(&f.seller), 41 * XLM + 1);

    // A second auction, while Bo's 3.0000007 test XLM is still kept.
    f.open(XLM, 1);
    f.house.bid(&cem, &XLM);
    balanced(XLM);
    f.can_receive(&bo);
    assert_eq!(f.house.collect(&bo), 3 * XLM + 7);
    balanced(XLM);
    f.at(START + 4 * HOUR);
    f.house.settle();
    balanced(0);

    assert_eq!(f.held(), 0);
    assert_eq!(f.holds(&f.seller), 42 * XLM + 1);
    assert_eq!(f.holds(&ada), POCKET - 41 * XLM - 1);
    assert_eq!(f.holds(&bo), POCKET);
    assert_eq!(f.holds(&cem), POCKET - XLM);
}

// ------------------------------------------------------------- staying alive

#[test]
fn t26_publish_and_every_change_keep_the_records_alive_for_30_days() {
    let f = Fixture::new();
    let (ada, bo) = (f.wallet(), f.wallet());
    assert_eq!(f.instance_ttl(), THIRTY_DAYS);
    // Two days on, the lifetime has dropped below the top-up line.
    let two_days_later = || {
        f.e.ledger().set_sequence_number(f.e.ledger().sequence() + 2 * ONE_DAY);
        f.at(f.e.ledger().timestamp() + 48 * HOUR);
        assert_eq!(f.instance_ttl(), THIRTY_DAYS - 2 * ONE_DAY);
    };

    two_days_later();
    f.open(5 * XLM, 96);
    assert_eq!(f.instance_ttl(), THIRTY_DAYS);

    two_days_later();
    f.house.bid(&ada, &(5 * XLM));
    assert_eq!(f.instance_ttl(), THIRTY_DAYS);

    // A kept amount is a record of its own, alive for 30 days from the call that kept it.
    f.cannot_receive(&ada);
    f.house.bid(&bo, &(6 * XLM));
    assert_eq!(f.kept_ttl(&ada), THIRTY_DAYS);
    f.can_receive(&ada);

    two_days_later();
    f.house.collect(&ada);
    assert_eq!(f.instance_ttl(), THIRTY_DAYS);

    // Four days after the open, the auction has ended.
    two_days_later();
    f.house.settle();
    assert_eq!(f.instance_ttl(), THIRTY_DAYS);

    // A read changes nothing, so it tops nothing up.
    two_days_later();
    f.house.history();
    assert_eq!(f.instance_ttl(), THIRTY_DAYS - 2 * ONE_DAY);
}

// -------------------------------------------- what the page's words lean on

#[test]
fn t27_a_raise_needs_the_whole_new_bid_because_it_goes_in_before_the_old_one_comes_back() {
    let raise_to = |amount: i128| {
        let f = Fixture::with_auction(5 * XLM, 24);
        let ada = f.wallet();
        f.house.bid(&ada, &(5 * XLM));
        // Ada now holds 995 test XLM, and the contract holds her 5.
        (f.house.try_bid(&ada, &amount), f.holds(&ada), f.held())
    };
    let holds = POCKET - 5 * XLM;
    assert_eq!(raise_to(holds - 1), (Ok(Ok(())), 5 * XLM + 1, holds - 1));
    assert_eq!(raise_to(holds), (Ok(Ok(())), 5 * XLM, holds));
    // One stroop more than the wallet holds is the test money's refusal, although the old bid would cover it.
    assert_eq!(
        raise_to(holds + 1),
        (Err(Err(InvokeError::Contract(NOT_ENOUGH_MONEY))), holds, 5 * XLM)
    );
}

#[test]
fn t28_the_last_second_takes_a_bid_and_the_end_second_takes_only_the_settle() {
    let f = Fixture::with_auction(5 * XLM, 1);
    let (ada, bo) = (f.wallet(), f.wallet());
    let end = START + HOUR;

    f.at(end - 1);
    assert_eq!(f.house.try_settle(), Err(Ok(Error::BiddingStillOpen)));
    f.house.bid(&ada, &(5 * XLM));

    f.at(end);
    assert_eq!(f.house.try_bid(&bo, &(6 * XLM)), Err(Ok(Error::BiddingEnded)));
    assert_eq!(f.house.try_open(&f.text("A second poster"), &(5 * XLM), &1), Err(Ok(Error::EarlierAuctionNotSettled)));
    f.house.settle();
    assert_eq!(
        (f.holds(&f.seller), f.holds(&ada), f.holds(&bo), f.held()),
        (5 * XLM, POCKET - 5 * XLM, POCKET, 0)
    );
    // In that same second the seller opens the next one, and it ends an hour from now.
    assert_eq!(f.open(5 * XLM, 1), 2);
    assert_eq!(f.running().ends_at, end + HOUR);
}

#[test]
fn t29_a_signature_for_one_bid_amount_does_not_carry_another() {
    let f = Fixture::with_auction(5 * XLM, 24);
    let ada = f.wallet();
    // Ada signs a bid of 5 test XLM and its payment; somebody sends it as a bid of 500.
    let payment = [MockAuthInvoke {
        contract: &f.money.address,
        fn_name: "transfer",
        args: (&ada, &f.id, 5 * XLM).into_val(&f.e),
        sub_invokes: &[],
    }];
    let sent = f
        .house
        .mock_auths(&[MockAuth {
            address: &ada,
            invoke: &MockAuthInvoke {
                contract: &f.id,
                fn_name: "bid",
                args: (&ada, 5 * XLM).into_val(&f.e),
                sub_invokes: &payment,
            },
        }])
        .try_bid(&ada, &(500 * XLM));
    assert!(sent.is_err());
    assert_eq!((f.holds(&ada), f.held()), (POCKET, 0));
    assert_eq!(f.running().best_bidder, None);
}

/// A classic account that nobody ever made on this test ledger, so the test
/// money cannot pay it. On the test network, a closed account is like this.
fn account_that_is_not_there(e: &Env) -> Address {
    let nobody = ScAddress::Account(AccountId(PublicKey::PublicKeyTypeEd25519(Uint256([0; 32]))));
    Address::try_from_val(e, &nobody).expect("an account address")
}

#[test]
fn t30_a_seller_account_that_is_not_there_does_not_block_the_settle() {
    let f = Fixture::sold_by(account_that_is_not_there);
    let ada = f.wallet();
    assert_eq!(f.open(5 * XLM, 1), 1);
    f.house.bid(&ada, &(5 * XLM));
    // A plain payment to the seller fails: the account is not there.
    assert!(f.money.try_transfer(&ada, &f.seller, &XLM).is_err());

    f.at(START + HOUR);
    f.house.settle();
    assert_eq!(f.house.auction(), None);
    assert_eq!((f.house.kept_for(&f.seller), f.held()), (5 * XLM, 5 * XLM));
    // A collect fails whole while the account is still not there, and the amount stays kept.
    assert!(f.house.try_collect(&f.seller).is_err());
    assert_eq!((f.house.kept_for(&f.seller), f.held()), (5 * XLM, 5 * XLM));
}

#[test]
fn t31_a_second_kept_amount_keeps_the_wallets_record_alive_for_30_days_again() {
    let f = Fixture::with_auction(5 * XLM, 168);
    let (ada, bo) = (f.wallet(), f.wallet());
    f.house.bid(&ada, &(5 * XLM));
    f.cannot_receive(&ada);
    f.house.bid(&bo, &(6 * XLM));
    assert_eq!(f.kept_ttl(&ada), THIRTY_DAYS);
    f.can_receive(&ada);

    // Two days on, the kept record has 28 days left.
    f.e.ledger().set_sequence_number(f.e.ledger().sequence() + 2 * ONE_DAY);
    f.at(START + 48 * HOUR);
    assert_eq!(f.kept_ttl(&ada), THIRTY_DAYS - 2 * ONE_DAY);

    // Ada leads again, and cannot be paid again: the two amounts add up and the record has 30 days again.
    f.house.bid(&ada, &(7 * XLM));
    f.cannot_receive(&ada);
    f.house.bid(&bo, &(8 * XLM));
    assert_eq!(f.house.kept_for(&ada), 12 * XLM);
    assert_eq!(f.kept_ttl(&ada), THIRTY_DAYS);
}
