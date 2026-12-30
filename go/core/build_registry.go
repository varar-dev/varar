package core

import (
	"fmt"

	ce "github.com/cucumber/cucumber-expressions/go/v20"
)

// Building a registry from collected registrations.
//
// Parameter types live in ONE registry for the whole project: a type declared
// in any step file is usable by name in every other, whatever order the files
// register in. AddStep alone cannot give that — it compiles its expression on
// the spot, against the parameter types defined so far. So the author-facing
// builder collects registrations as data (ParameterTypeDefinition,
// StepDefinition) and BuildRegistry compiles every expression once, against
// the full set of parameter types.

// ParameterTypeDefinition is a custom parameter type as data, before any
// expression is compiled against it. Format may be nil. SourceFile/SourceLine
// say where it was declared ("" when unknown) — used only so a duplicate-name
// error can point at both declarations.
type ParameterTypeDefinition struct {
	Name       string
	Regexp     string
	Parse      ParseFn
	Format     FormatFn
	SourceFile string
	SourceLine int
}

// StepDefinition is a step as data, before its expression is compiled.
type StepDefinition struct {
	Expression string
	SourceFile string
	SourceLine int
	Handler    Handler
	Kind       *StepKind
}

// BuildRegistry folds collected registrations onto CreateRegistry(): every
// parameter type first, then every step, each in the order given. Because all the parameter types are defined before the first
// expression is compiled, a step may name a type that was declared after it —
// in the same step file or in one registered later.
//
// Errors are author-wiring errors, each naming the source location(s):
//   - a parameter type declared twice, or under a built-in's name;
//   - a duplicate step expression;
//   - an expression that does not compile — notably one naming a parameter
//     type nobody declares.
func BuildRegistry(parameterTypes []ParameterTypeDefinition, steps []StepDefinition, comparators []ComparatorRegistration) (Registry, error) {
	base := CreateRegistry()
	registry := base
	declaredAt := make(map[string]string, len(parameterTypes))
	for _, pt := range parameterTypes {
		at := sourceLocation(pt.SourceFile, pt.SourceLine)
		if isBuiltinParameterType(pt.Name) {
			return base, &RegistryError{
				Kind: ErrDuplicateParameterType,
				Message: fmt.Sprintf("parameter type {%s}%s redeclares a built-in parameter type",
					pt.Name, prefixed(" at ", at)),
			}
		}
		if first, duplicate := declaredAt[pt.Name]; duplicate {
			return base, &RegistryError{
				Kind: ErrDuplicateParameterType,
				Message: fmt.Sprintf(
					"duplicate parameter type {%s}%s: a parameter type is declared once for the whole project",
					pt.Name, bothLocations(first, at)),
			}
		}
		declaredAt[pt.Name] = at
		var err error
		if pt.Format != nil {
			registry, err = DefineParameterTypeWithFormat(registry, pt.Name, pt.Regexp, pt.Parse, pt.Format)
		} else {
			registry, err = DefineParameterType(registry, pt.Name, pt.Regexp, pt.Parse)
		}
		if err != nil {
			return base, err
		}
	}
	// A media type has one comparator for the whole project too (ADR 0023).
	registeredAt := make(map[string]string, len(comparators))
	for _, comparator := range comparators {
		at := sourceLocation(comparator.SourceFile, comparator.SourceLine)
		if !isMediaTypePattern(comparator.MediaType) {
			return base, &RegistryError{
				Kind: ErrComparator,
				Message: fmt.Sprintf(
					"comparator for %q%s: a comparator is registered for a media type (image/png) or a whole type (image/*)",
					comparator.MediaType, prefixed(" at ", at)),
			}
		}
		if first, duplicate := registeredAt[comparator.MediaType]; duplicate {
			return base, &RegistryError{
				Kind: ErrComparator,
				Message: fmt.Sprintf(
					"duplicate comparator for %s%s: a media type has one comparator for the whole project",
					comparator.MediaType, bothLocations(first, at)),
			}
		}
		registeredAt[comparator.MediaType] = at
	}
	registry.Comparators = append([]ComparatorRegistration{}, comparators...)
	for _, step := range steps {
		for _, name := range ParameterTypeNames(step.Expression) {
			if _, custom := declaredAt[name]; !custom && !isBuiltinParameterType(name) {
				return base, &RegistryError{
					Kind: ErrExpression,
					Message: fmt.Sprintf("Undefined parameter type {%s} in step %q%s: no step file declares it",
						name, step.Expression, prefixed(" at ", sourceLocation(step.SourceFile, step.SourceLine))),
				}
			}
		}
		next, err := AddStep(registry, step.Expression, step.SourceFile, step.SourceLine, step.Handler, step.Kind)
		if err != nil {
			if re, ok := err.(*RegistryError); ok && re.Kind == ErrExpression {
				return base, &RegistryError{
					Kind: ErrExpression,
					Message: fmt.Sprintf("step %q%s: %s", step.Expression,
						prefixed(" at ", sourceLocation(step.SourceFile, step.SourceLine)), re.Message),
				}
			}
			return base, err
		}
		registry = next
	}
	return registry, nil
}

// isBuiltinParameterType reports whether name is taken by a built-in: one of
// the expression library's own ({int}, {word}, {string}, …) or Varar's {emph}.
func isBuiltinParameterType(name string) bool {
	return name == "emph" || ce.NewParameterTypeRegistry().LookupByTypeName(name) != nil
}

func sourceLocation(file string, line int) string {
	if file == "" {
		return ""
	}
	return fmt.Sprintf("%s:%d", file, line)
}

func prefixed(prefix, location string) string {
	if location == "" {
		return ""
	}
	return prefix + location
}

func bothLocations(first, second string) string {
	switch {
	case first != "" && second != "":
		return " at " + first + " and " + second
	case first != "":
		return " at " + first
	case second != "":
		return " at " + second
	}
	return ""
}
