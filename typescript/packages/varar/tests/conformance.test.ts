import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildWorkspace, canonicalStringify, parse, runConformance } from '@varar/core'
import { describe, expect, test } from 'vitest'
import {
  _customParameterTypes,
  _resetBuilder,
  buildRegistry,
  contextFactory,
} from '../src/registry.ts'

const BUNDLES = resolve(import.meta.dirname, '../../../../conformance/bundles')
const UPDATE = process.env.VARAR_UPDATE_GOLDENS === '1'

// 'doc' <-> BundleArtifacts['doc']; others map name->key directly.
const ARTIFACTS = [
  ['doc', 'doc'],
  ['registry', 'registry'],
  ['plan', 'plan'],
  ['trace', 'trace'],
] as const

// NOTE: these tests share @varar/varar module-scope state, so they must
// run sequentially within this file. Do NOT mark them `test.concurrent`.
// Run with `vitest run` (one-shot), NOT watch mode: bundles are loaded via
// dynamic import(), which is cached, so a watch re-run would re-clear the
// builder without re-registering steps and compare against an empty registry.
for (const name of readdirSync(BUNDLES, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort()) {
  const dir = resolve(BUNDLES, name)
  describe(`conformance: ${name}`, () => {
    test('artifacts match goldens', async () => {
      _resetBuilder()
      for (const f of readdirSync(dir)
        .filter((f) => f.endsWith('.steps.ts'))
        .sort()) {
        await import(pathToFileURL(resolve(dir, f)).href)
      }
      const registry = buildRegistry()
      const contexts = contextFactory()
      // A bundle is one oath (example.md) plus, for a bundle that exercises
      // reference blocks (ADR 0016), the other oaths it links to — every other
      // `.md` in the bundle directory. They are parsed under their bare file
      // names, so `./shared.md` resolves the same way in every port.
      const oathFiles = readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .sort()
      const docs = oathFiles.map((f) => parse(f, readFileSync(resolve(dir, f), 'utf8')))
      const doc = docs.find((d) => d.path === 'example.md')
      if (!doc) throw new Error(`Bundle "${name}" has no example.md`)
      // A bundle may set the level of a configurable diagnostic, as
      // varar.config.json's `diagnostics` does: `diagnostics.json`.
      const levelsFile = resolve(dir, 'diagnostics.json')
      const levels = existsSync(levelsFile) ? JSON.parse(readFileSync(levelsFile, 'utf8')) : {}
      const artifacts = await runConformance(
        doc,
        registry,
        contexts,
        _customParameterTypes(),
        buildWorkspace(docs),
        levels,
      )

      const goldenDir = resolve(dir, 'golden')
      if (UPDATE && !existsSync(goldenDir)) mkdirSync(goldenDir, { recursive: true })
      if (!UPDATE && !existsSync(goldenDir)) {
        throw new Error(
          `Missing goldens for bundle "${name}" — generate with VARAR_UPDATE_GOLDENS=1: ${goldenDir}`,
        )
      }
      for (const [fileName, key] of ARTIFACTS) {
        const json = canonicalStringify(artifacts[key])
        const file = resolve(goldenDir, `${fileName}.json`)
        if (UPDATE) {
          writeFileSync(file, json)
        } else {
          expect(json, `${name}/${fileName}.json`).toBe(readFileSync(file, 'utf8'))
        }
      }
    })
  })
}
