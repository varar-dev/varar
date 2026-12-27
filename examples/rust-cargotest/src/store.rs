//! The code under test for discounts.md.

use std::collections::HashSet;

#[derive(Clone, Default)]
pub struct Store {
    orders: HashSet<String>,
    used_codes: HashSet<String>,
}

impl Store {
    pub fn order(&mut self, code: &str) -> &'static str {
        if self.used_codes.contains(code) {
            return "rejected";
        }
        self.used_codes.insert(code.to_string());
        self.orders.insert(code.to_string());
        "accepted"
    }

    pub fn cancel(&mut self, code: &str) {
        self.orders.remove(code);
    }
}
