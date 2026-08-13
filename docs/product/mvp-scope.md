# KORYTO 26 — MVP scope jako produktový kontrakt

- **Stav:** návrh kontraktu připravený k produktovému schválení
- **Účel:** uzavřít první implementovatelný rozsah, nikoli tvrdit, že je už implementován
- **Primární režim:** single-player, offline-first, mobile-first
- **Základní produktová jednotka:** jeden dokončitelný historický vertikální řez
- **Související architektura:** [ADR-0001](../adr/0001-target-architecture.md)
- **Zdroj produktového směru:** auditovaná specifikace KORYTO 26 v2.0

> Tento dokument je závazný pro první implementaci pouze po schválení otevřených rozhodnutí v kapitole 4. Pokud je zde něco uvedeno jako pozdější fáze, nesmí se to potichu vrátit do MVP jako skrytý předpoklad.

## 1. Produktová věta a výsledek MVP

**KORYTO 26 je datově ukotvená politická simulace, ve které hráč obdrží briefing, vyjedná podporu, připraví zákon nebo rozpočet, sleduje zpožděnou implementaci, řídí veřejnou komunikaci a průzkumy a nakonec projde volbami.**

MVP je úspěšné, když tento cyklus funguje jako souvislá hra od historického startu až po volební výsledek. Nemá dokazovat šíři celé republiky ani úplnost historie. Má ověřit, že rozhodnutí vytvářejí politickou cenu, institucionální proces, zpožděné následky a nejistý volební výsledek.

### 1.1 Cílový uživatel a job-to-be-done

- Hráč chce pochopit, **co se změnilo, proč na tom záleží a do kdy musí jednat**.
- Hráč chce vyzkoušet alternativní politické rozhodnutí bez toho, aby hra vydávala simulaci za historický fakt.
- Hráč musí být schopen uložit rozehranou větev, zavřít aplikaci, pokračovat offline a přenést save mimo lokální úložiště.

### 1.2 Co MVP prokazuje

1. Politická simulace je jeden propojený cyklus, ne sada izolovaných dashboardů.
2. Hráčův záměr prochází jednáním a institucemi; není automaticky splněn.
3. Zákon, rozpočet a politika mají účinnost, kapacitu a zpoždění.
4. Média a průzkumy mění informace a očekávání, nikoli přímo volební výsledek pevným bonusem.
5. Volby vyhodnotí výsledky předchozí větve a mohou hráče porazit.
6. Stejný save, seed a posloupnost příkazů dávají stejný výsledek.
7. Základní hraní nevyžaduje účet, backend ani dostupnou síť.

## 2. Hranice prvního vertikálního řezu

### 2.1 Povinný tok

```text
Historický start T0
  → Briefing
  → Vyjednávání
  → Návrh zákona nebo rozpočtu
  → Hlasování / schválení a plán implementace
  → Zpožděná implementace a průběžné dopady
  → Média a průzkumy
  → Kampaň / volební období
  → Volby a výsledek
  → Souhrn větve + možnost uložit/exportovat
```

Každý krok musí mít viditelný vstup, výsledek, vysvětlení a další dostupné akce. Nesmí existovat „magický“ přechod, který změní autoritativní stav bez doménové události.

### 2.2 Historický startovní milník — doporučení a OPEN rozhodnutí

**Doporučený kandidát:** bezprostřední povolební/koaliční-formační okno po jedněch volbách do Poslanecké sněmovny v podporovaném českém období od roku 1993. Tento typ startu nejlépe pokrývá celý požadovaný řez: briefing o výsledku, vyjednávání většiny, vznik vlády, první zákon nebo rozpočet, zpožděnou implementaci, mediální a průzkumnou reakci a následné volby. Kandidát musí být vybrán podle toho, pro které okno lze uzavřít konzistentní oficiální data, právní pravidla, rozpočtový baseline, volební fixture a licenci zdrojů.

**Přesné OPEN rozhodnutí, které nesmí být domyšleno:**

> **OPEN-MILESTONE:** Vlastník produktu musí schválit přesný první historický startovní milník — konkrétní volby, datum `T0`, startovní roli/postavu, datový cutoff, použitý RulePack a rozsah reálných osob — před uzavřením historického ScenarioPacku a před implementací historických fixture.

Tento dokument **nevymýšlí historické datum ani volbu**. Do schválení `OPEN-MILESTONE` se používá pouze `T0` jako typovaný placeholder v kontraktech a testovacích fixture. Doporučení kandidáta není schválení obsahu.

### 2.3 Hráčská role v MVP

MVP podporuje jednu souvislou startovní roli:

