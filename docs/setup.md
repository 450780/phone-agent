# Setup guide

A small dashboard to have an AI voice agent make phone calls for you.

You describe a call (book an appointment, ask a price, check on a relative), the agent calls, talks, hangs up, and the result lands in a log on one line, with the transcript and the recording.

- **ElevenLabs** runs the agent (conversation, voice, call summary).
- **Twilio** carries the phone calls.
- **A Linux machine of yours**, always on, hosts the dashboard and places the scheduled calls: a mini PC, an old laptop, a small server. Debian and Ubuntu are described here, any Linux with systemd works, and there is a module for NixOS.
- **Tailscale** (free plan is enough) links it to your phone and computer, with HTTPS: nothing is open to the Internet.
- **Claude** (optional) writes the missions from a plain description.

Interface in English or French. Calls to **French numbers only** (+33).

## Features

- Call now, or schedule a call (1 minute to 30 days ahead).
- Automatic retry, for a call placed now or scheduled, if you tick "Call again if nobody answers" (off by default): a call that reaches voicemail, is not picked up, finds the line busy or is cut off before any exchange is placed again, for 1 day, 3 days, 1 week or 2 weeks (1 week by default), on the days that are on. It stops as soon as someone answers, and after 20 calls at most.
- 1 to 4 calls per day, one hour apart. The form sums up the plan before you confirm: times, last day, maximum number of calls.
- Hang up a running call from the log: the line is closed through Twilio and the call is not placed again.
- The page refreshes by itself while a call is running.
- A scheduled call that cannot be placed because ElevenLabs is not responding is postponed to the next try if automatic retry is on, otherwise it is shown as failed. The same goes for a call more than 30 minutes late (machine off): nobody is called in the middle of the night after a power cut.
- Log of every call: result, status, duration, transcript link, recording (listen or download, read live from ElevenLabs, no copy kept).
- Credits left at ElevenLabs and Twilio, with battery-style gauges.
- Push notifications at the end of each call (installable as an app on iPhone and Android).
- Only reachable from your own devices, and password-protected. Your data stays on your machine, in JSON files. No database, no dependency, no build.

## Setup

### 1. Accounts

1. **Twilio**: create an account, add credit, and verify the phone number the calls will come from (or buy a number). Some countries require a regulatory profile (Trust Hub) before calling.
2. **ElevenLabs**: create an agent and set it up as described in [`docs/agent-prompt.md`](agent-prompt.md) (prompt, tools, `result` field). Then, in **Phone numbers**, import your Twilio number.
3. **API keys**
   - ElevenLabs: one key with **read** access (`ELEVENLABS_API_KEY`), one with **ElevenAgents write** access (`ELEVENLABS_CALL_KEY`, used only to place calls).
   - Twilio: Account SID and Auth Token (Console home page).
4. **Tailscale**: create an account and install the app on your phone and computer. In the admin console, page **DNS**, turn on **MagicDNS** and **HTTPS Certificates**. The name of the machine then appears in a public list of certificates: choose a neutral one.

### 2. The machine (Debian, Ubuntu)

Tried on a new Debian 13 in January 2027, except the Tailscale login and real calls.

Node 24, more recent than the one of Debian and Ubuntu, then Caddy, Git and Tailscale:

```sh
sudo apt install -y curl
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs caddy git
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
# Lets Caddy get its certificate from Tailscale
echo 'TS_PERMIT_CERT_UID=caddy' | sudo tee -a /etc/default/tailscaled
sudo systemctl restart tailscaled
```

The code, a user without rights to run it, and the settings:

```sh
sudo git clone https://github.com/450780/phone-agent /opt/phone-agent
sudo useradd --system --no-create-home --shell /usr/sbin/nologin phone-agent
sudo install -m 600 /opt/phone-agent/deploy/env.example /etc/phone-agent.env
node /opt/phone-agent/deploy/vapid-keys.mts   # keys of the notifications, to copy
sudo nano /etc/phone-agent.env
```

