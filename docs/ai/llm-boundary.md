# Optional LLM narrative boundary

`packages/llm-boundary` is the provider-neutral boundary for an optional narrative/presentation layer around the deterministic simulation.

## What this boundary does

- Defines typed, versioned `NarrativeRequest` and `NarrativeResponse` records.
- Carries prompt provenance (`promptId`, template identity/version, and source identifiers) with every prepared request.
- Accepts a deterministic simulation snapshot and produces canonical JSON context with recursively sorted object keys.
- Clones the snapshot before shaping it, so narrative preparation cannot mutate simulation state or rules.
- Redacts configured privacy-sensitive keys before they enter the narrative context.
- Applies bounded snapshot bytes, estimated input tokens, prompt characters, output tokens, and output characters.
- Represents offline/not-configured/user-disabled states explicitly and rejects preparation while disabled.
- Returns stable, provider-neutral errors whose messages do not contain provider details, secrets, paths, URLs, or raw exception text.

The deterministic context hash is a small stable identity for correlation and caching. It is not a cryptographic security primitive.

## What this boundary deliberately does not do

This is **only the boundary**, not provider integration. It does not:

- call an LLM or any other provider;
- import a provider SDK;
- make network requests or read credentials;
- choose a model, transport, retry policy, or provider-specific payload;
- mutate engine rules, canonical state, or simulation outcomes;
- make narrative text authoritative for simulation decisions.

An eventual adapter may consume `NarrativeRequest` and return a `NarrativeResponse`, but that adapter must live outside this package. The engine must remain independent of this optional presentation layer and cannot call an LLM through this package.

## Boundary flow

```text
engine-owned deterministic snapshot
             |
             v
prepareNarrativeRequest
  - offline gate
  - privacy redaction
  - canonical deterministic context
  - provenance
  - request/token/byte bounds
             |
             v
provider adapter (future, outside this package)
             |
             v
createNarrativeResponse
  - output bounds
  - safe, provider-neutral error
```

The request contains a redacted snapshot copy, not a reference to mutable engine state. Equivalent snapshots with different object insertion order produce identical `deterministicContext` and `contextHash`; array order remains meaningful.

## Verification

Package-local checks:

```sh
npm test
npm run typecheck
```

The test suite covers snapshot/rule immutability, offline rejection, request byte/token/privacy bounds, deterministic context, bounded responses, and safe error redaction.
