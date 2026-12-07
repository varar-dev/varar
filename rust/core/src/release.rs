//! Releasing an example's state (ADR 0021) — Rust's half of `release.ts`.
//!
//! Rust is a **type-level** port: what a state acquired is released by the
//! language's own mechanism, `Drop`. The state (or a field of it) implements
//! `Drop`, and when an example ends the executor drops every state it created,
//! last created first, whatever happened in the example. Within one state,
//! Rust's own field drop order applies, which is the author's to choose.
//!
//! A panic in `drop` is the Rust release error. It is caught, the remaining
//! states are still dropped, and it is reported **in addition** to what
//! happened in the example, never instead of it.
//!
//! The release sees what failed the example through the [`RunContext`] its
//! factory received: [`RunContext::failure`] is `None` while the example runs
//! and when it passed, and is set before any state is dropped.

use crate::error::{HandlerError, StepFailure};
use crate::execute::catch_quietly;
use std::any::Any;
use std::cell::RefCell;
use std::rc::Rc;

/// What a state factory receives: the run context of one example. Cheap to
/// clone — every clone is the same context — so a state, or a resource in it,
/// can keep one and read [`RunContext::failure`] in its `drop`.
///
/// ```ignore
/// fn state(run: &RunContext) -> Ctx {
///     Ctx { page: Rc::new(Page::open(run.clone())) }
/// }
///
/// impl Drop for Page {
///     fn drop(&mut self) {
///         if self.run.failure().is_some() { self.screenshot("failure.png") }
///         self.close();
///     }
/// }
/// ```
#[derive(Clone, Default)]
pub struct RunContext {
    failure: Rc<RefCell<Option<StepFailure>>>,
    group: Option<Rc<str>>,
}

impl RunContext {
    /// A fresh context, for one example's run, in a run that picked no group.
    pub fn new() -> RunContext {
        RunContext::default()
    }

    /// A fresh context, for one example's run in a run that picked `group`
    /// with `VARAR_GROUP` (ADR 0020) — `None` when it picked none.
    pub fn in_group(group: Option<&str>) -> RunContext {
        RunContext {
            group: group.map(Rc::from),
            ..RunContext::default()
        }
    }

    /// The group picked for this run with `VARAR_GROUP` (ADR 0020), or `None`
    /// when none was: every example runs. One switch can then drive both which
    /// examples run and which driver the state is assembled from.
    pub fn group(&self) -> Option<&str> {
        self.group.as_deref()
    }

    /// What failed the example — the panic or `Err` of a step, or the mismatch
    /// of a sensor. `None` while the example runs, and when it passed; set
    /// before any state is released, so a `drop` can capture evidence (a
    /// screenshot, a server log). Read-only: looking cannot change the verdict.
    pub fn failure(&self) -> Option<StepFailure> {
        self.failure.borrow().clone()
    }

    /// The message of [`RunContext::failure`], for the common case of a
    /// release that only wants to say what it saw.
    pub fn failure_message(&self) -> Option<String> {
        self.failure.borrow().as_ref().map(|f| f.error.message())
    }

    /// Set by the executor once the example's verdict is known, before any
    /// release runs. Not for authors: the context is read-only to them.
    pub(crate) fn set_failure(&self, failure: Option<StepFailure>) {
        *self.failure.borrow_mut() = failure;
    }
}

impl std::fmt::Debug for RunContext {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RunContext")
            .field("failure", &self.failure_message())
            .field("group", &self.group())
            .finish()
    }
}

thread_local! {
    /// Release errors raised while the thread was already unwinding, where a
    /// second panic would abort the process (see [`fail_release`]). Drained by
    /// the executor into the example's release failures.
    static PENDING: RefCell<Vec<HandlerError>> = const { RefCell::new(Vec::new()) };
}

/// Fails the release of an example's state, from a `drop`.
///
/// When nothing else is going wrong this is simply `panic!(message)` — a
/// panic in `drop` is the Rust release error, and a plain `panic!` there is
/// reported the same way. It exists for the case Rust cannot express with a
/// panic: a state holding several resources whose drops each fail. When the
/// first one panics, the others are dropped while the thread unwinds, and a
/// second panic then would abort the whole test process. `fail_release`
/// records the error instead, and the executor reports it beside the first,
/// in the order they happened.
///
/// ```ignore
/// impl Drop for Door {
///     fn drop(&mut self) {
///         if self.jammed { varar::fail_release("the door jammed") }
///     }
/// }
/// ```
pub fn fail_release(message: impl Into<String>) {
    let message = message.into();
    if std::thread::panicking() {
        PENDING.with(|pending| pending.borrow_mut().push(HandlerError::new(message)));
    } else {
        std::panic::panic_any(message);
    }
}

/// Takes the release errors [`fail_release`] recorded while unwinding.
pub(crate) fn take_pending() -> Vec<HandlerError> {
    PENDING.with(|pending| std::mem::take(&mut *pending.borrow_mut()))
}

/// Releases one state the Rust way: drops it. A panic in its `drop` is caught
/// and returned as a release error, followed by any error [`fail_release`]
/// recorded while that panic unwound the state's other fields. `None` — a
/// factory that panicked — has nothing to drop.
///
/// This is what the executor does when no release port is supplied; a shell
/// that supplies its own can still call it.
pub fn drop_state(state: Option<Rc<dyn Any>>) -> Vec<HandlerError> {
    let Some(state) = state else {
        return take_pending();
    };
    let mut errors = Vec::new();
    if let Err(payload) = catch_quietly(move || drop(state)) {
        errors.push(HandlerError::from_panic(payload));
    }
    errors.extend(take_pending());
    errors
}
