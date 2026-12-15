// Christmas Quiz — samostatná stránka ucseslovesa.cz/vanocni-kviz/
// Průběh: start (přezdívka + třída) → otázka → mezikrok (správná odpověď,
// zajímavost, doplňující otázka s nepovinnou odpovědí) → … → výsledek →
// odeslání na backend → veřejný žebříček. Rozdělaný kvíz se pamatuje
// v localStorage, takže obnovení stránky nic nesmaže.
import { QUIZ_ID as BASE_ID, QUESTIONS as ALL_Q, VERBS } from './questions.js?v=8';
// Jazyk nápověd a vlastní žebříček: <html data-ui="pl"> = czasowniki.pl
const UI = document.documentElement.dataset.ui === 'pl' ? 'pl' : 'cs';
const QUIZ_ID = UI === 'pl' ? `${BASE_ID}pl` : BASE_ID;
const QUESTIONS = ALL_Q.map((q) => (UI === 'pl' && q.pl ? { ...q, ...q.pl } : q));

const BACKEND_URL = 'https://nepravidelna-slovesa-production.up.railway.app';
const LETTERS = ['A', 'B', 'C', 'D'];
const KEY_STATE = `quiz:${QUIZ_ID}:state`;
const KEY_CLIENT = `quiz:${QUIZ_ID}:client`;
const KEY_DONE = `quiz:${QUIZ_ID}:done`;
const KEY_PROFILE = `quiz:${QUIZ_ID}:profile`;

const app = document.getElementById('app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const load = (k, d = null) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* soukromý režim */ } };
const track = (name, props) => { try { window.plausible?.(name, props ? { props } : undefined); } catch { /* nevadí */ } };

function clientId() {
  let id = load(KEY_CLIENT);
  if (!id) {
    id = (crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^a-zA-Z0-9_-]/g, '');
    save(KEY_CLIENT, id);
  }
  return id;
}

// ---------- Stav ----------
let st = load(KEY_STATE);
let qStartedAt = 0; // kdy se ukázala aktuální otázka (čas se měří jen na otázkách)

