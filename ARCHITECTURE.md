# MorphDesk — Architecture

SNH'26 · Web Development · WD-02 WebMorph

## Product
An on-call incident console that restructures its interface around what the
engineer is trying to do. Layouts are COMPUTED from intent + context +
feedback. No layout is stored or hardcoded per intent.

The system never executes actions (that would be WD-05). It only decides what
is shown, in what order, how dense, and with which controls.

## Pipeline
text -> intent/parse -> StructuredIntent
context/ (device, viewport, urgency, stage, a11y) -> UIContext
registry/ (component manifests) + feedback/ (learned weights)
-> engine/score -> engine/compose -> LayoutSpec -> ui/ renders it
-> user pins/hides -> feedback/ -> next layout changes

## Modules (src/)
- data/      seeded mock data + dataService (the ONLY way UI gets data)
- intent/    lexicon, entity/time extraction, classifier, clarification
- context/   hooks for device, viewport, media queries, Context Lab overrides
- engine/    score.ts, compose.ts, navigation.ts, explain.ts — PURE functions, no React
- registry/  component manifests + component implementations
- feedback/  pin/hide/weights, persisted in localStorage
- bench/     scripted tasks: static layout vs adaptive layout
- ui/        shell, intent bar, renderer, Context Lab, Why panel

## Scoring
score(c) = 0.40*goal + 0.25*stage + 0.15*entityMatch + 0.10*urgencyFit
         + 0.10*learned - lambda(urgency, screen) * densityCost
compose() fills an attention budget greedily by score, respecting pins/hides,
then picks nav pattern (stepper / flow / tabs) and controls variant.

## Goals (5) and stages (4)
Goals: investigate_failures, diagnose_latency, assess_deploy, triage_alerts, verify_recovery
Stages: triage, diagnose, mitigate, verify

## Rules for every contributor (human or AI)
1. Types live in src/types.ts. Do not change them without the owner's approval.
2. Components are placed ONLY via manifests + compose(). Never `if (goal === X) render Page`.
3. engine/ has no React imports and every function has Vitest tests.
4. UI reads data only through src/data/dataService.ts.
5. One task at a time, small commits, tests green before commit.
6. Do not add libraries without approval.

## Out of scope
Auth, database, real integrations, LLM chat, executing actions, multi-user, theming.
Optional later: small FastAPI behind dataService, with a local-data fallback.
