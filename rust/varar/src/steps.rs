//! The author API: a `Steps<C>` builder over `varar-core`'s registry, generic in
//! **C — your own context type**. Step definitions read as
//! `s.stimulus(expr, …)` / `s.sensor(expr, …)`; the call name IS the kind,
//! matching every other port (and what the LSP/tree-sitter dialect extracts).
//!
//! Nothing here mentions `Value`. A step's slots arrive as the Rust types the
//! handler declares ([`FromSlot`]), the state is your `C`, and a sensor returns
//! one value per slot — the same contract every port shares. TypeScript spells
//! the two-slot return as the tuple `[n, n * n]`; Rust spells it as `(n, n * n)`:
//!
//! ```ignore
//! struct Ctx { total: i64 }
//!
//! pub fn register(s: &mut Steps<Ctx>) {
//!     s.stimulus("I add {int}", |ctx: Ctx, n: i64| Ok(Ctx { total: ctx.total + n }));
//!     s.sensor("The square of {int} is {int}.", |_ctx: Ctx, n: i64, _sq: i64| Ok((n, n * n)));
//! }
//! ```
//!
//! Unlike Go's reflective equivalent, every one of these is checked by the
//! compiler: a wrong arity, a slot type that cannot be read, or a sensor whose
//! results do not match its slots is a build error, not a run-time one.

use std::any::Any;
use std::rc::Rc;

use varar_core::comparator::{ComparatorRegistration, ImageMismatch, ImageReference};
use varar_core::error::HandlerError;
use varar_core::error::RegistryError;
use varar_core::handler::{Handler, StepOutput};
use varar_core::registry::{
    Definitions, FormatFn, ParameterTypeDefinition, Registry, StepDefinition, build_registry,
};
use varar_core::step_kind::StepKind;
use varar_core::value::{Opaque, Value};

use crate::value_conv::{FromSlot, ToSlot};

/// Reads the opaque state back as `C` — what the context factory made for this
/// step's file, or what its last stimulus returned.
///
/// `C` needs no `Default`: a state that acquires something (a server, a page)
/// has no sensible default, and is released by dropping it (ADR 0021). So a
/// factory must supply the state; one that supplies something else is an error.
fn state_as<C: Clone + 'static>(state: &Rc<dyn Any>) -> Result<C, HandlerError> {
    state.downcast_ref::<C>().cloned().ok_or_else(|| {
        HandlerError::new(format!(
            "the state of this step's file is not a {}: its context factory made something else",
            std::any::type_name::<C>()
        ))
    })
}

fn slot<T: FromSlot>(args: &[Value], i: usize) -> Result<T, HandlerError> {
    let value = args
        .get(i)
        .ok_or_else(|| HandlerError::new(format!("this step has no slot {}", i + 1)))?;
    T::from_slot(value)
}

fn arity(args: &[Value], want: usize) -> Result<(), HandlerError> {
    if args.len() != want {
        return Err(HandlerError::new(format!(
            "this step has {} slot(s), but the handler takes {want}",
            args.len()
        )));
    }
    Ok(())
}

/// A closure that can register as a stimulus for context `C`. `Args` is an
/// inference-only marker (the tuple of slot types), following the axum/bevy
/// handler pattern; it never appears in author code.
pub trait IntoStimulus<C, Args> {
    fn into_handler(self) -> Handler;
}

/// A closure that can register as a sensor for context `C`.
pub trait IntoSensor<C, Args> {
    fn into_handler(self) -> Handler;
}

// --- stimuli: (C, slots…) -> Result<C> --------------------------------------

impl<C, F> IntoStimulus<C, ()> for F
where
    C: Clone + 'static,
    F: Fn(C) -> Result<C, HandlerError> + 'static,
{
    fn into_handler(self) -> Handler {
        Handler::new(move |state, args| {
            arity(&args, 0)?;
            Ok(StepOutput::State(Rc::new(self(state_as::<C>(&state)?)?)))
        })
    }
}

