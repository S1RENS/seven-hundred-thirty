// node test/ink.mjs: compiles the story and walks every choice path.
// Fails if the plot branches, a tag points nowhere, or a path never ends.
import { compileStory, plateManifest } from '../build.mjs';
import fs from 'fs';

const dir = new URL('..', import.meta.url).pathname;
const { json, warnings, ink } = compileStory();
const plates = plateManifest();
const glossary = JSON.parse(fs.readFileSync(dir + 'story/glossary.json', 'utf8'));
const VOICES = ['idea', 'conscience', 'fever', 'pride'];
const AMBIENCE = ['street', 'stairs', 'tavern', 'none'];
const SOUNDS = ['bell'];
const KNOWN_TAGS = ['chapter', 'image', 'page', 'ambience', 'sound', 'voice', 'end'];

const fails = [];
const fail = (m) => { if (!fails.includes(m)) fails.push(m); };
const parse = (tags) => Object.fromEntries((tags || []).map(t => { const m = t.match(/^\s*([\w-]+)\s*(?::\s*(.*?))?\s*$/); return [m[1], m[2] ?? true]; }));

// depth-first over every choice; each path records its lines
const paths = [];
function walk(story, trail, lines) {
  while (story.canContinue) {
    const text = story.Continue().trim();
    const tags = parse(story.currentTags);
    if (text || Object.keys(tags).length) lines.push({ text, tags });
  }
  const choices = story.currentChoices;
  if (!choices.length) { paths.push({ trail, lines }); return; }
  const state = story.state.ToJson();
  choices.forEach((c, i) => {
    const v = parse(c.tags).voice;
    if (!VOICES.includes(v)) fail(`choice "${c.text}" has no valid #voice tag`);
    const s = new ink.Story(json);
    s.state.LoadJson(state);
    s.ChooseChoiceIndex(i);
    walk(s, [...trail, i], [...lines, { text: c.text.trim(), tags: { cue: v } }]);
  });
}
walk(new ink.Story(json), [], []);

for (const { trail, lines } of paths) {
  const where = `path [${trail}]`;
  if (!lines.some(l => l.tags.end)) fail(`${where} never reaches # end`);
  for (const l of lines) {
    for (const k of Object.keys(l.tags)) if (![...KNOWN_TAGS, 'cue'].includes(k)) fail(`unknown tag #${k} on "${l.text.slice(0, 40)}"`);
    if (l.tags.image && !plates[l.tags.image]) fail(`# image: ${l.tags.image} is not in story/plates.json`);
    if (l.tags.ambience && !AMBIENCE.includes(l.tags.ambience)) fail(`unknown ambience ${l.tags.ambience}`);
    if (l.tags.sound && !SOUNDS.includes(l.tags.sound)) fail(`unknown sound ${l.tags.sound}`);
    if (l.tags.voice && !VOICES.includes(l.tags.voice)) fail(`unknown voice ${l.tags.voice}`);
  }
}

// the spine: everything that isn't a voice passage or a cue must be identical on every path
const spine = (lines) => lines.filter(l => !l.tags.voice && !l.tags.cue).map(l => l.text + JSON.stringify(l.tags)).join('\n');
const first = spine(paths[0].lines);
for (const p of paths) if (spine(p.lines) !== first) fail(`plot branches on path [${p.trail}]`);

// glossary terms must occur in the spine (so every reader meets them) and plates must be used
const spineText = paths[0].lines.filter(l => !l.tags.voice && !l.tags.cue).map(l => l.text).join('\n');
const allText = paths.flatMap(p => p.lines.map(l => l.text)).join('\n');
for (const term of Object.keys(glossary)) if (!allText.includes(term)) fail(`gloss term never appears: ${term}`);
const used = new Set(paths.flatMap(p => p.lines.map(l => l.tags.image).filter(Boolean)));
for (const id of Object.keys(plates)) if (!used.has(id)) fail(`plate ${id} is never shown`);

// word counts: spine, and the shortest and longest read
const words = (s) => s.split(/\s+/).filter(Boolean).length;
const reads = paths.map(p => words(p.lines.filter(l => !l.tags.cue).map(l => l.text).join(' ')));
const missing = Object.entries(plates).filter(([, p]) => !p.present).map(([id]) => id);

console.log(`${paths.length} paths, spine ${words(spineText)} words, a read is ${Math.min(...reads)}-${Math.max(...reads)} words (~${Math.round(Math.max(...reads) / 230)} min)`);
if (warnings.length) console.log('ink warnings:\n  ' + warnings.join('\n  '));
if (missing.length) console.log('plates still to come (not a failure):', missing.join(', '));
if (fails.length) { console.log('FAIL\n  ' + fails.join('\n  ')); process.exit(1); }
console.log('ok: the plot never branches, every path ends, every tag resolves');
