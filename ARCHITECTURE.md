# MorphDesk — Architecture

SNH'26 · Web Development · WD-02 WebMorph

## Product
An on-call incident console that restructures its interface around what the
engineer is trying to do. Adaptive layouts are COMPUTED at runtime from
intent + context + feedback. No layout is stored or hardcoded per intent.

The system never executes remediation actions (that would be WD-05). It only
decides which panels are shown, in what order, how dense, in which regions, and
with which controls and navigation pattern.

## Pipeline
```text
text (IntentBar)
  -> intent/rulesDetector (IntentDetector) -> StructuredIntent
  -> app/useUIContext + app/logic:buildContext (with Context Lab simulated overrides) -> UIContext
  -> registry/manifests (15 ComponentManifests) + feedback + previousShown
  -> engine/score -> engine/compose (or engine/staticLayout in static view) -> LayoutSpec
  -> ui/AppShell + ui/LayoutGrid + ui/PanelFrame + ui/panels/* render the layout
  -> user pin / hide / reset / stage / replay / Context Lab actions -> app/store -> next layout
```

## Modules (`src/`)
- `types.ts` — shared contracts (`Goal`, `Stage`, `Urgency`, `Device`, `StructuredIntent`, `UIContext`, `ComponentManifest`, `PlacedItem`, `LayoutSpec`, `FeedbackState`, domain types, `DataService`)
- `data/` — seeded mock data (`random.ts` Mulberry32 PRNG, `seed.ts` deterministic 24-hour dataset with `DEFAULT_SEED = 20261201`), `mockDataService.ts`, and `dataService.ts` (the ONLY way UI gets data)
- `intent/` — `detector.ts` (`IntentDetector` interface) and `rulesDetector.ts` (weighted regex phrase scoring, entity/time/urgency extraction, clarification thresholds)
- `registry/` — `manifests.ts` defining `GRID_COLUMNS`, `GOALS`, `STAGES`, `MANIFESTS` (all 15 panel manifests), `MANIFEST_BY_ID`, and `REGISTRY_INDEX`
- `engine/` — PURE TypeScript functions, zero React or DOM access:
  - `score.ts` — multi-factor utility scoring, attention pressure, and transitive tie-breaking
  - `compose.ts` — hysteresis, hide/pin/anchor precedence, budget filling, minimum visibility, regions, density, variant, and nav selection
  - `navigation.ts` — 15 valid goal–stage pairs (`STAGE_PATHS`), goal-specific stage labels, and stage normalization
  - `staticLayout.ts` — unadapted 15-panel registry-order baseline layout for Context Lab's static comparison view
- `app/` — pure state transitions (`logic.ts`), Zustand store with `localStorage` persistence for `feedback` only (`store.ts`, key `morphdesk.feedback.v1`), replay clock utilities and presets (`clock.ts`), 60-minute trailing alert urgency (`urgency.ts`), and React bindings (`useUIContext.ts`, `useComposition.ts`)
- `ui/` — `AppShell.tsx`, `IntentBar.tsx`, `ClarificationChips.tsx`, `ReplayControl.tsx`, `StageNav.tsx`, `ChangeStrip.tsx` + `changes.ts`, `WhyPanel.tsx`, `ContextLab.tsx`, `LayoutGrid.tsx`, `PanelFrame.tsx`, `PlaceholderPanel.tsx`, `labels.ts`
- `ui/panels/` — `types.ts` (`PanelProps`), `registry.ts` (`PANEL_COMPONENTS`), shared panel helpers (`format.ts`, `useAsync.ts`, `useContainerWidth.ts` with `NARROW_PANEL_PX = 480`, `metrics.ts`, `events.ts`, `correlations.ts`, `runbooks.ts`), and the 15 domain panel components

## Scoring (`src/engine/score.ts`)
Every component `c` receives a deterministic weighted utility score:

```text
score(c) = 0.45 * g + 0.30 * s + 0.10 * e + 0.15 * f - 0.35 * c_norm * k
```

