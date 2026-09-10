# Version 1 fictional tutorial runtime

The short tutorial runs the original four-round fictional mandate. New longer modes use the [version 2 runtime](long-game.md). Both this tutorial and the earlier synthetic demonstration retain their own replay rules; old saves are never silently converted into a different game. Source-grounded Czech research remains a separate catalogue under More and does not drive fictional outcomes.

## Command and state ownership

The application constructs branded `campaign-action` intents with a finite `intent` and `choice`. It cannot submit vote counts, negotiation outcomes, approval, money, or bank rates. Both the browser Worker and headless test transport call the same campaign adapter over one `CanonicalTimeline`. An active campaign rejects legacy and synthetic mutation commands. The canonical snapshot includes private campaign state and its deterministic population, while UI projections exclude the seed, population preferences and internal policy counters.

| Intent | Player choice | Engine result |
| --- | --- | --- |
| start | standard | Initial fictional mandate |
| policy | investment, stability, relief | Proposal and negotiation phase |
| negotiate | partner and concession, or no partner | Actor acceptance or refusal, declared support |
| vote | submit | Individual votes, passage/failure, effective date |
| respond-event | transparent, conceal | Cost, trust, service and integrity consequences |
| advance | day, month | Seven-day implementation lag and monthly fiscal settlement |
| communicate | facts, campaign | Public response, dated noisy poll and explanation |
| next | continue | Next round or election phase |
| election | run | Cohort-based voting and seat allocation |

Policy failure consumes that political round and has no implementation effects. Adopted policies and negotiated commitments affect subsequent budgets. Monthly deficits increase debt; surpluses repay existing debt before increasing treasury. The autonomous bank reacts to model inflation. An integrity chain connects concealed choices to subsequent scrutiny. The same seed and decisions produce the same outcomes; a rejected operation cannot change the campaign.

## Units and model boundary

Money is represented as safe integers in synthetic millions of currency units. Treasury and debt are stocks, revenue/spending are monthly flows, and GDP is annualized output. The engine derives GDP from explicit annualized household consumption, private investment, public purchases, exports and imports: `Y = C + I + G + X - M`. Government purchases exclude debt interest; imports react to domestic demand instead of being an accounting residual. The engine also projects debt/GDP. Rates, poll shares and election vote shares use basis points; election shares sum to 10,000 and seats sum to 100. Public service, trust and government approval indicators use whole percentages. Polls are uncertain measurements and do not expose latent cohort preferences.

This is an explicit fictional game model with 100 individual parliamentary votes and 1,000 weighted synthetic population cohorts. It is not a calibrated model of Czech economic history, a full private-sector balance-sheet model, or an implementation of every historical electoral and constitutional regime. Four monthly policy rounds are the campaign horizon. Fixed events exercise the crisis and integrity chain; they are not historical facts or a complete procedural event system.

## Save and recovery

Every accepted campaign decision is persisted as `campaign-v1:` followed by the complete serialized trusted action. Save metadata identifies `campaign-1`, `synthetic-campaign-1` and `fictional-campaign-1`, including the actual campaign date and fixed seed. Legacy demo saves retain their original identity.

The public projection checkpoint checks deterministic replay equality; it is not an authentication signature. Existing SHA-256 save-envelope validation detects accidental corruption. Import validates in a separate Worker before writing the save through the existing revision/CAS queue. Reload replays the exact action payloads in a fresh Worker and verifies phase, date and checkpoint before enabling controls. Imported state never keeps the previous live Worker. Autosave, explicit saves, gameplay and PWA activation respect recovery and in-flight operation barriers.

## Verification

`corepack pnpm --filter @koryto26/engine-core test` covers deterministic simulation and snapshots. `node --experimental-strip-types apps/game/src/campaign-integration.test.ts` covers both Worker/application adapters, rejected-operation recovery, strategy effects, exact save/replay and invalid import preservation. `node --experimental-strip-types tests/e2e/campaign-runner.mjs` tests the built app, real Worker, IndexedDB, import, offline restoration and responsive keyboard/touch controls. Browser runtime overrides are documented in `docs/qa/e2e.md`.
