// Phone agent dashboard. Texts: t() from i18n.js.
const PW_KEY = "va-password";
const $ = (id) => document.getElementById(id);
// In the installed app (home screen), the password is kept in localStorage
// so it need not be typed again when iOS closes the app; in a browser, in sessionStorage.
const installed = (() => {
  try { return matchMedia("(display-mode: standalone)").matches || navigator.standalone === true; } catch { return false; }
})();
const area = () => (installed ? localStorage : sessionStorage);
const forget = (key) => { for (const s of ["sessionStorage", "localStorage"]) try { window[s].removeItem(key); } catch {} };
const store = {
  get() {
    try {
      return (installed ? localStorage.getItem(PW_KEY) : null) ?? sessionStorage.getItem(PW_KEY);
    } catch { return null; }
  },
  set(v) { try { area().setItem(PW_KEY, v); } catch {} },
  clear() {
    forget(PW_KEY);
    memo.clear();
  },
};
// Last /api/usage response, shown as soon as the page opens, then replaced by the fresh one
const DATA_KEY = "va-data";
const memo = {
  get() {
    try { const s = area().getItem(DATA_KEY); return s ? JSON.parse(s) : null; } catch { return null; }
  },
  set(d) { try { area().setItem(DATA_KEY, JSON.stringify(d)); } catch {} },
  clear() { forget(DATA_KEY); },
};
let password = store.get();
let allCalls = []; // calls received (log + recent calls), newest first
let hasMore = false; // older calls left on the server ("Show more" asks for them)
const STEP = 30; // rows shown, then "Show more" adds 30 more
let shown = STEP;
let filter = "all";
const FAILS = ["voicemail", "busy", "no_answer", "failed", "not_reached"];

