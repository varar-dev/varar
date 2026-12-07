using Varar.Core;
using Xunit;

namespace Varar.TestAdapter.Tests;

/// <summary>
/// Parameter types live in one registry for the whole project. The loader the adapter uses in
/// production registers step classes in order of full type name, so here the class that USES
/// <c>{terminal}</c> registers before the class that DECLARES it — and the name must still resolve.
/// The cross-port counterpart is the conformance bundle <c>29-shared-parameter-type</c>.
/// </summary>
public class SharedParameterTypeTests
{
    [Fact]
    public void AStepClassCanUseAParameterTypeThatALaterLoadedClassDeclares()
    {
        Assert.True(
            string.CompareOrdinal(typeof(AaaDepartureSteps).FullName, typeof(ZzzTerminalSteps).FullName) < 0,
            "the using class must load first for this test to exercise the order");

        var registry = Runner.Runner.LoadSteps(typeof(AaaDepartureSteps).Assembly);

        Assert.Equal("terminal", Assert.Single(registry.CustomParameterTypes).Name);
        var expressions = registry.Steps.Select(s => s.Expression).ToList();
        Assert.True(expressions.IndexOf("I depart from {terminal}") < expressions.IndexOf("I arrive at {terminal}"));
    }

    internal static class AaaDepartureSteps
    {
        public static void Register(Steps s) =>
            s.Stimulus("I depart from {terminal}", (state, terminal) => state);
    }

    internal static class ZzzTerminalSteps
    {
        public static void Register(Steps s)
        {
            s.Param("terminal", "T[1-5]", g => Value.Of(g[0]!));
            s.Stimulus("I arrive at {terminal}", (state, terminal) => state);
        }
    }
}
