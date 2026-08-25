# Česká politika — zdrojovaný výzkumný dataset

> Stav: `RESEARCH / PARTIAL`, nikoli produkční ScenarioPack.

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
- `governments.jsonl` — vlády a jejich základní metadata;
- `elections.jsonl` — volební události a kola;
- `election-results.jsonl` — výsledky podle kandidujícího subjektu/kandidáta;
- `positions.jsonl` — datované veřejné postoje a výroky; první průchod obsahuje programové závazky vlády, nikoli automaticky připisované osobní názory;
- `business-interests.jsonl` — explicitní profesní/podnikatelské vazby uvedené v oficiálních profilech; nejde o úplný registr vlastnictví nebo střetů zájmů;
- `public-events.jsonl` — veřejné kauzy a právní/etické události s poctivým stavem;
- `coverage.json` — průběžná mapa pokrytí a otevřených mezer;
- `raw/` — archivované HTML/XML snapshoty použitých oficiálních výsledkových a seznamových endpointů;
- `collect_official.py` — opakovatelný import aktuálního oficiálního průřezu;
- `validate.py` — fail-closed validátor provenance, intervalů a vazeb.

## Aktualizace

`dataCutoff` určuje, ke kterému dni je dataset zamýšlen. `retrievedAt` u zdroje určuje, kdy byl zdroj ověřen. Změna zdroje nebo významného faktu vyžaduje nový read-back, aktualizaci coverage a znovuspuštění validátoru. Živé scrapování se nespouští v herním runtime.

## Stav pokrytí

Aktuální počty a mezery jsou v `coverage.json`. Prázdný nebo neúplný soubor je legitimní stav `OPEN`, nikoli důkaz, že údaje neexistují.

## Ověření

```text
python3 docs/data/czech-politics/validate.py
```
