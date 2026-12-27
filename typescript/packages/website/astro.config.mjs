// @ts-check

import { fileURLToPath } from 'node:url'
import sitemap from '@astrojs/sitemap'
import starlight from '@astrojs/starlight'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'astro/config'
import starlightLlmsTxt from 'starlight-llms-txt'
import languages from '../../../languages.json' with { type: 'json' }

// The repo root: pages ?raw-import the language-neutral example oaths from
// doc/examples/, which sits above the typescript/ workspace (Vite's default
// fs.allow boundary), so the dev server must be allowed to read it.
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url))

// The non-default language ids (everything but the attribute-less TypeScript
// default), derived from the shared languages.json so the restore script below
// can never drift from the header dropdown.
const nonDefaultLangs = languages.map((l) => l.id).filter((id) => id !== 'ts')

// Re-apply stored choices before first paint (the defaults — TypeScript, Varar
// palette, Atkinson prose, JetBrains code — are attribute-less; only a non-default
// choice needs marking). The palette/font selects are dev-only design tools
// (see src/components/ThemeSelect.astro), so production restores only the
// language and always renders the default appearance.
const restoreLang = `var l=localStorage.getItem('varar-lang');if(${nonDefaultLangs
  .map((id) => `l==='${id}'`)
  .join('||')})d.lang=l;`
const restoreAppearance =
  "var p=localStorage.getItem('varar-palette');if(p==='fjord'||p==='ild'||p==='fjeld')d.palette=p;if(localStorage.getItem('var-font-prose')==='stix')d.fontProse='stix';if(localStorage.getItem('var-font-code')==='atkinson')d.fontCode='atkinson';"

/** @returns {import('astro').AstroIntegration} */
const restorePrefs = () => ({
  name: 'var-restore-prefs',
  hooks: {
    'astro:config:setup': ({ command, injectScript }) => {
      const body = command === 'dev' ? restoreLang + restoreAppearance : restoreLang
      injectScript('head-inline', `try{var d=document.documentElement.dataset;${body}}catch(e){}`)
    },
  },
})

// https://astro.build/config
export default defineConfig({
  site: 'https://varar.dev',
  // The project was renamed var → varar, and "spec" became "oath"; these pages
  // carried the old names in their URL. Keep the published links working.
  redirects: {
    '/tutorials/try-var': '/tutorials/try-varar',
    '/tutorials/first-spec': '/tutorials/first-oath',
    '/explanation/var-overview': '/explanation/varar-overview',
    '/explanation/var-for-cucumber-users': '/explanation/varar-for-cucumber-users',
  },
  integrations: [
    restorePrefs(),
    sitemap(),
    starlight({
      title: 'Varar',
      tableOfContents: true,
      plugins: [
        // Generate /llms.txt (a curated index) and /llms-full.txt (every doc
        // page concatenated as clean Markdown) at build time. Agents are a
        // first-class audience for these docs; this gives them a single URL to
        // fetch the whole corpus instead of scraping rendered HTML.
        starlightLlmsTxt({
          projectName: 'Varar',
          description:
            'Varar turns Markdown documents into executable tests: the prose IS ' +
            'the source of truth. Steps are matched to two role functions — ' +
            'stimulus (arrange/act) and sensor (assert) — never to Given/When/Then ' +
            'keywords. A sensor returns a value and the pure core compares it ' +
            'against what the Markdown says, failing with span-anchored diffs. ' +
            'One language-neutral oath corpus runs across every port (TypeScript, ' +
            'Python, Java, Kotlin, Ruby, Rust, .NET, Go, Dart) via test-framework adapters.',
        }),
      ],
      // Code blocks are black in both themes, so one syntax theme serves both.
      expressiveCode: {
        themes: ['github-dark-high-contrast'],
        useStarlightUiThemeColors: false,
        styleOverrides: {
          borderRadius: '0',
          borderWidth: '0px',
          codeBackground: 'var(--varar-code-bg)',
          frames: {
            shadowColor: 'transparent',
            editorTabBarBackground: 'var(--varar-code-bg)',
            editorActiveTabBackground: 'var(--varar-code-bg)',
            editorActiveTabIndicatorTopColor: 'var(--varar-yellow)',
            editorActiveTabIndicatorBottomColor: 'transparent',
            editorTabBarBorderBottomColor: '#4a5052',
            terminalBackground: 'var(--varar-code-bg)',
            terminalTitlebarBackground: 'var(--varar-code-bg)',
            terminalTitlebarBorderBottomColor: '#4a5052',
          },
        },
      },
      customCss: [
        './src/styles/tailwind.css',
        './src/styles/custom.css',
        './src/styles/themes/fjord.css',
        './src/styles/themes/ild.css',
        './src/styles/themes/fjeld.css',
      ],
      components: {
        ThemeSelect: './src/components/ThemeSelect.astro',
      },
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/varar-dev/varar' }],
      sidebar: [
        {
          label: 'Start here',
          items: ['tutorials/try-varar', 'tutorials/get-started', 'tutorials/first-oath'],
        },
        {
          label: 'How-to guides',
          items: [
            'how-to/tables-and-doc-strings',
            'how-to/run-with-vitest',
            'how-to/run-oaths-at-several-levels',
            'how-to/agent-instructions',
            'how-to/drive-a-feature-with-an-agent',
            'how-to/connect-a-coding-agent',
          ],
        },
        {
          label: 'Reference',
          items: [
            'reference/glossary',
            'reference/examples',
            'reference/configuration',
            'reference/stimuli',
            'reference/sensors',
            'reference/custom-parameters',
            'reference/editor-support',
            'reference/run-results',
            'reference/diagnostics',
            'reference/rename',
            'reference/mcp',
            'reference/example-projects',
          ],
        },
        {
          label: 'Understanding Varar',
          items: [
            'explanation/varar-overview',
            'explanation/oaths',
            'explanation/test-anatomy',
            'explanation/thin-steps',
            'explanation/one-oath-many-levels',
            'explanation/markup-is-yours',
            'explanation/no-theatre',
            'explanation/where-a-team-meets',
            'explanation/varar-for-cucumber-users',
          ],
        },
      ],
      editLink: {
        baseUrl: 'https://github.com/varar-dev/varar/edit/main/typescript/packages/website/',
      },
    }),
  ],

  vite: {
    plugins: [tailwindcss()],
    server: { fs: { allow: [repoRoot] } },
  },
})