impl<C, A, F> IntoStimulus<C, (A,)> for F
where
    C: Clone + 'static,
    A: FromSlot,
    F: Fn(C, A) -> Result<C, HandlerError> + 'static,
{
    fn into_handler(self) -> Handler {
        Handler::new(move |state, args| {
            arity(&args, 1)?;
            let a = slot::<A>(&args, 0)?;
            Ok(StepOutput::State(Rc::new(self(state_as::<C>(&state)?, a)?)))
        })
    }
}

impl<C, A, B, F> IntoStimulus<C, (A, B)> for F
where
    C: Clone + 'static,
    A: FromSlot,
    B: FromSlot,
    F: Fn(C, A, B) -> Result<C, HandlerError> + 'static,
{
    fn into_handler(self) -> Handler {
        Handler::new(move |state, args| {
            arity(&args, 2)?;
            let (a, b) = (slot::<A>(&args, 0)?, slot::<B>(&args, 1)?);
            Ok(StepOutput::State(Rc::new(self(state_as::<C>(&state)?, a, b)?)))
        })
    }
}

impl<C, A, B, D, F> IntoStimulus<C, (A, B, D)> for F
where
    C: Clone + 'static,
    A: FromSlot,
    B: FromSlot,
    D: FromSlot,
    F: Fn(C, A, B, D) -> Result<C, HandlerError> + 'static,
{
    fn into_handler(self) -> Handler {
        Handler::new(move |state, args| {
            arity(&args, 3)?;
            let (a, b, d) = (slot::<A>(&args, 0)?, slot::<B>(&args, 1)?, slot::<D>(&args, 2)?);
            Ok(StepOutput::State(Rc::new(self(state_as::<C>(&state)?, a, b, d)?)))
        })
    }
}

// --- sensors: (C, slots…) -> Result<slots…> ---------------------------------

impl<C, F> IntoSensor<C, ()> for F
where
    C: Clone + 'static,
    F: Fn(C) -> Result<(), HandlerError> + 'static,
{
    fn into_handler(self) -> Handler {
        Handler::new(move |state, args| {
            arity(&args, 0)?;
            self(state_as::<C>(&state)?)?;
            Ok(StepOutput::Compared(None))
        })
    }
}

impl<C, A, F> IntoSensor<C, (A,)> for F
where
    C: Clone + 'static,
    A: FromSlot + ToSlot,
    F: Fn(C, A) -> Result<A, HandlerError> + 'static,
{
    fn into_handler(self) -> Handler {
        Handler::new(move |state, args| {
            arity(&args, 1)?;
            let a = slot::<A>(&args, 0)?;
            // One slot: the return IS that slot's value, never a list.
            let got = self(state_as::<C>(&state)?, a)?;
            Ok(StepOutput::Compared(Some(got.to_slot())))
        })
    }
}

impl<C, A, B, F> IntoSensor<C, (A, B)> for F
where
    C: Clone + 'static,
    A: FromSlot + ToSlot,
    B: FromSlot + ToSlot,
    F: Fn(C, A, B) -> Result<(A, B), HandlerError> + 'static,
{
    fn into_handler(self) -> Handler {
        Handler::new(move |state, args| {
            arity(&args, 2)?;
            let (a, b) = (slot::<A>(&args, 0)?, slot::<B>(&args, 1)?);
            let (ga, gb) = self(state_as::<C>(&state)?, a, b)?;
            Ok(StepOutput::Compared(Some(Value::List(vec![ga.to_slot(), gb.to_slot()]))))
        })
    }
}

// --- sensors before an image: (C, slots…, Image) -> Result<slots…, drawn> ---

/// Inference-only marker for a sensor whose last slot is an image block (ADR
/// 0023): `Slots` are the slots before it, `R` what the sensor returns for the
/// image. It never appears in author code.
pub struct WithImage<Slots, R>(std::marker::PhantomData<(Slots, R)>);

