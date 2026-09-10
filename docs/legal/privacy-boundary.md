# Current privacy and local-data boundary

Status: implementation evidence for the current local MVP. This document is not legal advice, a privacy-policy approval, or production clearance.

## Current data flow

The playable `synthetic-mvp-1` runtime has no account, login, location access, contacts access, user political profile, telemetry, analytics, advertising identifier, or remote save service. The application does not send the save document or player choices to a server.

The web/PWA build can request its own static application files and navigation responses from the origin that serves the application. This is application delivery and offline caching, not gameplay telemetry. Adding any remote API, diagnostics, crash reporting, analytics, account service, or third-party content requires a new privacy review and explicit product decision before release.

## Data stored on the device

- IndexedDB stores the current save envelope and its integrity metadata.
- `localStorage` can hold a local migration backup created while upgrading a save. It is not transmitted by the application.
- Cache Storage can hold the PWA shell and static assets needed for offline use.
- The Android wrapper uses the same local web-runtime storage boundary inside the application container.

Users can remove local web data through the browser's site-data controls. On Android they can clear the application's storage or uninstall the application. These operations remove the user's local progress; the application has no server copy from which it could be recovered.

## Export and import

Export happens only after an explicit user action. The JSON document contains:

- save format and format version;
- engine version;
- scenario pack identifier and hash;
- rule-pack version;
- game date and root seed;
- phase, decisions, selected parties, outcomes, and persisted action log;
- an integrity checksum.

An exported file can reveal the player's in-game choices to anyone with whom the user shares it. Import is bounded by a file-size limit, validates the document and checksum, rejects unsupported scenario/rule/engine identity, and does not replace the current save after a rejected import. Legacy schema version 1 remains readable for compatibility but is converted into the current validated runtime state.

## Content boundary

The currently playable scenario uses fictional, synthetic test data and does not display portraits of real people. It does not consume the historical K26-012 research dataset. This statement only describes the current executable path; it does not grant or approve rights for future real-person portraits, historical datasets, third-party data packs, store assets, or production distribution.

## Release conditions still requiring human decisions

Before a production release that changes this boundary, the owner and qualified reviewers must resolve the applicable privacy, licensing, data-source, retention, consent, store-disclosure, and legal questions. An automated green build cannot substitute for those decisions.
