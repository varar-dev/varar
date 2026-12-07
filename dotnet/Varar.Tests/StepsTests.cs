using System.Runtime.CompilerServices;
using Varar;
using Varar.Core;
using Xunit;

namespace Varar.Tests;

// A fixture written the way a conformance *.steps.cs file is: a static
// void Register(Steps) that folds its definitions into the injected builder.
internal static class CounterSteps
{
    public static void Register(Steps s)
    {
        s.State(() => Value.Map([new("count", Value.Of(0))]));
        s.Stimulus("I increment", state => Value.Map([new("count", Value.Of(state["count"].AsInt() + 1))]));
        s.Sensor("The count is {int}", (state, n) => state["count"]);
    }
}

public class StepsTests
{
    // Mirror the runner's loader: hand the fixture a builder, read back the registry.
    private static Registry BuildCounter()
    {
        var s = new Steps();
        CounterSteps.Register(s);
        return s.ToRegistry();
    }

    [Fact]
    public void RegisterFoldsStimuliAndSensorsIntoTheRegistryInOrder()
    {
        var r = BuildCounter();

        Assert.Equal(2, r.Steps.Length);
        Assert.Equal("I increment", r.Steps[0].Expression);
        Assert.Equal(StepKind.Stimulus, r.Steps[0].Kind);
        Assert.Equal("The count is {int}", r.Steps[1].Expression);
        Assert.Equal(StepKind.Sensor, r.Steps[1].Kind);
    }

    /// <summary>
    /// The overload ladder must reach far enough for the shared "two or more slots" rule. Capped
    /// at two captures, an oath with three inline parameters plus a trailing table ran in the
    /// dynamic ports but would not compile here.
    /// </summary>
    [Fact]
    public void RegistersHandlersWithThreeFourAndFiveCaptures()
    {
        var s = new Steps();
        s.Stimulus("s3 {int} {int} {int}", (state, a, b, c) => state);
        s.Stimulus("s4 {int} {int} {int} {int}", (state, a, b, c, d) => state);
        s.Stimulus("s5 {int} {int} {int} {int} {int}", (state, a, b, c, d, e) => state);
        s.Sensor("n3 {int} {int} {int}", (state, a, b, c) => Value.List([a, b, c]));
        s.Sensor("n4 {int} {int} {int} {int}", (state, a, b, c, d) => Value.List([a, b, c, d]));
        s.Sensor("n5 {int} {int} {int} {int} {int}", (state, a, b, c, d, e) => Value.List([a, b, c, d, e]));

        var r = s.ToRegistry();
        Assert.Equal(6, r.Steps.Length);
        Assert.Equal(StepKind.Stimulus, r.Steps[0].Kind);
        Assert.Equal(StepKind.Sensor, r.Steps[5].Kind);
    }

    [Fact]
    public void StateRecordsAFactoryKeyedByTheCallerFileThatProducesTheInitialState()
    {
        var r = BuildCounter();

        var factory = Assert.Single(r.ContextFactories).Value;
        Assert.Equal(Value.Map([new("count", Value.Of(0))]), factory(new RunContext()));
    }

    [Fact]
    public void FullReplacementStimulusReturnsTheWholeNextState()
    {
        var r = BuildCounter();
        var start = Assert.Single(r.ContextFactories).Value(new RunContext());

        // Invoke the stored stimulus handler directly (execution wiring is T6).
        var next = (Value?)r.Steps[0].Handler(start, []);

        Assert.Equal(Value.Map([new("count", Value.Of(1))]), next);
    }

    [Fact]
    public void SensorHandlerReadsStateAndReturnsAComparisonValue()
    {
        var r = BuildCounter();
        var state = Value.Map([new("count", Value.Of(5))]);

        var observed = (Value?)r.Steps[1].Handler(state, [Value.Of(5)]);

        Assert.Equal(Value.Of(5), observed);
    }

    [Fact]
    public void CallerFilePathCapturesThisFixtureFilesStem()
    {
        var r = new Steps()
            .Stimulus("noop", _ => null)
            .ToRegistry();

        var stem = Path.GetFileNameWithoutExtension(r.Steps[0].ExpressionSourceFile);
        Assert.Equal("StepsTests", stem);
        Assert.True(r.Steps[0].ExpressionSourceLine > 0);
    }

