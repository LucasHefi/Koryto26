# První ScenarioPack: volební fixture contract

## Doporučený první milestone

Prvním doporučeným milestone je **syntetický/testovací ScenarioPack s jedním
volebním výsledkem**, nikoli tvrzení o konkrétních historických volbách. Balíček
`@koryto26/elections-fixture` tímto milestone ověřuje:

- verzi schématu a diskriminátory `ScenarioPack` / manifestu;
- přesnou aritmetiku: `sum(candidate.votes) = totalValidVotes` a
  `totalValidVotes + totalInvalidVotes = totalVotesCast`;
- fail-closed validaci necelých, záporných, nekonečných a nekonzistentních součtů;
- povinnou provenance pro každý `sourceId`;
- deterministickou serializaci s lexikograficky seřazenými klíči objektů;
- explicitní metadata syntetického fixture (`generated: true`,
  `sourceKind: generated-test`, `trust: test-only`, `fixture://` locator).

Fixture používá záměrně syntetické identifikátory a hodnoty. Čísla `420 + 310 +
170 = 900`, `900 + 100 = 1 000` jsou testovací data, nikoli historický volební
výsledek.

## Contract v kostce

Každý `ScenarioPack` obsahuje:

1. `schemaVersion: 1`, `kind: "scenario-pack"`;
2. manifest s `packId`, `dataCutoff`, `generated` a neprázdným `sourceIds`;
3. neprázdný seznam `provenance`, jehož `sourceId` musí pokrýt všechny odkazy;
4. neprázdné `results` s datem, jurisdikcí, součty a jedním či více contesty;
5. contest s neprázdným seznamem kandidátů a volebními hlasy.

Loader přijímá `unknown` (nebo JSON string přes `loadScenarioPackJson`), kontroluje
přísný tvar bez neznámých polí a vrací typed hodnotu. Loader nic nestahuje,
nevyvozuje chybějící zdroje, neopravuje součty a nepřidává čas ani náhodná ID.

Chyby jsou strojově čitelné přes `ElectionFixtureValidationError.code` a obsahují
field path. Chybějící provenance/source používá `MISSING_PROVENANCE` /
`MISSING_SOURCE`; aritmetické chyby používají `INVALID_TOTALS` /
`INCONSISTENT_TOTALS`.

## OPEN: owner-selected historical date

**OPEN — vlastník musí vybrat první skutečné historické datum a jurisdikci.**
Datum `2099-01-01` v syntetickém fixture je pouze sentinel testovacích dat a
nesmí být prezentováno jako historický údaj.

Pro uzavření tohoto OPEN je potřeba dodat mimo tento package-local fixture:

- vlastnicky potvrzené datum a jurisdikci první historické scénáře;
- konkrétní ověřené source artifacts (např. oficiální výsledkový dokument nebo
  archivní záznam), jejich URL/locator, datum získání, licenci a SHA-256;
- mapování zdroje na jednotlivé volební výsledky a případné pravidlo pro
  neplatné hlasy.

Teprve potom lze přidat historický pack s `generated: false` a důvěryhodnou
provenance. Do té doby je jediným dodaným fixture `FIRST_SCENARIO_PACK`, který je
výslovně test-only.
