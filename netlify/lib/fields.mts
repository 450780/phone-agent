// ElevenLabs data collection fields (data_collection_results), shared by /api/usage, the call log and notifications.
// The agent fills one field, "result" (one short line). Other fields keep their readable id,
// otherwise the start of their description.

// Older agents name the field "resultat" (French): read as "result"
const ALIASES: Record<string, string> = { resultat: "result" }

export function fieldName(key: string, item: any): string {
  const ids = [item?.name, item?.data_collection_id, key].filter(Boolean).map(String)
  const readable = ids.find((id) => /^[a-z][a-z_]*$/.test(id) && !id.startsWith("aitem"))
  if (readable) return ALIASES[readable] ?? readable
  const desc = String(item?.json_schema?.description ?? "")
  if (/^(call result|résultat de l'appel)/i.test(desc)) return "result"
  const short = desc.split(/[.:;(]/)[0].trim().split(/\s+/).slice(0, 4).join(" ").toLowerCase()
  return short || "info"
}

export function extractFields(dc: Record<string, any>): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const k of Object.keys(dc ?? {})) {
    const raw = dc[k]?.value
    if (raw == null) continue
    const v = String(raw).trim()
    if (v === "" || v.toLowerCase() === "null") continue
    const name = fieldName(k, dc[k])
    fields[name] = fields[name] ? `${fields[name]}\n${v}` : v
  }
  return fields
}

// Failure read from "result": ElevenLabs' evaluation (call_successful) often marks as "success"
// a call that reached voicemail, got no answer or was cut off. We look at the first item (before "·"),
// where the agent writes the reason for the failure. Used by callState below (call log and notifications).
// Patterns in French and English.
export const RE_VOICEMAIL = /r.?.?pondeur|messagerie|bo[iî]te vocale|serveur vocal|message vocal|voicemail|voice mail|answering machine|automated (menu|system)/i
export const RE_NOT_REACHED = /pas de r.?.?ponse|sans r.?.?ponse|aucune r.?.?ponse|ne r.?.?pond pas|n'a pas r.?.?pondu|injoignable|interrompu|appel coup|communication coup|ligne coup|raccroch|ligne occup|^occup|[ée]chec|faux num|num.?.?ro (non attribu|invalide|erron|inexistant)|personne n'a d.?.?croch|pas d.?.?croch|no answer|no response|not answer|didn'?t answer|unreachable|interrupted|call (dropped|cut)|hung up|line busy|^busy|failed|wrong number|number (not in service|invalid|disconnected)|nobody picked up|no one picked up/i

export type Failure = "voicemail" | "not_reached"

export function resultFailure(result: unknown): Failure | null {
  const first = String(result ?? "").split(/·|\n/)[0].trim()
  if (!first || first.length > 80) return null
  if (RE_VOICEMAIL.test(first)) return "voicemail"
  if (RE_NOT_REACHED.test(first)) return "not_reached"
  return null
}

// Voicemail or automated system: Twilio result "voicemail", "Voicemail detection" tool
// triggered by the agent (it also hangs up on "press 1" menus and repeated messages),
// or a "result" that says so.
export function isVoicemail(d: any): boolean {
  if (d?.metadata?.phone_call?.call_result === "voicemail") return true
  if (/voicemail/i.test(String(d?.metadata?.termination_reason ?? ""))) return true
  const turns = Array.isArray(d?.transcript) ? d.transcript : []
  if (turns.some((t: any) => (t?.tool_calls ?? []).some((c: any) => /voicemail/i.test(String(c?.tool_name ?? ""))))) return true
  return resultFailure(extractFields(d?.analysis?.data_collection_results ?? {}).result) === "voicemail"
}

// Dynamic variable sent with the call (older calls used French names: essai, jours)
const LEGACY_VARS: Record<string, string> = { attempt: "essai", days: "jours" }
export function dynamicVar(d: any, name: string): unknown {
  const v = d?.conversation_initiation_client_data?.dynamic_variables ?? {}
  return v[name] ?? (LEGACY_VARS[name] ? v[LEGACY_VARS[name]] : undefined)
}

// ElevenLabs conversation statuses of a call not finished yet
export const RUNNING = ["initiated", "in-progress", "processing"]

// A call nobody picks up never opens a conversation: ElevenLabs leaves it "initiated" (0 s) forever.
// It is over as soon as the line gives a final result, or INITIATED_MAX_S after its start
// (a phone rings about one minute at most).
export const INITIATED_MAX_S = 10 * 60
const LINE_FAILURES = ["no_answer", "busy", "failed"]
export function isRunning(status: unknown, callResult: unknown, start: unknown, now = Date.now()): boolean {
  if (!RUNNING.includes(String(status ?? ""))) return false
  if (status !== "initiated") return true
  if (LINE_FAILURES.includes(String(callResult ?? ""))) return false
  return !(Number(start) > 0 && now / 1000 - Number(start) > INITIATED_MAX_S)
}
// Same rule from a row of the conversation list (c) and/or a conversation detail (d)
export const callRunning = (c: any, d: any, now = Date.now()): boolean =>
  isRunning(d?.status ?? c?.status, d?.metadata?.phone_call?.call_result, c?.start_time_unix_secs ?? d?.metadata?.start_time_unix_secs, now)

// Nobody picked up: line result "no_answer", or left "initiated" without any line result (see isRunning).
// Only for a finished call (callRunning false). Busy and failed lines are not included.
export function isNoAnswer(d: any): boolean {
  const r = d?.metadata?.phone_call?.call_result
  return r === "no_answer" || (d?.status === "initiated" && !LINE_FAILURES.includes(String(r ?? "")) && !d?.metadata?.call_duration_secs)
}
// Picked up but no real exchange: the person never spoke (picked up and hung up), or the call was cut off
// before any answer. Deliberately strict, so nobody is called again after a real exchange: no retry when "result"
// holds answers or questions, when the person refused or asked to be called back, or for a wrong number.
const RE_CUT_OFF = /interrompu|appel coup|communication coup|ligne coup|raccroch|interrupted|call (dropped|cut)|hung up/i
const RE_EXCHANGED = /refus|d[ée]clin|rappel|call(ed)? back|faux num|num.?.?ro|wrong number|number/i
export function isCutOff(d: any): boolean {
  if (d?.status !== "done" || d?.metadata?.phone_call?.call_result === "failed") return false
  const result = extractFields(d?.analysis?.data_collection_results ?? {}).result ?? ""
  if (result) return !/·|\n/.test(result.trim()) && result.length <= 80 && RE_CUT_OFF.test(result) && !RE_EXCHANGED.test(result)
  return Array.isArray(d?.transcript) && !d.transcript.some((x: any) => x?.role === "user" && /[\p{L}\d]/u.test(String(x?.message ?? "")))
}
// Scheduled call to place again: voicemail, nobody picked up, line busy or call cut off before any exchange
export const isRetryable = (d: any): boolean =>
  isVoicemail(d) || isNoAnswer(d) || d?.metadata?.phone_call?.call_result === "busy" || isCutOff(d)

// Status of a call, computed once here for the call log (sent by /api/usage) and the notifications.
// fromResult: the status comes from "result", which already gives the reason (not repeated under it).
export type StatusCode = "running" | "voicemail" | "busy" | "no_answer" | "failed" | "not_reached" | "success" | "none"
export type CallState = { status: string | null; callResult: string | null; callSid: string | null; durationSecs: number | null; fields: Record<string, string>; evaluation: string | null; start?: number | null }

export function callState(e: CallState): { code: StatusCode; fromResult?: true } {
  if (isRunning(e.status, e.callResult, e.start)) return { code: "running" }
  if (e.callResult === "voicemail") return { code: "voicemail" }
  if (e.callResult === "busy") return { code: "busy" }
  if (e.callResult === "no_answer") return { code: "no_answer" }
  if (e.callResult === "failed" || e.status === "failed") return { code: "failed" }
  if (e.status === "initiated" && !e.durationSecs) return { code: "no_answer" } // never picked up (see isRunning)
  if (e.callSid && !e.durationSecs) return { code: "failed" }
  const read = resultFailure(e.fields?.result)
  if (read) return { code: read, fromResult: true }
  if (e.evaluation === "success") return { code: "success" }
  if (e.evaluation === "failure") return { code: "not_reached" }
  return { code: "none" }
}

// GOAL section of a mission (shown in the call log and the notifications): from the GOAL heading
// to the next heading ("QUESTIONS:"…) or blank line, otherwise the first non-empty line.
// Accepts the English (GOAL / OBJECTIVE) and French (OBJECTIF) templates.
const GOAL_RE = /^(GOAL|OBJECTIVE|OBJECTIF)\s*:\s*/i
export function goal(m: unknown): string {
  const ls = String(m ?? "").split("\n").map((l) => l.trim())
  while (ls.length && !ls[0]) ls.shift()
  if (!GOAL_RE.test(ls[0] || "")) return ls[0] || ""
  const out = [ls[0].replace(GOAL_RE, "")]
  for (const l of ls.slice(1)) {
    if (!l || /^[A-ZÀ-ÖØ-Þ0-9' ,/-]{3,}\s*:/.test(l)) break
    out.push(l)
  }
  return out.filter(Boolean).join(" ")
}
