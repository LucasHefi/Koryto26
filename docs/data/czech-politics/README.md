# Česká politika — zdrojovaný výzkumný dataset

> Stav výzkumného datasetu: `RESEARCH / PARTIAL`; produkční historický základ scénáře je veden samostatně jako `cz-scenario-1993-havel-v1`.

Tento adresář je první, průběžně rozšiřovaný datový základ pro Koryto26. Obsahuje pouze veřejné a ověřitelné profesní/politické informace o národní úrovni České republiky. Každý věcný záznam musí odkazovat na `sourceId` v `sources.jsonl`.

## Hranice první etapy

- prezident České republiky;
- aktuální vláda, premiér a ministři;
- aktuální Poslanecká sněmovna a Senát;
- národní legislativní volby (ČNR 1990/1992, následně Poslanecká sněmovna) od roku 1990;
- přímé volby prezidenta od roku 2013.

Kraje, obce, Evropský parlament a samostatné úplné profily stran jsou následná etapa. Výsledky voleb jsou nejprve ukládány jako ověřené statistické výsledky; neznamenají ještě schválený herní ScenarioPack.

## Datová disciplína

- `historical_fact` = údaj přímo doložený zdrojem;
- `derived` = deterministicky odvozený údaj, u kterého je uvedený vstupní zdroj;
- `reported_claim` = veřejně uváděné tvrzení, které není tímto datasetem potvrzeno jako pravda;
- `open` = mezera nebo nedostupný údaj, který se nesmí doplňovat odhadem.

Postoje se zapisují pouze jako datované výroky nebo programové pozice se zdrojem. Kauzy se zapisují pouze jako veřejně doložené události se stavem řízení/výsledku; fámy a neověřené osobní útoky se nezařazují. Neobsahujeme rodinné údaje, přesné bydliště, kontakty, identifikátory dokladů, zdravotní údaje ani neveřejné finanční informace.

## Soubory

- `manifest.json` — cutoff, scope, verze a seznam datových souborů;
- `schema.json` — strojově čitelný popis recordů;
- `sources.jsonl` — zdrojový katalog a provenance;
- `people.jsonl` — stabilní profily osob; u členů vlády také explicitní sekce `officialProfile` a u aktuálních poslanců/senátorů veřejná pole `parliamentaryProfile`/`senateProfile` z oficiálních registrů;
- `roles.jsonl` — ústavní, vládní a parlamentní působení;
- `governments.jsonl` — aktuální vláda a 16 ověřených historických kabinetních období 1992–2025;
- `government-programs.jsonl` — osm oficiálních plných textů vládních programů (1992, 1996, 1998, 2002, 2004, 2006, 2010, 2021), další programy jsou další etapa;
- `elections.jsonl` — volební události a kola;
- `election-results.jsonl` — výsledky podle kandidujícího subjektu/kandidáta;
- `parties.jsonl` — katalog 269 všech kandidujících názvů/koalic odvozený z volebních výsledků (bez předpokladu právní kontinuity);
- `party-leadership.jsonl` — ověřené časové úseky předsednictví stran; první sady KDU-ČSL 1990–2006, ODS 1991–současnost, KSČM a Sociální demokracie;
- `party-programs.jsonl` — jednotlivé oficiální stranické programy a programové dokumenty s datem schválení a odkazem na plný text (KSČM 1992, ODS 1992/1996/1998, KDU-ČSL 1992/1996/1998, SOCDEM 2025);
- `positions.jsonl` — datované veřejné postoje a výroky; první průchod obsahuje programové závazky vlády, nikoli automaticky připisované osobní názory;
- `business-interests.jsonl` — explicitní profesní/podnikatelské vazby uvedené v oficiálních profilech; nejde o úplný registr vlastnictví nebo střetů zájmů;
- `public-events.jsonl` — ověřené institucionální, právní a veřejné události s poctivým stavem; osobní kauzy se nezařazují bez konkrétního primárního nebo archivního artefaktu;
- `coverage.json` — průběžná mapa pokrytí a otevřených mezer;
- `raw/` — archivované HTML/XML snapshoty použitých oficiálních výsledkových a seznamových endpointů;
- `collect_official.py` — opakovatelný import aktuálního oficiálního průřezu;
- `validate.py` — fail-closed validátor provenance, intervalů a vazeb.

## Aktualizace

`dataCutoff` určuje, ke kterému dni je dataset zamýšlen. `retrievedAt` u zdroje určuje, kdy byl zdroj ověřen. Změna zdroje nebo významného faktu vyžaduje nový read-back, aktualizaci coverage a znovuspuštění validátoru. Živé scrapování se nespouští v herním runtime.

## Stav pokrytí

Aktuální počty a mezery jsou v `coverage.json`. Domény `partyLeadership`, `partyPrograms`, `mediaArchives` a `macroSeriesExtended` jsou v mapě vedeny samostatně a stav `OPEN/PARTIAL` je záměrně explicitní. Prázdný nebo neúplný soubor je legitimní stav `OPEN`, nikoli důkaz, že údaje neexistují.

## Ověření

```text
python3 docs/data/czech-politics/validate.py
```
## Runtime

`apps/game/src/historical-catalog.ts` bundluje všechny výzkumné JSONL kolekce přes fail-closed loader z `@koryto26/historical-data`. Katalog se načítá při startu aplikace, zachovává `truth` a `sourceIds` u každého záznamu a jeho vstupy jsou součástí webové provenance. Prázdné nebo neúplné kolekce se v UI zobrazují jako `OPEN`; runtime je nenahrazuje syntetickými fakty.
