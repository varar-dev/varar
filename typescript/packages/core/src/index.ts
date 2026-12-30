export const VERSION = '0.10.1'

export type { AcceptCopy, AcceptEdit, AcceptPlan, AcceptSelection, AcceptSkip } from './accept.ts'
export { applyEdits, planAccept } from './accept.ts'
export type {
  Block,
  Blockquote,
  Doc,
  Example,
  Fence,
  Heading,
  Image,
  ListItem,
  Paragraph,
  Row,
  SegmentOffset,
  Table,
  ThematicBreak,
} from './ast.ts'
export type { CellMismatch, Difference, FileContent, RowCheck, Side } from './cell-diff.ts'
export {
  CellMismatchError,
  compareRow,
  compareTable,
  isCellMismatchError,
  ReturnShapeError,
} from './cell-diff.ts'
export type {
  Comparator,
  ComparatorRegistration,
  ImageContent,
  ImageFile,
  ImageMismatch,
  ImageReference,
} from './comparator.ts'
export { ComparatorError, IMAGE_LABEL } from './comparator.ts'
export type {
  BundleArtifacts,
  DocArtifact,
  FailureArtifact,
  PlanArtifact,
  RegistryArtifact,
  StepTrace,
  TraceArtifact,
} from './conformance.ts'
export {
  canonicalStringify,
  runConformance,
  toDocArtifact,
  toFailureArtifact,
  toPlanArtifact,
  toRegistryArtifact,
} from './conformance.ts'
export { deepEqual } from './deep-equal.ts'
export type {
  AmbiguousInput,
  Candidate,
  Diagnostic,
  DiagnosticCode,
  DiagnosticLevel,
  DiagnosticLevels,
  Severity,
} from './diagnostics.ts'
export {
  ambiguousAnchor,
  ambiguousMatch,
  DEFAULT_DIAGNOSTIC_LEVELS,
  driftDetected,
  nearMiss,
} from './diagnostics.ts'
export { compareDocString, DOC_STRING_LABEL } from './doc-string-diff.ts'
export type { Drift, LockFile, NewExample, OathBaseline } from './drift.ts'
export {
  deriveOathBaseline,
  detectDrift,
  driftDiagnostics,
  LEGACY_LOCK_FILE_NAME,
  LOCK_FILE_NAME,
  LOCK_HEADER,
  liveExamples,
  newExampleNotice,
  newExamples,
  parseLockFile,
  pruneBaselines,
  pruneLockFile,
  reconcileDrift,
  stringifyLockFile,
} from './drift.ts'
export type {
  ExampleScope,
  ExecutePorts,
  ExecutionObserver,
  QueuedExample,
  StepObservation,
} from './execute.ts'
export {
  collectExamples,
  executePlan,
  isUnexpectedPassError,
  UnexpectedPassError,
} from './execute.ts'
export type {
  ExpressionDiff,
  ExpressionSegment,
  ParamFate,
  SiteRender,
} from './expression-segments.ts'
export {
  diffExpressions,
  expressionSegments,
  renderExpression,
  renderExpressionForSite,
} from './expression-segments.ts'
export { producedFiles, toExampleFailures, toFailure } from './failure.ts'
export { hashSource } from './hash.ts'
export type { AmbiguityCollision, Hit, ResolvedSteps } from './matcher.ts'
export { findHits, resolveHits } from './matcher.ts'
export type { NearMiss, NearMissFix } from './near-miss.ts'
export { findNearMisses } from './near-miss.ts'
export { compareParams } from './param-diff.ts'
export { parse } from './parse.ts'
export type { ExecutionPlan, PlannedExample, PlannedImage, PlannedStep } from './plan.ts'
export { deriveExampleKey, plan } from './plan.ts'
export type { BaselineStore, Reporter, TestSink } from './ports.ts'
export {
  buildWorkspace,
  emptyWorkspace,
  type OathWorkspace,
  type Reference,
  referenceOf,
  references,
  sectionCandidates,
  sectionKey,
  slugify,
} from './reference.ts'
export type {
  ParameterTypeDefinition,
  ParameterTypeInput,
  Registry,
  StepHandler,
  StepInput,
  StepRegistration,
} from './registry.ts'
export { addStep, buildRegistry, createRegistry, defineParameterType } from './registry.ts'
export {
  attachReleaseFailures,
  isReleaseError,
  ReleaseError,
  readReleaseFailures,
} from './release.ts'
export type { CellFailure, ExampleResult, OathResults } from './result.ts'
export type { RunDiagnostic } from './run-diagnostics.ts'
export { runResultDiagnostics } from './run-diagnostics.ts'
export { scan } from './scanner.ts'
export type { ResolvedSelector, SelectableExample } from './select.ts'
export {
  addToSelection,
  isSelectionError,
  SelectionError,
  selectExamples,
  selectionLine,
} from './select.ts'
export type { Sentence } from './sentences.ts'
export { splitSentences } from './sentences.ts'
export type { Site } from './sites.ts'
export { findSites } from './sites.ts'
export type { LineIndex, Span } from './span.ts'
export { lineIndex, spanAt, spanFromOffsets } from './span.ts'
export type { StepIndex } from './step-index.ts'
export { createStepIndex } from './step-index.ts'
export type { StepKind } from './step-role.ts'
export { inferStepRole } from './step-role.ts'
export { structure } from './structurer.ts'
