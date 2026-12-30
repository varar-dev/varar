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
| `build.py` | Source. Every glyph is defined here, letters and digits as skeletons; writes both font files |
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

## How a glyph is defined

A letter or digit is a skeleton: a few lines, each a list of points, and how each
line ends. `build.py` works the outline out from that.

```python
glyph('M', stave(X), stave(455), line((X, H), (257, 330), (455, H), ends='ii'))
```

`ends` has one letter for each end of the line. Points in between are sharp bends.

| End | Meaning |
|---|---|
| `f` | Free (the default). The stroke flares and is cut level, or plumb if the stroke is shallow |
| `p` | Plain: no flare. For an end that another stroke hides, or that meets its twin in a point |
| `i` | Into: the point is the flared end of another line. The stroke's edge runs exactly into that end's corner |
| `e` | Elbow: a bar that leaves the end of a stave, as in E and L. Their outer edges meet in one corner |

`stave(x)` is an upright line from baseline to cap height. `ring(...)` and
`diamond(...)` are closed lines, for bowls. A bar along cap height or the baseline
sits at `BARTOP` or `BARBOT`, so that its flared ends touch the line.

What a skeleton cannot say is written as plain shapes: `clip=` keeps a line inside
a shape (the crossbar of A), and the accents, Ø and 9 are made from finished glyphs.
Punctuation is not built from skeletons.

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
