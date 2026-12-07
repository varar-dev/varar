// The conformance harness is its OWN module, deliberately separate from the
// published github.com/varar-dev/varar/go module. Its bNN fixtures are symlinks
// into ../../conformance/bundles, and Go's module zip format silently drops
// symlinks — so if these packages belonged to the parent module they would be
// absent from the published zip, and `go mod tidy` in any consumer that imports
// github.com/varar-dev/varar/go/varar (whose external test used to import them)
// would fail with "module found, but does not contain package .../conformance/b01".
// As a separate module they never enter the parent's published surface.
module github.com/varar-dev/varar/go/conformance

go 1.26

require github.com/varar-dev/varar/go v0.0.0

require github.com/cucumber/cucumber-expressions/go/v20 v20.2.0 // indirect

// The harness tests the in-repo parent module by path.
replace github.com/varar-dev/varar/go => ../
