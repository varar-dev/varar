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
// Pages with `draft: true` document a feature that is not released, and are
// left out of a production build. A sidebar entry for a page that is not there
// fails the build, so these show only under `astro dev`. When the release
// removes `draft: true` from a page, list its slug in the sidebar directly.
/** @param {string[]} slugs */
const unreleased = (...slugs) => (process.argv.includes('dev') ? slugs : [])

export default defineConfig({
  site: 'https://varar.dev',
  // Addresses that READMEs of released packages still link to.
  redirects: {
    '/tutorials/get-started': '/how-to/add-varar-to-your-project/',
  },
  integrations: [
    restorePrefs(),
    // The old docs stay reachable while the new ones are written, but unlisted.
    sitemap({ filter: (page) => !page.includes('/old/') }),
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
          exclude: ['old/**'],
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
          items: ['tutorials/try-varar', 'tutorials/first-steps'],
        },
        {
          label: 'Guides',
          items: [
            'how-to/add-varar-to-your-project',
            'how-to/connect-a-coding-agent',
            'how-to/build-a-feature-oath-first',
            'how-to/change-an-oath-without-code',
            ...unreleased('how-to/accept-a-mismatch', 'how-to/compare-images'),
          ],
        },
        {
          label: 'Reference',
          items: [
            'reference/examples',
            'reference/steps',
            ...unreleased('reference/images'),
            'reference/configuration',
            'reference/editor-support',
            'reference/glossary',
          ],
        },
        {
          label: 'Why Varar',
          items: ['explanation/why-varar', 'explanation/how-varar-works'],
        },
        // Temporary: the previous site, kept while the new pages are written by hand.
        { label: 'Old docs', collapsed: true, items: [{ autogenerate: { directory: 'old' } }] },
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
