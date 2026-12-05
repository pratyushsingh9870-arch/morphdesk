# MorphDesk

MorphDesk is a deterministic, adaptive on-call incident console that restructures its interface around what an engineer is trying to do, the active workflow stage, alert urgency, device class, input mode, and accessibility settings. Rather than binding fixed views to routes or queries, MorphDesk scores 15 registered panels and composes a device-budgeted `LayoutSpec` with an inline explanation for every included and excluded panel.

- **Live deployment:** https://morphdesk-liard.vercel.app
- **Hackathon:** Built for SpectoV National Hackathon (SNH'26) — Track: Web Development, Problem statement: WD-02 (WebMorph), Project ID: SNH-WD-02.

---

## The problem

Incident dashboards typically present a fixed wall of charts, tables, logs, and runbooks in a static order regardless of what the responder is investigating or what screen they are on. During a P1 outage—especially on a tablet or phone—fixed layouts force engineers to scan or scroll past irrelevant panels before reaching the metric, breakdown, or recovery status needed for the current step.

---

## The solution

MorphDesk treats layout generation as a pure scoring and budgeting function over three runtime inputs: **structured intent** (goal, stage, entities, time range), **UI context** (device, pointer, urgency, stage, accessibility preferences), and **user feedback** (per-goal pins, hides, and weights). High-urgency incidents or smaller viewports reduce the attention budget and surface concise summaries or verdict cards, while calm desktop sessions allow more supporting panels. Every placement and exclusion decision is transparent in the UI and reproducible across reloads.

---

## Key features

- **15 domain panels** rendered dynamically from `MANIFESTS` ([src/registry/manifests.ts](src/registry/manifests.ts)) and [src/ui/panels/registry.ts](src/ui/panels/registry.ts):
  1. `Incident summary`
  2. `Alerts`
  3. `Service health (p95 latency, error status)`
  4. `Failed transactions`
  5. `Failures by gateway and error code`
  6. `Error rate`
  7. `p95 latency`
  8. `Traffic volume`
  9. `Deploys and version changes`
  10. `Possible correlations`
  11. `Related logs`
  12. `Incident timeline`
  13. `Runbook checklist (manual steps)`
  14. `Before, during and after the rollback`
  15. `Back to baseline?`
- **Five deterministic replay presets** ([src/app/clock.ts](src/app/clock.ts), [src/ui/labels.ts](src/ui/labels.ts)): jump between `13:20` (`Payment failures`), `14:15` (`Recovery confirming`), `14:30` (`After the rollback`), `16:00` (`Search latency`), and `18:00` (`End of day`) without wall-clock `Date.now()` drift.
- **`Why this layout` inspector** ([src/ui/WhyPanel.tsx](src/ui/WhyPanel.tsx)): displays current attention pressure, attention-unit and panel-count budgets, per-term score breakdowns for every shown panel, close-ranking notices (`< 0.02`), and grouped reasons for every excluded panel. In static dashboard mode, explains that the layout uses a fixed order without adaptation.
- **Live layout change strip** ([src/ui/ChangeStrip.tsx](src/ui/ChangeStrip.tsx), [src/ui/changes.ts](src/ui/changes.ts)): summarizes additions, exclusions, relative moves, and Context Lab device switches in at most two sentences (`role="status"`).
- **Per-goal Pin, Hide, and Reset** ([src/app/logic.ts](src/app/logic.ts), [src/app/store.ts](src/app/store.ts)): users can pin or hide any panel per goal (`${goal}:${componentId}`), with `hide` taking precedence over `pin`. Preferences persist in browser `localStorage` under `morphdesk.feedback.v1` and can be cleared via `Reset`.
- **Context Lab and static comparison mode** ([src/ui/ContextLab.tsx](src/ui/ContextLab.tsx), [src/engine/staticLayout.ts](src/engine/staticLayout.ts)): desktop/tablet side drawer (hidden on real phones) to simulate `Device` (`Auto`, `Desktop`, `Tablet`, `Phone` with centered `393px` and `820px` frames), `Urgency` (`From alerts`, `P1`–`P4`), `Large text`, `Input` (`Auto`, `Touch`, `Keyboard`), and `View` (`Adaptive` vs `Static dashboard`). Overrides are session-only and never written to `localStorage`.
- **Responsive, keyboard-operable, and accessible UI**: container queries (`@container` / `@min-[480px]:` in [src/ui/PanelFrame.tsx](src/ui/PanelFrame.tsx)) adapt individual panels to their container width (wide main vs narrow desktop right rail vs phone), `44px` minimum touch targets on mobile/touch variants, roving-tabindex arrow-key navigation in tab strips and radio groups, and support for `prefers-reduced-motion`.

---

## How it works

### Pipeline

```text
Question text (IntentBar)
  → rulesDetector (IntentDetector) → StructuredIntent
  → useUIContext + buildContext (with Context Lab overrides) → UIContext
  → MANIFESTS + FeedbackState + previousShown
  → scoreAll() → composeLayout() (or staticLayout() in static mode) → LayoutSpec
  → AppShell + LayoutGrid + PanelFrame (React)
  → Pin / Hide / Reset / Replay / Stage / Context Lab actions → next state
```

### Intent detection and default-service rules

`rulesDetector` ([src/intent/rulesDetector.ts](src/intent/rulesDetector.ts)) matches weighted regex lexicons across five goals (`investigate_failures`, `diagnose_latency`, `assess_deploy`, `triage_alerts`, `verify_recovery`), extracts `service`, `txnType`, `errorCode`, time qualifiers (`after the deploy`, `since lunch`, `last hour`, defaulting to `00:00`–`replayNow` IST), and urgent keywords (`urgent`, `asap`, `p1`, `sev-1`, `critical`):

- **Confidence and clarification:** a single `weight = 1` match is capped at `0.50` confidence (`(score / sum) * min(1, score / 2)`). If no phrase matches (`confidence = 0`), top `confidence < 0.55`, or top-vs-second `margin < 0.15`, the detector sets `needsClarification = true` and prompts the user to pick one of the candidate goals (`ClarificationChips`) without losing the prior active layout.
- **Urgency from active alerts** ([src/app/urgency.ts](src/app/urgency.ts)): when no `URGENT_PATTERN` keyword or simulated override is set, urgency equals the lowest (most severe) alert severity in `(replayNow - 60 minutes, replayNow]`, defaulting to `4` (`P4`) if none are active.
- **Default-service rule** (`defaultService` / `selectDefaultService` in [src/ui/panels/metrics.ts](src/ui/panels/metrics.ts)): single-service panels (`Error rate`, `p95 latency`, `Traffic volume`, `Before, during and after the rollback`, `Back to baseline?`) select:
  1. `intent.entities.service` if it is a known service (`checkout`, `payments`, `catalog`, `auth`, `search`);
  2. Otherwise, the service with the most recent incident anchor (`serviceIncidentAnchor`) at or before `replayNow` (ties broken by highest peak ratio to usual during `[anchor, replayNow]`, then alphabetically);
  3. Otherwise, the service with the highest current `ratioToBaseline` across `errorRate` and `latencyP95` at or before `replayNow`.

### Scoring formula ([src/engine/score.ts](src/engine/score.ts))

$$\text{score}(c) = 0.45 \cdot g + 0.30 \cdot s + 0.10 \cdot e + 0.15 \cdot f - 0.35 \cdot \hat{c} \cdot k$$

| Term | Meaning | Value range |
| --- | --- | --- |
| $g$ (`goal`) | Component relevance to detected goal from manifest | `0..1` |
| $s$ (`stage`) | Component relevance to current normalized workflow stage from manifest | `0..1` |
| $e$ (`entity`) | Entity focus: `1` if intent names `service` (when `needs` includes `service`) or `txnType`/`errorCode` (when `needs` includes `txnType`); else `0.5` | `0.5` or `1` |
| $f$ (`learned`) | Stored feedback weight for `${goal}:${componentId}`, clamped to `[-1, 1]` | `-1..1` |
| $\hat{c}$ (`densityCost / 3`) | Normalized attention cost where manifest `densityCost` is `1`, `2`, or `3` | `0.33..1` |
| $k$ (`attentionPressure`) | `0.5 * urgencyPressure + 0.5 * clamp(screenPressure + largeTextExtra, 0, 1)` | `0..1` |

Pressure components in `src/engine/score.ts`:
- `URGENCY_PRESSURE`: `P1 = 1`, `P2 = 2/3`, `P3 = 1/3`, `P4 = 0`.
- `SCREEN_PRESSURE`: `desktop = 0`, `tablet = 0.5`, `phone = 1`, plus `0.25` when `largeText` is enabled (clamped to `[0, 1]`).
- Components are sorted deterministically by `round2(score)` descending, then `goalRelevance` descending, then registry index ([src/registry/manifests.ts](src/registry/manifests.ts)).

### Composition rules ([src/engine/compose.ts](src/engine/compose.ts))

- **Stage normalization** ([src/engine/navigation.ts](src/engine/navigation.ts)): 15 valid `(goal, stage)` pairs exist across `STAGE_PATHS` (`4` stages for `investigate_failures`, `diagnose_latency`, `assess_deploy`; `2` for `triage_alerts`; `1` for `verify_recovery`). Invalid pairs reset to the goal's first stage.
- **Stability bonus (hysteresis):** panels present in the previous user action under the same `goal` and `stage` receive `+0.05` (`STABILITY_BONUS`), preventing flicker while editing filters or moving the replay clock. Goal or stage changes drop the bonus.
- **Exclusions and precedence:** hidden components are excluded first (`hide` always beats `pin`).
- **Triage anchor:** in stage `'triage'`, `incident-summary` is placed first as `'anchor'` unless hidden.
- **Pins:** goal-scoped pins are placed next in pin order up to `budget.maxItems`; excess pins are recorded with `pinnedNoRoom`.
- **Greedy fill, threshold, and minimum visibility:** remaining components with `round2(score) >= 0.35` (`THRESHOLD`) are added while `placements.length < maxItems` and `used + densityCost <= units`. Below-threshold panels are excluded as `belowThreshold`. If fewer than `3` (`MIN_ITEMS`) panels fit, highest-ranked remaining components are added and flagged `minimumVisibility` (first from `overBudget`, then `belowThreshold` if still needed, setting `lowConfidence = true`).
- **Device & urgency budgets (`BUDGETS`):**

| Device | P1 (`units` / `maxItems`) | P2 (`units` / `maxItems`) | P3 (`units` / `maxItems`) | P4 (`units` / `maxItems`) |
| --- | --- | --- | --- | --- |
| `desktop` (`12` cols) | `10` / `6` | `12` / `7` | `13` / `8` | `14` / `8` |
| `tablet` (`8` cols) | `7` / `4` | `8` / `5` | `8` / `5` | `9` / `6` |
| `phone` (`4` cols) | `4` / `3` | `5` / `3` | `6` / `4` | `6` / `4` |

When `largeText` is active, `units` is reduced by `2` down to a floor of `4` (`MIN_BUDGET_UNITS`).
- **Layout properties:**
  - **Density:** `'focus'` when `k >= 0.67`; `'compact'` on desktop when `urgency >= 3` and `items.length >= 6`; otherwise `'comfortable'`.
  - **Variant:** `'touch'` when `pointer === 'coarse'` or `device === 'phone'`; `'comfortable'` when `largeText` is true; otherwise `'compact'`.
  - **Navigation pattern:** `'tabs'` when `keyboardOnly` is true; `'flow'` on `'phone'`; otherwise `'stepper'`.
  - **Regions:** anchor spans the main area width (`1` row); the first non-anchor panel is `'primary'` (`mainWidth` hero); on desktop, remaining `densityCost = 1` panels go to the `3`-column right `'rail'`; all others are `'secondary'`.

---

## Architecture and workflow

```text
src/ui/          AppShell, ContextLab, IntentBar, ReplayControl, StageNav, ChangeStrip,
                 WhyPanel, LayoutGrid, PanelFrame, 15 panels/* (UI reads data ONLY via dataService)
    ↓
src/app/         Pure state transitions (logic.ts), Zustand store + localStorage feedback (store.ts),
                 replay clock (clock.ts), alert urgency (urgency.ts), UI hooks (useUIContext, useComposition)
    ↓
src/engine/      Pure TypeScript functions (score.ts, compose.ts, navigation.ts, staticLayout.ts) — no React
src/intent/      IntentDetector interface + deterministic rulesDetector.ts
src/registry/    MANIFESTS (15 ComponentManifest definitions + sizes + costs + scores)
src/data/        DataService interface + deterministic createMockDataService / seed.ts
src/types.ts     Shared contracts (Goal, Stage, Urgency, Device, StructuredIntent, UIContext, LayoutSpec, DataService)
```

MorphDesk is **client-only by design**: there is no backend server, external database, or runtime API dependency. Both `DataService` ([src/data/dataService.ts](src/data/dataService.ts)) and `IntentDetector` ([src/intent/detector.ts](src/intent/detector.ts)) sit behind TypeScript interfaces so production integrations can swap implementations without altering `src/engine/` or `src/ui/`.

---

## Technology stack

Versions from [package.json](package.json):

- **UI runtime:** `react` (`^19.3.1`), `react-dom` (`^19.3.1`), `typescript` (`~6.0.3`)
- **Build & dev server:** `vite` (`^8.4.0`), `@vitejs/plugin-react` (`^6.3.0`)
- **Styling:** `tailwindcss` (`^4.3.5`), `@tailwindcss/vite` (`^4.3.5`)
- **State management:** `zustand` (`^5.1.0`)
- **Charts, animation & icons:** `recharts` (`^3.11.3`), `framer-motion` (`^14.14.0`), `lucide-react` (`^1.85.0`)
- **Validation:** `zod` (`^4.6.7`)
- **Testing & linting:** `vitest` (`^5.1.2`), `eslint` (`^10.15.0`), `@eslint/js` (`^10.0.1`), `typescript-eslint` (`^8.73.0`), `eslint-plugin-react-hooks` (`^7.1.1`), `eslint-plugin-react-refresh` (`^0.5.8`)

---

## Recovery verification

Metric recovery and incident comparisons ([src/ui/panels/metrics.ts](src/ui/panels/metrics.ts)) operate strictly on samples at or before `replayNow`:

- **Incident anchor (`serviceIncidentAnchor`):** earliest sample `<= toMs` exceeding `2 × slidingBaseline` (`[toMs - 6h, toMs - 3h]` median, or all samples `<= toMs` if empty), checked across `errorRate` then `latencyP95`.
- **Anchored usual level (`serviceUsual` / `baselineMedian`):** median over the `3` hours strictly before the incident anchor (`[anchor - 3h, anchor - 1ms]`) whenever `>= 6` samples exist, keeping baseline fixed as the replay clock moves forward; otherwise falls back to `slidingBaseline`.
- **Normal threshold (`normalThreshold`):**

$$\text{threshold} = \max\left(1.2 \cdot \text{baseline},\; \text{baseline} + 3 \cdot \text{MAD}\right)$$

where $\text{MAD} = \text{median}(|v_i - \text{baseline}|)$ over the same baseline window.
- **Verdict states and 15-minute rule (`recoveryVerdict` / `aggregateRecovery`):**
  - **Deciding metrics only:** overall recovery verdict combines **error rate** and **p95 latency** (`worst-state` precedence). **Traffic volume is displayed for context only and is not part of the verdict.**
  - `not_recovered`: latest sample at or before `toMs` exceeds `threshold`.
  - `confirming`: both deciding metrics are `<= threshold`, with the latest continuous normal run spanning `< 15` minutes up to `toMs`.
  - `recovered`: both deciding metrics are `<= threshold` continuously for `>= 15` minutes up to `toMs` (for `payments` after the `14:10` normalization, confirmed `Normal since 14:10` at `14:30`).
  - **No incident up to `replayNow`:** when `anchorStartMs === null`, `Back to baseline?` displays `"No incident detected for <service> up to HH:MM"` rather than emitting a prior baseline timestamp such as `"Normal since 18:00"`.
- **Correlation hints ([src/ui/panels/correlations.ts](src/ui/panels/correlations.ts)):** hints are timing-based clues, **not proof of cause**. Four deterministic rules inspect data `<= replayNow`:
  - `deployBeforeIncident`: one hint per forward deploy occurring within `30` minutes before one or more service incident anchors (merging multi-service impacts into a single hint with evidence timestamps).
  - `concentratedFailures`: triggered when a single `(errorCode, gateway)` pair accounts for `>= 60%` of failed transactions during `payments`' detected incident window.
  - `rollbackThenRecovery`: triggered when a service reaches `recovered` within `60` minutes after a rollback event.
  - `noRecentDeploy`: triggered when a service has an incident anchor with no forward deploy in the preceding `30` minutes.

---

## Adaptive vs static comparison

Observed in the live app, not a user study. In `Payment failures` and `Search latency`, position 1 in the adaptive layout is the `Incident summary` anchor panel, placed first on purpose.

### Adaptive panel counts (static shows all 15)

| Task | Desktop adaptive | Phone adaptive | Static (all devices) |
| --- | --- | --- | --- |
| Payment failures (`13:20`) | 5 | 3 | 15 |
| Search latency (`16:00`) | 6 | 3 | 15 |
| Rollback verification (`14:30`) | 8 | 4 | 15 |

### First answer panel position (adaptive / static)

| Task | Desktop | Phone |
| --- | --- | --- |
| Payment failures (`13:20`) | 2 / 4 | 2 / 4 |
| Search latency (`16:00`) | 2 / 3 | 2 / 3 |
| Rollback verification (`14:30`) | 2 / 14 | 1 / 14 |

*(Note: in desktop adaptive Rollback verification at `14:30`, visual top-to-bottom / left-to-right reading order places `Back to baseline?` at position 2 in the top-right rail beside `Error rate`.)*

---

## Synthetic data and replay scenarios

All telemetry is deterministically generated in [src/data/seed.ts](src/data/seed.ts) using a Mulberry32 PRNG ([src/data/random.ts](src/data/random.ts)) with seed `20261201` across a fixed 24-hour window (`2026-11-30T18:00:00+05:30` to `2026-12-01T18:00:00+05:30`) across 5 services (`checkout`, `payments`, `catalog`, `auth`, `search`), 5-minute metric series, 2,000 transactions, 7 deploys, 8 alerts, and timestamped logs.

### Incident timeline (IST, `+05:30`)

| Time | Event |
| --- | --- |
| `Nov 30 20:15`, `22:40` | Baseline deploys (`catalog v4.8.1`, `auth v1.19.0`); `Nov 30 21:05` minor `P4` catalog cache alert |
| `Dec 01 08:45` | `P3` auth token refresh retries alert |
| `09:10`, `10:30`, `11:20` | Routine deploys (`payments v3.5.4`, `checkout v2.13.2`, `search v5.2.0`) |
| `12:55` | `checkout v2.14.0` deployed (`rohan.sharma`), enabling strict `gateway-b` routing |
| `13:00`–`13:45` | Gateway outage plateau: `payments` & `checkout` error rates and p95 latency spike; `gateway-b` `GATEWAY_TIMEOUT` failures surge; alerts fire at `13:04` (`P1` `payments`), `13:06` (`P2` `checkout`), and `13:18` (`P3` `payments`) |
| `13:45` | `checkout` rolled back to `v2.13.2`; failure and error intensity decay linearly |
| `14:10` | `payments` and `checkout` error rates return to baseline (`< 1%`) |
| `15:30`–`16:30` | `search` p95 latency spikes to `2.85×`–`3.15×` baseline (`360 ms+`); alerts fire at `15:36` (`P2`) and `15:45` (`P3`); synonym cache warms by `16:32` |
| `17:10` | `P4` catalog background reindex minor warning alert |

### Replay presets

| Time | Preset ID | Description label |
| --- | --- | --- |
| `13:20` | `failures` | `Payment failures` |
| `14:15` | `confirming` | `Recovery confirming` |
| `14:30` | `recovery` | `After the rollback` |
| `16:00` | `latency` | `Search latency` |
| `18:00` | `end` | `End of day` |

---

## Running locally

```bash
npm ci
npm run dev
npm test
npm run lint
npm run build
```

---

## Testing and quality

- **Automated tests (`npm test`):** **248** Vitest unit tests passing across 14 test files (`0` failures), including a **720-context composer sweep** (`15 valid goal-stage pairs × 3 devices × 4 urgencies × 2 largeText × 2 keyboardOnly`, verifying minimum `3` panels, budget compliance, exclusion accounting, anchor placement, geometry, density, and navigation invariance).
- **Static checks (`npm run lint`, `npm run build`):** zero ESLint errors and clean TypeScript (`tsc -b`) + Vite production build.
- **Browser verification against the live production URL (`https://morphdesk-liard.vercel.app`):**
  - Smoke checks across all five presets (`13:20`, `14:15`, `14:30`, `16:00`, `18:00`) before and after page refresh with `0` console, page, and network (`status >= 400`) errors.
  - Desktop (`1440×900`) and emulated phone (`393×844` via Chromium/Playwright) layout checks verifying `Context Lab` desktop visibility / phone hiding, stacked anchor rows, `>= 44px` mobile touch targets, zero DOM overlap, and zero horizontal overflow.

---

## Limitations

- **Synthetic deterministic data:** all alerts, metrics, deploys, logs, and transactions come from a seeded local generator (`DEFAULT_SEED = 20261201`), not live production telemetry.
- **Rules-based intent detection:** uses regular-expression phrase matching (`rulesDetector`) and does not understand negation (for example, `"no errors today?"` still scores `investigate_failures`).
- **No backend or external database:** runs entirely in the browser; only user pins, hides, and feedback weights persist locally in `localStorage`.
- **Correlation is not causation:** `Possible correlations` reports temporal proximity and error concentration, not root-cause proof.
- **Runbook steps are manual guidance:** `Runbook checklist (manual steps)` marks evidence-backed items (`rollback`, `recovered`) read-only from seeded data and leaves execution steps manual without mutating external infrastructure.
- **Context Lab scope:** built as a desktop/tablet demonstration and testing drawer and intentionally hidden on real phone viewports.
- **Mobile testing scope:** mobile layout and touch-target verification used Chromium/Playwright viewport emulation (`393×844`), not a physical iPhone or iOS Safari device.

---

## Future extension points

*(All items below are design seams in the codebase and are **not implemented**.)*

- **`DataService` (`src/types.ts`, `src/data/dataService.ts`):** swap `createMockDataService()` with an API client fetching real alerts, deploys, logs, metrics, and transactions.
- **`IntentDetector` (`src/intent/detector.ts`):** swap or back `rulesDetector` with an LLM-backed classifier returning `StructuredIntent` with structured entity extraction and confidence calibration.
- **Server-side preferences:** replace `localStorage` persistence (`morphdesk.feedback.v1` in `src/app/store.ts`) with authenticated per-user/team preference storage.

---

## Use of AI tools

Designed and built with AI assistance: Claude for research, architecture, engine code and reviews; Antigravity for implementation tasks; ChatGPT for independent review. [CLAUDE.md](CLAUDE.md) holds the project instructions these tools followed. Design decisions and verification were made by the author.

---

## Project information

- **Project:** MorphDesk
- **Event:** SNH'26
- **Track:** Web Development
- **Problem statement:** WD-02 WebMorph
- **Project ID:** SNH-WD-02
- **Developer:** Pratyush Singh
- **GitHub:** https://github.com/pratyushsingh9870-arch/morphdesk
- **Live deployment:** https://morphdesk-liard.vercel.app