const loc = () => t("locale");
const nf = (n) => n == null || isNaN(n) ? "–" : Number(n).toLocaleString(loc());
const money = (n, cur = "USD", narrow = false) => n == null || isNaN(n) ? "–" : Number(n).toLocaleString(loc(), { style: "currency", currency: cur, ...(narrow ? { currencyDisplay: "narrowSymbol" } : {}) });
const dur = (s) => s == null ? "" : (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")}`);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cap = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

// Battery-style gauge: pct = share left (100 = full), it goes down as money is spent
function meter(id, pct) {
  const el = $(id), p = Math.max(0, Math.min(100, pct ?? 100));
  el.querySelector("span").style.width = p + "%";
  el.querySelectorAll("i").forEach((i) => { i.textContent = Math.round(p); }); // number only, no "%"
  el.classList.toggle("warn", p > 10 && p <= 30);
  el.classList.toggle("bad", p <= 10);
}

function showLogin(msg) {
  $("app").classList.add("hidden");
  $("login").classList.remove("hidden");
  $("login-err").textContent = msg || "";
  $("login-err").classList.toggle("hidden", !msg);
  $("pw").value = "";
  $("pw").focus();
}

function signOut() { store.clear(); password = null; showLogin(t("wrongPassword")); }

// Request to the server, with the password
const send = (path, method = "GET", body) => fetch(path, {
  method,
  headers: { "x-dashboard-password": password || "", "content-type": "application/json" },
  body: body ? JSON.stringify(body) : undefined,
  cache: "no-store",
});
// Answer of the server, or { error }
async function answer(res) {
  const d = await res.json().catch(() => ({}));
  return res.ok ? d : { error: d.error || t("error", res.status), ...(d.unsure ? { unsure: true } : {}) };
}

async function api(qs = "") {
  let res;
  try { res = await send("/api/usage" + qs); }
  catch { $("updated").textContent = t("offline"); return null; }
  if (res.status === 401) { signOut(); return null; }
  const d = await answer(res);
  if (!res.ok) { $("updated").textContent = d.error; return null; }
  return d;
}

// Status of a call, computed by the server (callState in server/lib/fields.mts): [code, css class, read from "result"]
const STATUS_CLASS = { running: "running", busy: "ko", no_answer: "ko", failed: "ko", not_reached: "ko", success: "ok" };
function status(c) {
  const code = c.state || "none";
  return [code, STATUS_CLASS[code] || "", !!c.fromResult];
}
const label = (code) => (code === "none" ? "–" : t(code));

// +33612345678 → 06 12 34 56 78
function tel(n) {
  const m = /^\+33(\d{9})$/.exec(String(n || "").replace(/\s/g, ""));
  return m ? ("0" + m[1]).replace(/(\d{2})(?=\d)/g, "$1 ") : n;
}

// Goal of the mission: computed by the server (goal in server/lib/fields.mts)
const goalOf = (c) => c.goal || String(c.mission || "").trim().split("\n")[0];

function row(c, i) {
  const [code, cls, fromResult] = status(c);
  const lbl = label(code);
  // Status shown only when it is not a success
  // (nor when the status comes from "result", which already gives the reason)
  const repeated = fromResult || (c.fields?.result || "").trim().toLowerCase() === lbl.toLowerCase();
  const st = code !== "success" && code !== "none" && !repeated ? `<span class="${cls}">${esc(lbl)}</span>` : "";
  // No number and no Twilio line: test placed from the browser
  const who = c.number ? tel(c.number) : (!c.hasLine ? t("browser") : "");
  const meta = [st, esc(who)].filter(Boolean).join(" · ");
  const f = c.fields || {};
  const lines = [];
  if (f.result) lines.push(`<strong>${esc(f.result)}</strong>`);
  Object.keys(f).filter((k) => k !== "result").forEach((k) => lines.push(`<span class="muted">${esc(cap(k.replace(/_/g, " ")))}:</span> ${esc(f[k])}`));
  const mission = c.mission
    ? `<span class="mission">${esc(goalOf(c))}</span><span class="mission-full">${esc(c.mission)}${c.missionCut ? "…" : ""}</span>`
    : "";
  const main = lines.length ? lines.join("<br>") : esc(c.title || c.agent || t("defaultCall"));
  const proof = c.id ? ` <a class="proof" href="https://elevenlabs.io/app/agents/history/${encodeURIComponent(c.id)}" target="_blank" rel="noopener" title="${esc(t("transcriptTitle"))}">↗</a>` : "";
  const open = c.mission ? ` class="openable" data-row="${esc(c.id)}" tabindex="0" aria-expanded="false"` : "";
  const d = c.start ? new Date(c.start * 1000) : null;
  // The day is given by the separator above: only the time here
  const date = d ? d.toLocaleTimeString(loc(), { hour: "2-digit", minute: "2-digit" }) : "";
  // Retry: fills in the form, does not call directly
  const retry = FAILS.includes(code) && c.number && c.mission ? `<button type="button" class="action" data-i="${i}">${esc(t("retry"))}</button>` : "";
  // Hang up: once the line is open ("processing": already closed, only the summary is left)
  const hang = code === "running" && c.hasLine && c.status !== "processing" ? `<button type="button" class="action hang" data-hang="${esc(c.id)}">${esc(t("hangUp"))}</button>` : "";
  const right = c.durationSecs == null ? "" : `<span>${dur(c.durationSecs)}</span>`;
  // Recording playback (MP3 read from ElevenLabs), unless there is none or the call is not finished
  const listen = c.id && c.audio !== "none" && ["done", "failed"].includes(c.status)
    ? `<span class="listen">${dlBtn(c.id, audioName(d, c.tag))}${playBtn(c.id)}</span>` : "";
  return `<tr${open}>
    <td class="date">${date}</td>
    ${tagCell(c.tag, c.attempt)}
    <td><span class="${cls === "ok" ? "" : cls}">${main}</span>${proof}${mission}${meta ? `<div class="muted">${meta}</div>` : ""}</td>
    <td class="right"><div class="r">${listen}${right}${retry}${hang}</div></td>
  </tr>`;
}

// ---- Recording playback: one shared player, play ▷ / pause ‖ icon ----
const ICO_PLAY = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.8v8.4L10 6z"/></svg>`;
const ICO_PAUSE = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 2h2.2v8H3zM6.8 2H9v8H6.8z"/></svg>`;
// Silent WAV: played on tap so that iOS then allows playback after the download
const SILENCE = "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";
const player = new Audio();
const audioUrls = new Map(); // id → blob URL already downloaded
const audioBlobs = new Map(); // id → MP3 already downloaded (to save it without asking again)
const AUDIO_KEEP = 5; // recordings kept in memory, the oldest are freed
function keepAudio(id, blob) {
  audioBlobs.delete(id); audioBlobs.set(id, blob); // newest last
  for (const old of [...audioBlobs.keys()]) {
    if (audioBlobs.size <= AUDIO_KEEP) break;
    if (old === playingId) continue; // the recording playing stays
    audioBlobs.delete(old);
    const url = audioUrls.get(old);
    if (url) { URL.revokeObjectURL(url); audioUrls.delete(old); }
  }
}
let playingId = null, loadingId = null, loadingP = null; // loadingP: % downloaded, null while the size is unknown
const playBtn = (id) => `<button type="button" class="play" data-id="${esc(id)}"></button>`; // state set by updateButtons
function updateButtons() {
  document.querySelectorAll("button.play").forEach((b) => {
    const on = b.dataset.id === playingId && !player.paused;
    b.innerHTML = on ? ICO_PAUSE : ICO_PLAY;
    b.setAttribute("aria-label", on ? t("pause") : t("listen"));
    const loading = b.dataset.id === loadingId;
    b.classList.toggle("load", loading);
    b.classList.toggle("wait", loading && loadingP == null);
    if (loading && loadingP != null) b.style.setProperty("--p", loadingP); else b.style.removeProperty("--p");
    if (loading) b.setAttribute("aria-busy", "true"); else b.removeAttribute("aria-busy");
  });
}
["play", "pause", "ended"].forEach((ev) => player.addEventListener(ev, updateButtons));
// Reads the response chunk by chunk to move the ring around the button forward
async function readWithProgress(res, id) {
  const total = Number(res.headers.get("content-length")) || 0;
  if (!total || !res.body || !res.body.getReader) return res.blob();
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  loadingP = 0; updateButtons();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (loadingId === id) { loadingP = Math.min(100, Math.round((received / total) * 100)); updateButtons(); }
  }
  return new Blob(chunks, { type: res.headers.get("content-type") || "audio/mpeg" });
}
async function fetchAudio(id) {
  const res = await send(`/api/audio?id=${encodeURIComponent(id)}`);
  if (res.status === 401) { signOut(); return null; }
  if (!res.ok) throw new Error((await answer(res)).error);
  return res;
}
$("rows").addEventListener("click", async (e) => {
  const b = e.target.closest("button.play");
  if (!b) return;
  const id = b.dataset.id;
  if (id === playingId && player.src.startsWith("blob:")) {
    if (player.paused) player.play().catch(() => {}); else player.pause();
    return;
  }
  // Unlocks playback while still inside the tap (iOS)
  playingId = id;
  if (!audioUrls.has(id)) { player.src = SILENCE; player.play().catch(() => {}); }
  try {
    let url = audioUrls.get(id);
    if (!url) {
      loadingId = id; loadingP = null; updateButtons();
      const res = await fetchAudio(id);
      if (!res) return;
      const blob = await readWithProgress(res, id);
      url = URL.createObjectURL(blob);
      audioUrls.set(id, url);
      keepAudio(id, blob);
    }
    if (playingId !== id) return; // another call was chosen in the meantime
    player.src = url;
    await player.play();
  } catch (err) {
    if (playingId === id) { playingId = null; player.pause(); }
    b.title = String(err?.message || err);
    b.disabled = true;
  } finally {
    if (loadingId === id) { loadingId = null; loadingP = null; }
    updateButtons();
  }
});

