# Makroekonomický pack České republiky 1993

`cz-macro-1993-v1` je samostatný historický datový balíček s cutoffem
`1993-12-31`. Obsahuje ověřené roční hodnoty:

- reálný růst HDP: `+1,2 %`;
- průměrná míra inflace: `20,8 %`;
- obecná míra nezaměstnanosti (ILO/VŠPS): `4,3 %`;
- saldo státního rozpočtu: `+1 080 mil. Kč`;
- měsíční průměry kurzu CZK/DEM: leden `17,890`, únor `17,716`, březen `17,619`, duben `17,838`, květen `17,821`, červen `17,657`, červenec `17,399`, srpen `17,454`, září `17,739`, říjen `17,711`, listopad `17,449`, prosinec `17,407` (zdrojová tabulka ČNB).
- kvartální průměry kurzu CZK/DEM: `Q1 17,736`, `Q2 17,770`, `Q3 17,535`, `Q4 17,516`.

Pack je v [`czech-macro-1993.ts`](/run/media/jolanda/Work/Projekty/Koryto26/packages/historical-data/src/czech-macro-1993.ts)
a prochází stejnou validací provenance jako politický pack. V únoru 1993 se
tyto roční výsledky nesmí použít jako předem známé hodnoty; proto nejsou
promítnuty do startovního snapshotu hry. Při přidání pozdějšího scénáře se
vybírají point-in-time podle `observedAt`.

Zdroje tvoří ČSÚ, ČNB a Ministerstvo financí. Kvartální kurzová řada je nyní doplněná; kvartální HDP, ceny, revize národních účtů a detailní rozpad příjmů a výdajů zůstávají další etapou.


ČNB ve své institucionální historii uvádí, že po měnové odluce provedené 8. února 1993
existovala samostatná česká měna de facto ([milníky ČNB](https://www.cnb.cz/cs/o_cnb/20-let-cnb/milniky-uplynulych-20-let/)).
Tato událost je v packu vedena jako `fact:public-event:cnb:currency-separation:1993-02-08`.

ČNB ve své institucionální historii zároveň popisuje zavedení nucené správy
v Kreditní a průmyslové bance v roce 1993. Jde o ověřenou institucionální
událost, nikoli o neověřenou mediální „kauzu“; detailní právní a tiskové
prameny zůstávají otevřeným výzkumným úkolem.
