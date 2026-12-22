// node build.mjs  ->  docs/index.html (+ docs/img/), served by GitHub Pages from /docs.
// Everything but the plates is inlined, so docs/index.html also works from file://.
import fs from 'fs';
import crypto from 'crypto';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const dir = new URL('.', import.meta.url).pathname;
const r = (f) => fs.readFileSync(dir + f, 'utf8');
const WIDTHS = [800, 1600];

export function compileStory() {
  const ink = require(dir + 'vendor/ink-full.js');
  const files = {};
  for (const f of fs.readdirSync(dir + 'story')) if (f.endsWith('.ink')) files[f] = r('story/' + f);
  const opts = new ink.CompilerOptions('main.ink', [], false, null, new ink.JsonFileHandler(files));
  const c = new ink.Compiler(files['main.ink'], opts);
  const story = c.Compile();
  if (!story || c.errors.length) throw new Error('ink compile failed:\n' + c.errors.join('\n'));
  return { json: story.ToJson(), warnings: c.warnings, ink };
}

// plate id -> manifest entry; `present` is false until the treated image exists
export function plateManifest() {
  const plates = JSON.parse(r('story/plates.json'));
  for (const p of Object.values(plates))
    p.present = WIDTHS.every(w => fs.existsSync(`${dir}assets/web/${p.src}-${w}.webp`));
  return plates;
}

function build() {
  const { json, warnings } = compileStory();
  const plates = plateManifest();
  const glossary = JSON.parse(r('story/glossary.json'));
  const hash = crypto.createHash('sha256').update(json).digest('hex').slice(0, 12);

  fs.mkdirSync(dir + 'docs/img', { recursive: true });
  for (const f of fs.readdirSync(dir + 'docs/img')) fs.unlinkSync(dir + 'docs/img/' + f);
  for (const p of Object.values(plates)) if (p.present)
    for (const src of [p.src, ...(p.fx || []).filter(f => f.type === 'loop').map(f => f.src)])
      for (const w of WIDTHS) {
        const from = `${dir}assets/web/${src}-${w}.webp`;
        if (!fs.existsSync(from)) throw new Error(`missing ${from}: run tools/treat.py`);
        fs.copyFileSync(from, `${dir}docs/img/${src}-${w}.webp`);
      }
  fs.writeFileSync(dir + 'docs/.nojekyll', '');

  const data = `window.BOOK = ${JSON.stringify({ story: json, plates, glossary, build: hash })};`;
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Seven Hundred and Thirty Steps</title>
<meta name="description" content="Crime and Punishment, Part One, illustrated: Dostoevsky's own words, trimmed, with the voices in Raskolnikov's head to choose between.">
<meta name="theme-color" content="#ebe3d3">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400;0,500;0,600;1,400;1,500&display=swap">
<style>
${r('src/style.css')}
</style>
</head>
<body>
<main id="book" aria-live="polite"></main>
<div id="note" role="tooltip" hidden></div>
<button id="sound" type="button" hidden></button>
<script>${data}</script>
<script>
${r('vendor/ink.js')}
</script>
<script>
${r('src/store.js')}
</script>
<script>
${r('src/sound.js')}
</script>
<script>
${r('src/fx.js')}
</script>
<script>
${r('src/reader.js')}
</script>
</body>
</html>
`;
  fs.writeFileSync(dir + 'docs/index.html', html);
  const missing = Object.entries(plates).filter(([, p]) => !p.present).map(([id]) => id);
  console.log(`built docs/index.html ${(html.length / 1024).toFixed(0)}KB, story ${hash}`);
  if (missing.length) console.log('plates still to come:', missing.join(', '));
  if (warnings.length) console.log('ink warnings:\n' + warnings.join('\n'));
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) build();
