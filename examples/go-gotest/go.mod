module github.com/varar-dev/varar-examples/go-gotest

go 1.26

require github.com/varar-dev/varar/go v0.0.0

require github.com/cucumber/cucumber-expressions/go/v20 v20.2.0 // indirect

// This sample depends on the in-repo Go module by path. The release sync
// (release/targets/72-varar-examples.sh) rewrites this to a published version.
replace github.com/varar-dev/varar/go => ../../go