- `g` (`goal`, `0..1`): `manifest.relevance[intent.goal] ?? 0`.
- `s` (`stage`, `0..1`): `manifest.stages[context.stage] ?? 0` (using the normalized stage).
- `e` (`entity`, `0.5 | 1`): `1` if `(manifest.needs.includes('service') && Boolean(intent.entities.service))` or `(manifest.needs.includes('txnType') && Boolean(intent.entities.txnType || intent.entities.errorCode))`; else `0.5`. Time range is excluded so default `"today"` ranges do not skew scores.
- `f` (`learned`, `-1..1`): `clamp(feedback.weights[`${goal}:${componentId}`] ?? 0, -1, 1)`, scoped per goal.
- `c_norm` (`0.33..1`): `manifest.densityCost / 3`, where manifest `densityCost` is `1`, `2`, or `3`.
- `k` (`attentionPressure`, `0..1`):
  `0.5 * URGENCY_PRESSURE[urgency] + 0.5 * clamp(SCREEN_PRESSURE[device] + (largeText ? 0.25 : 0), 0, 1)`
  - `URGENCY_PRESSURE`: `P1 = 1`, `P2 = 2/3`, `P3 = 1/3`, `P4 = 0`
  - `SCREEN_PRESSURE`: `desktop = 0`, `tablet = 0.5`, `phone = 1`
- **Rounding and tie-breaks:** `round2(x) = Math.round((x + Number.EPSILON) * 100) / 100`. `compareScores` sorts by descending `rounded` score, then descending `goalRelevance` (`g`), then ascending `REGISTRY_INDEX` position in `MANIFESTS` (with lexicographical `id` fallback for unregistered test items). Scores within `CLOSE_RANKING = 0.02` are flagged as close rankings in `WhyPanel`.

## Composition (`src/engine/compose.ts`)
1. **Normalize stage:** invalid `(goal, stage)` pairs reset to `STAGE_PATHS[goal][0]` and set `stageChanged = true`.
2. **Score and hysteresis (`STABILITY_BONUS = 0.05`):** components in `previous.shownIds` receive `+0.05` (`stability` term) ONLY when `previous.goal === goal && previous.stage === stage`, then `compareScores` re-sorts. `app/logic.ts` promotes `currentShown -> lastShown` only on user actions (`beginUserAction`), never on background alert updates (`setAlerts`).
3. **Hide always wins over pin:** goal-scoped `hidden` IDs are excluded first (`reason: 'hidden'`) and filtered out from `pinned`.
4. **Triage anchor:** in `stage === 'triage'`, `incident-summary` (`ANCHOR_ID`) is placed first with flag `'anchor'` unless hidden.
5. **Pins:** remaining goal-scoped pinned IDs are placed next in pin order while `placements.length < budget.maxItems` (flag `'pinned'`); overflow pins are excluded with `'pinnedNoRoom'`. Anchor and pins both consume `budget.units` and `budget.maxItems`.
6. **Greedy fill, threshold (`THRESHOLD = 0.35`), and minimum visibility (`MIN_ITEMS = 3`):**
   - Remaining components with `rounded < 0.35` go to `belowThresholdQueue`.
   - Remaining components meeting the threshold are placed greedily while `placements.length < maxItems` and `used + densityCost <= units`; excess count yields `'overItemCap'`, and excess cost queues in `overBudgetQueue`.
   - If fewer than `3` panels fit, top candidates are pulled from `overBudgetQueue` first, then `belowThresholdQueue` (`lowConfidence = true`), flagged `'minimumVisibility'`. Anything left unplaced receives `'overBudget'` or `'belowThreshold'`.
7. **Display order and regions (`assignRegions`):** items are ordered anchor (`0`), then pins in pin order (`1`), then remaining items by `compareScores` (`2`).
   - Anchor is `'primary'` (`cols: mainWidth, rows: 1`).
   - First non-anchor item is the `'primary'` hero (`cols: mainWidth`).
   - On `'desktop'` (`12` cols), remaining `densityCost === 1` items are assigned region `'rail'` (`cols: RAIL_COLUMNS = 3`, reducing `mainWidth` from `12` to `9`). `LayoutGrid` positions rail items in CSS columns `10 / span 3` while keeping DOM order aligned with `layout.items`.
   - All other items are `'secondary'` (`cols: Math.min(size.cols, mainWidth)`). No `'rail'` exists on `'tablet'` (`8` cols) or `'phone'` (`4` cols).