function persist() { save(KEY_STATE, st); }
function reset() { st = null; localStorage.removeItem(KEY_STATE); }
// Jeden tablet pro víc studentů: do žebříčku se počítá první pokus za každé JMÉNO na zařízení.
const nameKey = (n) => String(n || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').slice(0, 30);
function doneMap() { const d = load(KEY_DONE, {}); return d && typeof d.score !== 'number' ? d : {}; }
let resumeOk = false; // rozpracovaný kvíz po znovuotevření: nejdřív se zeptat, kdo hraje

// Vánoční řetěz se světýlky (SVG, roztáhne se na šířku karty)
function garland() {
  const colors = ['#e53935', '#fbc02d', '#1e88e5', '#43a047', '#fb8c00', '#8e24aa'];
  let path = 'M0 8';
  let bulbs = '';
  for (let i = 0; i < 12; i++) {
    const x = i * 60;
    path += ` Q${x + 30} 30 ${x + 60} 8`;
    [15, 30, 45].forEach((d, k) => {
      const bx = x + d;
      const t = d / 60;
      const by = (1 - t) * (1 - t) * 8 + 2 * t * (1 - t) * 30 + t * t * 8;
      const c = colors[(i * 3 + k) % colors.length];
      bulbs += `<rect x="${bx - 2}" y="${by - 1}" width="4" height="4" fill="#5d4037"/><ellipse cx="${bx}" cy="${by + 8}" rx="5" ry="7" fill="${c}"/>`;
    });
  }
  return `<svg viewBox="0 0 720 46" preserveAspectRatio="none" aria-hidden="true"><path d="${path}" fill="none" stroke="#2e7d32" stroke-width="2.5"/>${bulbs}</svg>`;
}

// ---------- Znělka Jingle Bells u správné odpovědi (Web Audio, bez souborů) ----------
const KEY_SOUND = `quiz:${QUIZ_ID}:sound`;
let soundOn = load(KEY_SOUND, true) !== false;
let actx = null;
function bell(ctx, freq, t, dur, vol = 0.22) {
  // Zvonek: základní tón + vyšší alikvoty s rychlým doznivem
  [[1, vol], [2.01, vol * 0.35], [3.02, vol * 0.15]].forEach(([mul, v]) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = mul === 1 ? 'triangle' : 'sine';
    o.frequency.value = freq * mul;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.25);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + dur + 0.3);
  });
}
function sleighBells(ctx, t, len) {
  // Rolničky: krátké vysoké šumové „cinknutí“ na každou osminu
  for (let x = 0; x < len; x += 0.14) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = 5200 + Math.random() * 1800;
    g.gain.setValueAtTime(0.0001, t + x);
    g.gain.exponentialRampToValueAtTime(0.018, t + x + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + x + 0.06);
    o.connect(g).connect(ctx.destination);
    o.start(t + x);
    o.stop(t + x + 0.07);
  }
}
function playJingle() {
  if (!soundOn) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    const E = 659.25, G = 783.99, C = 523.25, D = 587.33;
    const q = 0.16; // délka osminy — svižné tempo
    // „Jingle bells, jingle bells, jingle all the way“
    const tune = [[E, 1], [E, 1], [E, 2], [E, 1], [E, 1], [E, 2], [E, 1], [G, 1], [C, 1.5], [D, 0.5], [E, 3]];
    let t = actx.currentTime + 0.05;
    const start = t;
    tune.forEach(([f, len]) => { bell(actx, f, t, q * len * 0.9); t += q * len; });
    sleighBells(actx, start, t - start);
  } catch { /* bez zvuku */ }
}
// Špatná odpověď: první tóny „Silent Night“ (G A G E, 6/8), klidně a tišeji
function playSilentNight() {
  if (!soundOn) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    const G = 392.0, A = 440.0, E = 329.63;
    const q = 0.2; // délka osminy
    const tune = [[G, 3], [A, 1], [G, 2], [E, 6]];
    let t = actx.currentTime + 0.05;
    tune.forEach(([f, len]) => { bell(actx, f, t, q * len * 0.95, 0.17); t += q * len; });
  } catch { /* bez zvuku */ }
}
function soundBtnLabel() { return soundOn ? '🔊' : '🔇'; }

function fmtTime(sec) {
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return m ? `${m}:${String(s).padStart(2, '0')} min` : `${s} s`;
}

// ---------- Úvod ----------
function renderStart() {
  const shared = Object.keys(doneMap()).length > 0;
  const prof = load(KEY_PROFILE, {});
  app.innerHTML = `
    <section class="card hero">
      <div class="garland">${garland()}</div>
      <div class="santa" aria-hidden="true">🎅</div>
      <p class="bubble"><strong>Ho ho ho!</strong> Ready for my Christmas quiz?</p>
      <h1>Christmas Quiz</h1>
      <p class="lede">15 questions about Christmas around the world: traditions, history, music, food and business.
        After every answer you'll learn something new and get a question to think about.</p>
      <ul class="facts">
        <li>🎯 1 point for each correct answer</li>
        <li>✍️ Each question has an irregular verb to fill in: <b>+0.1 point</b> for each one you write correctly</li>
        <li>⏱️ Time counts only while you answer the questions</li>
        <li>🏆 Your result goes to the leaderboard</li>
      </ul>
      ${shared ? '<p class="note">👥 Sharing this device? No problem: each player types <b>their own name</b>. The first try for each name counts in the leaderboard.</p>' : ''}
      <form id="start-form" class="start-form" autocomplete="off">
        <label>Your name or nickname
          <input id="f-name" maxlength="30" required placeholder="e.g. Tom K." value="" />
        </label>
        <label>Class <span class="opt">(optional)</span>
          <input id="f-cls" maxlength="20" placeholder="e.g. 8.B" value="${esc(prof.cls || '')}" />
        </label>
        <input type="text" id="f-web" name="website" class="hp" tabindex="-1" aria-hidden="true" />
        <p class="small muted">${UI === 'pl' ? 'Imię zobaczą wszyscy w rankingu — wystarczy imię albo pseudonim.' : 'Jméno uvidí všichni v žebříčku — stačí křestní jméno nebo přezdívka.'}</p>
        <button class="btn btn-go" type="submit">Start the quiz 🎄</button>
      </form>
    </section>`;
  document.getElementById('start-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('f-name').value.trim();
    const cls = document.getElementById('f-cls').value.trim();
    if (!name) return;
    save(KEY_PROFILE, { cls });
    const again = !!doneMap()[nameKey(name)];
    st = { name, cls, idx: 0, phase: 'q', answers: [], notes: [], seconds: 0, startedAt: Date.now(), practice: again, hp: document.getElementById('f-web').value };
    resumeOk = true;
    persist();
    track('xmas_quiz_started', { practice: again ? 'yes' : 'no' });
    render();
  });
}

