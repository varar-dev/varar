using Varar.Core;

namespace Varar.Runner;

/// <summary>
/// The filesystem <see cref="IBaselineStore"/>: the committed drift baseline lives at the project
/// root as <c>varar.lock</c>. The core owns the format; this only reads/writes the raw text.
/// </summary>
/// <remarks>
/// While <c>varar.lock</c> is absent, a version 2 <c>varar.lock.json</c> is read instead (ADR 0017
/// migration); every write writes <c>varar.lock</c> and deletes the legacy file, so the project is
/// left with exactly one baseline.
/// </remarks>
public sealed class FileBaselineStore(string root) : IBaselineStore
{
    private readonly string _path = Path.Combine(root, DriftDetection.LockFileName);
    private readonly string _legacyPath = Path.Combine(root, DriftDetection.LegacyLockFileName);

    public string? Read() =>
        File.Exists(_path) ? File.ReadAllText(_path)
        : File.Exists(_legacyPath) ? File.ReadAllText(_legacyPath)
        : null;

    public void Write(string contents)
    {
        File.WriteAllText(_path, contents);
        File.Delete(_legacyPath);
    }
}
