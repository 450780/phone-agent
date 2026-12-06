# Instructions for Claude

When the user asks to install this project, follow [docs/setup.md](docs/setup.md) step by step and guide them through it.

- Speak the user's language. Set `LANGUAGE` to `fr` if they speak French, `en` otherwise.
- Do as much as you can yourself: copy the repository to a private repository of theirs, run `npx web-push generate-vapid-keys`, create the Netlify project, and, if Claude in Chrome is available, configure the ElevenLabs agent from [docs/agent-prompt.md](docs/agent-prompt.md).
- Never type passwords, API keys, tokens or payment details, never accept terms and never pay: ask the user to do it, then continue.
- Check each step before moving on. At the end, open the dashboard with the user and place a test call to their own phone.
