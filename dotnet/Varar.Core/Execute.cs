using System.Collections.Immutable;

namespace Varar.Core;

/// <summary>Thrown when an <c>error</c>-fenced example was expected to fail but passed.</summary>
public sealed class UnexpectedPassError : Exception
{
    public UnexpectedPassError()
        : base("expected the example to fail, but it passed")
    {
    }
}

/// <summary>One executed step's outcome (1-based ordinal), for the conformance trace.</summary>
public sealed record StepObservation(int Ordinal, string Outcome, Exception? Error);

/// <summary>
/// The executor on the full-replacement state model. Port of <c>execute.ts</c> / the Rust
/// <c>execute.rs</c>: a stimulus returns the whole next state; a sensor's return is compared against
/// its slots (inline params, then a trailing table/doc string); a handler fails by throwing.
/// </summary>
public static class Execute
{
    /// <summary>
    /// Runs one example, recording a per-step observation. Returns the example-level failure
    /// (null = pass), applying error-fence inversion.
    /// </summary>
    public static Exception? RunExample(
        ExecutionPlan plan,
        PlannedExample ex,
        Func<string, Value> createContext,
        List<StepObservation> observations) =>
        RunExample(plan, ex, ExampleContexts.Of(createContext), observations);

    /// <summary>
    /// Runs one example, recording a per-step observation, then releases every state it created
    /// (ADR 0021): after the last step, whatever happened, last created first. Returns what the
    /// example reports (null = pass): its own failure, after error-fence inversion, carrying any
    /// release errors beside it (<see cref="Releases.Read"/>), or a <see cref="ReleaseError"/> when
    /// every step passed and only releasing failed.
    /// </summary>
    /// <param name="resolveImage">Turns an image's path from the workspace root into the path a
    /// comparator can open (ADR 0023). The core resolves nothing against a filesystem; a shell that
    /// knows where the project is does. Without it a comparator gets the path as planned.</param>
    public static Exception? RunExample(
        ExecutionPlan plan,
        PlannedExample ex,
        ExampleContexts contexts,
        List<StepObservation> observations,
        Func<string, string>? resolveImage = null)
    {
        var steps = ex.Steps;
        var stateByFile = new Dictionary<string, Value>(StringComparer.Ordinal);
        // The step files whose factory was called, in order — including one whose factory threw,
        // which may still have acquired something.
        var created = new List<string>();
        var scope = new ExampleScope();
        Value? lastReturn = null;
        Exception? thrown = null;

        for (int i = 0; i < steps.Length; i++)
        {
            var step = steps[i];
            var file = step.StepDef.ExpressionSourceFile;

            var callArgs = new List<Value>(step.Args);
            if (step.DataTable is not null)
            {
                callArgs.Add(TableRows(step.DataTable));
            }
            else if (step.DocString is not null)
            {
                callArgs.Add(Value.Of(step.DocString.Content));
            }

            try
            {
                // The image block after the step (ADR 0023) is the handler's last argument. A
                // target that is no file in the project fails the step, before its state is made.
                ImageReference? image = null;
                if (step.Image is not null)
                {
                    image = ImageReferenceOf(step.Image, resolveImage);
                    callArgs.Add(image);
                }

                // A factory that throws fails the step that needed its state (and the example
                // stops there, so it is never called twice).
                if (!stateByFile.TryGetValue(file, out var state))
                {
                    created.Add(file);
                    state = contexts.Create(file, scope);
                    stateByFile[file] = state;
                }

                var returned = step.StepDef.Handler(state, callArgs) as Value;
                lastReturn = returned;
                switch (step.StepDef.Kind)
                {
                    case StepKind.Stimulus:
                        // Full replacement: the return IS the next state. Returning
                        // nothing (null, or a VNull) leaves state unchanged — it does
                        // not wipe it. A map is the next state, the Value-model
                        // counterpart of Python's dict and Ruby's Hash; anything else
                        // is a contract violation (#172).
                        // The author's own state type (a record deriving from Value, which is
                        // what lets a state be IDisposable — ADR 0021) is a next state too.
                        switch (returned)
                        {
                            case null or VNull:
                                break;
                            case VBool or VInt or VFloat or VString or VList:
                                throw new ReturnShapeError(
                                    "a stimulus must return the complete next state, or nothing to leave it unchanged");
                            default:
                                stateByFile[file] = returned;
                                break;
                        }

                        break;
                    case StepKind.Sensor:
                        if (ex.RowChecks.IsDefaultOrEmpty)
                        {
                            CheckSensorReturn(step, returned, image, plan.Doc.Path);
                        }

                        break;
                    default:
                        throw new ReturnShapeError("unknown step kind: null");
                }

                observations.Add(new StepObservation(i + 1, "pass", null));
            }
            catch (Exception err)
            {
                // Record where the failure points before the exception leaves the step: the
                // failing step's span (or the first mismatched cell's), which Failures.ToFailure
                // reads back so a renderer underlines the step and not its whole line.
                FailureAnchor.Attach(err, FailureAnchor.Anchor(err, step.MatchSpan));
                // A step a reference block spliced in has spans in the document it was WRITTEN in
                // (ADR 0016), so the payload must name that file.
                if (step.DocPath is not null)
                {
                    FailureAnchor.AttachDocPath(err, step.DocPath);
                }

                observations.Add(new StepObservation(i + 1, "fail", err));
                thrown = err;
                break;
            }
        }

        // Header-bound row checks (deferred to after the loop).
        if (thrown is null && !ex.RowChecks.IsDefaultOrEmpty)
        {
            var bad = CellDiffs.CompareRow(lastReturn, ex.RowChecks);
            // Like a slotted sensor, a header-bound row step must answer the row it is bound to:
            // no return means nothing was compared.
            Exception? rowError = lastReturn is null
                ? new ReturnShapeError("a header-bound row step must return a row object with one value per bound cell, got nothing")
                : null;
            if (rowError is not null || bad.Length > 0)
            {
                var err = rowError ?? new CellMismatchError(bad);
                FailureAnchor.Attach(err, FailureAnchor.Anchor(err, steps[^1].MatchSpan));
                if (steps[^1].DocPath is not null)
                {
                    FailureAnchor.AttachDocPath(err, steps[^1].DocPath!);
                }

                observations.Add(new StepObservation(steps.Length, "fail", err));
                thrown = err;
            }
        }

        // The example's verdict, decided before release: what it will report (error-fence
        // inversion included).
        Exception? failure;
        if (ex.ExpectedFail)
        {
            failure = thrown is null
                ? new UnexpectedPassError()
                : ex.ExpectedErrorMessage is not null &&
                  !thrown.Message.Contains(ex.ExpectedErrorMessage, StringComparison.Ordinal)
                    ? thrown
                    : null;
        }
        else
        {
            failure = thrown;
        }

        // Release every state that was created, last first (ADR 0021). One release that fails
        // does not stop the others; every error is reported.
        var releaseErrors = new List<Exception>();
        if (contexts.Release is { } release)
        {
            for (int i = created.Count - 1; i >= 0; i--)
            {
                var file = created[i];
                try
                {
                    var errors = release(file, stateByFile.GetValueOrDefault(file), failure, scope);
                    if (errors is not null)
                    {
                        releaseErrors.AddRange(errors);
                    }
                }
                catch (Exception err)
                {
                    releaseErrors.Add(err);
                }
            }
        }

        if (failure is not null)
        {
            if (releaseErrors.Count > 0)
            {
                Releases.Attach(failure, releaseErrors);
            }

            return failure;
        }

        return releaseErrors.Count > 0 ? new ReleaseError(releaseErrors) : null;
    }

