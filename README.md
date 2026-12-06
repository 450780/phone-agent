# Phone agent

An AI voice agent that makes phone calls for you, and a small dashboard to launch them and read the results.

The whole thing is one static page and a handful of serverless functions on Netlify, with no server or database to maintain, and it runs for about €5 a month.

On ElevenLabs, the free tier gives 10K credits (about 10 minutes of calls a month) and the $6 Starter plan gives 30K credits (about 30 minutes a month).

The story behind it: [blog post](https://nicolas-dorriere.fr/blog/phone-agent-elevenlabs.html).

## Install

Open Claude Code and type:

```
Install https://github.com/450780/phone-agent for me.
```

For Claude: follow CLAUDE.md.

Claude does the rest and tells you when it needs you (creating accounts, typing your keys).

You will need ElevenLabs, Twilio and Netlify accounts. Calls to French numbers only.
