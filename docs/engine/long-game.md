# Fictional long-game runtime

New games can use four version-2 modes: a twelve-month governing mandate, a twelve-month crisis scenario, and career/sandbox games spanning up to three annual elections. The original four-month tutorial remains version 1. All parties, regions, people, institutions and economic values in these modes are fictional.

## Rules and ownership

`game-campaign.ts` routes versioned creation, actions, normalization and projection. `mandate.ts` owns political stages and consequences; `mandate-economy.ts` owns monthly sector settlement and the autonomous central bank. The canonical timeline remains the sole state owner in the Worker. React receives a detached public projection and sends finite branded intents. It cannot specify vote counts, coalition acceptance, court outcomes, money or bank rates.

The monthly loop covers budget approval or provisional spending, regional allocation, bounded policy levels, amendments, coalition negotiation, individual parliamentary votes, upper-chamber/presidential returns, constitutional review where applicable, delayed implementation, conditional events, economic settlement, communication and party work. Existing institutional and stock-flow helpers are called by the simulation. Annual elections update the actual seat distribution; longer games include government formation and opposition. Public case records distinguish disclosed evidence, investigation, trial and a verdict.

The UI exposes six views. Overview and Agenda contain the current choices. State explains finances, chapters, regions, paid sector transfers and bank decisions. Politics contains institutional positions and parliamentary results. Media and public shows events, disclosed cases and polling. More contains goals, electoral history and the rules overview. Consequences and deadlines are displayed from the same projection as available actions.

In opposition the player chooses oversight, cooperation and party work. The governing parties decide emergency responses autonomously. A rival cabinet without enough seats is either explicitly tolerated by Aurora or a caretaker limited to provisional spending and existing laws. The institutional projection identifies this status separately from its modeled stability score; that score is not a count of confidence votes.

## Accounting and units

Money stocks and monthly transactions use safe integers in synthetic millions. The five cash sectors are government, households, firms, banks and foreign. Every recorded transfer has a counterparty. Borrowing and debt redemption are financing transactions, separate from tax receipts and expenditure. Bank-held government bonds match public debt.

C, I, G, X and M are monthly nominal amounts; nominal GDP is their net sum annualized by twelve. Real GDP is separately deflated using the price index. Government purchases exclude benefits and interest. Private investment is an explicit transaction within the aggregate firm sector, so it does not create currency. The model also reports household disposable income, current-account balance, sector stocks, foreign cash changes and currency/price indices. These identities do not imply historical calibration or a full bank-credit model.

Interest uses the annual rate divided by twelve. The model bank has five independently voting members and scheduled meetings; the player cannot set its policy rate. Insufficient funding is recorded as unfunded spending rather than inventing money. Regional investment and new service capacity follow actual paid health, education and investment transfers; production uses the previously observed service capacity.

Policy, inflation, unemployment, debt/GDP, polling and other rates carry explicit units. Basis points equal one hundredth of one percent. Whole-percentage social indicators and abstract party-resource points are distinct from money.

## Compatibility and recovery

The `campaign-v1:` marker versions the serialized command vocabulary; it remains the envelope for complete intent/choice payloads in both campaign generations. Campaign metadata separately records rules generation 1 or 2. Version 2 saves use engine `mandate-2`, rule pack `fictional-republic-2` and a mode-specific scenario identity. The first start action must agree with the metadata and mode.

The version router leaves `campaign.ts` unchanged. Old tutorial saves retain their exact outcome and public replay checkpoint. New imports are replayed in a separate Worker before the existing revision/CAS queue may replace a save. Recovery checks version, phase, date and public checkpoint. Checkpoints detect replay mismatch; they are not authentication or protection from a hostile same-origin script.

## Local verification

Run `corepack pnpm --filter @koryto26/engine-core test` for mechanics/accounting and `corepack pnpm run test` for application and save integration. `tests/e2e/campaign-runner.mjs` verifies tutorial compatibility and PWA activation. `tests/e2e/mandate-runner.mjs` exercises long modes in the built app, including government/opposition, actual Worker commands, persisted decisions, responsive controls, imports and offline recovery. Both require a current `tools/release/web-artifact.mjs build` and an installed browser runtime; explicit runtime overrides are documented in `docs/qa/e2e.md`.

Historical play with arbitrary dates or real people requires a separate validated data/rules package. This fictional simulation does not silently fill missing historical coverage or determine release, licensing or device acceptance.
