// Samostatné interaktivní kvízy (první: vánoční kvíz na ucseslovesa.cz/vanocni-kviz/).
// Studenti kvíz dělají kdykoli, výsledky se ukládají do Firestore `quizResults`
// a skládají veřejný žebříček (jen přezdívka, třída, body, čas). Odpovědi na
// doplňující otázky vidí jen admin.
//
// Do žebříčku se počítá jen PRVNÍ pokus daného jména z daného zařízení (clientId z
// localStorage; jeden tablet může sdílet víc studentů) — po každé otázce se ukáže správná odpověď, takže další pokus
// už není férový. Další pokusy se uloží jako cvičné (counted: false).
//
// Endpointy:
//   POST /quiz/:quizId/submit        veřejné  { name, cls, answers[], verbs[][], notes[], seconds, clientId }
//   GET  /quiz/:quizId/leaderboard   veřejné
//   GET  /admin/quiz/:quizId         admin    všechny pokusy vč. odpovědí
//   POST /admin/quiz/result/:id      admin    { hidden } — skrýt nevhodnou přezdívku z žebříčku

// Klíč správných odpovědí — skóre počítá server, ne prohlížeč.
// verbs = správné tvary doplňovaných sloves po otázkách; každé správně = +0,1 bodu.
const XMAS_VERBS = [["gave"], ["came"], ["made"], ["began"], ["sold"], ["became"], ["eat"], ["give", "spend"], ["sends", "stands"], ["come"], ["find"], ["mean"], ["fighting"], ["brings"], ["fall"]];
const QUIZZES = {
  xmas2026: { key: 'BACBDBACCBBCACA', verbs: XMAS_VERBS, title: 'Christmas Quiz 2026' },
  xmas2026pl: { key: 'BACBDBACCBBCACA', verbs: XMAS_VERBS, title: 'Christmas Quiz 2026 (PL, czasowniki.pl)' },
};
const normVerb = (x) => String(x ?? '').trim().toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').slice(0, 40);

