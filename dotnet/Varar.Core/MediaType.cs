using System.Text.RegularExpressions;

namespace Varar.Core;

/// <summary>
/// What an image block's target says about the image (ADR 0023): whether it is a file beside the
/// oath, and its media type, read off the extension from one fixed table. Pure: no file is opened
/// and nothing is sniffed, so every port answers the same. Port of <c>media-type.ts</c>.
/// </summary>
public static partial class MediaTypes
{
    private static readonly (string Extension, string MediaType)[] ByExtension =
    [
        ("png", "image/png"),
        ("jpg", "image/jpeg"),
        ("jpeg", "image/jpeg"),
        ("gif", "image/gif"),
        ("webp", "image/webp"),
        ("avif", "image/avif"),
        ("svg", "image/svg+xml"),
        ("bmp", "image/bmp"),
        ("tif", "image/tiff"),
        ("tiff", "image/tiff"),
    ];

    // A scheme (`https:`), a path from the root, or a Windows path: none of them is a file
    // relative to the oath.
    [GeneratedRegex(@"^([a-z][a-z0-9+.-]*:|/|\\)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex NotRelativeRe();

    /// <summary>
    /// An image block's target is a file beside the oath: a relative path, so the image is
    /// versioned with the oath that shows it and a tool can write to it.
    /// </summary>
    public static bool IsRelativeFile(string target) => target.Length > 0 && !NotRelativeRe().IsMatch(target);

    /// <summary>The media type a target's extension says, or null when it says nothing.</summary>
    public static string? MediaTypeOf(string target)
    {
        var name = target[(target.LastIndexOf('/') + 1)..];
        int dot = name.LastIndexOf('.');
        if (dot <= 0)
        {
            return null;
        }

        var extension = name[(dot + 1)..].ToLowerInvariant();
        foreach (var entry in ByExtension)
        {
            if (entry.Extension == extension)
            {
                return entry.MediaType;
            }
        }

        return null;
    }

    /// <summary>
    /// The extension a produced file of this media type gets: the first one the table lists for it,
    /// or <c>bin</c>.
    /// </summary>
    public static string ExtensionOf(string mediaType)
    {
        var lower = mediaType.ToLowerInvariant();
        foreach (var entry in ByExtension)
        {
            if (entry.MediaType == lower)
            {
                return entry.Extension;
            }
        }

        return "bin";
    }
}
