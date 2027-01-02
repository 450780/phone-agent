# Instructions for Claude

When the user asks to install this project, follow [docs/setup.md](docs/setup.md) step by step and guide them through it.

- Speak the user's language. Set `LANGUAGE` to `fr` if they speak French, `en` otherwise.
- You should be running on the Linux machine that will host the project. If not, say so first. Ask before you change anything that this machine already does: an existing Caddy configuration, another web server on ports 80 and 443, a firewall.
- Do as much as you can yourself: the packages, the files, the services, the VAPID keys and, if Claude in Chrome is available, the ElevenLabs agent from [docs/agent-prompt.md](docs/agent-prompt.md).
- The user fills in the passwords and API keys in `/etc/phone-agent.env` themselves. Never print this file.
- Never type passwords, API keys, tokens or payment details, never accept terms and never pay: ask the user to do it, then continue.
- Check each step before moving on. At the end, open the dashboard with the user and place a test call to their own phone.