/// What a sensor returned for an image, for the project's comparator to read:
/// any type at all. Returning `()` is returning nothing.
fn drawn<R: Any + Send + Sync>(value: R) -> Option<Value> {
    if std::any::TypeId::of::<R>() == std::any::TypeId::of::<()>() {
        return None;
    }
    Some(Value::Opaque(Opaque::new(value)))
}

impl<C, R, F> IntoSensor<C, WithImage<(), R>> for F
where
    C: Clone + 'static,
    R: Any + Send + Sync,
    F: Fn(C, ImageReference) -> Result<R, HandlerError> + 'static,
{
    fn into_handler(self) -> Handler {
        Handler::new(move |state, args| {
            arity(&args, 1)?;
            let image = slot::<ImageReference>(&args, 0)?;
            // One slot, the image: the return IS what the sensor made.
            Ok(StepOutput::Compared(drawn(self(state_as::<C>(&state)?, image)?)))
        })
    }
}

impl<C, A, R, F> IntoSensor<C, WithImage<(A,), R>> for F
where
    C: Clone + 'static,
    A: FromSlot + ToSlot,
    R: Any + Send + Sync,
    F: Fn(C, A, ImageReference) -> Result<(A, R), HandlerError> + 'static,
{
    fn into_handler(self) -> Handler {
        Handler::new(move |state, args| {
            arity(&args, 2)?;
            let (a, image) = (slot::<A>(&args, 0)?, slot::<ImageReference>(&args, 1)?);
            let (ga, made) = self(state_as::<C>(&state)?, a, image)?;
            Ok(StepOutput::Compared(Some(Value::List(vec![
                ga.to_slot(),
                Value::Opaque(Opaque::new(made)),
            ]))))
        })
    }
}

/// Renders a parameter type's value back in the document's notation, for the
/// diff shown when a sensor mismatches.
pub type Format<T> = Box<dyn Fn(&T) -> String>;

/// The step builder, generic in the context type `C`.
///
/// It only *collects* what step files declare. Nothing is compiled until
/// [`Steps::into_registry`], which resolves every expression against every
/// parameter type declared on the builder — so parameter types are one
/// registry for the whole project: a type declared with [`Steps::param`] in any
/// step file is usable by name in every other, whatever order the files
/// register in.
pub struct Steps<C> {
    definitions: Definitions,
    _context: std::marker::PhantomData<C>,
}

