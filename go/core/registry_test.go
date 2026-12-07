package core

import "testing"

func TestDefineParameterTypeRejectsABuiltInName(t *testing.T) {
	_, err := DefineParameterType(CreateRegistry(), "int", `\d+`, func(g []string) Value { return StrValue(g[0]) })
	want := "parameter type {int} redeclares a built-in parameter type"
	if err == nil || err.Error() != want {
		t.Fatalf("got %v, want %q", err, want)
	}
}

func TestDefineParameterTypeRejectsANameAlreadyDefined(t *testing.T) {
	parse := func(g []string) Value { return StrValue(g[0]) }
	registry, err := DefineParameterType(CreateRegistry(), "airport", "[A-Z]{3}", parse)
	if err != nil {
		t.Fatal(err)
	}
	_, err = DefineParameterType(registry, "airport", "[a-z]{3}", parse)
	want := "duplicate parameter type {airport}: a parameter type is declared once for the whole project"
	if err == nil || err.Error() != want {
		t.Fatalf("got %v, want %q", err, want)
	}
}
