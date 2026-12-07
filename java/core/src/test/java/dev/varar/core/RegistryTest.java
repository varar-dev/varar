package dev.varar.core;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.cucumber.cucumberexpressions.Argument;
import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/** Translated from {@code typescript/packages/core/tests/registry.test.ts}. */
class RegistryTest {

    private static final Object NOOP_HANDLER = (Runnable) () -> {};

    @Test
    void createRegistryReturnsAnEmptyRegistryWithDefaultParameterTypes() {
        Registry r = Registry.createRegistry();
        assertEquals(0, r.steps().size());
        assertNotNull(r.parameterTypes());
    }

    @Test
    void addStepReturnsANewRegistryOriginalIsUnchanged() {
        Registry r0 = Registry.createRegistry();
        Registry r1 = Registry.addStep(r0, "I have {int} cukes", "steps.ts", 1, NOOP_HANDLER, null);

        assertEquals(0, r0.steps().size());
        assertEquals(1, r1.steps().size());
        assertEquals("I have {int} cukes", r1.steps().get(0).expression());
    }

    @Test
    void defineParameterTypeMakesACustomTypeAvailableToSubsequentStepCompilations() {
        Registry r = Registry.createRegistry();
        Registry withType =
                Registry.defineParameterType(r, "airport", Pattern.compile("[A-Z]{3}"), groups -> groups[0]);

        // Compiling an expression that uses {airport} should now succeed without an
        // UndefinedParameterTypeError.
        assertDoesNotThrow(() -> Registry.addStep(withType, "I fly to {airport}", "steps.ts", 1, NOOP_HANDLER, null));
    }

    @Test
    void defineParameterTypeReturnedStepActuallyMatchesTheRegexAtRuntime() {
        Registry r = Registry.createRegistry();
        r = Registry.defineParameterType(r, "airport", Pattern.compile("[A-Z]{3}"), groups -> groups[0].toLowerCase());
        r = Registry.addStep(r, "I fly to {airport}", "steps.ts", 1, NOOP_HANDLER, null);

        Optional<List<Argument<?>>> match = r.steps().get(0).compiled().match("I fly to LHR");
        assertTrue(match.isPresent());
        assertEquals("lhr", match.get().get(0).getValue());
    }

    @Test
    void addStepThrowsOnDuplicateExpressionsListingBothSourcePositions() {
        Registry r = Registry.createRegistry();
        Registry withFirst = Registry.addStep(r, "I have {int} cukes", "a.ts", 3, NOOP_HANDLER, null);

        IllegalArgumentException ex = assertThrows(
                IllegalArgumentException.class,
                () -> Registry.addStep(withFirst, "I have {int} cukes", "b.ts", 9, NOOP_HANDLER, null));
        assertTrue(ex.getMessage().matches("(?s).*duplicate step definition.*a\\.ts:3.*b\\.ts:9.*"));
    }

    @Test
    void addStepCarriesTheStepKindThroughToTheRegistration() {
        Registry r = Registry.addStep(
                Registry.createRegistry(), "I greet {string}", "a.steps.ts", 1, NOOP_HANDLER, StepKind.SENSOR);
        assertEquals(StepKind.SENSOR, r.steps().get(0).kind());
    }

    @Test
    void kindIsOptionalLegacyStepPath() {
        Registry r =
                Registry.addStep(Registry.createRegistry(), "I greet {string}", "a.steps.ts", 1, NOOP_HANDLER, null);
        assertNull(r.steps().get(0).kind());
    }

    @Test
    void defineParameterTypeRecordsTheCustomTypeImmutably() {
        Registry r0 = Registry.createRegistry();
        assertEquals(List.of(), r0.customParameterTypes());
        Registry r1 =
                Registry.defineParameterType(r0, "airport", java.util.regex.Pattern.compile("[A-Z]{3}"), g -> g[0]);
        assertEquals(List.of(new Registry.CustomParameterType("airport", "[A-Z]{3}")), r1.customParameterTypes());
        // The original registry value is untouched (records are immutable views).
        assertEquals(List.of(), r0.customParameterTypes());
        assertThrows(
                UnsupportedOperationException.class,
                () -> r1.customParameterTypes().add(new Registry.CustomParameterType("x", "y")));
    }

    // ─── build: the project's one registry, from declarations as data ─────────

    private static Registry.ParameterTypeDefinition type(String name, String file, int line) {
        return new Registry.ParameterTypeDefinition(
                name, Pattern.compile("[A-Z]{3}"), groups -> groups[0].toLowerCase(), null, file, line);
    }

    private static Registry.StepDeclaration step(String expression, String file, int line) {
        return new Registry.StepDeclaration(expression, file, line, NOOP_HANDLER, StepKind.STIMULUS);
    }

    @Test
    void buildDefinesEveryParameterTypeBeforeCompilingAnyStep() {
        // The step comes from a file declared BEFORE the one that declares its type.
        Registry r = Registry.build(
                List.of(type("airport", "places.steps", 3)),
                List.of(
                        step("I fly to {airport}", "flights.steps", 7),
                        step("I check in at {airport}", "places.steps", 5)));

        assertEquals(
                List.of("I fly to {airport}", "I check in at {airport}"),
                r.steps().stream().map(Registry.StepRegistration::expression).toList());
        assertEquals(List.of(new Registry.CustomParameterType("airport", "[A-Z]{3}")), r.customParameterTypes());
        assertEquals(
                "osl",
                r.steps()
                        .get(0)
                        .compiled()
                        .match("I fly to OSL")
                        .orElseThrow()
                        .get(0)
                        .getValue());
    }

    @Test
    void buildRejectsAParameterTypeNameDeclaredTwiceNamingBothDeclarations() {
        IllegalArgumentException ex = assertThrows(
                IllegalArgumentException.class,
                () -> Registry.build(List.of(type("airport", "a.steps", 3), type("airport", "b.steps", 9)), List.of()));
        assertTrue(ex.getMessage().contains("duplicate parameter type {airport}"), ex.getMessage());
        assertTrue(ex.getMessage().contains("a.steps:3"), ex.getMessage());
        assertTrue(ex.getMessage().contains("b.steps:9"), ex.getMessage());
    }

    @Test
    void buildRejectsACustomParameterTypeUnderABuiltInName() {
        // cucumber-expressions' own built-ins, and Varar's emph.
        for (String builtIn : List.of(
                "int",
                "float",
                "word",
                "string",
                "double",
                "long",
                "short",
                "byte",
                "bigdecimal",
                "biginteger",
                "emph")) {
            IllegalArgumentException ex = assertThrows(
                    IllegalArgumentException.class,
                    () -> Registry.build(List.of(type(builtIn, "a.steps", 3)), List.of()),
                    builtIn);
            assertTrue(ex.getMessage().contains("parameter type {" + builtIn + "} at "), ex.getMessage());
            assertTrue(ex.getMessage().contains("a.steps:3"), ex.getMessage());
            assertTrue(ex.getMessage().contains("redeclares a built-in parameter type"), ex.getMessage());
        }
    }

    @Test
    void buildRejectsAnUndeclaredParameterTypeNamingTheTypeTheStepAndItsLocation() {
        IllegalArgumentException ex = assertThrows(
                IllegalArgumentException.class,
                () -> Registry.build(List.of(), List.of(step("I fly to {airport}", "flights.steps", 7))));
        assertTrue(ex.getMessage().contains("{airport}"), ex.getMessage());
        assertTrue(ex.getMessage().contains("\"I fly to {airport}\""), ex.getMessage());
        assertTrue(ex.getMessage().contains("flights.steps:7"), ex.getMessage());
    }
}
