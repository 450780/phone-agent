# Phone agent

![Phone agent](docs/cover.jpg)

An AI voice agent that makes phone calls for you, and a small dashboard to launch them and read the results.

It runs on a Linux machine of your own (Debian, Ubuntu, NixOS…): one static page and a small Node server, with no database, no dependency and no build. Only your devices can reach it, through Tailscale.

On ElevenLabs, the free tier gives 10K credits (about 10 minutes of calls a month) and the $6 Starter plan gives 30K credits (about 30 minutes a month).

The story behind it: [blog post](https://nicolas-dorriere.fr/blog/phone-agent.html).

## Install

On the machine, open Claude Code and type:

```
Install https://github.com/450780/phone-agent for me.
```

For Claude: follow CLAUDE.md.

Claude does the rest and tells you when it needs you (creating accounts, typing your keys).

You will need a Linux machine that stays on, and ElevenLabs, Twilio and Tailscale accounts. Calls to French numbers only. By hand: [setup guide](docs/setup.md).

![Changelog from 6 December 2026 to 2 January 2027](docs/changelog.svg)
