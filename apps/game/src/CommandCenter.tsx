import { useState } from 'react'
import type { GameState } from './game-model'
import type { ProjectionSnapshot } from '../../../packages/app-integration/src/projection.ts'
import { CZECH_CITIES, CZECH_OUTLINE } from './czech-map'

export type CommandSection = 'overview' | 'agenda' | 'state' | 'politics' | 'media' | 'more'

const ICON_PATHS = {
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  agenda: 'M8 3h8v4H8z M8 5H5v16h14V5h-3 M8 12h8 M8 16h5',
  state: 'M3 10l9-7 9 7 M4 10h16 M6 10v9 M12 10v9 M18 10v9 M3 21h18',
  politics: 'M8 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M2 21v-3a5 5 0 0 1 10 0v3 M16 4a4 4 0 0 1 0 8 M16 14a5 5 0 0 1 6 5v2',
  media: 'M4 10v4h4l10 5V5L8 10H4 M8 14l2 7h4l-2-5 M21 9v6',
  more: 'M5 4h14v17H5z M9 4V2h6v2 M8 9h8 M8 13h8 M8 17h5',
  target: 'M12 3v4 M12 17v4 M3 12h4 M17 12h4 M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0 M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
} as const

export function CommandIcon({ name }: { readonly name: keyof typeof ICON_PATHS }) {
  return <svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON_PATHS[name]} /></svg>
}

const PHASES: ReadonlyArray<{ id: GameState['phase']; label: string }> = [
  { id: 'briefing', label: 'Briefing' }, { id: 'agenda', label: 'Rozhodnutí' },
  { id: 'coalition', label: 'Koalice' }, { id: 'legislation', label: 'Hlasování' },
  { id: 'implementation', label: 'Zavedení' }, { id: 'media', label: 'Kampaň' },
  { id: 'election', label: 'Volby' }, { id: 'complete', label: 'Výsledek' },
]

export function GameProgress({ phase, compact = false }: { readonly phase: GameState['phase']; readonly compact?: boolean }) {
  const current = PHASES.findIndex((item) => item.id === phase)
  return <ol className={compact ? 'campaign-steps' : 'game-progress'} aria-label="Postup herním mandátem">
    {PHASES.map((item, index) => <li key={item.id} className={index === current ? 'is-current' : index < current ? 'is-done' : undefined} aria-current={index === current ? 'step' : undefined}>
      <span className="campaign-step-marker" aria-hidden="true">{index < current ? '✓' : String(index + 1).padStart(2, '0')}</span>
      <strong>{item.label}</strong><small>{index === current ? 'Právě teď' : index < current ? 'Dokončeno' : 'Před vámi'}</small>
    </li>)}
  </ol>
}

const LAYERS = [
  { id: 'state', label: 'Ekonomika', metric: 'finance.treasury', metricLabel: 'Státní pokladna', description: 'Finance, rozpočet a hospodářské podklady.', action: 'Otevřít státní finance' },
  { id: 'politics', label: 'Politika', metric: 'politics.coalition-support', metricLabel: 'Podpora koalice', description: 'Strany, koaliční partneři a rozložení mandátů.', action: 'Otevřít politickou scénu' },
  { id: 'media', label: 'Veřejnost', metric: 'institutions.trust', metricLabel: 'Důvěra v instituce', description: 'Mediální signály, průzkumy a volební kampaň.', action: 'Otevřít média a veřejnost' },
] as const

const { prague, brno, ostrava, plzen } = CZECH_CITIES

