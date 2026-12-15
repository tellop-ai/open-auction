//! Open Auction: one auction at a time, and the contract holds every bid.
//!
//! The seller (the owner) opens an auction for one item, with a lowest bid and
//! a length in hours counted from that call. A bid's test money moves into the
//! contract. A better bid pays the earlier best bidder back in the same call.
//! If that payment cannot go through, the contract keeps the amount for that
//! wallet to collect later, so nobody's wallet can block the auction.
//!
//! Once bidding has ended, anyone may settle: the seller is paid the best bid,
//! or the auction just closes when nobody bid. The last finished auctions stay
//! readable. Money leaves only three ways: back to an outbid bidder, to the
//! seller at the end, and to a wallet that collects what was kept for it.
//!
//! Built for Stellar's test network only.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, Env, String, Vec,
};
use stellar_access::ownable::{self, OwnableError};
use stellar_macros::only_owner;

#[cfg(test)]
mod test;

/// One test XLM in stroops, the unit the test money counts in.
const ONE_TEST_XLM: i128 = 10_000_000;
/// A bid must beat the best bid by at least this much.
const BID_STEP: i128 = ONE_TEST_XLM;
/// The smallest lowest bid a seller may ask.
const LOWEST_BID_LEAST: i128 = ONE_TEST_XLM;
/// An item's description is 1 to this many bytes long.
const ITEM_MOST_BYTES: u32 = 160;
/// An auction lasts at least this many hours.
const HOURS_LEAST: u32 = 1;
/// An auction lasts at most this many hours: 7 days.
const HOURS_MOST: u32 = 168;
/// The seconds in one hour, to turn the length into an end time.
const SECONDS_IN_HOUR: u64 = 3_600;
/// How many finished auctions the history keeps; the oldest one leaves first.
const HISTORY_MOST: u32 = 5;

/// One day of ledgers, at five seconds each (OpenZeppelin's count).
const DAY_IN_LEDGERS: u32 = 17_280;
/// How long a record stays alive after a change: 30 days, well past the longest auction.
const KEEP_ALIVE_FOR: u32 = 30 * DAY_IN_LEDGERS;
/// A change tops that lifetime up once 29 days or fewer are left.
const KEEP_ALIVE_BELOW: u32 = KEEP_ALIVE_FOR - DAY_IN_LEDGERS;

/// Every refusal of this contract's own, numbered from 900 so that none reads
/// as the test money's (1 to 15) or OpenZeppelin's. A bid above what the
/// bidder's wallet holds is the test money's own refusal (10).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// `open` while an auction is still open, or has ended and is not settled yet.
    EarlierAuctionNotSettled = 900,
    /// `open` with an item description that is empty or longer than 160 bytes.
    ItemLengthWrong = 901,
    /// `open` with a lowest bid under 1 test XLM.
    LowestBidTooLow = 902,
    /// `open` with a length under 1 hour or over 168 hours.
    HoursOutOfRange = 903,
    /// `bid` or `settle` while no auction is running.
    NoAuctionRunning = 904,
    /// `bid` at or after the auction's end.
    BiddingEnded = 905,
    /// `bid` by the seller.
    SellerCannotBid = 906,
    /// `bid` under the lowest bid, or less than one step above the best bid.
    BidTooLow = 907,
    /// `settle` before the auction's end.
    BiddingStillOpen = 908,
    /// `collect` by a wallet the contract keeps nothing for.
    NothingKept = 909,
}

/// One auction: the running one, and each finished one in the history.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Auction {
    /// Its number: the first auction is 1.
    pub number: u32,
    /// What is for sale, in the seller's words.
    pub item: String,
    /// The lowest first bid the seller takes, in stroops.
    pub lowest_bid: i128,
    /// When bidding ends, in seconds since 1970: the opening call's time plus the length.
    pub ends_at: u64,
    /// The best bid, in stroops, which the contract holds until the end; 0 while nobody has bid.
    pub best_bid: i128,
    /// Who made the best bid; nobody while there is none.
    pub best_bidder: Option<Address>,
}

