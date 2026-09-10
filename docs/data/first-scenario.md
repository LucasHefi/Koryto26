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

## Historický časový kotvící bod MVP

Vlastník zvolil jako historický kotvící bod vznik České republiky (1993-01-01) a první prezidentský mandát Václava Havla. Havel byl zvolen 26. ledna 1993 a úřadu se ujal složením slibu 2. února 1993; proto hratelný scénář začíná 1993-02-02. Aplikace nyní načítá ověřený balíček `cz-scenario-1993-havel-v1`; vlastní herní dopady a budoucí události zůstávají samostatně označené jako syntetická simulace.

## Historický ScenarioPack a zbývající otevřené oblasti

**Datum a jurisdikce jsou zvolené a základní balíček s proveniencí je dodaný; OPEN zůstává rozšíření do úplné historické časové řady a právní/licenční read-back.**

Datum `2099-01-01` v syntetickém fixture je pouze sentinel testovacích dat a nesmí být prezentováno jako historický údaj.

Pro uzavření tohoto OPEN je potřeba dodat:

- další ověřené historické zdroje pro období po 2. 2. 1993 a rozšíření do úplné časové řady;
- read-back licencí a SHA-256 pro každý nově přidaný source artifact;
- mapování dalších zdrojů na vlády, zákony, ekonomické řady, média a regionální data.

Balíček `cz-scenario-1993-havel-v1` už má `generated: false` a ověřenou provenance. `FIRST_SCENARIO_PACK` zůstává oddělený fixture, který je výslovně test-only.

## Politická sestava vlády 1993

Startovní pack nyní obsahuje 19 členů první vlády samostatné České republiky
vedené Václavem Klausem a jejich úřady s intervaly platnosti. Údaje vycházejí
z [oficiálního přehledu vlády](https://vlada.gov.cz/cz/clenove-vlady/historie-minulych-vlad/prehled-vlad-cr/1990-1992-cr/vaclav-klaus/prehled-clenu-vlady-24627/); nenahrazují úplný registr všech poslanců, stran a
regionálních aktérů.