// ---------- Otázka ----------
function progressBar() {
  const pct = Math.round((st.idx / QUESTIONS.length) * 100);
  return `<div class="progress"><span>Question ${st.idx + 1} / ${QUESTIONS.length}</span><span>⭐ ${fmtPts(score())}</span></div>
    <div class="bar"><div class="bar-fill" style="width:${pct}%"></div></div>`;
}
// Otázka s obarvenými nepravidelnými slovesy: [[tvar|infinitiv]] nebo [[tvar|infinitiv|česká nápověda]]
const TOKEN = /\[\[([^|\]]+)\|([^|\]]+)(?:\|([^|\]]+))?(?:\|([^|\]]+))?(?:\|([^\]]+))?\]\]/g;
function vbSpan(form, inf, extra = '') {
  const v = VERBS[inf];
  if (!v) return esc(form);
  return `<span class="vb${extra}" style="--h:${v.h}" title="${v.f}" data-f="${v.f}" tabindex="0" role="button">${esc(form)}</span>`;
}
// Odhalené znění (mezikrok, nebo otázka po kontrole). res = výsledky doplňování ['ok'|'bad'|'shown'].
function qHtml(text, res = null) {
  let k = 0;
  return esc(text).replace(TOKEN, (_, form, inf, cs) => {
    if (!cs || !res) return vbSpan(form, inf);
    const r = res[k++] || 'shown';
    const mark = r === 'ok' ? '<span class="gap-mark ok" aria-label="correct">✓</span>'
      : r === 'bad' ? '<span class="gap-mark bad" aria-label="wrong">✗</span>' : '';
    return vbSpan(form, inf, ` gap-${r}`) + mark;
  });
}
// Otázka s mezerami k doplnění (česká nápověda v závorce)
function qGapHtml(text) {
  let k = 0;
  return esc(text).replace(TOKEN, (_, form, inf, csHint, plHint, gram) => {
    const cs = UI === 'pl' ? (plHint || csHint) : csHint;
    if (!cs) return vbSpan(form, inf);
    const v = VERBS[inf];
    const i = k++;
    return `<span class="gap" style="--h:${v ? v.h : 0}"><span class="gap-box"><input class="gap-in" data-k="${i}" data-ans="${esc(form)}" type="text" inputmode="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="verb ${i + 1}: ${esc(cs)}${gram ? ', ' + esc(gram) : ''}">${gram ? `<small class="gap-form">${esc(gram)}</small>` : ''}</span><span class="gap-hint">(${esc(cs)})</span></span>`;
  });
}
const GAP_NOTE_SHORT = '<p class="gap-note short">✍️ Fill in the verb, then press <b>✓</b>.</p>';
const hasGaps = (q) => /\[\[[^|\]]+\|[^|\]]+\|[^\]]+\]\]/.test(q.q);
const VB_NOTE = '<p class="vb-note">🎨 <span class="vb" style="--h:0">Coloured words</span> are irregular verbs, in the same colours as in the <a href="/" target="_blank" rel="noopener">verb list</a>. Tap one to see its forms.</p>';
const GAP_NOTE = '<p class="gap-note">✍️ First write the <b>irregular verb</b> in English in the right form, then press <b>✓</b>. No idea? Just press ✓ and it fills in by itself. Each correct verb = <b>+0.1 point</b>.</p>';

