//! Prices.

pub mod catalogue;
mod rounding;
pub mod varar;

pub fn total() -> u32 {
    catalogue::PRICE
}
