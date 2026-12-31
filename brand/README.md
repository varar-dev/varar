# Brand

`serpent-braid.svg` is the Varar logo, and the only copy anyone edits.

Every other copy is built from it by `typescript/scripts/brand.mjs` and
committed where its consumer needs it:

| Built file | Used by |
|---|---|
| `typescript/packages/website/public/favicon.svg` | the favicon of varar.dev |
| `typescript/packages/vscode/icon.png` | the VS Code extension (Marketplace and Open VSX) |
| `dotnet/icon.png` | every NuGet package |
| `agents/claude/varar/.claude-plugin/icon.png` | the Claude Code plugin |
| `brand/github-avatar.png` | the `varar-dev` organization on GitHub |

GitHub takes an organization's picture by upload only, so that one is the
exception: after a logo change, upload `github-avatar.png` again at
https://github.com/organizations/varar-dev/settings/profile.

npm, PyPI, RubyGems, crates.io, Maven Central, pub.dev and pkg.go.dev show no
icon for a package, so nothing is built for them.

## Change the logo

Replace `serpent-braid.svg` (one `<path>` with a `fill`, in an `<svg>` with a
`viewBox`), then rebuild and commit the result:

    cd typescript && pnpm brand

`make brand` fails, in `make check` and in CI, when a built file no longer
comes from the source.

## Add a place the logo goes

Add a line to `TARGETS` in `typescript/scripts/brand.mjs`, run `pnpm brand`, and
add the file to the table above.