// ---- Recording download: small discreet arrow left of ▷ ----
const ICO_DL = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5v6M3.5 5 6 7.5 8.5 5M2.5 10.5h7"/></svg>`;
// File name: call-2026-12-03-17h04-Doctor.mp3
function audioName(d, tag) {
  const z = (n) => String(n).padStart(2, "0");
  const when = d ? `-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}-${z(d.getHours())}h${z(d.getMinutes())}` : "";
  const tg = tag ? "-" + String(tag).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") : "";
  return `${t("filePrefix")}${when}${tg}.mp3`;
}
const dlBtn = (id, name) => `<button type="button" class="dl" data-id="${esc(id)}" data-name="${esc(name)}" aria-label="${esc(t("download"))}" title="${esc(t("download"))}">${ICO_DL}</button>`;
$("rows").addEventListener("click", async (e) => {
  const b = e.target.closest("button.dl");
  if (!b || b.classList.contains("load")) return;
  const id = b.dataset.id, name = b.dataset.name;
  try {
    let blob = audioBlobs.get(id);
    if (!blob) {
      b.classList.add("load");
      const res = await fetchAudio(id);
      if (!res) return;
      blob = await res.blob();
      keepAudio(id, blob);
    }
    // iPhone app: share sheet ("Save to Files"); elsewhere: regular download
    const file = new File([blob], name, { type: blob.type || "audio/mpeg" });
    if (installed && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] }).catch(() => {});
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch (err) {
    b.title = String(err?.message || err);
    b.disabled = true;
  } finally {
    b.classList.remove("load");
  }
});

// "#2", "#3"… badge: call rescheduled automatically after voicemail, no answer or busy line (attempt number)
const attemptBadge = (n) => (n > 1 ? `<b class="attempt" title="${esc(t("attemptTitle", n))}">#${n}</b>` : "");
const tagCell = (tg, n) => `<td class="tag">${tg ? `<span title="${esc(tg)}">${esc(tg)}</span>` : ""}${attemptBadge(n)}</td>`;

function keep(c) {
  if (filter === "all") return true;
  const [code] = status(c);
  return filter === "ok" ? code === "success" : FAILS.includes(code);
}

// A tap on a row expands the full mission
function toggleRow(e) {
  if (e.target.closest("a, button")) return;
  if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
  const tr = e.target.closest("tr.openable");
  if (!tr) return;
  if (e.type === "keydown") e.preventDefault();
  if (e.type === "click" && String(getSelection()).length) return;
  tr.setAttribute("aria-expanded", tr.classList.toggle("open"));
}
$("rows").addEventListener("click", toggleRow);

// "System prompt" toggle
function showPrompt(open) {
  $("prompt-btn").setAttribute("aria-expanded", open);
  $("prompt-sys").classList.toggle("hidden", !open);
  $("prompt-sys").parentElement.classList.toggle("prompt-open", open);
}
$("prompt-btn").addEventListener("click", () => showPrompt($("prompt-btn").getAttribute("aria-expanded") !== "true"));

// Collapsible titles: a tap collapses or expands the section; the state is kept in the browser.
function expand(id) {
  const b = document.querySelector(`button.collapse[aria-controls~="${id}"]`);
  if (b && b.getAttribute("aria-expanded") !== "true") b.click();
}
document.querySelectorAll("button.collapse").forEach((b) => {
  const ids = b.getAttribute("aria-controls").split(" ");
  const key = "va-collapsed-" + ids[0];
  const set = (open) => {
    b.setAttribute("aria-expanded", open);
    for (const id of ids) $(id).classList.toggle("hidden", !open);
    b.parentElement.classList.toggle("closed", !open);
  };
  try { if (localStorage.getItem(key) === "1") set(false); } catch {}
  b.addEventListener("click", () => {
    const open = b.getAttribute("aria-expanded") !== "true";
    set(open);
    try { open ? localStorage.removeItem(key) : localStorage.setItem(key, "1"); } catch {}
  });
});

// Switches the LLM ⇄ TTS frame to the Realtime alternative (not active), and back
function showAlt(alt) {
  $("switch").setAttribute("aria-pressed", alt);
  $("switch").closest(".models").classList.toggle("alt", alt);
  if (alt) showPrompt(false);
  // The dot's path changes: restart from the beginning so dot and icons stay in sync
  for (const a of $("switch").closest(".models").getAnimations({ subtree: true })) a.currentTime = 0;
}
$("switch").addEventListener("click", () => showAlt($("switch").getAttribute("aria-pressed") !== "true"));
$("rows").addEventListener("keydown", toggleRow);

