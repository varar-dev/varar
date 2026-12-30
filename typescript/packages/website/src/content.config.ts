import { defineCollection } from 'astro:content'
import { docsLoader, i18nLoader } from '@astrojs/starlight/loaders'
import { docsSchema, i18nSchema } from '@astrojs/starlight/schema'

export const collections = {
  docs: defineCollection({ loader: docsLoader(), schema: docsSchema() }),
  // Starlight reads its UI strings from this collection on every start, and
  // Astro warns when a collection it is asked for is missing or empty — so the
  // collection is declared and `i18n/en.json` holds an empty override set.
  i18n: defineCollection({ loader: i18nLoader(), schema: i18nSchema() }),
}
