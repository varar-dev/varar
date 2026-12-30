using System.Collections.Immutable;
using System.Text.RegularExpressions;

namespace Varar.Core;

// The comparator port (ADR 0023). Varar compares no images itself: a project registers a
// comparator for a media type, and the core hands it the image the oath points at and whatever the
// sensor returned, untouched. Pure — the core opens no file; the comparator does all the reading.
// Port of comparator.ts.

/// <summary>
/// The image an oath points at, as a step's handler (its last argument) and the project's
/// comparator get it. <c>Target</c> is what the oath says; <c>Path</c> is the file to read — the
/// shell resolved it, and nothing has checked that it exists; <c>MediaType</c> comes from the file
/// name. <c>Title</c> is null when the image has none.
/// </summary>
public sealed record ImageReference(string Target, string Path, string MediaType, string Alt, string? Title = null) : Value
{
    public override string TypeName => "Image";
}

/// <summary>An image a comparator hands back: what it is, and its bytes.</summary>
public sealed record ImageContent(string MediaType, ImmutableArray<byte> Bytes)
{
    public ImageContent(string mediaType, byte[] bytes)
        : this(mediaType, ImmutableArray.Create(bytes))
    {
    }
}

/// <summary>
/// A comparator's answer when the two images differ. <c>Summary</c> is the one line a person reads
/// ("412 of 9000 pixels differ"); <c>Actual</c> is the image the sensor returned, as a file Varar
/// can write — what the image in the oath would have to become; <c>Difference</c> is an optional
/// picture of how the two differ.
/// </summary>
public sealed record ImageMismatch(string Summary, ImageContent Actual, ImageContent? Difference = null);

/// <summary>
/// Answers null when the two are the same image, an <see cref="ImageMismatch"/> when not. Throwing
/// fails the step, as a handler's exception does. <paramref name="returned"/> is whatever the
/// sensor returned for the image, untouched: a <see cref="Value"/>, or the object inside a
/// <see cref="VOpaque"/>.
/// </summary>
public delegate ImageMismatch? Comparator(ImageReference expected, object returned);

/// <summary>
/// A comparator as a step file registered it: the media type (<c>image/png</c>) or whole type
/// (<c>image/*</c>) it compares, and where it was registered.
/// </summary>
public sealed record ComparatorRegistration(
    string MediaType,
    Comparator Compare,
    string SourceFile = "",
    int SourceLine = 0);

/// <summary>
/// The project has no comparator for an image, or an image block's target is no file in the
/// project with an extension that says what it is. A mistake in the project's wiring, not a
/// difference between two images.
/// </summary>
public sealed class ComparatorError(string message) : Exception(message);

/// <summary>An image, as the expected side of a cell: the file in the oath, which nobody has read.</summary>
public sealed record ImageFile(string Path, string MediaType);

public static partial class Comparators
{
    /// <summary>The label an image cell carries.</summary>
    public const string ImageLabel = "image";

    [GeneratedRegex(@"^[a-z0-9][a-z0-9!#$&^_.+-]*/(\*|[a-z0-9][a-z0-9!#$&^_.+-]*)\z")]
    private static partial Regex MediaTypePatternRe();

    public static bool IsMediaTypePattern(string pattern) => MediaTypePatternRe().IsMatch(pattern);

    /// <summary>The comparator for a media type: the exact one, else the whole type's.</summary>
    public static ComparatorRegistration? Find(ImmutableArray<ComparatorRegistration> comparators, string mediaType)
    {
        int slash = mediaType.IndexOf('/');
        var wildcard = (slash >= 0 ? mediaType[..slash] : mediaType) + "/*";
        return comparators.FirstOrDefault(c => c.MediaType == mediaType)
            ?? comparators.FirstOrDefault(c => c.MediaType == wildcard);
    }

    /// <summary>
    /// Asks the project's comparator about one image slot. An image is ONE CELL whose two sides are
    /// files: the one in the oath, and the one the sensor made, which the shell writes beside the
    /// run result. Null when they are the same image.
    /// </summary>
    public static CellMismatch? CompareImage(
        Value returned,
        ImageReference expected,
        string cellPath,
        Span cellSpan,
        ComparatorRegistration? comparator,
        string oathPath)
    {
        if (comparator is null)
        {
            throw new ComparatorError(
                $"no comparator is registered for {expected.MediaType} ({expected.Target}): " +
                "Varar compares no images itself, so the project registers one");
        }

        var answer = comparator.Compare(expected, returned is VOpaque opaque ? opaque.Any : returned);
        if (answer is null)
        {
            return null;
        }

        FileContent File(string role, ImageContent content) => new(
            ProducedPath(oathPath, cellSpan, role, content.MediaType),
            content.MediaType,
            content.Bytes);

        var actual = File("actual", answer.Actual);
        return new CellMismatch(
            ImageLabel,
            cellSpan,
            new Side(new ImageFile(cellPath, expected.MediaType), expected.Target),
            new Side(actual, actual.Path),
            new Difference(answer.Summary, answer.Difference is null ? null : File("difference", answer.Difference)));
    }

    /// <summary>
    /// Where a file a mismatched cell produced is written, relative to the project: under
    /// <c>.varar/artifacts/</c>, in a directory named after the oath, named by the cell's line and
    /// what the file is. The run result names the same path, so the core decides it and the shell
    /// only writes there.
    /// </summary>
    public static string ProducedPath(string oathPath, Span span, string role, string mediaType) =>
        $".varar/artifacts/{oathPath}/{span.StartLine}-{role}.{MediaTypes.ExtensionOf(mediaType)}";
}
