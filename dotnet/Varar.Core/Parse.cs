namespace Varar.Core;

public static class Parse
{
    /// <summary>
    /// Parses Markdown source into a <see cref="Doc"/>. Port of <c>parse.ts</c>. The source is
    /// indexed once and every span the scanner and structurer take is looked up in that index.
    /// </summary>
    public static Doc Run(string path, string source)
    {
        var lines = LineIndex.Of(source);
        return Structurer.Structure(path, source, Scanner.Scan(source, lines), lines);
    }
}
