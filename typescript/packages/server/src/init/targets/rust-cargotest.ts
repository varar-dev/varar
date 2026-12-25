import { commonSteps, createIfAbsent, insertAfterSole } from '../shared.ts'
import type { InitPlan, InitStep, InitTarget, ProjectView } from '../types.ts'

const STEPS_GLOB = 'src/varar/*.steps.rs'
const STEPS_PATH = 'src/varar/deep_thought.steps.rs'
const MOD_PATH = 'src/varar/mod.rs'
const LIB_PATH = 'src/lib.rs'
const TEST_PATH = 'tests/varar.rs'
const MANIFEST = 'Cargo.toml'

const STEPS = `use super::Ctx;
use ::varar::Steps;

pub fn register(s: &mut Steps<Ctx>) {
    s.sensor("life, the universe and everything is {int}", |_ctx: Ctx, _answer: i64| Ok(42));
}
`

const USE = 'use ::varar::{Registry, Steps};\n'
const NEW_STEPS = 'let mut s = Steps::<Ctx>::new();'
const MOD_DECLARATION = `#[path = "deep_thought.steps.rs"]
pub mod deep_thought;
`
const REGISTER = 'deep_thought::register(&mut s);'

// Rust has no import for side effect: each step file exposes a \`register\`,
// and this module threads one builder through them all.
const MOD = `//! Step definitions for every oath, plus the registry glue.
//!
//! Each step file exposes a \`register(&mut Steps<Ctx>)\`, and
//! [\`build_registry\`] threads one builder through them all: a new step file
//! needs a \`mod\` here and a line there.

// This module is itself named \`varar\`, so a plain \`use varar::…\` would be
// ambiguous with the crate — the leading \`::\` names the extern crate.
${USE}
// Step files carry the \`.steps.\` infix every other port's do, which Rust's
// module resolver does not derive from the module name — hence \`#[path]\`.
${MOD_DECLARATION}
/// This project's step state. Each oath starts from \`Ctx::default()\`, and a
/// stimulus returns the whole next \`Ctx\`.
#[derive(Clone, Default)]
pub struct Ctx {}

/// The combined registry for all oaths.
pub fn build_registry() -> Registry {
    ${NEW_STEPS}
    ${REGISTER}
    s.into_registry()
}

/// Fresh initial state per step file. A plain \`fn\` (not a closure) so the
/// adapter can move it across the libtest thread boundary.
pub fn context_value(_file: &str) -> std::rc::Rc<dyn std::any::Any> {
    std::rc::Rc::new(Ctx::default())
}
`

const MOD_SNIPPET = `${MOD_DECLARATION}
// inside build_registry():
    ${REGISTER}
`

function testFile(lib: string): string {
  return `//! Runs every Markdown oath matched by \`varar.config.json\` as \`cargo test\` tests
//! — one libtest item per example — through the \`varar-cargotest\` adapter.
//!
//! \`cargo test\` reports each as \`oath.md::name\`; \`cargo test <substring>\`
//! selects, \`--list\` enumerates. Set \`VARAR_UPDATE=1\` to accept drift.

use std::path::Path;

fn main() {
    varar_cargotest::run(
        Path::new(env!("CARGO_MANIFEST_DIR")),
        ${lib}::varar::build_registry,
        ${lib}::varar::context_value,
    );
}
`
}

// The adapter owns the libtest harness. Without \`harness = false\` cargo
// builds tests/varar.rs with its own harness, never calls \`main\`, and reports
// zero tests as a pass.
const TEST_TARGET = `[[test]]
name = "varar"
path = "${TEST_PATH}"
harness = false
`

// The crates a run needs. Ordinary dependencies, not dev ones: the steps are
// part of the library (src/varar), which is built without them otherwise.
const CRATES = ['varar', 'varar-cargotest'] as const

type Table = { readonly header: string; readonly body: ReadonlyArray<string> }

// The manifest as its tables, one per \`[header]\` line. Enough to read the few
// keys init needs; not a TOML parser, so anything it cannot place is left alone.
function tables(source: string): ReadonlyArray<Table> {
  const found: Array<{ header: string; body: Array<string> }> = [{ header: '', body: [] }]
  for (const line of source.split('\n')) {
    const header = /^\s*(\[\[?[^\]]+\]\]?)\s*(#.*)?$/.exec(line)
    if (header?.[1] !== undefined) found.push({ header: header[1].replace(/\s+/g, ''), body: [] })
    else found[found.length - 1]?.body.push(line)
  }
  return found
}

function stringKey(table: Table | undefined, key: string): string | undefined {
  for (const line of table?.body ?? []) {
    const match = /^\s*([A-Za-z0-9_-]+)\s*=\s*"([^"]*)"\s*(#.*)?$/.exec(line)
    if (match?.[1] === key) return match[2]
  }
  return undefined
}

function hasKey(table: Table, key: string): boolean {
  return table.body.some((line) => new RegExp(`^\\s*"?${key}"?\\s*(=|\\.)`).test(line))
}

type Crate = {
  readonly source: string
  readonly tables: ReadonlyArray<Table>
  // The name other crates import the library by.
  readonly lib: string
}

// The package init can set up, or why it cannot.
function crate(project: ProjectView): Crate | string {
  const source = project.read(MANIFEST)
  if (source === undefined) return 'there is no Cargo.toml'
  const all = tables(source)
  const pkg = all.find((table) => table.header === '[package]')
  // A workspace root with no package of its own has nowhere to put the steps.
  if (pkg === undefined) return 'it has no [package]'
  const lib = all.find((table) => table.header === '[lib]')
  const path = stringKey(lib, 'path')
  // \`mod varar;\` resolves beside the library root, and the steps glob says src/varar.
  if (path !== undefined && path !== LIB_PATH) return `its library root is ${path}, not ${LIB_PATH}`
  const name = stringKey(lib, 'name') ?? stringKey(pkg, 'name')?.replaceAll('-', '_')
  if (name === undefined || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    return 'init cannot read the package name from it'
  }
  return { source, tables: all, lib: name }
}