8. **Budgets (`BUDGETS`):**

| Device | P1 (`units` / `maxItems`) | P2 (`units` / `maxItems`) | P3 (`units` / `maxItems`) | P4 (`units` / `maxItems`) |
| --- | --- | --- | --- | --- |
| `desktop` | `10` / `6` | `12` / `7` | `13` / `8` | `14` / `8` |
| `tablet` | `7` / `4` | `8` / `5` | `8` / `5` | `9` / `6` |
| `phone` | `4` / `3` | `5` / `3` | `6` / `4` | `6` / `4` |

`largeText` subtracts `LARGE_TEXT_BUDGET_CUT = 2` from `units`, floored at `MIN_BUDGET_UNITS = 4`.
9. **Density, variant, and navigation:**
   - `density`: `'focus'` if `k >= 0.67`; `'compact'` if `device === 'desktop' && urgency >= 3 && items.length >= 6`; else `'comfortable'`.
   - `variant`: `'touch'` if `pointer === 'coarse' || device === 'phone'`; `'comfortable'` if `largeText`; else `'compact'` (resolved against `manifest.variants`).
   - `nav`: `'tabs'` if `keyboardOnly`; `'flow'` if `device === 'phone'`; else `'stepper'`.

## Intent, urgency, default-service, recovery, correlation, and replay-time rules
- **Intent clarification (`src/intent/rulesDetector.ts`):** triggers `needsClarification = true` when no lexicon phrase matches (`confidence = 0`), `confidence < 0.55`, or top-vs-second goal score `margin < 0.15` (a single `weight = 1` match is capped at `confidence = 0.50`).
- **Active alert urgency (`src/app/urgency.ts`):** lowest numeric severity (`1..4`) among alerts within `(replayNow - 60 minutes, replayNow]`, defaulting to `4` when none are active (`URGENT_PATTERN` text still overrides to `1` unless overridden by `simulated.urgency`).
- **Replay-time bounds:** metric charts, tables, feeds, health checks, recovery calculations, correlations, and runbook evidence clamp queries/ranges with `<= replayNow` so panels never inspect or render timestamps after `replayNow`.
- **Shared default service (`defaultService` / `selectDefaultService` in `src/ui/panels/metrics.ts`):** used by all five single-service panels (`ErrorRateChartPanel`, `LatencyChartPanel`, `VolumeChartPanel`, `RecoveryStatusPanel`, `RecoveryComparisonPanel`):
  1. `intent.entities.service` if valid;
  2. Otherwise, the service with the latest `serviceIncidentAnchor(errorRate, latencyP95, replayNow) <= replayNow` (ties broken by highest peak ratio to usual in `[anchor, replayNow]`, then alphabetically);
  3. Otherwise, the service with the highest current `ratioToBaseline` across `errorRate` and `latencyP95` at or before `replayNow`.
- **Recovery verification (`src/ui/panels/metrics.ts`, `RecoveryStatusPanel.tsx`, `RecoveryComparisonPanel.tsx`):**
  - `serviceIncidentAnchor`: earliest sample `<= toMs` above `2 * slidingBaseline` (`[toMs - 6h, toMs - 3h]` median, or all points `<= toMs` if empty) across `errorRate` then `latencyP95`.
  - `serviceUsual` / `baselineMedian`: uses the `3` hours strictly before `anchorStartMs` when `>= 6` samples exist, falling back to `slidingBaseline`.
  - `normalThreshold`: `max(1.2 * baseline, baseline + 3 * MAD)`.
  - `recoveryVerdict` / `aggregateRecovery`: deciding metrics are **error rate and p95 latency only** (traffic volume is contextual and excluded from the verdict). A service with both deciding metrics `<= normalThreshold` continuously for `>= 15` minutes up to `toMs` is `'recovered'`; `< 15` minutes is `'confirming'`; above threshold is `'not_recovered'`.
  - If no incident occurred up to `toMs` (`anchorStartMs === null`), `shapeRecoveryHeadline` outputs `"No incident detected for <service> up to HH:MM"` rather than reporting an earlier window timestamp.