function verbSummary() {
  const all = Object.values(st.vres || {}).flat();
  if (!all.length) return '';
  const ok = all.filter((r) => r === 'ok').length;
  return `<p class="verb-sum">✍️ Irregular verbs: <strong>${ok} / ${all.length}</strong> written correctly${ok ? ` → <strong>+${fmtPts(ok / 10)}</strong> points` : ''}${ok === all.length ? ' 🌟' : ''}</p>`;
}

function answersScore() { return st.answers.reduce((s, a, i) => s + (a === QUESTIONS[i].answer ? 1 : 0), 0); }
function verbOk() { return Object.values(st.vres || {}).flat().filter((r) => r === 'ok').length; }
// Body = správné odpovědi + 0,1 za každé správně napsané sloveso
function score() { return Math.round((answersScore() + verbOk() / 10) * 10) / 10; }
const fmtPts = (x) => (Number.isInteger(+x) ? String(+x) : (+x).toFixed(1));

function renderQuestion() {
  closeVb();
  const q = QUESTIONS[st.idx];
  st.vres = st.vres || {};
  const gaps = hasGaps(q);
  const checked = !gaps || !!st.vres[st.idx];
  app.innerHTML = `
    ${progressBar()}
    <section class="card qcard">
      <span class="topic">${esc(q.topic)}</span>
      <div class="q-row">
        <h2 class="question">${checked ? qHtml(q.q, st.vres[st.idx]) : qGapHtml(q.q)}</h2>
        ${gaps ? `<button class="check-btn" id="check-verbs" type="button" ${checked ? 'disabled' : ''} title="Check the verb" aria-label="Check the verb">✓<small>${checked ? 'done' : 'check'}</small></button>` : ''}
      </div>
      ${checked ? (st.idx === 0 ? VB_NOTE : '') : (st.idx < 2 ? GAP_NOTE : GAP_NOTE_SHORT)}
      <div class="options${checked ? '' : ' is-locked'}" ${checked ? '' : 'aria-disabled="true"'}>
        ${q.options.map((o, i) => `<button class="opt-btn" type="button" data-l="${LETTERS[i]}" ${checked ? '' : 'tabindex="-1"'}><span class="opt-l">${LETTERS[i]}</span><span>${esc(o)}</span></button>`).join('')}
      </div>
    </section>`;
  // Čas na otázku běží až po kontrole sloves (doplňování se nepočítá).
  qStartedAt = performance.now();
  app.querySelectorAll('.opt-btn').forEach((b) => b.addEventListener('click', () => {
    if (!app.querySelector('.options.is-locked')) answer(b.dataset.l);
  }));
  const ins = [...app.querySelectorAll('.gap-in')];
  ins.forEach((inp, i) => inp.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (ins[i + 1]) ins[i + 1].focus(); else checkVerbs();
  }));
  document.getElementById('check-verbs')?.addEventListener('click', checkVerbs);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

const norm = (x) => x.trim().toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ');
function checkVerbs() {
  if (st.phase !== 'q' || st.vres?.[st.idx]) return;
  const inputs = [...app.querySelectorAll('.gap-in')];
  st.vin = st.vin || {};
  st.vin[st.idx] = inputs.map((inp) => inp.value.trim().slice(0, 40));
  const res = inputs.map((inp) => {
    const v = norm(inp.value);
    if (!v) return 'shown';
    return v === norm(inp.dataset.ans) ? 'ok' : 'bad';
  });
  st.vres = st.vres || {};
  st.vres[st.idx] = res;
  persist();
  track('xmas_quiz_verbs', { ok: res.filter((r) => r === 'ok').length, total: res.length });
  renderQuestion();
  app.querySelector('.q-row')?.classList.add('just-checked');
}

function answer(letter) {
  if (st.phase !== 'q') return;
  st.seconds += Math.max(0, (performance.now() - qStartedAt) / 1000);
  st.answers[st.idx] = letter;
  if (letter === QUESTIONS[st.idx].answer) playJingle(); else playSilentNight();
  st.phase = 'info';
  persist();
  renderInfo(true);
}

