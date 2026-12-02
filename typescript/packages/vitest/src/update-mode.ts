// Whether this run accepts drift: VARAR_UPDATE=1 (or `true`). Read only in the
// main Node process — by the plugin, which inlines the answer into every oath
// module, and by the reporter. The process that runs the oaths may be a sandbox
// that never sees the shell's environment (workerd under
// @cloudflare/vitest-pool-workers, a browser), so it must not read it (#121).
export function updateRequested(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VARAR_UPDATE === '1' || env.VARAR_UPDATE === 'true'
}