// Each key carries the app's own word, so none is one of OpenZeppelin's
// (`Owner`, where it keeps the seller). `docs/stellar/contracts.md` lists
// every name a key must never share.
#[contracttype]
#[derive(Clone)]
enum DataKey {
    /// With the contract's own record: the test money's contract, given at publish.
    AuctionMoney,
    /// With the contract's own record: how many auctions were opened, which is the newest one's number.
    AuctionCount,
    /// With the contract's own record: the running auction, from `open` until `settle`.
    AuctionRunning,
    /// With the contract's own record: the last finished auctions, oldest first.
    AuctionHistory,
    /// A record of its own for each wallet: test money kept for it after a payment to it could not go through.
    AuctionKept(Address),
}

#[contract]
pub struct AuctionHouse;

#[contractimpl]
impl AuctionHouse {
    /// Runs once, when the contract is published: stores the seller as the owner, and the test money's contract.
    pub fn __constructor(e: &Env, owner: Address, money_contract: Address) {
        ownable::set_owner(e, &owner);
        e.storage().instance().set(&DataKey::AuctionMoney, &money_contract);
        keep_alive(e);
    }

    /// Owner only (the seller): opens the next auction for `item`, with first bids from `lowest_bid`, for `hours` hours from now, and answers its number.
    #[only_owner]
    pub fn open(e: &Env, item: String, lowest_bid: i128, hours: u32) -> Result<u32, Error> {
        if running(e).is_some() {
            return Err(Error::EarlierAuctionNotSettled);
        }
        if item.len() == 0 || item.len() > ITEM_MOST_BYTES {
            return Err(Error::ItemLengthWrong);
        }
        if lowest_bid < LOWEST_BID_LEAST {
            return Err(Error::LowestBidTooLow);
        }
        if !(HOURS_LEAST..=HOURS_MOST).contains(&hours) {
            return Err(Error::HoursOutOfRange);
        }
        let number = count(e) + 1;
        let auction = Auction {
            number,
            item,
            lowest_bid,
            ends_at: e.ledger().timestamp() + u64::from(hours) * SECONDS_IN_HOUR,
            best_bid: 0,
            best_bidder: None,
        };
        e.storage().instance().set(&DataKey::AuctionCount, &number);
        e.storage().instance().set(&DataKey::AuctionRunning, &auction);
        keep_alive(e);
        Ok(number)
    }

    /// The bidder only, signing this call: bids `amount`, which moves into the contract, and the earlier best bidder is paid back at once.
    pub fn bid(e: &Env, bidder: Address, amount: i128) -> Result<(), Error> {
        bidder.require_auth();
        let mut auction = running(e).ok_or(Error::NoAuctionRunning)?;
        if e.ledger().timestamp() >= auction.ends_at {
            return Err(Error::BiddingEnded);
        }
        if bidder == seller(e) {
            return Err(Error::SellerCannotBid);
        }
        if amount < least_bid(&auction) {
            return Err(Error::BidTooLow);
        }

        // The new bid comes in first. If the bidder's wallet cannot pay it, the
        // whole call fails and nothing changes.
        let money = token::TokenClient::new(e, &money_contract(e));
        money.transfer(&bidder, &e.current_contract_address(), &amount);
        if let Some(earlier) = &auction.best_bidder {
            pay_or_keep(e, &money, earlier, auction.best_bid);
        }
        auction.best_bid = amount;
        auction.best_bidder = Some(bidder);
        e.storage().instance().set(&DataKey::AuctionRunning, &auction);
        keep_alive(e);
        Ok(())
    }

    /// Anyone, once bidding has ended: pays the seller the best bid, or just closes the auction when nobody bid, and moves it into the history.
    pub fn settle(e: &Env) -> Result<(), Error> {
        let auction = running(e).ok_or(Error::NoAuctionRunning)?;
        if e.ledger().timestamp() < auction.ends_at {
            return Err(Error::BiddingStillOpen);
        }
        if auction.best_bidder.is_some() {
            let money = token::TokenClient::new(e, &money_contract(e));
            pay_or_keep(e, &money, &seller(e), auction.best_bid);
        }
        let mut finished = history(e);
        finished.push_back(auction);
        if finished.len() > HISTORY_MOST {
            finished.pop_front();
        }
        e.storage().instance().set(&DataKey::AuctionHistory, &finished);
        e.storage().instance().remove(&DataKey::AuctionRunning);
        keep_alive(e);
        Ok(())
    }

