// Settings read from Netlify environment variables (Site configuration → Environment variables).
// Nothing personal lives in the code: agent, phone number, tags and card cap come from here.
//
//   LANGUAGE             interface and server messages: "en" (default) or "fr"
//   ELEVENLABS_AGENT_ID  ElevenLabs agent that places the calls (agent_…)
//   ELEVENLABS_PHONE_ID  ElevenLabs phone number used as caller (phnum_…)
//   CALL_TAGS            (optional) tags shown above the call form, comma-separated
//   CARD_LIMIT           (optional) spending cap shown under each credit tile, e.g. "5 €"
//   TIME_ZONE            (optional) IANA time zone of the daily cap and voicemail retries, default Europe/Paris
//   MAX_CALLS_PER_DAY    (optional) daily call limit, default 20

export type Lang = "en" | "fr"

const env = (k: string) => Netlify.env.get(k)?.trim() || ""

export const language = (): Lang => (env("LANGUAGE").toLowerCase().startsWith("fr") ? "fr" : "en")
export const timeZone = () => env("TIME_ZONE") || "Europe/Paris"
export const agentId = () => env("ELEVENLABS_AGENT_ID") || null
export const phoneId = () => env("ELEVENLABS_PHONE_ID") || null
export const maxCallsPerDay = () => Number(env("MAX_CALLS_PER_DAY")) || 20

const DEFAULT_TAGS: Record<Lang, string[]> = {
  en: ["Doctor", "Dentist", "Pharmacy", "Vet", "Restaurant", "Shop", "Hairdresser", "Garage", "Tradesman", "Delivery", "Admin", "Bank", "Insurance", "Work", "Friend", "Family"],
  fr: ["Médecin", "Dentiste", "Pharmacie", "Vétérinaire", "Restaurant", "Commerce", "Coiffeur", "Garage", "Artisan", "Livraison", "Admin", "Banque", "Assurance", "Travail", "Ami", "Famille"],
}

// Same rule as the call API (normalizeTag): letters, space, apostrophe, hyphen, 24 characters max
export const TAG_RE = /^[\p{L}' -]{1,24}$/u

export function tags(): string[] {
  const list = env("CALL_TAGS").split(",").map((t) => t.trim()).filter((t) => TAG_RE.test(t))
  return list.length ? [...new Set<string>(list)] : DEFAULT_TAGS[language()]
}

// Settings the page needs (sent with /api/usage, behind the password)
export const pageSettings = () => ({ language: language(), tags: tags(), cardLimit: env("CARD_LIMIT").slice(0, 20) || null })
