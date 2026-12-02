/// The role a step definition plays: a `stimulus` drives the software (arranges
/// and acts); a `sensor` is the read-only assertion — the only role whose
/// return is compared against the document.
enum StepKind { stimulus, sensor }
