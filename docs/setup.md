# Setup guide

A small dashboard to have an AI voice agent make phone calls for you.

You describe a call (book an appointment, ask a price, check on a relative), the agent calls, talks, hangs up, and the result lands in a log on one line, with the transcript and the recording.

- **ElevenLabs** runs the agent (conversation, voice, call summary).
- **Twilio** carries the phone calls.
- **Netlify** hosts the dashboard and its server functions (free plan is enough).
- **Claude** (optional) writes the missions from a plain description.

Interface in English or French. Calls to **French numbers only** (+33).

## Features

- Call now, or schedule a call (1 minute to 30 days ahead), with opening days.
- Automatic retry: a scheduled call that reaches voicemail, is not picked up, finds the line busy or is cut off before any exchange is placed again, for 1 day, 3 days, 1 week or 2 weeks (1 week by default), on the days that are on. It stops as soon as someone answers, and after 20 calls at most.
- 1 to 4 calls per day, one hour apart. The form sums up the plan before you confirm: times, last day, maximum number of calls.
- A scheduled call that cannot be placed because ElevenLabs is not responding is postponed to the next try.
- Log of every call: result, status, duration, transcript link, recording (listen or download, read live from ElevenLabs, no copy kept).
- Credits left at ElevenLabs and Twilio, with battery-style gauges.
- Push notifications at the end of each call (installable as an app on iPhone and Android).
- Password-protected, strict security headers, not indexed by search engines.

## Setup (no code)

1. **Twilio**: create an account, add credit, and verify the phone number the calls will come from (or buy a number). Some countries require a regulatory profile (Trust Hub) before calling.
2. **ElevenLabs**: create an agent and set it up as described in [`docs/agent-prompt.md`](agent-prompt.md) (prompt, tools, `result` field). Then, in **Phone numbers**, import your Twilio number.
3. **API keys**
   - ElevenLabs: one key with **read** access (`ELEVENLABS_API_KEY`), one with **ElevenAgents write** access (`ELEVENLABS_CALL_KEY`, used only to place calls).
   - Twilio: Account SID and Auth Token (Console home page).
   - Push notifications: generate a key pair with `npx web-push generate-vapid-keys`.
4. **Netlify**: copy this repository to your own (private) repository, then in Netlify: **Add new project → Import an existing project**, pick it. Nothing to change in the build settings.
5. In Netlify, **Project configuration → Environment variables**, add the variables below, then redeploy.
6. Open the site, enter your password, and tap 🔔 to get notifications. On a phone: Share → Add to Home Screen.
7. (Optional) Create a Claude Project to write the missions: [`docs/missions-project.md`](missions-project.md).

### Environment variables

| Variable | Required | Example / meaning |
|---|---|---|
| `DASHBOARD_PASSWORD` | yes | password of the dashboard |
| `ELEVENLABS_API_KEY` | yes | read-only key |
| `ELEVENLABS_CALL_KEY` | yes | key allowed to place calls |
| `ELEVENLABS_AGENT_ID` | yes | `agent_…` |
| `ELEVENLABS_PHONE_ID` | yes | `phnum_…` (ElevenLabs → Phone numbers) |
| `TWILIO_ACCOUNT_SID` | yes | `AC…` |
| `TWILIO_AUTH_TOKEN` | yes | |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | for notifications | from `web-push generate-vapid-keys` |
| `LANGUAGE` | no | `en` (default) or `fr` |
| `CALL_TAGS` | no | `Doctor,Garage,Family` (default: a list in the chosen language) |
| `TWILIO_DEPOSIT` | no | `20`: reference amount of the Twilio gauge |
| `CARD_LIMIT` | no | `5 €`: shown under each credit tile |
| `TIME_ZONE` | no | `Europe/Paris` (default) |

Changing the VAPID keys means turning notifications on again on each device.

## Setting up with Claude in Chrome

If you use [Claude in Chrome](https://claude.com/chrome), Claude can do most of the clicking for you: create and configure the ElevenLabs agent from `docs/agent-prompt.md`, import the Twilio number, create the Netlify project. Type passwords, API keys and payment details yourself, and accept terms yourself: Claude does not handle them. If a password manager extension gets in the way on a site, turn it off there.

## Development

```
npm install
npm run check
```

`npm run check` runs the TypeScript check and the tests. The tests simulate ElevenLabs, Twilio and Netlify Blobs: no real call is made. Netlify runs the same command on every push: if it fails, the deploy is stopped.

## Costs

You pay ElevenLabs (subscription credits) and Twilio (per minute) directly. Use prepaid credit or a card with a low spending cap: the dashboard shows what is left, it does not stop you from spending. There is no daily call limit; only the retries of a scheduled call are capped, at 20 calls.

## Legal

Recording and AI calls are regulated in many countries: check local rules before use. The template prompt says it is a virtual assistant only when asked; if you must tell people from the start, see **Disclosure** in [`docs/agent-prompt.md`](agent-prompt.md).

## License

MIT, see [LICENSE](../LICENSE).