// Day separator: "Today", "Yesterday", "Mon 30 Nov" (+ year if not the current year)
function day(ts) {
  if (!ts) return t("runningDay");
  const d = new Date(ts * 1000), today = new Date();
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const gap = Math.round((start(today) - start(d)) / 86400000);
  if (gap === 0) return t("today");
  if (gap === 1) return t("yesterday");
  return d.toLocaleDateString(loc(), { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}

// Rewrites the rows only when they change (the page refreshes by itself during a call), and keeps the open rows open
function setRows(body, html) {
  if (body.rowsHtml === html) return;
  const open = new Set([...body.querySelectorAll("tr.open")].map((tr) => tr.dataset.row));
  body.innerHTML = body.rowsHtml = html;
  body.querySelectorAll("tr.openable").forEach((tr) => {
    if (open.has(tr.dataset.row)) { tr.classList.add("open"); tr.setAttribute("aria-expanded", "true"); }
  });
}

let callsError = "";
function renderCalls() {
  // Filters apply to the whole history, not only to the rows shown
  const kept = allCalls.map((c, i) => [c, i]).filter(([c]) => keep(c));
  let html = "", last = null;
  for (const [c, i] of kept.slice(0, shown)) {
    const j = day(c.start);
    if (j !== last) { html += `<tr class="day"><td colspan="4">${esc(j)}</td></tr>`; last = j; }
    html += row(c, i);
  }
  const empty = filter === "all" ? t("noCalls") : t("noCallsFilter");
  setRows($("rows"), html || `<tr><td></td><td></td><td class="muted">${esc(empty)}</td><td></td></tr>`);
  updateButtons();
  $("more").classList.toggle("hidden", kept.length <= shown && !hasMore);
  $("calls-err").textContent = callsError;
  $("calls-err").classList.toggle("hidden", !callsError);
}

// Full mission of a call: the log only keeps its start (missionCut), the server reads it from ElevenLabs
async function fullMission(c) {
  if (!c.missionCut) return { text: c.mission, full: true };
  try {
    const res = await send(`/api/usage?mission=${encodeURIComponent(c.id)}`);
    if (res.status === 401) { signOut(); return null; }
    const d = await answer(res);
    if (d.mission) return { text: d.mission, full: true };
  } catch {}
  return { text: c.mission, full: false };
}

// Retry: puts the number and the full mission back in the form
$("rows").addEventListener("click", async (e) => {
  const b = e.target.closest("button.action[data-i]");
  if (!b) return;
  const c = allCalls[Number(b.dataset.i)];
  if (!c || b.disabled) return;
  if (c.missionCut) { b.disabled = true; callMsg(t("loadingMission")); }
  const m = await fullMission(c);
  b.disabled = false;
  if (!m) return;
  $("call-to").value = tel(c.number);
  $("call-mission").value = m.text;
  resetOptions(c.tag, c.days);
  callMsg(m.full ? t("prefilled") : t("missionIncomplete"), !m.full);
  expand("call-body");
  $("call").scrollIntoView({ behavior: "smooth", block: "start" });
});

// Hang up a running call; the server also stops its automatic retry
$("rows").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-hang]");
  if (!b || b.disabled) return;
  const id = b.dataset.hang, c = allCalls.find((x) => x.id === id);
  if (!confirm(c?.number ? t("hangUpConfirm", tel(c.number)) : t("hangUpNoNumber"))) return;
  b.disabled = true;
  const d = await callApi("DELETE", null, `?running=${encodeURIComponent(id)}`);
  if (!d) return;
  if (d.error) { b.disabled = false; alert(d.error); }
  watchCalls(2000);
});

// Log filters
document.querySelectorAll(".filters button").forEach((b) => b.addEventListener("click", () => {
  filter = b.dataset.f;
  shown = STEP;
  document.querySelectorAll(".filters button").forEach((x) => x.classList.toggle("on", x === b));
  const sched = filter === "scheduled";
  $("log").classList.toggle("hidden", sched);
  $("pending-table").classList.toggle("hidden", !sched);
  $("pending-empty").classList.toggle("hidden", !sched || $("pending").children.length > 0);
  if (!sched) renderCalls();
}));

async function load({ quiet } = {}) {
  if (!quiet) $("updated").textContent = "…";
  const d = await api();
  if (d) { memo.set(d); render(d); }
  if (anyRunning()) watchUntil = Date.now() + WATCH_MS; // goes on for a moment after the call: result, transient error
  planRefresh();
}

// The page refreshes by itself while a call is running, and for a moment after a call is placed
// (it takes a few seconds to show in the log). Paused while the page is hidden.
const REFRESH_MS = 10_000, WATCH_MS = 60_000; // 6 requests a minute, the server allows 20
const RUNNING_MAX_S = 15 * 60; // a call still "running" after that is stuck: no more refresh for it
let refreshTimer = null, watchUntil = 0;
const anyRunning = () => allCalls.some((c) => c.state === "running" && (!c.start || Date.now() / 1000 - c.start < RUNNING_MAX_S));
function planRefresh(delay = REFRESH_MS) {
  clearTimeout(refreshTimer);
  if (!password || document.hidden || !(anyRunning() || Date.now() < watchUntil)) return;
  refreshTimer = setTimeout(() => load({ quiet: true }), delay);
}
function watchCalls(delay) { watchUntil = Date.now() + WATCH_MS; planRefresh(delay); }
document.addEventListener("visibilitychange", () => planRefresh(0));

// Settings from the server: language, tags, card cap
function applySettings(s) {
  if (!s) return;
  if (setLanguage(s.language)) {
    // Texts built by this file, after the static texts were translated
    disarm();
    setTag(currentTag());
    setBell($("bell").classList.contains("on"));
    if (lastPending) renderPending(lastPending);
  }
  renderTags(s.tags);
  document.querySelectorAll(".cred .cap").forEach((el) => {
    el.textContent = s.cardLimit ? t("cap", s.cardLimit) : "";
    el.title = t("capTitle");
    el.classList.toggle("hidden", !s.cardLimit);
  });
}