- **primárně:** premiér nebo pověřený předseda vlády v povolebním vyjednávání;
- **volitelný alias stejné mechaniky:** předseda koaliční strany, pokud jej schválený milník právně a datově podporuje.

Nejde o dvě oddělené kariéry. Vlastník produktu musí určit jednu výchozí roli v `OPEN-MILESTONE`; ostatní role jsou mimo MVP.

### 2.4 Minimální herní obsah

MVP obsahuje pouze obsah potřebný k průchodu toku:

- jeden historický ScenarioPack s neměnným snapshotem k `T0`;
- jeden odpovídající RulePack s procedurami platnými k `T0` a v horizontu scénáře;
- vládu/kabinet, prezidenta, Poslaneckou sněmovnu, relevantní strany a koaliční a opoziční aktéry v rozsahu milníku;
- omezený, zdrojovaný seznam skutečných osob **nebo** schválený fiktivní přepínač; ne obojí jako dva paralelní obsahové produkty;
- jeden běžný legislativní návrh a jeden roční rozpočtový problém jako dvě varianty stejné decision pipeline;
- jeden až několik parametrů, které mají účetní dopad a implementační lag; ne desítky sliderů bez mechaniky;
- omezenou sadu stavových událostí relevantních pro dané období;
- reprezentativní média, informační zdroje a průzkumy s měřicí chybou;
- jednu volební pipeline s kontrolním součtem a výsledným stavem;
- briefing, agenda/decision sheet, detail příčin a závěrečný souhrn.

Počty osob, stran, událostí a článků nejsou samostatný cíl. Každá položka musí mít použití v průchodu nebo být vyřazena z MVP.

## 3. Implementační kontrakt toku

Názvy příkazů a datových typů jsou návrhové identifikátory. Konkrétní TypeScript API se může lišit, ale význam a invarianty níže se nesmí měnit bez aktualizace tohoto dokumentu.

### 3.1 Start a historický snapshot

**Vstup:** schválený `scenarioPackId`, `rulePackVersion`, role/postava, obtížnost a seed.

**Systém vytvoří:**

- neměnný `HistoricalSnapshot` k `T0`;
- `PlayerKnowledgeState` obsahující jen informace dostupné postavě;
- alternativní větev od okamžiku prvního hráčova zásahu;
- kalendář a nejbližší deadline.

**Povinné vlastnosti:**

- fakt, odhad a simulovaný stav jsou v UI odlišeny;
- jméno, funkce, strana, mandát a právní pravidlo mají interval platnosti a zdroj;
- události po `T0` nejsou hráči známé před svým `observedAt`;
- po odpojení od historie se budoucí výsledek nevynucuje jako replay skutečných dějin.

### 3.2 Briefing

Briefing je domovská obrazovka a první hratelný výstup.

Musí zobrazit:

- datum, roli a politickou situaci;
- 1–3 prioritní rozhodnutí nebo deadliny;
- změny od posledního kroku s krátkým vysvětlením;
- známé postoje klíčových aktérů a jejich nejistotu;
- stav rozpočtu/zdrojů a politické podpory v rozsahu role;
- zdroje a označení jistoty informace.

Hráč z briefingu otevře konkrétní decision sheet. Doporučení poradce je doporučení, nikoli automatické rozhodnutí.

### 3.3 Vyjednávání

Hráč vytvoří nabídku alespoň jednomu relevantnímu aktérovi. Nabídka obsahuje:

- podporovaný návrh nebo prioritu;
- personální/procedurální nebo rozpočtový požadavek v rozsahu scénáře;
- časovou platnost a podmínku ukončení;
- veřejnou a případně neveřejnou část, pokud je tato mechanika schválena pro milník.

Aktér může nabídku přijmout, odmítnout, protinabídnout nebo jednání odložit do deadline. Výsledek zaznamená důvody a změnu vztahu/reputace. Neexistuje automatické „má většinu, takže souhlasí“.

### 3.4 Bill/budget — zákon nebo rozpočet

Hráč připraví jeden strukturovaný návrh. Návrh má alespoň:

- právní typ a proceduru;
- opatření/cíl a parametry v jednotkách;
- přímý rozpočtový dopad nebo náklad;
- potřebnou administrativní kapacitu;
- odhad implementačního zpoždění a nejistoty;
- navrženou účinnost;
- seznam očekávaných i rizikových dopadů.

Hlasování prochází dobově platným procedurálním pravidlem. Pro MVP je přípustná zjednodušená reprezentace detailů komor, ale nesmí být zaměněna běžná zákonná procedura za rozpočtovou proceduru. Návrh může padnout, být vrácen, pozměněn nebo schválen.

