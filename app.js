// ============================================================
// Irregular Verbs App — guided lesson + browse/flashcards/quiz
// ============================================================

import * as cloud from './cloud.js';

// ---- i18n -------------------------------------------------------------------
// Jazyk UI se čte z <html lang="…">. Česká verze je zdroj pravdy — texty žijí
// přímo v TEXTS níže. Jazyková mutace dodá window.LANG_PACK (script tag PŘED
// app.js), který může přepsat libovolný klíč z TEXTS i překlady dat. Postup
// přidání jazyka: docs/i18n.md.
const LANG = document.documentElement.lang || 'cs';
// TTS hlas pro zadání v mateřském jazyce (anglická slovesa mají vlastní výběr hlasu).
const PROMPT_VOICE = (window.LANG_PACK && window.LANG_PACK.voice) || 'cs-CZ';

// Jazyková mutace může přeložit i data z verbs.json (překlady sloves, patterny
// a pravidla skupin, názvy sekcí). Mutuje se in-place hned po fetch(), takže
// zbytek aplikace čte pořád stejná pole (v.cs pak nese překlad daného jazyka).
function localizeData(data) {
  const pack = window.LANG_PACK;
  if (!pack || !pack.data) return;
  const d = pack.data;
  data.sections.forEach((sec) => {
    if (d.sections && d.sections[sec.id]) sec.title = d.sections[sec.id];
    sec.subsections.forEach((sub) => {
      const g = d.groups && d.groups[sub.id];
      if (g) {
        if (g.pattern) sub.pattern = g.pattern;
        if (g.rule) sub.rule = g.rule;
        if (g.title) sub.title = g.title;
      }
      sub.verbs.forEach((v) => {
        if (d.verbs && d.verbs[v.inf]) v.cs = d.verbs[v.inf];
      });
    });
  });
}

// ---- In-app webview (FB/IG/etc.) handling ----------------------------------
// Google's signInWithPopup is blocked in embedded webviews ("disallowed_useragent").
// The early <head> script in index.html sets html.is-inapp-webview + window.__inAppWebview.
// Here we wire up the banner UI and intercept login clicks to steer users to a real browser.
function isInAppWebview() { return !!window.__inAppWebview; }
function showWebviewBanner(opts) {
  opts = opts || {};
  const banner = document.getElementById('webview-banner');
  if (!banner) return;
  const dismissed = sessionStorage.getItem('webview-banner-dismissed') === '1';
  // Forced shows (e.g. after clicking login) ignore the per-session dismiss.
  if (dismissed && !opts.force) return;
  banner.hidden = false;
  banner.scrollIntoView({ behavior: 'smooth', block: 'start' });
  try {
    if (typeof window.plausible === 'function') {
      window.plausible('webview_banner_shown', { props: { app: window.__inAppWebviewName || 'unknown', forced: !!opts.force } });
    }
  } catch (_) {}
}
function handleLoginInWebview(source) {
  if (!isInAppWebview()) return false;
  try {
    if (typeof window.plausible === 'function') {
      window.plausible('webview_login_blocked', { props: { app: window.__inAppWebviewName || 'unknown', source: source || 'unknown' } });
    }
  } catch (_) {}
  showWebviewBanner({ force: true });
  return true; // signal "we handled it; do not call signIn()"
}
// One-time wiring of banner buttons + initial event.
(function initWebviewBanner() {
  if (typeof document === 'undefined') return;
  function setup() {
    if (!isInAppWebview()) return;
    const banner = document.getElementById('webview-banner');
    if (!banner) return;
    // Label which app we're in.
    const appName = window.__inAppWebviewName || 'facebook';
    const labelMap = { facebook: 'Facebooku', instagram: 'Instagramu', messenger: 'Messengeru', tiktok: 'TikToku', linkedin: 'LinkedInu', twitter: 'X/Twitteru', other: 'aplikace třetí strany' };
    // Jazyková mutace může názvy aplikací přepsat (TEXTS/t() tady ještě nejsou k dispozici).
    if (window.LANG_PACK && window.LANG_PACK.texts && window.LANG_PACK.texts.wv_app_labels) {
      Object.assign(labelMap, window.LANG_PACK.texts.wv_app_labels);
    }
    const labelEl = document.getElementById('webview-banner-app');
    if (labelEl) labelEl.textContent = labelMap[appName] || labelMap.other;
    // Android: offer "Open in Chrome" via intent URL.
    const isAndroid = /Android/i.test(navigator.userAgent);
    const openBtn = document.getElementById('webview-banner-open');
    if (openBtn && isAndroid) {
      openBtn.hidden = false;
      openBtn.addEventListener('click', () => {
        const url = location.href.replace(/^https?:\/\//, '');
        const intent = 'intent://' + url + '#Intent;scheme=https;package=com.android.chrome;end';
        try { if (typeof window.plausible === 'function') window.plausible('webview_open_external_clicked', { props: { app: appName, target: 'chrome_intent' } }); } catch(_){}
        window.location.href = intent;
      });
    }
    const copyBtn = document.getElementById('webview-banner-copy');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(location.href);
          copyBtn.textContent = t('wv_copied');
          setTimeout(() => { copyBtn.textContent = t('wv_copy'); }, 2200);
          try { if (typeof window.plausible === 'function') window.plausible('webview_copy_link_clicked', { props: { app: appName } }); } catch(_){}
        } catch (_) {
          // Fallback: select location bar text not possible; just tell user.
          copyBtn.textContent = t('wv_copy_fail');
          setTimeout(() => { copyBtn.textContent = t('wv_copy'); }, 2200);
        }
      });
    }
    const closeBtn = document.getElementById('webview-banner-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        banner.hidden = true;
        sessionStorage.setItem('webview-banner-dismissed', '1');
      });
    }
    // Show on load (passive — respects dismiss).
    showWebviewBanner({ force: false });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setup);
  } else {
    setup();
  }
})();

// Subsections free without premium. Premium unlocks all 106 verbs across all groups.
const FREE_SUB_BASE = ['1.1.0', '1.2.1', '1.2.5'];
const FREE_SUB_IDS = new Set(FREE_SUB_BASE); // kept for backwards-compat; new code uses getFreeSubIds()

// ----- Streak rewards (Phase B in product spec) -----
// Each milestone offers the user a CHOICE of 3 curated groups (or wildcard at day 30).
// Picked groups are added to state.streakRewards.unlockedSubIds permanently,
// even if the streak later breaks. Cap = 4 milestones × 1 group + 3 base = 7 free groups max.
// Trophies — visual "medal cabinet" on the streak pill. Derived from
// maxStreakReached (never lost, even if streak breaks). The first threshold
// matches the first STREAK_MILESTONES entry by design.
const STREAK_TROPHIES = [
  { days: 3,   icon: '🔥', labelKey: 'trophy_3' },
  { days: 7,   icon: '⭐', labelKey: 'trophy_7' },
  { days: 14,  icon: '💎', labelKey: 'trophy_14' },
  { days: 30,  icon: '👑', labelKey: 'trophy_30' },
  { days: 100, icon: '🏆', labelKey: 'trophy_100' },
  { days: 365, icon: '🐉', labelKey: 'trophy_365' },
];
function earnedTrophies(maxStreak) {
  return STREAK_TROPHIES.filter((t) => maxStreak >= t.days);
}

const STREAK_MILESTONES = [
  {
    days: 3,
    options: ['3.0.0', '2.1.1', '1.2.10'],  // kvantita / krása / kuriozita
  },
  {
    days: 7,
    options: ['2.1.3', '1.2.3', '2.4.0'],   // prestiž / klasika / anomálie
  },
  {
    days: 14,
    options: ['2.3.2', '2.2.4', '1.2.6'],   // 8 sl. / 7 sl. / 6 sl.
  },
  {
    days: 30,
    options: null,                          // wildcard — uživatel si vybere z čehokoli zbývajícího
  },
];
function milestoneFor(days) {
  return STREAK_MILESTONES.find((m) => m.days === days);
}
function loadStreakRewards() {
  try {
    const raw = JSON.parse(localStorage.getItem('streakRewards') || '{}');
    return {
      unlockedSubIds: Array.isArray(raw.unlockedSubIds) ? raw.unlockedSubIds : [],
      claimedMilestones: Array.isArray(raw.claimedMilestones) ? raw.claimedMilestones : [],
      pendingMilestones: Array.isArray(raw.pendingMilestones) ? raw.pendingMilestones : [],
      maxStreakReached: typeof raw.maxStreakReached === 'number' ? raw.maxStreakReached : 0,
    };
  } catch {
    return { unlockedSubIds: [], claimedMilestones: [], pendingMilestones: [], maxStreakReached: 0 };
  }
}
function saveStreakRewards() {
  try { localStorage.setItem('streakRewards', JSON.stringify(state.streakRewards)); } catch {}
}
function getFreeSubIds() {
  return new Set([...FREE_SUB_BASE, ...(state.streakRewards?.unlockedSubIds || [])]);
}
// Cheap inline check used in many render paths; respects streak rewards.
function isFreeSub(subId) {
  return FREE_SUB_BASE.includes(subId)
    || (state.streakRewards?.unlockedSubIds || []).includes(subId);
}

// Stripe / backend config — backend URL set after Railway deploy
const BACKEND_URL = 'https://nepravidelna-slovesa-production.up.railway.app'; // backend stays on Railway
const STRIPE_PRICES = {
  lifetime: { id: 'price_1TYOTrK1GA1fPMpODCB8e5uA', mode: 'payment' },      // 449 Kč one-time (live)
  yearly:   { id: 'price_1TYOVlK1GA1fPMpOONV6P92W', mode: 'subscription' }, // 249 Kč/year (live)
  monthly:  { id: 'price_1TYOX3K1GA1fPMpO7yLM6x8i', mode: 'subscription' }, // 49 Kč/mo (live)
};
// Jazyková mutace může dodat vlastní Stripe ceny v lokální měně (docs/i18n.md).
if (window.LANG_PACK && window.LANG_PACK.stripePrices) {
  Object.assign(STRIPE_PRICES, window.LANG_PACK.stripePrices);
}

// Effective premium check. Stripe payers: premium=true with no expiry → always active.
// Promo redemptions (teacher codes etc.) may set premiumExpiresAt — once past, the
// flag flips to false offline too, without waiting for the next Firestore sync.
function isPremiumActive() {
  if (localStorage.getItem('premium') !== 'true') return false;
  const exp = Number(localStorage.getItem('premiumExpiresAt')) || 0;
  if (!exp) return true; // no expiry = lifetime / stripe
  return exp > Date.now();
}

const state = {
  data: null,
  dialect: localStorage.getItem('dialect') || 'BrE',
  theme: resolveTheme(),
  style: localStorage.getItem('style') || 'pro', // 'pro' | 'student' | 'hantec'
  currentView: 'lesson',
  lesson: null, // lesson state when active
  // test: null = volný kvíz; jinak zadání z odkazu #/test/<kód> (viz dtDecode)
  quiz: { pool: [], idx: 0, score: 0, total: 0, type: 'mixed', selectedSections: new Set(), review: [], test: null, rng: null },
  progress: JSON.parse(localStorage.getItem('progress') || '{}'), // { inf: {status, lastSeen, attempts} }
  premium: isPremiumActive(),
  cloudMergedUid: null, // uid účtu, jehož data z cloudu už jsou sloučená (viz startCheckout)
  // Streak-based group unlocks. Picked at milestones 3/7/14/30; permanent.
  streakRewards: loadStreakRewards(),
  // When true, the three correct forms are read aloud after the student submits
  // their answer in Stage 2 (askStage2Verb). Toggled by a small 🔊/🔇 button in
  // the top-right corner of the question card; preference persists.
  audioAfterAnswer: localStorage.getItem('audioAfterAnswer') === 'true',
  // Short UI confirmation/wrong/streak cues. Defaults ON — set to 'false' in
  // localStorage to mute. Independent of audioAfterAnswer (which reads the
  // three verb forms aloud). May get its own toggle later if needed.
  soundEffects: localStorage.getItem('soundEffects') !== 'false',
};

// ============================================================
// Text presets: "pro" (default) vs "student" (slangy)
// ============================================================

// Feedback phrase pools — t() picks randomly when value is an array.
// {name} → user's first name (Google account); lines with {name} are
// skipped when no user is signed in.
const POS_PRO = [
  'Ty bys mohl učit Babiše planety! 🪐',
  'Approved bez připomínek! ✅',
  'Tohle mělo skvělý drive. 🚀',
  'Čistej win-win. 🤝',
  'Tenhle task máš splněnej na 110 %. 📈',
  'Doručeno v termínu a v top kvalitě. 📦',
  'Tady někdo aspiroval na povýšení. 💼',
  'KPI splněny pro dnešek. 📊',
  'As per my previous email... tohle bylo bez chyby! 📩',
  'Skvěle odřízený projekt. 🦾',
  'Kdo neskáče, není {name}, HOP HOP HOP! ⚽️',
  'V příštím mailu zahraničním kolegům už neuděláš chybu. 👋',
  'Dovolená v zahraničí se začíná vyplácet. ✈️',
  'HR oddělení tleská. 👏',
  'Rodilí mluvčí na callu nebudou chápat. 🎧',
  'Lepší investice do sebe než do kryptoměn. 🪙',
  'Tohle sloveso prošlo auditem bez ztráty kytičky. 🕵️‍♂️',
  'Skoro tak dobrý pocit, jako když v pátek padne čtrnáctá hodina. 🍻',
  'Tohle bych podepsal i bez čtení. ✍️',
  'Deadline? Splněno s předstihem. ⏰',
  'Tvůj LinkedIn právě zesílil o level. 💼',
  'Board meeting by tě nechal mluvit první. 🎤',
  'Synergie mezi mozkem a klávesnicí na 100 %. ⚙️',
  'Tohle si dám do best practices. 📘',
];
const NEG_PRO = [
  'Jde ti to, jak Babišovi vyjmenovávání planet. 🪐',
  'Tenhle draft ještě potřebuje revizi. 📝',
  'Chybička v matrixu. Pojďme na re-work. 🔄',
  'Tady nám to trochu uletělo z rozpočtu. 📉',
  'Zamítnuto finančním ředitelem. Zkus to znovu a lépe. 🏦',
  'Někde se nám zasekl workflow. 🚧',
  'Tohle na prezentaci před boardem radši nedávej. 🤫',
  'Asi špatný signál na callu. Zkusíme to znovu? 📞',
  'Tenhle task neprošel přes QA (kontrolu kvality). 🛠️',
  'Chce to ještě jeden lok kafe. ☕',
  'Mozek už přepnul do offline režimu? 🧠💤',
  'Tohle byl vyloženě překlep z únavy. 🥱',
  'Kofeinový deficit se projevil. 📉☕',
  'Prsty byly rychlejší než myšlenka. 🏎️',
  'Nevadí, po celém dni v práci máš právo na jeden fail. 🤝',
  'Tohle bych do follow-up mailu raději nedával. 📧',
  'Malé zaškobrtnutí, velký learning. 📚',
  'Tohle sloveso ti hodilo meeting do kalendáře bez zeptání. 📅',
  'Restartuj, refreshni, pošli znovu. 🔁',
  'Na tohle si ještě naplánujme one-on-one. 🗓️',
  'Prezentace se zasekla na tomhle slajdu. 🖥️',
];
const POS_STUDENT = [
  'Ty bys mohl učit Babiše planety! 🪐',
  'Clean! ✨',
  'Pure skill! 🧠',
  'Flexíš solidně! 💪',
  'Certified pro. 🤝',
  'Ona tam ta slovesa prostě padají. 🔥',
  'Ez pz lemon squeezy. 🍋',
  'Big brain energy! ⚡',
  'Trefa do černýho. 🎯',
  'No cap, tohle bylo perfektní. 🙌',
  'Slay! 💅',
  'Kdo neskáče, není {name}, HOP HOP HOP! ⚽️',
  'Tohle je jednička s hvězdičkou. ⭐',
  'Učebnice se ti klaní. 📖',
  'Tahle odpověď by prošla i u nejpřísnější angličtinářky. ✅',
  'W odpověď. 🏆',
  'Tady šlo zaváhání na mute. 🔇',
  'Tohle jde rovnou do highlights. 📸',
  'Aura +1000. ✨',
  'Tohle si můžeš dát na story. 📲',
];
const STREAK_PRO = [
  'Tohle je na povýšení ještě před kvartálním hodnocením! 📈',
  'Ty ten test drtíš jako senior manažer. 👑',
  'S takovou ti za chvíli dají na starosti celou zahraniční pobočku. 🌍',
  'Employee of the month! 🏆',
  'Tenhle výkon chci vidět ve tvém týdenním reportu. 📑',
  'Drtíš to jako prezentaci před investory. 💸',
  'Tvůj profesní růst právě nabral raketové tempo. 🚀',
  'S takovou slovní zásobou můžeš na příštím mezinárodním callu rovnou diktovat podmínky. 🗣️',
];
const STREAK_STUDENT = [
  'Tak to je streak jako býk! 🐂',
  'Ty seš mašina! 🚂',
  'Ty jedeš. Zastavte jej někdo! ☄️',
  'God mode aktivován. 👑',
  'Ty ten algoritmus úplně ničíš. 💥',
  'Unstoppable! 🌪️',
  'Čistá práce, tleskám ve stoje. 👏',
  'Irregular verbs masterclass. 🎓',
  'Rodilí mluvčí ti právě závidí. 🇬🇧',
  'Shakespearovi ukápla slza štěstí. 🥲',
  'Tvoje angličtinářka is proud of you. 👩‍🏫',
  'Tohle sloveso se ti podvolilo. 😎',
  'Už i tvůj telefon uznává tvou dominanci. 📱',
  'S takovou můžeš jít rovnou do Hollywoodu. 🎬',
  'Moje databáze přímo přede blahem. 🤖',
];
const NEG_STUDENT = [
  'Jde ti to, jak Babišovi vyjmenovávání planet. 🪐',
  'Auuu, tak tohle docela bolelo. 💀',
  'Tohle sloveso tě totálně vyoutovalo. ❌',
  'Trochu missclick, ne? 🎯',
  'Tady ti ujel vlak i s gramatikou. 🚂💨',
  'Nekecej, že tomuhle tvaru věříš. 🤨',
  'Tohle neprošlo ani u tvojí lavice. 🎒',
  'Tvoje angličtinářka právě ucítila podivné chvění v síle. 👵⚡',
  'Tohle sloveso si tě dalo k snídani. 🥣',
  'Wasted. 🎮',
  'Tohle nebyl úplně pro-move. 📉',
  'Chyba v kódu, restartuj prsty. ⌨️',
  'Tady ti spadlo FPS na nulu. 📉',
  'Laglo se ti to, zkus to znova. 🌐',
  'Tohle sloveso tě zaspamovalo chybou. 👾',
  'Skill issue. Ale dá se to natrénovat! 🛠️',
  'Tenhle tvar dostal instantní ban. 🚫',
  'Mission failed, we\'ll get \'em next time. 🎖️',
  'Nope. 🛑',
  'Bruh... fakt? 💀',
  'Těsně vedle, jako tvůj odhad na testu. 📉',
  'Zkus to vymyslet znovu a lépe. 🧠',
  'Tudy ne, kámo. 🚷',
  'Fake news. 📰',
  'Eeeej, vedle. 🥶',
  'Skoro! Jen jeden tvar ti utekl. 🏃',
  'Tahák v penále by ti teď nepomohl. ✏️',
  'Tohle si ještě zopakujeme, žádný stres. 📚',
  'Aura −1000. 📉',
  'To se stává i nejlepším. Znova! 🔁',
  'Malý zádrhel, zkusíme to znovu. 🔁',
];
const POS_HANTEC = [
  'Ty bys Babiša naučil aj planety! 🪐',
  'Betelný! 👌',
  'Seš borec jak hrom. 💪',
  'Zgómls to jak nic. 🧠',
  'Tak tomu říkám fachman. 🛠️',
  'Hokna odvedená na jedničku. ✅',
  'Na štatlu by ti tleskali. 👏',
  'Betelně to sype, jen tak dál. 🔥',
  'Šalina jede a ty taky. 🚋',
  'Angličtinu gómeš jak málokdo. 🎓',
  'Kdo neskáče, není {name}, HOP HOP HOP! ⚽️',
  'Petrov by zazvonil na tvoju počest. 🔔',
  'To byla čurina, co? Máš to za jedna. 😎',
  'Tak tohle bylo betelně odmáknuté! 🔥',
  'Jak když Zbrojovka dá gól v poslední minutě! ⚽',
  'Tak tohle je hokna jak má bět. 🛠️',
  'Z tebe bude na štatlu frajer. 😎',
  'Šichta odvedená jak hrom. 💪',
  'To by aji Mendel s hráškama uznal. 🌱',
];
const NEG_HANTEC = [
  'Jde ti to, jak Babišovi vyjmenovávání planet. 🪐',
  'Hmm, tohle negómu. Zkus to ešče raz. 🤔',
  'Tos trochu zvoral, kámo. Nevadí. 😅',
  'Ujela ti šalina. Počkej na další a jeď znova. 🚋',
  'Klídek, aji největší borci se sekajou. 🤝',
  'To bylo vedle jak ta jedle u Prygla. 🌲',
  'Švihls to moc hrr. Zkus to v klidu. 🐢',
  'Tady to drhlo jak stará šalina do kopca. 📉',
  'Tohle sloveso na tebe vyzrálo. Oplať mu to. 👾',
  'Tos to trochu zmrvil, ale dobrý. 😅',
  'To je vedle jak šalina do Bystrcu. 🚋',
  'Tady se ti zasekla palica. 🧠',
  'Ešče jednó a pořádně, kámo. 🔁',
  'Tohle sloveso tě vyklopilo jak Prygl v bouřce. 🌊',
  'Nic to, aji Kometa občas prohraje. 🏒',
  'Zmrvené jak čurina na Cejlu. 🙈',
];
// ---- Sezónní hlášky: začátek školního roku (25. 8. – 30. 9.) --------------
// Přimíchávají se do poolu správných odpovědí a 1. října zmizí samy, bez
// nasazování. Datum bere z hodin zařízení — u vtipné hlášky to nevadí.
const SKOLNI_ROK_PRO = [
  'Nový školní rok, nová KPI. 📈',
  'Q1 školního roku právě odstartoval. 🗓️',
  'Onboarding do nového ročníku zvládnut bez připomínek. 🎒',
  'Zatímco ostatní hledají rozvrh, ty plníš cíle. 🎯',
  'Letní kapacity naběhly zpátky na 100 %. 🔋',
];
const SKOLNI_ROK_STUDENT = [
  'Škola sotva začala a ty už makáš. Respekt. 🎒',
  'Zatímco ostatní řeší rozvrh, ty řešíš slovesa. 📚',
  'První písemka tě nezaskočí. 😎',
  'Prázdniny ti mozek nerozpustily. 🧠',
  'Nový sešit, nový flow. ✍️',
  'Září a ty už frčíš. Učitel bude koukat. 👀',
];
const SKOLNI_ROK_HANTEC = [
  'Škola načatá a ty už makáš. Betelné. 🎒',
  'Zatímco druzí hledajú třídu, ty gómeš slovesa. 📚',
  'Prázdniny ti palicu nerozpustily. 🧠',
];

// Do poolu série jen malý výběr. Ten pool má sám o sobě jen pár hlášek, takže
// celá sezónní pětice by ho zaplavila a školní hlášky by se pořád opakovaly.
const SKOLNI_ROK_STREAK_PRO = SKOLNI_ROK_PRO.slice(0, 2);
const SKOLNI_ROK_STREAK_STUDENT = SKOLNI_ROK_STUDENT.slice(0, 2);
const SKOLNI_ROK_STREAK_HANTEC = SKOLNI_ROK_HANTEC.slice(0, 1);

// ---- Sezónní hlášky: Vánoce (viz isXmasSeason) ---------------------------
const VANOCE_PRO = [
  'Bring – brought – brought. Ježíšek by na tebe byl hrdý. 🎁',
  'Výkon nad plán. Letošní prémie: cukroví. 🍪',
  'Q4 uzavřeno s přehledem. Hezké svátky! 🎄',
  'Tohle si zaslouží místo pod stromečkem. 🎁',
  'Give – gave – given. Dáváš to s grácií. ✨',
];
const VANOCE_STUDENT = [
  'Ježíšek to vidí. A je spokojenej. 🎅',
  'Tohle je lepší než rozbalovat dárky. 🎁',
  'Sing – sang – sung. A ty to zpíváš bez chyby. 🎶',
  'Cukroví sis právě zasloužil/a. 🍪',
  'Vánoční mód: zapnutý. Chyby: vypnutý. 🎄',
  'Sobi by tě vzali do týmu. 🦌',
];
const VANOCE_HANTEC = [
  'Ježíšek z tebe má radost jak blázen. Betelné. 🎅',
  'Tohle je lepší jak svařák na Zelňáku. 🍷',
  'Cukrovíčko sis vysloužil, kámo. 🍪',
  'Pod stromeček s tebó! 🎄',
  'Sobi by tě brali do šaliny. 🦌',
];
const VANOCE_STREAK_PRO = VANOCE_PRO.slice(0, 2);
const VANOCE_STREAK_STUDENT = VANOCE_STUDENT.slice(0, 2);
const VANOCE_STREAK_HANTEC = VANOCE_HANTEC.slice(0, 1);

function isSchoolStartSeason() {
  const d = new Date();
  const m = d.getMonth() + 1; // 1–12
  const day = d.getDate();
  return (m === 8 && day >= 25) || m === 9;
}

// ---- Vánoce: od 1. adventní neděle do Tří králů (6. 1.) ---------------------
// Zapne vánoční vzhled (třída html.xmas), hlášky, sníh i vánoční písemku a
// 7. ledna všechno samo zmizí. Náhled mimo sezónu: ?xmas=1 (vypnout ?xmas=0,
// zpět na automatiku ?xmas=auto) — volba se pamatuje v localStorage.
function firstAdventSunday(year) {
  const xmas = new Date(year, 11, 25);
  const fourth = new Date(year, 11, 25 - (xmas.getDay() || 7)); // neděle před 25. 12.
  return new Date(year, 11, fourth.getDate() - 21);
}
const XMAS_EARLY_START = { 2026: new Date(2026, 10, 16) };
function isXmasSeason() {
  try {
    const forced = localStorage.getItem('xmasPreview');
    if (forced === '1') return true;
    if (forced === '0') return false;
  } catch (_) {}
  const d = new Date();
  if (d.getMonth() === 0) return d.getDate() <= 6;
  const y = d.getFullYear();
  // Rok 2026 začínáme dřív než o 1. adventní neděli (od 16. 11.).
  const start = XMAS_EARLY_START[y] ? Math.min(XMAS_EARLY_START[y], firstAdventSunday(y)) : firstAdventSunday(y);
  return d >= start;
}
(function applyXmasPreviewParam() {
  const m = /[?&]xmas=(1|0|auto)\b/.exec(location.search);
  if (!m) return;
  try {
    if (m[1] === 'auto') localStorage.removeItem('xmasPreview');
    else localStorage.setItem('xmasPreview', m[1]);
  } catch (_) {}
})();
window.isXmasSeason = isXmasSeason; // lang/pl.js si z ní bere vánoční hlášky

// Vánoce: Santa občas vykoukne zpoza horní hrany kartičky při procvičování.
// Jen zřídka (ať neruší) a nejdřív po pár kartičkách; při omezeném pohybu nikdy.
// Náhled kdykoli: localStorage.santaTest = '1' → vykoukne u každé kartičky.
let santaLastAt = 0;
let santaCards = 0;
// force: vánoční online test — Santa chodí i mimo sezónu a o něco častěji.
function maybeSantaPeek(container, { force = false } = {}) {
  if (!container || !(force || isXmasSeason())) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  let test = false;
  try { test = localStorage.getItem('santaTest') === '1'; } catch (_) {}
  santaCards += 1;
  if (!test) {
    if (force) {
      if (santaCards < 2 || Date.now() - santaLastAt < 20000 || Math.random() > 0.35) return;
    } else if (santaCards < 3 || Date.now() - santaLastAt < 45000 || Math.random() > 0.18) return;
  }
  santaLastAt = Date.now();
  container.querySelectorAll('.xmas-santa, .xmas-santa-bubble').forEach((el) => el.remove());
  const rnd = (min, max) => min + Math.random() * (max - min);
  const delay = `${rnd(0.6, 2).toFixed(2)}s`;
  // Kde vykoukne: zpoza horní hrany (kdekoli po šířce), nebo zboku (v různé výšce).
  const side = ['top', 'top', 'left', 'right'][Math.floor(Math.random() * 4)];
  const tilt = Math.random() < 0.5 ? 1 : -1;
  const s = document.createElement('span');
  s.className = `xmas-santa from-${side}`;
  s.textContent = '🎅';
  s.setAttribute('aria-hidden', 'true');
  s.style.animationDelay = delay;
  s.style.setProperty('--tilt', tilt);
  const pos = side === 'top' ? rnd(4, 84) : rnd(10, 68);
  if (side === 'top') s.style.left = `${pos}%`;
  else s.style.top = `${pos}%`;
  s.addEventListener('animationend', () => s.remove());
  container.prepend(s);
  // Někdy k tomu bublina s hláškou.
  let line = '';
  if (Math.random() < 0.45) {
    const lines = ['Ho ho ho!', 'Ho ho ho! 🎄', 'Ho ho ho!', 'Merry Christmas!', 'Have you been good this year?',
      'I see you practising! 👀', 'Keep going! 🎁', 'Nice list? Nice job!', 'Santa came, saw… and went! 🦌',
      'I brought you some verbs! 🎁', 'Ho ho ho — go, went, gone! 🛷'];
    line = lines[Math.floor(Math.random() * lines.length)];
    const b = document.createElement('span');
    b.className = `xmas-santa-bubble from-${side}`;
    b.textContent = line;
    b.setAttribute('aria-hidden', 'true');
    b.style.animationDelay = delay;
    if (side === 'top') {
      if (pos > 50) b.style.right = `calc(${100 - pos}% - 30px)`;
      else b.style.left = `calc(${pos}% + 10px)`;
    } else {
      b.style.top = `calc(${pos}% - 46px)`;
    }
    b.addEventListener('animationend', () => b.remove());
    container.append(b);
  }
  track('xmas_santa_peek', { where: side, bubble: line ? 'yes' : 'no' });
}

// Mobil: při psaní do kartičky (lekce i test) má být nad klávesnicí vidět celá
// kartička (při psaní je zhuštěná, body.kb-room ve styles.css). Zarovnáme její
// horní hranu pod horní okraj viditelné plochy; níž posuneme jen tolik, aby
// aktivní pole nezajelo pod klávesnici. Dole je dočasně místo (body.kb-room),
// aby šlo stránku posunout i když je krátká.
//
// Počítáme s ABSOLUTNÍ pozicí karty v dokumentu (scrollY + rect.top) a cílem
// scrollTo, ne s visualViewport.offsetTop: iOS Safari (ověřeno na iOS 27) hlásí
// během vysouvání klávesnice offsetTop, který neodpovídá obrazovce, a po
// programovém scrollu ho vynuluje — relativní scrollBy pak ujel přesně o ten
// offset a karta skončila pod klávesnicí. Absolutní cíl je stejný při každém
// volání, takže opakované zarovnání (resize klávesnice) nic nerozhází.
const QUIZ_CARD_SEL = '.lesson-question .q-card, #quiz-card';
function fitQuizCard(input) {
  const card = input?.closest(QUIZ_CARD_SEL);
  if (!card) return;
  const vv = window.visualViewport;
  const visH = vv ? vv.height : window.innerHeight;
  // V appce z plochy sahá stránka až pod hodiny/Dynamic Island (safe-area,
  // stejná hodnota jako padding-top body) → horní hranu karty dáme kousek pod ně.
  const safeTop = parseFloat(getComputedStyle(document.body).paddingTop) || 0;
  const y = window.scrollY;
  // V lekci nahoře ukázat i řádek se symboly sloves (postup ve skupině);
  // kroky (1) studium → …) jsou při psaní schované (body.kb-room).
  const chips = card.closest('.lesson-question') ? document.getElementById('verb-chips') : null;
  const anchor = chips && chips.offsetParent && chips.childElementCount ? chips : card;
  const anchorTop = y + anchor.getBoundingClientRect().top;
  // Odstup od horního okraje: Safari (iOS 26+) horní pruh pod hodinami
  // rozmazává (liquid glass) → symboly sloves posunout kousek pod něj.
  let target = anchorTop - safeTop - 22;
  // Karta se celá nevejde → aspoň aktivní pole musí zůstat nad klávesnicí.
  const inputBottom = y + input.getBoundingClientRect().bottom;
  const pad = input.classList.contains('kb-keeper') ? 4 : 12; // držák je na samém spodku karty
  if (inputBottom + pad > target + visH) target = inputBottom + pad - visH;
  target = Math.max(0, Math.round(target));
  const vvOff = vv ? vv.offsetTop : 0;
  if (Math.abs(target - y) > 3 || vvOff > 3) window.scrollTo({ top: target, behavior: 'instant' });
}
// Mobil: po vyhodnocení slovesa by fokus na tlačítku „Další" zavřel klávesnici
// a další sloveso by ji zase otevíralo (na iOS jen po ťuknutí do pole). Fokus
// proto přesuneme do neviditelného pole v kartičce — klávesnice zůstane venku,
// Enter / „další" na klávesnici vyvolá onEnter (= „Další") a nové sloveso
// dostane fokus hned (přechod pole → pole klávesnici nezavře).
function keepKeyboardOpen(card, onEnter) {
  if (!IS_TOUCH || !card || !isKeyboardOpen()) return false;
  const k = document.createElement('input');
  k.className = 'kb-keeper';
  k.setAttribute('aria-hidden', 'true');
  k.setAttribute('tabindex', '-1');
  k.setAttribute('autocomplete', 'off');
  k.setAttribute('autocorrect', 'off');
  k.setAttribute('autocapitalize', 'none');
  k.setAttribute('spellcheck', 'false');
  k.setAttribute('enterkeyhint', 'next');
  let fired = false;
  const go = (e) => {
    if (e) e.preventDefault();
    if (fired) return;
    fired = true;
    onEnter();
  };
  k.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(e); });
  k.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'insertLineBreak') go(e);
    else e.preventDefault(); // psaní do držáku nic nedělá
  });
  card.appendChild(k);
  k.focus({ preventScroll: true });
  return document.activeElement === k;
}
// Fokus na první pole nové kartičky. Synchronně, protože iOS otevře klávesnici
// jen při focus() přímo v obsluze ťuknutí / klávesy (setTimeout už nestačí);
// pojistka po 50 ms pro případ, že by fokus ještě něco přebilo.
function focusFirstField(container) {
  const first = () => container.querySelector('.quiz-fill-inputs input:not([disabled])');
  first()?.focus({ preventScroll: true });
  setTimeout(() => {
    if (!container.isConnected || container.contains(document.activeElement)) return;
    first()?.focus({ preventScroll: true });
  }, 50);
}
// Klávesnice je venku = viditelná plocha je výrazně menší než layout viewport.
// Pozor: na iOS se window.innerHeight s klávesnicí ZMENŠUJE (je to výška
// viditelné plochy), proto porovnáváme s documentElement.clientHeight, který
// klávesnice nemění (iOS i Android Chrome).
function isKeyboardOpen() {
  const vv = window.visualViewport;
  if (!vv) return false;
  const full = Math.max(document.documentElement.clientHeight, window.innerHeight);
  return full - vv.height * (vv.scale || 1) > 120;
}
const IS_TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
// Nová kartička bez klávesnice → ukaž stránku úplně odshora. Zarovnání na
// kartičku (fitQuizCard) přijde až ve chvíli, kdy vyjede klávesnice.
function showCardFromTop() {
  if (!IS_TOUCH || isKeyboardOpen()) return;
  window.scrollTo({ top: 0, behavior: 'instant' });
}
(function installQuizCardFit() {
  if (!IS_TOUCH) return;
  const activeQuizInput = () => {
    const a = document.activeElement;
    return a && a.tagName === 'INPUT' && a.closest(QUIZ_CARD_SEL) ? a : null;
  };
  // Zarovnat JEN JEDNOU, až se klávesnice usadí: během vysouvání chodí desítky
  // resize událostí a iOS si pole posouvá sám — opakované zarovnávání se s ním
  // přetahovalo a kartička poskakovala.
  let settleTimer = 0;
  let closeTimer = 0;
  const fitWhenSettled = (ms) => {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      const a = activeQuizInput();
      if (a && isKeyboardOpen()) fitQuizCard(a);
    }, ms);
  };
  document.addEventListener('focusin', (e) => {
    if (e.target.tagName !== 'INPUT' || !e.target.closest(QUIZ_CARD_SEL)) return;
    document.body.classList.add('kb-room');
    // Klávesnice už je venku (přechod na další pole) → stačí krátce počkat;
    // jinak čekáme na resize od vysouvající se klávesnice (s pojistkou).
    fitWhenSettled(isKeyboardOpen() ? 60 : 700);
    // Fokus bez klávesnice (hardwarová klávesnice, fokus mimo ťuknutí na iOS)
    // → nezhušťovat kartičku zbytečně.
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => { if (!isKeyboardOpen()) endTyping(); }, 1500);
  });
  // Konec psaní (klávesnice pryč) → normální kartička a stránka zase odshora,
  // ať kartička nezůstane nalepená nahoře pod plovoucím ☰.
  const endTyping = () => {
    if (!document.body.classList.contains('kb-room')) return;
    document.body.classList.remove('kb-room');
    // Ne přes showCardFromTop: klávesnice se v tu chvíli ještě může zasouvat.
    window.scrollTo({ top: 0, behavior: 'instant' });
  };
  document.addEventListener('focusout', () => {
    setTimeout(() => { if (!activeQuizInput()) endTyping(); }, 400);
  });
  // iOS: „✓" nad klávesnicí ji schová, ale pole může zůstat ve fokusu (a po
  // dalším ťuknutí do něj se klávesnice vrátí bez focusin) → řídíme se i
  // velikostí viditelné plochy. Zavření s prodlevou: během vysouvání
  // klávesnice chodí resize, kdy ještě „není venku".
  window.visualViewport?.addEventListener('resize', () => {
    if (!activeQuizInput()) return;
    clearTimeout(closeTimer);
    if (isKeyboardOpen()) {
      document.body.classList.add('kb-room');
      fitWhenSettled(220);
    } else {
      closeTimer = setTimeout(() => { if (!isKeyboardOpen()) endTyping(); }, 350);
    }
  });
  // iOS si po usazení klávesnice občas viditelnou plochu ještě posune (k poli)
  // → po zklidnění srovnat znovu (cíl je absolutní, takže to nic nerozhází).
  window.visualViewport?.addEventListener('scroll', () => { if (activeQuizInput()) fitWhenSettled(260); });
})();

// Vánoční sleva −30 % na roční a doživotní Premium. Období MUSÍ sedět s backendem
// (backend/server.js, XMAS_SALE) — ten slevu doopravdy přidá do Stripe Checkoutu,
// tady se jen ukazují ceny. Náhled ?xmas=1 ukáže i slevu, zaplatí se ale plná cena.
const XMAS_SALE_START = Date.UTC(2026, 10, 15, 23); // 16. 11. 2026 00:00 Praha
const XMAS_SALE_END = Date.UTC(2026, 11, 24, 23);   // 25. 12. 2026 00:00 Praha
function isXmasSale() {
  try {
    const forced = localStorage.getItem('xmasPreview');
    if (forced === '1') return true;
    if (forced === '0') return false;
  } catch (_) {}
  const now = Date.now();
  return now >= XMAS_SALE_START && now < XMAS_SALE_END;
}
document.documentElement.classList.toggle('xmas', isXmasSeason());

function withSeason(base, seasonal, xmas = []) {
  let out = isSchoolStartSeason() ? base.concat(seasonal) : base;
  if (xmas.length && isXmasSeason()) out = out.concat(xmas);
  return out;
}

// Pool pro správnou odpověď, sezónně rozšířený. Volá se z getterů v TEXTS.
function posPools() {
  return {
    pro: withSeason(POS_PRO, SKOLNI_ROK_PRO, VANOCE_PRO),
    student: withSeason(POS_STUDENT, SKOLNI_ROK_STUDENT, VANOCE_STUDENT),
    hantec: withSeason(POS_HANTEC, SKOLNI_ROK_HANTEC, VANOCE_HANTEC),
  };
}

const STREAK_HANTEC = [
  'Jedeš jak šalina bez zastávek! 🚋💨',
  'Betelná šňůra, kámo! 🔥',
  'Tak tohle je čistý Brno! 🏙️',
  'Z tebe bude king anglickýho štatlu. 👑',
  'Hattrick jak za Zbrojovku! ⚽',
  'Prygl by se z tebe zvlnil. 🌊',
  'Gómeš to líp než rodilí Angláni. 🇬🇧',
];

const TEXTS = {
  // Hero
  hero_h2:       { pro: '106 sloves a 24 skupin ve vzorcích. Pochopíš změnu → zvládneš celou skupinu.',
                   student: '106 sloves a 24 skupin ve vzorcích. Chytneš vzorec → máš celou skupinu.' },
  hero_h2_html:  { pro: '<span class="hero-facts">106 sloves a 24 skupin ve vzorcích.</span><span class="hero-slogan">Pochopíš změnu <span class="hero-arrow">→</span> zvládneš celou skupinu.</span>',
                   student: '<span class="hero-facts">106 sloves a 24 skupin ve vzorcích.</span><span class="hero-slogan">Chytneš vzorec <span class="hero-arrow">→</span> máš celou skupinu.</span>' },
  hero_lead:     { pro: '', student: '' },
  hero_foot:     { pro: '', student: '' },
  // Fáze 1 (study)
  s1_eyebrow:    { pro: 'Pohodová prohlídka', student: 'Mrk-mrk 👀' },
  s1_title:      { pro: 'Mrkni se na všechna slovesa ve skupině',
                   student: 'Mrk-mrk 👀 na všechna slovesa ve skupině' },
  s1_sub:        { pro: 'Žádné psaní zatím — jen se podívej, klikni na 🔊 a všimni si, jak se mění samohláska.',
                   student: 'Žádný stres, žádný psaní. Klikni si na 🔊 a poslechni, jak to zní.' },
  s1_intro_desc: { pro: 'V klidu si projdi všechna slovesa v této skupině.',
                   student: 'Žádný stres, jen koukáš. Klikni na 🔊 a poslouchej.' },
  s1_done_btn:   { pro: 'Hotovo, jdu psát ✍️ →', student: 'OK, jdu na to ✍️ →' },
  // Mezifáze
  mh_title:      { pro: 'Hold your horses! / Zadrž! ✋', student: 'Hold your horses! / Zadrž! ✋' },
  mh_sub:        { pro: 'Která slovesa ti připadají záludná? Označ je — věnujeme jim potom víc péče.',
                   student: 'Která vypadají, že tě potrápí? Cvakni je. Pak si na ně dáme bacha.' },
  mh_intro_desc: { pro: 'Označ slovesa, u kterých si myslíš, že ti budou dělat největší problém.',
                   student: 'Která slovesa ti připadají záludná? Označ je. Pak si na ně dáme bacha.' },
  mh_done_btn:   { pro: 'Hotovo, jdu na to →', student: 'Hotovo, jedem dál →' },
  mh_note:       { pro: '🎯 Označená slovesa si appka zapamatuje a v Dnešní cílovce je bude prověřovat častěji.',
                   student: '🎯 Označený si appka zapamatuje a v Boss mode ti je bude podstrkovat častěji. 👀',
                   hantec: '🎯 Označené si appka zapamatuje a v Betelné šichtě ti je bude dávat častějc.' },
  // Kartička na výsledcích první dokončené skupiny — co si appka zapsala
  memo_title:    { pro: '🧠 Appka si zapsala, jak ti to šlo', student: '🧠 Appka si to zapsala', hantec: '🧠 Appka si to zapsala' },
  memo_good:     { pro: 'Šlo ti', student: 'Dals to', hantec: 'Zmáknuté' },
  memo_bad:      { pro: 'Potrápila tě', student: 'Zlobily', hantec: 'Zlobily' },
  memo_bad_p:    { pro: 'Slovesa, která tě potrápila, ti appka bude vracet v <strong>Dnešní cílovce</strong>, dokud nepůjdou sama. Ta zvládnutá občas prověří, jestli nezapadla.',
                   student: 'Ty, co zlobily, ti appka bude vracet v <strong>Boss mode</strong>, dokud je nedáš levou zadní. Ty zvládnutý občas prověří. 😉',
                   hantec: 'Ty, co zlobily, ti appka bude vracet v <strong>Betelné šichtě</strong>, dokud je nezmákneš. Ty zmáknuté občas prubne.' },
  memo_clean_p:  { pro: 'Všechno bez chyby! 🎯 Appka si to zapsala a občas tě z nich prověří v <strong>Dnešní cílovce</strong>, ať nezapadnou.',
                   student: 'Nula chyb! 🎯 Appka si to zapsala a občas tě z nich prověří v <strong>Boss mode</strong>, ať nezapadnou.',
                   hantec: 'Ani jedna chyba! 🎯 Appka si to zapsala a občas ťa z nich prubne v <strong>Betelné šichtě</strong>.' },
  // Fáze 2 — combined pass (1) + finále (2)
  s2_intro_title:{ pro: 'Fáze 2 — Psaní tvarů', student: 'Fáze 2 — Píšeme to ✍️' },
  s2_intro_desc: { pro: 'Vidíš česky, píšeš 3 anglické tvary, potvrdíš Enterem. Když se chyba objeví, sloveso se vrátí na konec fronty a počkáš si na něj. Jdeme na to.',
                   student: 'Češtinu vidíš, anglicky píšeš 3 tvary. Enter po každym poli. Když ti něco uteče, počkáme si na něj a dáme to znovu. Boom. 💥' },
  s2_finale_title:{ pro: 'Zamícháno', student: 'Zamícháno 🔀' },
  s2_finale_desc:{ pro: 'Všechna slovesa zamíchaně. Napíšeš všechny 3 tvary najednou, výsledek uvidíš po Enteru — a 1× bez chyby stačí, aby sloveso vypadlo z fronty.',
                   student: 'Náhodně, všechno najednou. Napíšeš 3 tvary, mrkneš na výsledek a jedem dál. 1× bez chyby = hotovo. 🔀' },
  tip_atomic:    { pro: '<kbd>Enter</kbd> = další pole, vyhodnotí se na konci',
                   student: '<kbd>Enter</kbd> = další pole. Vyhodnocení až na konci.' },
  tip_enter_nudge: {
    pro: '👆 Zkus <kbd>Enter</kbd> místo klikání — hned uvidíš, jestli je tvar správně.',
    student: '👆 Dej <kbd>Enter</kbd> místo klikání — hned víš, jestli to sedí.',
    hantec: '👆 Praš do <kbd>Enteru</kbd> místo klikání — hned víš, jak si na tom.',
  },
  tip_field:     { pro: 'Po každém tvaru zmáčkni <kbd>Enter</kbd>',
                   student: 'Po každym tvaru <kbd>Enter</kbd>' },
  // Mobil: Enter je na klávesnici vpravo dole — u dalšího pole šipka ➜,
  // u posledního ✓ (enterkeyhint next/done).
  tip_field_touch:  { pro: 'Po každém tvaru ťukni vpravo dole na <kbd>➜</kbd> / <kbd>✓</kbd>',
                      student: 'Po každym tvaru ťukni vpravo dole na <kbd>➜</kbd> / <kbd>✓</kbd>' },
  tip_atomic_touch: { pro: 'Vpravo dole <kbd>➜</kbd> / <kbd>✓</kbd> = další pole, vyhodnotí se na konci',
                      student: 'Vpravo dole <kbd>➜</kbd> / <kbd>✓</kbd> = další pole. Vyhodnocení až na konci.' },
  tip_enter_nudge_touch: {
    pro: '👆 Ťukni vpravo dole na <kbd>➜</kbd> / <kbd>✓</kbd> místo ťukání do polí — hned uvidíš, jestli je tvar správně.',
    student: '👆 Dej vpravo dole <kbd>➜</kbd> / <kbd>✓</kbd> místo ťukání do polí — hned víš, jestli to sedí.',
  },
  giveup_btn:    { pro: 'Nevím 😭', student: 'Vzdávám 🏳️' },
  report_btn: 'Nahlásit chybu',
  report_btn_title: 'Nahlásit chybu u tohoto slovesa',
  report_title: 'Našli jste chybu?',
  report_sub: (v) => `Sloveso <strong>${v}</strong>. Co je špatně?`,
  report_cat_form: 'Špatný tvar slovesa',
  report_cat_rejected: 'Moje odpověď byla správně, ale appka ji neuznala',
  report_cat_translation: 'Špatný překlad',
  report_cat_audio: 'Výslovnost',
  report_cat_other: 'Něco jiného',
  report_msg_ph: 'Popište prosím, co je špatně (nepovinné)',
  report_email_ph: 'Váš e-mail, pokud chcete odpověď (nepovinné)',
  report_send: 'Odeslat',
  report_sending: 'Odesílám…',
  report_thanks: 'Díky! Hlášení dorazilo, podívám se na něj. 🙏',
  report_error: 'Odeslání se nepovedlo. Zkuste to prosím znovu.',
  report_need_detail: 'Vyberte, co je špatně, nebo to krátce popište.',
  // Chat s podporou
  chat_menu: '💬 Napište nám',
  chat_title: 'Napište nám',
  chat_sub: 'Odpovídá přímo autor appky, většinou do 24 hodin.',
  chat_empty: 'Máte dotaz, nápad, nebo vám něco nefunguje? Napište, rád pomůžu. 🙂',
  chat_ph: 'Napište zprávu…',
  chat_send: 'Odeslat',
  chat_email_ph: 'Váš e-mail pro odpověď (nepovinné)',
  chat_email_note: 'Odpověď uvidíte tady v appce. Když vyplníte e-mail, pošlu ji i tam.',
  chat_err: 'Zprávu se nepodařilo odeslat. Zkuste to prosím znovu.',
  chat_load_err: 'Konverzaci se nepodařilo načíst. Zkuste to za chvíli.',
  chat_admin: 'Autor appky',
  chat_sent_note: 'Odesláno ✓ Odpověď se objeví tady a u ☰ Menu uvidíte tečku.',
  chat_new_reply: '💬 Máte novou odpověď v chatu.',
  pw_question: 'Máte dotaz před nákupem? 💬 Napište nám',
  giveup_confirm:{ pro: 'Vážně? Klikni znovu 😭', student: 'Fakt? Klikni ještě jednou 😭' },
  // Feedback — combined pass (random pick from phrase pools above)
  // Gettery, ne statické objekty: pool se skládá při každém vyvolání t(),
  // takže sezónní hlášky naskočí i zmizí bez nasazování a bez reloadu appky.
  get fb_pass_ok()      { return posPools(); },
  get fb_pass_redo_ok() { return posPools(); },
  fb_pass_wrong:  { pro: NEG_PRO, student: NEG_STUDENT, hantec: NEG_HANTEC },
  // Feedback — finále
  get fb_finale_ok()    { return posPools(); },
  fb_finale_wrong:{ pro: NEG_PRO, student: NEG_STUDENT, hantec: NEG_HANTEC },
  // Streak — 3+ correct in a row (student only; pro reuses positive pool)
  // Taky sezónně — kdo odpovídá správně v sérii, vidí od 3. správné právě
  // tenhle pool, takže bez něj by se školní hlášky skoro neukázaly.
  get fb_streak() {
    return {
      pro: withSeason(STREAK_PRO, SKOLNI_ROK_STREAK_PRO, VANOCE_STREAK_PRO),
      student: withSeason(STREAK_STUDENT, SKOLNI_ROK_STREAK_STUDENT, VANOCE_STREAK_STUDENT),
      hantec: withSeason(STREAK_HANTEC, SKOLNI_ROK_STREAK_HANTEC, VANOCE_STREAK_HANTEC),
    };
  },
  // Results
  results_h2:    { pro: 'Hotovo! 🎉', student: 'Hotovo, válíš! 🎉' },
  stat_green:    { pro: 'zvládnuto', student: 'v kapse' },
  stat_yellow:   { pro: 'rozjeté', student: 'na hraně' },
  stat_red:      { pro: 'ještě bojuje', student: 'boj o život' },
  res_again:     { pro: 'Procvičit jen ta zlobivá',
                   student: 'Ještě jednou jen ty problematický' },
  res_again_all: { pro: 'Procvičit znovu', student: 'Dát si to ještě jednou' },
  res_new:       { pro: 'Nová lekce', student: 'Nová skupina' },
  res_back_all:  { pro: 'Zpět na všechny skupiny', student: 'Zpět na skupiny' },
  res_next_sub:  { pro: 'Další skupina ⏭️', student: 'Jedeme dál ⏭️', hantec: 'Šup na další ⏭️' },
  res_big_again: { pro: 'Dát si velký test znovu 🏆', student: 'Ještě jednou 🏆', hantec: 'Ešče jednó 🏆' },
  // Section chip: cílovka sekce, po zvládnutí celé sekce velký test
  chip_default:  { pro: 'Cílovka sekce', student: 'Boss sekce', hantec: 'Šichta sekce' },
  chip_mastered: 'Velký test',
  // Group modal
  gsm_title:     { pro: 'Jak budeš procvičovat?', student: 'Jak na to půjdeš?' },
  gsm_sub:       { pro: 'Tuhle skupinu už znáš — vyber si režim.',
                   student: 'Tuhle skupinu už znáš. Co dneska?' },
  gsm_all:       { pro: 'Všechna slovesa', student: 'Všechno' },
  gsm_problem:   { pro: 'Jen ta zlobivá', student: 'Jen ta, co zlobí' },
  // Section review modal (variant)
  // Streak reward modal (separate from srm_*, which is the section-review-mix modal)
  streak_title_h:   { pro: 'Den vyplácení bonusů — vyber si', student: 'Tvoje odměna — vyber si!' },
  streak_sub_h:     {
    pro: (days) => `${days}denní streak ti vynesl novou skupinu sloves. Vyber si, kterou. Bude tvá natrvalo.`,
    student: (days) => `Máš za sebou ${days} dní v řadě. 🔥 Tahle skupinka je tvoje napořád, i kdyby ses později zasekl/a.`,
  },
  streak_foot_h:    { pro: 'Tip: vybranou skupinu si můžeš procvičovat hned po výběru.',
                      student: 'Ber si tu, na kterou se nejvíc těšíš. 🎒' },
  // Streak pill label — inline smart text on the existing label row.
  // Desktop carries the full hint; mobile gets a shorter version of the same idea.
  streak_label_zero:    {
    pro:     '<span class="streak-lbl-d">🎁 ještě 3 dny v řadě = nová skupina zdarma</span><span class="streak-lbl-m">ještě 3 dny = nová skupina</span>',
    student: '<span class="streak-lbl-d">🎁 ještě 3 dny v řadě = nová skupina zdarma</span><span class="streak-lbl-m">ještě 3 dny = nová skupina</span>',
  },
  streak_label_pending: { pro: '🎁 nečerpaná odměna — vyber si',
                          student: '🎁 odměna čeká! vyber si ✨' },
  // Grace period: today missing, but yesterday studied — streak is still
  // visible but at risk of breaking at midnight.
  streak_label_grace:   {
    pro:     '<span class="streak-lbl-d">⏳ dodělej dnes, jinak streak končí</span><span class="streak-lbl-m">⏳ dodělej dnes</span>',
    student: '<span class="streak-lbl-d">⏳ rychle dnes, ať to neztratíš!</span><span class="streak-lbl-m">⏳ rychle dnes!</span>',
  },
  streak_label_maxed:   {
    pro:     '👑 vše zvládnuto',
    student: '👑 vše! 🐉',
  },
  streak_label_progress: {
    pro:     (n, nWord, r, rWord) => `🎁 ještě ${r} ${rWord} = nová skupina`,
    student: (n, nWord, r, rWord) => `🎁 ještě ${r} ${rWord} = nová skupina!`,
  },
  streak_label_premium: { pro: '🔥 jen tak dál', student: '🔥 frčíš!' },

  srm_sub_clean: { pro: 'Celou sekci máš zelenou — žádná problematická slovesa. Klidně si všechna projdi znovu pro jistotu.',
                   student: 'Celá sekce v kapse! Žádný problémové, můžeš si všechno dát ještě jednou pro frajeřinu.' },
  // Paywall
  pw_title:      { pro: 'Odemkni všechna slovesa 🔓', student: 'Odemkni všechno 🔓' },
  pw_sub:        { pro: 'Zdarma máš 3 skupiny (15 sloves). Premium ti otevře všech <strong>106 sloves</strong> ve 24 skupinách a <strong>🚗 Car mode</strong> pro procvičování v autě.',
                   student: 'Zdarma máš 3 skupiny (15 sloves). Premium ti otevře všech <strong>106 sloves</strong> ve 24 skupinách + <strong>🚗 Car mode</strong> na cesty autem.' },
  pw_plan1_note: { pro: 'jednorázově, bez obnovování', student: 'jednorázově, klid navždy' },
  pw_plan2_note: { pro: '7 dní zdarma · pak 49 Kč/měs · kdykoli zrušíš',
                   student: '7 dní zdarma · pak 49 Kč/měs · kdykoli stopneš' },
  pw_plan_yearly_note: { pro: '7 dní zdarma · pak 249 Kč/rok · ušetříš 57 %',
                         student: '7 dní zdarma · pak 249 Kč/rok · ušetříš víc než půlku 🔥' },
  // Toasts
  toast_resume:  { pro: 'Pokračujeme tam, kde jsi skončil(a). 👍',
                   student: 'Jedem od místa, kde jsi přestal. 👍' },
  toast_pay_ok:  { pro: '🎉 Hotovo! Premium se aktivuje během pár vteřin. (Pokud máš 7-day trial, první platba ti přijde až po týdnu.)',
                   student: '🎉 Hotovo! Premium se chytne za pár vteřin. Trial běží 7 dní, pak se začne strhávat.' },
  toast_pay_cancel:{ pro: 'Platba zrušená. Můžeš se k ní kdykoli vrátit.',
                     student: 'Platba zrušená. Žádný stres — můžeš se vrátit kdykoli.' },
  toast_no_problem:{ pro: '🎉 Žádná problematická slovesa — celou skupinu máš zvládnutou.',
                     student: '🎉 Žádný problémové — máš to celý zelený.' },
  toast_login_fail:{ pro: (e) => 'Přihlášení se nezdařilo — ' + e,
                     student: (e) => 'Něco se kouslo — ' + e },
  // Menu
  menu_lesson:   { pro: '🎓 Lekce', student: '🎓 Lekce' },
  menu_browse:   { pro: '📚 Seznam sloves', student: '📚 Seznam sloves' },
  menu_fc:       { pro: '🃏 Flashcards', student: '🃏 Karty' },
  menu_quiz:     { pro: '✅ Volný kvíz', student: '✅ Rychlokvíz' },

  // --- i18n: texty dříve zapsané natvrdo v kódu -----------------------------
  // Prostý řetězec = stejný pro všechny styly. Funkce = parametrizovaný text.
  // Jazykové mutace tyhle klíče přepisují přes window.LANG_PACK (docs/i18n.md).
  wv_copied: '✓ Zkopírováno',
  wv_copy: 'Zkopírovat odkaz',
  wv_copy_fail: '✗ Nepodařilo se',
  trophy_3: '3 dny v řadě',
  trophy_7: '7 dní — týden v kuse',
  trophy_14: '14 dní — dva týdny',
  trophy_30: '30 dní — měsíc',
  trophy_100: '100 dní — stovka',
  trophy_365: '365 dní — rok',
  style_names: () => ({ pro: 'Styl: 💼 Korporátní slang', student: 'Styl: 🎒 Školní prostředí', hantec: 'Styl: 🚋 Brněnský hantec' }),
  tts_missing: '🔊 Nemáš nainstalovaný anglický hlas — slovesa se proto čtou „česky". ',
  tts_android: 'Android: Nastavení → Jazyk → Text-to-speech → Google → Stáhnout English.',
  tts_ios: 'iOS: Nastavení → Obecné → Jazyk a oblast → přidat English.',
  tts_windows: 'Windows: Nastavení → Čas a jazyk → Jazyk → Přidat English.',
  tts_other: 'Nainstaluj si anglický TTS hlas v systému.',
  plur_verbs: (n) => (n === 1 ? 'sloveso' : (n >= 2 && n <= 4 ? 'slovesa' : 'sloves')),
  plur_groups: (n) => (n === 1 ? 'skupina' : (n >= 2 && n <= 4 ? 'skupiny' : 'skupin')),
  plur_days_row: (n) => (n === 1 ? 'den v řadě' : (n >= 2 && n <= 4 ? 'dny v řadě' : 'dní v řadě')),
  plur_day: (n) => (n === 1 ? 'den' : (n >= 2 && n <= 4 ? 'dny' : 'dní')),
  chip_title_mastered: (n) => `Velký test sekce — ${n} ${t('plur_verbs', n)} napříč celou sekcí, zamíchaně`,
  chip_title_default: 'Cílovka jen z této sekce — hlavně slovesa, co ti nejdou',
  medal_all: 'Všechna slovesa zvládnuta!',
  medal_weak: 'Skoro! Jedno sloveso ti uklouzlo — oprav ho a medaile je zpět.',
  lock_premium: 'Pouze pro Premium',
  bonus_free_toast: '🎁 Tahle skupina je pro tebe odemčená zdarma!',
  sec_review_pattern: (n) => `Cílovka sekce · ${n} ${t('plur_verbs', n)}`,
  sec_review_desc: (n) => `${n} ${t('plur_verbs', n)} z této sekce — hlavně ta, co ti nejdou, plus pár zvládnutých na kontrolu.`,
  big_test_pattern: (n) => `Velký test · ${n} ${t('plur_verbs', n)}`,
  big_test_title: 'Velký test sekce',
  big_test_desc: (n) => `Celou sekci máš zvládnutou. Teď ${n} ${t('plur_verbs', n)} napříč sekcí v náhodném pořadí — ukaž, že ti to drží. 1× bez chyby stačí, aby sloveso vypadlo z fronty.`,
  resume_stage1: 'Fáze 1 · Seznámení',
  resume_stage15: 'Mezifáze · Označ obtížná',
  resume_stage2: 'Fáze 2 · Psaní',
  resume_stage_generic: 'rozdělané cvičení',
  resume_step1: 'v pořadí',
  resume_step2: 'zamícháno',
  resume_filtered: (n) => ` · jen problematická (${n})`,
  resume_dismiss_aria: 'Zavřít hlášku — zapomenout rozdělané cvičení',
  resume_dismiss_title: 'Zavřít — rozdělané cvičení zapomeneme',
  resume_title: 'Máš rozdělané cvičení',
  resume_continue: 'Pokračovat',
  resume_restart: 'Začít znovu',
  s1_intro_title: 'Fáze 1 — Seznámení',
  form_inf: 'infinitiv',
  form_past: 'past',
  form_past_full: 'past simple',
  form_pp: 'past participle',
  speak_all_title: 'Přehrát všechny tvary',
  speak_title: 'Přehrát',
  step_pill_1: '1) studium',
  step_pill_2: '2) v pořadí',
  step_pill_3: '3) zamícháno',
  remaining_of: (n, total) => `zbývá ${n} z ${total}`,
  remaining: (n) => `zbývá ${n}`,
  audio_title_on: 'Audio po odpovědi je ZAPNUTO — klikni pro vypnutí',
  audio_title_off: 'Audio po odpovědi je VYPNUTO — klikni pro zapnutí',
  check_btn: 'Zkontrolovat',
  check_confirm: 'Opravdu odeslat? Klikni znovu',
  next_btn: 'Další →',
  pick_btn: 'Vybrat',
  reset_confirm_cloud: 'Opravdu chceš vynulovat veškerý pokrok? Smaže se i v cloudu (Google účet).\n\nTuto akci nelze vrátit zpět.',
  reset_confirm: 'Opravdu chceš vynulovat veškerý pokrok?\n\nTuto akci nelze vrátit zpět.',
  generic_fail: 'Něco se nepovedlo. Zkus to znovu.',
  start_today: 'začni dnes',
  stats_mastered_verbs: 'slovesa',
  stats_in_progress: (n) => ` · ${n} v procesu`,
  stats_trophies_aria: 'Získané trofeje',
  streak_pill_aria: 'Streak — jak to funguje',
  stats_mastered_groups: 'skupin',
  // Popisky po kliknutí na dlaždici statistiky (toast)
  stat_verbs_info: (m, total, inp) =>
    inp
      ? `${m}/${total} sloves ovládáš dokonale! (${inp} máš rozpracovaných)`
      : `${m}/${total} sloves ovládáš dokonale!`,
  stat_groups_info: (m, total) =>
    m ? `${m}/${total} skupin máš celých zvládnutých!`
      : `Zvládni celou skupinu a přibude ti sem. Celkem jich je ${total}.`,
  stat_verbs_aria: 'Zvládnutá slovesa — co to znamená',
  stat_groups_aria: 'Zvládnuté skupiny — co to znamená',
  next_weak_batch: 'Další porce slabin →',
  slaba_icon: { pro: '🎯', student: '👾', hantec: '🛠️' },
  slaba_tile_title: { pro: 'Dnešní cílovka', student: 'Boss mode', hantec: 'Betelná šichta' },
  slaba_sub_mixed: {
    pro:     (w, r) => `${w} ${czAdj(w, 'problémov')} + ${r} ${czAdj(r, 'náhodn')}`,
    student: (w, r) => `${w} ${czAdj(w, 'failnut')} + ${r} random`,
    hantec:  (w, r) => `${w} ${czAdj(w, 'zvoran')} + ${r} z fleku`,
  },
  slaba_sub_clean: {
    pro:     (n) => `${n} ${czAdj(n, 'náhodn')} · retention check`,
    student: (n) => `${n} random · spot check`,
    hantec:  (n) => `${n} z fleku · prubnem to`,
  },
  xq_banner_title: 'Vánoční kvíz v angličtině 🎄',
  xq_banner_sub: { pro: '15 otázek o Vánocích ve světě · soutěž s ostatními', student: '15 otázek o Vánocích · zkus porazit ostatní!', hantec: '15 otázek o Vánocích · zkus porazit ostatní!' },
  xq_modal_title: '🎄 Christmas Quiz',
  xq_modal_lead: { pro: 'Vánoční kvíz v angličtině: 15 otázek o Vánocích ve světě. Proč máme stromeček z Německa, odkud se vzal Santa nebo co jedí Japonci k vánoční večeři?', student: 'Vánoční kvíz v angličtině: 15 otázek o Vánocích ve světě. Proč máme stromeček z Německa, odkud se vzal Santa nebo co jedí Japonci k vánoční večeři?', hantec: 'Vánoční kvíz v angličtině: 15 otázek o Vánocích ve světě. Proč máme stromeček z Německa, odkud se vzal Santa nebo co jedí Japonci k vánoční večeři?' },
  xq_modal_p1: '✍️ V každé otázce nejdřív <b>doplníš nepravidelné sloveso</b> (česká nápověda je v závorce) a klikneš na ✓. Nevíš? Klikni na ✓ a sloveso se doplní samo. Za slovesa se body nedávají, je to jen trénink.',
  xq_modal_p2: '💡 Po každé otázce přijde krátká zajímavost a obrázek.',
  xq_modal_p3: { pro: '🏆 Výsledek se zapíše do <b>veřejného žebříčku</b>, kde můžeš soupeřit s ostatními. Při stejném skóre rozhoduje čas.', student: '🏆 Tvůj výsledek se zapíše do <b>žebříčku</b> – změř se s ostatními! Při stejném skóre vyhrává rychlejší.', hantec: '🏆 Tvůj výsledek se zapíše do <b>žebříčku</b> – změř se s ostatními! Při stejném skóre vyhrává rychlejší.' },
  xq_modal_go: 'Spustit kvíz 🎄',
  xq_modal_board: '🏆 Žebříček',
  xq_dismiss: 'Skrýt',
  try_title: { pro: 'Začni procvičovat', student: 'Pojď to zkusit!', hantec: 'Pojď to zkusit!' },
  try_sub: { pro: 'Začni první skupinou — stačí kliknout', student: 'První skupina tě navede, jen klikni', hantec: 'První skupina tě navede, jen klikni' },
  slaba_cold: 'Zatím není dost dat — udělej pár lekcí a vrať se. 🌱',
  slaba_title: 'Slabá místa',
  slaba_pattern: (n) => `Dnešní porce slabin · ${n} ${t('plur_verbs', n)}`,
  // Připomínka cílovky na výsledkové obrazovce (po každé druhé skupině)
  slaba_nudge_title: {
    pro: 'Ještě chvilku neodcházej 🎯',
    student: 'Boss na tebe čeká 👾',
    hantec: 'Ešče nechoď 🛠️',
  },
  slaba_nudge_line: {
    pro: [
      'Skupiny ti jdou. Ale slovesa, na kterých pořád klopýtáš, se novou skupinou nespraví.',
      'Nejrychleji porosteš na těch pár slovesech, co ti opakovaně utíkají. Přesně z nich je složená cílovka.',
      'Pár minut nad slabými místy udělá víc než další nová skupina.',
      'Cílovka bere jen to, co ti dělá problém. Proto funguje.',
    ],
    student: [
      'Hustý! Ale slovesa, co tě pořád vytáčejí, samy nezmizí.',
      'Boss mode je nabitý přesně tím, co ti nejde. Dej mu pět minut.',
      'Nová skupina je fajn, ale bosse máš furt nedoraženýho.',
      'Pět minut na slabiny > hodina nových sloves. Fakt.',
    ],
    hantec: [
      'Betelné! Ale slovesa, co ťa serou, se sama nespravijou.',
      'Betelná šichta má v sobě přesně to, co ti nejde. Prubni to.',
      'Nové skupiny sú dobré, ale slabiny ťa dojedou.',
      'Pár minut na slabiny a budeš gómat jak king.',
    ],
  },
  slaba_nudge_count: (n) => `${n} ${t('plur_verbs', n)} · pár minut`,
  slaba_nudge_go: { pro: 'Jdu na cílovku', student: 'Jdu na bosse 👾', hantec: 'Du na to' },
  slaba_nudge_later: { pro: 'Až příště', student: 'Teď ne', hantec: 'Enem ne' },
  // Jednorázové vysvětlení cílovky po první dokončené skupině
  slaba_intro_title: { pro: 'Co je Dnešní cílovka?', student: 'Co je Boss mode?', hantec: 'Co je Betelná šichta?' },
  slaba_intro_sub: {
    pro: 'První skupinu máš za sebou. Teď ještě jedna věc, která ti ušetří nejvíc času.',
    student: 'První skupina je hotová! 🎉 A teď to hlavní, díky čemu ti slovesa fakt zůstanou v hlavě.',
    hantec: 'První skupinu máš za sebó! Teď ešče jedna věc, co ti ušetří hromadu času.',
  },
  slaba_intro_p1: {
    pro: '<strong>10 sloves z celé appky</strong>. Hlavně ta, na kterých chybuješ, plus pár zvládnutých na kontrolu.',
    student: '<strong>10 sloves z celé appky</strong>. Hlavně ta, co ti nejdou, plus pár zvládnutých na kontrolu.',
    hantec: '<strong>10 sloves z celé appky</strong>. Hlavně ty, co ti nejdou, plus pár zmáknutých na prubnutí.',
  },
  slaba_intro_p2: {
    pro: 'Sestavuje se <strong>sama podle tvých výsledků</strong>. Čím víc cvičíš, tím přesněji míří.',
    student: 'Skládá se <strong>sám podle toho, kde chybuješ</strong>. Čím víc hraješ, tím líp tě zná.',
    hantec: 'Skládá se <strong>sama podle toho, kde zvoráš</strong>. Čím víc makáš, tím líp míří.',
  },
  slaba_intro_p3: {
    pro: 'Nemusíš hlídat, kdy na ni. <strong>Appka ti sama řekne</strong>, až se nasbírá dost slabých míst. Zabere pár minut.',
    student: 'Nemusíš nic hlídat. <strong>Appka ti sama řekne</strong>, až bude boss nabitý. Pět minut a slabiny mizí.',
    hantec: 'Nemusíš nic hlídat. <strong>Appka ti sama řekne</strong>, až bude co makat. Pár minut a máš hotovo.',
  },
  slaba_intro_where: {
    pro: 'Najdeš ji vždy nahoře nad skupinami.',
    student: 'Najdeš ho vždycky nahoře nad skupinami.',
    hantec: 'Najdeš ju vždycky nahoře nad skupinama.',
  },
  slaba_intro_go: { pro: 'Zkusit cílovku teď', student: 'Jdu na bosse 👾', hantec: 'Du na to' },
  slaba_intro_later: { pro: 'Rozumím, později', student: 'Jasně, později', hantec: 'Dobře, pozdějc' },
  slaba_intro_close: 'Zavřít',
  // Doporučený další krok: cílovka je „na řadě" (slabaDueReason)
  slaba_due_title: { pro: 'Teď je čas na cílovku 🎯', student: 'Teď je čas na bosse 👾', hantec: 'Teď je čas na šichtu 🛠️' },
  slaba_due_weak: {
    pro: (n) => `Máš ${n} ${t('plur_verbs', n)}, na kterých chybuješ. Než přidáš další skupinu, pojď je dotáhnout.`,
    student: (n) => `${n} ${t('plur_verbs', n)} tě pořád zlobí. Než půjdeš dál, sejmi je.`,
    hantec: (n) => `${n} ${t('plur_verbs', n)} ťa pořád zlobí. Než pojedeš dál, srovnej je.`,
  },
  slaba_due_groups: {
    pro: (n) => `Máš za sebou ${n} ${t('plur_groups', n)} bez cílovky. Krátké opakování teď ušetří hodně času později.`,
    student: (n) => `${n} ${t('plur_groups', n)} bez bosse. Dej mu pět minut, ať ti to neuteče.`,
    hantec: (n) => `${n} ${t('plur_groups', n)} bez šichty. Dej tomu pár minut, ať ti to neuteče.`,
  },
  slaba_next_badge: { pro: '👉 Tvůj další krok', student: '👉 Teď tohle', hantec: '👉 Teď tohle' },
  res_next_sub_later: { pro: 'Radši další skupinu ⏭️', student: 'Radši další skupinu ⏭️', hantec: 'Radši další skupinu ⏭️' },
  // Průvodce na 3 kroky (první návštěva)
  guide_title_1: { pro: 'Skupiny podle vzorců', student: 'Slovesa v partách', hantec: 'Slovesa v partách' },
  guide_text_1: {
    pro: 'Slovesa jsou rozdělená do <strong>skupin se společným vzorcem</strong> (třeba sing – sang – sung). Projdeš je krok za krokem: nejdřív si je prohlédneš, pak je píšeš sám.',
    student: 'Slovesa jsou v <strong>partách, které se mění stejně</strong> (sing – sang – sung). Nejdřív koukáš, pak to píšeš sám.',
    hantec: 'Slovesa sú v <strong>partách, co se mění stejně</strong> (sing – sang – sung). Nejdřív čumíš, pak to píšeš sám.',
  },
  guide_title_2: { pro: 'Appka hlídá tvoje chyby', student: 'Appka si pamatuje, co ti nejde', hantec: 'Appka si pamatuje, co ti nejde' },
  guide_text_2: {
    pro: 'Každou chybu si zapíše. Až se jich nasbírá dost, řekne ti: <strong>„Teď je čas na cílovku."</strong> Je to krátká dávka přesně těch sloves, na kterých chybuješ.',
    student: 'Každou chybu si zapíše. Až jich bude dost, řekne ti: <strong>„Teď je čas na bosse."</strong> Boss je složený jen z toho, co ti nejde.',
    hantec: 'Každú chybu si zapíše. Až jich bude dost, řekne ti: <strong>„Teď je čas na šichtu."</strong> Je v ní jen to, co ti nejde.',
  },
  guide_title_3: { pro: 'Velký test a kontrola', student: 'Finálka a kontrola', hantec: 'Finálka a kontrola' },
  guide_text_3: {
    pro: 'Když zvládneš celou sekci, čeká tě <strong>velký test</strong>. Zvládnutá slovesa ti appka za pár dní ještě <strong>zkontroluje</strong>, ať ti opravdu zůstanou.',
    student: 'Když dáš celou sekci, čeká tě <strong>finálka</strong>. Zvládnutá slovesa ti appka za pár dní <strong>prubne</strong>, ať fakt drží.',
    hantec: 'Když dáš celú sekci, čeká ťa <strong>finálka</strong>. Zmáknutá slovesa ti appka za pár dní <strong>prubne</strong>, ať fakt drží.',
  },
  guide_heading: { pro: 'Jak appka funguje', student: 'Jak to tu funguje', hantec: 'Jak to tu chodí' },
  guide_next: 'Dál',
  guide_skip: 'Přeskočit',
  guide_start: { pro: 'Začít první skupinou', student: 'Jdu na první skupinu 🚀', hantec: 'Du na první skupinu 🚀' },
  guide_fab: 'Jak to funguje',
  // Nabídka zkušebního týdne (free verze, po 2. dokončené skupině zdarma)
  trial_nudge_title: { pro: 'Odemkni si všech 106 sloves', student: 'Chceš odemknout všechno?', hantec: 'Chceš odemknót všecko?' },
  trial_nudge_sub: {
    pro: 'Skupiny zdarma ti jdou. Vyzkoušej na týden všech 24 skupin a 🚗 Car mode.',
    student: 'Skupiny zdarma dáváš. Zkus na týden všech 24 skupin + 🚗 Car mode.',
    hantec: 'Skupiny zadarmo gómeš. Prubni na týden všech 24 skupin aj 🚗 Car mode.',
  },
  trial_nudge_note: '7 dní zdarma, pak 49 Kč/měs. nebo 249 Kč/rok. Když do týdne zrušíš, nezaplatíš nic.',
  trial_nudge_go: { pro: 'Vyzkoušet týden zdarma', student: 'Jdu to zkusit 🔓', hantec: 'Du to prubnót 🔓' },
  trial_nudge_later: { pro: 'Teď ne', student: 'Teď ne', hantec: 'Enem ne' },
  trial_pill: { pro: 'Všech 106 sloves · 7 dní zdarma', student: 'Odemkni všechno · 7 dní zdarma', hantec: 'Odemkni všecko · 7 dní zadarmo' },
  trial_pill_close: 'Skrýt',
  trial_pill_sale: { pro: '🎄 Vánoční sleva −30 % na Premium', student: '🎄 −30 % na všechno do Vánoc', hantec: '🎄 −30 % na Premium do Ježíška' },
  sale_banner: '🎄 <strong>Vánoční sleva −30 %</strong> na roční i doživotní Premium — jen do Štědrého dne.',
  sale_price_yearly_html: '<s class="paywall-old-price">249 Kč</s>174,30 Kč<span class="paywall-period">/1. rok</span>',
  sale_price_lifetime_html: '<s class="paywall-old-price">449 Kč</s>314,30 Kč',
  sale_yearly_note: '7 dní zdarma · pak 174,30 Kč za první rok, dál 249 Kč/rok',
  sale_lifetime_note: 'jednorázově · vánoční cena platí do 24. 12.',
  // Pokrok učiteli mailem (odkaz z Teacher zone → e-mail učitele v localStorage)
  prog_menu: '📤 Poslat pokrok učiteli',
  prog_title: 'Poslat pokrok učiteli',
  prog_name_label: 'Tvoje jméno',
  prog_name_ph: 'Jan Novák',
  prog_email_label: 'E-mail učitele',
  prog_email_ph: 'ucitel@skola.cz',
  prog_preview_label: 'Tohle učitel dostane:',
  prog_mail_btn: '✉️ Otevřít v mailu',
  prog_copy_btn: '📋 Zkopírovat text',
  prog_mail_hint: 'Otevře se tvoje mailová aplikace s hotovou zprávou, stačí kliknout na Odeslat. Když se nic neotevře, zkopíruj text a pošli ho učiteli jinak.',
  prog_copied: 'Zkopírováno. Vlož text do zprávy učiteli.',
  prog_need_name: 'Napiš své jméno, ať učitel ví, od koho zpráva je.',
  prog_need_email: 'Zadej platný e-mail učitele.',
  prog_teacher_saved: (email) => `Hotovo! Svůj pokrok teď můžeš poslat učiteli (${email}) tlačítkem 📤 Poslat pokrok učiteli.`,
  prog_subject: (name) => `Pokrok v nepravidelných slovesech – ${name}`,
  prog_r_head: (name, date) => `📊 ${name} · nepravidelná slovesa · ${date}`,
  prog_r_known: (g, total, m, subs) => `✅ Umí: ${g} ze ${total} sloves · ${m} ze ${subs} skupin`,
  prog_r_mastered: 'Zvládnuté skupiny',
  prog_r_progress: 'Rozpracované skupiny',
  prog_r_problems: 'Problémová slovesa',
  prog_r_streak: (n) => `🔥 Série: ${n} ${t('plur_days_row', n)}`,
  prog_r_last: (when) => `🕒 Naposledy cvičil/a: ${when}`,
  prog_today: 'dnes',
  prog_yesterday: 'včera',
  prog_days_ago: (n) => `před ${n} dny`,
  prog_r_none: 'Zatím nic neprocvičeno.',
  prog_r_foot: 'Odesláno z ucseslovesa.cz',
  prog_link_bad_email: 'Zadejte platný e-mail.',
  prog_link_copied: 'Odkaz zkopírován, pošlete ho žákům.',
  // Krátká připomínka po delší pauze od cílovky (n = počet dní, vždy ≥ 10)
  slaba_remind_title: { pro: 'Cílovka na tebe čeká', student: 'Boss se nudí', hantec: 'Šichta čeká' },
  slaba_remind_line: {
    pro:     (n) => `Naposledy jsi ji dělal/a před ${n} dny. Pár minut a slabá místa zase zmenšíš.`,
    student: (n) => `Na bosse jsi nesáhl/a už ${n} ${n < 5 ? 'dny' : 'dní'}. Pět minut a je tvůj.`,
    hantec:  (n) => `Na šichtu si nesáhl už ${n} ${n < 5 ? 'dny' : 'dní'}. Pár minut a máš hotovo.`,
  },
  slaba_remind_line_never: {
    pro:     'Pořád ji máš nevyzkoušenou. Pár minut a uvidíš, kde ti to nejvíc drhne.',
    student: 'Bosse sis ještě nedal/a. Pět minut a zjistíš, co ti fakt nejde.',
    hantec:  'Šichtu si ešče neprubl. Pár minut a víš, kde to drhne.',
  },
  premium_badge: 'Premium',
  practice_cta: 'Procvič si to!',
  flash_hint: 'klikni pro otočení',
  auto_pick_group: 'Vyber alespoň jednu skupinu sloves.',
  auto_no_problem: 'Žádná problematická slovesa — všechno máš zvládnuté! 🎉',
  auto_empty: 'Vybrané skupiny neobsahují žádná slovesa.',
  auto_exit_btn: '⏏️ Exit',
  auto_exit_aria: 'Ukončit audio jízdu',
  auto_stop_btn: '⏸ Stop',
  auto_stop_aria: 'Pozastavit audio jízdu',
  auto_shuffled: '🔀 Zamícháno — začínáme 3 kola znovu.',
  auto_done: '🎉 Hotovo! 3 kola dokončena.',
  auto_round_toast: (r, total) => `Kolo ${r} / ${total} 🚀`,
  auto_progress: (r, total, i, n) => `Kolo ${r}/${total} · ${i}/${n}`,
  auto_zero_groups: '0 skupin',
  auto_selection: (g, v) => `${g} ${t('plur_groups', g)} · ${v} ${t('plur_verbs', v)}`,
  quiz_all_chip: 'Vše',
  quiz_pick_correct: (label) => `Vyber správný tvar (${label})`,
  quiz_fill_hint: (cs) => `Doplň past simple a past participle · <em>${cs}</em>`,
  quiz_cs3_hint: 'Doplň všechny tři tvary anglicky',
  quiz_correct_is: 'Správně:',
  theme_light: 'Světlý režim',
  theme_dark: 'Tmavý režim',
  sounds_on: 'Zvuky odpovědí: zapnuté',
  sounds_off: 'Zvuky odpovědí: vypnuté',
  backend_unavailable: 'Backend není dostupný.',
  login_first: 'Nejdřív se přihlas přes Google.',
  opening: 'Otevírám…',
  portal_no_customer: 'Předplatné nemáš přes Stripe (např. promo kód). Není co spravovat.',
  portal_error: 'Chyba při otevírání portálu: ',
  account_word: 'účet',
  sign_out_label: (name) => `Odhlásit (${name})`,
  sign_in_google: 'Přihlásit se přes Google',
  signed_in_aria: (name) => `Přihlášen jako ${name}. Kliknutím odhlásit.`,
  signed_in_title: (name) => `Přihlášen: ${name} — klikni pro odhlášení`,
  sign_in_short: 'Přihlásit',
  signing_in: 'Přihlašuji…',
  login_failed: 'Přihlášení selhalo: ',
  promo_errors: () => ({
    not_found: 'Tento kód neznáme. Zkontroluj překlepy.',
    inactive: 'Kód je deaktivovaný.',
    expired: 'Kód už vypršel.',
    exhausted: 'Kód byl vyčerpán — všechna místa obsazená.',
    already_redeemed: 'Tento kód už jsi jednou uplatnil(a).',
    already_premium: 'Premium už máš zaplacené — kód nepotřebuješ. 🙂',
    invalid_code_format: 'Kód má špatný formát.',
    no_user: 'Nejdřív se prosím přihlas přes Google.',
    no_backend: 'Backend není dostupný. Zkus to později.',
    network: 'Síťová chyba. Zkus to za chvíli.',
  }),
  promo_enter: 'Zadej kód.',
  promo_checking: 'Ověřuji…',
  promo_error_prefix: 'Chyba: ',
  promo_ok_msg: 'Kód uplatněn! 🎉 Premium je tvoje.',
  promo_ok_toast: '🎉 Kód uplatněn — všechny skupiny jsou tvoje!',
  loading: 'Načítám…',
  backend_wait: 'Backend zatím není dostupný. Zkus to prosím za chvíli.',
  checkout_error: 'Chyba při zahájení platby: ',
  session_expired: 'Tvoje přihlášení vypršelo. Přihlas se prosím znovu přes Google a zkus to ještě jednou.',
  pw_already_premium: 'Premium už máš aktivní 🎉 Není potřeba platit znovu.',
  sync_titles: () => ({
    idle: 'cloud sync vypnutý',
    'signing-in': 'přihlašování…',
    syncing: 'synchronizace…',
    synced: 'synchronizováno',
    error: 'chyba synchronizace',
  }),
  signout_confirm: 'Opravdu se chceš odhlásit?',
  dialect_ame: 'Varianta: americká (AmE)',
  dialect_bre: 'Varianta: britská (BrE)',

  // --- Teacher zone (generátor testů) ---
  teacher_pick_all: 'vybrat vše',
  teacher_pick_none: 'zrušit',
  teacher_selected: (n, g) =>
    `Vybráno: ${n} ${n === 1 ? 'sloveso' : n >= 2 && n <= 4 ? 'slovesa' : 'sloves'} · ${g} ${g === 1 ? 'skupina' : g >= 2 && g <= 4 ? 'skupiny' : 'skupin'}`,
  teacher_none_selected: 'Vyber aspoň jednu skupinu sloves.',
  teacher_test_title: 'Nepravidelná slovesa — test',
  teacher_xmas_title: 'Vánoční písemka — nepravidelná slovesa',
  teacher_xmas_card_title: 'Vánoční písemka',
  teacher_xmas_card_desc: '20 sloves, která se hodí k Vánocům: bring, give, buy, sing, eat… Funguje na papír i jako digitální test.',
  teacher_pdf_busy: '⏳ Připravuji PDF…',
  teacher_pdf_error: 'PDF se nepodařilo vytvořit. Zkuste to znovu, nebo použijte Vytisknout → Uložit jako PDF.',
  teacher_pdf_filename: 'test-nepravidelna-slovesa',
  teacher_xmas_selected: (n) => `Vánoční výběr: ${n} sloves 🎄 (kliknutím na skupinu přepneš na vlastní výběr)`,
  teacher_xmas_line: 'Vánoční výběr sloves 🎄',
  dt_xmas_title: 'Vánoční test',
  dt_xmas_hello: 'Jsem Santa a dneska tě vyzkouším z nepravidelných sloves. Když to zvládneš, jdeš na seznam hodných dětí! 🎁',
  dt_xmas_ready: 'Santa zapřahá soby… 🦌',
  dt_xmas_go: 'Hodně štěstí! 🍀',
  dt_xmas_bye: "Well done, you've finished the test! Merry Christmas and lots of presents under the tree! 🎄🎁",
  settings_snow_name: 'Sníh',
  settings_snow_on: 'Zapnutý — klikni pro vypnutí',
  settings_snow_off: 'Vypnutý — klikni pro zapnutí',
  teacher_key_title: 'Nepravidelná slovesa — klíč pro učitele',
  teacher_variant: (v) => `Varianta ${v}`,
  teacher_name: 'Jméno:',
  teacher_class: 'Třída:',
  teacher_date: 'Datum:',
  teacher_score: 'Body:',
  teacher_grade: 'Známka:',
  teacher_col_num: '№',
  teacher_col_inf: 'Infinitiv',
  teacher_col_past: 'Past simple',
  teacher_col_pp: 'Past participle',
  teacher_col_cs: 'Česky',
  teacher_instr_inf2: 'Doplň minulý čas (past simple) a příčestí minulé (past participle).',
  teacher_instr_cs3: 'Doplň všechny tři tvary slovesa podle českého překladu.',
  teacher_instr_missing: 'Doplň chybějící tvar v každém řádku.',
  teacher_instr_choice: 'Zakroužkuj správnou dvojici tvarů (past simple – past participle).',
  teacher_groups_label: 'Skupiny: ',
  teacher_groups_mix: (g) => `mix z ${g} skupin`,
  teacher_domain: 'ucseslovesa.cz',
  teacher_footer: 'ucseslovesa.cz — appka, se kterou se tvoje třída naučí nepravidelná slovesa',
  teacher_key_correct: 'Správné odpovědi (u sloves s více tvary platí kterýkoli uvedený):',
  teacher_limit_print: (txt) => `⏱ časový limit: ${txt}`,
  teacher_limit_print_word: (txt) => `⏱ ${txt} na sloveso`,

  // --- Digitální test (sdílený odkaz + kód o odevzdání) ---
  dt_copied: 'Odkaz zkopírován 📋',
  dt_copy_fail: 'Kopírování se nepovedlo — označ odkaz a zkopíruj ručně.',
  dt_premium_blocked: 'Vybrané skupiny jsou nad rámec bezplatné verze — odemkni Premium, nebo vyber jen skupiny zdarma.',

  dt_intro_sub: (n) => `${n} ${n === 1 ? 'otázka' : n >= 2 && n <= 4 ? 'otázky' : 'otázek'} · po dokončení dostaneš kód pro učitele`,
  dt_name_missing: 'Vyplň prosím jméno, ať tě učitel pozná.',
  dt_attempt_note: (n) => (n > 1 ? `Tohle je tvůj ${n}. pokus — v kódu to učitel uvidí.` : ''),
  dt_countdown_ready: 'Připrav se…',
  dt_countdown_go: 'Hodně štěstí! 🍀',
  review_typed: (s) => `Tvoje odpověď: ${s}`,
  review_skipped: 'Nestihl jsi odpovědět',

  dt_code_attempt: (n) => `${n}. pokus`,
  dt_code_copied: 'Kód zkopírován 📋',
  dt_bad_link: 'Odkaz na test je poškozený nebo už neplatí. Popros učitele o nový.',

  dt_verify_col_name: 'Jméno',
  dt_verify_col_score: 'Skóre',
  dt_verify_col_attempt: 'Pokus',
  dt_verify_col_state: 'Stav',
  dt_verify_col_wrong: 'Chybné odpovědi',
  dt_verify_timeout: 'Vypršel časový limit — test se odevzdal automaticky',
  dt_time_up: '⏱ Čas vypršel — test byl odevzdán.',
  dt_secs: (s) => `${s} ${s === 1 ? 'sekundu' : s >= 2 && s <= 4 ? 'sekundy' : 'sekund'}`,
  dt_mins: (m) => `${m} ${m === 1 ? 'minutu' : m >= 2 && m <= 4 ? 'minuty' : 'minut'}`,
  dt_limit_note_test: (txt) => `⏱ Na celý test máš ${txt}.`,
  dt_limit_note_word: (txt) => `⏱ Na každé sloveso máš ${txt} — pak se otázka uzavře.`,
  dt_verify_no_mistakes: 'bez chyby',
  dt_verify_blank: 'nevyplněno',
  dt_verify_ok: '✅ platný',
  dt_verify_bad: '❌ nesedí',
  dt_verify_verified: 'jméno z účtu Google',
  dt_verify_empty: 'Vlož aspoň jeden kód.',
  dt_verify_no_test: 'Vlož kód testu — nebo rovnou odkaz, který jsi poslal žákům. Kódy se ověřují proti němu.',
  dt_verify_bad_hint: 'Kód nesedí k žádnému testu vytvořenému na tomhle zařízení. Zkontroluj, že v poli nahoře je ten test, ze kterého kód pochází.',
  dt_verify_summary: (ok, total) => `Platných ${ok} z ${total}`,
};

// Česká koncovka přídavného jména pro počítaná "slovesa" (stř. rod mn. č.):
// 1 → -é, 2–4 → -á, 0 / 5+ → -ých. Jazykové mutace dodají v packu vlastní
// verze textů, které tuhle češtinu nepotřebují.
function czAdj(n, stem) {
  if (n === 1) return stem + 'é';
  if (n >= 2 && n <= 4) return stem + 'á';
  return stem + 'ých';
}

// Cesta zákazníka (admin → Přehled): každý krok se z jednoho zařízení nahlásí
// jen jednou za život — backend si ukládá jen denní součty, žádné ID.
const FUNNEL_EVENTS = { lesson_started: 'lesson', paywall_shown: 'paywall', checkout_started: 'checkout' };
function funnelStep(step) {
  try {
    const k = 'fnl_' + step;
    if (localStorage.getItem(k)) return;
    localStorage.setItem(k, '1');
    const body = JSON.stringify({ s: step, l: LANG === 'pl' ? 'pl' : 'cs' });
    const url = BACKEND_URL + '/f';
    if (!(navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' })))) {
      fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'text/plain' }, keepalive: true }).catch(() => {});
    }
  } catch {}
}

// Plausible custom event helper — safe to call even if script blocked / not loaded
function track(eventName, props) {
  if (FUNNEL_EVENTS[eventName]) funnelStep(FUNNEL_EVENTS[eventName]);
  try {
    if (typeof window.plausible === 'function') {
      window.plausible(eventName, props ? { props } : undefined);
    }
  } catch {}
}

// Vrátí definici textu pro klíč — jazyková mutace (window.LANG_PACK.texts) má
// přednost před českým zdrojem v TEXTS. Hodnota v packu smí být prostý řetězec,
// funkce, pole (pool) i objekt se stylovými variantami jako v TEXTS.
function resolveTextEntry(key) {
  const pack = window.LANG_PACK;
  if (pack && pack.texts && key in pack.texts) return pack.texts[key];
  return TEXTS[key];
}

function t(key, ...args) {
  const entry = resolveTextEntry(key);
  if (entry === undefined || entry === null) return key;
  // Objekt (a ne pole) = stylové varianty { pro, student, hantec }.
  // Cokoli jiného (řetězec, funkce, pole) se použije pro všechny styly.
  let v = (typeof entry === 'object' && !Array.isArray(entry))
    ? (entry[state.style] ?? entry.pro)
    : entry;
  if (typeof v === 'function') return v(...args);
  if (Array.isArray(v)) {
    // Phrase pool — pick random. Filter out {name}-templated lines if no signed-in user.
    const firstName = (state.user && state.user.displayName)
      ? state.user.displayName.split(' ')[0]
      : null;
    const usable = firstName ? v : v.filter((s) => !/\{name\}/.test(s));
    const pool = usable.length ? usable : v;
    let picked = pool[Math.floor(Math.random() * pool.length)];
    if (firstName) picked = picked.replace(/\{name\}/g, firstName);
    return picked;
  }
  return v;
}

// First-login tone picker modal
function openToneModal() {
  const modal = document.getElementById('tone-modal');
  if (!modal) return;
  const btnPro = document.getElementById('tone-pick-pro');
  const btnStudent = document.getElementById('tone-pick-student');
  const btnHantec = document.getElementById('tone-pick-hantec');
  if (!btnPro || !btnStudent) return;
  const pick = (chosen) => {
    state.style = chosen;
    localStorage.setItem('style', chosen);
    localStorage.setItem('styleAsked', 'true');
    $$('.menu-style-btn').forEach((b) => b.classList.toggle('active', b.dataset.style === state.style));
    applyStyleTexts();
    try { cloud.pushSoon && cloud.pushSoon(); } catch (_) {}
    try { track('style_picked', { style: chosen }); } catch (_) {}
    closeToneModal();
    const styleLabels = t('style_names');
    toast(styleLabels[chosen] || styleLabels.pro, 'success', 2200);
  };
  btnPro.onclick = () => pick('pro');
  btnStudent.onclick = () => pick('student');
  if (btnHantec) btnHantec.onclick = () => pick('hantec');
  modal.classList.remove('hidden');
  requestAnimationFrame(() => modal.classList.add('visible'));
}
function closeToneModal() {
  const modal = document.getElementById('tone-modal');
  if (!modal) return;
  modal.classList.remove('visible');
  setTimeout(() => modal.classList.add('hidden'), 200);
}

function applyStyleTexts() {
  // Update all static elements tagged with data-tone="<key>"
  document.querySelectorAll('[data-tone]').forEach((el) => {
    el.textContent = t(el.dataset.tone);
  });
  document.querySelectorAll('[data-tone-html]').forEach((el) => {
    el.innerHTML = t(el.dataset.toneHtml);
  });
  // Re-render dynamic views that might be currently visible
  if (state.data) {
    if (state.currentView === 'lesson' && !state.lesson) renderLessonPicker();
  }
}

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

// ---------- Utilities ----------
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pickForm(verb, which, dialect) {
  if (dialect === 'AmE') {
    if (which === 'past' && verb.pastAm) return verb.pastAm;
    if (which === 'pp' && verb.ppAm) return verb.ppAm;
  }
  return verb[which];
}

// Normalize the student's input so common slips don't get penalized:
//   - leading/trailing whitespace
//   - leading/trailing punctuation (!? . , ; :)
//   - any letter case
//   - multiple/inconsistent internal whitespace
function normalizeAnswerInput(s) {
  return String(s || '')
    .trim()
    .replace(/^[\s.,;:!?'"()-]+|[\s.,;:!?'"()-]+$/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

// Break student's input into individual verb-form tokens, treating any of these
// as separators between forms: whitespace, comma, semicolon, slash, ampersand, "and"
function tokensFromAnswer(s, { stripInfinitiveTo = false } = {}) {
  let norm = normalizeAnswerInput(s);
  // Optionally drop leading "to " — only valid for infinitive forms ("to begin" → "begin")
  if (stripInfinitiveTo) norm = norm.replace(/^to\s+/, '');
  return norm.split(/[\s,;/&]+|\band\b/).filter(Boolean);
}

// Build the set of "acceptable form strings" for a given slot (inf/past/pp).
// Each may itself contain "/" meaning a verb has multiple required forms
// (e.g. be: past = "was/were" — student should write both).
function acceptableFormsFor(verb, which, dialect) {
  const forms = [];
  if (which === 'inf') {
    forms.push(verb.inf);
    return forms;
  }
  forms.push(pickForm(verb, which, dialect));
  [verb.past, verb.pastAm, verb.pastAlt, verb.pp, verb.ppAm, verb.ppAlt]
    .filter(Boolean)
    .forEach((f) => {
      if (which === 'past' && (f === verb.past || f === verb.pastAm || f === verb.pastAlt)) forms.push(f);
      if (which === 'pp' && (f === verb.pp || f === verb.ppAm || f === verb.ppAlt)) forms.push(f);
    });
  return forms;
}

// True when the student's typed answer matches one of the acceptable forms.
// Multi-token forms (like "was/were"): student must include ALL tokens, but the
// order and separators are free — "was/were", "were/was", "was, were",
// "was were", "were,was", "was; were" all match.
function isAnswerCorrect(input, verb, which, dialect) {
  const inputTokens = tokensFromAnswer(input, { stripInfinitiveTo: which === 'inf' });
  if (inputTokens.length === 0) return false;
  const forms = acceptableFormsFor(verb, which, dialect);
  for (const form of forms) {
    const expected = form.split('/').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (inputTokens.length !== expected.length) continue;
    const a = [...inputTokens].sort();
    const b = [...expected].sort();
    if (a.every((t, i) => t === b[i])) return true;
  }
  return false;
}

// Back-compat shim: some legacy spots still call allAcceptableForms().has(value).
// Keep it returning a Set of the simple (single-token) acceptable forms so
// callers that only check single-form correctness still work.
function allAcceptableForms(verb, which, dialect) {
  const set = new Set();
  acceptableFormsFor(verb, which, dialect).forEach((f) => {
    f.split('/').forEach((x) => set.add(x.trim().toLowerCase()));
  });
  return set;
}

function flattenVerbs(data, onlySections = null) {
  const out = [];
  data.sections.forEach((sec) => {
    sec.subsections.forEach((sub) => {
      if (onlySections && onlySections.size > 0 && !onlySections.has(sub.id)) return;
      sub.verbs.forEach((v) =>
        out.push({ ...v, subId: sub.id, subRule: sub.rule, subPattern: sub.pattern, mainTitle: sec.title })
      );
    });
  });
  return out;
}

// Phonetic overrides for homographs whose past/pp spelling matches the
// infinitive but pronounces differently. TTS reads literal letters, so we
// substitute a phonetic spelling for the audio only. UI text is unchanged.
//   read /riːd/  → past/pp /rɛd/  → spell as "red"
// Respellingy pro TTS. Hlas čte psanou podobu, takže u homografů mu podstrčíme
// jinak zapsané slovo se stejnou výslovností. Na displeji zůstává originál —
// mění se jen to, co jde do speechSynthesis.
const PHON_PAST_PP = { read: 'red' };
// „tear" (trhat) je homograf se slzou: hlasy ho čtou /tɪə/ místo /tɛː/.
// „tare" je reálné slovo s přesně správnou výslovností — /tɛː/ v BrE, /ter/ v AmE.
const PHON_INF = { tear: 'tare' };
function phon(word) {
  if (!word) return word;
  const key = String(word).toLowerCase().trim();
  return PHON_PAST_PP[key] || word;
}
function phonInf(word) {
  if (!word) return word;
  const key = String(word).toLowerCase().trim();
  return PHON_INF[key] || word;
}

// ---------- TTS voice selection ----------
// Some platforms (older Android without Google English TTS data, Windows
// without an English language pack, occasionally Firefox) ignore `utter.lang`
// and use the system default voice, which for Czech users means English text
// gets read with Czech phonetics ("written" → [vrɪtːɛn]). Mitigation: pick an
// explicit English voice from getVoices() when one is available, and warn the
// user once when no English voice exists at all.
function _allVoices() {
  if (!('speechSynthesis' in window)) return [];
  try { return window.speechSynthesis.getVoices() || []; } catch (_) { return []; }
}

// macOS a Chrome nabízí i „hlasy pro zábavu" (Grandma, Rocko, Bells…), které
// znějí komicky. Jméno hlasu jimi vždycky začíná, takže kotvíme na začátek.
const NOVELTY_VOICE_RE = /^(grandma|grandpa|rocko|flo|eddy|reed|sandy|shelley|bells|trinoids|albert|bad news|good news|bahh|boing|bubbles|cellos|jester|organ|superstar|whisper|zarvox|wobble|deranged|hysterical|junior|ralph|fred|kathy|princess)\b/i;

// Ze všech anglických hlasů vybereme nejvhodnější podle skóre. Lokální hlas má
// přednost před síťovým („Google …"): síťový potřebuje připojení a při jeho
// výpadku Chrome spadne na výchozí hlas systému — na českém Windows tedy
// anglické slovo přečte česky.
function pickEnglishVoice(lang) {
  const voices = _allVoices();
  if (!voices.length) return null;
  const wanted = (lang || 'en-GB').toLowerCase();
  const region = wanted.split('-')[1] || '';
  const enVoices = voices.filter((v) => (v.lang || '').toLowerCase().startsWith('en'));
  if (!enVoices.length) return null;
  const score = (v) => {
    const l = (v.lang || '').toLowerCase();
    let s = 0;
    if (l === wanted) s += 8;                            // přesně en-GB / en-US
    else if (region && l.startsWith('en-' + region)) s += 6;
    if (v.localService) s += 4;                          // offline, bez výpadků
    if (v.default) s += 2;                               // volba uživatele v systému
    if (NOVELTY_VOICE_RE.test(v.name || '')) s -= 5;
    return s;
  };
  return enVoices.slice().sort((a, b) => score(b) - score(a))[0];
}

// Chromium plní getVoices() asynchronně. Když student klikne na sloveso dřív,
// než se seznam načte, zůstane utterance bez hlasu a prohlížeč sáhne po
// výchozím hlase systému — na české Windows tedy anglické slovo přečte česky.
// Proto s prvním vyslovením počkáme, až seznam dorazí (max ~250 ms).
// Když už hlasy jsou (Safari je plní synchronně), voláme rovnou, aby se
// nepřerušil řetěz uživatelského gesta, který iOS pro první speak() vyžaduje.
function whenVoicesReady(run) {
  if (_allVoices().length) { run(); return; }
  let fired = false;
  const go = () => { if (fired) return; fired = true; run(); };
  try { window.speechSynthesis.addEventListener('voiceschanged', go, { once: true }); } catch (_) {}
  setTimeout(go, 250);
}

let _noEnVoiceWarned = false;
function _checkEnglishVoiceAvailable() {
  if (_noEnVoiceWarned) return;
  if (localStorage.getItem('noEnVoiceWarned') === 'true') { _noEnVoiceWarned = true; return; }
  const voices = _allVoices();
  if (!voices.length) return; // not loaded yet — try again later
  const hasEn = voices.some((v) => (v.lang || '').toLowerCase().startsWith('en'));
  if (hasEn) { _noEnVoiceWarned = true; return; }
  const ua = navigator.userAgent || '';
  let hint = t('tts_missing');
  if (/Android/i.test(ua)) hint += t('tts_android');
  else if (/iPad|iPhone|iPod/.test(ua)) hint += t('tts_ios');
  else if (/Windows/i.test(ua)) hint += t('tts_windows');
  else hint += t('tts_other');
  if (typeof toast === 'function') toast(hint, 'info', 9000);
  else console.warn('[tts]', hint);
  localStorage.setItem('noEnVoiceWarned', 'true');
  _noEnVoiceWarned = true;
}

// getVoices() is async on Chromium — fires 'voiceschanged' once the list loads.
// Some Android WebViews never fire it, so also probe on a short timeout.
if ('speechSynthesis' in window) {
  try {
    window.speechSynthesis.addEventListener('voiceschanged', () => _checkEnglishVoiceAvailable());
  } catch (_) {}
  setTimeout(() => _checkEnglishVoiceAvailable(), 1500);
  setTimeout(() => _checkEnglishVoiceAvailable(), 4000);
}

function speak(text, dialect) {
  if (!('speechSynthesis' in window)) return;
  whenVoicesReady(() => {
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = dialect === 'AmE' ? 'en-US' : 'en-GB';
    const v = pickEnglishVoice(utter.lang);
    if (v) utter.voice = v;
    utter.rate = 0.9;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utter);
  });
}

// ============================================================
// UI cue sounds (Web Audio API — no external assets).
// - 'correct' → glass-chime triad (sound #5 from sounds-preview.html)
// - 'wrong'   → soft pop bubble    (sound #6)
// - 'streak'  → gentle C-major chord (sound #7) — plays on 3+ correct in a row
// Sounds are subtle (low gain, short) and respect state.soundEffects.
// ============================================================
let _audioCtx = null;
function getAudioCtx() {
  if (_audioCtx) return _audioCtx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    _audioCtx = new AC();
    return _audioCtx;
  } catch (_) {
    return null;
  }
}

function playUiSound(kind) {
  if (!state.soundEffects) return;
  const ctx = getAudioCtx();
  if (!ctx) return;

  const schedule = () => {
    const t0 = ctx.currentTime;
    const playTone = (freq, peak, dur, attack = 0.005) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = freq;
      o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.start(t0);
      o.stop(t0 + dur + 0.05);
    };

    if (kind === 'correct') {
      playTone(1760, 0.22, 0.55);
      playTone(3520, 0.08, 0.55);
      playTone(5000, 0.04, 0.55);
    } else if (kind === 'wrong') {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(200, t0);
      o.frequency.exponentialRampToValueAtTime(600, t0 + 0.06);
      o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.22, t0 + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.08);
      o.start(t0);
      o.stop(t0 + 0.1);
    } else if (kind === 'streak') {
      [523.25, 659.25, 783.99].forEach((f) => playTone(f, 0.16, 0.25, 0.01));
    }
  };

  // Browsers (esp. Safari) keep the AudioContext suspended until a user gesture
  // resumes it. resume() is async — if we schedule oscillators before the
  // promise settles, they're silently dropped. Await the resume, then play.
  if (ctx.state === 'suspended') {
    const p = ctx.resume();
    if (p && typeof p.then === 'function') p.then(schedule, () => {});
    else schedule();
  } else {
    schedule();
  }
}

// One-time global audio unlock: ensure the AudioContext is created + resumed
// inside a real user gesture, so the first feedback sound actually plays.
// Subsequent playUiSound calls reuse the warmed context.
function _unlockAudio() {
  const ctx = getAudioCtx();
  if (!ctx) return;
  if (ctx.state === 'suspended') { try { ctx.resume(); } catch (_) {} }
}
window.addEventListener('pointerdown', _unlockAudio, { once: true, capture: true });
window.addEventListener('keydown', _unlockAudio, { once: true, capture: true });
window.addEventListener('touchstart', _unlockAudio, { once: true, capture: true });

// Highlight the segment of `word` between indices [start, end). When called with
// the legacy Set-based vowelSet (back-compat), fall back to highlighting the
// first vowel char — but all production call sites now pass a [start, end) range
// produced by inferVowels(), which marks the actually changing region across
// the three forms (inf / past / pp).
function highlightVowel(word, range) {
  if (!word) return '';
  if (Array.isArray(range)) {
    // Empty array → no highlight at all (explicit override)
    if (range.length === 0) return word;
    // Multi-range form: [[s,e], [s,e], ...] — non-contiguous highlights
    if (Array.isArray(range[0])) {
      const sorted = range
        .filter((r) => Array.isArray(r) && r.length === 2 && r[0] != null && r[1] != null && r[0] < r[1] && r[0] >= 0 && r[1] <= word.length)
        .sort((a, b) => a[0] - b[0]);
      if (sorted.length === 0) return word;
      let out = '';
      let pos = 0;
      for (const [s, e] of sorted) {
        if (s < pos) continue; // skip overlap
        out += word.slice(pos, s) + `<span class="vowel">${word.slice(s, e)}</span>`;
        pos = e;
      }
      out += word.slice(pos);
      return out;
    }
    // Single range [s, e)
    const [s, e] = range;
    if (s == null || e == null || s >= e || s < 0 || e > word.length) return word;
    return word.slice(0, s) + `<span class="vowel">${word.slice(s, e)}</span>` + word.slice(e);
  }
  // Legacy fallback (Set of vowel chars) — highlight first matching vowel.
  if (range && typeof range.has === 'function') {
    const lower = word.toLowerCase();
    for (let i = 0; i < word.length; i++) {
      if (range.has(lower[i])) {
        return word.slice(0, i) + `<span class="vowel">${word[i]}</span>` + word.slice(i + 1);
      }
    }
  }
  return word;
}

// Compute the [start, end) range in each form (inf/past/pp) covering the
// segment that actually CHANGES across the three forms. Uses longest common
// prefix + suffix; whatever is left in the middle gets highlighted. For verbs
// where all three forms are identical (cut/cut/cut) nothing is highlighted.
// For wholly irregular verbs without any common edge (be/was-were/been,
// go/went/gone) the entire form is highlighted, which is the honest answer.
function diffRanges(forms) {
  const arr = forms.map((f) => String(f || ''));
  // All identical (case-insensitive) → no highlight
  const norm = arr.map((s) => s.toLowerCase());
  if (norm.every((s) => s === norm[0])) return arr.map(() => [0, 0]);
  // Common prefix across ALL forms
  let pre = 0;
  const minLen = Math.min(...arr.map((s) => s.length));
  while (pre < minLen && arr.every((s) => s[pre].toLowerCase() === arr[0][pre].toLowerCase())) pre++;
  // Common suffix (cannot overlap the prefix in any string)
  let suf = 0;
  while (
    arr.every((s) => s.length - suf > pre) &&
    arr.every((s) => s[s.length - 1 - suf].toLowerCase() === arr[0][arr[0].length - 1 - suf].toLowerCase())
  ) suf++;
  return arr.map((s) => [pre, s.length - suf]);
}

// Returns { infV, pastV, ppV } where each value is a [start, end) range used by
// highlightVowel(). Uses the dialect-resolved past/pp forms so AmE highlights
// line up with the actually displayed word (e.g. learn/learned/learned).
function inferVowels(verb, dialect) {
  const d = dialect || (state && state.dialect) || 'BrE';
  const inf = verb.inf || '';
  const past = pickForm(verb, 'past', d) || '';
  const pp = pickForm(verb, 'pp', d) || '';
  const [infR, pastR, ppR] = diffRanges([inf, past, pp]);
  // Per-verb override: verb.hl = { inf?: ranges, past?: ranges, pp?: ranges }
  // where `ranges` is either a single [s,e] or an array of [s,e] for non-contiguous
  // highlights, or [] to disable highlighting entirely for that form.
  const hl = verb && verb.hl;
  if (hl && typeof hl === 'object') {
    return {
      infV: hl.inf !== undefined ? hl.inf : infR,
      pastV: hl.past !== undefined ? hl.past : pastR,
      ppV: hl.pp !== undefined ? hl.pp : ppR,
    };
  }
  return { infV: infR, pastV: pastR, ppV: ppR };
}

// ---------- View switching ----------
function setView(view) {
  // Guard: a missing/unknown view used to wipe every .view and then throw on
  // null.classList.add, leaving the user on a blank page.
  const target = view ? document.getElementById(`view-${view}`) : null;
  if (!target) return;
  state.currentView = view;
  // Remember last view across reloads so refresh keeps the user where they were.
  try { localStorage.setItem('lastView', view); } catch (_) {}
  $$('.view').forEach((v) => v.classList.remove('active'));
  target.classList.add('active');
  // Switching top-level view ends any active practice session — otherwise the
  // mobile "hidden header" chrome could linger on a non-lesson view.
  document.body.classList.remove('practicing');
  // Odchod ze zadaného testu → kvíz se vrátí do běžného stavu (jinak by zůstala
  // schovaná nastavovací obrazovka a viset testový režim).
  if (view !== 'quiz' && state.quiz.test) {
    dtStopTimer();
    dtStopCountdown();
    state.quiz.test = null;
    document.body.classList.remove('dt-xmas');
    $('#dt-intro')?.classList.add('hidden');
    $('#dt-result')?.classList.add('hidden');
    $('.quiz-setup')?.classList.remove('hidden');
  }
  markActiveMenuItem();
  $('#menu-dropdown').classList.remove('open');
  $('#menu-btn').setAttribute('aria-expanded', 'false');
  window.scrollTo({ top: 0, behavior: 'instant' });
}

// Zvýrazní v menu položku odpovídající aktuálnímu view (state.currentView).
function markActiveMenuItem() {
  $$('.menu-item[data-view]').forEach((b) => {
    const isActive = b.dataset.view === state.currentView;
    b.classList.toggle('menu-item-active', isActive);
    if (isActive) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
}

// Valid views that can be restored on reload. Keep in sync with #view-* sections.
const RESTORABLE_VIEWS = new Set(['lesson', 'browse', 'flashcards', 'quiz', 'auto', 'teacher']);

// ============================================================
// LESSON (guided 3-stage flow)
// ============================================================

function renderLessonPicker() {
  ensurePickerBanners(); // shared row that holds resume-card + slaba-mista-tile
  renderResumeCard();
  renderSlabaMistaTile();
  renderTryAppTile();
  finalizePickerBanners();
  renderXmasQuizBanner();
  renderTrialPill();
  renderProgressSendRow();
  const c = $('#lesson-groups');
  c.innerHTML = '';
  let subIdx = 0;
  const totalSubs = state.data.sections.reduce((n, s) => n + s.subsections.length, 0);
  const sectionEmojis = { '1.0.0': '🎯', '2.0.0': '🌀', '3.0.0': '⚡' };
  state.data.sections.forEach((sec) => {
    // Section-review chip in header (right side) — always visible, visuals change with mastery
    const allSecMastered = sec.subsections.every((sub) =>
      sub.verbs.every((v) => state.progress[v.inf]?.status === 'green')
    );
    const totalVerbs = sec.subsections.reduce((n, ss) => n + ss.verbs.length, 0);
    const sectionLocked = !state.premium && sec.subsections.some((sub) => !isFreeSub(sub.id));
    const icon = allSecMastered ? '🏆' : t('slaba_icon');
    const chipLabel = allSecMastered ? t('chip_mastered') : t('chip_default');
    const chipTitle = allSecMastered
      ? t('chip_title_mastered', Math.min(totalVerbs, BIG_TEST_MAX))
      : t('chip_title_default');

    const h = document.createElement('h3');
    h.className = 'lesson-sec-title';
    const emoji = sectionEmojis[sec.id] || '📚';
    h.innerHTML = `
      <span class="lesson-sec-emoji">${emoji}</span>
      <span class="lesson-sec-text">
        <span class="lesson-sec-num">${sec.id}</span>
        <span class="lesson-sec-name">${sec.title}</span>
      </span>
      <button type="button" class="section-review-chip${allSecMastered ? ' mastered' : ''}${sectionLocked ? ' locked' : ''}" title="${chipTitle}">
        <span class="section-review-chip-icon">${icon}</span>
        <span class="section-review-chip-label">${chipLabel}</span>
        ${sectionLocked ? '<span class="section-review-chip-lock">🔒</span>' : ''}
      </button>
    `;
    c.appendChild(h);
    h.querySelector('.section-review-chip').addEventListener('click', (e) => {
      e.stopPropagation();
      if (sectionLocked) {
        const lockedSub = sec.subsections.find((s) => !isFreeSub(s.id));
        showPaywall(lockedSub);
        return;
      }
      startSectionReview(sec);
    });
    sec.subsections.forEach((sub) => {
      const hue = Math.round((subIdx / totalSubs) * 360);
      subIdx++;
      const card = document.createElement('button');
      card.className = 'group-card';
      card.type = 'button';
      card.dataset.sub = sub.id;
      card.style.setProperty('--sub-hue', hue);
      const progress = subProgress(sub);
      const subProgressEntries = sub.verbs.map((v) => state.progress[v.inf]);
      const allMastered = subProgressEntries.every((p) => p?.status === 'green');
      // Weakened medal: the group HAD the medal (everything was green) and the
      // only thing breaking it now are verbs that slipped out of green. Any
      // never-mastered verb (no progress / never green / no slip tag) means the
      // medal was never earned, so no weak medal either.
      const medalWeak = !allMastered &&
        subProgressEntries.some((p) => p?.slippedAt) &&
        subProgressEntries.every((p) => p?.status === 'green' || p?.slippedAt);
      if (allMastered) card.classList.add('group-card-mastered');
      else if (medalWeak) card.classList.add('group-card-medal-weak');
      const isLocked = !state.premium && !isFreeSub(sub.id);
      if (isLocked) card.classList.add('group-card-locked');
      const previewVerbs = sub.verbs.slice(0, 8);
      const previewHtml = previewVerbs.map((v) => `
        <span class="group-preview-verb">
          <span class="group-preview-emoji">${v.emoji || '·'}</span>
          <span class="group-preview-inf">${v.inf}</span>
        </span>
      `).join('');
      card.innerHTML = `
        ${allMastered ? `<span class="group-medal" title="${t('medal_all')}">🏅</span>` : ''}
        ${medalWeak ? `<span class="group-medal group-medal-weak" title="${t('medal_weak')}">🏅</span>` : ''}
        ${isLocked ? `<span class="group-lock" title="${t('lock_premium')}">🔒</span>` : ''}
        <div class="group-card-top">
          <span class="subsection-id">${sub.id}</span>
          <span class="subsection-pattern">${sub.pattern}</span>
        </div>
        <div class="group-preview" aria-hidden="true">${previewHtml}</div>
        <div class="group-card-meta">
          <span>${sub.verbs.length} ${t('plur_verbs', sub.verbs.length)}</span>
          ${progress.green ? `<span class="dot green" title="${t('stat_green')}: ${progress.green}"></span>${progress.green}` : ''}
          ${progress.yellow ? `<span class="dot yellow" title="${t('stat_yellow')}: ${progress.yellow}"></span>${progress.yellow}` : ''}
          ${progress.red ? `<span class="dot red" title="${t('stat_red')}: ${progress.red}"></span>${progress.red}` : ''}
        </div>
      `;
      card.addEventListener('click', () => {
        if (isLocked) { showPaywall(sub); return; }
        // If student already worked on this group, offer "all" vs "problematic"
        const hasPrior = sub.verbs.some((v) => state.progress[v.inf]?.status);
        if (hasPrior) openGroupStartChoice(sub);
        else startLesson(sub);
      });
      c.appendChild(card);
    });
  });
  // Shrink pattern font if it overflows the available space
  requestAnimationFrame(() => {
    c.querySelectorAll('.group-card-top .subsection-pattern').forEach((el) => {
      if (el.scrollWidth > el.clientWidth + 1) el.classList.add('is-small');
    });
  });
  maybeHighlightBonusSub();
}

// One-time nudge: group 1.2.5 is free, but in the picker it sits surrounded by
// locked cards, so students often miss it. Once both base free groups (1.1.0
// and 1.2.1) are fully gone through, scroll to the 1.2.5 card and pulse it.
const BONUS_HINT_KEY = 'bonusSubHintShown';
function maybeHighlightBonusSub() {
  if (state.premium) return;
  if (localStorage.getItem(BONUS_HINT_KEY) === 'true') return;
  const subById = (id) => {
    for (const sec of state.data.sections)
      for (const sub of sec.subsections)
        if (sub.id === id) return sub;
    return null;
  };
  const isDone = (id) => {
    const sub = subById(id);
    return !!sub && sub.verbs.every((v) => state.progress[v.inf]?.status);
  };
  if (!isDone('1.1.0') || !isDone('1.2.1')) return;
  // If the student already started 1.2.5 on their own, no nudge needed.
  const bonus = subById('1.2.5');
  if (!bonus || bonus.verbs.some((v) => state.progress[v.inf]?.status)) {
    localStorage.setItem(BONUS_HINT_KEY, 'true');
    return;
  }
  const card = document.querySelector('.group-card[data-sub="1.2.5"]');
  // offsetParent is null while the picker (or its view) is hidden — keep the
  // flag unset so the nudge fires the next time the picker is actually shown.
  if (!card || !card.offsetParent) return;
  localStorage.setItem(BONUS_HINT_KEY, 'true');
  // Re-query inside the timeout: the picker may re-render (cloud sync, style
  // change) between now and then, which replaces all card elements.
  setTimeout(() => {
    const el = document.querySelector('.group-card[data-sub="1.2.5"]');
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('group-card-bonus-pulse');
    toast(t('bonus_free_toast'), 'success', 4000);
    setTimeout(() => el.classList.remove('group-card-bonus-pulse'), 6000);
  }, 450);
}

// Ploché pořadí podskupin tak, jak jdou v přehledu za sebou.
function flatSubs() {
  const out = [];
  state.data.sections.forEach((sec) => sec.subsections.forEach((sub) => out.push(sub)));
  return out;
}

// Následující skupina, kterou student reálně může otevřít. Zamčené přeskakuje,
// aby tlačítko „Další skupina" nikdy nevedlo rovnou do paywallu.
function nextOpenSubAfter(subId) {
  const all = flatSubs();
  const i = all.findIndex((s) => s.id === subId);
  if (i < 0) return null;
  for (let j = i + 1; j < all.length; j++) {
    if (state.premium || isFreeSub(all[j].id)) return all[j];
  }
  return null;
}

// Opakovací režimy mají pseudo-sub, který neodpovídá kartě v přehledu:
// slabá místa (sub.isReview + id 'slabaMista') a souhrn sekce (lesson.isReview).
// Připomínka Enteru pro studenty, kteří mezi tvary překlikávají prstem/myší.
// Počítá se přes celou lekci; hlášku ukážeme až při druhém přeskočení a jen
// jednou — víc už by bylo otravné.
function noteManualFieldSwitch() {
  const L = state.lesson;
  if (!L || L.enterHintShown) return;
  L.manualSwitches = (L.manualSwitches || 0) + 1;
  if (L.manualSwitches < 2) return;
  const touch = IS_TOUCH;
  const tip = document.querySelector(touch ? '.enter-tip-touch' : '.enter-tip');
  if (!tip) return;
  L.enterHintShown = true;
  const original = tip.innerHTML;
  tip.innerHTML = t(touch ? 'tip_enter_nudge_touch' : 'tip_enter_nudge');
  tip.classList.add('is-nudging');
  setTimeout(() => {
    tip.classList.remove('is-nudging');
    // Text vracíme jen když mezitím nepřišla další otázka (ta si tip překreslí).
    if (document.body.contains(tip)) tip.innerHTML = original;
  }, 4000);
}

function isRealGroupLesson(L) {
  return !!(L && L.sub && !L.isReview && !L.sub.isReview && L.sub.id !== 'slabaMista');
}

// Po návratu z dokončené skupiny na přehled: sjet na její kartu a pulznout,
// aby student viděl, kde skončil a kam pokračovat.
function highlightJustDoneSub(subId) {
  setTimeout(() => {
    const el = document.querySelector(`.group-card[data-sub="${CSS.escape(subId)}"]`);
    if (!el || !el.offsetParent) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('group-card-just-done');
    setTimeout(() => el.classList.remove('group-card-just-done'), 3600);
  }, 260);
}

// Vzorce skupin jsou od 5 do 30 znaků („I → U" vs „změna samohlásky, bez
// pravidla"). V hlavičce studia stojí vedle nadpisu, takže ten dlouhý ho bez
// zmenšení vytlačí do sloupce po jednom slově. Třídu volíme podle délky —
// stejný princip jako .is-small u karet skupin.
function patternLength(pattern) {
  return String(pattern || '').replace(/<[^>]*>/g, '').length;
}

function patternSizeClass(pattern) {
  const n = patternLength(pattern);
  if (n > 24) return ' is-xlong';
  if (n > 15) return ' is-long';
  return '';
}

// Nejdelší vzorce (nad 21 znaků) by ve třech sloupcích nechaly nadpisu ~190 px,
// tedy tři řádky po jednom slově. Karta se pro ně přepne do dvou řad —
// vzorec s počtem nahoře, nadpis přes celou šířku pod nimi.
function heroStackedClass(pattern) {
  return patternLength(pattern) > 21 ? ' is-stacked' : '';
}

function subProgress(sub) {
  const g = { green: 0, yellow: 0, red: 0 };
  sub.verbs.forEach((v) => {
    const p = state.progress[v.inf];
    if (!p) return;
    if (p.status === 'green') g.green++;
    else if (p.status === 'yellow') g.yellow++;
    else if (p.status === 'red') g.red++;
  });
  return g;
}

// Deep link entry point used by SEO landing pages.
// URL convention: https://ucseslovesa.cz/#/skupina/1-1-0  (dashes ↔ dots)
// Also accepts ?skupina=1.1.0 in the query string for share/paste-friendly links.
// Styl z URL: ucseslovesa.cz/?styl=student — odkaz z mailu školám otevře appku
// rovnou ve „Školním prostředí", aby učitel viděl hlášky, které uvidí i žáci.
// Musí běžet před větvemi níž, které z URL uklízí hash.
function applyStyleFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const wanted = String(params.get('styl') || params.get('style') || '').toLowerCase();
  if (!['pro', 'student', 'hantec'].includes(wanted)) return;
  state.style = wanted;
  localStorage.setItem('style', wanted);
  // Odkaz je vědomá volba odesílatele — ať se pak appka na styl neptá znovu.
  localStorage.setItem('styleAsked', 'true');
  $$('.menu-style-btn').forEach((b) => b.classList.toggle('active', b.dataset.style === state.style));
  applyStyleTexts();
  try { cloud.pushSoon && cloud.pushSoon(); } catch (_) {}
  try { track('style_from_url', { style: wanted }); } catch (_) {}
  // Vyhoď jen ?styl=, zbytek dotazu (?skupina=) i hash (#/teacher) nech být.
  params.delete('styl');
  params.delete('style');
  const q = params.toString();
  history.replaceState(null, '', window.location.pathname + (q ? `?${q}` : '') + window.location.hash);
}

function handleDeepLink() {
  applyStyleFromUrl();
  applyTeacherFromUrl();
  // Zadaný test od učitele: #/test/<kód> — má přednost před ostatními odkazy.
  const testMatch = (window.location.hash || '').match(/^#\/test\/([0-9a-z]+)/i);
  if (testMatch) {
    history.replaceState(null, '', window.location.pathname);
    dtOpen(testMatch[1]);
    return;
  }
  // Teacher zone: #/teacher — odkaz z /pro-skoly/ a z mailů školám, aby učitel
  // nemusel generátor testů hledat v menu.
  // #/teacher/pokrok otevře rovnou záložku s pokrokem žáků.
  const teacherMatch = (window.location.hash || '').match(/^#\/teacher(\/pokrok)?\/?$/i);
  if (teacherMatch) {
    history.replaceState(null, '', window.location.pathname);
    track('deeplink_teacher', teacherMatch[1] ? { pane: 'progress' } : undefined);
    setView('teacher');
    if (teacherMatch[1]) setTeacherPane('progress');
    return;
  }
  let target = null;
  const hashMatch = (window.location.hash || '').match(/^#\/skupina\/([\w.\-]+)/);
  if (hashMatch) target = hashMatch[1];
  if (!target) {
    const params = new URLSearchParams(window.location.search);
    target = params.get('skupina');
  }
  if (!target) return;
  const id = target.replace(/-/g, '.');
  let found = null;
  for (const sec of state.data.sections) {
    for (const sub of sec.subsections) {
      if (sub.id === id) { found = sub; break; }
    }
    if (found) break;
  }
  // Clean URL regardless — avoid replay on reload
  history.replaceState(null, '', window.location.pathname);
  if (!found) return;
  track('deeplink_skupina', { sub: found.id });
  setView('lesson');
  const isLocked = !state.premium && !isFreeSub(found.id);
  if (isLocked) { showPaywall(found); return; }
  openGroupStartChoice(found);
}

// Shared entry point for "Procvič si to!" CTA buttons in Browse + Flashcards views.
function practiceSubFromCTA(sub) {
  track('practice_cta_clicked', { sub: sub.id });
  setView('lesson');
  const isLocked = !state.premium && !isFreeSub(sub.id);
  if (isLocked) { showPaywall(sub); return; }
  openGroupStartChoice(sub);
}

function startLesson(sub, options) {
  track('lesson_started', { sub: sub.id });
  const verbs = sub.verbs.map((v) => ({ ...v, subId: v.subId || sub.id }));
  state.lesson = {
    sub,
    verbs,
    stage: 1,
    perVerb: new Map(verbs.map((v) => [v.inf, { status: 'pending', stage1: null, stage2R1: null, stage2R2: null, stage2Correct: 0, hard: false }])),
    stage2Round: 1,
    stage2Queue: [],
    markedHard: new Set(),
    done: false,
  };
  clearActiveLesson(); // fresh start — wipe any previous resume snapshot for any group
  $('.lesson-picker').classList.add('hidden');
  $('.lesson-results').classList.add('hidden');
  $('.lesson-active').classList.remove('hidden');
  document.body.classList.add('practicing');
  $('#lesson-group-label').innerHTML = `<span class="subsection-id" style="background:hsl(${hueOf(sub.id)} 65% 45%)">${sub.id}</span> ${sub.pattern}`;
  document.querySelector('.lesson-active').style.setProperty('--sub-hue', hueOf(sub.id));
  if (options && options.skipToFinale) {
    // "Slabá místa": no study, no mark — student knows these verbs, jump
    // straight to the shuffled atomic finale.
    state.lesson.stage = 2;
    stage2InitStep1();
    stage2AdvanceToFinale();
  } else {
    showStageIntro(1);
  }
}

function openGroupStartChoice(sub) {
  const modal = $('#group-start-modal');
  if (!modal) { startLesson(sub); return; }
  $('#gsm-emoji').textContent = '🔁';
  $('#gsm-title').textContent = t('gsm_title');
  // refresh button labels for current tone
  $('#gsm-all').querySelector('.modal-option-name').textContent = t('gsm_all');
  $('#gsm-problem').querySelector('.modal-option-name').textContent = t('gsm_problem');
  const all = sub.verbs.length;
  const problematic = sub.verbs.filter((v) => {
    const s = state.progress[v.inf]?.status;
    return s === 'yellow' || s === 'red';
  });
  $('#gsm-all-count').textContent = `${all} ${t('plur_verbs', all)}`;
  const pn = problematic.length;
  $('#gsm-problem-count').textContent = `${pn} ${t('plur_verbs', pn)}`;
  const problemBtn = $('#gsm-problem');
  if (pn === 0) {
    problemBtn.classList.add('disabled');
    problemBtn.disabled = true;
    $('#gsm-sub').textContent = t('srm_sub_clean');
  } else {
    problemBtn.classList.remove('disabled');
    problemBtn.disabled = false;
    $('#gsm-sub').textContent = t('gsm_sub');
  }
  modal.classList.remove('hidden');
  const close = () => modal.classList.add('hidden');
  $('#gsm-close').onclick = close;
  modal.onclick = (e) => { if (e.target === modal) close(); };
  $('#gsm-all').onclick = () => { close(); startLesson(sub); };
  problemBtn.onclick = () => {
    if (pn === 0) return;
    close();
    const pseudoSub = { ...sub, verbs: problematic };
    startLesson(pseudoSub);
  };
}

// Tlačítko u sekce: dokud sekce není celá zelená, je to cílovka jen z této
// sekce (stejný výběr jako dlaždice nahoře); po zvládnutí celé sekce velký
// test (až BIG_TEST_MAX sloves napříč sekcí). customVerbs = „zopakovat chyby".
const SECTION_SLABA_SIZE = 10;
const BIG_TEST_MAX = 20;

function isSectionMastered(sec) {
  return sec.subsections.every((sub) => sub.verbs.every((v) => state.progress[v.inf]?.status === 'green'));
}

function startSectionReview(sec, customVerbs = null, mode = null) {
  const big = mode ? mode === 'big' : isSectionMastered(sec);
  const all = [];
  sec.subsections.forEach((sub) => sub.verbs.forEach((v) => all.push({ ...v, subId: sub.id })));
  const tag = (list) => list.map((v) => all.find((a) => a.inf === v.inf) || { ...v, subId: sec.id });
  let verbs;
  if (customVerbs) verbs = shuffle(tag(customVerbs));
  else if (big) verbs = shuffle(all).slice(0, BIG_TEST_MAX);
  else {
    // Málo procvičených sloves v sekci (cold start) → náhodná dávka ze sekce
    const picks = selectSlabaMista(sec);
    verbs = picks ? tag(picks) : shuffle(all).slice(0, SECTION_SLABA_SIZE);
  }
  if (verbs.length === 0) return;
  track('section_review_started', { sec: sec.id, mode: big ? 'big' : 'slaba', filtered: !!customVerbs });
  const pseudoSub = {
    id: sec.id,
    pattern: t(big ? 'big_test_pattern' : 'sec_review_pattern', verbs.length),
    verbs,
  };
  state.lesson = {
    sub: pseudoSub,
    verbs,
    stage: 2,
    perVerb: new Map(verbs.map((v) => [v.inf, {
      status: 'pending', stage1: null, stage2R1: null, stage2R2: null, stage2Correct: 0, hard: false,
      step1Wrong: new Set(),
      passWrong: 0, passCleared: true,        // skip combined pass — jump straight to finále
      finalWrong: 0, finalHadError: false, finalCleared: false, gaveUp: false,
    }])),
    stage2Round: 1,
    stage2Step: 2,
    stage2Q: verbs.slice(),
    markedHard: new Set(),
    isReview: true,
    reviewMode: big ? 'big' : 'slaba',
    done: false,
  };
  clearActiveLesson(); // review doesn't compete with a regular saved lesson
  $('.lesson-picker').classList.add('hidden');
  $('.lesson-results').classList.add('hidden');
  $('.lesson-active').classList.remove('hidden');
  document.body.classList.add('practicing');
  $('#lesson-group-label').innerHTML = `<span class="subsection-id" style="background:hsl(${hueOf(sec.subsections[0].id)} 65% 45%)">${sec.id}</span> ${big ? '🏆 ' + t('chip_mastered') : t('slaba_icon') + ' ' + t('chip_default')}`;
  document.querySelector('.lesson-active').style.setProperty('--sub-hue', hueOf(sec.subsections[0].id));
  // Show a custom intro then jump straight to step 3
  $('#lesson-stage-intro').classList.remove('hidden');
  $('#stage-intro-emoji').textContent = big ? '🏆' : t('slaba_icon');
  $('#stage-intro-title').textContent = big ? t('big_test_title') : t('chip_default');
  $('#stage-intro-desc').textContent = t(big ? 'big_test_desc' : 'sec_review_desc', verbs.length);
  $('#lesson-question').innerHTML = '';
  updateStageDots();
  updateLessonBar();
  renderVerbChips();
  renderStepPills(2);
}

// ============================================================
// Resume / persistence of in-progress lesson
// ============================================================
const ACTIVE_LESSON_KEY = 'activeLesson';
const ACTIVE_LESSON_AT_KEY = 'activeLessonAt'; // separate timestamp so 'cleared' state is also datable
// Lessons older than this are ignored on resume (per-device + cross-device sync). Avoids
// surfacing stale state when one device left a lesson open days ago. 72h covers a long
// weekend off the app without dropping in-progress work.
const ACTIVE_LESSON_TTL_MS = 72 * 60 * 60 * 1000;

function persistActiveLesson() {
  const L = state.lesson;
  if (!L || L.done) return;
  const perVerb = {};
  L.perVerb.forEach((p, inf) => {
    perVerb[inf] = {
      ...p,
      step1Wrong: p.step1Wrong instanceof Set ? Array.from(p.step1Wrong) : (p.step1Wrong || []),
    };
  });
  const now = Date.now();
  const data = {
    subId: L.sub.id,
    subPattern: L.sub.pattern,
    stage: L.stage,
    stage2Step: L.stage2Step || null,
    stage2Q: (L.stage2Q || []).map((v) => v.inf),
    markedHard: Array.from(L.markedHard || []),
    perVerb,
    verbInfs: L.verbs.map((v) => v.inf), // preserves filtered subset on resume
    updatedAt: now,
  };
  try {
    localStorage.setItem(ACTIVE_LESSON_KEY, JSON.stringify(data));
    localStorage.setItem(ACTIVE_LESSON_AT_KEY, String(now));
  } catch {}
  cloud.pushSoon();
}

function clearActiveLesson() {
  try {
    localStorage.removeItem(ACTIVE_LESSON_KEY);
    localStorage.setItem(ACTIVE_LESSON_AT_KEY, String(Date.now())); // tombstone — null state with timestamp
  } catch {}
  cloud.pushSoon();
}

function getActiveLesson() {
  try {
    const raw = localStorage.getItem(ACTIVE_LESSON_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data && typeof data.updatedAt === 'number') {
      if (Date.now() - data.updatedAt > ACTIVE_LESSON_TTL_MS) {
        // Drop stale resume state silently.
        try { localStorage.removeItem(ACTIVE_LESSON_KEY); } catch {}
        return null;
      }
    }
    return data;
  } catch { return null; }
}

function findSubById(subId) {
  for (const sec of state.data.sections) {
    for (const sub of sec.subsections) {
      if (sub.id === subId) return sub;
    }
  }
  return null;
}

// Shared row for the two top banners (resume-card + slaba-mista-tile). When
// both are present they sit side-by-side; on narrow screens they wrap. When
// neither is present the row is removed so it adds no vertical space.
function ensurePickerBanners() {
  const picker = document.querySelector('.lesson-picker');
  if (!picker) return null;
  let row = picker.querySelector('.picker-banners');
  if (!row) {
    row = document.createElement('div');
    row.className = 'picker-banners';
    const statsStrip = picker.querySelector('#stats-strip');
    if (statsStrip && statsStrip.nextSibling) picker.insertBefore(row, statsStrip.nextSibling);
    else picker.appendChild(row);
  }
  row.innerHTML = '';
  return row;
}
function finalizePickerBanners() {
  const row = document.querySelector('.lesson-picker .picker-banners');
  if (row && row.children.length === 0) row.remove();
}

function renderResumeCard() {
  const row = document.querySelector('.lesson-picker .picker-banners') || ensurePickerBanners();
  if (!row) return;
  const old = row.querySelector('.resume-card');
  if (old) old.remove();
  const saved = getActiveLesson();
  if (!saved) return;
  const sub = findSubById(saved.subId);
  if (!sub) { clearActiveLesson(); return; }
  const isLocked = !state.premium && !isFreeSub(sub.id);
  const stageLabels = { 1: t('resume_stage1'), 1.5: t('resume_stage15'), 2: t('resume_stage2') };
  const stageLabel = stageLabels[saved.stage] || t('resume_stage_generic');
  const stepLabels = { 1: t('resume_step1'), 2: t('resume_step2') };
  const stepLabel = saved.stage === 2 && saved.stage2Step ? ` · ${stepLabels[saved.stage2Step]}` : '';
  const filteredNote = (saved.verbInfs && saved.verbInfs.length && saved.verbInfs.length < sub.verbs.length)
    ? t('resume_filtered', saved.verbInfs.length)
    : '';
  const card = document.createElement('div');
  card.className = 'resume-card';
  card.style.setProperty('--sub-hue', hueOf(sub.id));
  card.innerHTML = `
    <button type="button" class="resume-dismiss" id="resume-dismiss" aria-label="${t('resume_dismiss_aria')}" title="${t('resume_dismiss_title')}">✕</button>
    <div class="resume-icon">⏯️</div>
    <div class="resume-text">
      <div class="resume-title">${t('resume_title')}</div>
      <div class="resume-meta">
        <span class="subsection-id">${sub.id}</span>
        <span class="resume-pattern">${sub.pattern}</span>
      </div>
      <div class="resume-stage">${stageLabel}${stepLabel}${filteredNote}</div>
    </div>
    <div class="resume-actions">
      <button class="btn btn-primary" id="resume-continue">${t('resume_continue')}</button>
      <button class="btn btn-secondary" id="resume-restart">${t('resume_restart')}</button>
    </div>
  `;
  row.appendChild(card);
  card.querySelector('#resume-continue').addEventListener('click', () => {
    if (isLocked) { showPaywall(sub); return; }
    resumeLesson(saved);
  });
  card.querySelector('#resume-restart').addEventListener('click', () => {
    if (isLocked) { showPaywall(sub); return; }
    clearActiveLesson();
    startLesson(sub);
  });
  // Dismiss (✕): zapomeň rozdělané cvičení a skryj kartu — chová se jako
  // "Začít znovu", jen bez automatického spuštění. Student se ke skupině může
  // kdykoli vrátit přes mřížku níž.
  card.querySelector('#resume-dismiss').addEventListener('click', (e) => {
    e.stopPropagation();
    try { track('resume_card_dismissed', { sub: sub.id, stage: saved.stage }); } catch (_) {}
    clearActiveLesson();
    card.remove();
  });
}

function resumeLesson(saved) {
  const sub = findSubById(saved.subId);
  if (!sub) { clearActiveLesson(); return; }
  // If a filtered subset was saved, honor it (e.g. "jen problematická" lesson)
  const sourceVerbs = saved.verbInfs && saved.verbInfs.length
    ? saved.verbInfs.map((inf) => sub.verbs.find((v) => v.inf === inf)).filter(Boolean)
    : sub.verbs;
  const verbs = sourceVerbs.map((v) => ({ ...v, subId: sub.id }));
  const perVerb = new Map();
  verbs.forEach((v) => {
    const sp = saved.perVerb && saved.perVerb[v.inf] ? saved.perVerb[v.inf] : {};
    perVerb.set(v.inf, {
      status: 'pending', stage1: null, stage2R1: null, stage2R2: null, stage2Correct: 0, hard: false,
      ...sp,
      step1Wrong: new Set(sp.step1Wrong || []),
    });
  });
  state.lesson = {
    sub, verbs,
    stage: saved.stage,
    perVerb,
    stage2Round: 1,
    stage2Step: saved.stage2Step || null,
    stage2Q: (saved.stage2Q || []).map((inf) => verbs.find((v) => v.inf === inf)).filter(Boolean),
    markedHard: new Set(saved.markedHard || []),
    done: false,
  };
  $('.lesson-picker').classList.add('hidden');
  $('.lesson-results').classList.add('hidden');
  $('.lesson-active').classList.remove('hidden');
  document.body.classList.add('practicing');
  $('#lesson-group-label').innerHTML = `<span class="subsection-id" style="background:hsl(${hueOf(sub.id)} 65% 45%)">${sub.id}</span> ${sub.pattern}`;
  document.querySelector('.lesson-active').style.setProperty('--sub-hue', hueOf(sub.id));
  if (saved.stage === 1) {
    showStageIntro(1);
  } else if (saved.stage === 1.5) {
    stage1Mark();
  } else if (saved.stage === 2) {
    // Skip the stage intro; jump directly back to the next pending question
    $('#lesson-stage-intro').classList.add('hidden');
    renderVerbChips();
    renderStepPills(saved.stage2Step || 1);
    if (state.lesson.stage2Q.length === 0) {
      // Edge case: queue empty for current step → advance
      if (saved.stage2Step === 1) stage2AdvanceToFinale();
      else if (saved.stage2Step === 2) stage2Finish();
    } else {
      stage2Next();
    }
  }
  updateStageDots();
  updateLessonBar();
  toast(t('toast_resume'), 'info', 2500);
}

function hueOf(subId) {
  let subIdx = 0;
  const totalSubs = state.data.sections.reduce((n, s) => n + s.subsections.length, 0);
  for (const sec of state.data.sections) {
    for (const sub of sec.subsections) {
      if (sub.id === subId) return Math.round((subIdx / totalSubs) * 360);
      subIdx++;
    }
  }
  return 20;
}

// Scroll the page to the very top — used between lesson stages so the student
// always sees the new headline/prompt instead of staying mid-page from the
// previous step. Uses smooth behavior so a still-resting finger doesn't end
// up tapping whatever the instant snap moves under it (was causing the
// "← Zpět" / logo to be hit accidentally after pressing Hotovo at the bottom).
// Also temporarily disables pointer events on the header for ~450 ms so any
// stray secondary tap during the scroll cannot dismiss the lesson.
function scrollLessonTop() {
  try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) { window.scrollTo(0, 0); }
  const guards = [document.querySelector('.app-header'), document.querySelector('.lesson-topbar')]
    .filter(Boolean);
  guards.forEach((el) => {
    el.style.pointerEvents = 'none';
    setTimeout(() => { el.style.pointerEvents = ''; }, 450);
  });
}

function showStageIntro(stage) {
  scrollLessonTop();
  const intros = {
    1:   { emoji: '👀', title: t('s1_intro_title'), desc: t('s1_intro_desc') },
    1.5: { emoji: '✋', title: t('mh_title'),         desc: t('mh_intro_desc') },
    2:   { emoji: '✍️', title: t('s2_intro_title'),  desc: t('s2_intro_desc') },
  };
  const i = intros[stage];
  $('#stage-intro-emoji').textContent = i.emoji;
  $('#stage-intro-title').textContent = i.title;
  $('#stage-intro-desc').textContent = i.desc;
  $('#lesson-question').innerHTML = '';
  $('#lesson-stage-intro').classList.remove('hidden');
  updateStageDots();
  updateLessonBar();
  renderStepPills();
}

function updateStageDots() {
  $$('.stage-dot').forEach((el) => {
    const s = parseFloat(el.dataset.stage);
    el.classList.remove('active', 'done');
    if (s < state.lesson.stage) el.classList.add('done');
    if (s === state.lesson.stage) el.classList.add('active');
  });
}

function updateLessonBar() {
  const L = state.lesson;
  const total = L.verbs.length;
  let done = 0;
  L.perVerb.forEach((v) => {
    if (v.status === 'green' || v.status === 'red') done++;
  });
  const fill = $('#lesson-bar-fill');
  if (fill) fill.style.width = `${Math.round((done / total) * 100)}%`;
}

// ---------- Stage 1: Study view — read all verbs in the group ----------
// ---------- Nahlášení chyby u slovesa ----------
// Nenápadné tlačítko u každého slovesa → modál s kategorií + popisem →
// POST {BACKEND_URL}/report-error (backend uloží do Firestore errorReports
// a pošle autorovi e-mail). ctx.answers = co žák zrovna napsal (procvičování).
function reportBtnHtml(inf, extraCls = '') {
  return `<button type="button" class="report-btn ${extraCls}" data-report="${inf}" title="${t('report_btn_title')}" aria-label="${t('report_btn_title')}">⚑</button>`;
}
function wireReportBtns(root, getCtx = () => ({})) {
  root.querySelectorAll('[data-report]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const verb = flattenVerbs(state.data).find((v) => v.inf === b.dataset.report);
      if (verb) openReportModal(verb, getCtx(verb, b));
    });
  });
}
function openReportModal(verb, ctx = {}) {
  document.getElementById('report-modal')?.remove();
  const past = pickForm(verb, 'past', state.dialect);
  const pp = pickForm(verb, 'pp', state.dialect);
  const label = `${verb.inf} – ${past} – ${pp}`;
  const cats = ['form', 'rejected', 'translation', 'audio', 'other'];
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop report-modal';
  wrap.id = 'report-modal';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.innerHTML = `
    <div class="modal report-card">
      <button type="button" class="modal-close" aria-label="×">×</button>
      <div class="modal-emoji">⚑</div>
      <h2 class="modal-title">${t('report_title')}</h2>
      <p class="modal-sub">${t('report_sub', label)}</p>
      <div class="report-cats">
        ${cats.map((c) => `<button type="button" class="report-cat${c === ctx.defaultCat ? ' is-on' : ''}" data-cat="${c}">${t('report_cat_' + c)}</button>`).join('')}
      </div>
      <textarea class="report-msg" rows="3" maxlength="1000" placeholder="${t('report_msg_ph')}"></textarea>
      <input class="report-email" type="email" maxlength="200" autocomplete="email" placeholder="${t('report_email_ph')}" />
      <div class="report-err hidden"></div>
      <button type="button" class="btn btn-primary report-send">${t('report_send')}</button>
    </div>`;
  document.body.appendChild(wrap);
  const user = cloud.getCurrentUser();
  const emailInp = wrap.querySelector('.report-email');
  if (user && user.email) emailInp.value = user.email;
  let cat = ctx.defaultCat || null;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  wrap.querySelector('.modal-close').addEventListener('click', close);
  wrap.querySelectorAll('.report-cat').forEach((b) => b.addEventListener('click', () => {
    cat = b.dataset.cat;
    wrap.querySelectorAll('.report-cat').forEach((x) => x.classList.toggle('is-on', x === b));
  }));
  const err = wrap.querySelector('.report-err');
  const send = wrap.querySelector('.report-send');
  send.addEventListener('click', async () => {
    const message = wrap.querySelector('.report-msg').value.trim();
    if (!cat && !message) {
      err.textContent = t('report_need_detail');
      err.classList.remove('hidden');
      return;
    }
    err.classList.add('hidden');
    send.disabled = true;
    send.textContent = t('report_sending');
    try {
      const headers = { 'Content-Type': 'application/json' };
      const token = user ? await cloud.getIdToken().catch(() => null) : null;
      if (token) headers.Authorization = `Bearer ${token}`;
      const resp = await fetch(`${BACKEND_URL}/report-error`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          verb: { inf: verb.inf, past, pp, cs: verb.cs },
          category: cat || 'other',
          message,
          email: emailInp.value.trim(),
          answers: ctx.answers || null,
          where: ctx.where || '',
          dialect: state.dialect,
          lang: document.documentElement.lang || 'cs',
          page: location.href,
          website: '', // honeypot (boti ho vyplní)
        }),
      });
      if (!resp.ok) throw new Error('http ' + resp.status);
      close();
      toast(t('report_thanks'), 'success');
      track('report_error', { where: ctx.where || '', category: cat || 'other' });
    } catch (e) {
      send.disabled = false;
      send.textContent = t('report_send');
      err.textContent = t('report_error');
      err.classList.remove('hidden');
    }
  });
}

// ---------- Chat s podporou ----------
// Menu → 💬 Napište nám. Zprávy jdou přes backend (POST /chat/send, /chat/thread)
// do Firestore supportChats; autor odpovídá na ucseslovesa.cz/admin/.
// Identita: přihlášený = uid (ID token), jinak náhodný chatKey v localStorage.
// Nepřečtené odpovědi → tečka u ☰ Menu (peek při startu a návratu do appky).
const CHAT_POLL_MS = 12000;
let chatPollTimer = null;
let chatLastPeek = 0;
let chatRendered = '';
function chatKey() {
  let k = null;
  try { k = localStorage.getItem('chatKey'); } catch {}
  if (!k || !/^[A-Za-z0-9_-]{20,64}$/.test(k)) {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    k = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    try { localStorage.setItem('chatKey', k); } catch {}
  }
  return k;
}
async function chatApi(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  const token = cloud.getCurrentUser() ? await cloud.getIdToken().catch(() => null) : null;
  if (token) headers.Authorization = `Bearer ${token}`;
  const resp = await fetch(`${BACKEND_URL}${path}`, {
    method: 'POST', headers, body: JSON.stringify({ anonKey: chatKey(), ...body }),
  });
  if (!resp.ok) throw new Error('http ' + resp.status);
  return resp.json();
}
function setChatDot(on) {
  ['#menu-btn', '#practice-menu-btn', '#support-chat-btn'].forEach((sel) => {
    const el = document.querySelector(sel);
    if (el) el.classList.toggle('has-chat-dot', !!on);
  });
}
async function peekChat(force = false) {
  let started = false;
  try { started = localStorage.getItem('chatStarted') === '1'; } catch {}
  if (!started || !BACKEND_URL) return;
  if (!force && Date.now() - chatLastPeek < 60000) return;
  chatLastPeek = Date.now();
  try {
    const r = await chatApi('/chat/thread', { peek: true });
    const unread = r.unread || 0;
    setChatDot(unread > 0);
    if (unread > 0 && !document.getElementById('chat-modal') && !sessionStorage.getItem('chatToastShown')) {
      sessionStorage.setItem('chatToastShown', '1');
      toast(t('chat_new_reply'), 'info', 6000);
    }
  } catch { /* offline apod. — nevadí */ }
}
function chatTime(ts) {
  const d = new Date(ts);
  const lang = document.documentElement.lang || 'cs';
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString(lang, { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function renderChatLog(log, messages) {
  const sig = messages.map((m) => m.id || m.at).join(',');
  if (sig === chatRendered && log.childElementCount) return;
  chatRendered = sig;
  if (!messages.length) {
    log.innerHTML = `<div class="chat-empty">${escapeChatHtml(t('chat_empty'))}</div>`;
    return;
  }
  log.innerHTML = messages.map((m) => `
    <div class="chat-msg ${m.from === 'admin' ? 'from-admin' : 'from-user'}">
      ${m.from === 'admin' ? `<div class="chat-who">${escapeChatHtml(t('chat_admin'))}</div>` : ''}
      <div class="chat-bubble">${escapeChatHtml(m.text).replace(/\n/g, '<br>')}</div>
      <div class="chat-time">${chatTime(m.at)}</div>
    </div>`).join('');
  log.scrollTop = log.scrollHeight;
}
function escapeChatHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function openSupportChat() {
  try { $('#menu-dropdown').classList.remove('open'); } catch (_) {}
  document.getElementById('chat-modal')?.remove();
  chatRendered = '';
  const user = cloud.getCurrentUser();
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop chat-modal';
  wrap.id = 'chat-modal';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.innerHTML = `
    <div class="modal chat-card">
      <div class="chat-head">
        <img class="chat-logo" src="icon-192.png" alt="" />
        <div class="chat-head-text">
          <h2 class="chat-title">${t('chat_title')}</h2>
          <p class="chat-sub">${t('chat_sub')}</p>
        </div>
        <button type="button" class="chat-close" aria-label="×">×</button>
      </div>
      <div class="chat-log" aria-live="polite"><div class="chat-loading">…</div></div>
      <div class="chat-compose">
        <div class="chat-email-wrap hidden">
          <input class="chat-email" type="email" maxlength="200" autocomplete="email" placeholder="${t('chat_email_ph')}" />
          <div class="chat-note">${t('chat_email_note')}</div>
        </div>
        <div class="chat-err hidden"></div>
        <div class="chat-row">
          <textarea class="chat-input" rows="1" maxlength="2000" placeholder="${t('chat_ph')}"></textarea>
          <input type="text" class="chat-hp" tabindex="-1" autocomplete="off" aria-hidden="true" />
          <button type="button" class="chat-send" aria-label="${t('chat_send')}" title="${t('chat_send')}">➤</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  document.body.classList.add('chat-open');
  track('chat_open');
  const log = wrap.querySelector('.chat-log');
  const input = wrap.querySelector('.chat-input');
  const send = wrap.querySelector('.chat-send');
  const err = wrap.querySelector('.chat-err');
  const emailWrap = wrap.querySelector('.chat-email-wrap');
  const emailInp = wrap.querySelector('.chat-email');
  let messages = [];
  const close = () => {
    clearInterval(chatPollTimer);
    chatPollTimer = null;
    wrap.remove();
    document.body.classList.remove('chat-open');
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  wrap.querySelector('.chat-close').addEventListener('click', close);
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 140) + 'px'; };
  input.addEventListener('input', grow);
  const load = async (first) => {
    try {
      const r = await chatApi('/chat/thread', {});
      messages = r.messages || [];
      if (r.exists) { try { localStorage.setItem('chatStarted', '1'); } catch {} }
      renderChatLog(log, messages);
      setChatDot(false);
      if (first) emailWrap.classList.toggle('hidden', !!(user && user.email) || !!r.hasEmail);
    } catch {
      if (first) log.innerHTML = `<div class="chat-empty">${escapeChatHtml(t('chat_load_err'))}</div>`;
    }
  };
  load(true);
  chatPollTimer = setInterval(() => { if (!document.hidden) load(false); }, CHAT_POLL_MS);
  const doSend = async () => {
    const text = input.value.trim();
    if (!text || send.disabled) return;
    err.classList.add('hidden');
    send.disabled = true;
    try {
      const r = await chatApi('/chat/send', {
        text,
        email: emailWrap.classList.contains('hidden') ? '' : emailInp.value.trim(),
        lang: document.documentElement.lang || 'cs',
        page: location.href,
        website: wrap.querySelector('.chat-hp').value,
      });
      try { localStorage.setItem('chatStarted', '1'); } catch {}
      const firstMsg = !messages.length;
      messages = [...messages, { id: 'local-' + r.at, from: 'user', text, at: r.at || Date.now() }];
      renderChatLog(log, messages);
      if (firstMsg) log.insertAdjacentHTML('beforeend', `<div class="chat-sys">${escapeChatHtml(t('chat_sent_note'))}</div>`);
      if (emailInp.value.trim()) emailWrap.classList.add('hidden');
      input.value = '';
      grow();
      track('chat_send');
    } catch {
      err.textContent = t('chat_err');
      err.classList.remove('hidden');
    } finally {
      send.disabled = false;
      input.focus();
    }
  };
  send.addEventListener('click', doSend);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !_mqMobile.matches) { e.preventDefault(); doSend(); }
  });
  if (!_mqMobile.matches) setTimeout(() => input.focus(), 50);
}
function initSupportChat() {
  $('#support-chat-btn')?.addEventListener('click', openSupportChat);
  // Odkaz „Máte dotaz před nákupem?" v paywallu
  const pwOpts = document.querySelector('#paywall .paywall-options');
  if (pwOpts && !document.getElementById('paywall-chat-link')) {
    pwOpts.insertAdjacentHTML('afterend', `<button type="button" class="paywall-chat-link" id="paywall-chat-link">${t('pw_question')}</button>`);
    $('#paywall-chat-link').addEventListener('click', () => {
      $('#paywall')?.classList.add('hidden');
      openSupportChat();
    });
  }
  // ?chat=1 (odkaz z e-mailu s odpovědí) → rovnou otevřít chat
  const params = new URLSearchParams(location.search);
  if (params.get('chat') === '1') {
    params.delete('chat');
    const q = params.toString();
    history.replaceState({}, '', location.pathname + (q ? '?' + q : '') + location.hash);
    setTimeout(openSupportChat, 400);
  } else {
    setTimeout(() => peekChat(true), 4000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) peekChat(); });
}

function stage1Study() {
  scrollLessonTop();
  $('#lesson-stage-intro').classList.add('hidden');
  const L = state.lesson;
  const hue = hueOf(L.sub.id);
  const rowsHtml = L.verbs.map((v, i) => {
    const past = pickForm(v, 'past', state.dialect);
    const pp = pickForm(v, 'pp', state.dialect);
    const { infV, pastV, ppV } = inferVowels(v);
    return `
      <div class="study-row" style="--row-i:${i}">
        <div class="study-num">${i + 1}</div>
        <div class="study-emoji">${v.emoji || '❓'}</div>
        <div class="study-forms">
          <span class="study-form" data-speak="${phonInf(v.inf)}">
            <span class="study-form-label">${t('form_inf')}</span>
            <span class="study-form-word">${highlightVowel(v.inf, infV)}</span>
          </span>
          <span class="study-arrow">→</span>
          <span class="study-form" data-speak="${phon(past)}">
            <span class="study-form-label">${t('form_past')}</span>
            <span class="study-form-word">${highlightVowel(past, pastV)}</span>
          </span>
          <span class="study-arrow">→</span>
          <span class="study-form" data-speak="${phon(pp)}">
            <span class="study-form-label">${t('form_pp')}</span>
            <span class="study-form-word">${highlightVowel(pp, ppV)}</span>
          </span>
        </div>
        <button class="speak-btn study-speak" data-speak="${phonInf(v.inf)}, ${phon(past)}, ${phon(pp)}" title="${t('speak_all_title')}">🔊</button>
        <div class="study-cs">${v.cs}</div>
        ${reportBtnHtml(v.inf, 'report-btn-row')}
      </div>
    `;
  }).join('');
  const q = $('#lesson-question');
  q.innerHTML = `
    <div class="study-view" style="--sub-hue:${hue}">
      <div class="study-hero${heroStackedClass(L.sub.pattern)}">
        <div class="study-hero-pattern${patternSizeClass(L.sub.pattern)}">${L.sub.pattern}</div>
        <div class="study-hero-text">
          <div class="study-hero-eyebrow">${t('s1_eyebrow')}</div>
          <div class="study-hero-title">${t('s1_title')}</div>
        </div>
        <div class="study-hero-count">${L.verbs.length}<span>${t('plur_verbs', L.verbs.length)}</span></div>
      </div>
      <div class="study-list">${rowsHtml}</div>
      <div class="study-actions">
        <button class="btn btn-primary study-done-btn" id="study-done">${t('s1_done_btn')}</button>
      </div>
    </div>
  `;
  q.querySelectorAll('[data-speak]').forEach((el) =>
    el.addEventListener('click', (e) => { e.stopPropagation(); speak(el.dataset.speak, state.dialect); })
  );
  wireReportBtns(q, () => ({ where: 'study' }));
  q.querySelector('#study-done').addEventListener('click', () => {
    // Go straight to interlude (mezifáze) — no extra intro screen
    L.stage = 1.5;
    persistActiveLesson();
    stage1Mark();
  }, { once: true });
  updateStageDots();
  updateLessonBar();
  renderStepPills();
}

// ---------- Mezifáze: Mark verbs the student thinks will be hardest ----------
function stage1Mark() {
  scrollLessonTop();
  $('#lesson-stage-intro').classList.add('hidden');
  const L = state.lesson;
  const hue = hueOf(L.sub.id);
  const rowsHtml = L.verbs.map((v, i) => {
    const past = pickForm(v, 'past', state.dialect);
    const pp = pickForm(v, 'pp', state.dialect);
    const { infV, pastV, ppV } = inferVowels(v);
    const isMarked = L.markedHard.has(v.inf);
    return `
      <button type="button" class="study-row mark-row ${isMarked ? 'is-marked' : ''}" data-inf="${v.inf}" style="--row-i:${i}">
        <div class="mark-checkbox" aria-hidden="true">
          <span class="mark-check">✓</span>
        </div>
        <div class="study-emoji">${v.emoji || '❓'}</div>
        <div class="study-forms">
          <span class="study-form-word">${highlightVowel(v.inf, infV)}</span>
          <span class="study-arrow">→</span>
          <span class="study-form-word">${highlightVowel(past, pastV)}</span>
          <span class="study-arrow">→</span>
          <span class="study-form-word">${highlightVowel(pp, ppV)}</span>
        </div>
        <div class="study-cs">${v.cs}</div>
      </button>
    `;
  }).join('');
  const q = $('#lesson-question');
  q.innerHTML = `
    <div class="study-view mark-view" style="--sub-hue:${hue}">
      <div class="mark-hero">
        <div class="mark-hero-emoji">✋</div>
        <div class="mark-hero-text">
          <div class="mark-hero-title">${t('mh_title')}</div>
          <div class="mark-hero-sub">${t('mh_sub')}</div>
          <div class="mark-hero-note">${t('mh_note')}</div>
        </div>
        <div class="mark-counter" id="mark-counter">${L.markedHard.size}</div>
      </div>
      <div class="study-list mark-list">${rowsHtml}</div>
      <div class="study-actions">
        <button class="btn btn-primary study-done-btn" id="mark-done">${t('mh_done_btn')}</button>
      </div>
    </div>
  `;
  q.querySelectorAll('.mark-row').forEach((row) => {
    row.addEventListener('click', () => {
      const inf = row.dataset.inf;
      if (L.markedHard.has(inf)) {
        L.markedHard.delete(inf);
        L.perVerb.get(inf).hard = false;
        row.classList.remove('is-marked');
      } else {
        L.markedHard.add(inf);
        L.perVerb.get(inf).hard = true;
        row.classList.add('is-marked');
      }
      $('#mark-counter').textContent = L.markedHard.size;
      updateLessonBar();
      persistActiveLesson();
    });
  });
  q.querySelector('#mark-done').addEventListener('click', () => {
    // Move to stage 2 — initialize step 1 (in-order)
    L.stage = 2;
    stage2InitStep1();
    if (L.stage2Q.length === 0) { finishLesson(); return; }
    showStageIntro(2);
    renderVerbChips();
    renderStepPills();
    persistActiveLesson();
  }, { once: true });
  updateStageDots();
  updateLessonBar();
  renderStepPills();
}

// ---------- Stage 2: Type all 3 forms — 3 steps ----------
// Step 1: every verb in original order, per-field Enter check.
// Step 2: only verbs that errored in step 1, per-field Enter check, fields with prior errors get a soft blue aura.
//         Each verb must be answered correctly 2× in a row to leave the queue.
// Step 3: all verbs shuffled, atomic check (type all 3 then evaluate). Each verb 2× in a row to leave;
//         exception: if step 1 was perfect AND first attempt in step 3 is perfect → done immediately.

function stage2InitStep1() {
  const L = state.lesson;
  L.stage2Step = 1; // 1 = combined pass (per-field), 2 = finale (atomic)
  L.stage2Q = L.verbs.slice();
  L.currentInf = null;
  L.lastCleared = null;
  L.verbs.forEach((v) => {
    const p = L.perVerb.get(v.inf);
    p.step1Wrong = new Set();       // which fields were wrong last attempt — used for aura on requeue
    p.passWrong = 0;                // count of failed attempts in combined pass
    p.passCleared = false;
    p.finalWrong = 0;
    p.finalCleared = false;
    p.finalHadError = false;
    p.gaveUp = false;
  });
}

function renderStepPills(_ignored) {
  const c = $('#step-pills');
  if (!c) return;
  const L = state.lesson;
  if (!L) { c.innerHTML = ''; return; }
  // Compute active step from current lesson state — 3 unified steps:
  //   1) studium (= old stage 1 + 1.5 mark)
  //   2) v pořadí (= old stage 2 step 1)
  //   3) zamícháno (= old stage 2 step 2)
  let activeStep;
  if (L.stage === 1 || L.stage === 1.5) activeStep = 1;
  else if (L.stage === 2 && L.stage2Step === 1) activeStep = 2;
  else if (L.stage === 2 && L.stage2Step === 2) activeStep = 3;
  else activeStep = 1;
  const labels = { 1: t('step_pill_1'), 2: t('step_pill_2'), 3: t('step_pill_3') };
  c.innerHTML = [1, 2, 3].map((s) => {
    let cls = 'step-pill';
    if (s === activeStep) cls += ' active';
    else if (s < activeStep) cls += ' done';
    return `<span class="${cls}">${labels[s]}</span>${s < 3 ? '<span class="step-arrow">→</span>' : ''}`;
  }).join('');
}

function renderVerbChips() {
  const L = state.lesson;
  const c = $('#verb-chips');
  if (!c) return;
  // Verb chips only relevant during writing stages (Fáze 2)
  if (!L || L.stage !== 2) { c.innerHTML = ''; return; }
  const justInf = L.lastCleared;
  L.lastCleared = null;
  c.innerHTML = L.verbs.map((v) => {
    const p = L.perVerb.get(v.inf);
    let cls = 'verb-chip';
    if (p.finalCleared) cls += ' done';
    else if (p.passCleared) cls += ' good';
    else if (p.passWrong > 0 || (p.step1Wrong && p.step1Wrong.size > 0)) cls += ' warn';
    else cls += ' pending';
    const isCurrent = v.inf === L.currentInf;
    if (isCurrent) cls += ' current';
    if (v.inf === justInf) cls += ' just-cleared';
    // Tooltip with infinitiv + cs translation — but never for the verb the student
    // is currently answering (would spoil the answer).
    const titleAttr = isCurrent ? '' : ` title="${`${v.inf} – ${v.cs}`.replace(/"/g, '&quot;')}"`;
    return `<span class="${cls}"${titleAttr}>${v.emoji || '·'}</span>`;
  }).join('');
}

function stage2Next() {
  $('#lesson-stage-intro').classList.add('hidden');
  const L = state.lesson;
  if (L.stage2Step === 1) {
    if (L.stage2Q.length === 0) return stage2AdvanceToFinale();
    return askStage2Verb(L.stage2Q[0], 1);
  }
  if (L.stage2Step === 2) {
    if (L.stage2Q.length === 0) return stage2Finish();
    return askStage2Verb(L.stage2Q[0], 2);
  }
}

function stage2AdvanceToFinale() {
  const L = state.lesson;
  L.stage2Step = 2;
  L.stage2Q = shuffle(L.verbs.slice());
  L.verbs.forEach((v) => {
    const p = L.perVerb.get(v.inf);
    p.finalWrong = 0;
    p.finalHadError = false;
    p.finalCleared = false;
    p.gaveUp = false;
  });
  $('#lesson-stage-intro').classList.remove('hidden');
  $('#stage-intro-emoji').textContent = '🔀';
  $('#stage-intro-title').textContent = t('s2_finale_title');
  $('#stage-intro-desc').textContent = t('s2_finale_desc');
  $('#lesson-question').innerHTML = '';
  updateStageDots();
  updateLessonBar();
  renderVerbChips();
  renderStepPills(2);
  persistActiveLesson();
}

function stage2Finish() {
  const L = state.lesson;
  L.verbs.forEach((v) => {
    const p = L.perVerb.get(v.inf);
    // Red    = "Nevím" v Finále NEBO 3+ chyb ve Finále
    // Yellow = jakákoli chyba v 1. průchodu NEBO 1-2 chyby ve Finále
    // Green  = obojí bez chyby
    const wrongFin = p.finalWrong || 0;
    const wrongPass = p.passWrong || 0;
    if (p.gaveUp || wrongFin >= 3) p.status = 'red';
    else if (wrongFin >= 1 || wrongPass >= 1) p.status = 'yellow';
    else p.status = 'green';
  });
  finishLesson();
}

function askStage2Verb(verb, step) {
  // S otevřenou klávesnicí (přechod ze slovesa na sloveso) kartu zarovná
  // fitQuizCard — plynulý posun nahoru by se s ním přetahoval.
  if (!(IS_TOUCH && isKeyboardOpen())) scrollLessonTop();
  $('#lesson-stage-intro').classList.add('hidden');
  const L = state.lesson;
  const p = L.perVerb.get(verb.inf);
  L.currentInf = verb.inf;
  renderVerbChips();
  renderStepPills(step);
  const past = pickForm(verb, 'past', state.dialect);
  const pp = pickForm(verb, 'pp', state.dialect);
  const hue = hueOf(verb.subId);
  const isAtomicCheck = step === 2; // finále evaluates after all 3 forms
  // Combined pass: show blue aura on fields that were wrong last attempt of this verb (only if it was requeued)
  const auraSet = (step === 1 && (p.passWrong || 0) > 0) ? (p.step1Wrong || new Set()) : new Set();

  let progressText;
  const total = L.verbs.length;
  if (step === 1) {
    progressText = t('remaining_of', L.stage2Q.length, total);
  } else {
    progressText = t('remaining', L.stage2Q.length);
  }

  const tipText = isAtomicCheck ? t('tip_atomic') : t('tip_field');
  const tipTouch = isAtomicCheck ? t('tip_atomic_touch') : t('tip_field_touch');

  const fieldHtml = (key, placeholder) => {
    const auraCls = auraSet.has(key) ? ' has-aura' : '';
    return `
      <div class="fill-row${auraCls}">
        <input data-form="${key}" placeholder="${placeholder}" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="none" enterkeyhint="next" inputmode="text" />
        <span class="field-indicator"></span>
      </div>`;
  };

  const q = $('#lesson-question');
  const audioOn = !!state.audioAfterAnswer;
  q.innerHTML = `
    <div class="q-card" style="--sub-hue:${hue}">
      <button type="button" class="audio-toggle ${audioOn ? 'is-on' : 'is-off'}" id="audio-toggle"
        aria-pressed="${audioOn ? 'true' : 'false'}"
        title="${audioOn ? t('audio_title_on') : t('audio_title_off')}">
        <span class="audio-toggle-icon" aria-hidden="true">${audioOn ? '🔊' : '🔇'}</span>
      </button>
      <div class="q-emoji">${verb.emoji || '❓'}</div>
      <div class="q-prompt">${verb.cs}</div>
      <div class="q-sub">${progressText}</div>
      <div class="enter-tip">${tipText}</div>
      <div class="enter-tip enter-tip-touch">${tipTouch}</div>
      <div class="quiz-fill-inputs">
        ${fieldHtml('inf', t('form_inf'))}
        ${fieldHtml('past', t('form_past_full'))}
        ${fieldHtml('pp', t('form_pp'))}
      </div>
      <div class="q-feedback"></div>
      <div class="q-actions">${isAtomicCheck ? `<button class="btn btn-primary" id="s2-check">${t('check_btn')}</button>` : ''}</div>
      <button type="button" class="give-up-btn" id="give-up-btn">${t('giveup_btn')}</button>
      <button type="button" class="report-btn report-btn-card" data-report="${verb.inf}" title="${t('report_btn_title')}" aria-label="${t('report_btn_title')}">⚑ ${t('report_btn')}</button>
    </div>
  `;
  wireReportBtns(q, () => {
    const answers = {};
    q.querySelectorAll('.quiz-fill-inputs input').forEach((inp) => { answers[inp.dataset.form] = inp.value.trim(); });
    const typed = Object.values(answers).some(Boolean);
    return { where: step === 2 ? 'practice_final' : 'practice', answers: typed ? answers : null, defaultCat: typed && q.querySelector('.fill-row input.wrong') ? 'rejected' : null };
  });

  maybeSantaPeek(q);
  showCardFromTop();

  const inputs = Array.from(q.querySelectorAll('.quiz-fill-inputs input'));
  const fieldResults = {};
  let finalized = false;
  // Čas posledního dotyku prstu/myši V RÁMCI stránky. Slouží k rozlišení, čím se
  // pohnul focus: stiskem "Další" na systémové klávesnici (ta žádný pointerdown
  // do stránky nepošle) vs. klepnutím prstem na jiné pole (to pointerdown pošle).
  let lastPointerDownAt = 0;
  const giveUpBtn = q.querySelector('#give-up-btn');

  const markField = (inp) => {
    const key = inp.dataset.form;
    if (key in fieldResults) return;
    const good = isAnswerCorrect(inp.value, verb, key, state.dialect);
    fieldResults[key] = good;
    inp.classList.add(good ? 'correct' : 'wrong');
    inp.disabled = true;
    const ind = inp.closest('.fill-row').querySelector('.field-indicator');
    if (good) {
      ind.innerHTML = '<span class="fi-icon">✓</span>';
      ind.className = 'field-indicator correct';
    } else {
      const correctForm = pickForm(verb, key, state.dialect);
      ind.innerHTML = `<span class="fi-icon">✗</span><span class="fi-correct">${correctForm}</span>`;
      ind.className = 'field-indicator wrong';
    }
  };

  const finalize = () => {
    if (finalized) return;
    finalized = true;
    if (giveUpBtn) giveUpBtn.classList.add('hidden');
    inputs.forEach((inp) => markField(inp));
    const allRight = inputs.every((inp) => fieldResults[inp.dataset.form]);

    let msg = '';
    if (step === 1) {
      // Combined pass: per-field check. Right → remove from queue (1× clean clears it).
      // Wrong → push to end of queue (must be re-attempted later until 1× clean).
      const wrongFields = new Set();
      Object.entries(fieldResults).forEach(([k, v]) => { if (!v) wrongFields.add(k); });
      p.step1Wrong = wrongFields; // remembered for blue aura on requeue
      if (allRight) {
        L.stage2Q.shift();
        p.passCleared = true;
        L.lastCleared = verb.inf;
        L.streak = (L.streak || 0) + 1;
        const streakKey = (L.streak >= 3) ? 'fb_streak'
          : ((p.passWrong || 0) > 0 ? 'fb_pass_redo_ok' : 'fb_pass_ok');
        msg = '✅ ' + t(streakKey);
      } else {
        p.passWrong = (p.passWrong || 0) + 1;
        L.stage2Q.push(L.stage2Q.shift());
        L.streak = 0;
        msg = '🔍 ' + t('fb_pass_wrong');
      }
    } else if (step === 2) {
      // Finále: atomic. 1× right clears it. Wrong → requeue.
      if (allRight) {
        L.stage2Q.shift();
        p.finalCleared = true;
        L.lastCleared = verb.inf;
        L.streak = (L.streak || 0) + 1;
        const streakKey = (L.streak >= 3) ? 'fb_streak' : 'fb_finale_ok';
        msg = '✅ ' + t(streakKey);
      } else {
        // Leitner-style spacing instead of "always to the end". On the first
        // miss the verb comes back after a short detour (so the student isn't
        // grilled on the same word immediately, but also doesn't have to wait
        // for the whole queue to cycle). On repeated misses the gap widens.
        p.finalWrong = (p.finalWrong || 0) + 1;
        p.finalHadError = true;
        const current = L.stage2Q.shift();
        const remaining = L.stage2Q.length;
        const back = p.finalWrong === 1 ? Math.min(3, remaining)
                   : p.finalWrong === 2 ? Math.min(6, remaining)
                   : remaining; // 3+ misses → straight to the end
        L.stage2Q.splice(back, 0, current);
        L.streak = 0;
        msg = '❌ ' + t('fb_finale_wrong');
      }
    }

    const fb = q.querySelector('.q-feedback');
    fb.innerHTML = msg;
    fb.className = `q-feedback ${allRight ? 'correct' : 'wrong'}`;
    // Short confirmation cue. Always the same glass-chime for any correct
    // answer (streak included) — separate streak chord turned out too musical.
    playUiSound(allRight ? 'correct' : 'wrong');
    // Read the three correct forms aloud if the student opted in via the
    // top-right toggle. Small delay so the feedback text + cue play first.
    if (state.audioAfterAnswer) {
      setTimeout(() => {
        try { speak(`${phonInf(verb.inf)}, ${phon(past)}, ${phon(pp)}`, state.dialect); } catch (_) {}
      }, 600);
    }
    persistProgress();
    persistActiveLesson();
    L.currentInf = null;
    renderVerbChips();
    const checkBtn = q.querySelector('#s2-check');
    if (checkBtn) checkBtn.classList.add('hidden');
    const next = document.createElement('button');
    next.className = 'next-btn-corner';
    next.textContent = t('next_btn');
    next.addEventListener('click', stage2Next, { once: true });
    q.querySelector('.q-card').appendChild(next);
    if (!keepKeyboardOpen(q.querySelector('.q-card'), () => next.click())) next.focus({ preventScroll: true });
    updateLessonBar();
  };

  inputs.forEach((inp, idx) => {
    // Poslední pole má "done" (✓) hint, ostatní "next" (➤). Android klávesnice
    // podle toho zobrazí správné akční tlačítko místo defaultní "Next" šipky,
    // která by jen přesunula focus bez vyvolání naší kontroly.
    inp.setAttribute('enterkeyhint', idx === inputs.length - 1 ? 'done' : 'next');

    const advance = (e) => {
      if (e) e.preventDefault();
      if (!isAtomicCheck) {
        markField(inp);
        const nextEmpty = inputs.find((x) => !(x.dataset.form in fieldResults));
        if (nextEmpty) nextEmpty.focus({ preventScroll: true });
        else finalize();
      } else {
        if (idx < inputs.length - 1) inputs[idx + 1].focus({ preventScroll: true });
        else finalize();
      }
    };

    // Touch zařízení (mobil/tablet) — některé Android klávesnice "Next" tlačítko
    // emitují jako Tab. Na PC s hw klávesnicí má Tab klasicky přeskakovat focus.
    const isTouchDevice = (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches)
      || (navigator.maxTouchPoints || 0) > 0;
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') advance(e);
      else if (e.key === 'Tab' && isTouchDevice) advance(e);
    });
    // Fallback pro Android klávesnice, které "Next" emitují jako insertLineBreak
    // přes beforeinput místo keydown (žádný Enter event neproběhne).
    inp.addEventListener('beforeinput', (e) => {
      if (e.inputType === 'insertLineBreak') advance(e);
    });
    // Záchytná síť pro klávesnice (např. Samsung), jejichž "Další" tlačítko udělá
    // nativní skok focusu na další pole BEZ keydown i beforeinput — pak by se
    // opuštěné pole nikdy nezkontrolovalo. Spustí se JEN když focus přeskočil bez
    // dotyku v stránce (= stisk "Další"). Když student ťukne prstem jinam,
    // předchází tomu pointerdown a kontrolu schválně NEspustíme.
    inp.addEventListener('pointerdown', () => { lastPointerDownAt = Date.now(); });
    if (!isAtomicCheck) {
      inp.addEventListener('focusin', () => {
        if (finalized) return;
        // Focus se pohnul kvůli dotyku prstem → nekontrolovat, jen přesunout.
        if (Date.now() - lastPointerDownAt < 700) {
          // Přeskakováním mezi poli prstem/myší se pole nezkontroluje a fáze
          // ztrácí smysl — student nedostane zpětnou vazbu po každém tvaru.
          // Když nechal za sebou vyplněné a nezkontrolované pole, připomeneme
          // Enter (jednou za lekci, až napodruhé, ať to není otravné).
          const nechalNezkontrolovane = inputs.some((o) =>
            o !== inp && o.value.trim() !== '' && !(o.dataset.form in fieldResults));
          if (nechalNezkontrolovane) noteManualFieldSwitch();
          return;
        }
        let marked = false;
        inputs.forEach((other) => {
          if (other === inp) return;
          if (other.dataset.form in fieldResults) return;
          if (other.value.trim() === '') return;
          markField(other);
          marked = true;
        });
        if (marked && !inputs.some((x) => !(x.dataset.form in fieldResults))) finalize();
      });
    }
  });

  if (isAtomicCheck) {
    q.querySelector('#s2-check').addEventListener('click', finalize);
  }

  // Audio toggle (top-right corner of the card). Persists across questions
  // and sessions; reflects state without forcing a re-render of the card.
  const audioBtn = q.querySelector('#audio-toggle');
  if (audioBtn) {
    audioBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.audioAfterAnswer = !state.audioAfterAnswer;
      localStorage.setItem('audioAfterAnswer', state.audioAfterAnswer ? 'true' : 'false');
      const on = state.audioAfterAnswer;
      audioBtn.classList.toggle('is-on', on);
      audioBtn.classList.toggle('is-off', !on);
      audioBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      audioBtn.title = on ? t('audio_title_on') : t('audio_title_off');
      const icon = audioBtn.querySelector('.audio-toggle-icon');
      if (icon) icon.textContent = on ? '🔊' : '🔇';
      // If the student just turned audio on AFTER finalizing, play the forms now
      // so they don't have to wait for the next verb.
      if (on && finalized) {
        try { speak(`${phonInf(verb.inf)}, ${phon(past)}, ${phon(pp)}`, state.dialect); } catch (_) {}
      }
    });
  }

  // Give-up: requires double-tap to prevent accidental triggers (especially on mobile)
  let giveUpArmed = false;
  let giveUpResetTimer = null;
  giveUpBtn?.addEventListener('click', () => {
    if (finalized) return;
    if (!giveUpArmed) {
      giveUpArmed = true;
      const orig = giveUpBtn.textContent;
      giveUpBtn.textContent = t('giveup_confirm');
      giveUpBtn.classList.add('armed');
      giveUpResetTimer = setTimeout(() => {
        giveUpArmed = false;
        giveUpBtn.textContent = orig;
        giveUpBtn.classList.remove('armed');
      }, 2500);
      return;
    }
    if (giveUpResetTimer) clearTimeout(giveUpResetTimer);
    // Mark gave-up on the per-verb record so final status can become 'red'
    if (step === 2) p.gaveUp = true;
    inputs.forEach((inp) => {
      const k = inp.dataset.form;
      if (k in fieldResults) return;
      const correctForm = pickForm(verb, k, state.dialect);
      inp.value = correctForm;
      inp.disabled = true;
      inp.classList.add('gave-up');
      fieldResults[k] = false;
      const ind = inp.closest('.fill-row').querySelector('.field-indicator');
      if (ind) { ind.innerHTML = ''; ind.className = 'field-indicator'; }
    });
    finalize();
  });

  focusFirstField(q);
  updateStageDots();
  updateLessonBar();
}

function finishLesson() {
  scrollLessonTop();
  const L = state.lesson;
  L.done = true;
  // Telemetry — how many verbs ended up in each bucket
  const counts = { green: 0, yellow: 0, red: 0 };
  L.perVerb.forEach((p) => { counts[p.status] = (counts[p.status] || 0) + 1; });
  track('lesson_completed', { sub: L.sub.id, green: counts.green, yellow: counts.yellow, red: counts.red });
  clearActiveLesson(); // lesson finished — no resume needed
  // Save to progress. Per-lesson binary accumulation:
  //   - attempts: number of lessons that included this verb (incl. this one)
  //   - errors:   subset of those that ended yellow / red / gave-up
  //   - lastWrong: timestamp of the most recent error-ending lesson
  // errorRate = errors / attempts → drives the "Slabá místa" selection later.
  const now = Date.now();
  L.perVerb.forEach((p, inf) => {
    const prev = state.progress[inf] || {};
    const erred = p.status !== 'green' || !!p.gaveUp;
    // "Slipped from green": a verb that had been mastered (green) just dropped.
    // We tag it with a timestamp so it (a) jumps the queue in the next daily
    // review and (b) keeps the group medal in a weakened state instead of
    // wiping it. The tag clears the moment the verb is green again.
    const slipped = p.status !== 'green' && (prev.status === 'green' || prev.slippedAt);
    state.progress[inf] = {
      status: p.status,
      lastSeen: now,
      attempts: (prev.attempts || 0) + 1,
      errors: (prev.errors || 0) + (erred ? 1 : 0),
      lastWrong: erred ? now : (prev.lastWrong || null),
      slippedAt: slipped ? (prev.slippedAt || now) : null,
      // Označeno ve fázi „Zadrž!" → cílovka ho prověřuje častěji (selectSlabaMista).
      markedAt: p.hard ? now : (prev.markedAt || null),
      // Kolik kontrol v řadě sloveso prošlo bez chyby (viz CHECK_DAYS).
      cleanStreak: nextCleanStreak(prev, erred, now),
    };
  });
  persistProgress();
  markStudyToday();

  $('.lesson-active').classList.add('hidden');
  document.body.classList.remove('practicing');
  $('.lesson-results').classList.remove('hidden');
  // Adapt the two result actions to the score and lesson type:
  //   - Slabá místa (isReview): "Další porce slabin" (re-pick) + "Zpět na skupiny"
  //   - Regular lesson, all green: "Procvičit znovu" + "Zpět na všechny skupiny"
  //   - Regular lesson, some misses: "Procvičit jen ta zlobivá" + "Nová lekce"
  const allGreen = ((counts.yellow || 0) + (counts.red || 0)) === 0;
  const isReview = !!(L.sub && L.sub.isReview);
  const againBtn = $('#results-again');
  const newBtn = $('#results-new');
  if (againBtn && newBtn) {
    // Replace nodes to wipe any prior listeners, then re-bind for this run.
    const freshAgain = againBtn.cloneNode(true);
    const freshNew = newBtn.cloneNode(true);
    againBtn.replaceWith(freshAgain);
    newBtn.replaceWith(freshNew);
    freshAgain.removeAttribute('data-tone');
    freshNew.removeAttribute('data-tone');
    if (isReview) {
      freshAgain.textContent = t('next_weak_batch');
      freshAgain.addEventListener('click', () => {
        // Tear down current lesson, then re-pick a fresh batch
        state.lesson = null;
        startSlabaMista();
      });
      freshNew.textContent = t('res_back_all');
      freshNew.addEventListener('click', exitLesson);
    } else if (L.isReview) {
      // Cílovka sekce / velký test: chyby → zopakovat jen je, jinak další
      // dávka (u velkého testu nové zamíchání). „Nová skupina" tu nedává smysl.
      const sec = state.data.sections.find((s) => s.id === L.sub.id);
      const missed = L.verbs.filter((v) => L.perVerb.get(v.inf).status !== 'green');
      const mode = L.reviewMode || 'slaba';
      if (!allGreen && sec) {
        freshAgain.textContent = t('res_again');
        freshAgain.addEventListener('click', () => { state.lesson = null; startSectionReview(sec, missed, mode); });
      } else {
        freshAgain.textContent = t(mode === 'big' ? 'res_big_again' : 'next_weak_batch');
        freshAgain.addEventListener('click', () => { state.lesson = null; if (sec) startSectionReview(sec, null, mode); else exitLesson(); });
      }
      freshNew.textContent = t('res_back_all');
      freshNew.addEventListener('click', exitLesson);
    } else if (allGreen) {
      freshAgain.textContent = t('res_again_all');
      freshAgain.addEventListener('click', againFullLesson);
      freshNew.textContent = t('res_back_all');
      freshNew.addEventListener('click', exitLesson);
    } else {
      freshAgain.textContent = t('res_again');
      freshAgain.setAttribute('data-tone', 'res_again');
      freshAgain.addEventListener('click', againOnlyProblem);
      freshNew.textContent = t('res_new');
      freshNew.setAttribute('data-tone', 'res_new');
      freshNew.addEventListener('click', exitLesson);
    }
  }
  $('#results-summary').innerHTML = `
    <div class="stat stat-green"><div class="stat-num">${counts.green || 0}</div><div class="stat-label">${t('stat_green')}</div></div>
    <div class="stat stat-yellow"><div class="stat-num">${counts.yellow || 0}</div><div class="stat-label">${t('stat_yellow')}</div></div>
    <div class="stat stat-red"><div class="stat-num">${counts.red || 0}</div><div class="stat-label">${t('stat_red')}</div></div>
  `;
  // Celebration confetti — intensity scales with success rate
  try {
    const total = (counts.green || 0) + (counts.yellow || 0) + (counts.red || 0);
    const successRate = total ? ((counts.green || 0) + 0.4 * (counts.yellow || 0)) / total : 1;
    // Map 0..1 success rate → 0.55..1.6 intensity (always some celebration)
    const intensity = 0.55 + successRate * 1.05;
    window.celebrate && window.celebrate({ intensity });
  } catch (_) {}
  // „Další skupina ⏭️" — po dokončené skupině se dá pokračovat rovnou, bez
  // návratu do přehledu. U opakovacích režimů žádná „další" skupina není.
  const nextSubBtn = $('#results-next-sub');
  if (nextSubBtn) {
    const nextSub = isRealGroupLesson(L) ? nextOpenSubAfter(L.sub.id) : null;
    nextSubBtn.classList.toggle('hidden', !nextSub);
    nextSubBtn.onclick = nextSub ? () => {
      track('results_next_sub', { from: L.sub.id, to: nextSub.id });
      state.lesson = null;
      startLesson(nextSub);
    } : null;
    if (nextSub) nextSubBtn.textContent = t('res_next_sub');
  }

  // Připomínka cílovky má přednost před bannerem s instalací — dvě výzvy na
  // jedné obrazovce se perou a student neudělá ani jednu.
  // Kartička „Co si appka zapsala" jen když se zrovna neukazuje připomínka
  // cílovky (ta si navíc vede počítadlo, takže se volá vždy první).
  const nudgedSlaba = maybeShowSlabaNudge(
    (L.sub && L.sub.id === 'slabaMista') || L.isReview ? 'slaba' : isReview ? 'review' : 'group'
  );
  // Cílovka je na řadě → hlavní volba je ona, další skupina jen jako odkaz.
  if (nextSubBtn) {
    nextSubBtn.classList.toggle('btn-primary', !nudgedSlaba);
    nextSubBtn.classList.toggle('btn-link', nudgedSlaba);
    nextSubBtn.classList.toggle('is-demoted', nudgedSlaba);
    if (!nextSubBtn.classList.contains('hidden')) {
      nextSubBtn.textContent = nudgedSlaba ? t('res_next_sub_later') : t('res_next_sub');
    }
  }
  const nudged = nudgedSlaba || renderResultsMemo(L, isRealGroupLesson(L));
  // Offer "Install app" after the success moment — short delay so the user
  // first sees their result. Throttled to once per 7 days via install.js.
  if (!nudged) {
    setTimeout(() => { try { window.showInstallBanner && window.showInstallBanner(); } catch (_) {} }, 1800);
  }
  const list = $('#results-list');
  list.innerHTML = '';
  L.verbs.forEach((v) => {
    const p = L.perVerb.get(v.inf);
    const past = pickForm(v, 'past', state.dialect);
    const pp = pickForm(v, 'pp', state.dialect);
    const row = document.createElement('div');
    row.className = `result-row ${p.status}`;
    row.innerHTML = `
      <span class="emoji">${v.emoji || '❓'}</span>
      <span class="forms"><strong>${v.inf}</strong> – ${past} – ${pp}</span>
      <span class="cs">${v.cs}</span>
      <span class="status-dot dot ${p.status}"></span>
    `;
    list.appendChild(row);
  });
}

// Jednorázová kartička na výsledcích (první dokončená skupina na zařízení):
// ukáže, co si appka o studentovi zapsala, a vysvětlí, že z toho skládá
// cílovku. Vrací true, když se zobrazila.
function renderResultsMemo(L, isGroup) {
  let box = $('#results-memo');
  if (!box) {
    const anchor = $('#results-slaba-nudge');
    if (!anchor) return false;
    box = document.createElement('div');
    box.id = 'results-memo';
    box.className = 'results-memo hidden';
    anchor.parentNode.insertBefore(box, anchor);
  }
  box.classList.add('hidden');
  if (!isGroup) return false;
  try { if (localStorage.getItem('memoCardSeen')) return false; } catch (_) { return false; }
  const good = L.verbs.filter((v) => L.perVerb.get(v.inf).status === 'green').map((v) => v.inf);
  const bad = L.verbs.filter((v) => L.perVerb.get(v.inf).status !== 'green').map((v) => v.inf);
  const row = (cls, icon, label, list) => list.length
    ? `<div class="memo-row ${cls}"><span class="memo-lbl">${icon} ${label}:</span> <span class="memo-verbs">${list.join(', ')}</span></div>`
    : '';
  box.innerHTML = `
    <strong class="memo-title">${t('memo_title')}</strong>
    ${row('memo-good', '✅', t('memo_good'), good)}
    ${row('memo-bad', '⚠️', t('memo_bad'), bad)}
    <p class="memo-p">${t(bad.length ? 'memo_bad_p' : 'memo_clean_p')}</p>`;
  box.classList.remove('hidden');
  try { localStorage.setItem('memoCardSeen', todayKey()); } catch (_) {}
  track('memo_card_shown', { good: good.length, bad: bad.length });
  return true;
}

function persistProgress() {
  localStorage.setItem('progress', JSON.stringify(state.progress));
  cloud.pushSoon();
}

// ----- Vánoční vzhled: sníh + vypínač v Nastavení -----
// Čepice na logu a světýlka v hlavičce jsou čisté CSS (html.xmas). Sníh je
// pár vloček za obsahem; při procvičování ho CSS schová.
function xmasSnowOn() {
  try { return localStorage.getItem('xmasSnow') !== '0'; } catch (_) { return true; }
}
function renderXmasSnow() {
  document.querySelector('.xmas-snow')?.remove();
  if (!isXmasSeason() || !xmasSnowOn()) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const layer = document.createElement('div');
  layer.className = 'xmas-snow';
  layer.setAttribute('aria-hidden', 'true');
  const count = window.innerWidth < 600 ? 16 : 26;
  const r = (a, b) => a + Math.random() * (b - a);
  for (let i = 0; i < count; i++) {
    const f = document.createElement('span');
    const glyph = Math.random() < 0.3;
    f.className = glyph ? 'xmas-flake is-glyph' : 'xmas-flake';
    if (glyph) f.textContent = '❄';
    const size = glyph ? r(10, 16) : r(4, 8);
    const dur = r(10, 20);
    f.style.cssText = `left:${r(0, 100)}vw;--size:${size}px;--sway:${r(-6, 6)}vw;`
      + `animation-duration:${dur}s;animation-delay:${-r(0, dur)}s;opacity:${r(0.45, 0.9).toFixed(2)}`;
    layer.appendChild(f);
  }
  document.body.prepend(layer);
}
function renderXmasSettings() {
  const list = document.querySelector('#settings-modal .settings-list');
  if (!list) return;
  let btn = $('#settings-snow');
  if (!isXmasSeason()) { btn?.remove(); return; }
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'settings-snow';
    btn.className = 'settings-item';
    btn.innerHTML = '<span class="settings-item-icon">❄️</span><span class="settings-item-text">'
      + '<span class="settings-item-name"></span><span class="settings-item-desc"></span></span>';
    btn.addEventListener('click', () => {
      try { localStorage.setItem('xmasSnow', xmasSnowOn() ? '0' : '1'); } catch (_) {}
      renderXmasSnow();
      renderXmasSettings();
      track('xmas_snow_toggle', { on: String(xmasSnowOn()) });
    });
    list.prepend(btn);
  }
  btn.querySelector('.settings-item-name').textContent = t('settings_snow_name');
  btn.querySelector('.settings-item-desc').textContent = t(xmasSnowOn() ? 'settings_snow_on' : 'settings_snow_off');
}

function openSettingsModal() {
  const modal = $('#settings-modal');
  if (!modal) return;
  // Show "Spravovat předplatné" only for signed-in premium users.
  updatePortalBtn();
  // Close the menu dropdown if open.
  try { $('#menu-dropdown').classList.remove('open'); } catch (_) {}
  modal.classList.remove('hidden');
}
function closeSettingsModal() {
  const modal = $('#settings-modal');
  if (modal) modal.classList.add('hidden');
}

// ----- Streak reward modal -----
function updateStreakRewardBadge() {
  const btn = $('#streak-reward-btn');
  if (!btn) return;
  const sr = state.streakRewards || {};
  const hasPending = (sr.pendingMilestones || []).length > 0;
  // Premium gets everything — no need for the header gift badge.
  btn.classList.toggle('hidden', !hasPending || !!state.premium);
}

// Returns subIds eligible for the wildcard milestone: all locked, not-yet-base, not yet streak-unlocked.
function wildcardCandidates() {
  if (!state.data) return [];
  const taken = new Set([...FREE_SUB_BASE, ...(state.streakRewards?.unlockedSubIds || [])]);
  const ids = [];
  for (const sec of state.data.sections) {
    for (const sub of sec.subsections) {
      // Skip section-header pseudo-rows that have no verbs.
      if (!sub.verbs || sub.verbs.length === 0) continue;
      if (!taken.has(sub.id)) ids.push(sub.id);
    }
  }
  return ids;
}

function openStreakRewardModal(milestoneDay) {
  const modal = $('#streak-reward-modal');
  if (!modal || !state.data) return;
  const milestone = milestoneFor(milestoneDay);
  if (!milestone) return;

  // Header copy (tone-aware).
  $('#srm-title').textContent = t('streak_title_h');
  $('#srm-sub').textContent = t('streak_sub_h', milestoneDay);
  $('#srm-foot').textContent = t('streak_foot_h');
  $('#srm-emoji').textContent = milestoneDay >= 30 ? '👑' : milestoneDay >= 14 ? '💎' : milestoneDay >= 7 ? '⭐' : '🎁';

  const optsEl = $('#srm-options');
  optsEl.innerHTML = '';
  let optionIds = milestone.options;
  const isWildcard = optionIds === null;
  optsEl.classList.toggle('srm-wildcard', isWildcard);
  if (isWildcard) optionIds = wildcardCandidates();

  // Filter out any already-unlocked (defensive — shouldn't happen if pendingMilestones is well-managed).
  const taken = new Set([...FREE_SUB_BASE, ...(state.streakRewards?.unlockedSubIds || [])]);
  optionIds = optionIds.filter((id) => !taken.has(id));

  if (optionIds.length === 0) {
    // Nothing left to give (e.g. all groups already unlocked). Just claim and bail.
    claimMilestoneSilently(milestoneDay);
    return;
  }

  optionIds.forEach((subId) => {
    const sub = findSubById(subId);
    if (!sub) return;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'srm-option';
    card.style.setProperty('--sub-hue', hueOf(subId));
    const examples = (sub.verbs || []).slice(0, 3).map((v) => v.inf).join(', ');
    const count = (sub.verbs || []).length;
    const countLabel = `${count} ${t('plur_verbs', count)}`;
    const pattern = sub.title || sub.id;
    card.innerHTML = `
      <div class="srm-option-pattern">${pattern}</div>
      <div class="srm-option-count">${sub.id} · ${countLabel}</div>
      <div class="srm-option-examples">${examples}</div>
      <span class="srm-option-cta">${t('pick_btn')}</span>
    `;
    card.addEventListener('click', () => claimMilestone(milestoneDay, subId));
    optsEl.appendChild(card);
  });

  modal.classList.remove('hidden');
}

function closeStreakRewardModal() {
  const modal = $('#streak-reward-modal');
  if (modal) modal.classList.add('hidden');
}

// Streak info modal — explains tiers + grace period. Opened by clicking the
// streak pill on the lesson picker. Purely informational; no state changes.
function openStreakInfoModal() {
  const modal = $('#streak-info-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
}
function closeStreakInfoModal() {
  const modal = $('#streak-info-modal');
  if (modal) modal.classList.add('hidden');
}

function claimMilestoneSilently(day) {
  const sr = state.streakRewards;
  sr.pendingMilestones = sr.pendingMilestones.filter((d) => d !== day);
  if (!sr.claimedMilestones.includes(day)) sr.claimedMilestones.push(day);
  saveStreakRewards();
  updateStreakRewardBadge();
  cloud.pushSoon();
}

function claimMilestone(day, subId) {
  const sr = state.streakRewards;
  if (!sr.unlockedSubIds.includes(subId)) sr.unlockedSubIds.push(subId);
  sr.pendingMilestones = sr.pendingMilestones.filter((d) => d !== day);
  if (!sr.claimedMilestones.includes(day)) sr.claimedMilestones.push(day);
  saveStreakRewards();
  try { track('streak_reward_claimed', { day, subId }); } catch (_) {}
  cloud.pushSoon();
  closeStreakRewardModal();
  // Refresh lesson picker so the newly-unlocked group is no longer locked,
  // and stats strip so the new trophy appears next to the streak number.
  if (state.currentView === 'lesson' && !state.lesson) {
    renderLessonPicker();
    renderStatsStrip();
  }
  // If more pending milestones exist, queue next modal after a short beat.
  if (sr.pendingMilestones.length > 0) {
    const next = sr.pendingMilestones[0];
    setTimeout(() => openStreakRewardModal(next), 350);
  } else {
    updateStreakRewardBadge();
  }
}

// Wipe all learning progress: per-verb mastery, study-day streak, and any
// in-flight lesson. If signed in, also clears the user's Firestore doc.
async function resetProgress() {
  const signedIn = !!(state.user);
  const msg = signedIn ? t('reset_confirm_cloud') : t('reset_confirm');
  if (!confirm(msg)) return;
  try {
    state.progress = {};
    localStorage.setItem('progress', '{}');
    localStorage.setItem('studyDays', '[]');
    localStorage.removeItem(ACTIVE_LESSON_KEY);
    localStorage.setItem(ACTIVE_LESSON_AT_KEY, String(Date.now())); // tombstone propagates to other devices
    state.streakRewards = { unlockedSubIds: [], claimedMilestones: [], pendingMilestones: [], maxStreakReached: 0 };
    saveStreakRewards();
    updateStreakRewardBadge();
    if (signedIn) {
      try { await cloud.clearCloudProgress(); } catch (e) { console.error(e); }
    }
    try { track('reset_progress', { signedIn }); } catch (_) {}
    try { $('#menu-dropdown').classList.remove('open'); } catch (_) {}
    renderLessonPicker();
  } catch (e) {
    console.error('Reset failed', e);
    alert(t('generic_fail'));
  }
}

// ---------- Macro progress: mastery counts, group medals, study streak ----------
function loadStudyDays() {
  try { return new Set(JSON.parse(localStorage.getItem('studyDays') || '[]')); } catch { return new Set(); }
}
function saveStudyDays(set) {
  localStorage.setItem('studyDays', JSON.stringify(Array.from(set)));
}
function todayKey() {
  const d = new Date();
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function markStudyToday() {
  const days = loadStudyDays();
  days.add(todayKey());
  saveStudyDays(days);
  checkStreakMilestones();
  cloud.pushSoon();
}

// After any study event, check whether the current streak crossed a milestone
// the user hasn't yet claimed or queued. Updates state.streakRewards and
// triggers UI to surface a pending reward (header 🎁 badge + auto-open modal
// if user is on the lesson picker).
function checkStreakMilestones() {
  const streak = computeStreak();
  const sr = state.streakRewards || (state.streakRewards = loadStreakRewards());
  if (streak > (sr.maxStreakReached || 0)) sr.maxStreakReached = streak;
  // Premium users already have everything unlocked — keep the trophy/max
  // tracking (so a trophy still appears in the cabinet) but don't queue any
  // unclaimed group rewards.
  if (state.premium) {
    saveStreakRewards();
    updateStreakRewardBadge();
    if (state.currentView === 'lesson' && !state.lesson) renderStatsStrip();
    return;
  }
  const eligible = STREAK_MILESTONES
    .filter((m) => sr.maxStreakReached >= m.days)
    .map((m) => m.days);
  let added = false;
  eligible.forEach((d) => {
    const claimed = sr.claimedMilestones.includes(d);
    const pending = sr.pendingMilestones.includes(d);
    if (!claimed && !pending) {
      sr.pendingMilestones.push(d);
      added = true;
    }
  });
  saveStreakRewards();
  updateStreakRewardBadge();
  // Refresh strip so a newly-earned trophy renders right away (independent of modal flow).
  if (state.currentView === 'lesson' && !state.lesson) renderStatsStrip();
  if (added) {
    // Auto-open modal only on lesson picker (don't interrupt mid-lesson).
    if (state.currentView === 'lesson' && !state.lesson) {
      const nextDay = sr.pendingMilestones[0];
      openStreakRewardModal(nextDay);
    }
  }
}
function computeStreak() {
  const days = loadStudyDays();
  let streak = 0;
  const cur = new Date();
  // Grace period: if today is missing but yesterday is in studyDays, count
  // from yesterday. This keeps the streak visible until the end of "today"
  // so users don't see a sudden 0 right after midnight before they've had a
  // chance to study. The streak still breaks at the next midnight if not
  // refreshed (yesterday becomes the-day-before-yesterday → no grace).
  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (!days.has(fmt(cur))) {
    cur.setDate(cur.getDate() - 1);
    if (!days.has(fmt(cur))) return 0;
  }
  while (true) {
    if (days.has(fmt(cur))) {
      streak++;
      cur.setDate(cur.getDate() - 1);
    } else break;
  }
  return streak;
}
// True when the visible streak depends on the grace period — i.e. today is
// missing from studyDays but yesterday is present. Used by the UI to surface
// "dodělej dnes" hint.
function isStreakPending() {
  const days = loadStudyDays();
  const d = new Date();
  const fmt = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  if (days.has(fmt(d))) return false;
  d.setDate(d.getDate() - 1);
  return days.has(fmt(d));
}
function computeMacroStats() {
  const all = flattenVerbs(state.data);
  let mastered = 0, inProgress = 0;
  all.forEach((v) => {
    const p = state.progress[v.inf];
    if (p?.status === 'green') mastered++;
    else if (p?.status === 'yellow') inProgress++;
  });
  let masteredGroups = 0, totalGroups = 0;
  state.data.sections.forEach((sec) => sec.subsections.forEach((sub) => {
    totalGroups++;
    if (sub.verbs.every((v) => state.progress[v.inf]?.status === 'green')) masteredGroups++;
  }));
  return { mastered, inProgress, total: all.length, masteredGroups, totalGroups, streak: computeStreak() };
}
function plurDays(n) { return t('plur_days_row', n); }
function plurDayWord(n) { return t('plur_day', n); }

// Inline smart label for the streak pill — communicates the streak reward
// system without growing the pill (replaces the plain "N dní v řadě" label).
function streakLabelText(streak, maxStreak, pending) {
  const sr = state.streakRewards || {};
  const rewardPending = (sr.pendingMilestones || []).length > 0;
  // Premium has every group unlocked — drop the reward-related copy and just
  // surface the streak number (or the grace warning when at risk).
  if (state.premium) {
    if (pending && streak > 0) return t('streak_label_grace');
    if (streak === 0) return t('start_today');
    return t('streak_label_premium');
  }
  if (rewardPending) return t('streak_label_pending');
  if (pending && streak > 0) return t('streak_label_grace', streak, plurDays(streak));
  const next = STREAK_MILESTONES.find((m) => maxStreak < m.days);
  if (!next) return t('streak_label_maxed', streak, plurDays(streak));
  if (streak === 0) return t('streak_label_zero');
  const remaining = next.days - streak;
  return t('streak_label_progress', streak, plurDays(streak), remaining, plurDayWord(remaining));
}
function renderStatsStrip() {
  const c = $('#stats-strip');
  if (!c || !state.data) return;
  const s = computeMacroStats();
  const pct = s.total ? Math.round((s.mastered / s.total) * 100) : 0;
  const groupPct = s.totalGroups ? Math.round((s.masteredGroups / s.totalGroups) * 100) : 0;
  const streakBig = s.streak >= 3 ? ' is-hot' : '';
  c.innerHTML = `
    <div class="stat-pill stat-pill-mastery is-clickable" id="mastery-info-open" role="button" tabindex="0" aria-label="${t('stat_verbs_aria')}">
      <div class="stat-pill-head">
        <span class="stat-pill-icon">🎯</span>
        <span class="stat-pill-num">${s.mastered}<span class="stat-pill-of"> / ${s.total}</span></span>
      </div>
      <div class="stat-pill-label">${t('stats_mastered_verbs')}</div>
      <div class="stat-pill-bar"><div class="stat-pill-bar-fill" style="width:${pct}%"></div></div>
    </div>
    ${(() => {
      const max = Math.max(s.streak, state.streakRewards?.maxStreakReached || 0);
      const trophies = earnedTrophies(max);
      const pending = isStreakPending();
      const labelText = streakLabelText(s.streak, max, pending);
      const trophyHTML = trophies.length
        ? `<div class="stat-pill-trophies" aria-label="${t('stats_trophies_aria')}">${trophies.map((tr) => `<span class="trophy" title="${t(tr.labelKey)}">${tr.icon}</span>`).join('')}</div>`
        : '';
      return `
    <div class="stat-pill stat-pill-streak is-clickable${streakBig}${trophies.length ? ' has-trophies' : ''}${pending ? ' is-pending' : ''}" id="streak-info-open" role="button" tabindex="0" aria-label="${t('streak_pill_aria')}">
      <div class="stat-pill-streak-main">
        <div class="stat-pill-head">
          <span class="stat-pill-icon">${isXmasSeason() ? '🕯️' : '🔥'}</span>
          <span class="stat-pill-num">${s.streak}<span class="stat-pill-unit"> ${plurDayWord(s.streak)}</span></span>
        </div>
        <div class="stat-pill-label">${labelText}</div>
      </div>
      ${trophyHTML}
    </div>`;
    })()}
    <div class="stat-pill stat-pill-groups is-clickable" id="groups-info-open" role="button" tabindex="0" aria-label="${t('stat_groups_aria')}">
      <div class="stat-pill-head">
        <span class="stat-pill-icon">🏅</span>
        <span class="stat-pill-num">${s.masteredGroups}<span class="stat-pill-of"> / ${s.totalGroups}</span></span>
      </div>
      <div class="stat-pill-label">${t('stats_mastered_groups')}</div>
      <div class="stat-pill-bar"><div class="stat-pill-bar-fill" style="width:${groupPct}%"></div></div>
    </div>
  `;
}

function exitLesson() {
  // Jen po DOKONČENÉ skupině — odchod tlačítkem „Zpět" uprostřed lekce
  // (#lesson-exit) nic zvýrazňovat nemá.
  const justDone = (state.lesson && state.lesson.done && isRealGroupLesson(state.lesson))
    ? state.lesson.sub.id : null;
  state.lesson = null;
  $('.lesson-active').classList.add('hidden');
  document.body.classList.remove('practicing');
  $('.lesson-results').classList.add('hidden');
  $('.lesson-picker').classList.remove('hidden');
  $('#step-pills').innerHTML = '';
  $('#verb-chips').innerHTML = '';
  renderLessonPicker();
  renderStatsStrip();
  // Vysvětlení cílovky se ukáže při prvním návratu na přehled, kdy už je z čeho
  // ji složit — i když student mezitím šel rovnou na další skupinu.
  const introShown = maybeShowSlabaIntro();
  if (justDone && !introShown && !maybeShowTrialNudge()) highlightJustDoneSub(justDone);
}

function stageIntroStart() {
  const s = state.lesson.stage;
  if (s === 1) stage1Study();
  else if (s === 1.5) stage1Mark();
  else if (s === 2) stage2Next();
}

function againOnlyProblem() {
  // restart with only yellow + red verbs
  const L = state.lesson;
  const keep = L.verbs.filter((v) => L.perVerb.get(v.inf).status !== 'green');
  if (keep.length === 0) {
    toast(t('toast_no_problem'), 'success');
    return;
  }
  const pseudoSub = { ...L.sub, verbs: keep };
  startLesson(pseudoSub);
}

// Restart the same lesson from scratch (used when student scored 100 % green
// — "Procvičit jen ta zlobivá" would be a no-op then, so we offer a full redo).
function againFullLesson() {
  const L = state.lesson;
  if (!L) return;
  startLesson({ ...L.sub, verbs: L.verbs.slice() });
}

// ============================================================
// "Slabá místa" — cross-group daily review
// ============================================================
// Composition target: 10 verbs total = ~7 weak + ~3 spot-check greens.
// Cold-start: returns null if there isn't enough history (< 5 verbs seen).
// Selection is across all UNLOCKED groups (free for free users, all for premium).

const SLABA_TARGET = 10;
const SLABA_WEAK_MAX = 7;
const SLABA_COLD_START_MIN = 5;

// Editorial allowlist: green verbs from this set are preferred when filling
// the green-filler slots. Comes from two sources:
//   1) every verb in a "small" group (1-3 verbs) — those are pedagogically
//      precious because they're either core (be, have, do) or oddballs
//      (forget, lie) that lose visibility in random shuffling.
//   2) curated list of high-frequency / commonly-confused verbs.
// Soft preference: ordered first, then random rest. Doesn't override weak
// scoring or replace any of the up-to-7 weak slots.
const SLABA_PRIORITY_GREENS = new Set([
  // small groups (≤ 3 verbs)
  'be', 'become', 'bite', 'bleed', 'burn', 'come', 'deal', 'do',
  'eat', 'fall', 'feed', 'forget', 'forgive', 'get', 'give', 'go',
  'hide', 'lay', 'lead', 'learn', 'lie', 'lose', 'mean', 'pay',
  'run', 'say', 'see', 'sell', 'shake', 'swear', 'take', 'tear',
  'tell', 'wear',
  // explicit editorial picks
  'sink', 'stink', 'begin', 'blow', 'draw', 'rise', 'choose', 'steal',
  'feel', 'sweep', 'keep', 'bring', 'catch', 'seek', 'bend', 'lend',
  'hold', 'find', 'sting', 'hang', 'light', 'strike', 'bet', 'hit',
  'hurt', 'quit', 'spread', 'upset',
]);

// ---------- Kontroly „vyléčených" sloves (opakování v rozestupech) ----------
// Sloveso, které někdy zlobilo, po zvládnutí nezmizí: cílovka ho přednostně
// prověří za 2 dny, pak za týden, 3 týdny a 2 měsíce. Každá včasná kontrola
// bez chyby posune další dál, chyba ho vrátí mezi slabá. Po poslední kontrole
// je sloveso opravdu zvládnuté a chodí už jen namátkou.
const CHECK_DAYS = [2, 7, 21, 60];
const DAY_MS = 86400000;

// Stejný den opakovaná lekce se jako kontrola nepočítá — posun nastane, jen
// když od posledního setkání uplynulo aspoň ~80 % aktuálního rozestupu.
function nextCleanStreak(prev, erred, now) {
  if (erred) return 0;
  if (!prev.status || prev.status !== 'green') return 1; // právě se „vyléčilo"
  const streak = prev.cleanStreak || 1; // starší data bez počítadla
  if (streak > CHECK_DAYS.length) return streak;
  const gap = CHECK_DAYS[streak - 1] * DAY_MS;
  return (now - (prev.lastSeen || 0)) >= gap * 0.8 ? streak + 1 : streak;
}

// Kolikrát „po splatnosti" kontrola je (≥ 1 = má se prověřit), nebo 0, když
// sloveso kontrolu nepotřebuje (nikdy nezlobilo, ještě nevypršela, absolvované).
function checkDueRatio(p, now) {
  if (!p || p.status !== 'green' || !p.errors) return 0;
  const streak = p.cleanStreak || 1;
  if (streak > CHECK_DAYS.length) return 0;
  const ratio = (now - (p.lastSeen || 0)) / (CHECK_DAYS[streak - 1] * DAY_MS);
  return ratio >= 1 ? ratio : 0;
}

function selectSlabaMista(sec = null) {
  if (!state.data) return null;
  // Pool of verbs the student can practice (premium gate respected).
  // S `sec` jen slovesa dané sekce — cílovka sekce.
  const secSubs = sec ? new Set(sec.subsections.map((s) => s.id)) : null;
  const allVerbs = flattenVerbs(state.data).filter((v) =>
    (state.premium || isFreeSub(v.subId)) && (!secSubs || secSubs.has(v.subId))
  );
  const seen = allVerbs.filter((v) => state.progress[v.inf]);
  if (seen.length < SLABA_COLD_START_MIN) return null; // cold start

  const weak = [];
  const greens = [];
  seen.forEach((v) => {
    const p = state.progress[v.inf];
    if (p.status === 'green') greens.push(v);
    else weak.push(v);
  });

  // Score weak verbs by errorRate × status weight × recency boost.
  const now = Date.now();
  const scored = weak.map((v) => {
    const p = state.progress[v.inf];
    const errorRate = p.attempts ? (p.errors / p.attempts) : 0.5;
    const statusBoost = p.status === 'red' ? 2.0 : 1.0;
    // Recency: verbs missed within the last week get a small boost, decays.
    const ageDays = p.lastWrong ? (now - p.lastWrong) / 86400000 : 7;
    const recency = Math.max(0.6, 1.5 - ageDays / 14);
    // A verb that just slipped out of green jumps the queue so the student can
    // win the group medal back at the next opportunity. errorRate is low for a
    // freshly-slipped green, so floor the score to keep it competitive.
    const slipBoost = p.slippedAt ? 4.0 : 1.0;
    const base = p.slippedAt ? Math.max(errorRate, 0.4) : errorRate;
    // Student ho sám označil ve fázi „Zadrž!" → mírně vpřed.
    const markBoost = p.markedAt ? 1.25 : 1.0;
    return { verb: v, score: base * statusBoost * recency * slipBoost * markBoost };
  });
  scored.sort((a, b) => b.score - a.score);

  // Compose pool: take up to 7 weakest, fill rest with greens (priority-first).
  // If weaks < 7, take all weaks. If no weaks, dose is all greens (light review).
  const targetWeak = Math.min(SLABA_WEAK_MAX, scored.length);
  const targetGreen = SLABA_TARGET - targetWeak;
  const picked = [];
  scored.slice(0, targetWeak).forEach((s) => picked.push(s.verb));
  // Editorial preference: priority greens go first (shuffled among themselves),
  // then any remaining slots get random non-priority greens.
  // Zvládnutá slovesa, která si student sám označil jako záludná, jdou na
  // kontrolu jako první.
  // Pořadí pro kontrolní místa: nejdřív „vyléčená" slovesa, kterým vypršela
  // kontrola (nejvíc po splatnosti první), pak označená v „Zadrž!", pak
  // redakční výběr a nakonec náhodně zbytek.
  const dueGreens = greens
    .map((v) => ({ v, r: checkDueRatio(state.progress[v.inf], now) }))
    .filter((x) => x.r > 0)
    .sort((a, b) => b.r - a.r)
    .map((x) => x.v);
  const dueSet = new Set(dueGreens.map((v) => v.inf));
  const restGreens     = greens.filter((v) => !dueSet.has(v.inf));
  const markedGreens   = shuffle(restGreens.filter((v) => state.progress[v.inf].markedAt));
  const unmarked       = restGreens.filter((v) => !state.progress[v.inf].markedAt);
  const priorityGreens = shuffle(unmarked.filter((v) => SLABA_PRIORITY_GREENS.has(v.inf)));
  const otherGreens    = shuffle(unmarked.filter((v) => !SLABA_PRIORITY_GREENS.has(v.inf)));
  [...dueGreens, ...markedGreens, ...priorityGreens, ...otherGreens].slice(0, targetGreen).forEach((v) => picked.push(v));
  // If still under target (very few seen verbs), pad with any seen verb we
  // haven't included yet — better to have a slightly shorter dose than to
  // repeat the same verb.
  if (picked.length < SLABA_TARGET) {
    const have = new Set(picked.map((v) => v.inf));
    const rest = seen.filter((v) => !have.has(v.inf));
    shuffle(rest).slice(0, SLABA_TARGET - picked.length).forEach((v) => picked.push(v));
  }
  return shuffle(picked);
}

// Tile on the lesson picker. Hidden until the student has ≥ SLABA_COLD_START_MIN
// verbs with any progress recorded (cold-start protection). Sits between the
// stats-strip and the section grid.
function renderSlabaMistaTile() {
  const row = document.querySelector('.lesson-picker .picker-banners') || ensurePickerBanners();
  if (!row) return;
  const old = row.querySelector('.slaba-mista-tile');
  if (old) old.remove();
  const picks = selectSlabaMista();
  if (!picks || picks.length === 0) return; // cold start — nothing to show

  // Quick descriptive subline based on the pool composition
  const weakCount = picks.filter((v) => {
    const p = state.progress[v.inf];
    return p && p.status !== 'green';
  }).length;
  const restCount = picks.length - weakCount;

  const icon = t('slaba_icon');
  const title = t('slaba_tile_title');
  const sub = weakCount > 0
    ? t('slaba_sub_mixed', weakCount, restCount)
    : t('slaba_sub_clean', picks.length);

  const tile = document.createElement('button');
  tile.type = 'button';
  tile.className = 'slaba-mista-tile';
  // Cílovka je na řadě → dlaždice dostane auru a štítek
  // „Tvůj další krok", ať student nemusí sám řešit, co dál.
  const due = slabaDueReason();
  if (due) tile.classList.add('is-overdue', 'is-next-step');
  tile.innerHTML = `
    <span class="slaba-mista-icon" aria-hidden="true">${icon}</span>
    <span class="slaba-mista-text">
      ${due ? `<span class="slaba-next-badge">${t('slaba_next_badge')}</span>` : ''}
      <span class="slaba-mista-title">${title}</span>
      <span class="slaba-mista-sub">${sub}</span>
    </span>
    <span class="slaba-mista-arrow" aria-hidden="true">▶</span>
  `;
  tile.addEventListener('click', () => {
    if (due) track('slaba_next_step_clicked', { reason: due.kind });
    startSlabaMista();
  });
  row.appendChild(tile);
}

// ---------- Vánoční kvíz /vanocni-kviz/ ----------
// Sváteční proužek nad statistikami (jen CZ verze, jen ve vánoční sezóně,
// dá se skrýt křížkem). Klik otevře krátké vysvětlení a odkaz do kvízu.
const XQ_URL = window.LANG_PACK ? 'https://czasowniki.pl/swiateczny-quiz/' : '/vanocni-kviz/';
function renderXmasQuizBanner() {
  const picker = document.querySelector('.lesson-picker');
  if (!picker) return;
  let el = document.getElementById('xq-banner');
  let hidden = false;
  try { hidden = localStorage.getItem('xqBannerHidden') === '1'; } catch (_) {}
  const packOk = !window.LANG_PACK || !!(window.LANG_PACK.texts && window.LANG_PACK.texts.xq_banner_title);
  if (!packOk || !isXmasSeason() || hidden) { el?.remove(); return; }
  if (el) return;
  el = document.createElement('div');
  el.id = 'xq-banner';
  el.className = 'xq-banner';
  el.innerHTML = `
    <button type="button" class="xq-open">
      <span class="xq-icon" aria-hidden="true">🎅</span>
      <span class="xq-text"><span class="xq-title">${t('xq_banner_title')}</span><span class="xq-sub">${t('xq_banner_sub')}</span></span>
      <span class="xq-arrow" aria-hidden="true">▶</span>
    </button>
    <button type="button" class="xq-x" aria-label="${t('xq_dismiss')}" title="${t('xq_dismiss')}">✕</button>`;
  const strip = picker.querySelector('#stats-strip');
  picker.insertBefore(el, strip || picker.firstChild);
  el.querySelector('.xq-open').addEventListener('click', () => { track('xmas_quiz_banner_clicked', {}); openXmasQuizModal(); });
  el.querySelector('.xq-x').addEventListener('click', () => {
    try { localStorage.setItem('xqBannerHidden', '1'); } catch (_) {}
    track('xmas_quiz_banner_hidden', {});
    el.remove();
  });
}
function openXmasQuizModal() {
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-labelledby', 'xq-title');
  wrap.innerHTML = `
    <div class="modal xq-card">
      <button class="modal-close" type="button" aria-label="×">×</button>
      <div class="modal-emoji">🎄</div>
      <h2 class="modal-title" id="xq-title">${t('xq_modal_title')}</h2>
      <p class="modal-sub">${t('xq_modal_lead')}</p>
      <ul class="xq-points">
        <li>${t('xq_modal_p1')}</li>
        <li>${t('xq_modal_p2')}</li>
        <li>${t('xq_modal_p3')}</li>
      </ul>
      <div class="guide-actions">
        <a class="btn btn-primary" href="${XQ_URL}" data-act="go">${t('xq_modal_go')}</a>
        <a class="btn-link" href="${XQ_URL}#leaderboard" data-act="board">${t('xq_modal_board')}</a>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  document.addEventListener('keydown', onKey, true);
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('.modal-close')) return close();
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act) track('xmas_quiz_modal_go', { to: act });
  });
  wrap.querySelector('[data-act="go"]').focus();
}

// First-visit nudge: a single "try the app" tile that lives in the same
// picker-banners spot as the Boss-mode tile. Shown only when the visitor has no
// progress at all — once they practice anything it disappears and the Boss-mode
// tile takes over (the two never coexist). Click scrolls to the section grid
// and pulses the first group card.
function renderTryAppTile() {
  const row = document.querySelector('.lesson-picker .picker-banners') || ensurePickerBanners();
  if (!row) return;
  const old = row.querySelector('.try-app-tile');
  if (old) old.remove();
  // Only for brand-new visitors: no recorded progress, no resume in flight.
  const hasProgress = Object.keys(state.progress || {}).length > 0;
  if (hasProgress || row.querySelector('.resume-card')) return;

  const title = t('try_title');
  const sub = t('try_sub');

  const tile = document.createElement('button');
  tile.type = 'button';
  tile.className = 'slaba-mista-tile try-app-tile';
  tile.innerHTML = `
    <span class="slaba-mista-icon" aria-hidden="true">🚀</span>
    <span class="slaba-mista-text">
      <span class="slaba-mista-title">${title}</span>
      <span class="slaba-mista-sub">${sub}</span>
    </span>
    <span class="slaba-mista-arrow" aria-hidden="true">▶</span>
  `;
  tile.addEventListener('click', () => {
    try { track('try_app_tile_clicked', {}); } catch (_) {}
    pulseFirstGroup();
  });
  row.appendChild(tile);
}

// Doroluje na první skupinu a nechá ji zapulzovat.
function pulseFirstGroup() {
  const first = document.querySelector('#lesson-groups .group-card');
  if (!first) return;
  first.scrollIntoView({ behavior: 'smooth', block: 'center' });
  first.classList.remove('pulse-attention');
  // Reflow so re-adding the class restarts the animation if clicked again.
  void first.offsetWidth;
  first.classList.add('pulse-attention');
  const stop = () => { first.classList.remove('pulse-attention'); first.removeEventListener('animationend', stop); };
  first.addEventListener('animationend', stop);
}

// ---------- Průvodce na 3 kroky ----------
// Při první návštěvě (bez jakéhokoli pokroku) appka krátce vysvětlí, jak
// funguje. Kdo průvodce přeskočí, má ještě GUIDE_FAB_DAYS dní v rohu
// plovoucí tlačítko „Jak to funguje". Projitím až do konce tlačítko zmizí.
// localStorage guideSeen: 'done' | 'skipped', guideSkippedAt: YYYY-MM-DD.
const GUIDE_FAB_DAYS = 14;
const GUIDE_STEPS = [
  { icon: '🧩', title: 'guide_title_1', text: 'guide_text_1' },
  { icon: '🎯', title: 'guide_title_2', text: 'guide_text_2' },
  { icon: '🏆', title: 'guide_title_3', text: 'guide_text_3' },
];

function guideState() {
  try { return localStorage.getItem('guideSeen'); } catch (_) { return 'done'; }
}

function maybeShowGuide() {
  if (guideState()) return false;
  if (Object.keys(state.progress || {}).length > 0) return false; // stávající student
  if (state.currentView !== 'lesson' || state.lesson) return false;
  if (document.querySelector('[role="dialog"]:not(.hidden), .modal-backdrop:not(.hidden)')) return false;
  openGuide('auto');
  return true;
}

function openGuide(source) {
  if (document.querySelector('.guide-modal')) return;
  let step = 0;
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop guide-modal';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-labelledby', 'guide-title');
  document.body.appendChild(wrap);
  track('guide_shown', { source });

  const render = () => {
    const st = GUIDE_STEPS[step];
    const last = step === GUIDE_STEPS.length - 1;
    const dots = GUIDE_STEPS.map((_, i) => `<span class="guide-dot${i === step ? ' is-on' : ''}"></span>`).join('');
    wrap.innerHTML = `
      <div class="modal guide-card">
        <button class="modal-close" type="button" aria-label="${t('slaba_intro_close')}">×</button>
        <p class="guide-heading">${t('guide_heading')} · ${step + 1}/${GUIDE_STEPS.length}</p>
        <div class="modal-emoji guide-emoji">${st.icon}</div>
        <h2 class="modal-title" id="guide-title">${t(st.title)}</h2>
        <p class="modal-sub guide-text">${t(st.text)}</p>
        <div class="guide-dots" aria-hidden="true">${dots}</div>
        <div class="guide-actions">
          <button type="button" class="btn btn-primary" data-act="${last ? 'start' : 'next'}">${last ? t('guide_start') : t('guide_next') + ' →'}</button>
          ${last ? '' : `<button type="button" class="btn-link" data-act="skip">${t('guide_skip')}</button>`}
        </div>
      </div>`;
    wrap.querySelector('[data-act="start"], [data-act="next"]').focus();
  };

  const close = (how) => {
    wrap.remove();
    document.removeEventListener('keydown', onKey, true);
    track('guide_closed', { how, step: step + 1, source });
    try {
      if (how === 'start') {
        localStorage.setItem('guideSeen', 'done');
      } else if (guideState() !== 'done') {
        localStorage.setItem('guideSeen', 'skipped');
        if (!localStorage.getItem('guideSkippedAt')) localStorage.setItem('guideSkippedAt', todayKey());
      }
    } catch (_) {}
    renderGuideFab();
    if (how === 'start' && state.currentView === 'lesson' && !state.lesson) setTimeout(pulseFirstGroup, 150);
  };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close('esc'); } };
  document.addEventListener('keydown', onKey, true);
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap) return close('backdrop');
    if (e.target.closest('.modal-close')) return close('x');
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'next') { step++; render(); }
    else if (act) close(act);
  });
  render();
}

// Plovoucí „❓ Jak to funguje" pro ty, kdo průvodce přeskočili.
function renderGuideFab() {
  let fab = document.getElementById('guide-fab');
  const since = (() => { try { return daysSinceKey(localStorage.getItem('guideSkippedAt')); } catch (_) { return null; } })();
  const show = guideState() === 'skipped' && since !== null && since < GUIDE_FAB_DAYS;
  if (!show) { fab?.remove(); return; }
  if (fab) return;
  fab = document.createElement('button');
  fab.type = 'button';
  fab.id = 'guide-fab';
  fab.className = 'guide-fab';
  fab.innerHTML = `<span aria-hidden="true">❓</span><span class="guide-fab-label">${t('guide_fab')}</span>`;
  fab.addEventListener('click', () => openGuide('fab'));
  document.body.appendChild(fab);
}

// ---------- Připomínka cílovky ----------
// Studenti sami od sebe sahají po nových skupinách a slabá místa jim utíkají.
// Appka proto sama řekne, kdy je cílovka „na řadě": jakmile se nasbírá
// SLABA_DUE_WEAK sloves, která zlobí (včetně zvládnutých, kterým vypršela
// kontrola), nebo nejpozději po SLABA_DUE_GROUPS skupinách bez cílovky.
// Dokončená cílovka počítadlo skupin nuluje.
const SLABA_DUE_WEAK = 7;
const SLABA_DUE_GROUPS = 3;
const SLABA_NUDGE_MIN_PICKS = 3; // pod tři slovesa nemá dávka smysl nabízet

// Kolik sloves teď „zlobí": viděná (a odemčená) slovesa, která nejsou zelená,
// plus zelená, kterým vypršela kontrola.
function slabaWeakCount() {
  if (!state.data) return 0;
  const now = Date.now();
  let n = 0;
  flattenVerbs(state.data).forEach((v) => {
    if (!(state.premium || isFreeSub(v.subId))) return;
    const p = state.progress[v.inf];
    if (!p) return;
    if (p.status !== 'green' || checkDueRatio(p, now) > 0) n++;
  });
  return n;
}

// Je cílovka na řadě? Vrací { kind: 'weak'|'groups', n } nebo null.
// Aspoň jedna skupina od poslední cílovky (ať se hláška netočí dokola),
// a když už dnes cílovka proběhla, aspoň dvě.
function slabaDueReason() {
  const groups = slabaNudgeCount();
  let doneToday = false;
  try { doneToday = localStorage.getItem('slabaDoneAt') === todayKey(); } catch (_) {}
  if (groups < (doneToday ? 2 : 1)) return null;
  const picks = selectSlabaMista();
  if (!picks || picks.length < SLABA_NUDGE_MIN_PICKS) return null;
  const weak = slabaWeakCount();
  if (weak >= SLABA_DUE_WEAK) return { kind: 'weak', n: weak, picks: picks.length };
  if (groups >= SLABA_DUE_GROUPS) return { kind: 'groups', n: groups, picks: picks.length };
  return null;
}

function slabaNudgeCount() {
  return Number(localStorage.getItem('lessonsSinceSlaba') || 0) || 0;
}

function setSlabaNudgeCount(n) {
  try { localStorage.setItem('lessonsSinceSlaba', String(n)); } catch (_) {}
}

function markSlabaDoneToday() {
  setSlabaNudgeCount(0);
  try { localStorage.setItem('slabaDoneAt', todayKey()); } catch (_) {}
}

// Vrací true, když se hláška zobrazila — finishLesson pak přeskočí banner
// s instalací a „Další skupinu" stáhne do vedlejšího odkazu.
function maybeShowSlabaNudge(kind) {
  const box = $('#results-slaba-nudge');
  if (box) box.classList.add('hidden');
  if (kind === 'slaba') { markSlabaDoneToday(); return false; }
  if (kind === 'review') return false; // Zamíchat není dokončená skupina
  setSlabaNudgeCount(slabaNudgeCount() + 1);
  if (!box) return false;
  const due = slabaDueReason();
  if (!due) return false;

  const reason = due.kind === 'weak' ? t('slaba_due_weak', due.n) : t('slaba_due_groups', due.n);
  box.innerHTML = `
    <span class="slaba-nudge-icon" aria-hidden="true">${t('slaba_icon')}</span>
    <div class="slaba-nudge-body">
      <strong class="slaba-nudge-title">${t('slaba_due_title')}</strong>
      <p class="slaba-nudge-line">${reason}</p>
      <p class="slaba-nudge-count">${t('slaba_nudge_count', due.picks)}</p>
    </div>
    <div class="slaba-nudge-actions">
      <button type="button" class="btn btn-primary" id="slaba-nudge-go">${t('slaba_nudge_go')} ▶</button>
    </div>`;
  box.classList.remove('hidden');
  track('slaba_nudge_shown', { after: slabaNudgeCount(), reason: due.kind, weak: slabaWeakCount() });
  $('#slaba-nudge-go').onclick = () => {
    box.classList.add('hidden');
    track('slaba_nudge_accepted', { reason: due.kind });
    state.lesson = null;
    startSlabaMista();
  };
  return true;
}

// Jednorázové vysvětlení cílovky: po první dokončené skupině, jakmile na
// přehledu existuje její dlaždice (cold start ji do ~5 sloves skrývá — pak
// počkáme na další skupinu). Kdo už cílovku dělal, okno nedostane.
function maybeShowSlabaIntro() {
  try {
    if (localStorage.getItem('slabaIntroSeen') || localStorage.getItem('slabaDoneAt')) return false;
  } catch (_) { return false; }
  const tile = slabaTileForDialog();
  if (!tile) return false;
  try { localStorage.setItem('slabaIntroSeen', todayKey()); } catch (_) {}
  const point = (icon, key) => `<li><span class="slaba-intro-ico" aria-hidden="true">${icon}</span><span>${t(key)}</span></li>`;
  openSlabaDialog({
    tile,
    kind: 'intro',
    title: t('slaba_intro_title'),
    body: `
      <p class="modal-sub">${t('slaba_intro_sub')}</p>
      <ul class="slaba-intro-list">
        ${point('🧩', 'slaba_intro_p1')}
        ${point('🔄', 'slaba_intro_p2')}
        ${point('⏱️', 'slaba_intro_p3')}
      </ul>
      <p class="slaba-intro-where">📍 ${t('slaba_intro_where')}</p>`,
    go: t('slaba_intro_go'),
    later: t('slaba_intro_later'),
  });
  return true;
}

// Krátká připomínka pro ty, kdo cílovku delší dobu nedělali. Ukáže se při
// otevření appky na přehledu, nejdřív SLABA_REMIND_DAYS dní po poslední
// cílovce (u toho, kdo ji ještě nedělal, po úvodním vysvětlení) a pak
// nejvýš jednou za SLABA_REMIND_COOLDOWN dní.
const SLABA_REMIND_DAYS = 10;
const SLABA_REMIND_COOLDOWN = 10;

function daysSinceKey(key) {
  if (!key) return null;
  const [y, m, d] = String(key).split('-').map(Number);
  if (!y || !m || !d) return null;
  const then = new Date(y, m - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today - then) / 86400000);
}

function maybeShowSlabaRemind() {
  let doneAt, introAt, remindAt;
  try {
    doneAt = localStorage.getItem('slabaDoneAt');
    introAt = localStorage.getItem('slabaIntroSeen');
    remindAt = localStorage.getItem('slabaRemindAt');
  } catch (_) { return false; }
  // Kdo ještě neviděl úvodní vysvětlení, dostane nejdřív to.
  if (!doneAt && !introAt) return false;
  const since = daysSinceKey(doneAt || introAt);
  if (since === null || since < SLABA_REMIND_DAYS) return false;
  const sinceRemind = daysSinceKey(remindAt);
  if (sinceRemind !== null && sinceRemind < SLABA_REMIND_COOLDOWN) return false;
  const picks = selectSlabaMista();
  if (!picks || picks.length < SLABA_NUDGE_MIN_PICKS) return false;
  const tile = slabaTileForDialog();
  if (!tile) return false;
  try { localStorage.setItem('slabaRemindAt', todayKey()); } catch (_) {}
  openSlabaDialog({
    tile,
    kind: 'remind',
    compact: true,
    title: t('slaba_remind_title'),
    body: `
      <p class="modal-sub">${t(doneAt ? 'slaba_remind_line' : 'slaba_remind_line_never', since)}</p>
      <p class="slaba-intro-where">${t('slaba_nudge_count', picks.length)}</p>`,
    go: t('slaba_nudge_go'),
    later: t('slaba_nudge_later'),
    extra: { days: since },
  });
  return true;
}

function slabaTileForDialog() {
  const tile = document.querySelector('.lesson-picker .slaba-mista-tile:not(.try-app-tile)');
  if (!tile) return null;
  if (document.querySelector('[role="dialog"]:not(.hidden)')) return null;
  return tile;
}

// Společná kostra oken na přehledu: „go" spustí cílovku (nebo onGo), cokoli
// jiného okno zavře a ukáže dlaždici cílovky, pokud je předaná.
function openSlabaDialog({ tile, kind, compact, title, body, go, later, extra, emoji, onGo, trackPrefix = 'slaba_' }) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop slaba-intro' + (compact ? ' is-compact' : '');
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-labelledby', 'slaba-dialog-title');
  wrap.innerHTML = `
    <div class="modal">
      <button class="modal-close" type="button" aria-label="${t('slaba_intro_close')}">×</button>
      <div class="modal-emoji">${emoji || t('slaba_icon')}</div>
      <h2 class="modal-title" id="slaba-dialog-title">${title}</h2>
      ${body}
      <div class="slaba-intro-actions">
        <button type="button" class="btn btn-primary" data-act="go">${go}</button>
        <button type="button" class="btn-link" data-act="later">${later}</button>
      </div>
    </div>`;
  document.body.appendChild(wrap);
  track(`${trackPrefix}${kind}_shown`, extra || {});

  const close = (how) => {
    wrap.remove();
    document.removeEventListener('keydown', onKey, true);
    track(`${trackPrefix}${kind}_closed`, { how });
    if (how === 'go') { (onGo || startSlabaMista)(); return; }
    if (!tile) return;
    // Ukážeme, kde dlaždice bydlí, a necháme ji chvíli zazářit.
    tile.scrollIntoView({ behavior: 'smooth', block: 'center' });
    tile.classList.remove('slaba-intro-spot');
    void tile.offsetWidth;
    tile.classList.add('slaba-intro-spot');
    setTimeout(() => tile.classList.remove('slaba-intro-spot'), 3600);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close('esc'); }
  };
  document.addEventListener('keydown', onKey, true);
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap) return close('backdrop');
    const act = e.target.closest('[data-act]');
    if (act) return close(act.dataset.act);
    if (e.target.closest('.modal-close')) close('x');
  });
  wrap.querySelector('[data-act="go"]').focus();
}

// ---------- Nabídka zkušebního týdne ve free verzi ----------
// Studenti free verze sami na paywall skoro nenarazí (ukáže se jen po kliku
// na zamčenou skupinu). Po dokončení druhé skupiny zdarma jim proto jednou
// za čas nabídneme 7 dní Premium zdarma — tlačítko otevře běžný paywall.
const TRIAL_NUDGE_MIN_GROUPS = 2;
const TRIAL_NUDGE_COOLDOWN = 5; // dní mezi zobrazeními
const TRIAL_NUDGE_MAX = 3;      // víckrát už ne, ať to neotravuje

function freeGroupsDone() {
  return state.data.sections.reduce((n, sec) => n + sec.subsections.filter((sub) =>
    isFreeSub(sub.id) && sub.verbs.every((v) => state.progress[v.inf])
  ).length, 0);
}

function maybeShowTrialNudge() {
  if (state.premium || !state.data) return false;
  let shown, lastAt;
  try {
    shown = Number(localStorage.getItem('trialNudgeShown') || 0) || 0;
    lastAt = localStorage.getItem('trialNudgeAt');
  } catch (_) { return false; }
  if (shown >= TRIAL_NUDGE_MAX) return false;
  const since = daysSinceKey(lastAt);
  if (since !== null && since < TRIAL_NUDGE_COOLDOWN) return false;
  const done = freeGroupsDone();
  if (done < TRIAL_NUDGE_MIN_GROUPS) return false;
  if (document.querySelector('[role="dialog"]:not(.hidden)')) return false;
  try {
    localStorage.setItem('trialNudgeShown', String(shown + 1));
    localStorage.setItem('trialNudgeAt', todayKey());
  } catch (_) {}
  openSlabaDialog({
    kind: 'nudge',
    trackPrefix: 'trial_',
    compact: true,
    emoji: '🔓',
    title: t('trial_nudge_title'),
    body: `
      <p class="modal-sub">${t('trial_nudge_sub')}</p>
      <p class="slaba-intro-where">${t('trial_nudge_note')}</p>`,
    go: t('trial_nudge_go'),
    later: t('trial_nudge_later'),
    extra: { groups: done, n: shown + 1 },
    onGo: () => showPaywall(),
  });
  renderTrialPill();
  return true;
}

// Plovoucí pilulka dole na přehledu skupin: tichá připomínka nabídky pro
// toho, kdo už jednou viděl okno se zkušebním týdnem. Křížek ji schová na
// TRIAL_PILL_SNOOZE dní. Sedí uvnitř .lesson-picker, takže během lekce a v
// ostatních sekcích zmizí sama s ním.
const TRIAL_PILL_SNOOZE = 7;

function renderTrialPill() {
  const picker = document.querySelector('.lesson-picker');
  if (!picker) return;
  picker.querySelector('.trial-pill')?.remove();
  document.body.classList.remove('has-trial-pill');
  if (state.premium) return;
  const sale = isXmasSale();
  try {
    // Během vánoční slevy se pilulka ukáže všem uživatelům zdarma, ne jen těm,
    // kdo už viděli nabídku zkušební verze. Skrytí křížkem platí dál.
    if (!sale && !Number(localStorage.getItem('trialNudgeShown') || 0)) return;
    const hid = daysSinceKey(localStorage.getItem('trialPillHiddenAt'));
    if (hid !== null && hid < TRIAL_PILL_SNOOZE) return;
  } catch (_) { return; }
  const pill = document.createElement('div');
  pill.className = 'trial-pill';
  pill.innerHTML = `
    <button type="button" class="trial-pill-go">${sale ? t('trial_pill_sale') : `🔓 ${t('trial_pill')}`}</button>
    <button type="button" class="trial-pill-close" aria-label="${t('trial_pill_close')}">×</button>`;
  pill.querySelector('.trial-pill-go').addEventListener('click', () => {
    track('trial_pill_clicked', sale ? { sale: 'xmas' } : undefined);
    showPaywall();
  });
  pill.querySelector('.trial-pill-close').addEventListener('click', () => {
    try { localStorage.setItem('trialPillHiddenAt', todayKey()); } catch (_) {}
    track('trial_pill_hidden');
    pill.remove();
    document.body.classList.remove('has-trial-pill');
  });
  picker.appendChild(pill);
  document.body.classList.add('has-trial-pill');
}

// ============================================================
// Pokrok učiteli mailem
// ============================================================
// Učitel v Teacher zone vytvoří odkaz s e-mailem (?ucitel=…, base64url, ať
// adresa v odkazu nesvítí). Appka si e-mail uloží do localStorage a student
// pak jedním tlačítkem otevře ve své poště hotový mail s přehledem pokroku.
// Nic neodchází přes náš server a nic se nikam neukládá.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function b64urlEncode(str) {
  return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str) {
  const b = String(str).replace(/-/g, '+').replace(/_/g, '/');
  return decodeURIComponent(escape(atob(b + '==='.slice((b.length + 3) % 4))));
}

function teacherEmail() {
  try { return localStorage.getItem('teacherEmail') || ''; } catch (_) { return ''; }
}

function applyTeacherFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('ucitel');
  if (!raw) return;
  params.delete('ucitel');
  const q = params.toString();
  history.replaceState(null, '', window.location.pathname + (q ? `?${q}` : '') + window.location.hash);
  let email = '';
  try { email = b64urlDecode(raw).trim(); } catch (_) {}
  if (!EMAIL_RE.test(email)) return;
  try { localStorage.setItem('teacherEmail', email); } catch (_) {}
  track('progress_teacher_linked');
  renderProgressSendRow();
  setTimeout(() => toast(t('prog_teacher_saved', email), 'success', 7000), 600);
}

function progressReport(name) {
  const subs = state.data.sections.flatMap((sec) => sec.subsections);
  // Stejná čísla jako proužek statistik na přehledu (106 sloves, get 2×)
  const stats = computeMacroStats();
  const uniq = new Set(flattenVerbs(state.data).map((v) => v.inf));
  const prog = state.progress || {};
  const mastered = subs.filter((sub) => sub.verbs.every((v) => prog[v.inf]?.status === 'green'));
  const started = subs.filter((sub) => !mastered.includes(sub) && sub.verbs.some((v) => prog[v.inf]));
  const label = (sub) => `${sub.id} ${sub.pattern}`;
  const problems = [...uniq]
    .filter((inf) => prog[inf] && prog[inf].status !== 'green')
    .map((inf) => {
      const p = prog[inf];
      return { inf, score: (p.status === 'red' ? 2 : 1) + (p.attempts ? p.errors / p.attempts : 0) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((x) => x.inf);
  const d = new Date();
  const lines = [t('prog_r_head', name, `${d.getDate()}. ${d.getMonth() + 1}. ${d.getFullYear()}`)];
  const lastSeen = Math.max(0, ...Object.values(prog).map((p) => p.lastSeen || 0));
  if (!lastSeen) {
    lines.push(t('prog_r_none'));
  } else {
    lines.push(t('prog_r_known', stats.mastered, stats.total, stats.masteredGroups, stats.totalGroups));
    if (mastered.length) lines.push(`🏅 ${t('prog_r_mastered')}: ${mastered.map(label).join(', ')}`);
    if (started.length) {
      lines.push(`🟡 ${t('prog_r_progress')}: ${started.map((sub) => {
        const g = sub.verbs.filter((v) => prog[v.inf]?.status === 'green').length;
        return `${label(sub)} (${g}/${sub.verbs.length})`;
      }).join(', ')}`);
    }
    if (problems.length) lines.push(`❗ ${t('prog_r_problems')}: ${problems.join(', ')}`);
    const streak = computeStreak();
    if (streak > 0) lines.push(t('prog_r_streak', streak));
    const ago = daysSinceKey((() => {
      const x = new Date(lastSeen);
      return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    })());
    lines.push(t('prog_r_last', ago === 0 ? t('prog_today') : ago === 1 ? t('prog_yesterday') : t('prog_days_ago', ago)));
  }
  lines.push('', t('prog_r_foot'));
  return lines.join('\n');
}

function openProgressSend() {
  if (!state.data) return;
  document.querySelector('.prog-dialog')?.remove();
  const userName = (state.user && state.user.displayName) || '';
  let savedName = '';
  try { savedName = localStorage.getItem('progressName') || ''; } catch (_) {}
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop prog-dialog';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-labelledby', 'prog-title');
  wrap.innerHTML = `
    <div class="modal">
      <button class="modal-close" type="button" aria-label="${t('slaba_intro_close')}">×</button>
      <div class="modal-emoji">📤</div>
      <h2 class="modal-title" id="prog-title">${t('prog_title')}</h2>
      <label class="prog-field"><span>${t('prog_name_label')}</span>
        <input type="text" id="prog-name" autocomplete="name" placeholder="${t('prog_name_ph')}"></label>
      <label class="prog-field"><span>${t('prog_email_label')}</span>
        <input type="email" id="prog-email" autocomplete="off" placeholder="${t('prog_email_ph')}"></label>
      <p class="prog-preview-label">${t('prog_preview_label')}</p>
      <pre class="prog-preview" id="prog-preview"></pre>
      <div class="slaba-intro-actions">
        <button type="button" class="btn btn-primary" id="prog-mail">${t('prog_mail_btn')}</button>
        <button type="button" class="btn-link" id="prog-copy">${t('prog_copy_btn')}</button>
      </div>
      <p class="prog-hint">${t('prog_mail_hint')}</p>
    </div>`;
  document.body.appendChild(wrap);
  const nameIn = wrap.querySelector('#prog-name');
  const emailIn = wrap.querySelector('#prog-email');
  const preview = wrap.querySelector('#prog-preview');
  nameIn.value = savedName || userName;
  emailIn.value = teacherEmail();
  const refresh = () => { preview.textContent = progressReport(nameIn.value.trim() || '…'); };
  refresh();
  nameIn.addEventListener('input', refresh);
  track('progress_send_opened', { linked: !!teacherEmail() });

  const remember = () => {
    try {
      localStorage.setItem('progressName', nameIn.value.trim());
      if (EMAIL_RE.test(emailIn.value.trim())) localStorage.setItem('teacherEmail', emailIn.value.trim());
    } catch (_) {}
  };
  const close = () => {
    wrap.remove();
    document.removeEventListener('keydown', onKey, true);
    renderProgressSendRow();
  };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  document.addEventListener('keydown', onKey, true);
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('.modal-close')) close();
  });
  wrap.querySelector('#prog-mail').addEventListener('click', () => {
    const name = nameIn.value.trim();
    const email = emailIn.value.trim();
    if (name.length < 2) { toast(t('prog_need_name'), 'error'); nameIn.focus(); return; }
    if (!EMAIL_RE.test(email)) { toast(t('prog_need_email'), 'error'); emailIn.focus(); return; }
    remember();
    track('progress_mail_opened');
    const body = progressReport(name).replace(/\n/g, '\r\n');
    window.location.href = `mailto:${email}?subject=${encodeURIComponent(t('prog_subject', name))}&body=${encodeURIComponent(body)}`;
  });
  wrap.querySelector('#prog-copy').addEventListener('click', async () => {
    const name = nameIn.value.trim();
    if (name.length < 2) { toast(t('prog_need_name'), 'error'); nameIn.focus(); return; }
    remember();
    try {
      await navigator.clipboard.writeText(progressReport(name));
      toast(t('prog_copied'), 'success');
      track('progress_copied');
    } catch (_) {
      const r = document.createRange(); r.selectNodeContents(preview);
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    }
  });
  (nameIn.value ? emailIn.value ? wrap.querySelector('#prog-mail') : emailIn : nameIn).focus();
}

// Řádek s tlačítkem na přehledu skupin — jen pro studenty, kteří přišli přes
// odkaz od učitele (jinak je funkce v menu).
function renderProgressSendRow() {
  const picker = document.querySelector('.lesson-picker');
  const groups = document.querySelector('#lesson-groups');
  if (!picker || !groups) return;
  picker.querySelector('.prog-send-row')?.remove();
  if (!teacherEmail()) return;
  const row = document.createElement('div');
  row.className = 'prog-send-row';
  row.innerHTML = `<button type="button" class="prog-send-btn">${t('prog_menu')}</button>`;
  row.querySelector('button').addEventListener('click', openProgressSend);
  groups.before(row);
}

// Teacher zone: přepínač „Tvorba testů" / „Pokrok žáků"
function setTeacherPane(which) {
  const sw = $('.tz-switch');
  if (!sw) return;
  sw.dataset.active = which;
  $$('.tz-switch-btn').forEach((b) => {
    const on = b.dataset.tz === which;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $('#tz-pane-tests')?.classList.toggle('hidden', which !== 'tests');
  $('#tz-pane-progress')?.classList.toggle('hidden', which !== 'progress');
}

// Teacher zone: vytvoření odkazu pro třídu
function initProgressLinkMaker() {
  $$('.tz-switch-btn').forEach((b) => b.addEventListener('click', () => {
    setTeacherPane(b.dataset.tz);
    track('teacher_pane', { pane: b.dataset.tz });
  }));
  const input = $('#prog-teacher-email');
  const make = $('#prog-make-link');
  if (!input || !make) return;
  make.addEventListener('click', () => {
    const email = input.value.trim();
    if (!EMAIL_RE.test(email)) { toast(t('prog_link_bad_email'), 'error'); input.focus(); return; }
    const url = `${location.origin}${location.pathname}?ucitel=${b64urlEncode(email)}`;
    $('#prog-link').value = url;
    $('#prog-link-out').classList.remove('hidden');
    track('progress_link_created');
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') make.click(); });
  $('#prog-copy-link')?.addEventListener('click', async () => {
    const v = $('#prog-link').value;
    try { await navigator.clipboard.writeText(v); toast(t('prog_link_copied'), 'success'); }
    catch (_) { $('#prog-link').select(); }
  });
}

function startSlabaMista() {
  const picks = selectSlabaMista();
  if (!picks || picks.length === 0) {
    toast(t('slaba_cold'), 'info');
    return;
  }
  // Pseudo-sub mimics the regular shape lesson code expects. The isReview
  // flag lets finishLesson swap the result actions accordingly.
  const pseudoSub = {
    id: 'slabaMista',
    title: t('slaba_title'),
    pattern: t('slaba_pattern', picks.length),
    rule: '',
    verbs: picks,
    isReview: true,
  };
  track('slaba_mista_started', { n: picks.length });
  startLesson(pseudoSub, { skipToFinale: true });
}

// ============================================================
// BROWSE view
// ============================================================

function renderBrowse() {
  const container = $('#sections-list');
  container.innerHTML = '';
  container.classList.remove('browse-preview');
  let subIdx = 0;
  const totalSubs = state.data.sections.reduce((n, s) => n + s.subsections.length, 0);
  state.data.sections.forEach((sec) => {
    const details = document.createElement('details');
    details.className = 'section-group';
    details.open = true;
    const summary = document.createElement('summary');
    summary.innerHTML = `<span>${sec.id} — ${sec.title}</span>`;
    details.appendChild(summary);
    sec.subsections.forEach((sub) => {
      const hue = Math.round((subIdx / totalSubs) * 360);
      subIdx++;
      const div = document.createElement('div');
      div.className = 'subsection';
      div.style.setProperty('--sub-hue', hue);
      const subLocked = !state.premium && !isFreeSub(sub.id);
      div.innerHTML = `
        <div class="subsection-head">
          <span class="subsection-id">${sub.id}</span>
          <span class="subsection-pattern">${sub.pattern}</span>
          ${subLocked ? `<span class="menu-premium-badge">${t('premium_badge')}</span>` : ''}
        </div>
        <p class="subsection-rule">${sub.rule}</p>
        <div class="verb-grid"></div>
        <button type="button" class="practice-cta${subLocked ? ' locked' : ''}" data-sub="${sub.id}">
          ${subLocked ? '🔒 ' : '🎯 '}${t('practice_cta')}
        </button>
      `;
      const grid = div.querySelector('.verb-grid');
      sub.verbs.forEach((v) => grid.appendChild(renderVerbCard(v)));
      const cta = div.querySelector('.practice-cta');
      cta.addEventListener('click', (e) => {
        e.stopPropagation();
        practiceSubFromCTA(sub);
      });
      details.appendChild(div);
    });
    container.appendChild(details);
  });
}

function renderVerbCard(verb) {
  const card = document.createElement('div');
  card.className = 'verb-card';
  const { infV, pastV, ppV } = inferVowels(verb);
  const past = pickForm(verb, 'past', state.dialect);
  const pp = pickForm(verb, 'pp', state.dialect);
  const altParts = [];
  if (verb.pastAm && verb.pastAm !== verb.past) altParts.push(`AmE past: ${verb.pastAm}`);
  if (verb.ppAm && verb.ppAm !== verb.pp) altParts.push(`AmE pp: ${verb.ppAm}`);
  if (verb.pastAlt) altParts.push(`alt past: ${verb.pastAlt}`);
  if (verb.ppAlt) altParts.push(`alt pp: ${verb.ppAlt}`);
  card.innerHTML = `
    <div class="verb-emoji">${verb.emoji || '❓'}</div>
    <span class="verb-form" data-speak="${phonInf(verb.inf)}">${highlightVowel(verb.inf, infV)}</span>
    <span class="verb-form" data-speak="${phon(past)}">${highlightVowel(past, pastV)}</span>
    <span class="verb-form" data-speak="${phon(pp)}">${highlightVowel(pp, ppV)}</span>
    <button class="speak-btn" data-speak="${phonInf(verb.inf)}, ${phon(past)}, ${phon(pp)}" title="${t('speak_all_title')}">🔊</button>
    <div class="verb-cs">${verb.cs}${altParts.length ? `<div class="verb-alt">${altParts.join(' · ')}</div>` : ''}</div>
    ${reportBtnHtml(verb.inf, 'report-btn-row')}
  `;
  card.querySelectorAll('[data-speak]').forEach((el) =>
    el.addEventListener('click', (e) => { e.stopPropagation(); speak(el.dataset.speak, state.dialect); })
  );
  wireReportBtns(card, () => ({ where: 'browse' }));
  return card;
}

// ============================================================
// FLASHCARDS view
// ============================================================

function renderFlashcards() {
  const container = $('#fc-sections');
  container.innerHTML = '';
  container.classList.remove('fc-preview');
  const side = $('#fc-side').value;
  let subIdx = 0;
  const totalSubs = state.data.sections.reduce((n, s) => n + s.subsections.length, 0);
  state.data.sections.forEach((sec) => {
    const secWrap = document.createElement('div');
    secWrap.className = 'fc-section-group';
    secWrap.innerHTML = `<h3 class="fc-section-title">${sec.id} — ${sec.title}</h3>`;
    sec.subsections.forEach((sub) => {
      const hue = Math.round((subIdx / totalSubs) * 360);
      subIdx++;
      const subWrap = document.createElement('div');
      subWrap.className = 'fc-sub';
      subWrap.style.setProperty('--sub-hue', hue);
      const subLocked = !state.premium && !isFreeSub(sub.id);
      subWrap.innerHTML = `
        <div class="fc-sub-head">
          <span class="subsection-id">${sub.id}</span>
          <span class="subsection-pattern">${sub.pattern}</span>
          ${subLocked ? `<span class="menu-premium-badge">${t('premium_badge')}</span>` : ''}
          <span class="fc-sub-rule">${sub.rule}</span>
        </div>
        <div class="fc-grid"></div>
        <button type="button" class="practice-cta${subLocked ? ' locked' : ''}" data-sub="${sub.id}">
          ${subLocked ? '🔒 ' : '🎯 '}${t('practice_cta')}
        </button>
      `;
      const grid = subWrap.querySelector('.fc-grid');
      sub.verbs.forEach((v) => grid.appendChild(renderFlashCard(v, side)));
      subWrap.querySelector('.practice-cta').addEventListener('click', (e) => {
        e.stopPropagation();
        practiceSubFromCTA(sub);
      });
      secWrap.appendChild(subWrap);
    });
    container.appendChild(secWrap);
  });
}

// ============================================================
// 🚗 Audio jízda — hands-free practice for driving
// ============================================================
// Persisted setup state
const AUTO_SETUP_KEY = 'autoSetup';
function loadAutoSetup() {
  try {
    const raw = localStorage.getItem(AUTO_SETUP_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (Array.isArray(o.selectedSubs)) o.selectedSubs = new Set(o.selectedSubs);
    return o;
  } catch { return null; }
}
function saveAutoSetup() {
  const s = state.autoSetup;
  if (!s) return;
  try {
    localStorage.setItem(AUTO_SETUP_KEY, JSON.stringify({
      selectedSubs: Array.from(s.selectedSubs || []),
      scope: s.scope,
      mode: s.mode,
      tempo: s.tempo,
    }));
  } catch {}
}

// Tempo presets — multipliers for pauses + speech rate
const AUTO_TEMPOS = {
  slow:   { pauseAfterCs: 4000, gapBetweenForms: 1500, gapBetweenVerbs: 1400, rateEn: 0.78, rateCs: 0.90 },
  normal: { pauseAfterCs: 2500, gapBetweenForms: 1000, gapBetweenVerbs: 800,  rateEn: 0.85, rateCs: 0.95 },
  fast:   { pauseAfterCs: 1500, gapBetweenForms: 500,  gapBetweenVerbs: 500,  rateEn: 1.0,  rateCs: 1.0  },
};

function renderAutoSetup() {
  if (!state.data) return;
  // Initialize state from localStorage or defaults
  if (!state.autoSetup) {
    const loaded = loadAutoSetup();
    state.autoSetup = loaded || {
      selectedSubs: new Set(),
      scope: 'groups',  // 'problem' | 'groups'
      mode: 'test',
      tempo: 'normal',
    };
    if (loaded && !loaded.scope) state.autoSetup.scope = 'groups';
  }
  // Update problematic count in scope card
  const problemVerbs = flattenVerbs(state.data).filter((v) => {
    const s = state.progress[v.inf]?.status; return s === 'yellow' || s === 'red';
  });
  const probDesc = $('#auto-scope-problem-desc');
  if (probDesc) probDesc.textContent = `${problemVerbs.length} ${t('plur_verbs', problemVerbs.length)}`;
  // Wire scope radios
  $$('#view-auto input[name="auto-scope"]').forEach((r) => {
    r.checked = r.value === state.autoSetup.scope;
    if (r.value === 'problem' && problemVerbs.length === 0) r.disabled = true;
    r.onchange = () => {
      state.autoSetup.scope = r.value;
      saveAutoSetup();
      applyScopeVisibility();
    };
  });
  applyScopeVisibility();
  renderAutoTiles();
  // Wire mode + tempo
  $$('#auto-mode input').forEach((r) => {
    r.checked = r.value === state.autoSetup.mode;
    r.onchange = () => { state.autoSetup.mode = r.value; saveAutoSetup(); };
  });
  $$('#auto-tempo input').forEach((r) => {
    r.checked = r.value === state.autoSetup.tempo;
    r.onchange = () => { state.autoSetup.tempo = r.value; saveAutoSetup(); };
  });
  updateAutoSelectionCount();
}

function applyScopeVisibility() {
  const tilesSection = $('#auto-tiles-section');
  if (!tilesSection) return;
  if (state.autoSetup.scope === 'problem') tilesSection.classList.add('hidden');
  else tilesSection.classList.remove('hidden');
}

function renderAutoTiles() {
  const c = $('#auto-tiles');
  if (!c) return;
  c.innerHTML = '';
  let subIdx = 0;
  const totalSubs = state.data.sections.reduce((n, s) => n + s.subsections.length, 0);
  state.data.sections.forEach((sec) => {
    sec.subsections.forEach((sub) => {
      const hue = Math.round((subIdx / totalSubs) * 360);
      subIdx++;
      const selected = state.autoSetup.selectedSubs.has(sub.id);
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'auto-tile' + (selected ? ' selected' : '');
      tile.style.setProperty('--sub-hue', hue);
      const previewVerbs = sub.verbs.slice(0, 4);
      const previewHtml = previewVerbs.map((v) => `<span class="auto-tile-verb">${v.emoji || '·'} ${v.inf}</span>`).join('');
      tile.innerHTML = `
        <span class="auto-tile-check" aria-hidden="true">✓</span>
        <div class="auto-tile-top">
          <span class="subsection-id">${sub.id}</span>
          <span class="auto-tile-pattern">${sub.pattern}</span>
        </div>
        <div class="auto-tile-preview">${previewHtml}</div>
        <div class="auto-tile-meta">${sub.verbs.length} ${t('plur_verbs', sub.verbs.length)}</div>
      `;
      tile.onclick = () => {
        if (state.autoSetup.selectedSubs.has(sub.id)) state.autoSetup.selectedSubs.delete(sub.id);
        else state.autoSetup.selectedSubs.add(sub.id);
        state.autoSetup._onlyProblemMode = false;
        tile.classList.toggle('selected');
        saveAutoSetup();
        updateAutoSelectionCount();
      };
      c.appendChild(tile);
    });
  });
}

function updateAutoSelectionCount() {
  const el = $('#auto-selection-count');
  if (!el) return;
  const picked = state.autoSetup.selectedSubs;
  const totalVerbs = state.data.sections.flatMap((s) => s.subsections)
    .filter((sub) => picked.has(sub.id))
    .reduce((n, sub) => n + sub.verbs.length, 0);
  if (picked.size === 0) el.textContent = t('auto_zero_groups');
  else el.textContent = t('auto_selection', picked.size, totalVerbs);
}

function getAutoSelectedVerbs() {
  const all = flattenVerbs(state.data);
  if (state.autoSetup.scope === 'problem') {
    return all.filter((v) => {
      const s = state.progress[v.inf]?.status; return s === 'yellow' || s === 'red';
    });
  }
  // 'groups' scope
  const picked = state.autoSetup.selectedSubs;
  return all.filter((v) => picked.has(v.subId));
}

// State holder for the running session
let autoSession = null;

const AUTO_ROUNDS = 3;

function autoStart() {
  if (!state.autoSetup) return;
  // Defensive: Car mode is Premium-only
  if (!state.premium) {
    showPaywall();
    return;
  }
  if (state.autoSetup.scope === 'groups' && state.autoSetup.selectedSubs.size === 0) {
    toast(t('auto_pick_group'), 'error');
    return;
  }
  const base = getAutoSelectedVerbs();
  if (base.length === 0) {
    toast(state.autoSetup.scope === 'problem' ? t('auto_no_problem') : t('auto_empty'), 'error');
    return;
  }

  autoSession = {
    baseVerbs: base,
    verbs: base.slice(),       // current round queue, fed from baseVerbs
    round: 1,
    totalRounds: AUTO_ROUNDS,
    index: 0,
    shuffled: false,
    aborted: false,
    timers: [],
    mode: state.autoSetup.mode,
    tempo: AUTO_TEMPOS[state.autoSetup.tempo] || AUTO_TEMPOS.normal,
  };
  $('.auto-setup').classList.add('hidden');
  $('#auto-stage').classList.remove('hidden');
  document.body.classList.add('auto-driving');
  autoAcquireWakeLock();
  track('auto_started', {
    scope: state.autoSetup.scope,
    subs: state.autoSetup.scope === 'groups' ? state.autoSetup.selectedSubs.size : 0,
    verbs: base.length,
    mode: state.autoSetup.mode,
    tempo: state.autoSetup.tempo,
  });
  autoTickNext();
}

// Try to keep screen on (Wake Lock API; might be blocked if dock isn't fullscreen).
// The browser drops the lock whenever the page is hidden, so it is re-requested
// on return (see the visibilitychange listener below).
function autoAcquireWakeLock() {
  const session = autoSession;
  if (!session || session.aborted || !('wakeLock' in navigator)) return;
  if (session.wakeLock && !session.wakeLock.released) return;
  try {
    navigator.wakeLock.request('screen').then((lock) => {
      if (autoSession === session && !session.aborted) session.wakeLock = lock;
      else lock.release().catch(() => {});
    }).catch(() => {});
  } catch {}
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') autoAcquireWakeLock();
});

// Pause the session — stops speech + timers but keeps the stage and state.
// First press of Stop calls this; the button morphs into "Exit" + a Play
// button is revealed.
function autoPause() {
  if (!autoSession || autoSession.paused || autoSession.aborted) return;
  autoSession.paused = true;
  (autoSession.timers || []).forEach(clearTimeout);
  autoSession.timers = [];
  try { window.speechSynthesis.cancel(); } catch {}
  // Morph buttons
  const stopBtn = $('#auto-stop');
  const playBtn = $('#auto-play');
  if (stopBtn) {
    stopBtn.textContent = t('auto_exit_btn');
    stopBtn.setAttribute('aria-label', t('auto_exit_aria'));
    stopBtn.classList.add('is-exit');
  }
  if (playBtn) playBtn.classList.remove('hidden');
}

// Resume from the current verb (replays from the Czech word).
function autoResume() {
  if (!autoSession || !autoSession.paused || autoSession.aborted) return;
  autoSession.paused = false;
  // Restore buttons
  const stopBtn = $('#auto-stop');
  const playBtn = $('#auto-play');
  if (stopBtn) {
    stopBtn.textContent = t('auto_stop_btn');
    stopBtn.setAttribute('aria-label', t('auto_stop_aria'));
    stopBtn.classList.remove('is-exit');
  }
  if (playBtn) playBtn.classList.add('hidden');
  // Restart playback from current verb
  autoTickNext();
}

// Fully exit the session — destroys state and returns to setup.
function autoExit() {
  if (autoSession) {
    autoSession.aborted = true;
    (autoSession.timers || []).forEach(clearTimeout);
    try { autoSession.wakeLock?.release?.(); } catch {}
    autoSession = null;
  }
  try { window.speechSynthesis.cancel(); } catch {}
  $('#auto-stage').classList.add('hidden');
  $('.auto-setup').classList.remove('hidden');
  document.body.classList.remove('auto-driving');
  // Reset button visuals back to default state
  const stopBtn = $('#auto-stop');
  const playBtn = $('#auto-play');
  if (stopBtn) {
    stopBtn.textContent = t('auto_stop_btn');
    stopBtn.setAttribute('aria-label', t('auto_stop_aria'));
    stopBtn.classList.remove('is-exit');
  }
  if (playBtn) playBtn.classList.add('hidden');
  // Clear visuals
  $('#auto-cs').textContent = '';
  $('#auto-forms').querySelectorAll('.auto-form-item').forEach((el) => { el.textContent = ''; el.classList.remove('visible'); });
}

// Single handler for the bottom button — pauses first, exits on second press.
function autoStopOrExit() {
  if (!autoSession) { autoExit(); return; }
  if (autoSession.paused) autoExit();
  else autoPause();
}

// Kept for backwards-compat with existing callers (logo home, menu switch).
function autoStop() { autoExit(); }

function autoShuffleRemaining() {
  if (!autoSession) return;
  // Shuffle the base verbs and restart 3 fresh rounds from the beginning
  const base = autoSession.baseVerbs.slice();
  for (let i = base.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [base[i], base[j]] = [base[j], base[i]];
  }
  autoSession.baseVerbs = base;
  autoSession.verbs = base.slice();
  autoSession.round = 1;
  autoSession.index = 0;
  autoSession.shuffled = true;
  // Reset any in-flight timers + speech
  (autoSession.timers || []).forEach(clearTimeout);
  autoSession.timers = [];
  try { window.speechSynthesis.cancel(); } catch {}
  toast(t('auto_shuffled'), 'info', 2000);
  autoTickNext();
}

function scheduleAuto(fn, ms) {
  if (!autoSession || autoSession.aborted || autoSession.paused) return;
  const id = setTimeout(() => {
    if (autoSession && !autoSession.aborted && !autoSession.paused) fn();
  }, ms);
  autoSession.timers.push(id);
}

function speakCs(text) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window) || autoSession?.aborted || autoSession?.paused) return resolve();
    try { window.speechSynthesis.cancel(); } catch {}
    const u = new SpeechSynthesisUtterance(text);
    u.lang = PROMPT_VOICE;
    u.rate = autoSession?.tempo?.rateCs || 0.95;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    window.speechSynthesis.speak(u);
  });
}

function speakEn(text) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window) || autoSession?.aborted || autoSession?.paused) return resolve();
    whenVoicesReady(() => {
      if (autoSession?.aborted || autoSession?.paused) return resolve();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = state.dialect === 'AmE' ? 'en-US' : 'en-GB';
      const v = pickEnglishVoice(u.lang);
      if (v) u.voice = v;
      u.rate = autoSession?.tempo?.rateEn || 0.85;
      u.onend = () => resolve();
      u.onerror = () => resolve();
      window.speechSynthesis.speak(u);
    });
  });
}

async function autoTickNext() {
  if (!autoSession || autoSession.aborted || autoSession.paused) return;
  if (autoSession.index >= autoSession.verbs.length) {
    // Round finished. Move to next round, or finish if 3 done.
    if (autoSession.round >= autoSession.totalRounds) {
      toast(t('auto_done'), 'success', 4000);
      setTimeout(() => autoStop(), 2000);
      return;
    }
    autoSession.round++;
    autoSession.index = 0;
    autoSession.verbs = autoSession.baseVerbs.slice();
    toast(t('auto_round_toast', autoSession.round, autoSession.totalRounds), 'info', 1800);
    // Brief breath before next round
    scheduleAuto(() => autoTickNext(), 1500);
    return;
  }
  const v = autoSession.verbs[autoSession.index];
  updateAutoProgress();
  await renderAutoVerb(v);
  if (!autoSession || autoSession.aborted || autoSession.paused) return;
  autoSession.index++;
  // Gap between verbs (tempo-controlled)
  const gap = autoSession.tempo?.gapBetweenVerbs ?? 800;
  scheduleAuto(() => autoTickNext(), gap);
}

function updateAutoProgress() {
  if (!autoSession) return;
  const el = $('#auto-progress');
  if (!el) return;
  el.textContent = t('auto_progress', autoSession.round, autoSession.totalRounds, autoSession.index + 1, autoSession.verbs.length);
}

async function renderAutoVerb(verb) {
  const cs = $('#auto-cs');
  const items = $('#auto-forms').querySelectorAll('.auto-form-item');
  // Reset
  cs.textContent = '';
  items.forEach((el) => { el.textContent = ''; el.classList.remove('visible'); });

  const tempo = autoSession?.tempo || AUTO_TEMPOS.normal;

  // 1. Show + say Czech
  cs.textContent = verb.cs;
  cs.classList.add('visible');
  await speakCs(verb.cs);
  if (!autoSession || autoSession.aborted || autoSession.paused) return;

  // 2. Pause for student to think (skip in listen-only mode)
  if (autoSession.mode !== 'listen') {
    await new Promise((res) => scheduleAuto(res, tempo.pauseAfterCs));
    if (!autoSession || autoSession.aborted || autoSession.paused) return;
  } else {
    await new Promise((res) => scheduleAuto(res, 400));
    if (!autoSession || autoSession.aborted || autoSession.paused) return;
  }

  // 3. Reveal + speak each of the three forms, with tempo gap between them
  const past = pickForm(verb, 'past', state.dialect);
  const pp = pickForm(verb, 'pp', state.dialect);
  const forms = [verb.inf, past, pp];
  // For TTS, past/pp may need a phonetic respelling (e.g. read → red).
  const ttsForms = [phonInf(verb.inf), phon(past), phon(pp)];
  for (let i = 0; i < forms.length; i++) {
    if (!autoSession || autoSession.aborted || autoSession.paused) return;
    items[i].textContent = forms[i];
    items[i].classList.add('visible');
    await speakEn(ttsForms[i]);
    if (i < forms.length - 1) {
      await new Promise((res) => scheduleAuto(res, tempo.gapBetweenForms));
    }
  }
}

function renderFlashCard(verb, side) {
  const past = pickForm(verb, 'past', state.dialect);
  const pp = pickForm(verb, 'pp', state.dialect);
  const { infV, pastV, ppV } = inferVowels(verb);
  const card = document.createElement('button');
  card.className = 'flash-card';
  card.type = 'button';
  if (side === 'en') card.classList.add('flipped');
  card.innerHTML = `
    <div class="flash-inner">
      <div class="flash-face flash-front">
        <div class="flash-emoji">${verb.emoji || '❓'}</div>
        <div class="flash-cs">${verb.cs}</div>
        <div class="flash-hint">${t('flash_hint')}</div>
      </div>
      <div class="flash-face flash-back">
        <div class="flash-forms">
          <span>${highlightVowel(verb.inf, infV)}</span>
          <span>${highlightVowel(past, pastV)}</span>
          <span>${highlightVowel(pp, ppV)}</span>
        </div>
        <button class="speak-btn flash-speak" data-speak="${phonInf(verb.inf)}, ${phon(past)}, ${phon(pp)}" title="${t('speak_title')}">🔊</button>
      </div>
    </div>
  `;
  card.addEventListener('click', (e) => {
    if (e.target.closest('.speak-btn')) return;
    card.classList.toggle('flipped');
  });
  card.querySelector('.speak-btn').addEventListener('click', (e) => {
    e.stopPropagation(); speak(e.currentTarget.dataset.speak, state.dialect);
  });
  return card;
}

function fcFlipAll() {
  const cards = $$('#fc-sections .flash-card');
  const allFlipped = cards.every((c) => c.classList.contains('flipped'));
  cards.forEach((c) => c.classList.toggle('flipped', !allFlipped));
}

// ============================================================
// QUIZ view
// ============================================================

function renderSectionChips(container, selectedSet) {
  container.innerHTML = '';
  const allChip = document.createElement('button');
  allChip.className = 'chip meta active';
  allChip.textContent = t('quiz_all_chip');
  allChip.addEventListener('click', () => {
    selectedSet.clear();
    container.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === allChip));
  });
  container.appendChild(allChip);
  state.data.sections.forEach((sec) => {
    sec.subsections.forEach((sub) => {
      const chip = document.createElement('button');
      chip.className = 'chip';
      chip.textContent = sub.id;
      chip.title = sub.pattern;
      chip.addEventListener('click', () => {
        if (selectedSet.has(sub.id)) { selectedSet.delete(sub.id); chip.classList.remove('active'); }
        else { selectedSet.add(sub.id); chip.classList.add('active'); allChip.classList.remove('active'); }
        if (selectedSet.size === 0) allChip.classList.add('active');
      });
      container.appendChild(chip);
    });
  });
}

function quizStart() {
  state.quiz.test = null; // volný kvíz — zahodit případný zadaný test
  const all = flattenVerbs(state.data, state.quiz.selectedSections);
  if (all.length === 0) return;
  const countSel = parseInt($('#quiz-count').value, 10);
  const n = countSel === 0 ? all.length : Math.min(countSel, all.length);
  state.quiz.pool = shuffle(all).slice(0, n);
  state.quiz.idx = 0;
  state.quiz.score = 0;
  state.quiz.maxScore = 0;
  state.quiz.scoring = 'verb';
  state.quiz.timedOut = false;
  dtStopTimer();
  state.quiz.total = n;
  state.quiz.type = $('#quiz-type').value;
  state.quiz.review = [];
  $('#quiz-total').textContent = n;
  $('.quiz-setup').classList.add('hidden');
  $('.quiz-done').classList.add('hidden');
  $('.quiz-play').classList.remove('hidden');
  quizRender();
}

function quizRender() {
  const verb = state.quiz.pool[state.quiz.idx];
  const allVerbs = flattenVerbs(state.data);
  // Zadaný test: náhodnost každé otázky se odvozuje ze seedu odkazu a jejího
  // pořadí, takže celá třída dostane identické otázky i možnosti.
  state.quiz.rng = state.quiz.test
    ? mulberry32(state.quiz.test.seed + state.quiz.idx * 7919)
    : null;
  $('#quiz-current').textContent = state.quiz.idx + 1;
  $('#quiz-score').textContent = state.quiz.score;
  $('#quiz-bar-fill').style.width = `${(state.quiz.idx / state.quiz.total) * 100}%`;
  let mode = state.quiz.type;
  if (mode === 'mixed') mode = qRand() < 0.5 ? 'mc' : 'fill';
  const card = $('#quiz-card');
  card.innerHTML = '';
  showCardFromTop();
  // Vánoční test: Santa občas vykoukne zpoza kartičky (až po vykreslení obsahu).
  if (state.quiz.test?.xmas) setTimeout(() => maybeSantaPeek(card, { force: true }), 0);
  if (mode === 'mc') {
    const ask = qRand() < 0.5 ? 'past' : 'pp';
    const askLabel = ask === 'past' ? 'past simple' : 'past participle';
    const correct = pickForm(verb, ask, state.dialect);
    const distractors = shuffleWith(allVerbs.filter((v) => v.inf !== verb.inf).map((v) => pickForm(v, ask, state.dialect)), qRand).slice(0, 3);
    const options = shuffleWith([correct, ...distractors], qRand);
    card.innerHTML = `
      <div class="q-emoji">${verb.emoji || '❓'}</div>
      <div class="q-prompt">${verb.inf} <button class="speak-btn" data-speak="${verb.inf}">🔊</button></div>
      <div class="q-hint">${t('quiz_pick_correct', askLabel)}</div>
      <div class="quiz-options-list"></div>
      <div class="quiz-feedback"></div>
      <div class="quiz-next-row"><button class="btn btn-primary hidden" id="quiz-next">${t('next_btn')}</button></div>
    `;
    const list = card.querySelector('.quiz-options-list');
    options.forEach((opt) => {
      const b = document.createElement('button');
      b.className = 'quiz-option';
      b.textContent = opt;
      b.addEventListener('click', () => {
        const ok = opt.toLowerCase() === correct.toLowerCase();
        list.querySelectorAll('button').forEach((btn) => {
          btn.disabled = true;
          if (btn.textContent.toLowerCase() === correct.toLowerCase()) btn.classList.add('correct');
          else if (btn === b && !ok) btn.classList.add('wrong');
        });
        handleQuizAnswer(ok, verb, `${verb.inf} (${askLabel})`, correct, { gained: ok ? 1 : 0, possible: 1, typed: [opt] });
      });
      list.appendChild(b);
    });
    // Limit na slovo: po vypršení se otázka uzavře bez odpovědi.
    state.quiz.onExpireQuestion = () => {
      list.querySelectorAll('button').forEach((btn) => {
        btn.disabled = true;
        if (btn.textContent.toLowerCase() === correct.toLowerCase()) btn.classList.add('correct');
      });
      handleQuizAnswer(false, verb, `${verb.inf} (${askLabel})`, correct,
        { gained: 0, possible: 1, typed: [] });
    };
  } else {
    const past = pickForm(verb, 'past', state.dialect);
    const pp = pickForm(verb, 'pp', state.dialect);
    // Které tvary se doplňují a co je v zadání:
    //   fill    — dané sloveso (infinitiv), doplň past + pp
    //   cs3     — dané české sloveso, doplň všechny tři tvary
    //   missing — dané dva tvary, doplň ten chybějící
    let blanks;
    if (mode === 'cs3') blanks = ['inf', 'past', 'pp'];
    else if (mode === 'missing') blanks = [['inf', 'past', 'pp'][Math.floor(qRand() * 3)]];
    else blanks = ['past', 'pp'];
    // Popisky polí jdou z TEXTS, aby je jazykový pack uměl přepsat (docs/i18n.md).
    const labels = { inf: t('form_inf'), past: t('form_past_full'), pp: t('form_pp') };
    const shownForms = { inf: verb.inf, past, pp };
    const promptHTML = mode === 'cs3'
      ? `<div class="q-prompt q-prompt-cs">${verb.cs}</div><div class="q-hint">${t('quiz_cs3_hint')}</div>`
      : mode === 'missing'
        ? `<div class="q-prompt q-prompt-missing">${['inf', 'past', 'pp']
            .map((k) => (blanks.includes(k)
              ? '<span class="q-blank">?</span>'
              : `<span>${shownForms[k]}</span>`)).join('<span class="q-sep">–</span>')}</div>
           <div class="q-hint">${t('quiz_fill_hint', verb.cs)}</div>`
        : `<div class="q-prompt">${verb.inf} <button class="speak-btn" data-speak="${verb.inf}">🔊</button></div>
           <div class="q-hint">${t('quiz_fill_hint', verb.cs)}</div>`;
    card.innerHTML = `
      <div class="q-emoji">${verb.emoji || '❓'}</div>
      ${promptHTML}
      <div class="enter-tip enter-tip-touch">${t('tip_field_touch')}</div>
      <div class="quiz-fill-inputs">
        ${blanks.map((k, i) => `<input data-form="${k}" placeholder="${labels[k]}" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="none" enterkeyhint="${i === blanks.length - 1 ? 'done' : 'next'}" inputmode="text" />`).join('')}
      </div>
      <div class="quiz-feedback"></div>
      <div class="quiz-next-row"><button class="btn btn-primary" id="quiz-check">${t('check_btn')}</button><button class="btn btn-primary hidden" id="quiz-next">${t('next_btn')}</button></div>
    `;
    const fillInputs = Array.from(card.querySelectorAll('.quiz-fill-inputs input'));
    const submitFill = () => {
      let ok = true;
      let goodCount = 0;
      const typed = [];
      fillInputs.forEach((inp) => {
        const key = inp.dataset.form;
        const good = isAnswerCorrect(inp.value, verb, key, state.dialect);
        inp.classList.add(good ? 'correct' : 'wrong');
        inp.disabled = true;
        typed.push(inp.value.trim());
        if (good) goodCount++; else ok = false;
      });
      // Bodování: 'form' = bod za každý správný tvar, jinak vše nebo nic.
      const byForm = state.quiz.scoring === 'form';
      const gained = byForm ? goodCount : (ok ? 1 : 0);
      const possible = byForm ? fillInputs.length : 1;
      handleQuizAnswer(ok, verb, mode === 'cs3' ? verb.cs : verb.inf, `${verb.inf} – ${past} – ${pp}`, { gained, possible, typed });
      card.querySelector('#quiz-check').classList.add('hidden');
    };
    // Zadaný test: žáci po „Další" omylem ťukli znovu na stejné místo, kde se
    // hned objeví „Zkontrolovat", a odeslali prázdnou odpověď bez cesty zpět.
    if (state.quiz.test) guardCheckButton(card.querySelector('#quiz-check'), submitFill);
    else card.querySelector('#quiz-check').addEventListener('click', submitFill);
    // Limit na slovo: po vypršení se odešle to, co má žák rozepsané.
    state.quiz.onExpireQuestion = submitFill;

    // Enter chování: posuň na další prázdné pole; teprve když jsou všechna
    // vyplněná (a Enter je v posledním), odešli — stejně jako klasická Lekce.
    fillInputs.forEach((inp, idx) => {
      const advance = (e) => {
        if (e) e.preventDefault();
        const nextEmpty = fillInputs.find((x) => !x.value.trim());
        if (nextEmpty && nextEmpty !== inp) { nextEmpty.focus({ preventScroll: true }); return; }
        if (idx < fillInputs.length - 1) { fillInputs[idx + 1].focus({ preventScroll: true }); return; }
        submitFill();
      };
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') advance(e);
      });
      // Android: "Next" může přijít jako insertLineBreak místo Enter
      inp.addEventListener('beforeinput', (e) => {
        if (e.inputType === 'insertLineBreak') advance(e);
      });
    });
    focusFirstField(card);
  }
  card.querySelectorAll('[data-speak]').forEach((el) =>
    el.addEventListener('click', (e) => { e.stopPropagation(); speak(el.dataset.speak, state.dialect); })
  );
  const cfg = state.quiz.test;
  if (cfg && cfg.limitMode === 'word') dtStartTimer(cfg.limitSec, dtWordTimeUp);
}

// Prvních 5 s po zobrazení nového slovesa je „Zkontrolovat" ztlumené (s
// odpočtem) a klik v tu dobu odpověď neodešle — tlačítko se jen zeptá
// „Opravdu odeslat?" a odešle až na druhý klik. Prázdné odeslání se tak
// nestane omylem, ale žák, který tvar neví, může pořád vědomě potvrdit.
const CHECK_GUARD_SEC = 5;
function guardCheckButton(btn, submit) {
  if (!btn) return;
  const label = btn.textContent;
  let left = CHECK_GUARD_SEC;
  let armed = false;
  btn.classList.add('is-guarded');
  btn.textContent = `${label} (${left})`;
  const release = () => {
    clearInterval(timer);
    if (!btn.isConnected) return;
    btn.classList.remove('is-guarded', 'is-confirm');
    btn.textContent = label;
    armed = false;
  };
  const timer = setInterval(() => {
    if (!btn.isConnected) { clearInterval(timer); return; }
    left -= 1;
    if (left <= 0) release();
    else if (!armed) btn.textContent = `${label} (${left})`;
  }, 1000);
  btn.addEventListener('click', () => {
    if (left > 0 && !armed) {
      armed = true;
      btn.classList.add('is-confirm');
      btn.textContent = t('check_confirm');
      return;
    }
    clearInterval(timer);
    submit();
  });
}

function handleQuizAnswer(ok, verb, qText, aText, detail) {
  const fb = $('#quiz-card .quiz-feedback');
  const past = pickForm(verb, 'past', state.dialect);
  const pp = pickForm(verb, 'pp', state.dialect);
  const gained = detail ? detail.gained : (ok ? 1 : 0);
  const possible = detail ? detail.possible : 1;
  state.quiz.score += gained;
  state.quiz.maxScore = (state.quiz.maxScore || 0) + possible;
  if (ok) {
    state.quiz.streak = (state.quiz.streak || 0) + 1;
    const key = (state.quiz.streak >= 3) ? 'fb_streak' : 'fb_pass_ok';
    fb.textContent = '✅ ' + t(key);
    fb.className = 'quiz-feedback correct';
  } else {
    state.quiz.streak = 0;
    fb.innerHTML = `❌ ${t('fb_pass_wrong')}<br><span style="font-size:0.9em;opacity:0.85">${t('quiz_correct_is')} <strong>${verb.inf} – ${past} – ${pp}</strong></span>`;
    fb.className = 'quiz-feedback wrong';
  }
  // Odpověď je odeslaná → limit na slovo doběhl svůj účel; další otázka si
  // spustí nový odpočet. (Limit na celý test běží dál.)
  if (state.quiz.test && state.quiz.test.limitMode === 'word') {
    state.quiz.onExpireQuestion = null;
    dtStopTimer();
  }
  state.quiz.review.push({ ok, q: qText, a: aText, verb, typed: detail ? detail.typed : [] });
  $('#quiz-score').textContent = state.quiz.score;
  const next = $('#quiz-card #quiz-next');
  next.classList.remove('hidden');
  next.addEventListener('click', quizNext, { once: true });
  if (!keepKeyboardOpen($('#quiz-card'), () => next.click())) next.focus({ preventScroll: true });
}

function quizNext() {
  state.quiz.idx++;
  if (state.quiz.idx >= state.quiz.pool.length) quizFinish();
  else quizRender();
}

function quizFinish() {
  dtStopTimer();
  $('.quiz-play').classList.add('hidden');
  $('.quiz-done').classList.remove('hidden');
  const maxPts = state.quiz.maxScore || state.quiz.total;
  const pct = maxPts ? Math.round((state.quiz.score / maxPts) * 100) : 0;
  $('#quiz-final').textContent = `${state.quiz.score} / ${maxPts} (${pct} %)`;
  dtRenderResult();
  const review = $('#quiz-review');
  review.innerHTML = '';
  state.quiz.review.forEach((r) => {
    const item = document.createElement('div');
    item.className = 'review-item' + (r.ok ? '' : ' wrong');
    // U chyb ukazujeme i to, co žák napsal — jinak z výpisu nepozná, kde se spletl.
    const typed = (r.typed || []).filter((x) => String(x).trim());
    const mine = r.ok ? ''
      : r.skipped ? `<div class="a-typed">${t('review_skipped')}</div>`
        : typed.length ? `<div class="a-typed">${t('review_typed', dtEsc(typed.join(' – ')))}</div>` : '';
    item.innerHTML = `
      <div class="q-text">${r.ok ? '✅' : '❌'} ${r.verb.emoji || ''} ${r.verb.inf} – ${pickForm(r.verb, 'past', state.dialect)} – ${pickForm(r.verb, 'pp', state.dialect)}</div>
      <div class="a-text">${r.verb.cs}</div>
      ${mine}
    `;
    review.appendChild(item);
  });
  // Zadaný test: vyhodnocení až potom, co žák odešle kód učiteli.
  const gate = $('#dt-reveal');
  const gated = !!state.quiz.test;
  review.classList.toggle('hidden', gated);
  gate.classList.toggle('hidden', !gated);
}

function dtRevealReview() {
  $('#dt-reveal').classList.add('hidden');
  const review = $('#quiz-review');
  review.classList.remove('hidden');
  review.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ============================================================
// Theme + dialect + menu
// ============================================================

// Režim podle telefonu (prefers-color-scheme). Ruční přepnutí tlačítkem 🌙/☀️
// platí, dokud telefon sám nepřepne den/noc — pak appka zase následuje systém.
// localStorage: themeOverride ('light'|'dark') + themeOverrideSys (systémový
// režim v okamžiku přepnutí). Starý klíč 'theme' se jednou převede.
function systemTheme() {
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; } catch { return 'light'; }
}
function resolveTheme() {
  const sys = systemTheme();
  try {
    const legacy = localStorage.getItem('theme');
    if (legacy) {
      localStorage.removeItem('theme');
      if ((legacy === 'dark' || legacy === 'light') && legacy !== sys && !localStorage.getItem('themeOverride')) {
        localStorage.setItem('themeOverride', legacy);
        localStorage.setItem('themeOverrideSys', sys);
      }
    }
    const o = localStorage.getItem('themeOverride');
    if (o && localStorage.getItem('themeOverrideSys') === sys) return o;
    if (o) { localStorage.removeItem('themeOverride'); localStorage.removeItem('themeOverrideSys'); }
  } catch {}
  return sys;
}
function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  const ht = $('#theme-toggle');
  if (ht) ht.textContent = state.theme === 'dark' ? '☀️' : '🌙';
  const mi = $('#theme-toggle-menu-icon');
  const ml = $('#theme-toggle-menu-label');
  if (mi) mi.textContent = state.theme === 'dark' ? '☀️' : '🌙';
  if (ml) ml.textContent = state.theme === 'dark' ? t('theme_light') : t('theme_dark');
}
function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  const sys = systemTheme();
  try {
    if (state.theme === sys) {
      localStorage.removeItem('themeOverride');
      localStorage.removeItem('themeOverrideSys');
    } else {
      localStorage.setItem('themeOverride', state.theme);
      localStorage.setItem('themeOverrideSys', sys);
    }
  } catch {}
  applyTheme();
}
try {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    state.theme = resolveTheme();
    applyTheme();
  });
} catch {}
// Telefon mohl přepnout den/noc, zatímco byla appka na pozadí
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  const next = resolveTheme();
  if (next !== state.theme) { state.theme = next; applyTheme(); }
});

// ---------- Sound-effects menu toggle ----------
function applySoundEffectsUI() {
  const btn = $('#sound-toggle-menu');
  const ic = $('#sound-toggle-menu-icon');
  const lb = $('#sound-toggle-menu-label');
  const on = !!state.soundEffects;
  if (btn) btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  if (ic) ic.textContent = on ? '🔔' : '🔕';
  if (lb) lb.textContent = on ? t('sounds_on') : t('sounds_off');
}
function toggleSoundEffects() {
  state.soundEffects = !state.soundEffects;
  localStorage.setItem('soundEffects', state.soundEffects ? 'true' : 'false');
  applySoundEffectsUI();
  // Audible confirmation when turning ON (so the student knows what to expect).
  if (state.soundEffects) playUiSound('correct');
}
function toggleMenu() {
  const d = $('#menu-dropdown');
  const open = d.classList.toggle('open');
  if (open) markActiveMenuItem();
  $('#menu-btn').setAttribute('aria-expanded', open ? 'true' : 'false');
  $('#practice-menu-btn')?.setAttribute('aria-expanded', open ? 'true' : 'false');
}

// While practicing on mobile the full header is hidden, so the shared
// #menu-dropdown is reparented to <body> (CSS anchors it under the floating ☰)
// and restored to the header afterwards. Driven by body.practicing + viewport.
const _mqMobile = window.matchMedia('(max-width: 600px)');
function syncPracticeChrome() {
  const dd = $('#menu-dropdown');
  if (!dd) return;
  const wrap = $('.menu-wrap');
  const useFloating = document.body.classList.contains('practicing') && _mqMobile.matches;
  if (useFloating) {
    if (dd.parentElement !== document.body) document.body.appendChild(dd);
  } else {
    if (wrap && dd.parentElement !== wrap) wrap.appendChild(dd);
    dd.classList.remove('open');
    $('#menu-btn')?.setAttribute('aria-expanded', 'false');
    $('#practice-menu-btn')?.setAttribute('aria-expanded', 'false');
  }
}

// ============================================================
// Cloud sync UI helpers
// ============================================================

function applyPremiumUI() {
  document.body.classList.toggle('is-premium', !!state.premium);
  // Premium toggles the visibility of streak-reward UI — keep the header
  // gift badge and the pill label in sync whenever premium state changes.
  updateStreakRewardBadge();
  if (state.data) renderStatsStrip();
}

function updatePortalBtn() {
  const btn = $('#settings-portal');
  if (!btn) return;
  // Show only for signed-in premium users (promo redemptions also see it; backend will return no_customer for those)
  if (cloud.getCurrentUser() && state.premium) btn.classList.remove('hidden');
  else btn.classList.add('hidden');
}

// Headers for authenticated backend calls. The Firebase ID token is verified
// server-side and the uid is derived from it there — the backend no longer
// trusts any uid sent in the body, so we don't send one.
async function backendAuthHeaders() {
  const token = await cloud.getIdToken();
  const h = { 'Content-Type': 'application/json' };
  if (token) h['Authorization'] = `Bearer ${token}`;
  return h;
}

// Backend vrátil 401 'unauthenticated': lokálně se appka tváří přihlášeně, ale
// token server nepřijal (účet smazaný/zablokovaný, odvolaná relace, token se
// nepodařilo obnovit). Místo technické hlášky odhlásit a ukázat přihlášení.
async function handleSessionExpired() {
  try { await cloud.signOutNow(); } catch (e) { console.warn('signOut failed', e); }
  toast(t('session_expired'), 'error', 6000);
  const m = $('#paywall');
  if (m && m._refreshSignIn) m._refreshSignIn();
}

async function openCustomerPortal() {
  if (!BACKEND_URL) { toast(t('backend_unavailable'), 'error'); return; }
  const user = cloud.getCurrentUser();
  if (!user) { toast(t('login_first'), 'error'); return; }
  const btn = $('#settings-portal');
  const origHtml = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = `<span>${t('opening')}</span>`; }
  try {
    const resp = await fetch(`${BACKEND_URL}/create-portal-session`, {
      method: 'POST',
      headers: await backendAuthHeaders(),
      body: JSON.stringify({
        returnUrl: window.location.origin + window.location.pathname,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 401) { await handleSessionExpired(); return; }
    if (resp.status === 404 && data.error === 'no_customer') {
      toast(t('portal_no_customer'), 'info', 6000);
      return;
    }
    if (!resp.ok || !data.url) throw new Error(data.error || 'unknown');
    window.location.href = data.url;
  } catch (e) {
    toast(t('portal_error') + (e.message || e), 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = origHtml; }
  }
}

function updateCloudUI(user) {
  updatePortalBtn();
  const label = $('#cloud-label');
  const btn = $('#cloud-btn');
  if (label && btn) {
    if (user) {
      const name = user.displayName || user.email || t('account_word');
      label.textContent = t('sign_out_label', name);
      btn.classList.add('signed-in');
    } else {
      label.textContent = t('sign_in_google');
      btn.classList.remove('signed-in');
    }
  }
  // Header Google button
  const gBtn = $('#google-btn');
  const gLabel = $('#google-btn-label');
  if (gBtn && gLabel) {
    if (user) {
      // Show short first name + signed-in style
      const first = (user.displayName || user.email || t('account_word')).split(' ')[0].split('@')[0];
      gLabel.textContent = first.length > 12 ? first.slice(0, 12) + '…' : first;
      gBtn.classList.add('signed-in');
      gBtn.setAttribute('aria-label', t('signed_in_aria', user.displayName || user.email));
      gBtn.title = t('signed_in_title', user.displayName || user.email);
    } else {
      gLabel.textContent = t('sign_in_short');
      gBtn.classList.remove('signed-in');
      gBtn.setAttribute('aria-label', t('sign_in_google'));
      gBtn.title = t('sign_in_google');
    }
  }
}

// Ceny v paywallu během vánoční slevy. data-tone se přepne na vánoční klíč,
// aby případné nové vykreslení textů podle stylu slevu nepřepsalo.
function applyXmasSalePaywall(m) {
  if (!isXmasSale() || m.dataset.xmasSale) return;
  m.dataset.xmasSale = '1';
  const banner = document.createElement('div');
  banner.className = 'paywall-sale-banner';
  banner.innerHTML = t('sale_banner');
  m.querySelector('.paywall-trial-banner')?.before(banner);
  [['yearly', 'sale_price_yearly_html', 'sale_yearly_note'],
   ['lifetime', 'sale_price_lifetime_html', 'sale_lifetime_note']].forEach(([plan, priceKey, noteKey]) => {
    const opt = m.querySelector(`.paywall-option[data-plan="${plan}"]`);
    if (!opt) return;
    opt.classList.add('is-sale');
    const price = opt.querySelector('.paywall-option-price');
    const note = opt.querySelector('.paywall-option-note');
    if (price) price.innerHTML = t(priceKey);
    if (note) { note.dataset.tone = noteKey; note.textContent = t(noteKey); }
  });
}

function showPaywall(sub) {
  const m = $('#paywall');
  applyXmasSalePaywall(m);
  m.classList.remove('hidden');
  track('paywall_shown', sub ? { sub: sub.id } : undefined);
  // Inline sign-in prompt if not signed in
  const signin = m.querySelector('#paywall-signin');
  const options = m.querySelector('.paywall-options');
  const refreshSignInState = () => {
    const user = cloud.getCurrentUser();
    if (user) {
      signin.classList.add('hidden');
      options.classList.remove('disabled');
    } else {
      signin.classList.remove('hidden');
      options.classList.add('disabled');
    }
  };
  refreshSignInState();
  m._refreshSignIn = refreshSignInState;
  const signBtn = m.querySelector('#paywall-signin-btn');
  signBtn.onclick = async () => {
    if (handleLoginInWebview('paywall')) return;
    signBtn.disabled = true;
    signBtn.textContent = t('signing_in');
    try {
      await cloud.signIn();
      refreshSignInState();
    } catch (e) {
      toast(t('login_failed') + (e?.message || e), 'error');
    } finally {
      signBtn.disabled = false;
      signBtn.textContent = t('sign_in_google');
    }
  };
  m.querySelectorAll('.paywall-option').forEach((btn) => {
    btn.onclick = () => startCheckout(btn.dataset.plan, btn);
  });
  m.querySelector('#paywall-close').onclick = () => m.classList.add('hidden');
  m.onclick = (e) => { if (e.target === m) m.classList.add('hidden'); };
  // Promo code redemption
  const promoToggle = m.querySelector('#paywall-promo-toggle');
  const promoForm = m.querySelector('#paywall-promo-form');
  const promoInput = m.querySelector('#paywall-promo-input');
  const promoSubmit = m.querySelector('#paywall-promo-submit');
  const promoMsg = m.querySelector('#paywall-promo-msg');
  promoToggle.onclick = () => {
    promoForm.classList.toggle('hidden');
    if (!promoForm.classList.contains('hidden')) setTimeout(() => promoInput.focus(), 50);
  };
  const setMsg = (text, kind) => {
    promoMsg.textContent = text;
    promoMsg.className = 'paywall-promo-msg' + (kind ? ' is-' + kind : '');
  };
  setMsg('', null);
  promoSubmit.onclick = () => redeemPromo(promoInput.value, { promoSubmit, promoInput, setMsg, modal: m });
  promoInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); promoSubmit.click(); } };
}

// Chybové hlášky promo kódů žijí v TEXTS.promo_errors (kvůli jazykovým mutacím).
function promoError(code) {
  const map = t('promo_errors');
  return map && typeof map === 'object' ? map[code] : null;
}

async function redeemPromo(rawCode, ctx) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) { ctx.setMsg(t('promo_enter'), 'error'); return; }
  if (!BACKEND_URL) { ctx.setMsg(promoError('no_backend'), 'error'); return; }
  const user = cloud.getCurrentUser();
  if (!user) {
    ctx.setMsg(promoError('no_user'), 'error');
    // Open inline sign-in in paywall
    const signin = ctx.modal.querySelector('#paywall-signin');
    if (signin) signin.classList.remove('hidden');
    return;
  }
  ctx.promoSubmit.disabled = true;
  ctx.promoInput.disabled = true;
  const origLabel = ctx.promoSubmit.textContent;
  ctx.promoSubmit.textContent = t('promo_checking');
  ctx.setMsg('', null);
  try {
    const resp = await fetch(`${BACKEND_URL}/redeem-code`, {
      method: 'POST',
      headers: await backendAuthHeaders(),
      body: JSON.stringify({ code, lang: LANG }), // jazyk uvítacího mailu
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 401) { await handleSessionExpired(); return; }
    if (!resp.ok) {
      ctx.setMsg(promoError(data.error) || (t('promo_error_prefix') + (data.error || resp.status)), 'error');
      return;
    }
    // Success — flip local state and close paywall. Mirror the expiry from the
    // backend response so the gate flips back automatically when the year ends,
    // even before the next Firestore sync arrives.
    state.premium = true;
    localStorage.setItem('premium', 'true');
    if (data.premiumExpiresAt) {
      localStorage.setItem('premiumExpiresAt', String(data.premiumExpiresAt));
    } else {
      localStorage.removeItem('premiumExpiresAt');
    }
    applyPremiumUI();
    updatePortalBtn();
    track('promo_redeemed', { code });
    ctx.setMsg(t('promo_ok_msg'), 'success');
    toast(t('promo_ok_toast'), 'success', 5000);
    setTimeout(() => {
      ctx.modal.classList.add('hidden');
      renderLessonPicker();
      renderBrowse();
      renderFlashcards();
    }, 1200);
  } catch (e) {
    ctx.setMsg(promoError('network'), 'error');
  } finally {
    ctx.promoSubmit.disabled = false;
    ctx.promoInput.disabled = false;
    ctx.promoSubmit.textContent = origLabel;
  }
}

// Toast notifications (replaces window.alert)
function toast(message, type = 'info', duration = 4500) {
  const c = document.getElementById('toast-container');
  if (!c) { console.log('[toast]', message); return; }
  const t = document.createElement('div');
  t.className = `toast toast-${type}`;
  t.textContent = message;
  c.appendChild(t);
  // Animate in
  requestAnimationFrame(() => t.classList.add('show'));
  const close = () => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 250);
  };
  t.addEventListener('click', close);
  setTimeout(close, duration);
}

async function startCheckout(plan, btn) {
  const price = STRIPE_PRICES[plan];
  if (!price) return;
  track('checkout_started', { plan });
  if (!BACKEND_URL) {
    toast(t('backend_wait'), 'error');
    return;
  }
  const user = cloud.getCurrentUser();
  if (!user) {
    // Show inline sign-in prompt in paywall instead of alert
    const m = $('#paywall');
    if (m && m._refreshSignIn) m._refreshSignIn();
    return;
  }
  const orig = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = t('loading'); }
  // Hned po přihlášení ještě nemusí být načtené údaje z účtu — dřív se tak
  // stalo, že si zákaznice s aktivním předplatným koupila druhé. Počkáme na
  // první synchronizaci tohoto účtu a Premium zkontrolujeme znovu.
  if (state.cloudMergedUid !== user.uid) await waitForCloudMerge(user.uid, 6000);
  if (state.premium) {
    if (btn) { btn.disabled = false; btn.innerHTML = orig; }
    alreadyPremiumNotice();
    return;
  }
  try {
    const resp = await fetch(`${BACKEND_URL}/create-checkout-session`, {
      method: 'POST',
      headers: await backendAuthHeaders(),
      body: JSON.stringify({
        priceId: price.id,
        mode: price.mode,
        returnUrl: window.location.origin + window.location.pathname,
        email: user.email,
        locale: LANG, // jazyk Stripe Checkoutu; backend má whitelist s fallbackem na 'cs'
      }),
    });
    const data = await resp.json();
    if (resp.status === 401) {
      if (btn) { btn.disabled = false; btn.innerHTML = orig; }
      track('checkout_unauthenticated', { plan });
      await handleSessionExpired();
      return;
    }
    if (data.error === 'already_premium') {
      if (btn) { btn.disabled = false; btn.innerHTML = orig; }
      alreadyPremiumNotice();
      return;
    }
    if (data.url) window.location.href = data.url;
    else throw new Error(data.error || 'unknown error');
  } catch (e) {
    toast(t('checkout_error') + e.message, 'error');
    if (btn) { btn.disabled = false; btn.innerHTML = orig; }
  }
}

function alreadyPremiumNotice() {
  $('#paywall')?.classList.add('hidden');
  toast(t('pw_already_premium'), 'success', 6000);
  track('checkout_blocked_premium');
}

// Čeká na první sloučení dat z cloudu pro daný účet (nebo vyprší).
function waitForCloudMerge(uid, timeoutMs) {
  return new Promise((resolve) => {
    if (state.cloudMergedUid === uid) { resolve(); return; }
    const done = () => { clearTimeout(timer); document.removeEventListener('cloud-merged', onMerge); resolve(); };
    const onMerge = () => { if (state.cloudMergedUid === uid) done(); };
    const timer = setTimeout(done, timeoutMs);
    document.addEventListener('cloud-merged', onMerge);
  });
}

function handlePaymentReturn() {
  const params = new URLSearchParams(window.location.search);
  const status = params.get('premium');
  if (!status) return;
  // Clean URL so refresh doesn't re-trigger
  const url = window.location.origin + window.location.pathname;
  history.replaceState({}, '', url);
  if (status === 'success') {
    track('payment_success');
    updatePortalBtn();
    setTimeout(() => toast(t('toast_pay_ok'), 'success', 6000), 300);
  } else if (status === 'cancel') {
    track('payment_cancelled');
    setTimeout(() => toast(t('toast_pay_cancel'), 'info'), 300);
  }
}

function updateSyncStatus(status) {
  const dot = $('#cloud-status');
  if (!dot) return;
  dot.dataset.status = status;
  const titles = t('sync_titles');
  dot.title = titles[status] || status;
}

// ============================================================
// TEACHER MODE — generátor tisknutelných testů
// ============================================================

const teacher = {
  selected: new Set(), // ids vybraných skupin (sub.id)
  pages: null,         // poslední vygenerovaný test: { tests: [html], key: html }
  xmas: false,         // vánoční písemka: test jen ze sloves XMAS_VERBS
};

// Vánoční písemka (jen v sezóně, viz isXmasSeason): slovesa, která se k Vánocům
// hodí. Vybere skupiny, ve kterých jsou, a test pak bere jen tato slovesa.
// V odkazu digitálního testu je to jeden bit nad bity skupin (viz dtEncode).
const XMAS_VERBS = ['bring', 'give', 'buy', 'sing', 'eat', 'drink', 'send', 'make', 'find', 'hang',
  'wake', 'sleep', 'spend', 'meet', 'feel', 'ring', 'light', 'freeze', 'wear', 'fly'];
const isXmasVerb = (v) => XMAS_VERBS.includes(v.inf);

function teacherSetXmas(on) {
  teacher.xmas = on;
  if (on) {
    teacher.selected = new Set();
    state.data.sections.forEach((sec) => sec.subsections.forEach((sub) => {
      if (sub.verbs.some(isXmasVerb)) teacher.selected.add(sub.id);
    }));
    $$('#teacher-groups input[data-sub]').forEach((i) => { i.checked = teacher.selected.has(i.dataset.sub); });
  }
  $('#tt-xmas')?.setAttribute('aria-pressed', on ? 'true' : 'false');
  updateTeacherCount();
}

function teacherSelectedSubs() {
  const out = [];
  state.data.sections.forEach((sec) =>
    sec.subsections.forEach((sub) => { if (teacher.selected.has(sub.id)) out.push(sub); })
  );
  return out;
}

function updateTeacherCount() {
  if (teacher.xmas) {
    $('#teacher-count-info').textContent = t('teacher_xmas_selected', XMAS_VERBS.length);
    return;
  }
  const subs = teacherSelectedSubs();
  const n = subs.reduce((a, s) => a + s.verbs.length, 0);
  $('#teacher-count-info').textContent = subs.length ? t('teacher_selected', n, subs.length) : '';
}

function renderTeacherSetup() {
  const c = $('#teacher-groups');
  if (!c) return;
  c.innerHTML = '';
  $('#tt-xmas')?.remove();
  if (isXmasSeason()) {
    const card = document.createElement('button');
    card.type = 'button';
    card.id = 'tt-xmas';
    card.className = 'tt-xmas-card';
    card.setAttribute('aria-pressed', teacher.xmas ? 'true' : 'false');
    card.innerHTML = `<span class="tt-xmas-icon" aria-hidden="true">🎄</span>
      <span class="tt-xmas-text"><strong>${t('teacher_xmas_card_title')}</strong>
      <span>${t('teacher_xmas_card_desc')}</span></span>
      <span class="tt-xmas-check" aria-hidden="true">✓</span>`;
    card.addEventListener('click', () => {
      teacherSetXmas(!teacher.xmas);
      if (teacher.xmas) track('teacher_xmas_preset');
    });
    c.before(card);
  }
  state.data.sections.forEach((sec) => {
    const head = document.createElement('div');
    head.className = 'teacher-sec-head';
    head.innerHTML = `
      <span class="teacher-sec-name">${sec.id} · ${sec.title}</span>
      <span class="teacher-sec-btns">
        <button type="button" class="teacher-mini-btn" data-act="all">${t('teacher_pick_all')}</button>
        <button type="button" class="teacher-mini-btn" data-act="none">${t('teacher_pick_none')}</button>
      </span>`;
    c.appendChild(head);
    const grid = document.createElement('div');
    grid.className = 'teacher-grid';
    sec.subsections.forEach((sub) => {
      const label = document.createElement('label');
      label.className = 'teacher-group';
      label.innerHTML = `
        <input type="checkbox" data-sub="${sub.id}" ${teacher.selected.has(sub.id) ? 'checked' : ''} />
        <span class="teacher-group-main">
          <span class="teacher-group-top">
            <span class="teacher-group-pattern">${sub.pattern}</span>
            <span class="teacher-group-count">${sub.verbs.length}</span>
          </span>
          <span class="teacher-group-verbs">${sub.verbs.map((v) => v.inf).join(', ')}</span>
        </span>`;
      grid.appendChild(label);
    });
    c.appendChild(grid);
    const setAll = (on) => {
      if (teacher.xmas) teacherSetXmas(false);
      sec.subsections.forEach((sub) => { if (on) teacher.selected.add(sub.id); else teacher.selected.delete(sub.id); });
      grid.querySelectorAll('input').forEach((i) => { i.checked = on; });
      updateTeacherCount();
    };
    head.querySelector('[data-act="all"]').addEventListener('click', () => setAll(true));
    head.querySelector('[data-act="none"]').addEventListener('click', () => setAll(false));
  });
  c.addEventListener('change', (e) => {
    const id = e.target && e.target.dataset ? e.target.dataset.sub : null;
    if (!id) return;
    if (teacher.xmas) teacherSetXmas(false); // ruční změna = vlastní výběr
    if (e.target.checked) teacher.selected.add(id); else teacher.selected.delete(id);
    updateTeacherCount();
  });
  updateTeacherCount();

  // Překlad je u typu "česky → 3 tvary" vždy v zadání — checkbox nedává smysl
  const syncCsRow = () => {
    const type = (document.querySelector('input[name="tt-type"]:checked') || {}).value;
    $('#tt-cs-row').style.display = type === 'cs3' ? 'none' : '';
  };
  $$('input[name="tt-type"]').forEach((r) => r.addEventListener('change', syncCsRow));
  syncCsRow();

  $('#teacher-generate').addEventListener('click', () => teacherGenerate());
  $('#teacher-reshuffle').addEventListener('click', () => teacherGenerate());
  $('#teacher-print-test').addEventListener('click', () => teacherPrint('test'));
  $('#teacher-print-key').addEventListener('click', () => teacherPrint('key'));
  $('#teacher-pdf')?.addEventListener('click', () => teacherDownloadPdf());
  window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing');
    $('#print-area').innerHTML = '';
  });

  // Záložky „Na papír / Odkazem“ — každá forma zadání ukazuje jen svoje volby.
  $$('.tt-tab').forEach((tab) => tab.addEventListener('click', () => {
    const which = tab.dataset.tab;
    $$('.tt-tab').forEach((b) => {
      const on = b === tab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('#tt-pane-paper').classList.toggle('hidden', which !== 'paper');
    $('#tt-pane-digital').classList.toggle('hidden', which !== 'digital');
    // Náhled papírového testu nedává smysl u online zadání.
    if (which === 'digital') $('#teacher-result').hidden = true;
  }));

  // Volba trvání se ukazuje jen pro zvolený režim limitu
  const syncLimitRows = () => {
    const m = ttLimitMode();
    $('#tt-limit-test-row').classList.toggle('hidden', m !== 'test');
    $('#tt-limit-word-row').classList.toggle('hidden', m !== 'word');
  };
  $$('input[name="tt-limit-mode"]').forEach((r) => r.addEventListener('change', syncLimitRows));
  // Vlastní délka: psaní do políček zruší výběr pilulky, klik na pilulku políčka vyprázdní.
  ['test', 'word'].forEach((kind) => {
    const box = $(`#tt-limit-${kind}-row .tt-custom`);
    const inputs = [$(`#tt-limit-${kind}-min`), $(`#tt-limit-${kind}-sec`)];
    inputs.forEach((inp) => inp?.addEventListener('input', () => {
      const on = ttCustomSec(kind) > 0;
      if (on) $$(`input[name="tt-limit-${kind}"]`).forEach((r) => { r.checked = false; });
      box?.classList.toggle('is-active', on);
    }));
    $$(`input[name="tt-limit-${kind}"]`).forEach((r) => r.addEventListener('change', () => {
      inputs.forEach((inp) => { if (inp) inp.value = ''; });
      box?.classList.remove('is-active');
    }));
  });
  syncLimitRows();

  // Digitální test
  $('#dt-make-link')?.addEventListener('click', dtCreateLink);
  $('#dt-copy-link')?.addEventListener('click', dtCopyLink);
  $('#dt-verify-btn')?.addEventListener('click', dtRunVerify);
  $('#dt-link')?.addEventListener('focus', (e) => e.target.select());
  // Ověřovací pole si pamatuje poslední vytvořený test i po reloadu.
  try {
    const last = localStorage.getItem('dtLastTest');
    // Učitelé, kteří odkaz vytvořili ještě před zavedením seznamu testů, mají
    // uložený jen ten poslední — ať i jejich kódy mají proti čemu se ověřit.
    if (last) { teacher.testCode = last; $('#dt-verify-test').value = last; dtRememberTest(last); }
  } catch (_) {}
}

function ttChecked(name) {
  return (document.querySelector(`input[name="${name}"]:checked`) || {}).value;
}

// Vlastní délka limitu (min + s) — platí, když není vybraná žádná pilulka.
const TT_CUSTOM_BOUNDS = { test: [10, 3600], word: [5, 600] };
function ttCustomSec(kind) {
  const m = parseInt($(`#tt-limit-${kind}-min`)?.value, 10) || 0;
  const sec = parseInt($(`#tt-limit-${kind}-sec`)?.value, 10) || 0;
  return m * 60 + sec;
}
function ttLimitSec(kind, fallback) {
  const picked = parseInt(ttChecked(`tt-limit-${kind}`), 10);
  if (picked) return picked;
  const custom = ttCustomSec(kind);
  if (!custom) return fallback;
  const [lo, hi] = TT_CUSTOM_BOUNDS[kind];
  return Math.max(lo, Math.min(hi, custom));
}

function ttLimitMode() {
  return (document.querySelector('input[name="tt-limit-mode"]:checked') || {}).value || 'none';
}

function teacherSettings() {
  const type = (document.querySelector('input[name="tt-type"]:checked') || {}).value || 'cs3';
  const limitMode = ttLimitMode();
  return {
    count: Math.max(3, Math.min(106, parseInt($('#tt-count').value, 10) || 15)),
    type,
    variants: $('#tt-variants').checked,
    // U "česky → 3 tvary" je překlad součástí zadání vždy
    showCs: type === 'cs3' ? true : $('#tt-cs').checked,
    color: (document.querySelector('input[name="tt-color"]:checked') || {}).value === 'color',
    // Bodování digitálního testu: 'verb' = celé sloveso za bod, 'form' = po tvarech
    scoring: (document.querySelector('input[name="tt-scoring"]:checked') || {}).value || 'verb',
    limitMode,
    limitSec: limitMode === 'test' ? ttLimitSec('test', 300)
      : limitMode === 'word' ? ttLimitSec('word', 30) : 0,
  };
}

// Všechny platné tvary pro klíč (learnt / learned, gotten…)
function ttForms(v, which) {
  const forms = [v[which]];
  [v[which + 'Alt'], v[which + 'Am']].forEach((f) => { if (f && !forms.includes(f)) forms.push(f); });
  return forms.join(' / ');
}

// Pseudopravidelný tvar jako distraktor (beginned, cutted — typická žákovská chyba)
function ttRegular(inf) {
  return inf.endsWith('e') ? inf + 'd' : inf + 'ed';
}

function teacherBuildVariant(pool, s) {
  const verbs = shuffle(pool).slice(0, Math.min(s.count, pool.length));
  return verbs.map((v) => {
    const row = { v };
    if (s.type === 'missing') {
      row.blank = ['inf', 'past', 'pp'][Math.floor(Math.random() * 3)];
    } else if (s.type === 'choice') {
      const correct = `${v.past} – ${v.pp}`;
      const reg = ttRegular(v.inf);
      const opts = [correct];
      [`${reg} – ${reg}`, v.past !== v.pp ? `${v.pp} – ${v.past}` : `${v.past} – ${reg}`, `${v.inf} – ${reg}`]
        .forEach((d) => { if (opts.length < 3 && !opts.includes(d)) opts.push(d); });
      row.opts = shuffle(opts);
      row.correct = row.opts.indexOf(correct);
    }
    return row;
  });
}

function teacherGroupsLine(subs) {
  if (teacher.xmas) return t('teacher_xmas_line');
  if (subs.length > 8) return t('teacher_groups_label') + t('teacher_groups_mix', subs.length);
  return t('teacher_groups_label') + subs.map((s) => s.pattern).join(' · ');
}

function teacherDocHeader(s, titleKey, variantLabel, subs) {
  return `
    <div class="tt-doc-header">
      <div class="tt-domain">${t('teacher_domain')}</div>
      <div class="tt-title-row">
        ${teacher.xmas ? xmasTreeSvg(s.color) : ''}
        ${s.color ? '<img class="tt-logo" src="icon-192.png" alt="" />' : ''}
        <div class="tt-title-block">
          <h1>${t(teacher.xmas && titleKey === 'teacher_test_title' ? 'teacher_xmas_title' : titleKey)}${variantLabel ? ` — ${t('teacher_variant', variantLabel)}` : ''}</h1>
          <div class="tt-sub">${teacherGroupsLine(subs)}</div>
        </div>
        ${teacher.xmas ? xmasTreeSvg(s.color) : ''}
      </div>
    </div>`;
}

// ---------- Vánoční výzdoba písemky (řetěz se žárovičkami + stromečky) ----------
// Barvy jsou přímo v atributech SVG (ne v CSS): html2canvas při tvorbě PDF
// vykresluje SVG jako obrázek a styly ze stylesheetu by se ztratily.
// Černobílá varianta = šedé odstíny, aby to šlo hezky vytisknout.
function xmasGarlandSvg(color) {
  const wire = color ? '#2f6b3a' : '#555555';
  const cap = color ? '#c9a227' : '#777777';
  const bulbs = color ? ['#e63946', '#f4b400', '#2a9d8f', '#3a86ff', '#e76f51'] : ['#ffffff', '#bdbdbd', '#ffffff', '#8a8a8a'];
  const stroke = color ? 'none' : '#444444';
  const swags = 7, w = 100, top = 5, sag = 26;
  let d = `M0,${top}`;
  let lights = '';
  let k = 0;
  for (let i = 0; i < swags; i++) {
    const x0 = i * w;
    d += ` Q${x0 + w / 2},${top + 2 * (sag - top)} ${x0 + w},${top}`;
    [0.2, 0.5, 0.8].forEach((tt) => {
      const x = x0 + tt * w;
      const y = (1 - tt) * (1 - tt) * top + 2 * (1 - tt) * tt * (top + 2 * (sag - top)) + tt * tt * top;
      const fill = bulbs[k++ % bulbs.length];
      lights += `<rect x="${(x - 2.5).toFixed(1)}" y="${(y - 1).toFixed(1)}" width="5" height="4" rx="1" fill="${cap}"/>`
        + `<ellipse cx="${x.toFixed(1)}" cy="${(y + 8).toFixed(1)}" rx="4.2" ry="6" fill="${fill}" stroke="${stroke}" stroke-width="0.8"/>`;
    });
  }
  return `<svg class="tt-garland" viewBox="0 0 ${swags * w} 42" aria-hidden="true">`
    + `<path d="${d}" fill="none" stroke="${wire}" stroke-width="1.6" stroke-linecap="round"/>${lights}</svg>`;
}

function xmasTreeSvg(color) {
  const g1 = color ? '#2f8f46' : '#d6d6d6';
  const g2 = color ? '#256f37' : '#bdbdbd';
  const line = color ? 'none' : '#444444';
  const trunk = color ? '#8b5a2b' : '#888888';
  const star = color ? '#f4b400' : '#ffffff';
  const balls = color ? ['#e63946', '#f4b400', '#3a86ff', '#e63946', '#f4b400'] : ['#ffffff', '#888888', '#ffffff', '#888888', '#ffffff'];
  const pts = [[20, 17], [14, 26], [26, 25], [11, 36], [28, 35]];
  return `<svg class="tt-tree" viewBox="0 0 40 50" aria-hidden="true">`
    + `<rect x="17" y="42" width="6" height="7" rx="1" fill="${trunk}"/>`
    + `<path d="M20 6 L33 24 H27 L36 38 H29 L38 44 H2 L11 38 H4 L13 24 H7 Z" fill="${g1}" stroke="${line}" stroke-width="1" stroke-linejoin="round"/>`
    + `<path d="M20 6 L33 24 H27 L36 38 H29 L38 44 H20 Z" fill="${g2}" opacity="0.55"/>`
    + pts.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="2.1" fill="${balls[i]}" stroke="${line}" stroke-width="0.6"/>`).join('')
    + `<path d="M20 0.5 L21.6 4.3 L25.6 4.5 L22.5 7 L23.6 10.8 L20 8.7 L16.4 10.8 L17.5 7 L14.4 4.5 L18.4 4.3 Z" fill="${star}" stroke="${color ? '#c9a227' : '#444444'}" stroke-width="0.6"/>`
    + `</svg>`;
}

function teacherCols(s) {
  const cols = [{ key: 'num', label: '' }];
  if (s.type === 'cs3') cols.push({ key: 'cs', label: t('teacher_col_cs') });
  cols.push(
    { key: 'inf', label: t('teacher_col_inf') },
    { key: 'past', label: t('teacher_col_past') },
    { key: 'pp', label: t('teacher_col_pp') }
  );
  if (s.showCs && s.type !== 'cs3') cols.push({ key: 'cs', label: t('teacher_col_cs') });
  return cols;
}

function teacherCard(cols, rowsHtml) {
  const colsCss = cols.map((c) => (c.key === 'num' ? '26px' : '1fr')).join(' ');
  return `
    <div class="tt-card" style="--tt-cols:${colsCss}">
      <div class="tt-card-head"><div class="tt-cols-head">${cols.map((c) => `<span class="tt-col-label">${c.label}</span>`).join('')}</div></div>
      ${rowsHtml.join('')}
    </div>`;
}

function teacherRow(cols, r, i, total, s, isKey) {
  const v = r.v;
  const emoji = `<span class="tt-emoji">${v.emoji}</span>`;
  // Když je infinitiv v testu prázdný (cs3 / missing), obrázek putuje k češtině
  const infBlank = !isKey && (s.type === 'cs3' || (s.type === 'missing' && r.blank === 'inf'));
  const cells = cols.map((c) => {
    if (c.key === 'num') return `<span class="tt-cnum">${i + 1}.</span>`;
    if (c.key === 'cs') return `<span class="tt-vcs">${infBlank ? emoji : ''}${v.cs}</span>`;
    // Slovesné tvary: v testu se podle typu vynechávají, v klíči jsou všechny
    const isBlank = !isKey && (s.type === 'cs3' || (s.type === 'missing' ? r.blank === c.key : c.key !== 'inf'));
    if (isBlank) return '<span class="tt-write"></span>';
    const form = isKey ? ttForms(v, c.key) : v[c.key];
    return `<span class="tt-vinf">${c.key === 'inf' ? emoji : ''}<b class="tt-vform">${form}</b></span>`;
  });
  return `<div class="tt-row">${cells.join('')}</div>`;
}

function teacherTestPage(rows, s, subs, variantLabel) {
  const total = rows.length;
  let body;
  if (s.type === 'choice') {
    body = `<div class="tt-choices">${rows.map((r, i) => `
      <div class="tt-choice-row">
        <span class="tt-choice-q">${i + 1}. <span class="tt-emoji">${r.v.emoji}</span><b>${r.v.inf}</b>${s.showCs ? ` <span class="tt-vcs">(${r.v.cs})</span>` : ''}</span>
        <span class="tt-choice-opts">${r.opts.map((o, j) => `<span>${'abc'[j]})&nbsp;${o}</span>`).join('')}</span>
      </div>`).join('')}</div>`;
  } else {
    const cols = teacherCols(s);
    body = teacherCard(cols, rows.map((r, i) => teacherRow(cols, r, i, total, s, false)));
  }
  return `
  <div class="tt-page ${s.color ? 'tt-color' : 'tt-bw'}${teacher.xmas ? ' tt-xmas-page' : ''}">
    ${teacher.xmas ? xmasGarlandSvg(s.color) : ''}
    ${teacherDocHeader(s, 'teacher_test_title', variantLabel, subs)}
    <div class="tt-meta">
      <span class="tt-meta-cell"><span class="tt-meta-label">${t('teacher_name').replace(/:$/, '')}</span></span>
      <span class="tt-meta-cell"><span class="tt-meta-label">${t('teacher_class').replace(/:$/, '')}</span></span>
      <span class="tt-meta-cell"><span class="tt-meta-label">${t('teacher_date').replace(/:$/, '')}</span></span>
    </div>
    <p class="tt-instr">${t('teacher_instr_' + s.type)}${s.limitMode && s.limitMode !== 'none' && s.limitSec
      ? ` · ${t(s.limitMode === 'word' ? 'teacher_limit_print_word' : 'teacher_limit_print', dtDuration(s.limitSec))}`
      : ''}</p>
    ${body}
    <div class="tt-scorebar">
      <span class="tt-meta-cell"><span class="tt-meta-label">${t('teacher_score').replace(/:$/, '')}</span></span>
      <span class="tt-meta-cell"><span class="tt-meta-label">${t('teacher_grade').replace(/:$/, '')}</span></span>
      ${teacher.xmas ? `<span class="tt-xmas-corner">${xmasTreeSvg(s.color)}${xmasTreeSvg(s.color)}${xmasTreeSvg(s.color)}</span>` : ''}
    </div>
    <div class="tt-foot">${t('teacher_footer')}</div>
  </div>`;
}

function teacherKeyPage(variants, s, subs) {
  const blocks = variants.map(({ label, rows }) => {
    const total = rows.length;
    let card;
    if (s.type === 'choice') {
      const cols = [
        { key: 'num', label: '' },
        { key: 'inf', label: t('teacher_col_inf') },
        { key: 'ok', label: '✔' },
        { key: 'cs', label: t('teacher_col_cs') },
      ];
      card = teacherCard(cols, rows.map((r, i) => `
        <div class="tt-row">
          <span class="tt-cnum">${i + 1}.</span>
          <span class="tt-vinf"><span class="tt-emoji">${r.v.emoji}</span><b class="tt-vform">${r.v.inf}</b></span>
          <span class="tt-key-correct">${'abc'[r.correct]}) ${r.opts[r.correct]}</span>
          <span class="tt-vcs">${r.v.cs}</span>
        </div>`));
    } else {
      const cols = [
        { key: 'num', label: '' },
        { key: 'inf', label: t('teacher_col_inf') },
        { key: 'past', label: t('teacher_col_past') },
        { key: 'pp', label: t('teacher_col_pp') },
        { key: 'cs', label: t('teacher_col_cs') },
      ];
      card = teacherCard(cols, rows.map((r, i) => teacherRow(cols, r, i, total, s, true)));
    }
    return `${label ? `<h3 class="tt-key-variant">${t('teacher_variant', label)}</h3>` : ''}${card}`;
  }).join('');
  return `
  <div class="tt-page tt-key ${s.color ? 'tt-color' : 'tt-bw'}${teacher.xmas ? ' tt-xmas-page' : ''}">
    ${teacher.xmas ? xmasGarlandSvg(s.color) : ''}
    ${teacherDocHeader(s, 'teacher_key_title', null, subs)}
    <p class="tt-instr">${t('teacher_key_correct')}</p>
    ${blocks}
    <div class="tt-foot">${t('teacher_footer')}</div>
  </div>`;
}

function teacherGenerate() {
  const subs = teacherSelectedSubs();
  if (!subs.length) { toast(t('teacher_none_selected'), 'error'); return; }
  const s = teacherSettings();
  let pool = subs.flatMap((sub) => sub.verbs);
  if (teacher.xmas) pool = pool.filter(isXmasVerb);
  const labels = s.variants ? ['A', 'B'] : [null];
  const variants = labels.map((label) => ({ label, rows: teacherBuildVariant(pool, s) }));
  teacher.pages = {
    tests: variants.map((v) => teacherTestPage(v.rows, s, subs, v.label)),
    key: teacherKeyPage(variants, s, subs),
  };
  const result = $('#teacher-result');
  $('#teacher-preview').innerHTML = teacher.pages.tests.join('') + teacher.pages.key;
  result.hidden = false;
  result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  track('teacher_test_generated', { type: s.type, verbs: String(Math.min(s.count, pool.length)) });
}

// Stažení testu jako PDF (testy všech variant + klíč v jednom souboru).
// Každá .tt-page = jedna strana A4. Knihovny se načtou až po kliknutí.
function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) {
      const el = document.querySelector(`script[src="${src}"]`);
      if (el.dataset.loaded) return resolve();
      el.addEventListener('load', () => resolve());
      el.addEventListener('error', () => reject(new Error('load ' + src)));
      return;
    }
    const el = document.createElement('script');
    el.src = src;
    el.onload = () => { el.dataset.loaded = '1'; resolve(); };
    el.onerror = () => reject(new Error('load ' + src));
    document.head.appendChild(el);
  });
}

async function teacherDownloadPdf() {
  if (!teacher.pages) return;
  const btn = $('#teacher-pdf');
  const label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = t('teacher_pdf_busy'); }
  const box = document.createElement('div');
  box.className = 'tt-pdf-render';
  try {
    await Promise.all([
      loadScriptOnce('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js'),
      loadScriptOnce('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'),
    ]);
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    box.innerHTML = teacher.pages.tests.join('') + teacher.pages.key;
    document.body.appendChild(box);
    const pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    const pageW = 210, pageH = 297, margin = 10;
    const maxW = pageW - 2 * margin, maxH = pageH - 2 * margin;
    const pages = [...box.querySelectorAll('.tt-page')];
    for (let i = 0; i < pages.length; i++) {
      const canvas = await window.html2canvas(pages[i], { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
      let w = maxW, h = (canvas.height / canvas.width) * w;
      if (h > maxH) { h = maxH; w = (canvas.width / canvas.height) * h; }
      if (i > 0) pdf.addPage();
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', (pageW - w) / 2, margin, w, h);
    }
    pdf.save(t('teacher_pdf_filename') + '.pdf');
    track('teacher_pdf_downloaded', { pages: String(pages.length) });
  } catch (err) {
    console.error('teacher pdf', err);
    alert(t('teacher_pdf_error'));
  } finally {
    box.remove();
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}

function teacherPrint(kind) {
  if (!teacher.pages) return;
  $('#print-area').innerHTML = kind === 'key' ? teacher.pages.key : teacher.pages.tests.join('');
  document.body.classList.add('printing');
  window.print();
}

// ============================================================
// DIGITÁLNÍ TEST — sdílený odkaz (#/test/<kód>) + kód o odevzdání
//
// Celé zadání je zakódované v odkazu, nic se neukládá na server: každý, kdo
// odkaz otevře, dostane díky seedovanému generátoru přesně stejný test.
// Po dokončení dostane žák kód o odevzdání (jméno · skóre · pokus · kontrolní
// součet), který pošle učiteli; ten ho ověří v Teacher zone.
// ============================================================

// Deterministický RNG (mulberry32) — stejný seed = stejné otázky pro celou třídu.
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWith(arr, rnd) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Náhodnost kvízu: v zadaném testu jede přes seed, jinak Math.random.
function qRand() {
  return state.quiz.rng ? state.quiz.rng() : Math.random();
}

function allSubIdsInOrder() {
  const out = [];
  state.data.sections.forEach((sec) => sec.subsections.forEach((sub) => out.push(sub.id)));
  return out;
}

// Typy testu v odkazu. Pořadí je součástí formátu kódu — nové typy se přidávají
// jen na konec. Mapování z papírového Teacher zone: inf2→fill, cs3→cs3,
// missing→missing, choice→mc.
const DT_TYPES = ['mixed', 'mc', 'fill', 'cs3', 'missing'];
const DT_TYPE_FROM_PAPER = { inf2: 'fill', cs3: 'cs3', missing: 'missing', choice: 'mc' };
// Časový limit: režim + hodnota v sekundách. Do odkazu se ukládá index do
// příslušné tabulky (2 bity režim + 4 bity hodnota).
const DT_LIMIT_MODES = ['none', 'test', 'word'];
const DT_LIMIT_TEST = [30, 60, 120, 180, 300, 420, 600, 900, 1200, 1500, 1800];
const DT_LIMIT_WORD = [10, 15, 20, 25, 30, 40, 45, 60];
const DT_LIMIT_CUSTOM_MAX = 4095; // 12 bitů v kódu odkazu
function dtLimitTable(mode) {
  return mode === 'word' ? DT_LIMIT_WORD : DT_LIMIT_TEST;
}
// Kontrolní součet kódů je jen proti přepsání skóre "od stolu" — klíč je
// nutně v klientu, takže odhodlaného žáka nezastaví (viz docs).
const DT_SALT = 'ucseslovesa-dt-2026';

function dtHash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36).toUpperCase().padStart(4, '0').slice(-4);
}

// Zadání → krátký řetězec do odkazu. Bitové pole: skupiny | počet | typ | jméno | seed
function dtEncode(cfg) {
  const all = allSubIdsInOrder();
  // Bit nad skupinami = vánoční písemka. Starší verze appky ho při čtení
  // ignorují (berou jen bity skupin), takže odkaz neshodí, jen nefiltrují.
  let v = cfg.xmas ? 1n : 0n;
  for (let i = all.length - 1; i >= 0; i--) {
    v = (v << 1n) | (cfg.subIds.includes(all[i]) ? 1n : 0n);
  }
  v = (v << 7n) | BigInt(Math.max(1, Math.min(127, cfg.count)));
  v = (v << 3n) | BigInt(Math.max(0, DT_TYPES.indexOf(cfg.type)));
  v = (v << 1n) | BigInt(cfg.askName ? 1 : 0);
  v = (v << 1n) | BigInt(cfg.scoring === 'form' ? 1 : 0);
  const lMode = DT_LIMIT_MODES.indexOf(cfg.limitMode || 'none');
  v = (v << 2n) | BigInt(Math.max(0, lMode));
  // Délka limitu je index do tabulky (4 bity). Vlastní délka, která v tabulce
  // není, dostane index 15 a sekundy jdou do 12 bitů před ním. Starší odkazy
  // index 15 nikdy nepoužily (tabulky jsou kratší), takže se čtou beze změny.
  const lIdx = dtLimitTable(cfg.limitMode).indexOf(cfg.limitSec || 0);
  if (lMode > 0 && lIdx < 0 && cfg.limitSec > 0) {
    v = (v << 12n) | BigInt(Math.min(DT_LIMIT_CUSTOM_MAX, Math.round(cfg.limitSec)));
    v = (v << 4n) | 15n;
  } else {
    v = (v << 4n) | BigInt(Math.max(0, lIdx));
  }
  v = (v << 16n) | BigInt(cfg.seed & 0xffff);
  const payload = v.toString(36);
  // Dvouznakový kontrolní součet: bez něj by se náhodný/překlepnutý odkaz
  // dekódoval na "nějaké" zadání a žák by dostal test, který nikdo nezadal.
  return payload + dtCheck(payload);
}

function dtCheck(payload) {
  return dtHash(payload + DT_SALT).slice(0, 2).toLowerCase();
}

function dtDecode(code) {
  try {
    if (!/^[0-9a-z]{4,40}$/i.test(code)) return null;
    const payload = code.slice(0, -2).toLowerCase();
    if (dtCheck(payload) !== code.slice(-2).toLowerCase()) return null;
    let v = 0n;
    for (const ch of payload) {
      const d = BigInt(parseInt(ch, 36));
      if (Number.isNaN(Number(d))) return null;
      v = v * 36n + d;
    }
    const seed = Number(v & 0xffffn); v >>= 16n;
    const limitIdx = Number(v & 15n); v >>= 4n;
    let customSec = 0;
    if (limitIdx === 15) { customSec = Number(v & 4095n); v >>= 12n; }
    const limitMode = DT_LIMIT_MODES[Number(v & 3n)] || 'none'; v >>= 2n;
    const limitSec = limitMode === 'none' ? 0
      : limitIdx === 15 ? customSec : (dtLimitTable(limitMode)[limitIdx] || 0);
    const scoring = Number(v & 1n) === 1 ? 'form' : 'verb'; v >>= 1n;
    const askName = Number(v & 1n) === 1; v >>= 1n;
    const type = DT_TYPES[Number(v & 7n)] || 'mixed'; v >>= 3n;
    const count = Number(v & 127n); v >>= 7n;
    const all = allSubIdsInOrder();
    const subIds = all.filter((_, i) => ((v >> BigInt(i)) & 1n) === 1n);
    const xmas = ((v >> BigInt(all.length)) & 1n) === 1n;
    if (!subIds.length || !count) return null;
    return { subIds, count, type, askName, scoring, limitMode, limitSec, seed, xmas };
  } catch (_) { return null; }
}

// Slovesa testu — vždy ve stejném pořadí pro daný odkaz.
function dtBuildPool(cfg) {
  const sel = new Set(cfg.subIds);
  let all = flattenVerbs(state.data, sel);
  if (cfg.xmas) all = all.filter(isXmasVerb);
  const rnd = mulberry32(cfg.seed);
  return shuffleWith(all, rnd).slice(0, Math.min(cfg.count, all.length));
}

// --- Kód o odevzdání ---
function dtMakeCode({ testCode, name, verified, score, total, attempt, wrong, timedOut }) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ');
  // Chybné odpovědi: "!3=speaked,7=writed|writen" (číslo otázky = pořadí v testu).
  // Správné se nepřenášejí — učitel je zná z klíče, kód tak zůstane krátký.
  const wrongStr = dtWrongToString(wrong);
  const base = [testCode, clean.toLowerCase(), verified ? '1' : '0', score, total, attempt, wrongStr, timedOut ? 'T' : ''].join('|');
  const sum = dtHash(base + DT_SALT);
  const who = clean ? `${clean}${verified ? ' ✓' : ''} · ` : '';
  const wrongPart = wrongStr ? `!${wrongStr} · ` : '';
  // Slovo "pokus" jde z TEXTS — kontrolní součet se počítá jen z `base`, takže
  // jazyk kódu jeho platnost neovlivní (učitel ověří i kód z jiné mutace).
  return `${who}${score}/${total}${timedOut ? '⏱' : ''} · ${t('dt_code_attempt', attempt)} · ${wrongPart}${sum}`;
}

// [{i, typed:[]}] → "3=speaked,7=writed|writen". Oddělovače z odpovědí vyházíme,
// aby nerozbily formát (žák může napsat cokoli).
function dtWrongToString(wrong) {
  if (!Array.isArray(wrong) || !wrong.length) return '';
  return wrong.map((w) => {
    // Prázdné pole = otázka, ke které se žák nedostal (vypršel čas)
    const vals = (w.typed || []).length
      ? (w.typed).map((x) => String(x).replace(/[,|=!·]/g, '').trim() || '—').join('|')
      : '—';
    return `${w.i}=${vals}`;
  }).join(',');
}

function dtWrongFromString(s) {
  if (!s) return [];
  return s.split(',').map((chunk) => {
    const m = /^(\d+)=(.*)$/.exec(chunk.trim());
    if (!m) return null;
    return { i: Number(m[1]), typed: m[2].split('|') };
  }).filter(Boolean);
}

// Rozebere řádek zpět. Jméno může obsahovat cokoli — bereme ho jako zbytek
// před posledními třemi částmi.
function dtParseCode(line) {
  let parts = String(line).split('·').map((s) => s.trim()).filter(Boolean);
  if (parts.length < 3) return null;
  // Volitelná sekce s chybami: část začínající "!" (může chybět u plného počtu)
  let wrongStr = '';
  const wIdx = parts.findIndex((p) => p.startsWith('!'));
  if (wIdx !== -1) {
    wrongStr = parts[wIdx].slice(1);
    parts = parts.filter((_, i) => i !== wIdx);
  }
  const sum = parts[parts.length - 1];
  // Číslo pokusu bereme odkudkoli z té části — formulace se liší podle jazyka
  // („1. pokus“, „1. próba“, …), číslo je jediné, co je společné.
  const attemptM = /(\d+)/.exec(parts[parts.length - 2]);
  const scoreM = /^(\d+)\s*\/\s*(\d+)\s*(⏱)?$/.exec(parts[parts.length - 3]);
  if (!attemptM || !scoreM) return null;
  const nameRaw = parts.slice(0, parts.length - 3).join(' · ');
  const verified = /✓\s*$/.test(nameRaw);
  const name = nameRaw.replace(/✓\s*$/, '').trim();
  return {
    name, verified, sum, wrongStr, wrong: dtWrongFromString(wrongStr),
    timedOut: !!scoreM[3],
    score: Number(scoreM[1]), total: Number(scoreM[2]), attempt: Number(attemptM[1]),
  };
}

function dtVerifyCode(line, testCode) {
  const p = dtParseCode(line);
  if (!p) return null;
  const expected = dtMakeCode({ ...p, testCode });
  return { ...p, valid: dtParseCode(expected)?.sum === p.sum };
}

// Kód putuje přes Teams, Classroom, mail i papírek — cestou se z mezer stanou
// nezlomitelné, z oddělovače „·“ jiná odrážka a leckde přibude zero-width znak.
// Bez téhle normalizace by se takový kód nerozebral a učiteli by se ukázal jako
// neplatný, přestože žák nic neupravil.
function dtNormalizeCodeLine(s) {
  return String(s)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/[\u2022\u2219\u2027\u30FB]/g, '\u00B7')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

// Jméno i vyplněné tvary píše žák a do tabulky učitele jdou přes innerHTML.
function dtEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
  ));
}

// Do políčka pro test smí učitel vložit i celý odkaz — kód si z něj vezmeme sami.
function dtTestCodeFrom(input) {
  const s = String(input || '').trim();
  const m = /#\/test\/([0-9a-z]+)/i.exec(s);
  return (m ? m[1] : s).toLowerCase();
}

// Testy vytvořené na tomhle zařízení (nejnovější první). Učitel typicky zadá
// víc testů a kódy sbírá později — ověřit se proto musí proti všem, ne jen
// proti tomu poslednímu, jinak starší kódy hlásí „nesedí“.
function dtKnownTests() {
  try {
    const arr = JSON.parse(localStorage.getItem('dtTests') || '[]');
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
  } catch (_) { return []; }
}

function dtRememberTest(code) {
  try {
    const list = [code, ...dtKnownTests().filter((c) => c !== code)].slice(0, 40);
    localStorage.setItem('dtTests', JSON.stringify(list));
  } catch (_) {}
}

// Zalomený kód (mail, chat) přijde jako víc řádků. Řádek, který se sám o sobě
// nerozebere, proto zkusíme přilepit k dalšímu, než ho prohlásíme za neplatný.
function dtSplitCodeLines(raw) {
  const lines = String(raw).split('\n').map(dtNormalizeCodeLine).filter(Boolean);
  const out = [];
  let buf = '';
  for (const line of lines) {
    const candidate = buf ? `${buf} ${line}` : line;
    if (dtParseCode(candidate)) { out.push(candidate); buf = ''; }
    else if (dtParseCode(line)) { if (buf) out.push(buf); out.push(line); buf = ''; }
    else buf = candidate;
  }
  if (buf) out.push(buf);
  return out;
}

// --- Žákovská strana ---

// Kolikátý pokus to na tomhle zařízení je. Smazat úložiště jde, ale běžný
// žák to neudělá — učitel tak aspoň vidí opakované pokusy.
function dtAttemptsDone(testCode) {
  try {
    const map = JSON.parse(localStorage.getItem('dtAttempts') || '{}');
    return Number(map[testCode]) || 0;
  } catch (_) { return 0; }
}

function dtBumpAttempt(testCode) {
  const n = dtAttemptsDone(testCode) + 1;
  try {
    const map = JSON.parse(localStorage.getItem('dtAttempts') || '{}');
    map[testCode] = n;
    localStorage.setItem('dtAttempts', JSON.stringify(map));
  } catch (_) {}
  return n;
}

// Otevření odkazu #/test/<kód>
function dtOpen(code) {
  const cfg = dtDecode(code);
  if (!cfg) { toast(t('dt_bad_link'), 'error', 6000); setView('lesson'); return; }
  state.quiz.test = { ...cfg, code };
  setView('quiz');
  dtStopCountdown();
  $('.quiz-setup').classList.add('hidden');
  $('.quiz-play').classList.add('hidden');
  $('.quiz-done').classList.add('hidden');
  const intro = $('#dt-intro');
  intro.classList.remove('hidden');
  const introTitle = intro.querySelector('h2');
  const introIcon = intro.querySelector('.dt-intro-icon');
  if (introTitle && !introTitle.dataset.def) introTitle.dataset.def = introTitle.textContent;
  if (introIcon && !introIcon.dataset.def) introIcon.dataset.def = introIcon.textContent;
  if (introTitle) introTitle.textContent = cfg.xmas ? t('dt_xmas_title') : introTitle.dataset.def;
  if (introIcon) introIcon.textContent = cfg.xmas ? '🎅' : introIcon.dataset.def;
  dtSetXmas(!!cfg.xmas);
  const pool = dtBuildPool(cfg);
  $('#dt-intro-sub').textContent = t('dt_intro_sub', pool.length);
  const nameRow = $('#dt-name-row');
  nameRow.classList.toggle('hidden', !cfg.askName);
  if (cfg.askName) {
    const user = cloud.getCurrentUser();
    const input = $('#dt-name');
    if (user && user.displayName && !input.value) {
      input.value = user.displayName;
      input.dataset.fromAccount = user.displayName;
    }
    $('#dt-name-hint').classList.toggle('hidden', !input.dataset.fromAccount);
  }
  // Kolikátý pokus se právě chystá (dokončené + 1)
  const limitNote = $('#dt-limit-note');
  if (limitNote) {
    const on = cfg.limitMode && cfg.limitMode !== 'none' && cfg.limitSec;
    limitNote.textContent = on
      ? t(cfg.limitMode === 'word' ? 'dt_limit_note_word' : 'dt_limit_note_test', dtDuration(cfg.limitSec))
      : '';
    limitNote.classList.toggle('hidden', !on);
  }
  const nextAttempt = dtAttemptsDone(code) + 1;
  $('#dt-attempt-note').textContent = nextAttempt > 1 ? t('dt_attempt_note', nextAttempt) : '';
  track('dt_test_opened', { verbs: String(pool.length) });
}

// Vánoční online test: Santa na úvodní kartě, řetěz, HO HO HO při startu
// a rozloučení na konci. Třída body.dt-xmas řídí vzhled ve styles.css.
function dtSetXmas(on) {
  document.body.classList.toggle('dt-xmas', on);
  const card = $('#dt-intro .dt-intro-card');
  if (!card) return;
  card.querySelector('.dt-xmas-garland')?.remove();
  card.querySelector('.dt-santa-bubble')?.remove();
  if (!on) return;
  const g = document.createElement('div');
  g.className = 'dt-xmas-garland';
  g.setAttribute('aria-hidden', 'true');
  g.innerHTML = xmasGarlandSvg(true);
  card.prepend(g);
  const b = document.createElement('p');
  b.className = 'dt-santa-bubble';
  b.innerHTML = `<strong>Ho ho ho!</strong> ${t('dt_xmas_hello')}`;
  card.querySelector('.dt-intro-icon')?.after(b);
}

function dtStartTest() {
  const cfg = state.quiz.test;
  if (!cfg) return;
  if (cfg.askName && !$('#dt-name').value.trim()) {
    toast(t('dt_name_missing'), 'error');
    $('#dt-name').focus();
    return;
  }
  $('#dt-intro').classList.add('hidden');
  dtCountdown(dtBeginTest);
}

// 5 → 1, pak přání štěstí a teprve potom první otázka. Žák tak neztratí první
// sekundy testu na to, aby se zorientoval (a u limitu na slovo ani bod).
function dtCountdown(done) {
  const box = $('#dt-countdown');
  const num = $('#dt-countdown-num');
  const msg = $('#dt-countdown-msg');
  const xmas = !!state.quiz.test?.xmas;
  box.classList.remove('hidden');
  box.classList.remove('is-santa');
  msg.textContent = t(xmas ? 'dt_xmas_ready' : 'dt_countdown_ready');
  let left = 5;
  const step = () => {
    if (left > 0) {
      num.textContent = left;
      // Restart animace: bez reflow by se u stejné třídy znovu nepřehrála.
      num.style.animation = 'none'; void num.offsetWidth; num.style.animation = '';
      left -= 1;
      state.quiz.countdownId = setTimeout(step, 1000);
      return;
    }
    num.textContent = xmas ? '🎅' : '🍀';
    msg.innerHTML = xmas ? `<span class="dt-hohoho">HO HO HO!</span> ${t('dt_xmas_go')}` : t('dt_countdown_go');
    box.classList.toggle('is-santa', xmas);
    num.style.animation = 'none'; void num.offsetWidth; num.style.animation = '';
    state.quiz.countdownId = setTimeout(() => {
      state.quiz.countdownId = null;
      box.classList.add('hidden');
      box.classList.remove('is-santa');
      done();
    }, xmas ? 2200 : 1200);
  };
  step();
}

function dtStopCountdown() {
  if (state.quiz.countdownId) { clearTimeout(state.quiz.countdownId); state.quiz.countdownId = null; }
  $('#dt-countdown')?.classList.add('hidden');
}

function dtBeginTest() {
  const cfg = state.quiz.test;
  if (!cfg) return;
  const pool = dtBuildPool(cfg);
  state.quiz.pool = pool;
  state.quiz.idx = 0;
  state.quiz.score = 0;
  state.quiz.maxScore = 0;
  state.quiz.scoring = cfg.scoring || 'verb';
  state.quiz.total = pool.length;
  state.quiz.type = cfg.type;
  state.quiz.review = [];
  state.quiz.attempt = dtBumpAttempt(cfg.code);
  $('#quiz-total').textContent = pool.length;
  $('#dt-intro').classList.add('hidden');
  $('.quiz-done').classList.add('hidden');
  $('.quiz-play').classList.remove('hidden');
  state.quiz.timedOut = false;
  quizRender();
  if (cfg.limitMode === 'test') dtStartTimer(cfg.limitSec, dtTimeUp);
}

// --- Časový limit ---

// „45 sekund“ / „5 minut“ — celé minuty se ukazují v minutách.
function dtDuration(sec) {
  if (sec < 60) return t('dt_secs', sec);
  const m = Math.floor(sec / 60), r = sec % 60;
  return r ? `${t('dt_mins', m)} ${t('dt_secs', r)}` : t('dt_mins', m);
}

function dtStopTimer() {
  if (state.quiz.timerId) { clearInterval(state.quiz.timerId); state.quiz.timerId = null; }
  $('#quiz-timer')?.classList.add('hidden');
}

// Odpočet: `seconds` sekund, po vypršení se zavolá `onExpire`. Používá se pro
// limit celého testu (jednou při startu) i pro limit na slovo (u každé otázky).
function dtStartTimer(seconds, onExpire) {
  dtStopTimer();
  const box = $('#quiz-timer');
  if (!seconds || !box) return;
  state.quiz.deadline = Date.now() + seconds * 1000;
  box.classList.remove('hidden');
  // U krátkých limitů (na slovo) varuj v poslední třetině, u testu poslední minutu.
  const urgentAt = Math.min(60000, Math.max(5000, seconds * 1000 / 3));
  const tick = () => {
    const left = Math.max(0, state.quiz.deadline - Date.now());
    const s = Math.ceil(left / 1000);
    $('#quiz-timer-val').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    box.classList.toggle('is-urgent', left <= urgentAt);
    if (left <= 0) { dtStopTimer(); onExpire(); }
  };
  tick();
  state.quiz.timerId = setInterval(tick, 1000);
}

// Vypršel čas na jedno slovo → odešle se to, co má žák napsané, a pokračuje se
// další otázkou (zpětnou vazbu si žák pořád prohlédne, odpověď už nezmění).
function dtWordTimeUp() {
  const fn = state.quiz.onExpireQuestion;
  state.quiz.onExpireQuestion = null;
  if (typeof fn === 'function') fn();
}

// Vypršel čas → test se odevzdá tak, jak je. Otázky, na které žák nedošel,
// se musí započítat do maxima, jinak by "3 z 10 stihnutých" vyšlo jako 100 %.
function dtTimeUp() {
  dtStopTimer();
  state.quiz.timedOut = true;
  const answered = state.quiz.review.length;
  const remaining = state.quiz.pool.length - answered;
  if (remaining > 0) {
    const perQuestion = state.quiz.scoring === 'form'
      ? (state.quiz.type === 'cs3' ? 3 : state.quiz.type === 'missing' || state.quiz.type === 'mc' ? 1 : 2)
      : 1;
    state.quiz.maxScore = (state.quiz.maxScore || 0) + remaining * perQuestion;
    for (let i = answered; i < state.quiz.pool.length; i++) {
      const v = state.quiz.pool[i];
      state.quiz.review.push({ ok: false, q: v.inf, a: '', verb: v, typed: [], skipped: true });
    }
  }
  toast(t('dt_time_up'), 'error', 5000);
  quizFinish();
}

// Po dokončení: v zadaném testu připoj kód o odevzdání.
function dtRenderResult() {
  const box = $('#dt-result');
  if (!box) return;
  const cfg = state.quiz.test;
  if (!cfg) { box.classList.add('hidden'); return; }
  const input = $('#dt-name');
  const typed = cfg.askName ? input.value.trim() : '';
  const verified = !!(cfg.askName && input.dataset.fromAccount
    && input.dataset.fromAccount.trim() === typed);
  // Co žák vyplnil špatně — jen tyhle odpovědi jdou do kódu (viz dtMakeCode)
  const wrong = state.quiz.review
    .map((r, i) => (r.ok ? null : { i: i + 1, typed: r.typed || [] }))
    .filter(Boolean);
  const code = dtMakeCode({
    testCode: cfg.code,
    name: typed,
    verified,
    score: state.quiz.score,
    total: state.quiz.maxScore || state.quiz.total,
    attempt: state.quiz.attempt || 1,
    wrong,
    timedOut: !!state.quiz.timedOut,
  });
  $('#dt-code').textContent = code;
  box.classList.remove('hidden');
  $('#dt-xmas-bye')?.remove();
  if (cfg.xmas) {
    const bye = document.createElement('div');
    bye.id = 'dt-xmas-bye';
    bye.className = 'dt-xmas-bye';
    bye.innerHTML = `<span class="dt-xmas-bye-santa" aria-hidden="true">🎅</span>
      <p><strong>Ho ho ho!</strong> ${t('dt_xmas_bye')}</p>`;
    box.parentNode.insertBefore(bye, box);
  }
  $('#dt-copy-code').onclick = () => {
    navigator.clipboard.writeText(code)
      .then(() => toast(t('dt_code_copied'), 'success'))
      .catch(() => toast(t('dt_copy_fail'), 'error'));
  };
  track('dt_test_finished', { score: `${state.quiz.score}/${state.quiz.total}` });
}

// --- Učitelská strana ---

function dtCreateLink() {
  const subs = teacherSelectedSubs();
  if (!subs.length) { toast(t('teacher_none_selected'), 'error'); return; }
  // Premium brána: odkaz mimo skupiny zdarma smí vytvořit jen předplatitel.
  // Vytvořený odkaz pak funguje každému žákovi v plném rozsahu.
  // Vánoční písemka je dárek pro všechny učitele — brána se na ni nevztahuje.
  if (!teacher.xmas && !state.premium && subs.some((s) => !isFreeSub(s.id))) {
    toast(t('dt_premium_blocked'), 'error', 6000);
    showPaywall();
    return;
  }
  const s = teacherSettings();
  const cfg = {
    subIds: subs.map((x) => x.id),
    count: Math.min(s.count, teacher.xmas ? XMAS_VERBS.length : subs.reduce((n, x) => n + x.verbs.length, 0)),
    xmas: teacher.xmas,
    // Digitální test respektuje typ zvolený výše pro papír.
    type: DT_TYPE_FROM_PAPER[s.type] || 'mixed',
    askName: $('#dt-ask-name').checked,
    scoring: s.scoring,
    limitMode: s.limitMode,
    limitSec: s.limitSec,
    seed: Math.floor(Math.random() * 0xffff),
  };
  const code = dtEncode(cfg);
  teacher.testCode = code;
  try { localStorage.setItem('dtLastTest', code); } catch (_) {}
  dtRememberTest(code);
  const url = `${location.origin}${location.pathname}#/test/${code}`;
  $('#dt-link-box').classList.remove('hidden');
  $('#dt-link').value = url;
  $('#dt-verify-test').value = code;
  track('dt_link_created', { verbs: String(cfg.count) });
}

function dtCopyLink() {
  const url = $('#dt-link').value;
  navigator.clipboard.writeText(url)
    .then(() => toast(t('dt_copied'), 'success'))
    .catch(() => toast(t('dt_copy_fail'), 'error'));
}

function dtRunVerify() {
  const field = $('#dt-verify-test');
  const testCode = dtTestCodeFrom(field.value);
  if (testCode && testCode !== field.value) field.value = testCode; // vložený odkaz → kód
  const raw = $('#dt-verify-input').value.trim();
  const out = $('#dt-verify-out');
  // Ověřujeme proti všem testům z tohohle zařízení, ne jen proti tomu v poli —
  // učitel zadá víc testů a kódy sbírá později.
  const candidates = [...new Set([testCode, ...dtKnownTests()].filter(Boolean))];
  if (!candidates.length) { toast(t('dt_verify_no_test'), 'error'); return; }
  if (!raw) { toast(t('dt_verify_empty'), 'error'); return; }
  const rows = dtSplitCodeLines(raw);
  let ok = 0;
  // Zadání testu je deterministické (seed v kódu testu), takže ze samotného
  // kódu poskládáme tu samou sadu slov a víme, které sloveso bylo otázka č. N.
  // Bez toho učitel u nevyplněné odpovědi vidí jen číslo.
  const pools = new Map();
  const poolFor = (code) => {
    if (!pools.has(code)) {
      const cfg = dtDecode(code);
      pools.set(code, cfg ? dtBuildPool(cfg) : null);
    }
    return pools.get(code);
  };
  const body = rows.map((line) => {
    let r = null;
    let matched = null;
    for (const c of candidates) {
      const res = dtVerifyCode(line, c);
      if (!res) break;          // řádek se nerozebral — jiný test to nespraví
      if (!r) { r = res; matched = c; }
      if (res.valid) { r = res; matched = c; break; }
    }
    if (!r) {
      return `<tr class="dt-row-bad"><td colspan="4">${dtEsc(line)}</td><td title="${t('dt_verify_bad_hint')}">${t('dt_verify_bad')}</td></tr>`;
    }
    if (r.valid) ok++;
    const pool = r.valid ? poolFor(matched) : null;
    const wrongCells = (r.wrong || []).length
      ? r.wrong.map((w) => {
        const v = pool && pool[w.i - 1];
        const verbPart = `<span class="dt-wrong-verb"><b>${w.i}.</b>${v
          ? ` ${dtEsc(v.cs)} → ${dtEsc(v.inf)} – ${dtEsc(pickForm(v, 'past', state.dialect))} – ${dtEsc(pickForm(v, 'pp', state.dialect))}`
          : ''}</span>`;
        // Samé pomlčky = žák nevyplnil nic; „—/—/—“ by vypadalo jako odpověď.
        const filled = w.typed.filter((x) => x && x !== '—' && String(x).trim());
        const typedPart = filled.length
          ? `<span class="dt-wrong-typed">${dtEsc(w.typed.join(' / '))}</span>`
          : `<span class="dt-wrong-blank">${t('dt_verify_blank')}</span>`;
        return `<span class="dt-wrong-item">${verbPart}${typedPart}</span>`;
      }).join('')
      : `<span class="dt-all-ok">${t('dt_verify_no_mistakes')}</span>`;
    return `<tr class="${r.valid ? '' : 'dt-row-bad'}">
      <td>${dtEsc(r.name) || '—'}${r.verified ? ` <span class="dt-verified" title="${t('dt_verify_verified')}">✓</span>` : ''}</td>
      <td>${r.score}/${r.total}${r.timedOut ? ` <span class="dt-timeout" title="${t('dt_verify_timeout')}">⏱</span>` : ''}</td>
      <td>${r.attempt}.</td>
      <td class="dt-wrong-cell">${wrongCells}</td>
      <td${r.valid ? '' : ` title="${t('dt_verify_bad_hint')}"`}>${r.valid ? t('dt_verify_ok') : t('dt_verify_bad')}</td>
    </tr>`;
  }).join('');
  out.innerHTML = `
    <p class="dt-verify-summary">${t('dt_verify_summary', ok, rows.length)}</p>
    <table class="dt-verify-table">
      <thead><tr>
        <th>${t('dt_verify_col_name')}</th><th>${t('dt_verify_col_score')}</th>
        <th>${t('dt_verify_col_attempt')}</th><th>${t('dt_verify_col_wrong')}</th><th>${t('dt_verify_col_state')}</th>
      </tr></thead>
      <tbody>${body}</tbody>
    </table>`;
  out.classList.remove('hidden');
}

// ============================================================
// Init
// ============================================================

async function init() {
  applyTheme();
  applyPremiumUI();
  state.data = await fetch('data/verbs.json').then((r) => r.json());
  localizeData(state.data); // jazyková mutace může přepsat překlady/patterny

  $('#verb-count').textContent = flattenVerbs(state.data).length;

  renderLessonPicker();
  renderBrowse();
  renderFlashcards();
  renderAutoSetup();
  renderTeacherSetup();
  renderSectionChips($('#quiz-filter'), state.quiz.selectedSections);
  renderXmasSnow();
  renderXmasSettings();
  renderStatsStrip();
  // Backfill: if a user upgrades to this build with an already-running streak,
  // mark every milestone they passed as pending so they can claim retroactively.
  checkStreakMilestones();
  updateStreakRewardBadge();
  // Připomínka cílovky po delší pauze — s odstupem, ať nepřebije jiná okna
  // (volba stylu, odměna za streak), která se při startu otevírají.
  setTimeout(() => {
    if (state.currentView === 'lesson' && !state.lesson) maybeShowGuide() || maybeShowSlabaRemind();
  }, 1800);
  renderGuideFab();

  // Cloud sync wiring
  cloud.setListeners({
    onUser: (user) => {
      const wasSignedIn = !!state.user;
      state.user = user || null;
      // Nový účet → jeho data z cloudu ještě nemáme (viz waitForCloudMerge).
      if (!user || user.uid !== state.cloudMergedUid) state.cloudMergedUid = null;
      updateCloudUI(user);
      // Sign-out: revoke server-authoritative entitlements locally.
      // Progress / studyDays / streakRewards stay so the user doesn't lose
      // learning state by signing out and back in, but premium is gated on
      // the Stripe webhook → Firestore link, so it must drop immediately.
      if (wasSignedIn && !user) {
        state.premium = false;
        localStorage.setItem('premium', 'false');
        applyPremiumUI();
        updatePortalBtn();
        renderLessonPicker();
        renderBrowse();
        renderFlashcards();
      }
      // First-time signed-in user → ask preferred tone
      if (user && localStorage.getItem('styleAsked') !== 'true') {
        // Slight delay so it doesn't fight the sign-in popup teardown
        setTimeout(() => openToneModal(), 350);
      }
    },
    onSync: (status) => updateSyncStatus(status),
  });
  document.addEventListener('cloud-merged', () => {
    state.cloudMergedUid = cloud.getCurrentUser()?.uid || null;
    state.progress = JSON.parse(localStorage.getItem('progress') || '{}');
    const hadPremium = state.premium;
    state.premium = isPremiumActive();
    // Účet má Premium a nabídka plateb je otevřená (typicky hned po přihlášení
    // v paywallu) → zavřít, ať si nikdo nekoupí předplatné podruhé.
    if (state.premium && !hadPremium && !$('#paywall')?.classList.contains('hidden')) alreadyPremiumNotice();
    state.streakRewards = loadStreakRewards();
    updateStreakRewardBadge();
    applyPremiumUI();
    updatePortalBtn();
    // Resume card visibility depends on cloud-synced activeLesson — re-render below picks it up.
    // Reflect cloud-synced style preference in menu toggle + texts
    const syncedStyle = localStorage.getItem('style');
    if (syncedStyle === 'pro' || syncedStyle === 'student' || syncedStyle === 'hantec') {
      state.style = syncedStyle;
      $$('.menu-style-btn').forEach((b) => b.classList.toggle('active', b.dataset.style === state.style));
      applyStyleTexts();
    }
    renderLessonPicker();
    renderStatsStrip();
    renderBrowse();
    renderFlashcards();
  });
  $('#settings-portal')?.addEventListener('click', openCustomerPortal);
  $('#google-btn')?.addEventListener('click', () => {
    if (cloud.getCurrentUser()) {
      if (confirm(t('signout_confirm'))) cloud.signOutNow();
    } else {
      if (handleLoginInWebview('header_btn')) return;
      cloud.signIn().catch((e) => toast(t('login_failed') + (e?.message || e), 'error'));
    }
  });
  $('#cloud-btn').addEventListener('click', () => {
    if (cloud.getCurrentUser()) {
      if (confirm(t('signout_confirm'))) cloud.signOutNow();
    } else {
      if (handleLoginInWebview('menu_cloud')) return;
      cloud.signIn();
    }
  });

  // Menu
  $('#menu-btn').addEventListener('click', toggleMenu);
  $('#practice-menu-btn')?.addEventListener('click', toggleMenu);
  document.addEventListener('click', (e) => {
    // Treat the menu trigger(s) and the dropdown itself as "inside" — the
    // dropdown may be reparented to <body> while practicing on mobile.
    if (!e.target.closest('.menu-wrap') &&
        !e.target.closest('#menu-dropdown') &&
        !e.target.closest('#practice-menu-btn')) {
      $('#menu-dropdown').classList.remove('open');
      $('#menu-btn').setAttribute('aria-expanded', 'false');
      $('#practice-menu-btn')?.setAttribute('aria-expanded', 'false');
    }
  });
  // Keep the floating ☰ / header-menu chrome in sync with practice state and
  // viewport size (handles rotation / resize across the mobile breakpoint).
  new MutationObserver(syncPracticeChrome)
    .observe(document.body, { attributes: true, attributeFilter: ['class'] });
  _mqMobile.addEventListener('change', syncPracticeChrome);
  syncPracticeChrome();
  // Only menu items with a data-view attribute should route to setView() —
  // other .menu-item buttons (theme toggle, sound toggle, cloud sign-in,
  // billing portal) handle their own action and would crash setView(undefined).
  $$('.menu-item[data-view]').forEach((b) => b.addEventListener('click', () => {
    // If audio session running, stop it before switching views
    if (autoSession && b.dataset.view !== 'auto') autoStop();
    // Premium gate: Car mode is Premium-only
    if (b.dataset.view === 'auto' && !state.premium) {
      showPaywall();
      return;
    }
    setView(b.dataset.view);
    if (b.dataset.view === 'auto') renderAutoSetup();
  }));
  $('#auto-start')?.addEventListener('click', autoStart);
  $('#auto-stop')?.addEventListener('click', autoStopOrExit);
  $('#auto-play')?.addEventListener('click', autoResume);
  $('#auto-shuffle')?.addEventListener('click', autoShuffleRemaining);
  // Style toggle (Pracující / Student)
  const reflectStyleBtns = () => {
    $$('.menu-style-btn').forEach((b) => b.classList.toggle('active', b.dataset.style === state.style));
  };
  reflectStyleBtns();
  applyStyleTexts();
  $$('.menu-style-btn').forEach((b) => b.addEventListener('click', () => {
    state.style = b.dataset.style;
    localStorage.setItem('style', state.style);
    localStorage.setItem('styleAsked', 'true');
    reflectStyleBtns();
    applyStyleTexts();
    try { cloud.pushSoon && cloud.pushSoon(); } catch (_) {}
  }));
  // Logo → return to home (lesson picker)
  $('#logo-home')?.addEventListener('click', () => {
    // Stop a running audio session if any
    if (autoSession) autoStop();
    // Whenever any lesson screen is showing (active flow OR results), tear it
    // down via exitLesson() so the picker re-appears and refreshes its stats.
    const resultsVisible = !$('.lesson-results').classList.contains('hidden');
    const activeVisible = !$('.lesson-active').classList.contains('hidden');
    if (state.lesson || resultsVisible || activeVisible) {
      exitLesson();
    }
    setView('lesson');
  });

  // Theme & dialect
  $('#theme-toggle').addEventListener('click', toggleTheme);
  $('#theme-toggle-menu')?.addEventListener('click', toggleTheme);
  $('#sound-toggle-menu')?.addEventListener('click', toggleSoundEffects);
  applySoundEffectsUI();
  function applyDialectUI() {
    const sel = $('#dialect-select');
    if (sel) sel.value = state.dialect;
    const icon = $('#dialect-toggle-menu-icon');
    const label = $('#dialect-toggle-menu-label');
    if (state.dialect === 'AmE') {
      if (icon) icon.textContent = '🇺🇸';
      if (label) label.textContent = t('dialect_ame');
    } else {
      if (icon) icon.textContent = '🇬🇧';
      if (label) label.textContent = t('dialect_bre');
    }
  }
  function setDialect(value) {
    state.dialect = value === 'AmE' ? 'AmE' : 'BrE';
    localStorage.setItem('dialect', state.dialect);
    applyDialectUI();
    renderBrowse(); renderFlashcards(); renderLessonPicker();
  }
  applyDialectUI();
  $('#dialect-select').addEventListener('change', (e) => setDialect(e.target.value));
  $('#dialect-toggle-menu')?.addEventListener('click', () => {
    setDialect(state.dialect === 'AmE' ? 'BrE' : 'AmE');
  });
  $('#srm-close')?.addEventListener('click', closeStreakRewardModal);
  $('#streak-reward-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'streak-reward-modal') closeStreakRewardModal();
  });
  // Streak info modal — pill is re-rendered, so use delegation on document.
  document.addEventListener('click', (e) => {
    const pill = e.target.closest && e.target.closest('#streak-info-open');
    if (pill) openStreakInfoModal();
  });
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && document.activeElement?.id === 'streak-info-open') {
      e.preventDefault();
      openStreakInfoModal();
    }
  });
  // Mastery / groups pill — klik ukáže popis, o co jde (toast).
  function showStatInfo(id) {
    const s = computeMacroStats();
    if (id === 'mastery-info-open') toast(t('stat_verbs_info', s.mastered, s.total, s.inProgress), 'info', 5000);
    else if (id === 'groups-info-open') toast(t('stat_groups_info', s.masteredGroups, s.totalGroups), 'info', 5000);
  }
  document.addEventListener('click', (e) => {
    const pill = e.target.closest && e.target.closest('#mastery-info-open, #groups-info-open');
    if (pill) showStatInfo(pill.id);
  });
  document.addEventListener('keydown', (e) => {
    const id = document.activeElement?.id;
    if ((e.key === 'Enter' || e.key === ' ') && (id === 'mastery-info-open' || id === 'groups-info-open')) {
      e.preventDefault();
      showStatInfo(id);
    }
  });
  $('#sim-close')?.addEventListener('click', closeStreakInfoModal);
  $('#streak-info-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'streak-info-modal') closeStreakInfoModal();
  });
  $('#streak-reward-btn')?.addEventListener('click', () => {
    const sr = state.streakRewards || {};
    const next = (sr.pendingMilestones || [])[0];
    if (next) openStreakRewardModal(next);
  });
  $('#settings-btn')?.addEventListener('click', openSettingsModal);
  $('#progress-send-btn')?.addEventListener('click', openProgressSend);
  initSupportChat();
  funnelStep('visit');
  initProgressLinkMaker();
  $('#settings-close')?.addEventListener('click', closeSettingsModal);
  $('#settings-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'settings-modal') closeSettingsModal();
  });
  $('#settings-reset')?.addEventListener('click', () => {
    closeSettingsModal();
    resetProgress();
  });

  // Lesson
  $('#lesson-exit').addEventListener('click', exitLesson);
  $('#stage-intro-start').addEventListener('click', stageIntroStart);
  $('#results-again').addEventListener('click', againOnlyProblem);
  $('#results-new').addEventListener('click', exitLesson);

  // Flashcards
  $('#fc-side').addEventListener('change', renderFlashcards);
  $('#fc-flip-all').addEventListener('click', fcFlipAll);

  // Quiz
  $('#quiz-start').addEventListener('click', quizStart);
  $('#quiz-restart').addEventListener('click', () => {
    $('.quiz-done').classList.add('hidden');
    // Zadaný test se opakuje znovu od úvodní obrazovky (počítá se další pokus),
    // volný kvíz se vrací do nastavení.
    if (state.quiz.test) dtOpen(state.quiz.test.code);
    else $('.quiz-setup').classList.remove('hidden');
  });
  $('#dt-start')?.addEventListener('click', dtStartTest);
  $('#dt-reveal-btn')?.addEventListener('click', dtRevealReview);
  $('#dt-name')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') dtStartTest(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && state.currentView === 'quiz') {
      // V quiz-fill režimu má Enter řešit per-input handler (posun na další
      // pole); globální fallback se uplatní jen pro "Další →" mimo input.
      if (e.target && e.target.closest && e.target.closest('.quiz-fill-inputs')) return;
      const next = document.querySelector('#quiz-card #quiz-next');
      if (next && !next.classList.contains('hidden')) { e.preventDefault(); next.click(); }
    }
  });

  // Enter posouvá lekci i mezi kroky. Přechodové obrazovky (intro fáze, konec
  // seznámení, mezifáze) neměly nic zafocusovaného, takže Enter nedělal nic a
  // student musel sáhnout po myši uprostřed psaní.
  const LESSON_ENTER_BTNS = [
    '#lesson-stage-intro:not(.hidden) #stage-intro-start', // „Začít" na intru fáze
    '#lesson-question #study-done',                        // Fáze 1 → „Hotovo, jdu psát"
    '#lesson-question #mark-done',                         // mezifáze → „Hotovo, jdu na to"
    '#lesson-question .next-btn-corner',                   // po vyhodnocení → „Další →"
  ];
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.repeat) return;
    if (state.currentView !== 'lesson') return;
    // Psaní tvarů řeší vlastní handler na inputu — ten musí mít přednost.
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    // Otevřený modal (paywall, odměna za streak, výběr skupiny…) překrývá lekci.
    if (document.querySelector('[role="dialog"]:not(.hidden)')) return;
    for (const sel of LESSON_ENTER_BTNS) {
      const btn = document.querySelector(sel);
      if (btn && !btn.disabled && btn.offsetParent) { e.preventDefault(); btn.click(); return; }
    }
  });

  // Restore last visited view across reload (so refresh doesn't always dump
  // the user back to Lekce). Deep links and payment returns below can still
  // override by calling setView() themselves.
  try {
    const last = localStorage.getItem('lastView');
    if (last && last !== 'lesson' && RESTORABLE_VIEWS.has(last)) setView(last);
  } catch (_) {}

  // Handle Stripe Checkout return (?premium=success|cancel)
  handlePaymentReturn();

  // Deep link from SEO landing pages (/skupina/<id>/) into a specific lesson
  handleDeepLink();
  // Odkaz na test / Teacher zone otevřený v okně, kde už appka běží, mění jen
  // #hash — stránka se znovu nenačte, takže bez tohohle by zůstal na obrazovce
  // předchozí test (žák pak psal úplně jiná slovesa, než učitel zadal).
  window.addEventListener('hashchange', () => {
    if (/^#\/(test|teacher)\b/i.test(window.location.hash)) handleDeepLink();
  });

  // Register service worker for PWA (offline)
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(setupAutoUpdate).catch(() => {});
  }
}

// ---------- Automatická aktualizace ----------
// Otevřená appka (hlavně PWA na ploše / záložka na pozadí) se znovu nenačte, takže
// by běžela stará verze klidně týdny. Proto: při návratu do appky a jednou za hodinu
// se zeptat na novou verzi; když se nová verze ujme (controllerchange), stránka se
// sama přenačte — ale jen když uživatel zrovna nic nedělá (lekce, kvíz, test, auto).
function appIsBusy() {
  if (document.body.classList.contains('practicing') || state.lesson || state.quiz.test) return true;
  if (typeof autoSession !== 'undefined' && autoSession && !autoSession.aborted) return true;
  const q = state.quiz;
  if (state.currentView === 'quiz' && q.pool.length && q.idx < q.pool.length && q.idx > 0) return true;
  return false;
}
function setupAutoUpdate(reg) {
  if (!reg || !navigator.serviceWorker) return;
  const hadController = !!navigator.serviceWorker.controller;
  let updateReady = false;
  let lastCheck = Date.now();
  const check = () => { lastCheck = Date.now(); reg.update().catch(() => {}); };
  const tryReload = () => { if (updateReady && !appIsBusy()) { updateReady = false; window.location.reload(); } };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // první instalace — není co obnovovat
    updateReady = true;
    if (document.hidden) tryReload();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { tryReload(); return; }
    tryReload();
    if (Date.now() - lastCheck > 5 * 60 * 1000) check();
  });
  setInterval(() => { if (!document.hidden) check(); }, 60 * 60 * 1000);
}

init();