const nameKey = (n) => String(n || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').slice(0, 30);
const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const clipNote = (v, n) => String(v ?? '').replace(/\r/g, '').trim().slice(0, n);

export function registerQuizRoutes(app, { db, requireAdmin }) {
  const results = db.collection('quizResults');

  // Ruční doplnění bodů za slovesa (rid → počet správných sloves) pro pokusy, které
  // slovesa na server neposlaly (starší verze kvízu). Idempotentní, běží při startu.
  const MANUAL_VERB_OK = { u92gdw49: 6, '96ficvsq': 14 }; // Richard +0,6, Lidka +1,4 (2026-12-09)
  (async () => {
    for (const [rid, n] of Object.entries(MANUAL_VERB_OK)) {
      try {
        const snap = await results.where('rid', '==', rid).limit(1).get();
        if (snap.empty) continue;
        const ref = snap.docs[0].ref;
        const d = snap.docs[0].data();
        const base = d.answersScore ?? d.score;
        const score = Math.round((base + n / 10) * 10) / 10;
        if (d.verbOk === n && d.score === score) continue;
        await ref.update({ answersScore: base, verbOk: n, verbTotal: 17, score, verbManual: true });
        boardCache.delete(d.quizId);
        console.log(`Quiz: ruční body za slovesa ${rid} → ${score}`);
      } catch (e) { console.error('Quiz manual verb fix failed:', rid, e.message); }
    }
  })();

  // Školy chodí často z jedné IP (celá třída za NATem) → štědrý limit.
  const hits = new Map();
  const allow = (ip) => {
    const now = Date.now();
    const recent = (hits.get(ip) || []).filter((t) => now - t < 3600000);
    if (recent.length >= 120) { hits.set(ip, recent); return false; }
    recent.push(now); hits.set(ip, recent);
    if (hits.size > 5000) hits.clear();
    return true;
  };

  // Krátká cache žebříčku, ať třída, která dokončí naráz, nezatíží Firestore.
  const boardCache = new Map(); // quizId → { at, data }
  async function leaderboard(quizId) {
    const c = boardCache.get(quizId);
    if (c && Date.now() - c.at < 20000) return c.data;
    const snap = await results.where('quizId', '==', quizId).where('counted', '==', true).limit(3000).get();
    const rows = snap.docs.map((d) => d.data()).filter((r) => !r.hidden)
      .map((r) => ({ name: r.name, cls: r.cls || '', score: r.score, total: r.total, answersScore: r.answersScore ?? r.score, verbOk: r.verbOk ?? null, seconds: r.seconds, at: r.createdAt, rid: r.rid }));
    rows.sort((a, b) => b.score - a.score || a.seconds - b.seconds || a.at - b.at);
    const data = { total: rows.length, rows: rows.slice(0, 300) };
    boardCache.set(quizId, { at: Date.now(), data });
    return data;
  }

  app.post('/quiz/:quizId/submit', async (req, res) => {
    const quiz = QUIZZES[req.params.quizId];
    if (!quiz) return res.status(404).json({ error: 'unknown_quiz' });
    const b = req.body || {};
    if (b.website) return res.json({ ok: true }); // honeypot
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    if (!allow(ip)) return res.status(429).json({ error: 'rate_limited' });

    const name = clip(b.name, 30);
    const cls = clip(b.cls, 20);
    const clientId = clip(b.clientId, 40).replace(/[^a-zA-Z0-9_-]/g, '');
    const answers = Array.isArray(b.answers) ? b.answers.slice(0, quiz.key.length).map((a) => clip(a, 1).toUpperCase()) : [];
    if (!name || clientId.length < 8 || answers.length !== quiz.key.length) return res.status(400).json({ error: 'missing_fields' });
    const notes = Array.isArray(b.notes) ? b.notes.slice(0, quiz.key.length).map((n) => clipNote(n, 600)) : [];
    const seconds = Math.max(1, Math.min(24 * 3600, Math.round(Number(b.seconds) || 0)));
    const answersScore = answers.reduce((s, a, i) => s + (a === quiz.key[i] ? 1 : 0), 0);
    // Slovesa: [["gave"], ["came"], …] — co student napsal ('' = nevyplnil, doplnilo se samo).
    const vk = quiz.verbs || [];
    const verbs = vk.map((row, i) => row.map((_, j) => normVerb(Array.isArray(b.verbs?.[i]) ? b.verbs[i][j] : '')));
    const verbOk = vk.reduce((s, row, i) => s + row.filter((f, j) => verbs[i][j] === f).length, 0);
    const verbTotal = vk.reduce((s, row) => s + row.length, 0);
    const score = Math.round((answersScore + verbOk / 10) * 10) / 10;
    const rid = Math.random().toString(36).slice(2, 10);
    const doc = {
      quizId: req.params.quizId, name, cls, clientId, answers, verbs, notes, score, answersScore, verbOk, verbTotal,
      total: quiz.key.length, seconds, createdAt: Date.now(), rid, hidden: false,
    };
    try {
      // První pokus ze zařízení → pevné id; když už existuje, uloží se jako cvičný.
      let counted = true;
      try {
        // Sdílený tablet: první pokus za každé jméno na zařízení. Starší záznam (id bez
        // jména, do 2026-12-15) se stejným jménem = už hrál.
        const old = await results.doc(`${doc.quizId}_${clientId}`).get();
        if (old.exists && nameKey(old.data().name) === nameKey(name)) throw Object.assign(new Error('already exists'), { code: 6 });
        await results.doc(`${doc.quizId}_${clientId}_${nameKey(name) || 'x'}`).create({ ...doc, counted: true });
      } catch (e) {
        if (e.code !== 6 && !/already exists/i.test(e.message || '')) throw e;
        counted = false;
        await results.add({ ...doc, counted: false });
      }
      boardCache.delete(doc.quizId);
      let rank = null;
      let of = null;
      if (counted) {
        const board = await leaderboard(doc.quizId);
        const i = board.rows.findIndex((r) => r.rid === rid);
        rank = i >= 0 ? i + 1 : null;
        of = board.total;
      }
      res.json({ ok: true, score, answersScore, verbOk, verbTotal, total: doc.total, counted, rank, of, rid });
    } catch (e) {
      console.error('Quiz submit failed:', e);
      res.status(500).json({ error: 'failed' });
    }
  });

  app.get('/quiz/:quizId/leaderboard', async (req, res) => {
    if (!QUIZZES[req.params.quizId]) return res.status(404).json({ error: 'unknown_quiz' });
    try {
      res.set('Cache-Control', 'public, max-age=15');
      res.json(await leaderboard(req.params.quizId));
    } catch (e) {
      console.error('Quiz leaderboard failed:', e);
      res.status(500).json({ error: 'failed' });
    }
  });

  // ---------- Admin ----------
  app.get('/admin/quiz/:quizId', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    try {
      const snap = await results.where('quizId', '==', req.params.quizId).limit(5000).get();
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.createdAt - a.createdAt);
      res.json({ results: list, key: QUIZZES[req.params.quizId]?.key || null });
    } catch (e) {
      console.error('Admin quiz failed:', e);
      res.status(500).json({ error: 'failed', detail: e.message });
    }
  });

  app.post('/admin/quiz/result/:id', async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    try {
      const ref = results.doc(req.params.id);
      const d = await ref.get();
      if (!d.exists) return res.status(404).json({ error: 'not_found' });
      await ref.update({ hidden: !!req.body?.hidden });
      boardCache.delete(d.data().quizId);
      res.json({ ok: true });
    } catch (e) {
      console.error('Admin quiz hide failed:', e);
      res.status(500).json({ error: 'failed' });
    }
  });
}
