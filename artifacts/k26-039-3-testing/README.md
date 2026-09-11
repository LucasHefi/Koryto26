# K26-039/3 — testovací artefakty

Tato sada obsahuje malé, reprodukovatelné vstupy pro veřejný v3 replay, save/restore a browser smoke. Artefakty jsou oddělené od zdrojového kódu a neobsahují canonical state ani živá data.

## Replay CLI

Validní plán:

```bash
node --experimental-strip-types tools/simulation/expanded-run.mjs \
  --plan artifacts/k26-039-3-testing/expanded-plan-mandate.json
```

Očekávání: JSON report se `schemaVersion: 2`, `provenance: "simulated"`, `source: "unavailable"`, třemi trace položkami a posledním `operationId: "op:0003"`.

Tampered plán má selhat před vytvořením runtime:

```bash
node --experimental-strip-types tools/simulation/expanded-run.mjs \
  --plan artifacts/k26-039-3-testing/expanded-plan-tampered.json
```

Očekávání: exit code `2`, žádný report na stdout.

## Save/restore případ

`save-restore-case.json` popisuje stejnou akční sekvenci pro payload3. Test má vytvořit report přes `runSimulation2`, zakódovat ho přes `encodeExpandedSave`, dekódovat přes `decodeExpandedSave` a ověřit cold replay, checkpoint, single conditional CAS a odmítnutí tampered importu bez zápisu.

## Browser smoke

`browser-smoke-matrix.json` je checklist pro lokální URL `http://127.0.0.1:4175/`. Pro každý viewport ověř:

- žádný horizontální overflow,
- text `PUBLIC PROJECTION / SIMULATED`,
- rozhodovací tlačítko je dostupné z klávesnice,
- potvrzení rozhodnutí posune operaci z `op:0002` na `op:0003`,
- konzole nehlásí chyby ani po reloadu.

## Související automatické kontroly

```bash
node --experimental-strip-types --test \
  packages/app-integration/test/expanded-simulation.test.ts \
  packages/app-integration/test/expanded-save.test.ts
node --experimental-strip-types --test tools/simulation/expanded-run.test.mjs
```