### 3.5 Zpožděná implementace

Schválení návrhu pouze vytvoří implementační plán. Ten obsahuje:

- odpovědné instituce;
- kroky a termíny;
- kapacitu a rozpočet;
- stav `planned | in_progress | delayed | partial | complete | blocked`;
- měřitelné výstupy a zpožděné výsledky;
- důvody skluzu nebo částečného selhání.

Výsledek nesmí změnit příslušný indikátor v témže okamžiku jen proto, že hráč vyhrál hlasování. Musí být možné rozlišit přijetí, provedení a pozdější dopad.

### 3.6 Média a průzkumy

Hráč provede alespoň jednu komunikační akci nebo reaguje na mediální událost. Každá zpráva nese zdroj, stáří, důvěryhodnost a stav ověření. Průzkum obsahuje vzorek/nejistotu nebo jiný explicitní model měřicí chyby.

Systém musí umožnit, že:

- média ovlivní salienci, vnímanou kompetenci, mobilizaci nebo důvěru;
- průzkum se může mýlit a nemusí předpovědět volby přesně;
- hráč vidí rozdíl mezi zveřejněným průzkumem a skrytým stavem populace;
- mediální sentiment není přímý `+N` bonus k volebnímu výsledku.

### 3.7 Volby a konec řezu

Na konci definovaného horizontu se spustí volby. Volební pipeline musí:

1. sestavit kandidující subjekty v rozsahu scénáře;
2. vyhodnotit účast/voličské preference s nejistotou a seedem;
3. použít pravidlo a prahy platné pro daný milník;
4. přidělit mandáty a zkontrolovat součty;
5. vytvořit výsledek, politickou interpretaci a stav nové větve.

Konec MVP zobrazí nejen „kdo vyhrál“, ale také hlavní příčiny a zpožděné dopady předchozích rozhodnutí. Volební výsledek se nesmí vynutit tak, aby vždy odpovídal historickému výsledku.

## 4. Data, pravda a právní hranice

### 4.1 Dvě časové roviny

- **Historická rovina do `T0`:** zdrojovaný, verzovaný, neměnný snapshot; žádné pozdější znalosti v hráčově informačním prostoru.
- **Simulovaná rovina po `T0`:** generované události a výsledky označené jako simulace; stejné vstupy a seed jsou reprodukovatelné.

Každé významné tvrzení v UI musí být klasifikovatelné jako `historical_fact`, `derived`, `estimated`, `simulated` nebo `unknown/missing`.

### 4.2 Skutečné osoby

Pokud bude schválen režim s reálnými osobami:

- používají se pouze veřejné, dohledatelné funkce, hlasování, programové postoje a ověřené výroky;
- vymyšlené „skóre korupce“, morálky, zdraví nebo soukromých vztahů se nesmí prezentovat jako fakt;
- budoucí jednání po `T0` je simulace a musí být takto označeno;
- nepravomocné kauzy mají procesní stav a presumpci neviny;
- portrét se použije jen s ověřenou licencí, jinak iniciála/generický avatar;
- faktická chyba musí být dohledatelně opravovatelná novou verzí datového balíku.

Fiktivní režim může být bezpečnější pro satirické nebo citlivé mechaniky, ale jeho zařazení do MVP je samostatné produktové rozhodnutí a nesmí se předpokládat.

### 4.3 Minimální provenance pro ScenarioPack

Každý distribuovaný fakt nebo parametr má:

- stabilní ID a typ entity;
- `validFrom`/`validTo`, případně `observedAt`;
- zdrojová ID a URL/odkaz na evidenci;
- licenci nebo právní status použití;
- úroveň jistoty;
- verzi transformace a balíku;
- záznam ruční opravy, pokud byla provedena.

## 5. Offline a persistence kontrakt

### 5.1 Povinné MVP chování

Po prvním načtení aplikace a scénáře musí hráč bez sítě:

- spustit novou hru;
- provést celý vertikální řez;
- uložit a načíst save;
- zavřít a znovu otevřít aplikaci bez ztráty posledního ověřeného save;
- exportovat save jako přenositelný soubor;
- importovat dříve exportovaný save, pokud je import součástí platformního UI, bez spuštění obsahu archivu.

Lokální save nesmí vyžadovat účet, serverovou databázi ani telemetrii.

### 5.2 Save envelope

Save musí být verzovaný a kontrolovatelný. Minimální metadata:

```text
formatVersion
engineVersion
scenarioPackId + scenarioPackHash
rulePackVersion
createdAtUtc + updatedAtUtc
gameDate
rootSeed
snapshotSequence
snapshot / command log
checksum
```

Implementace může použít IndexedDB/Dexie adaptér podle ADR, ale engine závisí pouze na `SaveRepository` portu. Nevalidní nebo nekompatibilní save nesmí přepsat poslední ověřenou kopii ani být tiše opraven domyšlenými hodnotami.

### 5.3 Export

Export je uživatelská obnova dat, ne diagnostický dump. Musí:

- obsahovat identifikaci verze a integrity;
- mít explicitní velikostní a schématový limit;
- být validován před importem;
- neobsahovat spustitelný kód;
- být označen názvem a datem tak, aby šel ručně rozpoznat.

## 6. Platformní hranice a pořadí dodávky

### 6.1 Součást prvního MVP

- jeden běžící offline-first webový/browserový tok;
- staticky obsluhovatelný build bez backendu v prostředí, které používá vývojový a akceptační test;
- lokální save/load/export a deterministický engine;
- mobilní layout pro hlavní flow, bez horizontálního scrollu.

### 6.2 Pozdější distribuční fáze

**PWA, Apache deployment package a Android APK/AAB jsou pozdější release gates, nikoli důvod rozšiřovat doménový MVP.** Architektura však musí zachovat možnost jejich doplnění:

- jeden webový `dist` pro web/PWA/Capacitor;
- žádná doménová větev podle platformy;
- hash routing a asset cesty slučitelné s Apache podadresářem;
- persistence přes port/adaptér;
- Capacitor jako tenký shell nad stejným webovým buildem.

Pořadí: nejdříve ověřit vertikální řez a offline data v browseru, potom samostatně ověřit PWA/offline update, Apache podadresář a Android APK/AAB. Tyto pozdější gates nesmí být deklarovány jako splněné jen proto, že existuje konfigurace.

## 7. Nefunkční požadavky MVP

- **Determinismus:** stejný ScenarioPack, RulePack, seed a příkazy produkují stejný `stateHash` a relevantní události.
- **Oddělení domény:** engine neimportuje React, DOM, Capacitor ani persistence implementaci.
- **Nezávislost na FPS:** herní čas určuje explicitní scheduler; render loop výsledek nemění.
- **Vysvětlitelnost:** každá významná změna má příčinu, časový lag a úroveň nejistoty.
- **Validace hranic:** příkazy, savy a datové balíky jsou validovány před přijetím.
- **Mobilní použitelnost:** hlavní tok funguje na šířce 320–599 px bez horizontálního scrollu; kritické kroky jsou ovladatelné dotykem i klávesnicí.
- **Přístupnost hlavního toku:** popsané formuláře, viditelný focus, barva není jediný signál, respektování reduced motion.
- **Bezpečnost:** žádný `eval`, dynamické spuštění obsahu save/datového balíku, raw canonical state v produkčním UI nebo tajný klíč v klientském buildu.
- **Auditovatelnost:** změny dat, pravidel a save formátu mají verzi a testovací důkaz.

## 8. Co je mimo MVP

Následující položky nejsou skrytou součástí prvního vertikálního řezu:

- multiplayer, online synchronizace, centrální účty, cloud saves a žebříčky;
- úplná historie 1993–`dataCutoff` nebo libovolný den mimo schválený milník;
- více historických startů, více kariér a volně kombinované role;
- kompletní komunální kandidátky, každá obec a plná regionální granularita;
- detailní model všech ministerstev, všech ekonomických sektorů, zahraniční politiky, války nebo taktiky;
- veřejný editor modů/Data Studio a spustitelný scripting modů;
- generativní LLM jako podmínka hry nebo autoritativní rozhodování engine;
- 3D glóbus/WebGL jako povinné core;
- živé scrapingové aktualizace v klientovi;
- PWA installability, Apache release package a podepsané APK/AAB jako podmínka dokončení doménového MVP; patří do pozdější distribuční fáze;
- monetizace, reklama a politické profilování;
- smyšlená obvinění nebo soukromé charakteristiky reálných osob.

## 9. Rizika a mitigace

