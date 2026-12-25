//! Prices.

pub mod catalogue;
mod rounding;

pub fn total() -> u32 {
    catalogue::PRICE
}
