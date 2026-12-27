using System.Collections.Immutable;
using Varar.Config;
using Varar.Core;
using Xunit;

namespace Varar.Core.Tests;

// The varar.config.json reader: mirrors the config.test.ts additions.
public class ConfigTests
{
    private static ImmutableDictionary<DiagnosticCode, DiagnosticLevel> Read(string diagnostics) =>
        ConfigFile.Parse($"{{ \"diagnostics\": {diagnostics} }}", "varar.config.json").Diagnostics;

    [Fact]
    public void DiagnosticsALevelPerConfigurableCodeAnUnknownCodeOrLevelThrows()
    {
        var read = Read("{ \"example-without-sensor\": \"error\" }");
        Assert.Equal(DiagnosticLevel.Error, Assert.Single(read).Value);
        Assert.Equal(DiagnosticLevel.Error, read[DiagnosticCode.ExampleWithoutSensor]);

        // Sparse: a code the file does not name is absent, not defaulted.
        Assert.Empty(Read("{}"));
        Assert.Empty(Read("null"));
        Assert.Empty(ConfigFile.Parse("{}", "varar.config.json").Diagnostics);

        Assert.Equal(
            "varar.config.json: unknown key \"diagnostics.example-without-sensors\" (known: example-without-sensor)",
            Assert.Throws<ConfigException>(() => Read("{ \"example-without-sensors\": \"error\" }")).Message);
        Assert.Equal(
            "varar.config.json: \"diagnostics.example-without-sensor\" must be one of off, warn, error",
            Assert.Throws<ConfigException>(() => Read("{ \"example-without-sensor\": \"strict\" }")).Message);
        Assert.Equal(
            "varar.config.json: \"diagnostics.example-without-sensor\" must be one of off, warn, error",
            Assert.Throws<ConfigException>(() => Read("{ \"example-without-sensor\": true }")).Message);
        Assert.Equal(
            "varar.config.json: \"diagnostics\" must be an object",
            Assert.Throws<ConfigException>(() => Read("[\"example-without-sensor\"]")).Message);
        Assert.Equal(
            "varar.config.json: unknown key \"diagnostic\" (known keys: docs, steps, snippets, groups, diagnostics)",
            Assert.Throws<ConfigException>(() => ConfigFile.Parse("{ \"diagnostic\": {} }", "varar.config.json")).Message);
    }
}
