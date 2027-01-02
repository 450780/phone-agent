// Page texts in English and French. The language comes from the LANGUAGE setting (server),
// sent with /api/usage and remembered in the browser; before the first answer, the browser's language.
const I18N = {
  en: {
    locale: "en-GB",
    credits: "Credits", password: "Password", open: "Open", refresh: "Refresh",
    bellAria: "Turn on notifications", bellOn: "Notifications on (tap: turn off)", bellOff: "Turn on end-of-call notifications",
    tagsAria: "Call tag (optional)", customTag: "Custom tag", other: "+ Other",
    number: "Number", clear: "Clear", paste: "Paste",
    missionPlaceholder: "Describe your call to Claude, in your call-missions project, and paste here the mission it writes.",
    now: "Now", schedule: "Schedule", call: "Call", callAt: "Call date and time",
    daysAria: "Opening days (automatic retry)", during: "for", spanTitle: "Keep trying for", span1: "1 day", span3: "3 days", span7: "1 week", span14: "2 weeks", perDayTitle: "Calls per day, one hour apart", perDay: (n) => `${n}×/day`, howTitle: "How it works", howAria: "How automatic retry works",
    daysHelp: "Voicemail, no answer, busy or cut off → called again. As soon as someone answers, it stops.<br>3 days = 3 days that are on. 2× to 4×/day: one hour apart.<br>Call that cannot be placed (ElevenLabs not responding) → postponed.",
    retryOn: "Call again if nobody answers", hangUp: "Hang up", hangUpConfirm: (who) => `Hang up the call to ${who}? It will not be called again.`, hangUpNoNumber: "Hang up this call? It will not be called again.",
    planOne: (d, h) => `A single call, ${d} at ${h}`, planDay: (d, h, n) => `${d} at ${h} · ${n} calls max`,
    planDays: (d, h, n, end, all) => `${d} at ${h}, then every day${all ? "" : " that is on"} until ${end} · ${n} calls max`,
    until: (d) => `until ${d}`,
    dayLetters: ["M", "T", "W", "T", "F", "S", "S"],
    dayNames: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    log: "Log", filterAria: "Filter the log", all: "All", succeeded: "Succeeded", failures: "Failures", scheduled: "Scheduled",
    scheduledN: (n) => `Scheduled ${n}`, noScheduled: "No scheduled call.", more: "Show more",
    creditsAria: "Credits left", capTitle: "Virtual card spending cap", cap: (v) => `Cap ${v}`,
    planTitle: "ElevenLabs plan", planEnds: (p, d) => `${p} · ends ${d}`,
    modelsAria: "AI models used", claudeTitle: "Writing missions: open Claude Projects",
    llmTitle: "Conversation: open the agent in ElevenLabs", systemPrompt: "System prompt",
    ttsRank: "Text-to-speech benchmark rank", stsRank: "Speech-to-speech benchmark rank",
    rtTitle: "Speech-to-speech ranking (Artificial Analysis)",
    switchTitle: "Alternative not active: Eleven Realtime v1 Max", switchAria: "Show the alternative not active: Eleven Realtime v1 Max",
    analysisTitle: "Call summary: open the analysis in ElevenLabs", summaryType: "LLM · summary",
    rankLegend: "* benchmark rank",
    voice: "voice", ttsType: "TTS", ttsTitle: (v) => `Text-to-speech${v ? " · " + v : ""}: text-to-speech ranking (Artificial Analysis)`,
    llmType: "LLM · conversation",
    offline: "offline", offlineMsg: "Offline.", wrongPassword: "Wrong password.", error: (n) => `Error ${n}`,
    running: "Running…", voicemail: "Voicemail", busy: "Busy", no_answer: "No answer", failed: "Failed", not_reached: "Not reached", success: "Succeeded",
    browser: "browser", defaultCall: "Call", transcriptTitle: "Transcript and recording",
    retry: "Retry", pause: "Pause", listen: "Listen", download: "Download", filePrefix: "call",
    attemptTitle: (n) => `attempt ${n}`,
    today: "Today", yesterday: "Yesterday", runningDay: "Running",
    noCalls: "No call yet.", noCallsFilter: "No call in this filter.",
    prefilled: "Form filled in: check it, then call.",
    loadingMission: "Loading the mission…",
    missionIncomplete: "Full mission unavailable: only its start was filled in, complete it before calling.",
    elTitle: (used, limit, reset) => `ElevenLabs: ${used} / ${limit} credits used` + (reset ? ` · reset on ${reset}` : ""),
    twTitle: (spent) => `Twilio: ${spent} spent this month`,
    cancel: "Cancel", clearFailed: "Clear", scheduledLabel: "Scheduled",
    openingDays: "Opening days", noRetry: "No automatic retry", postponed: "Postponed:", attemptsMax: "Max attempts",
    clipboardEmpty: "Clipboard is empty.", pasteRefused: "Paste blocked by the browser: long-press in the field, then Paste.",
    enterNumber: "Enter a number.", writeMission: "Write the mission.", missionTooLong: (n) => `Mission too long (${n} characters max).`,
    pickDate: "Pick the date and time.", closedDay: "This day is marked closed.",
    confirmAt: (w) => `Confirm: ${w}`, confirmCall: (to) => `Confirm the call to ${to}`,
    scheduling: "Scheduling…", launching: "Placing the call…",
    scheduledFor: (w) => `Call scheduled for ${w} (within 5 min).`, launched: "Call placed. The result will show in the log.", retryNotSaved: "Call placed, but the automatic retry could not be saved.",
    disableNotif: "Turn off notifications on this device?",
    notifDenied: "Notifications blocked. To allow them again: Settings › Notifications › this app.",
    vapidMissing: "VAPID keys missing on the server (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY).",
    subscribeRefused: "Subscription refused by the browser.",
  },
  fr: {
    locale: "fr-FR",
    credits: "Crédits", password: "Mot de passe", open: "Ouvrir", refresh: "Actualiser",
    bellAria: "Activer les notifications", bellOn: "Notifications activées (appui : désactiver)", bellOff: "Activer les notifications de fin d'appel",
    tagsAria: "Tag de l'appel (facultatif)", customTag: "Tag personnalisé", other: "+ Autre",
    number: "Numéro", clear: "Effacer", paste: "Coller",
    missionPlaceholder: "Ouvre l'app Claude, va dans ton projet de missions et décris ton appel. Colle ici la mission qu'il rédige.",
    now: "Maintenant", schedule: "Programmer", call: "Appeler", callAt: "Date et heure de l'appel",
    daysAria: "Jours d'ouverture (reprise automatique)", during: "pendant", spanTitle: "Durée des rappels", span1: "1 jour", span3: "3 jours", span7: "1 semaine", span14: "2 semaines", perDayTitle: "Appels par jour, à 1 h d'intervalle", perDay: (n) => `${n}×/jour`, howTitle: "Fonctionnement", howAria: "Fonctionnement des rappels",
    daysHelp: "Répondeur, pas de réponse, occupé ou coupé → rappel. Dès que quelqu'un répond, tout s'arrête.<br>3 jours = 3 jours allumés. 2× à 4×/jour : à 1 h d'intervalle.<br>Appel impossible à lancer (ElevenLabs ne répond pas) → reporté.",
    retryOn: "Rappeler si personne ne répond", hangUp: "Raccrocher", hangUpConfirm: (who) => `Raccrocher l'appel au ${who} ? Il ne sera pas relancé.`, hangUpNoNumber: "Raccrocher cet appel ? Il ne sera pas relancé.",
    planOne: (d, h) => `Un seul appel, ${d} à ${h}`, planDay: (d, h, n) => `${d} à ${h} · ${n} appels max`,
    planDays: (d, h, n, end, all) => `${d} à ${h}, puis chaque jour${all ? "" : " allumé"} jusqu'au ${end} · ${n} appels max`,
    until: (d) => `jusqu'au ${d}`,
    dayLetters: ["L", "M", "M", "J", "V", "S", "D"],
    dayNames: ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"],
    log: "Journal", filterAria: "Filtrer le journal", all: "Tous", succeeded: "Réussis", failures: "Échecs", scheduled: "Programmés",
    scheduledN: (n) => `Programmés ${n}`, noScheduled: "Aucun appel programmé.", more: "Voir plus",
    creditsAria: "Crédits restants", capTitle: "Plafond de la carte virtuelle", cap: (v) => `Plafond ${v}`,
    planTitle: "Offre ElevenLabs", planEnds: (p, d) => `${p} · fin le ${d}`,
    modelsAria: "Modèles IA utilisés", claudeTitle: "Rédaction des missions : ouvrir les Projets Claude",
    llmTitle: "Conversation : ouvrir l'agent dans ElevenLabs", systemPrompt: "Prompt System",
    ttsRank: "Position au benchmark text-to-speech", stsRank: "Position au benchmark speech-to-speech",
    rtTitle: "Classement speech-to-speech (Artificial Analysis)",
    switchTitle: "Alternative non activée : Eleven Realtime v1 Max", switchAria: "Afficher l'alternative non activée : Eleven Realtime v1 Max",
    analysisTitle: "Résumé de l'appel : ouvrir l'analyse dans ElevenLabs", summaryType: "LLM · résumé",
    rankLegend: "* position benchmark",
    voice: "voix", ttsType: "TTS", ttsTitle: (v) => `Synthèse vocale${v ? " · " + v : ""} : classement text-to-speech (Artificial Analysis)`,
    llmType: "LLM · conversation",
    offline: "hors ligne", offlineMsg: "Hors ligne.", wrongPassword: "Mot de passe incorrect.", error: (n) => `Erreur ${n}`,
    running: "En cours…", voicemail: "Répondeur", busy: "Occupé", no_answer: "Pas de réponse", failed: "Échec", not_reached: "Non abouti", success: "Réussi",
    browser: "navigateur", defaultCall: "Appel", transcriptTitle: "Transcription et enregistrement",
    retry: "Relancer", pause: "Pause", listen: "Écouter", download: "Télécharger", filePrefix: "appel",
    attemptTitle: (n) => `${n}e essai`,
    today: "Aujourd'hui", yesterday: "Hier", runningDay: "En cours",
    noCalls: "Aucun appel pour l'instant.", noCallsFilter: "Aucun appel dans ce filtre.",
    prefilled: "Formulaire pré-rempli : vérifie puis appelle.",
    loadingMission: "Chargement de la mission…",
    missionIncomplete: "Mission complète indisponible : seul son début a été repris, complète-la avant d'appeler.",
    elTitle: (used, limit, reset) => `ElevenLabs : ${used} / ${limit} crédits utilisés` + (reset ? ` · remise à zéro le ${reset}` : ""),
    twTitle: (spent) => `Twilio : ${spent} dépensés ce mois`,
    cancel: "Annuler", clearFailed: "Effacer", scheduledLabel: "Programmé",
    openingDays: "Jours d'ouverture", noRetry: "Sans reprise automatique", postponed: "Reporté :", attemptsMax: "Essais max",
    clipboardEmpty: "Presse-papiers vide.", pasteRefused: "Collage refusé par le navigateur : appui long dans le champ puis Coller.",
    enterNumber: "Indique un numéro.", writeMission: "Écris la mission.", missionTooLong: (n) => `Mission trop longue (${n} caractères max).`,
    pickDate: "Choisis la date et l'heure.", closedDay: "Ce jour est marqué fermé.",
    confirmAt: (w) => `Confirmer : ${w}`, confirmCall: (to) => `Confirmer l'appel au ${to}`,
    scheduling: "Programmation…", launching: "Lancement de l'appel…",
    scheduledFor: (w) => `Appel programmé pour ${w} (à 5 min près).`, launched: "Appel lancé. Le résultat apparaîtra dans le journal.", retryNotSaved: "Appel lancé, mais la relance automatique n'a pas pu être enregistrée.",
    disableNotif: "Désactiver les notifications sur cet appareil ?",
    notifDenied: "Notifications refusées. Pour les réactiver : Réglages › Notifications › cette app.",
    vapidMissing: "Clés VAPID absentes sur le serveur (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY).",
    subscribeRefused: "Abonnement refusé par le navigateur.",
  },
};