// ---------- Mezikrok ----------
function renderInfo(fresh = false) {
  closeVb();
  const q = QUESTIONS[st.idx];
  const mine = st.answers[st.idx];
  const ok = mine === q.answer;
  const right = q.options[LETTERS.indexOf(q.answer)];
  const last = st.idx === QUESTIONS.length - 1;
  app.innerHTML = `
    ${progressBar()}
    <section class="card qcard">
      <span class="topic">${esc(q.topic)}</span>
      <h2 class="question">${qHtml(q.q, st.vres?.[st.idx])}</h2>
      <div class="options is-done">
        ${q.options.map((o, i) => {
          const l = LETTERS[i];
          const cls = l === q.answer ? 'is-right' : l === mine ? 'is-wrong' : '';
          return `<div class="opt-btn ${cls}"><span class="opt-l">${l}</span><span>${esc(o)}</span></div>`;
        }).join('')}
      </div>
    </section>
    <section class="card info ${ok ? 'info-ok' : 'info-bad'} ${fresh ? 'pop' : ''}">
      <p class="verdict">${ok ? '🎉 Correct!' : `❌ Not quite. The answer is <strong>${q.answer} – ${esc(right)}</strong>.`}</p>
      <h3>💡 Did you know?</h3>
      <div class="fact-row${q.image ? ' has-img' : ''}">
        <div class="fact-text">
          <p>${esc(q.fact)}</p>
          <h3>💬 Let's think about it</h3>
          <p class="discuss">${esc(q.discuss)}</p>
        </div>
        ${q.image ? `<figure class="fact-img"><img src="${esc(q.image.src)}" alt="${esc(q.image.alt)}" width="140" loading="lazy" /><figcaption>${esc(q.image.caption)}</figcaption></figure>` : ''}
      </div>
      <label class="note-lbl" for="note">Your answer in English <span class="opt">(optional, 1–2 sentences)</span></label>
      <textarea id="note" rows="3" maxlength="600" placeholder="I think…">${esc(st.notes[st.idx] || '')}</textarea>
      <button class="btn btn-go" id="next" type="button">${last ? 'See my result 🎁' : 'Next question →'}</button>
    </section>`;
  const note = document.getElementById('note');
  note.addEventListener('input', () => { st.notes[st.idx] = note.value; persist(); });
  document.getElementById('next').addEventListener('click', () => {
    st.notes[st.idx] = note.value.trim();
    if (last) { st.phase = 'end'; persist(); finish(); return; }
    st.idx += 1;
    st.phase = 'q';
    persist();
    renderQuestion();
  });
  if (fresh) document.querySelector('.info').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- Výsledek ----------
async function finish() {
  const s = score();
  const a = answersScore();
  const total = QUESTIONS.length;
  const msg = a === total ? 'Perfect! You are definitely on the nice list! 🌟'
    : a >= 12 ? 'Excellent! Santa is impressed. 🦌'
      : a >= 8 ? 'Well done! Not bad at all. 🎁'
        : 'Good try! Now you know lots of new Christmas facts. ☃️';
  app.innerHTML = `
    <section class="card hero result">
      <div class="garland">${garland()}</div>
      <div class="santa" aria-hidden="true">🎅</div>
      <p class="bubble"><strong>Ho ho ho!</strong> ${msg}</p>
      <div class="big-score">${fmtPts(s)} <small>points</small></div>
      <p class="muted">✅ ${a} / ${total} correct answers</p>
      <p class="muted">Time on questions: ${fmtTime(st.seconds)}</p>
      ${verbSummary()}
      <div id="submit-box" class="submit-box"><p class="muted">Saving your result… ⏳</p></div>
      <div class="actions">
        <button class="btn btn-go" id="again" type="button">👤 Next player</button>
        <a class="btn btn-ghost" href="/">Practise irregular verbs →</a>
      </div>
    </section>
    <section class="card" id="board-card"><h2>🏆 Leaderboard</h2><div id="board"><p class="muted">Loading…</p></div></section>`;
  document.getElementById('again').addEventListener('click', () => { reset(); renderStart(); });
  track('xmas_quiz_finished', { score: String(s), practice: st.practice ? 'yes' : 'no' });
  await submit();
}

async function submit() {
  const box = document.getElementById('submit-box');
  if (st.submitted) { showSubmitted(st.submitted); loadBoard(st.submitted.rid); return; }
  try {
    const r = await fetch(`${BACKEND_URL}/quiz/${QUIZ_ID}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: st.name, cls: st.cls, answers: st.answers, notes: st.notes,
        verbs: QUESTIONS.map((_, i) => st.vin?.[i] || []),
        seconds: Math.round(st.seconds), clientId: clientId(), website: st.hp || '',
      }),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const data = await r.json();
    st.submitted = data;
    persist();
    if (data.counted) save(KEY_DONE, { ...doneMap(), [nameKey(st.name)]: { score: data.score, at: Date.now() } });
    showSubmitted(data);
    loadBoard(data.rid);
  } catch (e) {
    box.innerHTML = `<p class="note">We couldn't save your result (no connection?).</p><button class="btn btn-go" id="retry" type="button">Try again</button>`;
    document.getElementById('retry').addEventListener('click', () => { box.innerHTML = '<p class="muted">Saving… ⏳</p>'; submit(); });
    loadBoard(null);
  }
}

function showSubmitted(d) {
  const box = document.getElementById('submit-box');
  if (!box) return;
  box.innerHTML = d.counted
    ? `<p class="rank">You are <strong>#${d.rank || '?'}</strong> of ${d.of || '?'} players 🏆</p>`
    : '<p class="note">Saved as a practice round — only the first try with this name on this device counts in the leaderboard.</p>';
}

// ---------- Žebříček ----------
let boardData = null;
let boardCls = '';
async function loadBoard(myRid) {
  const el = document.getElementById('board');
  if (!el) return;
  try {
    const r = await fetch(`${BACKEND_URL}/quiz/${QUIZ_ID}/leaderboard`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    boardData = await r.json();
  } catch {
    el.innerHTML = '<p class="muted">The leaderboard is not available right now.</p>';
    return;
  }
  drawBoard(myRid ?? st?.submitted?.rid ?? null);
}

function drawBoard(myRid) {
  const el = document.getElementById('board');
  if (!el || !boardData) return;
  const classes = [...new Set(boardData.rows.map((r) => r.cls).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'cs'));
  const rows = boardData.rows.filter((r) => !boardCls || r.cls === boardCls);
  if (!boardData.rows.length) { el.innerHTML = '<p class="muted">Nobody has finished the quiz yet. Be the first! 🎄</p>'; return; }
  const medal = (i) => (i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1 + '.');
  el.innerHTML = `
    ${classes.length > 1 ? `<label class="cls-filter">Class: <select id="cls-sel"><option value="">All classes</option>${classes.map((c) => `<option ${c === boardCls ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>` : ''}
    <div class="table-wrap"><table class="board">
      <thead><tr><th>#</th><th>Name</th><th>Class</th><th>Points</th><th>Time</th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr class="${r.rid && r.rid === myRid ? 'is-me' : ''}">
        <td class="rk">${medal(i)}</td><td>${esc(r.name)}</td><td>${esc(r.cls)}</td>
        <td><strong>${fmtPts(r.score)}</strong></td><td>${fmtTime(r.seconds)}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="small muted">${boardData.total} players · 1 point per answer + 0.1 per correct verb · same points → faster time wins</p>`;
  document.getElementById('cls-sel')?.addEventListener('change', (e) => { boardCls = e.target.value; drawBoard(myRid); });
  el.querySelector('tr.is-me')?.scrollIntoView({ block: 'nearest' });
}

function renderBoardOnly() {
  app.innerHTML = `
    <section class="card" id="board-card"><h2>🏆 Leaderboard</h2><div id="board"><p class="muted">Loading…</p></div>
    <div class="actions"><button class="btn btn-go" id="back" type="button">${st ? 'Back to the quiz' : 'Start the quiz 🎄'}</button></div></section>`;
  document.getElementById('back').addEventListener('click', () => { history.replaceState(null, '', location.pathname); render(); });
  loadBoard(null);
}

// ---------- Router ----------
// Po znovuotevření rozpracovaného kvízu (sdílený tablet): pokračovat, nebo nový hráč?
function renderResume() {
  app.innerHTML = `
    <section class="card hero">
      <div class="santa" aria-hidden="true">🎅</div>
      <h2>Is this <span class="who">${esc(st.name)}</span>?</h2>
      <p class="muted">${esc(st.name)} stopped at question ${st.idx + 1} of ${QUESTIONS.length}.</p>
      <div class="actions resume-actions">
        <button class="btn btn-go" id="resume-yes" type="button">Yes, continue ▶</button>
        <button class="btn btn-ghost" id="resume-no" type="button">👤 No, new player</button>
      </div>
    </section>`;
  document.getElementById('resume-yes').addEventListener('click', () => { resumeOk = true; render(); });
  document.getElementById('resume-no').addEventListener('click', () => { reset(); renderStart(); });
}

function render() {
  if (location.hash === '#leaderboard') return renderBoardOnly();
  if (!st) return renderStart();
  if (!resumeOk && (st.phase === 'q' || st.phase === 'info')) return renderResume();
  if (st.phase === 'q') return renderQuestion();
  if (st.phase === 'info') return renderInfo();
  return finish();
}

// Klepnutí na obarvené sloveso ukáže jeho tři tvary (bublina se drží uvnitř obrazovky)
const vbPop = document.createElement('div');
vbPop.className = 'vb-pop';
vbPop.hidden = true;
document.body.appendChild(vbPop);
let vbOpen = null;
function closeVb() { vbPop.hidden = true; vbOpen?.classList.remove('open'); vbOpen = null; }
function openVb(el) {
  closeVb();
  vbOpen = el;
  el.classList.add('open');
  vbPop.textContent = el.dataset.f;
  vbPop.style.setProperty('--h', el.style.getPropertyValue('--h'));
  vbPop.hidden = false;
  const r = el.getBoundingClientRect();
  const w = vbPop.offsetWidth, h = vbPop.offsetHeight;
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
  const top = r.top - h - 8 < 8 ? r.bottom + 8 : r.top - h - 8;
  vbPop.style.left = `${left + window.scrollX}px`;
  vbPop.style.top = `${top + window.scrollY}px`;
}
document.addEventListener('click', (e) => {
  const vb = e.target.closest('.vb[data-f]');
  if (vb && vb !== vbOpen) openVb(vb); else closeVb();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches?.('.vb[data-f]')) (e.target === vbOpen ? closeVb() : openVb(e.target));
  if (e.key === 'Escape') closeVb();
});
window.addEventListener('scroll', closeVb, { passive: true });

const sndBtn = document.getElementById('sound');
sndBtn.textContent = soundBtnLabel();
sndBtn.setAttribute('aria-pressed', String(soundOn));
sndBtn.addEventListener('click', () => {
  soundOn = !soundOn;
  save(KEY_SOUND, soundOn);
  sndBtn.textContent = soundBtnLabel();
  sndBtn.setAttribute('aria-pressed', String(soundOn));
  if (soundOn) playJingle();
});

document.getElementById('open-board').addEventListener('click', () => {
  history.replaceState(null, '', '#leaderboard');
  renderBoardOnly();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
window.addEventListener('hashchange', render);

// Sníh
(() => {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const layer = document.querySelector('.snow');
  for (let i = 0; i < 28; i++) {
    const f = document.createElement('span');
    f.textContent = Math.random() < 0.3 ? '❄' : '•';
    f.style.left = Math.random() * 100 + '%';
    f.style.animationDuration = 8 + Math.random() * 10 + 's';
    f.style.animationDelay = -Math.random() * 18 + 's';
    f.style.fontSize = 8 + Math.random() * 10 + 'px';
    f.style.opacity = 0.35 + Math.random() * 0.5;
    layer.appendChild(f);
  }
})();

render();