function render(d) {
  applySettings(d.settings);
  $("login").classList.add("hidden");
  $("app").classList.remove("hidden");
  $("updated").textContent = new Date(d.fetchedAt).toLocaleTimeString(loc(), { hour: "2-digit", minute: "2-digit" });

  const el = d.elevenlabs;
  $("el-err").classList.toggle("hidden", el.ok);
  if (el.ok) {
    $("el-err").textContent = "";
    $("el-big").textContent = el.limit ? nf(Math.max(0, el.limit - el.used)) : "–";
    meter("el-meter", el.limit ? ((el.limit - el.used) / el.limit) * 100 : 100);
    const reset = el.nextReset ? new Date(el.nextReset * 1000).toLocaleDateString(loc(), { day: "numeric", month: "long" }) : null;
    $("el-mini").title = t("elTitle", nf(el.used), nf(el.limit), reset);
    // Current plan, and its end date when a cancellation is pending
    const tier = el.tier ? String(el.tier).replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "";
    const ends = el.endsAt ? new Date(el.endsAt * 1000).toLocaleDateString(loc(), { day: "numeric", month: "short" }) : null;
    $("el-plan").textContent = tier ? (ends ? t("planEnds", tier, ends) : tier) : "";
    $("el-plan").title = t("planTitle");
    $("el-plan").classList.toggle("ends", !!ends);
  } else { $("el-err").textContent = el.error; }
  $("el-plan").classList.toggle("hidden", !(el.ok && el.tier));

  // The 4 AI models, one row each. In Realtime mode, a single model listens and speaks: no TTS row.
  const ag = d.agent && d.agent.ok ? d.agent : null;
  const card = (tab) => ag && ag.id ? `https://elevenlabs.io/app/agents/agents/${encodeURIComponent(ag.id)}/${tab}` : "https://elevenlabs.io/app/agents";
  const voice = ag && ag.voice ? ag.voice.split(" – ")[0] : "";
  $("m-llm-nm").textContent = ag && ag.llm || "–";
  $("m-llm-ty").textContent = ag && !ag.tts && ag.llm ? "Speech-to-speech" + (voice ? ` · ${t("voice")} ${voice}` : "") : t("llmType");
  $("m-llm").href = card("agent");
  // Agent system prompt (read-only), expanded by "System prompt" at the end of the LLM row
  $("prompt-sys").textContent = ag && ag.prompt || "";
  $("prompt-btn").classList.toggle("hidden", !(ag && ag.prompt));
  $("m-llm").closest(".models").classList.toggle("with-prompt", !!(ag && ag.prompt));
  if (!(ag && ag.prompt)) showPrompt(false);
  $("m-tts").classList.toggle("hidden", !!(ag && !ag.tts));
  $("m-tts").closest(".models").classList.toggle("s2s", !!(ag && !ag.tts)); // dot path adapted to Realtime mode
  if (ag && !ag.tts) showAlt(false);
  $("m-tts-nm").textContent = ag && ag.tts || "–";
  $("m-tts-ty").textContent = `${t("ttsType")} · ${t("voice")}${voice ? " " + voice : ""}`;
  $("m-tts").title = t("ttsTitle", ag && ag.voice);
  $("m-analysis").classList.toggle("hidden", !!(ag && !ag.analysis));
  $("m-analysis-nm").textContent = ag && ag.analysis || "–";
  $("m-analysis").href = card("analysis");

  const tw = d.twilio;
  $("tw-err").classList.toggle("hidden", tw.ok);
  if (tw.ok) {
    $("tw-big").textContent = money(tw.balance, tw.currency, true);
    // After a top-up above the reference deposit, the gauge starts full again
    const ref = Math.max(tw.deposit, tw.balance || 0);
    meter("tw-meter", tw.balance != null ? (tw.balance / ref) * 100 : 100);
    $("tw-mini").title = t("twTitle", money(tw.spentThisMonth, tw.currency));
  } else { $("tw-err").textContent = tw.error; }

  // Older calls already asked with "Show more" are kept
  const calls = d.calls || [], oldest = Math.min(...calls.map((c) => c.start).filter(Boolean));
  const older = d.more ? allCalls.filter((c) => c.start && c.start < oldest) : [];
  allCalls = calls.concat(older);
  if (!older.length) hasMore = !!d.more;
  callsError = d.callsError || "";
  renderCalls(); // "Show more" already expanded stays expanded after ↻
  // Scheduled calls come in the same response (GET /api/call only after a change)
  if (d.pending) renderPending(d.pending);
  initBell();
  // Opened from a notification: scroll down to the log
  if (location.hash === "#log") { history.replaceState(null, "", "/"); showLog(); }
}

function showLog() {
  expand("log-body");
  document.querySelector('.filters button[data-f="all"]').click();
  $("log-head").scrollIntoView({ behavior: "smooth", block: "start" });
}

// "Show more": 30 more rows; older calls are asked from the server when needed (200 per request)
let moreBusy = false;
async function more() {
  if (moreBusy) return;
  shown += STEP;
  moreBusy = true;
  try {
    for (let n = 0; n < 3 && hasMore && allCalls.filter(keep).length < shown; n++) {
      const starts = allCalls.map((c) => c.start).filter(Boolean);
      if (!starts.length) break;
      const d = await api(`?older=${Math.min(...starts)}`);
      if (!d) break;
      const ids = new Set(allCalls.map((c) => c.id));
      allCalls = allCalls.concat((d.calls || []).filter((c) => !ids.has(c.id)));
      hasMore = !!d.more;
    }
  } finally { moreBusy = false; }
  renderCalls();
}

// ---- Call form ----
const MAX_MISSION = 4000;
let armed = false; // first click: asks for confirmation; second click: calls
const later = () => document.querySelector('input[name="when"]:checked').value === "later";

function callMsg(text, isErr) {
  const m = $("call-msg");
  m.textContent = text || "";
  m.classList.toggle("hidden", !text);
  m.classList.toggle("err", !!isErr);
}

function disarm() {
  armed = false;
  $("call-btn").classList.remove("confirm");
  $("call-btn").textContent = later() ? t("schedule") : t("call");
  showPlan();
}

async function callApi(method, body, qs = "") {
  let res;
  try { res = await send("/api/call" + qs, method, body); } catch { return { error: t("offlineMsg") }; }
  if (res.status === 401) { signOut(); return null; }
  return answer(res);
}

