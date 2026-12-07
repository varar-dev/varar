//! Rust sibling of `garden.steps.ts` (bundle `30-state-release`).
//!
//! A second step file, created after the house in its example, so released
//! before it. Its gate jams, and the order of the example's release failures
//! shows which was released first.

use std::cell::Cell;
use std::rc::Rc;

use varar::Steps;

pub struct Gate {
    jammed: Cell<bool>,
}

impl Drop for Gate {
    fn drop(&mut self) {
        // A panic in `drop` is how a release fails in Rust.
        if self.jammed.get() {
            panic!("the gate jammed");
        }
    }
}

#[derive(Clone)]
pub struct Garden {
    gate: Rc<Gate>,
}

pub fn state() -> Garden {
    Garden {
        gate: Rc::new(Gate {
            jammed: Cell::new(false),
        }),
    }
}

pub fn register(s: &mut Steps<Garden>) {
    s.stimulus("I plant a garden with a jammed gate", |garden: Garden| {
        garden.gate.jammed.set(true);
        Ok(garden)
    });
}
