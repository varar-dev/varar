// The file globs to scan for step definitions, from config.steps.
//
// Most ports' entries are file globs already. The JVM ports' are not: there an
// entry is a fully-qualified class name (`varar.DeepThoughtSteps`) or a package
// wildcard (`varar.*`, star-import semantics — the package's own classes, not
// its sub-packages), because that is how the JVM loads them. The language
// server reads source, not classes, so each JVM entry becomes the source files
// that conventionally hold it: `<package path>/<Class or *>.{java,kt}` under a
// Maven/Gradle source root (`src/<set>/java` or `src/<set>/kotlin`), in the
// project or a module one directory down.
//
// An entry is read as a JVM one only when it can't be a sensible file glob:
// dot-separated lowercase package segments, ending in `*` or a capitalised
// class name. A file name's extension is lowercase, so `steps.ts` stays a glob.
const JVM_ENTRY = /^[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)*\.(?:\*|[A-Z][\w$]*)$/

const SOURCE_ROOTS = '{,*/}src/*/{java,kotlin}'

export function stepFileGlobs(entries: ReadonlyArray<string>): ReadonlyArray<string> {
  return entries.flatMap((entry) => {
    if (!JVM_ENTRY.test(entry)) return [entry]
    const path = entry.replaceAll('.', '/')
    // One glob per extension, so the server can still tell a glob's language
    // from its extension (var/stepGlobs, snippet language selection).
    return [`${SOURCE_ROOTS}/${path}.java`, `${SOURCE_ROOTS}/${path}.kt`]
  })
}