const LANG_KEY = "va-lang";
let lang = (() => {
  try { const s = localStorage.getItem(LANG_KEY); if (s === "en" || s === "fr") return s; } catch {}
  return /^fr\b/i.test(navigator.language || "") ? "fr" : "en";
})();

// t("key") or t("key", ...args) for texts that take values
function t(key, ...args) {
  const v = I18N[lang][key] ?? I18N.en[key] ?? key;
  return typeof v === "function" ? v(...args) : v;
}

// Applies the static texts of the page (data-i18n: text, -html: trusted markup from this file, -title, -aria, -placeholder)
function applyLanguage() {
  document.documentElement.lang = lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-html]").forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); });
  document.querySelectorAll("[data-i18n-title]").forEach((el) => { el.title = t(el.dataset.i18nTitle); });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => { el.setAttribute("aria-label", t(el.dataset.i18nAria)); });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  document.querySelectorAll("#per-day option").forEach((o) => { o.textContent = t("perDay", o.value); });
  const names = t("dayNames"), letters = t("dayLetters");
  document.querySelectorAll("#days button[data-j]").forEach((b) => {
    const i = Number(b.dataset.j) - 1;
    b.textContent = letters[i]; b.title = names[i]; b.setAttribute("aria-label", names[i]);
  });
}

// Changes the language (setting received from the server); returns true if it changed
function setLanguage(l) {
  if ((l !== "en" && l !== "fr") || l === lang) return false;
  lang = l;
  try { localStorage.setItem(LANG_KEY, l); } catch {}
  applyLanguage();
  return true;
}

applyLanguage();