    // An image block's target is a file beside varar.config.json or below it, with an extension
    // that says what it is; anything else fails the step.
    private static ImageReference ImageReferenceOf(PlannedImage image, Func<string, string>? resolve)
    {
        if (image.Path is null)
        {
            var name = image.Target[(image.Target.LastIndexOf('/') + 1)..];
            throw new ComparatorError(
                $"{image.Target} is not a file beside the oath: an image block's target must be a relative path, " +
                $"such as ./images/{(name.Length > 0 ? name : "welcome.png")}");
        }

        if (image.Path == ".." || image.Path.StartsWith("../", StringComparison.Ordinal))
        {
            throw new ComparatorError(
                $"{image.Target} is outside the project: an image block's target must be a file beside " +
                "varar.config.json or below it");
        }

        if (image.MediaType is null)
        {
            throw new ComparatorError($"cannot tell the media type of {image.Target} from its extension");
        }

        return new ImageReference(
            image.Target,
            resolve is null ? image.Path : resolve(image.Path),
            image.MediaType,
            image.Alt,
            image.Title);
    }

    private static void CheckSensorReturn(PlannedStep step, Value? returned, ImageReference? image, string oathPath)
    {
        int extraCount = step.DataTable is not null || step.DocString is not null || image is not null ? 1 : 0;
        int slotCount = step.Args.Length + extraCount;
        if (slotCount == 0)
        {
            // Nothing to compare against: returning nothing is the pass, a value is a mistake.
            if (returned is null)
            {
                return;
            }

            throw new ReturnShapeError(
                "this sensor has no parameters, data table or doc string — nothing to compare a return value against " +
                "(throw to fail, return nothing to pass)");
        }

        // With one or more slots the return is REQUIRED: returning nothing used to skip the
        // comparison silently, so a typo in a property access turned an assertion into a no-op.
        if (returned is null)
        {
            throw new ReturnShapeError(
                $"a sensor with {slotCount} slot(s) must return one value per slot, got nothing");
        }

        ImmutableArray<Value> slots;
        if (slotCount == 1)
        {
            slots = ImmutableArray.Create(returned);
        }
        else if (returned is VList list)
        {
            if (list.Items.Length != slotCount)
            {
                throw new ReturnShapeError($"sensor return must have {slotCount} element(s), got {list.Items.Length}");
            }

            slots = list.Items;
        }
        else
        {
            throw new ReturnShapeError(
                $"a sensor with {slotCount} slots must return a List of {slotCount} values, got {returned.TypeName}");
        }

        int argCount = step.Args.Length;
        if (argCount > 0)
        {
            // ParamTexts were sliced at plan time from the document the step was written
            // in — which, for a step spliced in by a reference block, is not plan.Doc.
            IReadOnlyList<string> paramTexts = step.ParamTexts.IsDefault ? [] : step.ParamTexts;
            var bad = ParamDiff.CompareParams(slots.Take(argCount).ToList(), step.Args, step.ParamSpans, paramTexts, step.Formats);
            if (bad.Length > 0)
            {
                throw new CellMismatchError(bad);
            }
        }

        if (step.DataTable is not null)
        {
            var bad = CellDiffs.CompareTable(slots[argCount], step.DataTable);
            if (bad.Length > 0)
            {
                throw new CellMismatchError(bad);
            }
        }
        else if (step.DocString is not null)
        {
            var diff = DocStringDiffs.CompareDocString(slots[argCount], step.DocString.Content, step.DocString.Span);
            if (diff is not null)
            {
                throw new CellMismatchError([diff]);
            }
        }
        else if (image is not null && step.Image is not null)
        {
            // The project's comparator decides (ADR 0023); the core only knows which one to ask
            // and where the image is.
            var diff = Comparators.CompareImage(
                slots[argCount],
                image,
                step.Image.Path ?? image.Path,
                step.Image.Span,
                step.Image.Comparator,
                oathPath);
            if (diff is not null)
            {
                throw new CellMismatchError([diff]);
            }
        }
    }

    // A trailing data table is passed as [header cells, ...row cells] of strings.
    private static Value TableRows(Table table)
    {
        Value Row(ImmutableArray<string> cells) => Value.List(cells.Select(Value.Of));
        var rows = new List<Value> { Row(table.Header.Cells) };
        rows.AddRange(table.Rows.Select(r => Row(r.Cells)));
        return Value.List(rows);
    }
}