const whenLong = (iso) => new Date(iso).toLocaleString(loc(), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

let lastPending = null;
async function loadPending() {
  const d = await callApi("GET");
  if (d && !d.error) renderPending(d);
}

// Same layout as the log: date on two lines, goal, status · number, action on the right
function renderPending(d) {
  lastPending = d;
  const items = [
    ...(d.scheduled || []).map((p) => ({ ...p, action: t("cancel") })),
    ...(d.failed || []).map((p) => ({ ...p, action: t("clearFailed"), ko: true })),
  ];
  const n = (d.scheduled || []).length;
  $("f-scheduled").textContent = n ? t("scheduledN", n) : t("scheduled");
  setRows($("pending"), items.map((p) => {
    const dt = new Date(p.at);
    const date = `${dt.toLocaleDateString(loc(), { day: "numeric", month: "short" })}<br>${dt.toLocaleTimeString(loc(), { hour: "2-digit", minute: "2-digit" })}`;
    const m = p.mission || "";
    const st = p.ko ? `<span class="ko">${esc(t("failed"))}</span>` : `<span class="running">${esc(t("scheduledLabel"))}</span>`;
    // noRetry, attempts: calls scheduled before end dates existed
    const meta = [st, esc(tel(p.to)), p.days ? `<span title="${esc(t("openingDays"))}">${shortDays(p.days)}</span>` : "", p.retry === false ? `<s class="no-retry-mark" title="${esc(t("noRetry"))}">↻</s>` : "", p.retry !== false && p.attempts ? `<span title="${esc(t("attemptsMax"))}">↻ ${Number(p.attempts)}</span>` : "", p.until > isoDay(dt) ? esc(t("until", new Date(`${p.until}T12:00`).toLocaleDateString(loc(), { day: "numeric", month: "short" }))) : "", p.perDay ? `<span title="${esc(t("perDayTitle"))}">${esc(t("perDay", Number(p.perDay)))}</span>` : "", p.ko && p.error ? esc(p.error) : "", !p.ko && p.postponed ? `${esc(t("postponed"))} ${esc(p.postponed)}` : ""].filter(Boolean).join(" · ");
    return `<tr class="openable scheduled-row" data-row="${esc(p.id)}" tabindex="0" aria-expanded="false">
    <td class="date">${date}</td>
    ${tagCell(p.tag, p.attempt)}
    <td><span class="mission">${esc(goalOf(p))}</span><span class="mission-full">${esc(m)}</span><div class="muted">${meta}</div></td>
    <td class="right"><div class="r"><button type="button" class="action" data-id="${esc(p.id)}">${esc(p.action)}</button></div></td>
  </tr>`;
  }).join(""));
  $("pending-empty").classList.toggle("hidden", filter !== "scheduled" || items.length > 0);
}

$("pending").addEventListener("click", toggleRow);
$("pending").addEventListener("keydown", toggleRow);
$("pending").addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-id]");
  if (!b) return;
  const id = b.dataset.id;
  b.disabled = true;
  const d = await callApi("DELETE", null, `?id=${encodeURIComponent(id)}`);
  if (d?.error) { b.disabled = false; alert(d.error); }
  loadPending();
});

// Two separate choices: when to call (Now / Schedule: date and time only), and whether to call again
// if nobody answers (the checkbox alone opens the days, calls per day and duration)
const retries = () => $("retry-on").checked;
function showWhen() {
  $("call-at").classList.toggle("hidden", !later());
  $("days").classList.toggle("hidden", !retries());
}
$("retry-on").addEventListener("change", () => { showWhen(); disarm(); });
document.querySelectorAll('input[name="when"]').forEach((r) => r.addEventListener("change", () => {
  showWhen();
  if (later() && !$("call-at").value) {
    const d = new Date(Date.now() + 3600e3); d.setMinutes(0, 0, 0);
    $("call-at").value = new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
  }
  disarm();
}));
["call-to", "call-mission", "call-at"].forEach((id) => $(id).addEventListener("input", disarm));

// Opening days (automatic retry): on voicemail, no answer or busy line, the call is retried on the next day that is on.
// Coded 1 = Monday … 7 = Sunday; all on = no restriction.
const dayButtons = [...document.querySelectorAll("#days button[data-j]")];
const activeDays = () => dayButtons.filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.j).join("");
function setDays(j) {
  dayButtons.forEach((b) => b.setAttribute("aria-pressed", String(!j || j.includes(b.dataset.j))));
}
// Calls per day (one hour apart) and how long to keep trying
const DEFAULT_SPAN = 7, MAX_CALLS = 20; // MAX_CALLS: same safety limit as the server
function setRepeat(perDay = 1, span = DEFAULT_SPAN) {
  $("per-day").value = String(perDay);
  $("span").value = String(span);
}
["per-day", "span"].forEach((id) => $(id).addEventListener("change", disarm));
setRepeat();
const isoDay = (d) => d.toLocaleDateString("sv-SE"); // YYYY-MM-DD, local
const dayShort = (d) => d.toLocaleDateString(loc(), { weekday: "short", day: "numeric", month: "short" });
// Calls that the current settings would place if nobody ever answers: times of a day, last day, number of calls.
// null: no date, or first day not on (a call placed now is placed whatever the day). Same rules as the server (never past midnight).
function plan() {
  const first = later() ? new Date($("call-at").value) : new Date(), open = activeDays();
  const isOpen = (d) => open.includes(String(d.getDay() || 7)) || (!later() && d.getTime() === first.getTime());
  if (isNaN(first) || !isOpen(first)) return null;
  const times = [first];
  for (let i = 1; i < Number($("per-day").value); i++) {
    const d = new Date(first.getTime() + i * 3600e3);
    if (isoDay(d) !== isoDay(first)) break;
    times.push(d);
  }
  const span = Number($("span").value);
  let last = first, days = 0;
  // 3 days = 3 days that are on; weeks = calendar days
  for (let i = 0; (span === 3 ? days < 3 : i < span) && days * times.length < MAX_CALLS; i++) {
    const d = new Date(first);
    d.setDate(d.getDate() + i);
    if (isOpen(d)) { last = d; days++; }
  }
  return { first, times, last, days, calls: Math.min(days * times.length, MAX_CALLS) };
}
function showPlan() {
  const p = retries() ? plan() : null;
  let text = "";
  if (p) {
    const hours = new Intl.ListFormat(loc()).format(p.times.map((d) => d.toLocaleTimeString(loc(), { hour: "2-digit", minute: "2-digit" })));
    const day = dayShort(p.first);
    text = p.calls === 1 ? t("planOne", day, hours) : p.days === 1 ? t("planDay", day, hours, p.calls) : t("planDays", day, hours, p.calls, dayShort(p.last), activeDays().length === 7);
    text = text[0].toUpperCase() + text.slice(1);
  } else if (retries() && later() && $("call-at").value) text = t("closedDay");
  $("plan").textContent = text;
}
// ⓘ: collapsible explanation, closed by default
$("days-info").addEventListener("click", () => {
  const open = $("days-help").classList.toggle("hidden") === false;
  $("days-info").setAttribute("aria-expanded", String(open));
});
$("days").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-j]");
  if (!b) return;
  const on = b.getAttribute("aria-pressed") === "true";
  if (on && activeDays().length === 1) return; // at least one open day
  b.setAttribute("aria-pressed", String(!on));
  disarm();
});
const shortDays = (j) => (j ? [...j].map((n) => t("dayLetters")[n - 1]).join(" ") : "");

