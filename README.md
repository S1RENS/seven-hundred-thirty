# Seven Hundred and Thirty Steps

An illustrated, interactive edition of *Crime and Punishment*, Part One. The text is Constance Garnett's translation, trimmed but never rewritten. The plot never branches; the choices are which of Raskolnikov's inner voices to listen to.

## Build and test

    node build.mjs              # story/*.ink + src/* -> docs/index.html (+ docs/img/)
    node test/ink.mjs           # walks every choice path: plot never branches, every tag resolves
    node test/fidelity.mjs      # every sentence is word for word from Garnett
    node test/browser.mjs       # headless Chromium reads, screenshots to test/shots/
    node test/browser.mjs 390 844

Open `docs/index.html` directly, or serve `docs/` (GitHub Pages serves it from `main`, `/docs`). No npm install: inkjs 2.4.0 is vendored in `vendor/`.

## Story

- `story/main.ink`: variables and the end. `story/ch1.ink`: Chapter I. The tag vocabulary is documented at the top of `main.ink`.
- `story/plates.json`: plate id -> image, caption (Garnett's words), credit, and optional `fx`: small motion drawn by `src/fx.js` (`glow` a lamp's flicker, `loop` an engraved heat or water loop from `tools/treat.py`), positioned in fractions of the treated image.
- `story/glossary.json`: tap notes for period words; the first use per chapter is marked.
- `text/garnett.txt`: the source text by chapter, extracted from the Standard Ebooks edition.

## Images

    uv venv --python 3.13 .venv && uv pip install --python .venv/bin/python pillow numpy
    .venv/bin/python tools/treat.py            # the chosen look (etching) -> assets/web/<name>-{800,1600}.webp
    .venv/bin/python tools/treat.py --all      # every look + m0.html comparison page

An image whose look has a `motion` table (heat, water) also gets `<name>-motion-<w>.webp`: an animated loop engraved frame by frame, laid over the plate by a `loop` fx.

Sources go in `assets/raw/`. The whole look is `tools/look.toml`. Every source gets a line in `assets/CREDITS.md`; AI fill-ins keep their prompt in `assets/prompts/`.
