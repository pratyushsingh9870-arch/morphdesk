# MorphDesk

An adaptive on-call incident console. You describe what you are trying to do ("why are payments failing?", "did the rollback fix it?"), and MorphDesk computes a layout of the panels that matter for that goal, stage, device and urgency. Every layout decision is deterministic and explained in the Why panel.

Built for SpectoV National Hackathon SNH'26, Web Development track, problem WD-02 (WebMorph).

**Live demo:** https://morphdesk-liard.vercel.app

## Try it

1. Choose "Payment failures" (13:20) and enter "investigate today's failed transactions".
2. Move to "Recovery confirming" (14:15), then "After the rollback" (14:30), and enter "did the rollback fix payments?".
3. Choose "Search latency" (16:00) and enter "why is search slow".
4. Open "Why this layout" to see each panel's score and the reasons for it.

## How it works

Intent detection (rules, behind a replaceable interface) produces a goal, a stage and the entities you mentioned. A scoring engine ranks 15 components by goal fit, stage fit, entity focus and your pins and hides, minus an attention cost that grows with urgency and smaller screens. A composer fits the best components into a device-specific budget and explains every inclusion and exclusion. Details are in [ARCHITECTURE.md](ARCHITECTURE.md).

## Data

All data is synthetic and generated locally from a fixed seed. There is no backend, no external API and no API key. The app is client-only by design; data access and intent detection sit behind interfaces so a real backend or model can replace them.

## Run locally

```bash
npm ci
npm run dev
npm test
```

## Status

This is a work in progress during the hackathon. Full documentation will be added by 5 December 2026.

## Use of AI tools

This project was designed and built with AI assistance (Claude for architecture, engine code and reviews; Antigravity for implementation tasks). CLAUDE.md holds the project instructions those tools follow.
