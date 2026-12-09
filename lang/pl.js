// ============================================================
// Polský jazykový pack — window.LANG_PACK (viz docs/i18n.md)
// Načítá se PŘED app.js (script tag v <head> polské mutace).
// Nepřeložený klíč tiše spadne na češtinu v TEXTS.
// ============================================================
(function () {
  'use strict';

  // Polska liczba mnoga: 1 → jeden, 2–4 (ale nie 12–14) → kilka, reszta → dopełniacz.
  function pl(n, one, few, many) {
    if (n === 1) return one;
    var d = n % 10, h = n % 100;
    if (d >= 2 && d <= 4 && !(h >= 12 && h <= 14)) return few;
    return many;
  }
  function plVerbs(n)  { return pl(n, 'czasownik', 'czasowniki', 'czasowników'); }
  function plGroups(n) { return pl(n, 'grupa', 'grupy', 'grup'); }

  // ---- Pooly hlášek (t() losuje z pole; {name} → křestní jméno) -------------
  var POS_PRO = [
    'Approved bez uwag! ✅',
    'Dowiezione w terminie i w top jakości. 📦',
    'KPI na dziś zaliczone. 📊',
    'Czysty win-win. 🤝',
    'Ktoś tu celuje w awans. 💼',
    'Dział HR bije brawo. 👏',
    'Native speakerzy na callu nie uwierzą. 🎧',
    'Lepsza inwestycja w siebie niż w krypto. 🪙',
    'Ten czasownik przeszedł audyt bez zastrzeżeń. 🕵️‍♂️',
    'No i o to chodzi, {name}! ⚽️',
    'Prawie tak dobre uczucie jak piątek o 15:00. 🍻',
    'Podpisałbym to nawet bez czytania. ✍️',
    'Deadline? Dowiezione przed czasem. ⏰',
    'Twój LinkedIn właśnie wskoczył level wyżej. 💼',
    'Na zarządzie dostałbyś głos jako pierwszy. 🎤',
    'Synergia mózgu i klawiatury na 100 %. ⚙️',
    'To wpisuję do best practices. 📘',
  ];
  var NEG_PRO = [
    'Ten draft wymaga jeszcze rewizji. 📝',
    'Mały błąd w matriksie. Robimy re-work. 🔄',
    'Odrzucone przez dyrektora finansowego. Spróbuj jeszcze raz, lepiej. 🏦',
    'Workflow się gdzieś zaciął. 🚧',
    'Tego lepiej nie pokazuj na prezentacji przed zarządem. 🤫',
    'Chyba słaby zasięg na callu. Próbujemy jeszcze raz? 📞',
    'Ten task nie przeszedł QA. 🛠️',
    'Potrzebny jeszcze jeden łyk kawy. ☕',
    'Palce były szybsze niż myśl. 🏎️',
    'Po całym dniu pracy masz prawo do jednego faila. 🤝',
    'Tego lepiej nie wpisuj do follow-upa. 📧',
    'Małe potknięcie, duży learning. 📚',
    'Ten czasownik wrzucił ci spotkanie do kalendarza bez pytania. 📅',
    'Restart, refresh, wyślij jeszcze raz. 🔁',
    'Na to umówmy jeszcze one-on-one. 🗓️',
    'Prezentacja zacięła się na tym slajdzie. 🖥️',
  ];
  var STREAK_PRO = [
    'To jest wynik na awans jeszcze przed oceną kwartalną! 📈',
    'Employee of the month! 🏆',
    'Miażdżysz to jak prezentację przed inwestorami. 💸',
    'Twój rozwój zawodowy właśnie nabrał rakietowego tempa. 🚀',
    'Z takim słownictwem na międzynarodowym callu możesz dyktować warunki. 🗣️',
  ];
  var POS_STUDENT = [
    'Clean! ✨',
    'Pure skill! 🧠',
    'Certified pro. 🤝',
    'Ez pz lemon squeezy. 🍋',
    'Big brain energy! ⚡',
    'Strzał w dziesiątkę. 🎯',
    'No cap, to było perfekcyjne. 🙌',
    'Slay! 💅',
    'Te czasowniki same wpadają. 🔥',
    'No i o to chodzi, {name}! ⚽️',
    'Szóstka z plusem. ⭐',
    'Podręcznik ci się kłania. 📖',
    'Ta odpowiedź przeszłaby u najsurowszej anglistki. ✅',
    'W odpowiedź. 🏆',
    'Wahanie poszło na mute. 🔇',
    'To idzie prosto do highlightów. 📸',
    'Aura +1000. ✨',
    'To możesz wrzucić na story. 📲',
  ];
  // ---- Sezonowe: początek roku szkolnego (25.08 – 30.09) -------------------
  // Dokładają się do puli poprawnych odpowiedzi i 1 października znikają same.
  var SZKOLA_PRO = [
    'Nowy rok szkolny, nowe KPI. 📈',
    'Q1 roku szkolnego właśnie wystartował. 🗓️',
    'Onboarding do nowego rocznika zaliczony bez uwag. 🎒',
    'Inni szukają planu lekcji, ty realizujesz cele. 🎯',
    'Wakacyjne moce przerobowe wróciły na 100 %. 🔋',
  ];
  var SZKOLA_STUDENT = [
    'Szkoła ledwo ruszyła, a ty już działasz. Szacun. 🎒',
    'Inni ogarniają plan lekcji, ty ogarniasz czasowniki. 📚',
    'Pierwsza kartkówka cię nie zaskoczy. 😎',
    'Wakacje nie rozpuściły ci mózgu. 🧠',
    'Nowy zeszyt, nowy flow. ✍️',
    'Wrzesień, a ty już śmigasz. Nauczyciel się zdziwi. 👀',
  ];
  // Do puli serii tylko wycinek — jest mała, cała piątka by ją zdominowała.
  var SZKOLA_STREAK_PRO = SZKOLA_PRO.slice(0, 2);
  var SZKOLA_STREAK_STUDENT = SZKOLA_STUDENT.slice(0, 2);

  function isSchoolStartSeason() {
    var d = new Date(), m = d.getMonth() + 1;
    return (m === 8 && d.getDate() >= 25) || m === 9;
  }
  // ---- Sezonowe: Boże Narodzenie (od 1. niedzieli adwentu do 6.01) ----------
  // Datę liczy app.js (window.isXmasSeason) — tam też jest podgląd ?xmas=1.
  var SWIETA_PRO = [
    'Bring – brought – brought. Mikołaj byłby dumny. 🎁',
    'Wynik ponad plan. Tegoroczna premia: pierniki. 🍪',
    'Q4 zamknięty z przytupem. Wesołych Świąt! 🎄',
    'To zasługuje na miejsce pod choinką. 🎁',
    'Give – gave – given. Dajesz radę z klasą. ✨',
  ];
  var SWIETA_STUDENT = [
    'Mikołaj to widzi. I jest zadowolony. 🎅',
    'Lepsze niż rozpakowywanie prezentów. 🎁',
    'Sing – sang – sung. I śpiewasz to bez błędu. 🎶',
    'Właśnie zasłużyłeś/aś na pierniczka. 🍪',
    'Tryb świąteczny: włączony. Błędy: wyłączone. 🎄',
    'Renifery wzięłyby cię do zespołu. 🦌',
  ];
  var SWIETA_STREAK_PRO = SWIETA_PRO.slice(0, 2);
  var SWIETA_STREAK_STUDENT = SWIETA_STUDENT.slice(0, 2);

  function isXmas() {
    return typeof window.isXmasSeason === 'function' && window.isXmasSeason();
  }
  function withSeason(base, seasonal, xmas) {
    var out = isSchoolStartSeason() ? base.concat(seasonal) : base;
    if (xmas && isXmas()) out = out.concat(xmas);
    return out;
  }
  function posPools() {
    return { pro: withSeason(POS_PRO, SZKOLA_PRO, SWIETA_PRO), student: withSeason(POS_STUDENT, SZKOLA_STUDENT, SWIETA_STUDENT) };
  }

  var NEG_STUDENT = [
    'Auć, to trochę zabolało. 💀',
    'Ten czasownik cię wyautował. ❌',
    'Mały misclick, nie? 🎯',
    'Nie mów, że wierzysz w tę formę. 🤨',
    'Wasted. 🎮',
    'Skill issue. Ale da się wytrenować! 🛠️',
    'Ta forma dostała instant bana. 🚫',
    'Mission failed, we\'ll get \'em next time. 🎖️',
    'Nope. 🛑',
    'Bruh... serio? 💀',
    'Lagło ci, spróbuj jeszcze raz. 🌐',
    'Tuż obok, jak twój typ na sprawdzianie. 📉',
    'Prawie! Uciekła ci tylko jedna forma. 🏃',
    'Ściąga w piórniku by teraz nie pomogła. ✏️',
    'To jeszcze powtórzymy, bez stresu. 📚',
    'Aura −1000. 📉',
    'Zdarza się najlepszym. Jeszcze raz! 🔁',
    'Mała zacinka, próbujemy jeszcze raz. 🔁',
  ];
  var STREAK_STUDENT = [
    'Ale seria! 🐂',
    'Jesteś maszyną! 🚂',
    'Niech cię ktoś zatrzyma, płoniesz! ☄️',
    'God mode włączony. 👑',
    'Unstoppable! 🌪️',
    'Czysta robota, klaszczę na stojąco. 👏',
    'Masterclass z irregular verbs. 🎓',
    'Native speakerzy właśnie ci zazdroszczą. 🇬🇧',
    'Shakespeare uronił łzę szczęścia. 🥲',
    'Twoja anglistka is proud of you. 👩‍🏫',
    'Nawet twój telefon uznaje twoją dominację. 📱',
  ];

  window.LANG_PACK = {
    voice: 'pl-PL',
    // PLN ceník — live Stripe prices (ověřeno proti checkoutu 2026-07-12).
    stripePrices: {
      lifetime: { id: 'price_1TsQVcK1GA1fPMpO4R1U3f9r', mode: 'payment' },      // 89,99 zł
      yearly:   { id: 'price_1TsQULK1GA1fPMpO9h6Jglu4', mode: 'subscription' }, // 49,99 zł/rok
      monthly:  { id: 'price_1TsQTNK1GA1fPMpOiIhQTUEp', mode: 'subscription' }, // 9,99 zł/mies.
    },
    texts: {
      // Hero
      hero_h2: '106 czasowników i 24 grupy według wzorców. Załapiesz wzorzec → masz całą grupę.',
      hero_h2_html: '<span class="hero-facts">106 czasowników i 24 grupy według wzorców.</span><span class="hero-slogan">Załapiesz wzorzec <span class="hero-arrow">→</span> masz całą grupę.</span>',
      hero_lead: '',
      hero_foot: '',
      // Faza 1 (przeglądanie)
      s1_eyebrow: 'Spokojny przegląd',
      s1_title: 'Rzuć okiem na wszystkie czasowniki w grupie',
      s1_sub: 'Na razie bez pisania — po prostu patrz, klikaj 🔊 i zwróć uwagę, jak zmienia się samogłoska.',
      s1_intro_desc: 'Spokojnie przejrzyj wszystkie czasowniki w tej grupie.',
      s1_done_btn: 'Gotowe, idę pisać ✍️ →',
      // Międzyfaza
      mh_title: 'Hold your horses! / Chwileczkę! ✋',
      mh_sub: 'Które wyglądają podejrzanie? Zaznacz je — poświęcimy im potem więcej uwagi.',
      mh_intro_desc: 'Zaznacz czasowniki, które według ciebie sprawią ci największy problem.',
      mh_done_btn: 'Gotowe, jedziemy dalej →',
      mh_note: {
        pro: '🎯 Zaznaczone czasowniki aplikacja zapamięta i w Dzisiejszym targecie będzie je sprawdzać częściej.',
        student: '🎯 Zaznaczone aplikacja zapamięta i w Boss mode będzie ci je częściej podsuwać. 👀',
      },
      memo_title: { pro: '🧠 Aplikacja zapisała, jak ci poszło', student: '🧠 Aplikacja to zapisała' },
      memo_good: { pro: 'Poszło ci', student: 'Ogarnięte' },
      memo_bad: { pro: 'Sprawiły kłopot', student: 'Dały popalić' },
      memo_bad_p: {
        pro: 'Te, które sprawiły kłopot, aplikacja będzie ci podsuwać w <strong>Dzisiejszym targecie</strong>, dopóki nie zaczną wchodzić same. Opanowane od czasu do czasu sprawdzi, czy nie wyleciały z głowy.',
        student: 'Te, które dały popalić, aplikacja będzie ci podsuwać w <strong>Boss mode</strong>, dopóki ich nie ogarniesz. Opanowane czasem sprawdzi. 😉',
      },
      memo_clean_p: {
        pro: 'Wszystko bez błędu! 🎯 Aplikacja to zapisała i od czasu do czasu sprawdzi je w <strong>Dzisiejszym targecie</strong>, żeby nie wyleciały z głowy.',
        student: 'Zero błędów! 🎯 Aplikacja to zapisała i czasem sprawdzi je w <strong>Boss mode</strong>, żeby nie wyleciały z głowy.',
      },
      // Faza 2
      s2_intro_title: 'Faza 2 — Piszemy formy ✍️',
      s2_intro_desc: 'Widzisz polskie słowo, wpisujesz 3 angielskie formy, zatwierdzasz Enterem. Jeśli pojawi się błąd, czasownik wraca na koniec kolejki i spotkacie się jeszcze raz. Do dzieła!',
      s2_finale_title: 'Wymieszane 🔀',
      s2_finale_desc: 'Wszystkie czasowniki w losowej kolejności. Wpisujesz wszystkie 3 formy naraz, wynik zobaczysz po Enterze — 1× bez błędu wystarczy, żeby czasownik wypadł z kolejki.',
      tip_atomic: '<kbd>Enter</kbd> = następne pole, sprawdzenie na końcu',
      tip_field: 'Po każdej formie naciśnij <kbd>Enter</kbd>',
      tip_field_touch: 'Po każdej formie stuknij w prawym dolnym rogu <kbd>➜</kbd> / <kbd>✓</kbd>',
      tip_atomic_touch: 'W prawym dolnym rogu <kbd>➜</kbd> / <kbd>✓</kbd> = następne pole, sprawdzenie na końcu',
      tip_enter_nudge_touch: '👆 Stuknij w prawym dolnym rogu <kbd>➜</kbd> / <kbd>✓</kbd> zamiast stukać w pola — od razu zobaczysz, czy forma jest dobra.',
      tip_enter_nudge: {
        pro: '👆 Spróbuj <kbd>Enter</kbd> zamiast klikania — od razu zobaczysz, czy forma jest dobra.',
        student: '👆 Daj <kbd>Enter</kbd> zamiast klikania — od razu wiesz, czy się zgadza.',
      },
      giveup_btn: 'Nie wiem 😭',
      report_btn: 'Zgłoś błąd',
      report_btn_title: 'Zgłoś błąd w tym czasowniku',
      report_title: 'Znalazłeś błąd?',
      report_sub: function (v) { return 'Czasownik <strong>' + v + '</strong>. Co jest nie tak?'; },
      report_cat_form: 'Błędna forma czasownika',
      report_cat_rejected: 'Moja odpowiedź była dobra, ale aplikacja jej nie uznała',
      report_cat_translation: 'Błędne tłumaczenie',
      report_cat_audio: 'Wymowa',
      report_cat_other: 'Coś innego',
      report_msg_ph: 'Opisz, proszę, co jest nie tak (opcjonalnie)',
      report_email_ph: 'Twój e-mail, jeśli chcesz odpowiedź (opcjonalnie)',
      report_send: 'Wyślij',
      report_sending: 'Wysyłam…',
      report_thanks: 'Dzięki! Zgłoszenie dotarło, przyjrzę się mu. 🙏',
      report_error: 'Nie udało się wysłać. Spróbuj ponownie.',
      report_need_detail: 'Wybierz, co jest nie tak, albo krótko to opisz.',
      // Czat z pomocą
      chat_menu: '💬 Napisz do nas',
      chat_title: 'Napisz do nas',
      chat_sub: 'Odpowiada bezpośrednio autor aplikacji, zwykle w ciągu 24 godzin.',
      chat_empty: 'Masz pytanie, pomysł albo coś nie działa? Napisz, chętnie pomogę. 🙂',
      chat_ph: 'Napisz wiadomość…',
      chat_send: 'Wyślij',
      chat_email_ph: 'Twój e-mail do odpowiedzi (opcjonalnie)',
      chat_email_note: 'Odpowiedź zobaczysz tutaj w aplikacji. Jeśli podasz e-mail, wyślę ją też tam.',
      chat_err: 'Nie udało się wysłać wiadomości. Spróbuj ponownie.',
      chat_load_err: 'Nie udało się wczytać rozmowy. Spróbuj za chwilę.',
      chat_admin: 'Autor aplikacji',
      chat_sent_note: 'Wysłano ✓ Odpowiedź pojawi się tutaj, a przy ☰ Menu zobaczysz kropkę.',
      chat_new_reply: '💬 Masz nową odpowiedź na czacie.',
      pw_question: 'Masz pytanie przed zakupem? 💬 Napisz do nas',
      giveup_confirm: 'Na pewno? Kliknij jeszcze raz 😭',
      // Feedback (pooly; hantec spada na pro)
      // Gettery: pool se skládá při každém volání t(), takže sezónní hlášky
      // naskočí i zmizí samy podle data (viz posPools výše).
      get fb_pass_ok()      { return posPools(); },
      get fb_pass_redo_ok() { return posPools(); },
      fb_pass_wrong:   { pro: NEG_PRO, student: NEG_STUDENT },
      get fb_finale_ok()    { return posPools(); },
      fb_finale_wrong: { pro: NEG_PRO, student: NEG_STUDENT },
      get fb_streak() {
        return { pro: withSeason(STREAK_PRO, SZKOLA_STREAK_PRO, SWIETA_STREAK_PRO), student: withSeason(STREAK_STUDENT, SZKOLA_STREAK_STUDENT, SWIETA_STREAK_STUDENT) };
      },
      // Wyniki
      results_h2: 'Gotowe! 🎉',
      stat_green: 'opanowane',
      stat_yellow: 'prawie',
      stat_red: 'jeszcze walczy',
      res_again: 'Powtórz tylko te oporne',
      res_again_all: 'Poćwicz jeszcze raz',
      res_new: 'Nowa lekcja',
      res_back_all: 'Wróć do wszystkich grup',
      res_next_sub: { pro: 'Następna grupa ⏭️', student: 'Lecimy dalej ⏭️' },
      res_big_again: { pro: 'Zrób wielki test jeszcze raz 🏆', student: 'Jeszcze raz 🏆' },
      // Chip sekcji
      chip_default: { pro: 'Target sekcji', student: 'Boss sekcji' },
      chip_mastered: 'Wielki test',
      // Modal grupy
      gsm_title: 'Jak chcesz ćwiczyć?',
      gsm_sub: 'Tę grupę już znasz — wybierz tryb.',
      gsm_all: 'Wszystkie czasowniki',
      gsm_problem: 'Tylko te oporne',
      // Streak — nagrody
      streak_title_h: 'Twoja nagroda — wybieraj!',
      streak_sub_h: function (days) { return 'Masz za sobą ' + days + ' dni z rzędu. 🔥 Wybrana grupa zostaje twoja na zawsze — nawet jeśli seria się kiedyś przerwie.'; },
      streak_foot_h: 'Tip: wybraną grupę możesz ćwiczyć od razu po wyborze.',
      // Popisky u serii: liczba dni jest renderowana osobno przy cyfrze
      // (plur_day), więc sam popisek jej NIE powtarza.
      streak_label_zero: '<span class="streak-lbl-d">🎁 jeszcze 3 dni z rzędu = nowa grupa za darmo</span><span class="streak-lbl-m">jeszcze 3 dni = nowa grupa</span>',
      streak_label_pending: '🎁 nieodebrana nagroda — wybierz',
      streak_label_grace: '<span class="streak-lbl-d">⏳ zdąż dziś, inaczej seria przepadnie</span><span class="streak-lbl-m">⏳ zdąż dziś!</span>',
      streak_label_maxed: '👑 wszystko opanowane',
      streak_label_progress: function (n, nWord, r, rWord) { return '🎁 jeszcze ' + r + ' ' + rWord + ' = nowa grupa'; },
      streak_label_premium: '🔥 tak trzymaj',
      srm_sub_clean: 'Cała sekcja na zielono — żadnych opornych czasowników. Możesz śmiało przejść wszystko jeszcze raz dla pewności.',
      // Paywall
      pw_title: 'Odblokuj wszystkie czasowniki 🔓',
      pw_sub: 'Za darmo masz 3 grupy (15 czasowników). Premium otwiera wszystkie <strong>106 czasowników</strong> w 24 grupach oraz <strong>🚗 Tryb samochodowy</strong> do ćwiczenia w aucie.',
      pw_plan1_note: 'jednorazowo, bez odnawiania',
      pw_plan2_note: '7 dni za darmo · potem 9,99 zł/mies. · anulujesz w każdej chwili',
      pw_plan_yearly_note: '7 dni za darmo · potem 49,99 zł/rok · oszczędzasz 58 %',
      // Toasty
      toast_resume: 'Wracamy tam, gdzie skończyłeś(-aś). 👍',
      toast_pay_ok: '🎉 Gotowe! Premium aktywuje się w kilka sekund. (Przy 7-dniowym okresie próbnym pierwsza płatność zejdzie dopiero za tydzień.)',
      toast_pay_cancel: 'Płatność anulowana. Możesz do niej wrócić w każdej chwili.',
      toast_no_problem: '🎉 Żadnych opornych czasowników — całą grupę masz opanowaną.',
      toast_login_fail: function (e) { return 'Logowanie się nie powiodło — ' + e; },
      // Menu
      menu_lesson: '🎓 Lekcje',
      menu_browse: '📚 Lista czasowników',
      menu_fc: '🃏 Fiszki',
      menu_quiz: '✅ Szybki quiz',
      // Webview banner
      wv_copied: '✓ Skopiowano',
      wv_copy: 'Skopiuj link',
      wv_copy_fail: '✗ Nie udało się',
      // Miejscownik — zdanie w banerze brzmi „Jesteś w …".
      wv_app_labels: { facebook: 'Facebooku', instagram: 'Instagramie', messenger: 'Messengerze', tiktok: 'TikToku', linkedin: 'LinkedInie', twitter: 'X/Twitterze', other: 'innej aplikacji' },
      // Trofea
      trophy_3: '3 dni z rzędu',
      trophy_7: '7 dni — cały tydzień',
      trophy_14: '14 dni — dwa tygodnie',
      trophy_30: '30 dni — miesiąc',
      trophy_100: '100 dni — setka',
      trophy_365: '365 dni — rok',
      style_names: function () { return { pro: 'Styl: 💼 Korpo-slang', student: 'Styl: 🎒 Szkolny klimat', hantec: 'Styl: 💼 Korpo-slang' }; },
      // TTS
      tts_missing: '🔊 Nie masz zainstalowanego angielskiego głosu — czasowniki są przez to czytane „po polsku". ',
      tts_android: 'Android: Ustawienia → Język → Syntezator mowy → Google → Pobierz English.',
      tts_ios: 'iOS: Ustawienia → Ogólne → Język i region → dodaj English.',
      tts_windows: 'Windows: Ustawienia → Czas i język → Język → Dodaj English.',
      tts_other: 'Zainstaluj w systemie angielski głos TTS.',
      // Liczba mnoga
      plur_verbs: function (n) { return plVerbs(n); },
      plur_groups: function (n) { return plGroups(n); },
      plur_days_row: function (n) { return n === 1 ? 'dzień z rzędu' : 'dni z rzędu'; },
      plur_day: function (n) { return n === 1 ? 'dzień' : 'dni'; },
      chip_title_mastered: function (n) { return 'Wielki test sekcji — ' + n + ' ' + plVerbs(n) + ' z całej sekcji w losowej kolejności'; },
      chip_title_default: 'Target tylko z tej sekcji — głównie czasowniki, które ci nie idą',
      medal_all: 'Wszystkie czasowniki opanowane!',
      medal_weak: 'Prawie! Jeden czasownik się wymknął — popraw go, a medal wróci.',
      lock_premium: 'Tylko w Premium',
      bonus_free_toast: '🎁 Ta grupa jest dla ciebie odblokowana za darmo!',
      sec_review_pattern: function (n) { return 'Target sekcji · ' + n + ' ' + plVerbs(n); },
      sec_review_desc: function (n) { return n + ' ' + plVerbs(n) + ' z tej sekcji — głównie te, które ci nie idą, plus kilka opanowanych dla kontroli.'; },
      big_test_pattern: function (n) { return 'Wielki test · ' + n + ' ' + plVerbs(n); },
      big_test_title: 'Wielki test sekcji',
      big_test_desc: function (n) { return 'Całą sekcję masz opanowaną. Teraz ' + n + ' ' + plVerbs(n) + ' z całej sekcji w losowej kolejności — pokaż, że to siedzi. 1× bez błędu wystarczy, żeby czasownik wypadł z kolejki.'; },
      resume_stage1: 'Faza 1 · Zapoznanie',
      resume_stage15: 'Międzyfaza · Zaznacz trudne',
      resume_stage2: 'Faza 2 · Pisanie',
      resume_stage_generic: 'niedokończone ćwiczenie',
      resume_step1: 'po kolei',
      resume_step2: 'wymieszane',
      resume_filtered: function (n) { return ' · tylko oporne (' + n + ')'; },
      resume_dismiss_aria: 'Zamknij komunikat — zapomnij o niedokończonym ćwiczeniu',
      resume_dismiss_title: 'Zamknij — niedokończone ćwiczenie zostanie zapomniane',
      resume_title: 'Masz niedokończone ćwiczenie',
      resume_continue: 'Kontynuuj',
      resume_restart: 'Zacznij od nowa',
      s1_intro_title: 'Faza 1 — Zapoznanie',
      form_inf: 'bezokolicznik',
      form_past: 'past',
      form_past_full: 'past simple',
      form_pp: 'past participle',
      speak_all_title: 'Odtwórz wszystkie formy',
      speak_title: 'Odtwórz',
      step_pill_1: '1) nauka',
      step_pill_2: '2) po kolei',
      step_pill_3: '3) wymieszane',
      remaining_of: function (n, total) { return 'zostało ' + n + ' z ' + total; },
      remaining: function (n) { return 'zostało ' + n; },
      audio_title_on: 'Audio po odpowiedzi jest WŁĄCZONE — kliknij, aby wyłączyć',
      audio_title_off: 'Audio po odpowiedzi jest WYŁĄCZONE — kliknij, aby włączyć',
      check_btn: 'Sprawdź',
      check_confirm: 'Na pewno wysłać? Kliknij jeszcze raz',
      next_btn: 'Dalej →',
      pick_btn: 'Wybierz',
      reset_confirm_cloud: 'Na pewno chcesz wyzerować cały postęp? Zostanie usunięty także z chmury (konto Google).\n\nTej operacji nie da się cofnąć.',
      reset_confirm: 'Na pewno chcesz wyzerować cały postęp?\n\nTej operacji nie da się cofnąć.',
      generic_fail: 'Coś poszło nie tak. Spróbuj jeszcze raz.',
      start_today: 'zacznij dziś',
      stats_mastered_verbs: 'czasowniki',
      stats_in_progress: function (n) { return ' · ' + n + ' w trakcie'; },
      stats_trophies_aria: 'Zdobyte trofea',
      streak_pill_aria: 'Seria — jak to działa',
      stats_mastered_groups: 'grupy',
      // Opisy po kliknięciu w kafelek statystyki (toast).
      // Konstrukcja „X z Y" — po „z" zawsze dopełniacz liczby mnogiej,
      // dzięki czemu forma jest poprawna dla każdej liczby (2, 5, 22…).
      stat_verbs_info: function (m, total, inp) {
        var base = 'Znasz perfekcyjnie ' + m + ' z ' + total + ' czasowników!';
        return inp ? base + ' (' + inp + ' w trakcie nauki)' : base;
      },
      stat_groups_info: function (m, total) {
        if (!m) return 'Opanuj całą grupę, a pojawi się tutaj. W sumie jest ich ' + total + '.';
        return m === 1
          ? 'Masz w całości opanowaną 1 grupę z ' + total + '!'
          : 'Masz w całości opanowane ' + m + ' z ' + total + ' grup!';
      },
      stat_verbs_aria: 'Opanowane czasowniki — co to znaczy',
      stat_groups_aria: 'Opanowane grupy — co to znaczy',
      next_weak_batch: 'Kolejna porcja słabych punktów →',
      slaba_icon: { pro: '🎯', student: '👾' },
      slaba_tile_title: { pro: 'Dzisiejszy target', student: 'Boss mode' },
      slaba_sub_mixed: {
        pro: function (w, r) { return w + ' ' + pl(w, 'oporny', 'oporne', 'opornych') + ' + ' + r + ' ' + pl(r, 'losowy', 'losowe', 'losowych'); },
        student: function (w, r) { return w + ' ' + pl(w, 'zfailowany', 'zfailowane', 'zfailowanych') + ' + ' + r + ' random'; },
      },
      slaba_sub_clean: {
        pro: function (n) { return n + ' ' + pl(n, 'losowy', 'losowe', 'losowych') + ' · retention check'; },
        student: function (n) { return n + ' random · spot check'; },
      },
      xq_banner_title: 'Świąteczny quiz po angielsku 🎄',
      xq_banner_sub: { pro: '15 pytań o świętach na świecie · rywalizuj z innymi', student: '15 pytań o świętach · spróbuj pokonać innych!' },
      xq_modal_title: '🎄 Christmas Quiz',
      xq_modal_lead: 'Świąteczny quiz po angielsku: 15 pytań o świętach na całym świecie. Skąd wzięła się choinka, kim naprawdę był święty Mikołaj i która piosenka jako pierwsza zabrzmiała w kosmosie?',
      xq_modal_p1: '✍️ W każdym pytaniu najpierw <b>uzupełniasz czasownik nieregularny</b> (podpowiedź po polsku w nawiasie) i klikasz ✓. Nie wiesz? Kliknij ✓, a czasownik uzupełni się sam. Za każdy poprawnie wpisany czasownik dostajesz <b>+0,1 punktu</b>.',
      xq_modal_p2: '💡 Po każdym pytaniu krótka ciekawostka ze zdjęciem.',
      xq_modal_p3: { pro: '🏆 Wynik trafia do <b>publicznego rankingu</b>, gdzie możesz rywalizować z innymi. Przy równej liczbie punktów decyduje czas.', student: '🏆 Twój wynik trafia do <b>rankingu</b> – zmierz się z innymi! Przy remisie wygrywa szybszy.' },
      xq_modal_go: 'Zacznij quiz 🎄',
      xq_modal_board: '🏆 Ranking',
      xq_dismiss: 'Ukryj',
      try_title: 'Zacznij ćwiczyć',
      try_sub: 'Zacznij od pierwszej grupy — wystarczy kliknąć',
      slaba_cold: 'Jeszcze za mało danych — zrób kilka lekcji i wróć. 🌱',
      slaba_title: 'Słabe punkty',
      slaba_pattern: function (n) { return 'Dzisiejsza porcja słabych punktów · ' + n + ' ' + plVerbs(n); },
      // Przypomnienie o dziennej porcji na ekranie wyników (co drugą grupę)
      slaba_nudge_title: {
        pro: 'Zostań jeszcze chwilę 🎯',
        student: 'Boss na ciebie czeka 👾',
      },
      slaba_nudge_line: {
        pro: [
          'Grupy idą ci dobrze. Ale czasowniki, na których się potykasz, nowa grupa nie naprawi.',
          'Najszybciej urośniesz na tych kilku czasownikach, które wciąż ci uciekają. Dokładnie z nich składa się dzisiejszy target.',
          'Kilka minut nad słabymi punktami zrobi więcej niż kolejna nowa grupa.',
          'Target bierze tylko to, co sprawia ci problem. Dlatego działa.',
        ],
        student: [
          'Mocne! Ale czasowniki, które cię wkurzają, same nie znikną.',
          'Boss mode jest nabity dokładnie tym, co ci nie idzie. Daj mu pięć minut.',
          'Nowa grupa spoko, ale bossa wciąż masz niedobitego.',
          'Pięć minut na słabe punkty > godzina nowych czasowników. Serio.',
        ],
      },
      slaba_nudge_count: function (n) { return n + ' ' + plVerbs(n) + ' · kilka minut'; },
      slaba_nudge_go: { pro: 'Biorę target', student: 'Idę na bossa 👾' },
      slaba_nudge_later: { pro: 'Innym razem', student: 'Teraz nie' },
      slaba_intro_title: { pro: 'Czym jest Dzisiejszy target?', student: 'Czym jest Boss mode?' },
      slaba_intro_sub: {
        pro: 'Pierwszą grupę masz za sobą. Teraz jeszcze jedna rzecz, która zaoszczędzi ci najwięcej czasu.',
        student: 'Pierwsza grupa zaliczona! 🎉 A teraz najważniejsze: dzięki temu czasowniki naprawdę zostaną ci w głowie.',
      },
      slaba_intro_p1: {
        pro: '<strong>10 czasowników z całej aplikacji</strong>. Głównie te, w których się mylisz, plus kilka opanowanych dla kontroli.',
        student: '<strong>10 czasowników z całej aplikacji</strong>. Głównie te, które ci nie idą, plus kilka opanowanych dla kontroli.',
      },
      slaba_intro_p2: {
        pro: 'Układa się <strong>sam na podstawie twoich wyników</strong>. Im więcej ćwiczysz, tym celniej trafia.',
        student: 'Składa się <strong>sam z tego, gdzie się mylisz</strong>. Im więcej grasz, tym lepiej cię zna.',
      },
      slaba_intro_p3: {
        pro: 'Nie musisz pilnować, kiedy go zrobić. <strong>Aplikacja sama ci powie</strong>, gdy zbierze się dość słabych punktów. Zajmuje kilka minut.',
        student: 'Nic nie musisz pilnować. <strong>Aplikacja sama ci powie</strong>, kiedy boss będzie naładowany. Pięć minut i słabe punkty znikają.',
      },
      slaba_intro_where: {
        pro: 'Znajdziesz go zawsze u góry, nad grupami.',
        student: 'Znajdziesz go zawsze u góry, nad grupami.',
      },
      slaba_intro_go: { pro: 'Spróbuj targetu teraz', student: 'Idę na bossa 👾' },
      slaba_intro_later: { pro: 'Rozumiem, później', student: 'Jasne, później' },
      slaba_intro_close: 'Zamknij',
      slaba_due_title: { pro: 'Teraz czas na target 🎯', student: 'Teraz czas na bossa 👾' },
      slaba_due_weak: {
        pro: function (n) { return 'Masz ' + n + ' ' + plVerbs(n) + ', w których się mylisz. Zanim weźmiesz kolejną grupę, dociśnij je.'; },
        student: function (n) { return n + ' ' + plVerbs(n) + ' wciąż ci nie wychodzi. Zanim pójdziesz dalej, rozwal je.'; },
      },
      slaba_due_groups: {
        pro: function (n) { return 'Masz za sobą ' + n + ' ' + pl(n, 'grupę', 'grupy', 'grup') + ' bez targetu. Krótka powtórka teraz zaoszczędzi ci dużo czasu później.'; },
        student: function (n) { return n + ' ' + pl(n, 'grupa', 'grupy', 'grup') + ' bez bossa. Daj mu pięć minut, żeby nic ci nie uciekło.'; },
      },
      slaba_next_badge: { pro: '👉 Twój następny krok', student: '👉 Teraz to' },
      res_next_sub_later: 'Wolę kolejną grupę ⏭️',
      guide_title_1: { pro: 'Grupy według wzorców', student: 'Czasowniki w ekipach' },
      guide_text_1: {
        pro: 'Czasowniki są podzielone na <strong>grupy o wspólnym wzorcu</strong> (np. sing – sang – sung). Przechodzisz je krok po kroku: najpierw je oglądasz, potem piszesz sam.',
        student: 'Czasowniki są w <strong>ekipach, które odmieniają się tak samo</strong> (sing – sang – sung). Najpierw patrzysz, potem piszesz sam.',
      },
      guide_title_2: { pro: 'Aplikacja pilnuje twoich błędów', student: 'Aplikacja pamięta, co ci nie idzie' },
      guide_text_2: {
        pro: 'Zapisuje każdy błąd. Gdy zbierze się ich dość, powie ci: <strong>„Teraz czas na target."</strong> To krótka porcja dokładnie tych czasowników, w których się mylisz.',
        student: 'Zapisuje każdy błąd. Gdy będzie ich dość, powie ci: <strong>„Teraz czas na bossa."</strong> Boss składa się tylko z tego, co ci nie idzie.',
      },
      guide_title_3: { pro: 'Wielki test i kontrola', student: 'Finał i kontrola' },
      guide_text_3: {
        pro: 'Gdy opanujesz cały dział, czeka cię <strong>wielki test</strong>. Opanowane czasowniki aplikacja za kilka dni jeszcze <strong>sprawdzi</strong>, żeby naprawdę zostały w głowie.',
        student: 'Gdy ogarniesz cały dział, czeka cię <strong>finał</strong>. Opanowane czasowniki aplikacja za kilka dni <strong>sprawdzi</strong>, żeby serio zostały.',
      },
      guide_heading: { pro: 'Jak działa aplikacja', student: 'Jak to tu działa' },
      guide_next: 'Dalej',
      guide_skip: 'Pomiń',
      guide_start: { pro: 'Zacznij od pierwszej grupy', student: 'Lecę na pierwszą grupę 🚀' },
      guide_fab: 'Jak to działa',
      trial_nudge_title: { pro: 'Odblokuj wszystkie 106 czasowników', student: 'Chcesz odblokować wszystko?' },
      trial_nudge_sub: {
        pro: 'Darmowe grupy idą ci świetnie. Wypróbuj przez tydzień wszystkie 24 grupy i 🚗 Tryb samochodowy.',
        student: 'Darmowe grupy ogarniasz. Sprawdź przez tydzień wszystkie 24 grupy + 🚗 Tryb samochodowy.',
      },
      trial_nudge_note: '7 dni za darmo, potem 9,99 zł/mies. lub 49,99 zł/rok. Jeśli anulujesz w ciągu tygodnia, nic nie płacisz.',
      trial_nudge_go: { pro: 'Wypróbuj tydzień za darmo', student: 'Sprawdzam 🔓' },
      trial_nudge_later: 'Nie teraz',
      trial_pill: { pro: 'Wszystkie 106 czasowników · 7 dni za darmo', student: 'Odblokuj wszystko · 7 dni za darmo' },
      trial_pill_close: 'Ukryj',
      trial_pill_sale: { pro: '🎄 Świąteczna zniżka −30 % na Premium', student: '🎄 −30 % na wszystko do Świąt' },
      sale_banner: '🎄 <strong>Świąteczna zniżka −30 %</strong> na Premium roczne i dożywotnie — tylko do Wigilii.',
      sale_price_yearly_html: '<s class="paywall-old-price">49,99 zł</s>34,99 zł<span class="paywall-period">/1. rok</span>',
      sale_price_lifetime_html: '<s class="paywall-old-price">89,99 zł</s>62,99 zł',
      sale_yearly_note: '7 dni za darmo · potem 34,99 zł za pierwszy rok, dalej 49,99 zł/rok',
      sale_lifetime_note: 'jednorazowo · cena świąteczna do 24.12',
      prog_menu: '📤 Wyślij postępy nauczycielowi',
      prog_title: 'Wyślij postępy nauczycielowi',
      prog_name_label: 'Twoje imię i nazwisko',
      prog_name_ph: 'Jan Kowalski',
      prog_email_label: 'E-mail nauczyciela',
      prog_email_ph: 'nauczyciel@szkola.pl',
      prog_preview_label: 'To dostanie nauczyciel:',
      prog_mail_btn: '✉️ Otwórz w poczcie',
      prog_copy_btn: '📋 Skopiuj tekst',
      prog_mail_hint: 'Otworzy się twoja aplikacja pocztowa z gotową wiadomością, wystarczy kliknąć Wyślij. Jeśli nic się nie otworzy, skopiuj tekst i wyślij go nauczycielowi inaczej.',
      prog_copied: 'Skopiowano. Wklej tekst do wiadomości dla nauczyciela.',
      prog_need_name: 'Wpisz swoje imię, żeby nauczyciel wiedział, od kogo jest wiadomość.',
      prog_need_email: 'Wpisz poprawny e-mail nauczyciela.',
      prog_teacher_saved: function (email) { return 'Gotowe! Swoje postępy możesz teraz wysłać nauczycielowi (' + email + ') przyciskiem 📤 Wyślij postępy nauczycielowi.'; },
      prog_subject: function (name) { return 'Postępy w czasownikach nieregularnych – ' + name; },
      prog_r_head: function (name, date) { return '📊 ' + name + ' · czasowniki nieregularne · ' + date; },
      prog_r_known: function (g, total, m, subs) { return '✅ Umie: ' + g + ' z ' + total + ' czasowników · ' + m + ' z ' + subs + ' grup'; },
      prog_r_mastered: 'Opanowane grupy',
      prog_r_progress: 'Grupy w trakcie',
      prog_r_problems: 'Problematyczne czasowniki',
      prog_r_streak: function (n) { return '🔥 Seria: ' + n + ' ' + (n === 1 ? 'dzień z rzędu' : 'dni z rzędu'); },
      prog_r_last: function (when) { return '🕒 Ostatnio ćwiczył(a): ' + when; },
      prog_today: 'dziś',
      prog_yesterday: 'wczoraj',
      prog_days_ago: function (n) { return n + ' dni temu'; },
      prog_r_none: 'Na razie nic nie przećwiczono.',
      prog_r_foot: 'Wysłano z czasowniki.pl',
      prog_link_bad_email: 'Wpisz poprawny e-mail.',
      prog_link_copied: 'Link skopiowany, wyślij go uczniom.',
      slaba_remind_title: { pro: 'Target na ciebie czeka', student: 'Boss się nudzi' },
      slaba_remind_line: {
        pro: function (n) { return 'Ostatnio robiłeś/aś go ' + n + ' dni temu. Kilka minut i znów zmniejszysz słabe punkty.'; },
        student: function (n) { return 'Bossa nie ruszałeś/aś już od ' + n + ' dni. Pięć minut i jest twój.'; },
      },
      slaba_remind_line_never: {
        pro: 'Jeszcze go nie próbowałeś/aś. Kilka minut i zobaczysz, gdzie najbardziej się zacinasz.',
        student: 'Bossa jeszcze nie odpaliłeś/aś. Pięć minut i sprawdzisz, co ci naprawdę nie idzie.',
      },
      premium_badge: 'Premium',
      practice_cta: 'Poćwicz to!',
      flash_hint: 'kliknij, aby odwrócić',
      auto_pick_group: 'Wybierz przynajmniej jedną grupę czasowników.',
      auto_no_problem: 'Żadnych opornych czasowników — wszystko masz opanowane! 🎉',
      auto_empty: 'Wybrane grupy nie zawierają żadnych czasowników.',
      auto_exit_btn: '⏏️ Wyjdź',
      auto_exit_aria: 'Zakończ jazdę audio',
      auto_stop_btn: '⏸ Stop',
      auto_stop_aria: 'Wstrzymaj jazdę audio',
      auto_shuffled: '🔀 Wymieszane — zaczynamy 3 rundy od nowa.',
      auto_done: '🎉 Gotowe! 3 rundy ukończone.',
      auto_round_toast: function (r, total) { return 'Runda ' + r + ' / ' + total + ' 🚀'; },
      auto_progress: function (r, total, i, n) { return 'Runda ' + r + '/' + total + ' · ' + i + '/' + n; },
      auto_zero_groups: '0 grup',
      auto_selection: function (g, v) { return g + ' ' + plGroups(g) + ' · ' + v + ' ' + plVerbs(v); },
      quiz_all_chip: 'Wszystko',
      quiz_pick_correct: function (label) { return 'Wybierz poprawną formę (' + label + ')'; },
      quiz_fill_hint: function (cs) { return 'Uzupełnij past simple i past participle · <em>' + cs + '</em>'; },
      quiz_correct_is: 'Poprawnie:',
      theme_light: 'Tryb jasny',
      theme_dark: 'Tryb ciemny',
      sounds_on: 'Dźwięki odpowiedzi: włączone',
      sounds_off: 'Dźwięki odpowiedzi: wyłączone',
      backend_unavailable: 'Backend jest niedostępny.',
      login_first: 'Najpierw zaloguj się przez Google.',
      opening: 'Otwieram…',
      portal_no_customer: 'Twoja subskrypcja nie idzie przez Stripe (np. kod promocyjny). Nie ma czym zarządzać.',
      portal_error: 'Błąd podczas otwierania portalu: ',
      account_word: 'konto',
      sign_out_label: function (name) { return 'Wyloguj (' + name + ')'; },
      sign_in_google: 'Zaloguj się przez Google',
      signed_in_aria: function (name) { return 'Zalogowano jako ' + name + '. Kliknij, aby się wylogować.'; },
      signed_in_title: function (name) { return 'Zalogowano: ' + name + ' — kliknij, aby się wylogować'; },
      sign_in_short: 'Zaloguj',
      signing_in: 'Logowanie…',
      login_failed: 'Logowanie nie powiodło się: ',
      promo_errors: function () {
        return {
          not_found: 'Nie znamy tego kodu. Sprawdź literówki.',
          inactive: 'Kod jest dezaktywowany.',
          expired: 'Kod już wygasł.',
          exhausted: 'Kod został wyczerpany — wszystkie miejsca zajęte.',
          already_redeemed: 'Ten kod został już przez ciebie użyty.',
          already_premium: 'Masz już opłacone Premium — kod nie jest potrzebny. 🙂',
          invalid_code_format: 'Kod ma zły format.',
          no_user: 'Najpierw zaloguj się przez Google.',
          no_backend: 'Backend jest niedostępny. Spróbuj później.',
          network: 'Błąd sieci. Spróbuj za chwilę.',
        };
      },
      promo_enter: 'Wpisz kod.',
      promo_checking: 'Sprawdzam…',
      promo_error_prefix: 'Błąd: ',
      promo_ok_msg: 'Kod aktywowany! 🎉 Premium jest twoje.',
      promo_ok_toast: '🎉 Kod aktywowany — wszystkie grupy są twoje!',
      loading: 'Wczytuję…',
      backend_wait: 'Backend jest chwilowo niedostępny. Spróbuj za moment.',
      checkout_error: 'Błąd podczas rozpoczynania płatności: ',
      session_expired: 'Twoje logowanie wygasło. Zaloguj się ponownie przez Google i spróbuj jeszcze raz.',
      pw_already_premium: 'Masz już aktywne Premium 🎉 Nie trzeba płacić ponownie.',
      sync_titles: function () {
        return {
          idle: 'synchronizacja z chmurą wyłączona',
          'signing-in': 'logowanie…',
          syncing: 'synchronizacja…',
          synced: 'zsynchronizowano',
          error: 'błąd synchronizacji',
        };
      },
      signout_confirm: 'Na pewno chcesz się wylogować?',
      dialect_ame: 'Wariant: amerykański (AmE)',
      dialect_bre: 'Wariant: brytyjski (BrE)',

      // ---- Teacher mode (generator testów) ----------------------------------
      teacher_pick_all: 'zaznacz wszystko',
      teacher_pick_none: 'wyczyść',
      teacher_selected: function (n, g) {
        return 'Wybrano: ' + n + ' ' + plVerbs(n) + ' · ' + g + ' ' + plGroups(g);
      },
      teacher_none_selected: 'Wybierz co najmniej jedną grupę czasowników.',
      teacher_test_title: 'Czasowniki nieregularne — test',
      teacher_xmas_title: 'Świąteczna kartkówka — czasowniki nieregularne',
      teacher_xmas_card_title: 'Świąteczna kartkówka',
      teacher_xmas_card_desc: '20 czasowników pasujących do Świąt: bring, give, buy, sing, eat… Na papierze i jako test online.',
      teacher_pdf_busy: '⏳ Przygotowuję PDF…',
      teacher_pdf_error: 'Nie udało się utworzyć PDF. Spróbuj ponownie albo użyj Drukuj → Zapisz jako PDF.',
      teacher_pdf_filename: 'sprawdzian-czasowniki-nieregularne',
      teacher_xmas_selected: function (n) { return 'Świąteczny wybór: ' + n + ' czasowników 🎄 (kliknięcie w grupę przełącza na własny wybór)'; },
      teacher_xmas_line: 'Świąteczny wybór czasowników 🎄',
      dt_xmas_title: 'Świąteczny test',
      dt_xmas_hello: 'Jestem Mikołaj i dziś sprawdzę, jak znasz czasowniki nieregularne. Jeśli dasz radę, trafisz na listę grzecznych dzieci! 🎁',
      dt_xmas_ready: 'Mikołaj zaprzęga renifery… 🦌',
      dt_xmas_go: 'Powodzenia! 🍀',
      dt_xmas_bye: "Well done, you've finished the test! Merry Christmas and lots of presents under the tree! 🎄🎁",
      settings_snow_name: 'Śnieg',
      settings_snow_on: 'Włączony — kliknij, aby wyłączyć',
      settings_snow_off: 'Wyłączony — kliknij, aby włączyć',
      teacher_key_title: 'Czasowniki nieregularne — klucz dla nauczyciela',
      teacher_variant: function (v) { return 'Wariant ' + v; },
      // dvojtečky na konci: kód je pro tiskové boxy odřezává (.replace(/:$/,''))
      teacher_name: 'Imię i nazwisko:',
      teacher_class: 'Klasa:',
      teacher_date: 'Data:',
      teacher_score: 'Punkty:',
      teacher_grade: 'Ocena:',
      teacher_col_num: 'Nr',
      teacher_col_inf: 'Bezokolicznik',
      teacher_col_past: 'Past simple',
      teacher_col_pp: 'Past participle',
      teacher_col_cs: 'Po polsku',
      teacher_instr_inf2: 'Uzupełnij czas przeszły (past simple) i imiesłów bierny (past participle).',
      teacher_instr_cs3: 'Uzupełnij wszystkie trzy formy czasownika na podstawie polskiego tłumaczenia.',
      teacher_instr_missing: 'Uzupełnij brakującą formę w każdym wierszu.',
      teacher_instr_choice: 'Zakreśl poprawną parę form (past simple – past participle).',
      teacher_domain: 'czasowniki.pl',
      teacher_groups_label: 'Grupy: ',
      teacher_groups_mix: function (g) { return 'mieszanka z ' + g + ' grup'; },
      teacher_footer: 'czasowniki.pl — aplikacja, z którą twoja klasa nauczy się czasowników nieregularnych',
      teacher_key_correct: 'Poprawne odpowiedzi (przy czasownikach z kilkoma formami każda z podanych jest poprawna):',
      teacher_limit_print: function (txt) { return '⏱ limit czasu: ' + txt; },
      teacher_limit_print_word: function (txt) { return '⏱ ' + txt + ' na czasownik'; },

      quiz_cs3_hint: 'Uzupełnij wszystkie trzy formy po angielsku',

      // ---- Test cyfrowy (link + kod o oddaniu pracy) -------------------------
      dt_copied: 'Link skopiowany 📋',
      dt_copy_fail: 'Kopiowanie się nie udało — zaznacz link i skopiuj ręcznie.',
      dt_premium_blocked: 'Wybrane grupy wykraczają poza wersję bezpłatną — odblokuj Premium albo wybierz tylko darmowe grupy.',

      dt_intro_sub: function (n) {
        return n + ' ' + pl(n, 'pytanie', 'pytania', 'pytań') + ' · po ukończeniu dostaniesz kod dla nauczyciela';
      },
      dt_name_missing: 'Wpisz imię i nazwisko, żeby nauczyciel wiedział, czyja to praca.',
      // „próba" jest rodzaju żeńskiego → „twoja … próba"
      dt_attempt_note: function (n) {
        return n > 1 ? 'To twoja ' + n + '. próba — nauczyciel zobaczy to w kodzie.' : '';
      },

      // Idzie wprost do kodu o oddaniu pracy. Suma kontrolna liczy się tylko
      // z danych, a parser bierze stąd samą liczbę — język nie psuje weryfikacji.
      dt_code_attempt: function (n) { return n + '. próba'; },
      dt_code_copied: 'Kod skopiowany 📋',
      dt_bad_link: 'Link do testu jest uszkodzony albo już nieaktualny. Poproś nauczyciela o nowy.',

      dt_verify_col_name: 'Imię i nazwisko',
      dt_verify_col_score: 'Wynik',
      dt_verify_col_attempt: 'Próba',
      dt_verify_col_state: 'Status',
      dt_verify_col_wrong: 'Błędne odpowiedzi',
      dt_verify_timeout: 'Upłynął limit czasu — test został oddany automatycznie',
      dt_time_up: '⏱ Czas minął — test został oddany.',
      // Trvání se skládá zvlášť (dtDuration) a vkládá se i do tiskové hlavičky,
      // proto MIANOWNIK („1 minuta“, ne „1 minutę“) a věty s dvojtečkou —
      // vazba „masz…“ by u téhož řetězce vyžadovala biernik. Viz docs/i18n.md.
      dt_secs: function (s) { return s + ' ' + pl(s, 'sekunda', 'sekundy', 'sekund'); },
      dt_mins: function (m) { return m + ' ' + pl(m, 'minuta', 'minuty', 'minut'); },
      dt_limit_note_test: function (txt) { return '⏱ Limit na cały test: ' + txt + '.'; },
      dt_limit_note_word: function (txt) {
        return '⏱ Limit na każdy czasownik: ' + txt + ' — potem pytanie się zamknie.';
      },
      dt_verify_no_mistakes: 'bez błędu',
      dt_verify_ok: '✅ prawidłowy',
      dt_verify_bad: '❌ nie zgadza się',
      dt_verify_verified: 'imię z konta Google',
      dt_verify_empty: 'Wklej przynajmniej jeden kod.',
      dt_verify_no_test: 'Wklej kod testu — albo od razu link, który wysłałeś(-aś) uczniom. Na jego podstawie sprawdzane są kody.',
      dt_verify_summary: function (ok, total) { return 'Prawidłowych ' + ok + ' z ' + total; },
      dt_verify_blank: 'nie wypełniono',
      // Jde do atributu title="…" — bez uvozovek uvnitř.
      dt_verify_bad_hint: 'Kod nie pasuje do żadnego testu utworzonego na tym urządzeniu. Sprawdź, czy w polu powyżej jest ten test, z którego pochodzi kod.',

      // ---- Odliczanie przed startem zadanego testu ---------------------------
      dt_countdown_ready: 'Przygotuj się…',
      dt_countdown_go: 'Powodzenia! 🍀',

      // Czas przeszły w polszczyźnie ma rodzaj — pack trzyma konwencję „(-aś)”
      // (por. toast_resume), żeby tekst pasował do uczennicy i ucznia.
      review_typed: function (s) { return 'Twoja odpowiedź: ' + s; },
      review_skipped: 'Nie zdążyłeś(-aś) odpowiedzieć',
    },

    // ---- Překlady dat (localizeData v app.js) -------------------------------
    data: {
      sections: {
        '1.0.0': 'Wszystkie 3 formy są różne',
        '2.0.0': 'Dwie formy są takie same',
        '3.0.0': 'Wszystkie 3 formy są takie same',
      },
      groups: {
        '1.1.0':  { pattern: 'I → A → U', rule: 'Litera I z bezokolicznika zmienia się w past simple na A, a w past participle na U.' },
        '1.2.1':  { pattern: 'OW → EW → OWN', rule: 'Końcówka –OW (–AW) z bezokolicznika zmienia się w past simple na –EW, a w past participle na –OWN (–AWN). Czasownik FLY ma inny bezokolicznik.' },
        '1.2.3':  { pattern: 'I → O → I+EN', rule: 'Bezokolicznikowe -I- zmienia się w past simple na -O-, a w past participle wraca do -I- i dochodzi końcówka –EN. Wymowa -I- w bezokoliczniku i w imiesłowie jest różna.' },
        '1.2.4a': { pattern: 'samogłoska → zmiana → bezok.+EN', rule: 'W past simple zmienia się samogłoska. W past participle samogłoska jest taka sama jak w bezokoliczniku, ale forma kończy się na –EN.' },
        '1.2.4b': { pattern: 'większe zmiany w past simple', rule: 'Zasady jak w poprzedniej grupie, ale w past simple zachodzą większe zmiany.' },
        '1.2.5':  { pattern: 'AKE → OOK → AKEN', rule: 'Końcowe –AKE z bezokolicznika zmienia się w past simple na –OOK, a w past participle na –AKEN.' },
        '1.2.6':  { pattern: 'E (O) → O → O+EN', rule: 'Czasowniki mają w past simple w środku -O-, a forma kończy się na –E. W past participle znów -O- w środku i końcówka –EN.' },
        '1.2.7':  { pattern: 'O w środku', rule: 'Czasowniki mają w past simple w środku -O-. W past participle znów -O- w środku i końcówka –EN. Imiesłów czytamy krótko.' },
        '1.2.8':  { pattern: 'I → <s>E</s> → I+EN', rule: 'Bezokolicznik ma w środku -I-, które zostaje we wszystkich formach. Końcowe –E znika w past simple. Past participle kończy się na –EN i podwaja literę w środku.' },
        '1.2.9':  { pattern: 'EAR → ORE → ORN', rule: 'Końcowe –EAR z bezokolicznika zmienia się w past simple na –ORE, a w past participle na –ORN.' },
        '1.2.10': { pattern: 'bez reguły', rule: 'Wszystkie trzy formy są różne i nie ma tu żadnych dalszych reguł.' },
        '2.1.1':  { pattern: 'EE/EA → E → T', rule: '-EE- (ewentualnie -EA-) z bezokolicznika zmienia się w past simple i past participle na -E-. Obie formy kończą się na –T.' },
        '2.1.2':  { pattern: 'EA zostaje, czytamy krótko → T', rule: '-EA- w pisowni się nie zmienia. W formach nieregularnych piszemy -EA-, ale czytamy krótko. Formy przeszłe kończą się na –T.' },
        '2.1.3':  { pattern: '→ OUGHT / AUGHT', rule: 'Formy nieregularne kończą się na –OUGHT lub –AUGHT.' },
        '2.1.4':  { pattern: 'D → T', rule: 'Końcowe –D z bezokolicznika zmienia się w formach nieregularnych na –T.' },
        '2.1.5':  { pattern: '→ T (często też regularne)', rule: 'Grupa czasowników, których formy nieregularne kończą się na –T. Często mogą być też regularne.' },
        '2.2.1':  { pattern: 'EED → ED', rule: 'Bezokolicznikowa końcówka –EED zmienia się na –ED.' },
        '2.2.2':  { pattern: 'AY → AID', rule: 'Końcówka –AY zmienia się na –AID. Wymowa jest regularna. Uwaga na wymowę SAID!' },
        '2.2.3':  { pattern: 'ELL → OLD', rule: 'Bezokolicznikowa końcówka –ELL zmienia się na –OLD.' },
        '2.2.4':  { pattern: '→ D (bez reguły)', rule: 'Grupa czasowników, których formy nieregularne kończą się na –D. Więcej reguł tu nie ma.' },
        '2.3.1':  { pattern: 'I → U', rule: '-I- z bezokolicznika zmienia się w formach nieregularnych na -U-.' },
        '2.3.2':  { pattern: 'zmiana samogłoski, bez reguły', rule: 'Kategoria „cała reszta". Past simple i past participle są takie same, zmienia się samogłoska. Niektóre czasowniki bywają też regularne.' },
        '2.4.0':  { pattern: 'bezok. = pp', rule: 'Ostatnia kategoria dwóch identycznych form. Zazwyczaj bezokolicznik i past participle.' },
        '3.0.0':  { pattern: 'bezok. = past = pp', rule: 'Wszystkie trzy formy są identyczne. Niektóre czasowniki mogą być też regularne.' },
      },
      verbs: {
        // 1.1.0
        begin: 'zaczynać', drink: 'pić', ring: 'dzwonić', sing: 'śpiewać',
        sink: 'tonąć, opadać', stink: 'śmierdzieć', swim: 'pływać',
        // 1.2.1
        blow: 'dmuchać, wiać', grow: 'rosnąć', know: 'znać, wiedzieć',
        throw: 'rzucać (czymś)', draw: 'rysować, ciągnąć', fly: 'latać',
        // 1.2.3
        drive: 'prowadzić (auto)', ride: 'jeździć', rise: 'wznosić się', write: 'pisać',
        // 1.2.4a
        fall: 'padać, upadać', forgive: 'wybaczać', give: 'dawać',
        // 1.2.4b
        be: 'być', eat: 'jeść', see: 'widzieć',
        // 1.2.5
        shake: 'trząść, potrząsać', take: 'brać',
        // 1.2.6
        break: 'łamać, tłuc', choose: 'wybierać', freeze: 'zamarzać, mrozić',
        speak: 'mówić (w jakimś języku), rozmawiać', steal: 'kraść', wake: 'budzić (się)',
        // 1.2.7 (get też w 2.3.2 — jeden klíč stačí)
        forget: 'zapominać', get: 'dostawać',
        // 1.2.8
        bite: 'gryźć', hide: 'ukrywać (się), chować',
        // 1.2.9
        swear: 'przysięgać, przeklinać', tear: 'rwać, drzeć', wear: 'nosić (ubranie)',
        // 1.2.10
        do: 'robić (czynność)', go: 'iść, jechać', lie: 'leżeć',
        // 2.1.1
        feel: 'czuć (się)', keep: 'zachowywać, trzymać (u siebie)', leave: 'wychodzić, opuszczać',
        meet: 'spotykać', sleep: 'spać', sweep: 'zamiatać',
        // 2.1.2
        deal: 'rozdawać, zajmować się', mean: 'znaczyć, mieć na myśli',
        // 2.1.3
        bring: 'przynosić', buy: 'kupować', catch: 'łapać', fight: 'walczyć, kłócić się',
        seek: 'szukać', teach: 'uczyć (kogoś)', think: 'myśleć',
        // 2.1.4
        bend: 'zginać (się)', build: 'budować', lend: 'pożyczać (komuś)',
        send: 'wysyłać', spend: 'wydawać, spędzać',
        // 2.1.5
        burn: 'palić (się), płonąć', learn: 'uczyć się', lose: 'przegrywać, gubić',
        // 2.2.1
        bleed: 'krwawić', feed: 'karmić', lead: 'prowadzić (kogoś), przewodzić',
        // 2.2.2
        lay: 'kłaść, położyć', pay: 'płacić', say: 'powiedzieć (coś)',
        // 2.2.3
        sell: 'sprzedawać', tell: 'powiedzieć (komuś), opowiadać',
        // 2.2.4
        find: 'znajdować', have: 'mieć', hear: 'słyszeć', hold: 'trzymać (w ręku)',
        read: 'czytać (uwaga na wymowę!)', stand: 'stać', understand: 'rozumieć',
        // 2.3.1
        dig: 'kopać', spin: 'wirować, kręcić (się)', stick: 'wtykać, utknąć, przyklejać',
        sting: 'żądlić, kłuć',
        // 2.3.2
        hang: 'wisieć, wieszać', light: 'zapalać, oświetlać', make: 'robić (wytwarzać), tworzyć',
        shoot: 'strzelać', sit: 'siadać, siedzieć', strike: 'uderzać (o piorunie)',
        win: 'wygrywać, zwyciężać',
        // 2.4.0
        become: 'stawać się (kimś)', come: 'przychodzić, przyjeżdżać', run: 'biegać',
        // 3.0.0
        bet: 'zakładać się, obstawiać', cost: 'kosztować', cut: 'ciąć, kroić',
        hit: 'uderzać, trafiać', hurt: 'ranić, boleć', let: 'pozwalać', put: 'stawiać, wkładać',
        quit: 'rzucać (pracę, nałóg), kończyć', set: 'ustawiać, nastawiać', shut: 'zamykać',
        spread: 'rozprzestrzeniać, rozsmarowywać', upset: 'denerwować, martwić',
      },
    },
  };
})();
