import { useState } from 'react'

export type NewGameChoice = 'mandate' | 'crisis' | 'career' | 'sandbox' | 'standard'

interface NewGamePanelProps {
  readonly busy: boolean
  readonly onStart: (choice: NewGameChoice) => void
  readonly embedded?: boolean
}

const MODES: ReadonlyArray<{ choice: NewGameChoice; title: string; duration: string; description: string; objective: string }> = [
  { choice: 'mandate', title: 'Vládní mandát', duration: '12 měsíců', description: 'Převezměte vládu, sestavte rozpočet a propojte politické sliby s výsledky ve všech regionech.', objective: 'Udržte důvěru, veřejné finance a podporu pro další vládu.' },
  { choice: 'crisis', title: 'Země v krizi', duration: '12 měsíců', description: 'Začněte pod tlakem. Reagujte na události, obnovujte služby a hledejte podporu pro potřebná opatření.', objective: 'Stabilizujte zemi a zvládněte krizi do konce mandátu.' },
  { choice: 'career', title: 'Politická kariéra', duration: 'Až 36 měsíců', description: 'Projděte několika volbami. Vaše pověst, rozpočet i důsledky rozhodnutí pokračují do dalších období.', objective: 'Budujte dlouhodobou podporu a obstojte ve vládě i opozici.' },
  { choice: 'sandbox', title: 'Volná hra', duration: 'Až 36 měsíců', description: 'Vyzkoušejte vlastní politický směr a sledujte, jak se země mění během více volebních období.', objective: 'Určete si vlastní priority; ekonomika a instituce dál platí.' },
  { choice: 'standard', title: 'Krátký úvod', duration: '4 měsíce', description: 'Seznamte se s rozhodováním, vyjednáváním, hlasováním a následky v krátké původní kampani.', objective: 'Projděte první mandát a zjistěte, jak rozhodnutí ovlivní volby.' },
]

export function NewGamePanel({ busy, onStart, embedded = false }: NewGamePanelProps) {
  const [selected, setSelected] = useState<NewGameChoice>('mandate')
  const mode = MODES.find((candidate) => candidate.choice === selected)!
  return <section className={`new-game-panel${embedded ? ' new-game-embedded' : ''}`} aria-labelledby="campaign-intro-heading" aria-busy={busy}>
    {!embedded && <header className="new-game-heading">
      <p className="new-game-kicker">Koryto 26 · Nová hra</p>
      <h1 id="campaign-intro-heading">Země se mění.<br />Rozhodnutí jsou na vás.</h1>
      <p>Veďte Auroru ve fiktivní zemi. Vyjednávejte zákony, pečujte o veřejné služby a vysvětlujte obyvatelům skutečné výsledky. Každé rozhodnutí má pokračování.</p>
    </header>}
    <fieldset className="new-game-modes" disabled={busy}>
      <legend>Vyberte způsob hry</legend>
      {MODES.map((item) => <label className="new-game-mode" key={item.choice} data-selected={selected === item.choice}>
        <input type="radio" name="new-game-mode" value={item.choice} data-mode={item.choice} checked={selected === item.choice} onChange={() => setSelected(item.choice)} aria-describedby={`new-game-${item.choice}-description`} />
        <span className="new-game-mode-content">
          <span className="new-game-mode-topline"><strong>{item.title}</strong><span>{item.duration}</span></span>
          <span id={`new-game-${item.choice}-description`}>{item.description}</span>
          <span className="new-game-objective">{item.objective}</span>
        </span>
      </label>)}
    </fieldset>
    <div className="new-game-start">
      <div><p className="new-game-kicker">Váš příští příběh</p><strong>{mode.title}</strong><p>{mode.objective}</p></div>
      <button type="button" disabled={busy} data-mode={selected} data-intent="start" data-choice={selected} onClick={() => onStart(selected)}>{busy ? 'Připravujeme hru…' : selected === 'standard' ? 'Zahájit krátký úvod' : selected === 'mandate' ? 'Zahájit mandát' : 'Zahájit hru'}<span aria-hidden="true">→</span></button>
    </div>
    <p className="new-game-fiction">Fikce / simulace. Strany, osobnosti, ekonomické údaje a události jsou součástí herního modelu. Historický katalog je samostatný zdroj a neurčuje průběh této hry.</p>
    <p className="new-game-status" role="status" aria-live="polite">{busy ? 'Hra se připravuje. Počkejte prosím.' : `Vybráno: ${mode.title}, ${mode.duration.toLocaleLowerCase('cs-CZ')}.`}</p>
  </section>
}