export function TacticalMap({ snapshot, pending, stale, onNavigate, fictional = false }: {
  readonly snapshot: ProjectionSnapshot | undefined
  readonly pending: boolean
  readonly stale: boolean
  readonly onNavigate?: (id: CommandSection) => void
  readonly fictional?: boolean
}) {
  const [layerId, setLayerId] = useState<(typeof LAYERS)[number]['id']>('state')
  const layer = LAYERS.find((item) => item.id === layerId) ?? LAYERS[0]
  const metric = snapshot?.metrics?.find((item) => item.id === layer.metric)
  const available = snapshot !== undefined && metric?.status !== 'unavailable' && metric?.value !== undefined
  const campaign = fictional ? snapshot?.campaign : undefined
  const expanded = fictional ? snapshot?.expanded : undefined
  const campaignValue = campaign === undefined && expanded === undefined ? undefined : campaign !== undefined
    ? layerId === 'state' ? campaign.economy.treasury : layerId === 'politics' ? campaign.coalition.supportSeats : campaign.society.trust
    : layerId === 'state' ? expanded!.simulation.economy.treasury : layerId === 'politics' ? expanded!.simulation.coalition.supportSeats : expanded!.simulation.society.trust
  const campaignUnit = layerId === 'state' ? 'mil. j.' : layerId === 'politics' ? 'mandátů' : '%'
  const value = fictional ? campaignValue === undefined ? 'Údaj nedostupný' : `${new Intl.NumberFormat('cs-CZ').format(campaignValue)} ${campaignUnit}` : available ? `${new Intl.NumberFormat('cs-CZ').format(metric.value!)} ${metric.unit === 'currency' ? 'Kč' : metric.unit === 'percent' ? '%' : ''}` : 'Údaj nedostupný'
  return <section className="tactical-panel" aria-labelledby="map-heading">
    <header className="panel-heading"><div><CommandIcon name="target" /><h2 id="map-heading">Operační mapa</h2></div><span>ČESKÁ REPUBLIKA</span></header>
    {onNavigate && <div className="map-tabs" role="group" aria-label="Vrstva operační mapy">{LAYERS.map((item) => <button type="button" key={item.id} aria-pressed={item.id === layerId} onClick={() => setLayerId(item.id)}><CommandIcon name={item.id} />{item.label}</button>)}</div>}
    <div className={`map-stage map-layer-${layerId}`}>
      <span className="map-coordinates">{fictional ? 'ČR / HERNÍ SIMULACE' : 'STŘEDNÍ EVROPA / CZ'}</span>
      <svg className="tactical-map" viewBox="0 0 700 370" role="img" aria-labelledby="tactical-map-title tactical-map-description">
        <title id="tactical-map-title">Mapa České republiky</title>
        <desc id="tactical-map-description">Geografický obrys ČR a polohy Prahy, Brna, Ostravy a Plzně podle Natural Earth. Spojnice a vnitřní linie jsou herní dekorace, nikoli hranice krajů nebo regionální statistiky.{fictional ? ' Zobrazené herní ukazatele patří do fiktivní simulace.' : ''}</desc>
        <defs>
          <pattern id="map-grid" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M28 0H0V28" fill="none" stroke="currentColor" strokeWidth="0.5" opacity="0.16" /><circle cx="0" cy="0" r="1" fill="currentColor" opacity="0.25" /></pattern>
          <pattern id="map-hatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><path d="M0 0V7" stroke="currentColor" strokeWidth="0.5" opacity="0.12" /></pattern>
          <clipPath id="country-clip"><path d={CZECH_OUTLINE} /></clipPath>
          <radialGradient id="country-glow"><stop stopColor="#275761" stopOpacity="0.65" /><stop offset="1" stopColor="#112832" stopOpacity="0.55" /></radialGradient>
        </defs>
        <rect width="700" height="370" fill="url(#map-grid)" />
        <path d={CZECH_OUTLINE} fill="url(#country-glow)" stroke="currentColor" strokeWidth="1.5" className="map-outline" />
        <path d={CZECH_OUTLINE} fill="url(#map-hatch)" />
        <g clipPath="url(#country-clip)" fill="none" stroke="currentColor" strokeWidth="0.6" opacity="0.25">
          {Array.from({ length: 14 }, (_, i) => <path key={i} d={`M${20 + i * 5} ${67 + i * 19} Q150 ${5 + i * 16} 240 ${94 + i * 13} T420 ${115 + i * 13} T720 ${87 + i * 18}`} />)}
        </g>
        <g className="map-links" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="4 5" opacity="0.5"><path d={`M${prague.x} ${prague.y}Q340 170 ${brno.x} ${brno.y} M${prague.x} ${prague.y}Q420 120 ${ostrava.x} ${ostrava.y} M${prague.x} ${prague.y}L${plzen.x} ${plzen.y}`} /></g>
        <g className="map-country-label" fill="currentColor"><text x="40" y="235">NĚMECKO</text><text x="456" y="62">POLSKO</text><text x="300" y="350">RAKOUSKO</text><text x="556" y="311">SLOVENSKO</text></g>
        <g className="map-capital" transform={`translate(${prague.x} ${prague.y})`}><circle r="31" fill="none" stroke="currentColor" opacity="0.12" /><circle r="18" fill="none" stroke="currentColor" opacity="0.35" /><circle r="6" fill="currentColor" /><path d="M14-10l14-21h77" fill="none" stroke="currentColor" opacity="0.7" /><text x="34" y="-39" fill="currentColor">PRAHA</text><text x="34" y="-15" className="map-city-label" fill="currentColor">SÍDLO VLÁDY</text></g>
        <g fill="currentColor" className="map-city-label"><circle cx={brno.x} cy={brno.y} r="3" /><text x={brno.x + 12} y={brno.y + 4}>BRNO</text><circle cx={ostrava.x} cy={ostrava.y} r="3" /><text x={ostrava.x + 12} y={ostrava.y + 4}>OSTRAVA</text><circle cx={plzen.x} cy={plzen.y} r="3" /><text x={plzen.x - 12} y={plzen.y + 22}>PLZEŇ</text></g>
        <g className="map-compass" fill="none" stroke="currentColor"><path d="M648 112V66l-7 13 7-5 7 5-7-13" /><text x="644" y="56" fill="currentColor" stroke="none">S</text></g>
      </svg>
      <div className="map-legend"><span><i /> Sídlo vlády</span><span>{fictional ? 'Geografický podklad ČR · simulace' : 'Geografický podklad · bez regionálních dat'}</span></div>
    </div>
    {onNavigate && <div className="map-selection" aria-live="polite"><div><span className="eyebrow">{fictional && layerId === 'politics' ? 'Podpora návrhu v parlamentu' : layer.metricLabel}</span><strong>{value}</strong><p>{pending ? 'Probíhá přepočet. Zobrazen je poslední potvrzený stav.' : stale ? 'Poslední platný stav. Aktualizace se nezdařila.' : layer.description}</p><small>{snapshot ? `Simulace · ${expanded?.date ?? campaign?.date ?? snapshot.date}${fictional && layerId === 'state' ? ' · fiktivní měna' : ''}` : 'Čeká na herní projekci'}</small></div><button className="button button-secondary" type="button" onClick={() => onNavigate(layer.id)} aria-label={layer.action}>Otevřít přehled <span aria-hidden="true">↗</span></button></div>}
  </section>
}
