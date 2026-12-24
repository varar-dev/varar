# Varar Stave

A display font for Varar headings and branding. One weight (Bold), all caps.
The strokes flare like chisel cuts and the bowls are pointed, after the way
runes were carved. The letters themselves are Latin.

The website sets its headings and site title in it. `build.py` also writes the copy the site
serves, `typescript/packages/website/public/fonts/VararStave-Bold.woff2`.

| File | What it is |
|---|---|
| `VararStave-Bold.woff2` | Web font |
| `VararStave-Bold.ttf` | Desktop font |
| `build.py` | Source. Every glyph is defined here; writes both font files |
| `specimen.html` | Type tester and character set. Open it in a browser |
| `specimen.py`, `specimen.template.html` | Generate `specimen.html` |

## Build

```sh
cd font
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python build.py && python specimen.py
```

The generated files are committed. An unchanged source rebuilds to identical
bytes, so a diff in them means a glyph changed.

The main settings are at the top of `build.py`: `WAIST` is the stroke thickness,
`FLARE` the thickness at a free end. Set them equal for no flare.

## Use

```css
@font-face {
  font-family: "Varar Stave";
  src: url("/fonts/VararStave-Bold.woff2") format("woff2");
  font-weight: 700;
  font-display: swap;
}
```

Use it at about 24 px and up, not for body text.

## Limits

- Covers A–Z (lowercase keys give capitals), ÆØÅ, ÄÖÜÉ, digits and basic
  punctuation. Anything else, such as square brackets, underscore or `=`, falls
  back to the body font. Inline code in headings uses the code font anyway.
- `C` is an open wedge and can read as `<` at small sizes.
- Punctuation has no flares yet.