The services. This replaces the configuration of Caddy: if it already serves something, add the content of `deploy/Caddyfile` to yours instead.

```sh
sudo cp /opt/phone-agent/deploy/systemd/* /etc/systemd/system/
sudo cp /opt/phone-agent/deploy/Caddyfile /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile   # my-machine.my-tailnet.ts.net → the name given by: tailscale status --json | grep DNSName
sudo systemctl daemon-reload
sudo systemctl enable --now phone-agent-api.socket phone-agent-calls.timer
sudo systemctl restart caddy
```

### 3. First visit

Open `https://my-machine.my-tailnet.ts.net` (your name) on a device connected to Tailscale, enter your password, and tap 🔔 to get notifications. On a phone: Share → Add to Home Screen, then turn on the notifications from the app.

(Optional) Create a Claude Project to write the missions: [`docs/missions-project.md`](missions-project.md).

### NixOS

[`deploy/nixos.nix`](../deploy/nixos.nix) is a module with the same parts. Set `host`, import it, and create `/etc/phone-agent.env` by hand.

### Settings

In `/etc/phone-agent.env`, then `sudo systemctl restart phone-agent-api`.

| Variable | Required | Example / meaning |
|---|---|---|
| `DASHBOARD_PASSWORD` | yes | password of the dashboard |
| `SITE_URL` | for notifications | `https://my-machine.my-tailnet.ts.net` |
| `ELEVENLABS_API_KEY` | yes | read-only key |
| `ELEVENLABS_CALL_KEY` | yes | key allowed to place calls |
| `ELEVENLABS_AGENT_ID` | yes | `agent_…` |
| `ELEVENLABS_PHONE_ID` | yes | `phnum_…` (ElevenLabs → Phone numbers) |
| `TWILIO_ACCOUNT_SID` | yes | `AC…` |
| `TWILIO_AUTH_TOKEN` | yes | |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | for notifications | from `deploy/vapid-keys.mts` |
| `LANGUAGE` | no | `en` (default) or `fr` |
| `CALL_TAGS` | no | `Doctor,Garage,Family` (default: a list in the chosen language) |
| `TWILIO_DEPOSIT` | no | `20`: reference amount of the Twilio gauge |
| `CARD_LIMIT` | no | `5 €`: shown under each credit tile |
| `TIME_ZONE` | no | `Europe/Paris` (default) |

Changing the VAPID keys means turning notifications on again on each device.

## Day to day

```sh
journalctl -u phone-agent-api -u phone-agent-calls   # what happened
sudo systemctl stop phone-agent-calls.timer          # stops all scheduled calls
sudo git -C /opt/phone-agent pull && sudo systemctl restart phone-agent-api   # update
```

If an update changes `deploy/`, copy these files again. The data is in `/var/lib/phone-agent` (numbers and missions of your calls), the settings in `/etc/phone-agent.env`: back up both.

## Setting up with Claude

[Claude Code](https://claude.com/claude-code), on the machine, can do part 2 for you. [Claude in Chrome](https://claude.com/chrome) can do most of the clicking of part 1: create and configure the ElevenLabs agent from `docs/agent-prompt.md`, import the Twilio number. Type passwords, API keys and payment details yourself, and accept terms yourself: Claude does not handle them. If a password manager extension gets in the way on a site, turn it off there.

## Development

```sh
npm test
npm install && npm run typecheck
```

The tests simulate ElevenLabs, Twilio and the push services: no real call is made.

## Costs

You pay ElevenLabs (subscription credits) and Twilio (per minute) directly. Use prepaid credit or a card with a low spending cap: the dashboard shows what is left, it does not stop you from spending. There is no daily call limit; only the automatic retries are capped, at 20 calls.

## Legal

Recording and AI calls are regulated in many countries: check local rules before use. The template prompt says it is a virtual assistant only when asked; if you must tell people from the start, see **Disclosure** in [`docs/agent-prompt.md`](agent-prompt.md).

## License

MIT, see [LICENSE](../LICENSE).
