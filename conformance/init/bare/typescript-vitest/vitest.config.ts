import { defineConfig } from 'vitest/config'

// A project that already runs vitest, before Varar: init must wire this file
// rather than write a new one.
export default defineConfig({
  test: {
    // Inline the Varar packages so the plugin and runtime are transformed by vite.
    server: { deps: { inline: [/^@varar\//] } },
  },
})
