# Mobile-first UX, accessibility a česká lokalizace — audit contract

## Účel

`apps/game/src/ui-audit/audit.ts` je read-only/static checker pro aktuální game shell. Čte pouze dodané zdrojové texty (`index.html`, entrypoint a CSS) a vrací strojově čitelný report se stavy `PASS`, `PARTIAL` nebo `OPEN`.

Checker kontroluje:

- `lang` na `<html>` a staticky rozpoznatelný český copy;
- mobile-first viewport meta (`width=device-width`, `initial-scale=1`);
- textový nebo ARIA název nativních button/link/form controls;
- přítomnost nativních focusable controls a záporný `tabIndex` jako statický varovný signál;
- statické CSS markers pro `:focus-visible`, foreground/background na interactive control a barevné tokeny.

## Evidence boundary

Tento checker **nespouští browser, DOM, CSS layout engine ani assistive technology**. `PASS` proto znamená pouze shodu zdrojového markeru s contractem; neznamená browser, desktop, device nebo production acceptance.

Každý report obsahuje runtime gates explicitně jako `OPEN`:

1. **Browser keyboard/focus** — je třeba skutečný Tab/Shift+Tab/Enter/Space průchod v živém DOM, ověření pořadí a `:focus-visible`.
2. **Mobile/device viewport + touch** — je třeba reálný browser/device test nejméně pro 320/375/768 px, touch targety, zoom a horizontální overflow.
3. **Computed contrast** — je třeba měření `getComputedStyle` po renderu pro text, control states, focus ring, light/dark a forced-colors; zdrojový marker není výpočet kontrastu.
4. **Assistive technology** — je třeba Accessibility Tree/screen reader ověření skutečných accessible names, headings, landmarks a statusů.

Tyto gatey se nesmí uzavírat buildem, TypeScriptem, statickým regexem ani screenshotem v jiném viewportu. Pokud nejsou provedené, report musí zůstat `OPEN`.

## Výsledek aktuálního shellu

Test fixtures v `apps/game/src/ui-audit/audit.test.mjs` zachycují aktuální stav i očekávaný český PASS fixture bez editace produkčního shellu:

- viewport meta: `PASS`;
- document language: `PARTIAL` — HTML deklaruje `lang="en"`, nikoli `cs`;
- česká lokalizace: `OPEN` — shell copy je převážně anglický a statický audit nenašel český marker;
- button labels: `PASS` — nalezený nativní button má textový accessible name;
- focusable controls: `PASS` — nalezený control je nativní button bez záporného `tabIndex`;
- contrast markers: `PARTIAL` — CSS má fokusový marker a explicitní foreground/background pro hlavní button, ale nemá tokenizovaný barevný kontrakt;
- runtime gates: `OPEN` — žádný browser/device/screen-reader důkaz není součástí statického testu.

Celkový static-source výsledek je proto `PARTIAL`, nikoli runtime accessibility PASS.

## Testovací příkazy

Z explicitního app rootu:

```bash
node --test src/ui-audit/audit.test.mjs
```

Tento test je záměrně oddělený od existujícího `src/shell.test.ts`, protože task scope nedovoluje měnit `apps/game/package.json`. Před release je nutné přidat tento test do canonical app test command a zopakovat všechny runtime gatey.

## Co ještě musí uzavřít runtime/QA

- browser smoke s reálným focus traversal a readbackem `document.activeElement`;
- viewport matrix pro narrow mobile, běžný phone, tablet a desktop, včetně touch/zoom/overflow;
- computed contrast probe v light/dark/forced-colors a na hover/focus/disabled/pressed stavech;
- Accessibility Tree + screen reader kontrola po React renderu;
- pokud bude shell zabalen do desktop/mobile runtime, oddělené ověření packaged/native runtime (browser preview ho nenahrazuje).