// Tags: a tap selects, a second tap removes. The mouse wheel scrolls the row.
// "+ Other" (first) opens a small field: the typed tag then replaces the button's label.
// The list comes from the settings (CALL_TAGS on the server).
const tagOther = $("tag-other"), tagInput = $("tag-input");
const TAG_OK = /^[\p{L}' -]{1,24}$/u; // same rule as the server (normalizeTag)
const tagButtons = () => [...document.querySelectorAll("#tags button")];
const tagValue = (b) => (b === tagOther ? b.dataset.value : b.textContent);
const currentTag = () => { const b = tagButtons().find((x) => x.getAttribute("aria-pressed") === "true"); return b ? tagValue(b) || null : null; };
let tagList = "";
function renderTags(list) {
  if (!Array.isArray(list) || list.join("\n") === tagList) return;
  tagList = list.join("\n");
  const current = currentTag();
  tagButtons().filter((b) => b !== tagOther).forEach((b) => b.remove());
  for (const name of list) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-pressed", "false");
    b.textContent = name;
    $("tags").appendChild(b);
  }
  setTag(current);
}
function setTag(tg) {
  const preset = tagButtons().find((b) => b !== tagOther && b.textContent === tg);
  const custom = tg && !preset;
  tagOther.dataset.value = custom ? tg : "";
  tagOther.textContent = custom ? tg : t("other");
  const on = preset || (custom ? tagOther : null);
  tagButtons().forEach((b) => b.setAttribute("aria-pressed", String(b === on)));
  // Horizontal scrolling only (the page does not move)
  if (on) $("tags").scrollTo({ left: on.offsetLeft - ($("tags").clientWidth - on.offsetWidth) / 2, behavior: "smooth" });
}
function closeInput(validate) {
  if (tagInput.classList.contains("hidden")) return;
  const v = tagInput.value.trim().replace(/\s+/g, " ");
  tagInput.classList.add("hidden");
  tagOther.classList.remove("hidden");
  if (validate && TAG_OK.test(v)) { setTag(v); disarm(); }
}
$("tags").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const active = b.getAttribute("aria-pressed") === "true";
  if (b === tagOther && !active) {
    tagOther.classList.add("hidden");
    tagInput.classList.remove("hidden");
    tagInput.value = "";
    tagInput.focus();
    return;
  }
  setTag(active ? null : tagValue(b));
  disarm();
});
// Letters, space, apostrophe and hyphen only
tagInput.addEventListener("input", () => { tagInput.value = tagInput.value.replace(/[^\p{L}' -]/gu, "").slice(0, 24); });
tagInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); closeInput(true); }
  else if (e.key === "Escape") { e.preventDefault(); closeInput(false); }
});
tagInput.addEventListener("blur", () => closeInput(true));
$("tags").addEventListener("wheel", (e) => {
  const tg = $("tags");
  if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || tg.scrollWidth <= tg.clientWidth) return;
  e.preventDefault();
  tg.scrollLeft += e.deltaY;
}, { passive: false });

// Number field: automatic spaces while typing (06 12 34 56 78, +33 6 12 34 56 78).
function formatNumber(v) {
  const plus = /^\s*\+/.test(v);
  let d = v.replace(/\D/g, "");
  if (plus && d.startsWith("33")) {
    d = d.slice(2, 11);
    return ("+33 " + d.slice(0, 1) + " " + d.slice(1).replace(/(\d{2})(?=\d)/g, "$1 ")).trim();
  }
  return (plus ? "+" : "") + d.slice(0, 10).replace(/(\d{2})(?=\d)/g, "$1 ");
}
const toField = $("call-to");
toField.addEventListener("beforeinput", (e) => {
  // Backspace right after a space: also deletes the digit before it.
  const p = toField.selectionStart;
  if (e.inputType === "deleteContentBackward" && p === toField.selectionEnd && p > 0 && toField.value[p - 1] === " ") {
    e.preventDefault();
    const v = toField.value;
    toField.value = v.slice(0, p - 2) + v.slice(p);
    toField.setSelectionRange(p - 2, p - 2);
    toField.dispatchEvent(new Event("input"));
  }
});
toField.addEventListener("input", () => {
  const v = toField.value, p = toField.selectionStart ?? v.length;
  const before = v.slice(0, p).replace(/[^\d+]/g, "").length; // digits before the cursor
  const f = formatNumber(v);
  if (f === v) return;
  toField.value = f;
  let i = 0, n = 0;
  while (i < f.length && n < before) { if (/[\d+]/.test(f[i])) n++; i++; }
  toField.setSelectionRange(i, i);
});

// Clear buttons: visible only when the field has text; a tap empties the field.
const clears = [...document.querySelectorAll("button.clear")];
function updateClears() { clears.forEach((g) => g.classList.toggle("hidden", !$(g.dataset.target).value)); }
["call-to", "call-mission"].forEach((id) => $(id).addEventListener("input", updateClears));
clears.forEach((g) => g.addEventListener("click", () => {
  const f = $(g.dataset.target);
  f.value = "";
  f.dispatchEvent(new Event("input"));
  f.focus();
  callMsg("");
}));
updateClears();
window.addEventListener("pageshow", updateClears); // values restored by the browser

