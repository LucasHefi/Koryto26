import type { ResearchCatalog, ResearchRecord } from '../../../packages/historical-data/src/research-catalog.ts'

function text(record: ResearchRecord, key: string, fallback = '—'): string {
  const value = record[key]
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback
}

function source(record: ResearchRecord): string {
  return record.sourceIds.join(', ')
}

function Evidence({ record }: { readonly record: ResearchRecord }) {
  return <small className="research-evidence">{record.truth} · {source(record)}</small>
}

function RegistryHeader({ eyebrow, title, detail }: { readonly eyebrow: string; readonly title: string; readonly detail: string }) {
  return <div className="research-header"><p className="eyebrow">{eyebrow}</p><h2>{title}</h2><p>{detail}</p></div>
}

export function ResearchPoliticsPanel({ catalog }: { readonly catalog: ResearchCatalog }) {
  const governmentPrograms = new Set(catalog.governmentPrograms.map((record) => record.governmentId))
  const governmentRoles = catalog.roles.filter((record) => text(record, 'institution') === 'Vláda České republiky')
  return <section className="research-panel" aria-labelledby="research-politics-heading">
    <RegistryHeader eyebrow="VÝZKUMNÝ REGISTR · BUNDLED JSONL" title="Historické vlády, programy a strany" detail={`Načteno ${catalog.summary.totalRecords.toLocaleString('cs-CZ')} zdrojovaných záznamů · cutoff ${catalog.dataCutoff}. Každý řádek zachovává původní provenance.`} />
    <div className="research-grid">
      <article className="research-card"><div className="research-card-head"><h3>Vlády 1992–2026</h3><span>{catalog.governments.length}</span></div><ul className="research-list">{catalog.governments.map((government) => <li key={government.id}><strong>{text(government, 'name')}</strong><span>{text(government, 'validFrom')}–{text(government, 'validTo', 'dosud')}</span><small>{text(government, 'primeMinister', text(government, 'primeMinisterId'))} · program {governmentPrograms.has(government.id) ? 'ano' : 'OPEN'} · roster {governmentRoles.length > 0 && government.id === 'government:current-2026' ? governmentRoles.length : 'OPEN'}</small><Evidence record={government} /></li>)}</ul></article>
      <article className="research-card"><div className="research-card-head"><h3>Programová prohlášení</h3><span>{catalog.governmentPrograms.length}</span></div><ul className="research-list">{catalog.governmentPrograms.map((program) => <li key={program.id}><strong>{text(program, 'title')}</strong><span>{text(program, 'documentDate', text(program, 'validFrom'))}</span><small>{text(program, 'documentStatus')} · {text(program, 'governmentId')}</small><Evidence record={program} /></li>)}</ul></article>
      <article className="research-card"><div className="research-card-head"><h3>Stranické vedení</h3><span>{catalog.partyLeadership.length}</span></div><ul className="research-list">{catalog.partyLeadership.map((leader) => <li key={leader.id}><strong>{text(leader, 'partyName', text(leader, 'partyId'))}</strong><span>{text(leader, 'leaderName')}</span><small>{text(leader, 'periodLabel')} · {text(leader, 'role')}</small><Evidence record={leader} /></li>)}</ul></article>
      <article className="research-card"><div className="research-card-head"><h3>Stranické programy</h3><span>{catalog.partyPrograms.length}</span></div><ul className="research-list">{catalog.partyPrograms.map((program) => <li key={program.id}><strong>{text(program, 'partyName', text(program, 'partyId'))}</strong><span>{text(program, 'title')}</span><small>{text(program, 'documentDate', text(program, 'documentYear'))} · {text(program, 'documentStatus')}</small><Evidence record={program} /></li>)}</ul><p className="research-open">Chybějící programy nejsou nahrazeny odhadem; katalog je označuje jako OPEN.</p></article>
      <article className="research-card"><div className="research-card-head"><h3>Volební katalog</h3><span>{catalog.parties.length}</span></div><p>Volební názvy jsou oddělené od právní identity strany. Kontinuita, stanovy a členství se nesmí dopočítávat z názvu.</p><Evidence record={catalog.parties[0] ?? { id: 'open', kind: 'party', sourceIds: ['open'], truth: 'open' }} /></article>
      <article className="research-card"><div className="research-card-head"><h3>Mandáty a výsledky</h3><span>{catalog.electionResults.length}</span></div><p>Historické výsledky se načítají všechny; u starších voleb jsou nezařazené mandáty explicitně zobrazeny jako OPEN, dokud neprojde normalizace křesel.</p><Evidence record={catalog.electionResults[0] ?? { id: 'open', kind: 'election-result', sourceIds: ['open'], truth: 'open' }} /></article>
    </div>
  </section>
}

export function ResearchEconomyPanel({ catalog }: { readonly catalog: ResearchCatalog }) {
  const sourceCount = catalog.sources.filter((record) => text(record, 'publisher') === 'Český statistický úřad').length
  return <section className="research-panel" aria-labelledby="research-economy-heading"><RegistryHeader eyebrow="MAKROEKONOMIE · DATA REGISTRY" title="Rozšíření časových řad" detail={`Výzkumný katalog je připravený pro roční, kvartální a měsíční pozorování. Aktuální zdrojová kolekce obsahuje ${sourceCount} záznamů ČSÚ; prázdné domény zůstávají OPEN.`} /><div className="research-grid research-grid-metrics">{(['governmentPrograms', 'positions', 'businessInterests'] as const).map((collection) => <article className="research-card" key={collection}><div className="research-card-head"><h3>{collection}</h3><span>{catalog[collection].length}</span></div><p>{catalog[collection].length === 0 ? 'Kolekce není načtená.' : 'Kolekce načtená a validovaná; herní dopad vyžaduje další typovaný model.'}</p></article>)}<article className="research-card"><div className="research-card-head"><h3>Ekonomické ukazatele</h3><span>OPEN</span></div><p>Pro kvartální HDP, ceny, mzdy, zaměstnanost, obchod, dluh a sektorové řady zatím není v datasetu samostatná JSONL kolekce.</p></article></div></section>
}

export function ResearchMediaPanel({ catalog }: { readonly catalog: ResearchCatalog }) {
  return <section className="research-panel" aria-labelledby="research-media-heading"><RegistryHeader eyebrow="MÉDIA A VEŘEJNOST · PROVENANCE" title="Archivní registry a veřejné události" detail="Mediální metadata z roku 1993 zůstávají oddělená od syntetických titulků hry. Kauzy, soudní řízení a etické události se zobrazí až s ověřeným záznamem." /><div className="research-grid research-grid-metrics"><article className="research-card"><div className="research-card-head"><h3>Veřejné události</h3><span>{catalog.publicEvents.length}</span></div><p>{catalog.publicEvents.length === 0 ? '0 ověřených záznamů. Stav OPEN — žádné kauzy ani řízení se nevymýšlejí.' : 'Ověřené záznamy s provenance.'}</p></article><article className="research-card"><div className="research-card-head"><h3>Zdrojový katalog</h3><span>{catalog.sources.length}</span></div><p>Provenance zdrojů se bundluje společně s datovými kolekcemi a je viditelná u každého záznamu.</p></article><article className="research-card"><div className="research-card-head"><h3>Osoby a profily</h3><span>{catalog.people.length}</span></div><p>Profily zachovávají pouze veřejná pole; kompletnost vzdělání a profesních údajů se neprezentuje jako hotová, pokud není ve zdroji.</p></article></div></section>
}
