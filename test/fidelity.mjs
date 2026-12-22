// node test/fidelity.mjs: every sentence the reader sees must be Garnett's,
// word for word, from the right chapter. Trimming is allowed; rewriting is not.
import { compileStory } from '../build.mjs';
import fs from 'fs';

const dir = new URL('..', import.meta.url).pathname;
const { json, ink } = compileStory();

// Garnett by chapter (text/garnett.txt is extracted from the Standard Ebooks edition)
const chapters = {};
let cur = null;
for (const line of fs.readFileSync(dir + 'text/garnett.txt', 'utf8').split('\n')) {
  const m = line.match(/^## (.+)$/);
  if (m) { cur = m[1]; chapters[cur] = ''; } else if (cur) chapters[cur] += line + ' ';
}
const CHAPTER_IDS = { I: 'chapter-1-1', II: 'chapter-1-2', III: 'chapter-1-3', IV: 'chapter-1-4', V: 'chapter-1-5', VI: 'chapter-1-6', VII: 'chapter-1-7' };

// compare on words alone: quotes, dashes and ellipses are where dialogue was cut
const norm = (s) => s.replace(/[“”‘’"]/g, (c) => (c === '’' || c === '‘' ? "'" : ' ')).replace(/[—…⸺]/g, ' ').replace(/\s+/g, ' ').trim();
const sentences = (s) => s.split(/(?<=[.!?…])[”’"]?\s+(?=[“"A-Z‘])|—(?=[“A-Z])/).map(norm).filter(x => x.replace(/[^\w]/g, '').length > 2);

const parse = (tags) => Object.fromEntries((tags || []).map(t => { const m = t.match(/^\s*([\w-]+)\s*(?::\s*(.*?))?\s*$/); return [m[1], m[2] ?? true]; }));
const seen = new Map();  // text -> chapter
function walk(story, chapter) {
  while (story.canContinue) {
    const text = story.Continue().trim();
    const tags = parse(story.currentTags);
    if (tags.chapter) chapter = tags.chapter;
    if (text && !tags.end) seen.set(text, chapter);
  }
  const state = story.state.ToJson();
  story.currentChoices.forEach((c, i) => {
    seen.set(c.text.trim(), chapter);
    const s = new ink.Story(json); s.state.LoadJson(state); s.ChooseChoiceIndex(i); walk(s, chapter);
  });
}
walk(new ink.Story(json), null);

const bad = [];
let checked = 0;
for (const [text, chapter] of seen) {
  const source = norm(chapters[CHAPTER_IDS[chapter]] || '');
  if (!source) { bad.push(`no source chapter for: ${text.slice(0, 60)}`); continue; }
  for (const s of sentences(text)) { checked++; if (!source.includes(s)) bad.push(`[${chapter}] not in Garnett: "${s}"`); }
}
if (bad.length) { console.log('FAIL\n  ' + bad.join('\n  ')); process.exit(1); }
console.log(`ok: ${checked} sentences, all word for word from Garnett`);
