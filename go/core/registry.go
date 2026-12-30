package core

import (
	"fmt"
	"strings"
)

// Step registry — port of registry.ts / registry.rs. Persistent-value
// semantics: AddStep / DefineParameterType return a new Registry; the argument
// is unchanged.
//
// These are the low-level folds: AddStep compiles its expression on the spot,
// so here a parameter type must be defined before a step that names it.
// Authors never meet that rule — see BuildRegistry (build_registry.go), which
// compiles collected registrations against the full set of parameter types.

// FormatFn is a parameter-type display formatter (the inverse of parse): it
// renders a value back in the document's notation. ok=false → fall through to
// the generic rendering chain.
type FormatFn func(v Value) (string, bool)

// CustomParameterType is a custom parameter type as registered by an author —
// name plus bare pattern source (the string the registry artifact serializes).
type CustomParameterType struct {
	Name   string
	Regexp string
}

// StepRegistration is one registered step: source expression, source location,
// handler, compiled expression, and role (Kind may be nil — the kindless path).
// scan is derived from the compiled expression when the step is registered:
// what the matcher scans sentences with.
type StepRegistration struct {
	Expression           string
	ExpressionSourceFile string
	ExpressionSourceLine int
	Handler              Handler
	Kind                 *StepKind
	compiled             *compiledExpression
	scan                 stepScan
}

// Registry is the step registry.
type Registry struct {
	Steps                []*StepRegistration
	CustomParameterTypes []CustomParameterType
	customParse          map[string]ParseFn
	Formats              map[string]FormatFn
	// Comparators are the project's comparators (ADR 0023), in registration
	// order.
	Comparators []ComparatorRegistration
}

// CreateRegistry returns a registry seeded with Varar's built-in parameter types.
// The built-in {emph} carries a display format (rendering a value back in
// single-asterisk emphasis for parameter-mismatch display) but is deliberately
// absent from CustomParameterTypes — it is a built-in, so it never surfaces in
// the conformance registry artifact's parameterTypes.
func CreateRegistry() Registry {
	return Registry{
		Steps:                nil,
		CustomParameterTypes: nil,
		customParse:          map[string]ParseFn{},
		Formats: map[string]FormatFn{
			"emph": func(v Value) (string, bool) {
				s, _ := v.AsString()
				return "*" + s + "*", true
			},
			// The expression library's own types have no formatter; these
			// write a value the way the oath does, so a mismatch on one can be
			// accepted (ADR 0024).
			"int":    formatAsWritten,
			"float":  formatAsWritten,
			"word":   formatAsWritten,
			"string": func(v Value) (string, bool) { return formatString(renderCellValue(v)), true },
		},
	}
}

func formatAsWritten(v Value) (string, bool) { return renderCellValue(v), true }

// formatString writes a {string} the way an oath does: in double quotes, in
// single quotes when the text has a double quote and no single one, and with
// the double quotes escaped when it has both.
func formatString(text string) string {
	if !strings.Contains(text, `"`) {
		return `"` + text + `"`
	}
	if !strings.Contains(text, "'") {
		return "'" + text + "'"
	}
	return `"` + strings.ReplaceAll(text, `"`, `\"`) + `"`
}

func (r Registry) cloneCustomParse() map[string]ParseFn {
	m := make(map[string]ParseFn, len(r.customParse))
	for k, v := range r.customParse {
		m[k] = v
	}
	return m
}

func (r Registry) cloneFormats() map[string]FormatFn {
	m := make(map[string]FormatFn, len(r.Formats))
	for k, v := range r.Formats {
		m[k] = v
	}
	return m
}

// AddStep compiles expression against registry's parameter types and appends it,
// returning a new Registry. Errors on a duplicate expression or an
// un-compilable one.
func AddStep(registry Registry, expression, sourceFile string, sourceLine int, handler Handler, kind *StepKind) (Registry, error) {
	for _, existing := range registry.Steps {
		if existing.Expression == expression {
			return registry, &RegistryError{
				Kind: ErrDuplicateStep,
				Message: fmt.Sprintf(
					"duplicate step definition for %q at %s:%d and %s:%d",
					expression,
					existing.ExpressionSourceFile, existing.ExpressionSourceLine,
					sourceFile, sourceLine,
				),
			}
		}
	}
	compiled, err := compileExpression(expression, registry.CustomParameterTypes, registry.customParse)
	if err != nil {
		return registry, err
	}
	steps := make([]*StepRegistration, len(registry.Steps), len(registry.Steps)+1)
	copy(steps, registry.Steps)
	steps = append(steps, &StepRegistration{
		Expression:           expression,
		ExpressionSourceFile: sourceFile,
		ExpressionSourceLine: sourceLine,
		Handler:              handler,
		Kind:                 kind,
		compiled:             compiled,
		scan:                 newStepScan(compiled),
	})
	return Registry{
		Steps:                steps,
		CustomParameterTypes: registry.CustomParameterTypes,
		customParse:          registry.customParse,
		Formats:              registry.Formats,
		Comparators:          registry.Comparators,
	}, nil
}

// DefineParameterType registers a custom parameter type and returns a new
// Registry recording it.
//
// It errors when name is a built-in's or is already defined in registry, in the
// words BuildRegistry uses, without the source location this fold does not
// know. Steps already in registry were compiled without the new type; to
// declare types and steps in any order, use BuildRegistry.
func DefineParameterType(registry Registry, name, regexp string, parse ParseFn) (Registry, error) {
	if isBuiltinParameterType(name) {
		return registry, &RegistryError{
			Kind:    ErrDuplicateParameterType,
			Message: fmt.Sprintf("parameter type {%s} redeclares a built-in parameter type", name),
		}
	}
	for _, existing := range registry.CustomParameterTypes {
		if existing.Name == name {
			return registry, &RegistryError{
				Kind: ErrDuplicateParameterType,
				Message: fmt.Sprintf(
					"duplicate parameter type {%s}: a parameter type is declared once for the whole project", name),
			}
		}
	}
	customTypes := make([]CustomParameterType, len(registry.CustomParameterTypes), len(registry.CustomParameterTypes)+1)
	copy(customTypes, registry.CustomParameterTypes)
	customTypes = append(customTypes, CustomParameterType{Name: name, Regexp: regexp})

	parseMap := registry.cloneCustomParse()
	parseMap[name] = parse

	return Registry{
		Steps:                registry.Steps,
		CustomParameterTypes: customTypes,
		customParse:          parseMap,
		Formats:              registry.Formats,
		Comparators:          registry.Comparators,
	}, nil
}

// DefineParameterTypeWithFormat is DefineParameterType additionally retaining a
// display format.
func DefineParameterTypeWithFormat(registry Registry, name, regexp string, parse ParseFn, format FormatFn) (Registry, error) {
	next, err := DefineParameterType(registry, name, regexp, parse)
	if err != nil {
		return registry, err
	}
	formats := next.cloneFormats()
	formats[name] = format
	next.Formats = formats
	return next, nil
}