    // Two step classes sharing one parameter type: Flights uses {airport}, Places declares it.
    private static void RegisterFlights(Steps s) =>
        s.Sensor("I fly to {airport}", (state, airport) => airport);

    private static void RegisterPlaces(Steps s) =>
        s.Param("airport", "[A-Z]{3}", g => Value.Of(g[0]!.ToLowerInvariant()));

    /// <summary>
    /// Parameter types live in one registry for the whole project, so the class that declares a
    /// type may register after the class that uses it — nothing compiles until all have registered.
    /// </summary>
    [Fact]
    public void AParameterTypeDeclaredByALaterClassIsUsableInAnEarlierOne()
    {
        var s = new Steps();
        RegisterFlights(s);
        RegisterPlaces(s);
        var r = s.ToRegistry();

        Assert.Equal("airport", Assert.Single(r.CustomParameterTypes).Name);

        // The step really is bound to the declared type: its parse function (lowercasing) runs.
        var plan = Plan.Run(Parse.Run("x.md", "# T\n\n## E\n\nI fly to OSL.\n"), r, Reference_.EmptyWorkspace());
        var step = Assert.Single(Assert.Single(plan.Examples).Steps);
        Assert.Equal(Value.Of("osl"), Assert.Single(step.Args));
    }

    [Fact]
    public void DeclaringOneParameterTypeNameInTwoClassesFailsNamingBothDeclarations()
    {
        var s = new Steps();
        RegisterPlaces(s);
        s.Param("airport", "[a-z]{3}");

        var e = Assert.Throws<InvalidOperationException>(() => s.ToRegistry());
        Assert.StartsWith("duplicate parameter type {airport} at ", e.Message, StringComparison.Ordinal);
        Assert.Equal(2, e.Message.Split("StepsTests.cs:").Length - 1);
        Assert.EndsWith(
            ": a parameter type is declared once for the whole project", e.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void DeclaringOneParameterTypeNameTwiceInOneClassFails()
    {
        var s = new Steps().Param("airport", "[A-Z]{3}").Param("airport", "[A-Z]{3}");

        var e = Assert.Throws<InvalidOperationException>(() => s.ToRegistry());
        Assert.StartsWith("duplicate parameter type {airport} at ", e.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("int")]
    [InlineData("float")]
    [InlineData("double")]
    [InlineData("word")]
    [InlineData("string")]
    [InlineData("emph")]
    [InlineData("")]
    public void DeclaringACustomTypeUnderABuiltInNameFailsNamingTheTypeAndWhere(string builtIn)
    {
        var s = new Steps().Param(builtIn, "x+");

        var e = Assert.Throws<InvalidOperationException>(() => s.ToRegistry());
        Assert.StartsWith("parameter type {" + builtIn + "} at ", e.Message, StringComparison.Ordinal);
        Assert.Contains("StepsTests.cs:", e.Message, StringComparison.Ordinal);
        Assert.EndsWith(" redeclares a built-in parameter type", e.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void AnExpressionNamingAnUndeclaredParameterTypeFailsNamingTheStepAndItsLocation()
    {
        var s = new Steps();
        RegisterFlights(s);

        var e = Assert.Throws<InvalidOperationException>(() => s.ToRegistry());
        Assert.StartsWith(
            "Undefined parameter type {airport} in step \"I fly to {airport}\" at ", e.Message, StringComparison.Ordinal);
        Assert.Contains("StepsTests.cs:", e.Message, StringComparison.Ordinal);
        Assert.EndsWith(": no step file declares it", e.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void ParamDeclaresACustomTypeUsableInLaterExpressions()
    {
        var r = new Steps()
            .Param("airport", "[A-Z]{3}", g => Value.Of(g[0]!.ToLowerInvariant()))
            .Sensor("I fly to {airport}", (state, a) => a)
            .ToRegistry();

        Assert.Equal("airport", Assert.Single(r.CustomParameterTypes).Name);
        Assert.Equal("I fly to {airport}", r.Steps[0].Expression);
    }
}
