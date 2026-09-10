import { campaignCheckpoint, persistedActionSequence, type GameState } from './game-model.ts'
import type { WorkerBackedRuntime } from './worker-runtime.ts'

/** Restore and verify in a fresh Worker before a saved position becomes playable. */
export async function replaySavedGame(runtime: WorkerBackedRuntime, saved: GameState): Promise<void> {
  const actions = saved.actions.flatMap(persistedActionSequence)
  if (saved.phase !== 'briefing' && actions.length === 0) throw new Error('Uložená pozice nemá obnovitelný záznam akcí.')
  for (const action of actions) {
    if (!await runtime.dispatchAction(action)) throw new Error(`Obnova se zastavila na akci ${action.type}.`)
  }
  const projection = runtime.getProjection()
  if (saved.campaign !== undefined) {
    if (projection?.campaign === undefined || projection.campaign.schemaVersion !== saved.campaign.schemaVersion || projection.campaign.date !== saved.campaign.date || campaignCheckpoint(projection.campaign) !== saved.campaign.checkpoint) throw new Error('Uložená kampaň neodpovídá přehrané historii rozhodnutí.')
  } else if (projection?.campaign !== undefined) throw new Error('Kampaň nemá ověřovací údaje.')
  if (saved.phase === 'briefing' && actions.length === 0) return
  const phase = projection?.campaign?.phase ?? projection?.synthetic?.phase
  if (phase === undefined || (phase === 'negotiation' ? 'coalition' : phase) !== saved.phase) throw new Error('Uložená fáze neodpovídá obnovenému Workeru.')
}
