//! The code under test for returns.md.

use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub struct Order {
    pub item: String,
    pub quantity: i64,
}

#[derive(Clone, Default)]
pub struct Pharmacy {
    stock: HashMap<String, i64>,
    refunded: HashSet<Order>,
}

impl Pharmacy {
    pub fn add_stock(&mut self, item: &str, count: i64) {
        *self.stock.entry(item.to_string()).or_default() += count;
    }

    pub fn stock_of(&self, item: &str) -> i64 {
        self.stock.get(item).copied().unwrap_or(0)
    }

    pub fn place_order(&mut self, item: &str, quantity: i64) -> Order {
        self.add_stock(item, -quantity);
        Order {
            item: item.to_string(),
            quantity,
        }
    }

    pub fn return_order(&mut self, order: &Order) {
        self.refunded.insert(order.clone());
    }

    pub fn is_refunded(&self, order: &Order) -> bool {
        self.refunded.contains(order)
    }
}
