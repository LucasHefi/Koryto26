# Historický ScenarioPack: Česká republika 1993

`cz-scenario-1993-havel-v1` je první produkčně načtený historický základ hry.
Jeho časový cutoff je `1993-02-02`, tedy den, kdy Václav Havel po složení slibu
nastoupil do úřadu prezidenta České republiky. Samotný stát a Ústava jsou
kotvené k `1993-01-01`.

Balíček je uložený jako typovaný, validovaný záznam v
`packages/historical-data/src/czech-1993.ts` a exportuje se přes veřejný
modul `@koryto26/historical-data`. Každý fakt odkazuje na oficiální zdroj
v `provenance`; loader odmítá neznámé zdroje, neplatná data a záznamy po
cutoffu.

Ověřený obsah:

- vznik republiky a účinnost Ústavy 1. 1. 1993;
- zvolení Václava Havla 26. 1. 1993 a převzetí úřadu 2. 2. 1993;
- vznik České národní banky a právní vznik koruny české 1. 1. 1993;
- volební výsledek České národní rady z června 1992 včetně mandátů, hlasů a účasti;
- ústavní pravidla použitá jako neměnná pravidla scénáře.

Rozpočtové hodnoty, mediální titulky, průzkum a budoucí volby v hratelné
vertikální slice nejsou vydávány za historická data: zůstávají označené jako
syntetická simulace. Úplná časová řada všech vlád, zákonů, ekonomických řad,
médií a regionální politiky po 2. 2. 1993 je další výzkumná etapa a v coverage
mapě se nesmí označit jako hotová bez odpovídajících primárních zdrojů.