- **Correlation rules (`buildCorrelationHints` in `src/ui/panels/correlations.ts`):** timing-based clues `<= replayNow` (not proof of cause): `deployBeforeIncident` (one merged hint per forward deploy within `30` minutes before affected incident anchors), `concentratedFailures` (`>= 60%` of failed transactions in `payments`' incident window share `(errorCode, gateway)`), `rollbackThenRecovery` (`recovered` within `60` minutes after a rollback), and `noRecentDeploy` (incident anchor with no forward deploy in the preceding `30` minutes).
- **Runbooks (`src/ui/panels/runbooks.ts`):** per-goal manual steps (`RUNBOOK_STEPS_BY_GOAL`) with read-only `rollback` / `recovered` evidence annotations from data `<= replayNow`.
- **Responsive panel container rules (`src/ui/PanelFrame.tsx`):** panels use Tailwind `@container` and `@min-[480px]:` (matching `NARROW_PANEL_PX = 480`) rather than viewport breakpoints so wide panels, narrow desktop rail cards, and simulated/mobile cards adapt to their own rendered width.

## Context Lab and static dashboard view
- **Session-only simulation state (`src/app/logic.ts`, `src/app/store.ts`):** `AppState` adds `simulated` (`device`, `urgency`, `largeText`, `pointer`, `keyboardOnly`) and `view: 'adaptive' | 'static'`. Neither field is persisted to `localStorage` (only `feedback` persists under `morphdesk.feedback.v1`).
- **Context resolution (`buildContext` & `resolveInput` in `src/app/logic.ts`):** `simulated` values override detected environment and alert/text urgency. For Input: explicit `Touch` sets `pointer: 'coarse', keyboardOnly: false`; explicit `Keyboard` sets `pointer: 'fine', keyboardOnly: true`; `Input Auto` resolves `pointer: 'coarse', keyboardOnly: false` when simulating `phone` or `tablet`, and uses detected `env.pointer` / `false` when simulating `desktop` or `Auto`.
- **UI behaviour (`src/ui/ContextLab.tsx`, `src/ui/AppShell.tsx`, `src/ui/WhyPanel.tsx`, `src/ui/ChangeStrip.tsx`, `src/ui/PanelFrame.tsx`):**
  - `Context Lab` opens as a `360px` side drawer on desktop/tablet (`env.device !== 'phone'`) with keyboard-operable radio groups, a `Large text` switch, and a session-wide `"Simulating <overrides>. Clear"` banner when overrides are active. On desktop screens (`env.device === 'desktop'`), simulating `phone` or `tablet` wraps `<main>` in a centered bordered frame (`393px` or `820px`, `1px` `rule` border).
  - In `view === 'static'`, `compose` returns `staticLayout(MANIFESTS, ctx)` placing all 15 panels in fixed registry order (`region: 'secondary'`, manifest `sizes[device]`, `score: 0`, `reasons: []`, `hidden: []`, `nav: 'stepper'`, `density: 'comfortable'`). `useComposition` does not advance `noteShown`, `WhyPanel` shows only `"Static dashboard: every panel in a fixed order. Nothing adapts to your question, the device or the urgency."`, `PanelFrame` omits score badges, `AppShell` hides pin/hide controls and the feedback reset banner, and `ChangeStrip` renders nothing.

## Goals (5) and stages (4)
- Goals: `investigate_failures`, `diagnose_latency`, `assess_deploy`, `triage_alerts`, `verify_recovery`
- Stages: `triage`, `diagnose`, `mitigate`, `verify`

## Rules for every contributor (human or AI)
1. Types live in `src/types.ts`. Do not change them without the owner's approval.
2. Components are placed ONLY via manifests + `composeLayout()` / `staticLayout()`. Never `if (goal === X) render Page`.
3. `src/engine/` has no React imports and every function has Vitest tests.
4. UI reads data only through `src/data/dataService.ts`.
5. One task at a time, small commits, tests green before commit.
6. Do not add libraries without approval.

## Out of scope
Auth, database, live monitoring integrations, runtime LLM calls, automated remediation actions, multi-user sync, theming.
Optional future extensions (not implemented): replacing `dataService` or `rulesDetector` behind their TypeScript interfaces, or backing preferences with server-side storage.
