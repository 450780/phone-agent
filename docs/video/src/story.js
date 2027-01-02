// The script: scene times, texts, dialogue. Nothing here draws anything.
export const FPS = 30
export const T = { light: 9.0, title: 9.2, mission: 14.2, call: 24.4, result: 47.0, retry: 55.4, hood: 66.6, end: 78.4, night: 87.2, total: 92 }

// who: "a" the agent, "h" the person called
export const LINES = [
  { who: "h", a: 28.3, b: 29.9, text: ["Dental practice, good morning."] },
  { who: "a", a: 30.5, b: 35.4, text: ["Hello, I’m calling to book", "an appointment for Alex, for a check-up.", "Late in the day would be ideal."] },
  { who: "h", a: 36.0, b: 37.4, text: ["Would Tuesday work?"] },
  { who: "a", a: 37.9, b: 40.4, text: ["Tuesday is perfect.", "At what time, please?"] },
  { who: "h", a: 41.0, b: 42.2, text: ["Half past five."] },
  { who: "a", a: 42.7, b: 45.2, text: ["Got it, thank you very much.", "Have a nice day, goodbye."] },
]
export const RING = { a: 25.5, b: 27.5, up: 27.7, down: 46.0 }

// The hops of the ball on the week: [day, call of the day, status]
export const HOPS = [
  { d: 0, k: 0, t: 58.0, s: "Busy" },
  { d: 0, k: 1, t: 58.9, s: "Voicemail" },
  { d: 1, k: 0, t: 59.8, s: "No answer" },
  { d: 1, k: 1, t: 60.7, s: "Voicemail" },
  { d: 2, k: 0, t: 61.6, s: "Succeeded", ok: true },
]

// cls: see index.html. lines: one entry per line, revealed one after the other.
export const TEXTS = [
  // Hook
  { cls: "h1 dark", x: 150, y: 250, a: 0.7, b: 6.3, lines: ["Just one appointment", "with the dentist."] },
  { cls: "log dark", x: 150, y: 560, a: 2.1, b: 6.3, lines: ["<i>Mon 10:00</i>Busy"] },
  { cls: "log dark", x: 150, y: 640, a: 3.2, b: 6.35, lines: ["<i>Mon 11:00</i>Voicemail"] },
  { cls: "log dark", x: 150, y: 720, a: 4.3, b: 6.4, lines: ["<i>Tue 10:00</i>No answer"] },
  { cls: "h1 dark", x: 150, y: 420, a: 6.75, b: 8.95, lines: ["What if someone", "called for you?"] },
  // Title
  { cls: "h0", x: 150, y: 372, a: 9.7, b: 13.6, lines: ["phone-agent"] },
  { cls: "p", x: 158, y: 560, a: 10.2, b: 13.65, lines: ["A voice agent", "that makes your phone calls."] },
  // Mission
  { cls: "h1", x: 150, y: 330, a: 15.2, b: 23.6, lines: ["You describe the call."] },
  { cls: "p", x: 154, y: 470, a: 15.6, b: 23.65, lines: ["A number, a mission, and that’s it."] },
  { cls: "p soft", x: 154, y: 560, a: 19.4, b: 23.7, lines: ["Don’t feel like writing? Claude turns", "one sentence into the mission."] },
  // Result
  { cls: "h1", x: 150, y: 330, a: 47.9, b: 54.7, lines: ["You get the result."] },
  { cls: "p", x: 154, y: 470, a: 48.3, b: 54.75, lines: ["A notification when the call ends."] },
  { cls: "p soft", x: 154, y: 560, a: 50.9, b: 54.8, lines: ["Then a line in the log, with", "the recording and the transcript."] },
  // Retry
  { cls: "h1", x: 150, y: 120, a: 56.2, b: 65.9, lines: ["Nobody answers?"] },
  { cls: "p", x: 154, y: 250, a: 57.6, b: 65.95, lines: ["It can call again by itself, up to 4 times a day, one hour apart."] },
  { cls: "p", x: 154, y: 306, a: 62.3, b: 66.0, lines: ["As soon as someone picks up, it stops."] },
  // Under the hood
  { cls: "h1", x: 150, y: 224, a: 67.4, b: 77.7, lines: ["Under", "the hood"] },
  { cls: "p", x: 154, y: 470, a: 67.8, b: 77.75, lines: ["Four parts, one wire."] },
  { cls: "p soft", x: 154, y: 560, a: 73.9, b: 77.8, lines: ["A web page and", "a small server, on", "your own machine."] },
  // End
  { cls: "h1", x: 150, y: 262, a: 79.4, b: 86.75, lines: ["Your next call?", "Leave it to the agent."] },
  { cls: "p", x: 154, y: 524, a: 80.4, b: 86.8, lines: ["To install it, ask Claude Code:"] },
  { cls: "note", x: 154, y: 742, a: 83.2, b: 86.85, lines: ["You need a Linux PC, and ElevenLabs, Twilio and Tailscale accounts.", "French phone numbers only."] },
  { cls: "h0 dark", x: 150, y: 400, a: 88.2, b: 99, lines: ["phone-agent"] },
  { cls: "p grey", x: 158, y: 588, a: 88.6, b: 99, lines: ["github.com/450780/phone-agent"] },
]

export const INSTALL = { x: 154, y: 596, a: 80.9, b: 86.8, type: 81.3, text: "Install https://github.com/450780/phone-agent for me." }

// Rules of the agent prompt, shown under the conversation
export const NOTES = [
  { a: 25.4, b: 27.9, text: "It’s ringing…" },
  { a: 28.7, b: 30.3, text: "It always waits for the other person to speak." },
  { a: 31.4, b: 35.8, text: "For whom, what for, when: it’s all in its first sentence." },
  { a: 38.3, b: 41.9, text: "No exact time? It asks for it." },
  { a: 43.0, b: 46.3, text: "And if asked, it says that it is a virtual assistant." },
]

export const LAYERS = [
  { name: "Claude", role: "writes the mission", opt: "optional", a: 72.4 },
  { name: "Your machine", role: "hosts the page, starts the calls", a: 71.4 },
  { name: "ElevenLabs", role: "listens, thinks, speaks", a: 70.4 },
  { name: "Twilio", role: "carries the call over the line", a: 69.4 },
]
