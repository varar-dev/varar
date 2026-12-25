import vararPlugin from '@varar/vitest'
import { VararResultsReporter } from '@varar/vitest/reporter'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [vararPlugin()],
  test: {
    reporters: ['default', new VararResultsReporter()],
    globals: true,
  },
})