impl<C: Clone + 'static> Steps<C> {
    /// A builder over a fresh registry.
    pub fn new() -> Steps<C> {
        Steps {
            definitions: Definitions::new(),
            _context: std::marker::PhantomData,
        }
    }

    /// The same builder, for step files whose context type is `D`. Everything
    /// declared so far carries over unresolved, so parameter types stay shared
    /// in both directions:
    ///
    /// ```ignore
    /// let mut flights = Steps::<FlightCtx>::new();
    /// flights::register(&mut flights); // uses {airport}
    /// let mut places = flights.with_state::<PlaceCtx>();
    /// places::register(&mut places); // declares {airport}
    /// let registry = places.into_registry();
    /// ```
    pub fn with_state<D: Clone + 'static>(self) -> Steps<D> {
        Steps {
            definitions: self.definitions,
            _context: std::marker::PhantomData,
        }
    }

    /// Register a stimulus: it drives the software and returns the whole next
    /// context. Source file and line are captured from the call site, so authors
    /// never pass them.
    #[track_caller]
    pub fn stimulus<Args>(
        &mut self,
        expression: &str,
        handler: impl IntoStimulus<C, Args>,
    ) -> &mut Steps<C> {
        let loc = std::panic::Location::caller();
        self.add(expression, loc, handler.into_handler(), StepKind::Stimulus)
    }

    /// Register a sensor: the read-only assertion, returning one value per slot
    /// for the core to compare against the document.
    #[track_caller]
    pub fn sensor<Args>(
        &mut self,
        expression: &str,
        handler: impl IntoSensor<C, Args>,
    ) -> &mut Steps<C> {
        let loc = std::panic::Location::caller();
        self.add(expression, loc, handler.into_handler(), StepKind::Sensor)
    }

    fn add(
        &mut self,
        expression: &str,
        loc: &std::panic::Location<'_>,
        handler: Handler,
        kind: StepKind,
    ) -> &mut Steps<C> {
        self.definitions = self.definitions.with_step(StepDefinition {
            expression: expression.to_string(),
            source_file: loc.file().to_string(),
            source_line: loc.line() as usize,
            handler,
            kind: Some(kind),
        });
        self
    }

    /// Declare a custom parameter type in terms of your own Rust type: `parse`
    /// turns the regexp's capture groups into a `T`, which then arrives directly
    /// as the step's slot. Pass `Some(format)` to render a `T` back in the
    /// document's notation when a mismatch is reported.
    ///
    /// The type joins the project's one registry: every step on this builder
    /// can name it as `{name}`, in any step file, whether registered before or
    /// after this call. Declaring the same name twice is an error, reported
    /// when the registry is built.
    #[track_caller]
    pub fn param<T: FromSlot + ToSlot + 'static>(
        &mut self,
        name: &str,
        regexp: &str,
        parse: impl Fn(&[&str]) -> T + 'static,
        format: Option<Format<T>>,
    ) -> &mut Steps<C> {
        let loc = std::panic::Location::caller();
        let format = format.map(|format| -> FormatFn {
            Rc::new(move |v: &Value| T::from_slot(v).ok().map(|t| format(&t)))
        });
        self.definitions = self
            .definitions
            .with_parameter_type(ParameterTypeDefinition {
                name: name.to_string(),
                regexp: regexp.to_string(),
                parse: Rc::new(move |groups: &[&str]| parse(groups).to_slot()),
                format,
                source_file: loc.file().to_string(),
                source_line: loc.line() as usize,
            });
        self
    }

    /// Register the project's comparator for `media_type` — `"image/png"`, or a
    /// whole type, `"image/*"` (ADR 0023).
    ///
    /// Varar compares no images itself. When an image follows a sensor in an
    /// oath, the comparator for the image's media type is called with the image
    /// the oath points at and whatever the sensor returned for it, untouched. It
    /// does all the reading, and answers `Ok(None)` when the two are the same
    /// image, or an [`ImageMismatch`] when they are not. An error fails the step.
    ///
    /// A media type has one comparator for the whole project, whichever step
    /// file registers it; the exact type wins over the whole type.
    #[track_caller]
    pub fn comparator(
        &mut self,
        media_type: &str,
        compare: impl Fn(&ImageReference, &dyn Any) -> Result<Option<ImageMismatch>, HandlerError>
        + 'static,
    ) -> &mut Steps<C> {
        let loc = std::panic::Location::caller();
        self.definitions = self.definitions.with_comparator(ComparatorRegistration {
            media_type: media_type.to_string(),
            compare: Rc::new(compare),
            source_file: loc.file().to_string(),
            source_line: loc.line() as usize,
        });
        self
    }

    /// Consume the builder, yielding the registry: every step expression is
    /// compiled here, against every parameter type declared on the builder.
    ///
    /// # Panics
    ///
    /// When the declarations do not add up — an expression names a parameter
    /// type nobody declared, a parameter type or a step expression is declared
    /// twice, or an expression does not compile. The message names the source
    /// position. Use [`Steps::try_into_registry`] to get the error as a value.
    pub fn into_registry(self) -> Registry {
        match self.try_into_registry() {
            Ok(registry) => registry,
            Err(error) => panic!("invalid step definitions: {error}"),
        }
    }

    /// As [`Steps::into_registry`], returning the error instead of panicking.
    pub fn try_into_registry(self) -> Result<Registry, RegistryError> {
        build_registry(&self.definitions)
    }
}

impl<C: Clone + 'static> Default for Steps<C> {
    fn default() -> Steps<C> {
        Steps::new()
    }
}