| Riziko | Dopad | Mitigace / povinný důkaz |
|---|---|---|
| Není schválen přesný `T0` | Historická data nelze uzavřít a testovat | Zablokovat ScenarioPack gate do rozhodnutí `OPEN-MILESTONE` |
| Neúplná nebo rozporná historická data | Hra působí jako fakticky chybná | Provenance, temporální validace, ruční review a explicitní `unknown` |
| Záměna faktu a simulace u reálných osob | Reputační a právní riziko | Štítky pravdivosti, presumpce neviny, licenční a právní review |
| Nesprávná dobová procedura zákona/rozpočtu | Falešná herní logika | RulePack s citovaným zdrojem a fixture hlasování/procesu |
| Přímý efekt bez lag | Hra je dashboard s bonusy, ne simulace | Implementační plán jako samostatná entita, lag testy, stavové přechody |
| Průzkum jako věštba | Rozhodnutí nemají nejistotu | Vzorek/chyba, oddělení latentního a publikovaného názoru, replay test |
| Korupce jako návod nebo bezrizikový bonus | Bezpečnostní, právní a designové riziko | Abstraktní proces, následky a stopy; žádné operativní instrukce |
| Ztráta nebo poškození save | Ztráta práce hráče | Transakční zápis, checksum, poslední ověřená kopie, export/import test |
| Import škodlivých dat | XSS/RCE nebo DoS | Schéma, limity, text-only rendering, žádné spouštění archivu |
| Rozdíl web/Android/PWA | Nejednotný výsledek a drahá údržba | Jeden `dist`, čistý engine, pozdější artifact parity gate |
| Rozšíření scope během implementace | Vertikální řez se nedokončí | Každá nová funkce vyžaduje změnu tohoto kontraktu a owner approval |

## 10. Required gates před implementací a před vydáním

### G0 — Produktový kontrakt

- schválený tento scope a acceptance dokument;
- schválený `OPEN-MILESTONE` včetně `T0`, role, cutoffu a datových hranic;
- výslovně potvrzeno, že PWA/Apache/APK jsou pozdější fáze;
- jmenován vlastník produktu a vlastník historických dat.

### G1 — Historická/data/legal připravenost

- ScenarioPack má manifest, provenance, licence, cutoff a hash;
- RulePack popisuje platná pravidla pro návrh, rozpočet a volby;
- osoby, obrázky, citace a kauzy prošly review;
- chybějící jistota je přiznaná, ne doplněná smyšleným faktem.

### G2 — Engine a kontrakty

- definované schéma příkazů, událostí, snapshotu a view-modelů;
- deterministický seedovaný scheduler a state hash;
- worker/engine boundary testovatelná bez UI;
- implementace návrhu, procedury, lagu a voleb má invarianty.

### G3 — Vertikální slice

- nový start → briefing → vyjednávání → bill/budget → delayed implementation → media/polls → election je průchozí;
- každá fáze má pozitivní i zamítavou větev;
- závěrečný výsledek obsahuje zdůvodnění a změny od startu;
- hlavní tok je ovladatelný na compact layoutu.

### G4 — Persistence/offline

- save/load/export (a bezpečný import tam, kde je vystaven) funguje bez sítě;
- zavření/obnovení aplikace neztratí poslední ověřený save;
- poškozený, cizí nebo nekompatibilní save je odmítnut s konkrétní chybou;
- stejný export po importu zachová seed, datum, historii a state hash.

### G5 — QA a bezpečnost

- unit, integration, replay a E2E testy jsou zelené;
- proběhne test zdrojů, licencí, XSS/unsafe importu a velikostních limitů;
- kritické UI je keyboard/touch/accessibility smoke-tested;
- není známá chyba, která by zaměnila historický fakt za simulaci nebo přeskočila právní fázi.

### G6 — Pozdější distribuce

G6 se vyhodnocuje až po G0–G5 a je samostatný release track:

- PWA installability a řízená offline cache/update;
- Apache root i podadresář bez serverového backendu;
- Capacitor APK/AAB nad stejným webovým `dist`;
- save/load/export na Androidu a parity replay s webem.

## 11. Implementační pořadí

1. Zapsat schválení `OPEN-MILESTONE` a datový kontrakt.
2. Vytvořit minimální historický snapshot, RulePack a testovací fixture.
3. Postavit headless command/event flow a deterministický replay.
4. Přidat briefing a decision sheet.
5. Přidat vyjednávání a politické závazky.
6. Přidat návrh zákona/rozpočtu, proceduru a implementační lag.
7. Přidat media/polls a volební pipeline.
8. Přidat local persistence, save/load/export/import a offline restart.
9. Teprve potom provést UI/accessibility/performance hardening.
10. PWA/Apache/APK řešit jako navazující distribuční gates, nikoli paralelním rozšiřováním doménového obsahu.

Každý krok musí zanechat systém v testovatelném stavu. Pokud nový krok vyžaduje více historických období, backend nebo druhou platformní implementaci, je to signál, že byl porušen tento scope.
