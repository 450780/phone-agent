// Server messages (API errors, push notifications) in the language set by LANGUAGE.
import { language, type Lang } from "./settings.mts"

type Msg = string | ((...a: any[]) => string)

const MESSAGES: Record<Lang, Record<string, Msg>> = {
  en: {
    missingVar: (name: string) => `${name} is not set in Netlify.`,
    wrongPassword: "Wrong password.",
    invalidId: "Invalid ID.",
    noRecording: "No recording for this call.",
    invalidNumber: "Invalid number (French number expected, e.g. 01 99 00 12 34).",
    missionTooShort: "The mission is too short.",
    missionTooLong: (max: number) => `The mission exceeds ${max} characters.`,
    invalidTag: "Invalid tag.",
    invalidDate: "Invalid schedule date.",
    pickFuture: "Pick a time in the future (at least 1 min).",
    max30Days: "Scheduling is limited to 30 days.",
    invalidDays: "Invalid opening days.",
    closedDay: "This day is marked closed.",
    dailyLimit: (n: number) => `Limit of ${n} calls per day reached.`,
    noResponse: (label: string) => `${label} is not responding.`,
    timeout: (label: string, s: number) => `${label}: no response within ${s} s`,
    unreachable: (label: string) => `${label}: unreachable`,
    twilioMissing: "Twilio credentials missing",
    vapidMissing: "VAPID keys missing in Netlify.",
    invalidSubscription: "Invalid subscription.",
    pushRefused: (code?: number) => `Rejected by the push service${code ? ` (${code})` : ""}.`,
    pushOnTitle: "🔔 Notifications on",
    pushOnBody: "You will be notified at the end of each call.",
    callEnded: "Call ended",
    // Call statuses (same codes as the page)
    voicemail: "Voicemail",
    busy: "Busy",
    no_answer: "No answer",
    failed: "Failed",
    not_reached: "Not reached",
    success: "Succeeded",
    ended: "Ended",
  },
  fr: {
    missingVar: (name: string) => `${name} n'est pas défini dans Netlify.`,
    wrongPassword: "Mot de passe incorrect.",
    invalidId: "Identifiant invalide.",
    noRecording: "Pas d'enregistrement pour cet appel.",
    invalidNumber: "Numéro invalide (numéro français attendu, ex. 01 99 00 12 34).",
    missionTooShort: "La mission est trop courte.",
    missionTooLong: (max: number) => `La mission dépasse ${max} caractères.`,
    invalidTag: "Tag invalide.",
    invalidDate: "Date de programmation invalide.",
    pickFuture: "Choisis une heure dans le futur (au moins 1 min).",
    max30Days: "Programmation limitée à 30 jours.",
    invalidDays: "Jours d'ouverture invalides.",
    closedDay: "Ce jour est marqué fermé.",
    dailyLimit: (n: number) => `Limite de ${n} appels par jour atteinte.`,
    noResponse: (label: string) => `${label} ne répond pas.`,
    timeout: (label: string, s: number) => `${label} : pas de réponse en ${s} s`,
    unreachable: (label: string) => `${label} : injoignable`,
    twilioMissing: "Identifiants Twilio manquants",
    vapidMissing: "Clés VAPID absentes dans Netlify.",
    invalidSubscription: "Abonnement invalide.",
    pushRefused: (code?: number) => `Envoi refusé par le service de push${code ? ` (${code})` : ""}.`,
    pushOnTitle: "🔔 Notifications activées",
    pushOnBody: "Tu seras prévenu à la fin de chaque appel.",
    callEnded: "Appel terminé",
    voicemail: "Répondeur",
    busy: "Occupé",
    no_answer: "Pas de réponse",
    failed: "Échec",
    not_reached: "Non abouti",
    success: "Réussi",
    ended: "Terminé",
  },
}

export function t(key: string, ...args: any[]): string {
  const m = MESSAGES[language()][key] ?? MESSAGES.en[key] ?? key
  return typeof m === "function" ? m(...args) : m
}
