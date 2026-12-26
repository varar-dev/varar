import vararPlugin from '@varar/vitest'
import { VararResultsReporter } from '@varar/vitest/reporter'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Reads varar.config.json and drives vitest's include/exclude from its globs,
  // then transforms each oath into a test per example.
  plugins: [vararPlugin()],
  test: {
    // Records .varar/<oath>.json run results and the varar.lock drift
    // baseline. `VARAR_UPDATE=1 vitest run` accepts drift and re-records it.
    reporters: ['default', new VararResultsReporter()],
  },
})