    /// The wallet itself only, signing this call: collects the test money the contract keeps for `who`, and answers how much.
    pub fn collect(e: &Env, who: Address) -> Result<i128, Error> {
        who.require_auth();
        let key = DataKey::AuctionKept(who.clone());
        let amount: i128 = e.storage().persistent().get(&key).unwrap_or(0);
        if amount <= 0 {
            return Err(Error::NothingKept);
        }
        // Forget the amount first, then pay it. If the payment fails, the whole
        // call fails and the amount stays kept.
        e.storage().persistent().remove(&key);
        token::TokenClient::new(e, &money_contract(e)).transfer(&e.current_contract_address(), &who, &amount);
        keep_alive(e);
        Ok(amount)
    }

    /// Anyone: the running auction, open for bids or ended and waiting to be settled, or nothing when none runs.
    pub fn auction(e: &Env) -> Option<Auction> {
        running(e)
    }

    /// Anyone: the last finished auctions, oldest first, at most 5.
    pub fn history(e: &Env) -> Vec<Auction> {
        history(e)
    }

    /// Anyone: how much a new bid must beat the best bid by, in stroops.
    pub fn bid_step(_e: &Env) -> i128 {
        BID_STEP
    }

    /// Anyone: the test money the contract keeps for `who` to collect, in stroops.
    pub fn kept_for(e: &Env, who: Address) -> i128 {
        e.storage().persistent().get(&DataKey::AuctionKept(who)).unwrap_or(0)
    }

    /// Anyone: the seller's wallet, the only one that opens an auction.
    pub fn owner(e: &Env) -> Address {
        seller(e)
    }
}

/// The smallest amount the next bid may be: the seller's lowest bid at first,
/// then the best bid plus the step.
fn least_bid(auction: &Auction) -> i128 {
    match auction.best_bidder {
        None => auction.lowest_bid,
        Some(_) => auction.best_bid.saturating_add(BID_STEP),
    }
}

/// Pays `amount` to `to`. If that payment cannot go through, keeps the amount
/// for `to` to collect later, so a wallet that cannot receive never blocks a
/// bid or a settle.
fn pay_or_keep(e: &Env, money: &token::TokenClient, to: &Address, amount: i128) {
    let paid = money.try_transfer(&e.current_contract_address(), to, &amount);
    if !matches!(paid, Ok(Ok(()))) {
        let key = DataKey::AuctionKept(to.clone());
        let kept: i128 = e.storage().persistent().get(&key).unwrap_or(0);
        e.storage().persistent().set(&key, &(kept + amount));
        e.storage().persistent().extend_ttl(&key, KEEP_ALIVE_BELOW, KEEP_ALIVE_FOR);
    }
}

fn running(e: &Env) -> Option<Auction> {
    e.storage().instance().get(&DataKey::AuctionRunning)
}

fn history(e: &Env) -> Vec<Auction> {
    e.storage().instance().get(&DataKey::AuctionHistory).unwrap_or_else(|| Vec::new(e))
}

fn count(e: &Env) -> u32 {
    e.storage().instance().get(&DataKey::AuctionCount).unwrap_or(0)
}

fn seller(e: &Env) -> Address {
    ownable::get_owner(e).unwrap_or_else(|| panic_with_error!(e, OwnableError::OwnerNotSet))
}

fn money_contract(e: &Env) -> Address {
    e.storage().instance().get(&DataKey::AuctionMoney).unwrap()
}

/// Tops up the contract's own record (the seller, the running auction and the history) to 30 days.
fn keep_alive(e: &Env) {
    e.storage().instance().extend_ttl(KEEP_ALIVE_BELOW, KEEP_ALIVE_FOR);
}
