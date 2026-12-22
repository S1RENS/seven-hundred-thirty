// The reading loop: ink lines -> pages, plates, voice choices, glosses.
// Progress is an event log ('c' = continue, n = choice index) replayed on resume.
(function (G) {
  const { Story } = G.inkjs;
  const Store = G.Store, Sound = G.Sound;  // G.FX: plate motion
  const BOOK = G.BOOK;
  const TEST = /[?&]test\b/.test(location.search);
  const VOICES = {
    idea: { name: 'The Idea', gist: 'the plan, and the theory behind it' },
    conscience: { name: 'Conscience', gist: 'what recoils' },
    fever: { name: 'Fever', gist: 'the body: heat, hunger, nerves' },
    pride: { name: 'Pride', gist: 'contempt, for others and for himself' },
  };
  const ROMAN = { I: 'One', II: 'Two', III: 'Three', IV: 'Four', V: 'Five', VI: 'Six', VII: 'Seven' };

  const book = document.getElementById('book');
  const note = document.getElementById('note');
  const soundBtn = document.getElementById('sound');
  let story, queue, page, pageHasText, events, replaying, glossed, platesShown, pendingAmbience;

  // ---------------------------------------------------------------- ink

  function parseTags(tags) {
    const t = {};
    for (const raw of tags || []) { const m = raw.match(/^\s*([\w-]+)\s*(?::\s*(.*?))?\s*$/); if (m) t[m[1]] = m[2] === undefined ? true : m[2]; }
    return t;
  }

  function readChunk() {
    const out = [];
    while (story.canContinue) {
      const text = story.Continue().trim();
      const tags = parseTags(story.currentTags);
      if (text || Object.keys(tags).length) out.push({ text, tags });
    }
    return out;
  }

  // ---------------------------------------------------------------- rendering

  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const esc = (s) => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

  function newPage() {
    page = el('section', 'page');
    book.appendChild(page);
    pageHasText = false;
    return page;
  }

  function appear(node) {
    if (replaying || TEST) return;
    node.classList.add('enter');
    requestAnimationFrame(() => requestAnimationFrame(() => node.classList.remove('enter')));
  }

  function renderPlate(id) {
    const p = BOOK.plates[id];
    document.querySelectorAll('.plate.live').forEach(n => n.classList.remove('live'));
    const fig = el('figure', 'plate live');
    fig.dataset.plate = id;
    const frame = el('div', 'frame');
    if (p && p.present) {
      const img = el('img');
      img.alt = p.caption;
      img.decoding = 'async';
      img.sizes = '(max-width: 980px) 100vw, 980px';
      img.srcset = `img/${p.src}-800.webp 800w, img/${p.src}-1600.webp 1600w`;
      img.src = `img/${p.src}-800.webp`;
      // each plate drifts its own way, slowly; its small motion rides along
      const art = el('div', 'art');
      const n = platesShown++;
      art.style.setProperty('--dx', (n % 2 ? -1 : 1) * (1 + (n % 3)) + '%');
      art.style.setProperty('--dy', (n % 3 ? 1 : -1) * (0.5 + (n % 2)) + '%');
      art.appendChild(img);
      frame.appendChild(art);
      G.FX.attach(art, img, p.fx);
    } else {
      frame.classList.add('placeholder');
      frame.appendChild(el('span', '', 'Plate to come'));
    }
    fig.appendChild(frame);
    if (p) fig.appendChild(el('figcaption', '', esc(p.caption)));
    page.appendChild(fig);
    appear(fig);
  }

  function renderChapter(num) {
    const h = el('header', 'chapter', `<span>Chapter</span><h2>${esc(ROMAN[num] || num)}</h2>`);
    page.appendChild(h);
    page.dataset.chapter = num;
    glossed = new Set();
    appear(h);
  }

  function renderText(line) {
    const v = line.tags.voice;
    let p;
    if (v && VOICES[v]) {
      // consecutive lines of the same voice share one block
      const last = page.lastElementChild;
      if (last && last.classList.contains('voice') && last.dataset.voice === v) { p = el('p', '', esc(line.text)); last.appendChild(p); }
      else {
        const block = el('div', 'voice'); block.dataset.voice = v;
        block.appendChild(el('div', 'voice-name', VOICES[v].name));
        p = el('p', '', esc(line.text)); block.appendChild(p);
        page.appendChild(block); appear(block);
      }
    } else {
      const first = page.querySelector('.chapter') && !page.querySelector('p');  // drop cap
      p = el('p', first ? 'first' : '', esc(line.text));
      page.appendChild(p); appear(p);
    }
    gloss(p);
    pageHasText = true;
  }

  function handleLine(line) {
    const t = line.tags;
    if (t.ambience) { if (replaying) pendingAmbience = t.ambience; else Sound.ambience(t.ambience); }
    if (t.sound === 'bell' && !replaying) Sound.bell();
    if (t.chapter) renderChapter(t.chapter);
    if (t.image) renderPlate(t.image);
    if (t.end) return renderEnd();
    if (line.text) renderText(line);
  }

  // ---------------------------------------------------------------- glosses

  function gloss(p) {
    for (const term of Object.keys(BOOK.glossary)) {
      if (glossed.has(term)) continue;
      const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const i = node.data.indexOf(term);
        if (i < 0) continue;
        const after = node.splitText(i); after.splitText(term.length);
        const b = el('button', 'gloss'); b.type = 'button'; b.dataset.term = term; b.textContent = term;
        after.replaceWith(b);
        glossed.add(term);
        break;
      }
    }
  }

  function showNote(btn) {
    if (note.dataset.term === btn.dataset.term && !note.hidden) return hideNote();
    note.textContent = BOOK.glossary[btn.dataset.term];
    note.dataset.term = btn.dataset.term;
    note.hidden = false;
    if (matchMedia('(min-width: 640px)').matches) {
      const r = btn.getBoundingClientRect(), w = note.offsetWidth;
      note.style.left = Math.max(16, Math.min(innerWidth - w - 16, r.left + r.width / 2 - w / 2)) + 'px';
      note.style.top = (r.bottom + scrollY + 8) + 'px';
    } else { note.style.left = ''; note.style.top = ''; }
  }
  function hideNote() { note.hidden = true; note.dataset.term = ''; }

  // ---------------------------------------------------------------- flow

  function pump() {
    for (;;) {
      if (!queue.length) {
        if (story.canContinue) { queue = readChunk(); continue; }
        if (story.currentChoices.length) return showChoices();
        return;
      }
      const t = queue[0].tags;
      if ((t.page || t.image || t.chapter) && pageHasText) return showContinue();
      if ((t.image || t.chapter) && page.childElementCount) newPage();
      handleLine(queue.shift());
      if (t.end) return;
    }
  }

  function showContinue() {
    if (replaying) return;
    const b = el('button', 'continue', '<span>Continue</span>');
    b.type = 'button';
    b.onclick = () => act('c');
    page.appendChild(b);
    appear(b);
    if (!TEST) b.focus({ preventScroll: true });
  }

  function showChoices() {
    if (replaying) return;
    const box = el('div', 'choices');
    if (!Store.get('seenHint', false)) {
      box.appendChild(el('p', 'hint', 'His mind divides. Choose which voice to follow: the story stays the same, what you hear changes.'));
    }
    story.currentChoices.forEach((c, i) => {
      const v = parseTags(c.tags).voice;
      const cue = c.text.trim();
      const shown = /^[a-z]/.test(cue) ? '… ' + cue : cue;  // a cue taken from mid-sentence
      const b = el('button', 'choice', `<b>${esc(VOICES[v]?.name || '')}</b><i>${esc(shown)}</i>`);
      b.type = 'button'; b.dataset.voice = v || '';
      b.onclick = () => act(i);
      box.appendChild(b);
    });
    page.appendChild(box);
    appear(box);
    if (!TEST) box.querySelector('button').focus({ preventScroll: true });
  }

  // one user action: 'c' (continue) or a choice index
  function act(e) {
    hideNote();
    events.push(e);
    page.querySelectorAll('.continue, .choices').forEach(n => n.remove());
    if (e === 'c') newPage();
    else {
      Store.set('seenHint', true);
      const v = parseTags(story.currentChoices[e].tags).voice;
      document.body.dataset.voice = v || '';
      story.ChooseChoiceIndex(e);
    }
    pump();
    if (!replaying) {
      Store.set('save', { build: BOOK.build, events });
      const target = e === 'c' ? page : ([...page.querySelectorAll('.voice')].pop() || page.lastElementChild);
      if (target && !TEST) target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    }
  }

  function renderEnd() {
    const vs = story.variablesState;
    const counts = Object.keys(VOICES).map(k => [k, vs[k]]);
    const max = Math.max(...counts.map(c => c[1]));
    const top = counts.filter(c => c[1] === max).map(c => c[0]);
    const lead = top.includes(vs.last_voice) ? vs.last_voice : top[0];
    const end = el('section', 'end');
    end.innerHTML = `<p class="fin">End of Chapter One</p>
      ${max > 0 ? `<p class="lead-voice">The voice you followed most: <b>${VOICES[lead].name}</b>, <i>${VOICES[lead].gist}</i>.</p>` : ''}
      <ul class="tally">${counts.map(([k, n]) => `<li data-voice="${k}"><span>${VOICES[k].name}</span><span>${'●'.repeat(n) || '·'}</span></li>`).join('')}</ul>
      <p class="next">Chapter Two: the man in the tavern.</p>
      <p><button type="button" class="again">Read it again, listening differently</button></p>`;
    end.querySelector('.again').onclick = () => { Store.del('save'); location.reload(); };
    book.appendChild(end);
    appear(end);
    Store.set('finished', true);
  }

  // ---------------------------------------------------------------- start

  function start(saved) {
    story = new Story(BOOK.story);
    queue = []; events = []; glossed = new Set(); platesShown = 0;
    book.innerHTML = '';
    newPage();
    if (saved) {
      replaying = true;
      pump();
      for (const e of saved.events) act(e);
      replaying = false;
      if (pendingAmbience) Sound.ambience(pendingAmbience);
      // the replay suppressed the last stop; show it now
      pump();
      const last = book.querySelector('.page:last-of-type');
      if (!TEST) last.scrollIntoView({ block: 'start' });
    } else pump();
  }

  function title() {
    const saved = Store.get('save', null);
    const resumable = saved && saved.build === BOOK.build && saved.events.length;
    const t = el('section', 'title');
    t.innerHTML = `
      <p class="kicker">Fyodor Dostoevsky</p>
      <h1>Seven Hundred<br>and Thirty Steps</h1>
      <p class="sub"><i>Crime and Punishment</i>, Part One, Chapter One</p>
      <p class="tr">in Constance Garnett’s translation, trimmed but never rewritten</p>
      <div class="actions">
        ${resumable ? '<button type="button" class="primary" data-go="resume">Continue reading</button><button type="button" data-go="new">Begin again</button>'
                    : '<button type="button" class="primary" data-go="new">Begin</button>'}
      </div>
      <p class="meta">About ten minutes · best with sound · <button type="button" class="link" data-go="credits">Credits</button></p>`;
    book.appendChild(t);
    t.addEventListener('click', (ev) => {
      const go = ev.target.closest('[data-go]')?.dataset.go;
      if (!go) return;
      if (go === 'credits') return credits(t);
      Sound.unlock();
      soundBtn.hidden = false;
      if (go === 'new') Store.del('save');
      start(go === 'resume' ? saved : null);
    });
    if (!TEST) t.querySelector('.primary').focus();
  }

  function credits(t) {
    if (t.querySelector('.credits')) return;
    const list = Object.values(BOOK.plates).filter(p => p.credit).map(p => `<li>${esc(p.credit)}</li>`).join('');
    t.appendChild(el('div', 'credits', `<p>Text: Fyodor Dostoevsky, <i>Crime and Punishment</i> (1866), translated by Constance Garnett (1914). Public domain; transcription by Standard Ebooks.</p>
      <p>Plates, re-engraved from:</p><ul>${list}</ul><p>Sound is synthesised in the browser.</p>`));
  }

  // ---------------------------------------------------------------- wiring

  function syncSoundBtn() { soundBtn.textContent = Sound.enabled ? 'Sound on' : 'Sound off'; soundBtn.setAttribute('aria-pressed', Sound.enabled); }
  Sound.setEnabled(Store.get('sound', true));
  syncSoundBtn();
  soundBtn.onclick = () => { Sound.setEnabled(!Sound.enabled); Store.set('sound', Sound.enabled); syncSoundBtn(); };

  document.addEventListener('click', (ev) => {
    const g = ev.target.closest('.gloss');
    if (g) return showNote(g);
    if (!ev.target.closest('#note')) hideNote();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.target.closest('input, textarea') || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.key === 'Escape') return hideNote();
    const onButton = document.activeElement && document.activeElement.tagName === 'BUTTON';
    const cont = page && page.querySelector('.continue');
    // a focused button already activates on Space/Enter; only add → and unfocused keys
    if (cont && (ev.key === 'ArrowRight' || (!onButton && (ev.key === ' ' || ev.key === 'Enter')))) { ev.preventDefault(); cont.click(); }
    const n = parseInt(ev.key, 10);
    const opts = page && page.querySelectorAll('.choice');
    if (opts && n >= 1 && n <= opts.length) opts[n - 1].click();
  });

  if (TEST) document.documentElement.classList.add('test');
  title();
  G.Reader = { VOICES, parseTags };
})(globalThis);