// After a call placed or scheduled: form emptied for the next mission.
function resetForm() {
  $("call-to").value = "";
  $("call-mission").value = "";
  $("call-at").value = "";
  resetOptions(null, null);
}
// Back to "Now", no retry, default repeat, with this tag and these days
function resetOptions(tag, days) {
  setTag(tag);
  setDays(days);
  setRepeat();
  document.querySelector('input[name="when"][value="now"]').checked = true;
  $("retry-on").checked = false;
  showWhen();
  updateClears();
  disarm();
}

// "Paste" buttons: replace the field's content with the clipboard.
document.querySelectorAll("button.paste").forEach((b) => b.addEventListener("click", async () => {
  const field = $(b.dataset.target);
  try {
    const txt = (await navigator.clipboard.readText()).trim();
    if (!txt) return callMsg(t("clipboardEmpty"), true);
    field.value = field.tagName === "TEXTAREA" ? txt.slice(0, MAX_MISSION) : formatNumber(txt);
    field.dispatchEvent(new Event("input"));
    field.focus();
    callMsg("");
  } catch {
    field.focus();
    callMsg(t("pasteRefused"), true);
  }
}));

$("call").addEventListener("submit", async (e) => {
  e.preventDefault();
  const to = $("call-to").value.trim();
  const mission = $("call-mission").value.trim();
  if (!to) return callMsg(t("enterNumber"), true);
  if (mission.length < 10) return callMsg(t("writeMission"), true);
  if (mission.length > MAX_MISSION) return callMsg(t("missionTooLong", MAX_MISSION), true);
  let at = null;
  if (later()) {
    const v = $("call-at").value;
    if (!v) return callMsg(t("pickDate"), true);
    at = new Date(v).toISOString();
    if (retries() && !plan()) return callMsg(t("closedDay"), true);
  }
  if (!armed) {
    armed = true;
    $("call-btn").classList.add("confirm");
    $("call-btn").textContent = at ? t("confirmAt", whenLong(at)) : t("confirmCall", to);
    callMsg("");
    return;
  }
  $("call-btn").disabled = true;
  callMsg(at ? t("scheduling") : t("launching"));
  const days = activeDays(), again = retries();
  const d = await callApi("POST", { to, mission, tag: currentTag(), at, ...(again && days !== "1234567" ? { days } : {}), ...(again ? { until: isoDay(plan().last), perDay: Number($("per-day").value) } : {}) });
  $("call-btn").disabled = false;
  disarm();
  if (!d) return;
  if (d.unsure) watchCalls(3000); // perhaps placed anyway: it then shows in the log
  if (d.error) return callMsg(d.error, true);
  resetForm();
  if (at) {
    callMsg(t("scheduledFor", whenLong(at)));
    loadPending();
  } else {
    const lost = again && !d.retry;
    callMsg(t(lost ? "retryNotSaved" : "launched"), lost);
    watchCalls(4000);
  }
});

// ---- End-of-call notifications (app installed on the home screen, iOS 16.4+) ----
// The 🔔 button only shows if the browser supports push (on iPhone: app opened from the home screen).
const pushOk = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
let vapidKey = null, bellReady = false;
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data && e.data.type === "open-log" && password) load().then(showLog);
  });
}
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
// Subscription made with another VAPID key (keys changed on the server): to be redone
const otherKey = (sub) => vapidKey && sub.options && sub.options.applicationServerKey && b64(sub.options.applicationServerKey) !== vapidKey.replace(/=+$/, "");

async function pushApi(method, body) {
  try { return await answer(await send("/api/push", method, body)); } catch { return { error: t("offlineMsg") }; }
}

function setBell(on) {
  const b = $("bell");
  b.classList.toggle("on", on);
  b.setAttribute("aria-pressed", String(on));
  b.title = on ? t("bellOn") : t("bellOff");
}

async function initBell() {
  if (!pushOk || bellReady) return;
  bellReady = true;
  $("bell").classList.remove("hidden");
  const d = await pushApi("GET");
  vapidKey = d && d.publicKey || null;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  const on = !!sub && Notification.permission === "granted" && !otherKey(sub);
  setBell(on);
  if (on) pushApi("POST", { subscription: sub.toJSON() }); // silent resync
}

$("bell").addEventListener("click", async () => {
  const b = $("bell");
  if (b.disabled) return;
  if (b.classList.contains("on")) {
    if (!confirm(t("disableNotif"))) return;
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (sub) { await pushApi("DELETE", { endpoint: sub.endpoint }); await sub.unsubscribe().catch(() => {}); }
    return setBell(false);
  }
  // The permission request must come straight from the tap
  const perm = await Notification.requestPermission();
  if (perm !== "granted") {
    if (perm === "denied") alert(t("notifDenied"));
    return;
  }
  b.disabled = true;
  try {
    if (!vapidKey) { const d = await pushApi("GET"); vapidKey = d && d.publicKey || null; }
    if (!vapidKey) return alert(t("vapidMissing"));
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && otherKey(sub)) { await sub.unsubscribe().catch(() => {}); sub = null; }
    try {
      sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64(vapidKey) });
    } catch { return alert(t("subscribeRefused")); }
    const d = await pushApi("POST", { subscription: sub.toJSON(), confirm: true });
    if (d.error) return alert(d.error);
    setBell(true);
  } finally { b.disabled = false; }
});

$("login").addEventListener("submit", (e) => { e.preventDefault(); password = $("pw").value; store.set(password); load(); });
$("refresh").addEventListener("click", load); // credits, calls and scheduled calls in one request
$("more").addEventListener("click", more);
showWhen();
disarm();
setBell(false);
if (password) {
  const d = memo.get();
  if (d) { try { render(d); } catch { memo.clear(); } }
  load();
} else showLogin();
