//! Rust sibling of `house.steps.ts` (bundle `31-state-release`).
//!
//! Rust releases a state the language's own way, with `Drop` (ADR 0021): every
//! opening implements it, and when the example ends Varar drops the house, which
//! drops its openings. The house holds them in `Rc`s, so the copies a stimulus
//! makes share them and they are released once, with the example's last house.

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use varar::{HandlerError, RunContext, Steps, fail_release};

thread_local! {
    // Every acquire and release, in order, for the last example to read. Not
    // per example on purpose: it must outlive the examples it records.
    static LOG: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
    static HOUSES: Cell<u32> = const { Cell::new(0) };
    static COLLAPSE_NEXT: Cell<bool> = const { Cell::new(false) };
}

fn log(line: String) {
    LOG.with(|log| log.borrow_mut().push(line));
}

/// A door or a window. It is released when it is dropped, and its release sees
/// what failed the example through the run context its house's factory was
/// given. A jammed one is still logged as released, then fails.
pub struct Opening {
    house: u32,
    name: &'static str,
    run: RunContext,
    jammed: Cell<bool>,
    released: Cell<bool>,
}

impl Opening {
    fn acquire(house: u32, name: &'static str, run: &RunContext) -> Rc<Opening> {
        log(format!("house {house}: acquire {name}"));
        Rc::new(Opening {
            house,
            name,
            run: run.clone(),
            jammed: Cell::new(false),
            released: Cell::new(false),
        })
    }

    fn release(&self, seen: Option<&str>) {
        if self.released.replace(true) {
            return;
        }
        let seen = seen.map(|s| format!(", seeing: {s}")).unwrap_or_default();
        log(format!("house {}: release {}{seen}", self.house, self.name));
        if self.jammed.get() {
            // Not `panic!`: when a house's window jams, its door is dropped
            // while that panic unwinds, and a second panic would abort.
            fail_release(format!("the {} jammed", self.name));
        }
    }
}

impl Drop for Opening {
    fn drop(&mut self) {
        self.release(self.run.failure_message().as_deref());
    }
}

/// Fields drop in declaration order, so the window — acquired last — is
/// declared first, to be released first.
#[derive(Clone)]
pub struct House {
    window: Rc<Opening>,
    door: Rc<Opening>,
    // Written by a stimulus and read by no sensor, as in house.steps.ts.
    #[allow(dead_code)]
    painted: bool,
}

pub fn state(run: &RunContext) -> House {
    let number = HOUSES.with(|houses| {
        houses.set(houses.get() + 1);
        houses.get()
    });
    let door = Opening::acquire(number, "door", run);
    if COLLAPSE_NEXT.with(|collapse| collapse.replace(false)) {
        // A factory that fails has no state for Varar to release, so it
        // releases what it acquired itself, seeing why. (Dropping `door` while
        // the panic unwinds would release it too, but before anyone could know
        // what failed.)
        let reason = format!("house {number} fell down");
        door.release(Some(&reason));
        panic!("{reason}");
    }
    let window = Opening::acquire(number, "window", run);
    House {
        window,
        door,
        painted: false,
    }
}

pub fn register(s: &mut Steps<House>) {
    s.stimulus("I build a house", |house: House| Ok(house));

    s.stimulus("I build a house with a jammed door", |house: House| {
        house.door.jammed.set(true);
        Ok(house)
    });

    s.stimulus("I build a house with a jammed door and a jammed window", |house: House| {
        house.door.jammed.set(true);
        house.window.jammed.set(true);
        Ok(house)
    });

    // Replaces the state with a new value holding the same openings.
    s.stimulus("I paint the house", |house: House| {
        Ok(House {
            painted: true,
            ..house
        })
    });

    s.stimulus("The next house falls down while it is built", |house: House| {
        COLLAPSE_NEXT.with(|collapse| collapse.set(true));
        Ok(house)
    });

    s.stimulus("The roof falls in", |_house: House| Err(HandlerError::new("the roof fell in")));

    s.sensor("The house has {int} openings", |house: House, _n: i64| {
        Ok([&house.door, &house.window].len() as i64)
    });

    s.sensor("The log reads:", |_house: House, _expected: String| {
        Ok(LOG.with(|log| format!("{}\n", log.borrow().join("\n"))))
    });
}
