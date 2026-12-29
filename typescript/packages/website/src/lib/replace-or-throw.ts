// `source` with its first `from` replaced by `to`. The examples the tutorial
// editors rewrite are real files: when one changes so that `from` is gone, the
// build fails here instead of the editor quietly showing the unedited example.
// `owner` names the component, for the error.
export function replaceOrThrow(owner: string, source: string, from: string, to: string): string {
  if (!source.includes(from)) {
    throw new Error(`${owner}: the example no longer contains "${from}".`)
  }
  return source.replace(from, to)
}