function missingCrates(found: Crate): ReadonlyArray<string> {
  const dependencies = found.tables.filter((table) => table.header === '[dependencies]')
  return CRATES.filter(
    (name) =>
      !dependencies.some((table) => hasKey(table, name)) &&
      !found.tables.some((table) => table.header === `[dependencies.${name}]`),
  )
}

function testTarget(found: Crate): InitStep {
  const declared = found.tables.filter(
    (table) =>
      table.header === '[[test]]' &&
      (stringKey(table, 'name') === 'varar' || stringKey(table, 'path') === TEST_PATH),
  )
  const [only, ...others] = declared
  if (only !== undefined) {
    return others.length === 0 && only.body.some((line) => /^\s*harness\s*=\s*false\b/.test(line))
      ? { kind: 'skip', path: MANIFEST, why: 'already has the varar test target' }
      : {
          kind: 'manual',
          path: MANIFEST,
          why: 'its varar test target does not turn the harness off',
          snippet: TEST_TARGET,
        }
  }
  // Tests written as an inline array cannot be added to by appending a table.
  if (found.tables.some((table) => table.header !== '[[test]]' && hasKey(table, 'test'))) {
    return {
      kind: 'manual',
      path: MANIFEST,
      why: 'not a shape init can edit safely',
      snippet: TEST_TARGET,
    }
  }
  // An array-of-tables entry at the end of the file belongs to no other table.
  const sep = found.source.endsWith('\n\n') ? '' : found.source.endsWith('\n') ? '\n' : '\n\n'
  return {
    kind: 'update',
    path: MANIFEST,
    content: `${found.source}${sep}${TEST_TARGET}`,
    what: 'added the varar test target',
  }
}

// The library root must declare the module, and publicly: tests/varar.rs
// reaches it from outside the crate.
function libRoot(project: ProjectView): InitStep {
  const line = 'pub mod varar;'
  const source = project.read(LIB_PATH)
  if (source === undefined) return { kind: 'create', path: LIB_PATH, content: `${line}\n` }
  if (/^pub mod varar;/m.test(source)) {
    return { kind: 'skip', path: LIB_PATH, why: `already has ${line}` }
  }
  // Declared some other way (private, inline, behind an attribute): theirs to change.
  if (/\bmod\s+varar\b/.test(source)) {
    return {
      kind: 'manual',
      path: LIB_PATH,
      why: 'it declares a varar module that is not `pub mod varar;`',
      snippet: line,
    }
  }
  // After the last module declaration when there are some, else at the end:
  // both are item positions in any file that compiles.
  const declarations = [...source.matchAll(/^(pub(\([a-z]+\))? )?mod [A-Za-z0-9_]+;[^\n]*\n/gm)]
  const last = declarations.at(-1)
  const what = `added ${line}`
  if (last !== undefined) {
    const at = last.index + last[0].length
    const content = `${source.slice(0, at)}${line}\n${source.slice(at)}`
    return { kind: 'update', path: LIB_PATH, content, what }
  }
  const sep = source.length === 0 || source.endsWith('\n') ? '' : '\n'
  return { kind: 'update', path: LIB_PATH, content: `${source}${sep}${line}\n`, what }
}

// A registry module that is already there gains the first step file only when
// it is the shape init writes: one \`use\` line and one builder to anchor on.
function registry(project: ProjectView): InitStep {
  const source = project.read(MOD_PATH)
  if (source === undefined) return { kind: 'create', path: MOD_PATH, content: MOD }
  if (source.includes('deep_thought::register(')) {
    return { kind: 'skip', path: MOD_PATH, why: 'already registers deep_thought' }
  }
  const declared = source.includes('deep_thought')
    ? null
    : insertAfterSole(source, USE, `\n${MOD_DECLARATION}`)
  const wired = declared === null ? null : insertAfterSole(declared, NEW_STEPS, `\n    ${REGISTER}`)
  return wired === null
    ? {
        kind: 'manual',
        path: MOD_PATH,
        why: 'not a shape init can edit safely',
        snippet: MOD_SNIPPET,
      }
    : { kind: 'update', path: MOD_PATH, content: wired, what: 'registered deep_thought' }
}

function plan(project: ProjectView, version: string): InitPlan {
  const found = crate(project)
  const common = commonSteps(project, STEPS_GLOB, STEPS_PATH, STEPS)
  if (typeof found === 'string') {
    return {
      target: 'rust-cargotest',
      steps: [
        // Without a package there is no src/ the steps would belong to.
        ...common.filter((step) => step.path !== STEPS_PATH),
        {
          kind: 'manual',
          path: MANIFEST,
          why: `${found}, so init cannot wire the oaths into cargo test`,
          snippet: 'cargo init --lib   # then run init again',
        },
      ],
      commands: ['cargo test'],
    }
  }
  const missing = missingCrates(found)
  return {
    target: 'rust-cargotest',
    steps: [
      ...common,
      registry(project),
      libRoot(project),
      createIfAbsent(project, TEST_PATH, testFile(found.lib)),
      testTarget(found),
    ],
    commands: [
      ...(missing.length === 0
        ? []
        : [`cargo add ${missing.map((name) => `${name}@${version}`).join(' ')}`]),
      'cargo test',
    ],
  }
}

export const rustCargotest: InitTarget = {
  id: 'rust-cargotest',
  language: 'rust',
  detect: (project) => (project.paths.has(MANIFEST) ? MANIFEST : undefined),
  plan: (project, _checks, version) => plan(project, version),
}
