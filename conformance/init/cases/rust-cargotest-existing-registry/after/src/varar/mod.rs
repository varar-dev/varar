use ::varar::{Registry, Steps};

#[path = "deep_thought.steps.rs"]
pub mod deep_thought;

#[path = "greeting.steps.rs"]
pub mod greeting;

#[derive(Clone, Default)]
pub struct Ctx {
    pub greeting: String,
}

pub fn build_registry() -> Registry {
    let mut s = Steps::<Ctx>::new();
    deep_thought::register(&mut s);
    greeting::register(&mut s);
    s.into_registry()
}

pub fn context_value(_file: &str) -> std::rc::Rc<dyn std::any::Any> {
    std::rc::Rc::new(Ctx::default())
}
