import vararPlugin from '@varar/vitest'
import { VararResultsReporter } from '@varar/vitest/reporter'
import { defineConfig } from 'vitest/config'

const projectDir = new URL('.', import.meta.url).pathname

export default defineConfig({
  plugins: [vararPlugin({ cwd: projectDir })],
  test: {
    // Inline the var packages so the plugin and runtime are transformed by vite.
    server: { deps: { inline: [/^@varar\//] } },
    reporters: ['default', new VararResultsReporter({ cwd: projectDir })],
  },
})
