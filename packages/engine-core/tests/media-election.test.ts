import { describe, expect, it } from 'vitest'
import {
  applyCommand,
  createInitialState,
  createSnapshot,
  toViewModel,
  type CanonicalState,
  type EngineCommand,
  type EngineEvent,
  type EngineViewModel,
} from '../src/index'
import { K26_004_SYNTHETIC_GOLDEN } from './fixtures/k26-004-synthetic-golden'

type Replay = {
  readonly state: CanonicalState
  readonly snapshot: ReturnType<typeof createSnapshot>
  readonly events: readonly EngineEvent[]
  readonly view: EngineViewModel
}

function narrowView(view: EngineViewModel): Pick<EngineViewModel, 'phase' | 'media' | 'polls' | 'campaign' | 'election'> {
  return { phase: view.phase, media: view.media, polls: view.polls, campaign: view.campaign, election: view.election }
}

function replay(seed: number, commands: readonly EngineCommand[]): Replay {
  let state = createInitialState(seed)
  const events: EngineEvent[] = []
  for (const command of commands) {
    const result = applyCommand(state, command)
    expect(result.accepted).toBe(true)
    if (!result.accepted) throw new Error(result.errors.join('; '))
    events.push(...result.eventSequence)
    state = result.state
  }
  return { state, snapshot: createSnapshot(state), events, view: toViewModel(state) }
}

describe('media, campaign, poll, and election core loop', () => {
  it('uses the existing media ecosystem contract with explicit synthetic provenance', () => {
    const result = replay(K26_004_SYNTHETIC_GOLDEN.win.seed, K26_004_SYNTHETIC_GOLDEN.win.commands)
    const context = result.state.mediaElection?.mediaContext
    expect(context?.registryId).toBe('registry:k26-004-synthetic-media')
    expect(context?.source).toEqual({
      sourceId: 'source:k26-004-synthetic-media',
      label: 'K26-004 generated-test media fixture',
      sourceKind: 'generated-test',
      locator: 'fixture://k26-004/synthetic-media',
      trust: 'test-only',
    })
    expect(result.view.media?.[0]?.provenance.sourceKind).toBe('generated-test')
    expect(result.view.media?.[0]?.provenance.locator).toBe('fixture://k26-004/synthetic-media')
    expect(result.state.mediaElection?.latentPreferences === result.view.polls).toBe(false)
  })

  it('keeps latent preference, uncertain publication, and final election separate', () => {
    const result = replay(K26_004_SYNTHETIC_GOLDEN.win.seed, K26_004_SYNTHETIC_GOLDEN.win.commands)
    const view = result.view
    expect(view.polls?.[0]?.share).toBe(49)
    expect(view.polls?.[0]?.simulatedTruth).toBe('simulated')
    expect(view.polls?.[0]?.uncertainty).toBe('medium')
    expect(view.polls?.[0]?.ageDays).toBe(0)
    expect(view.polls?.[0]?.share === view.election?.results?.find((candidate) => candidate.candidateId === 'player')?.votes).toBe(false)
    expect(view.election?.results?.reduce((total, candidate) => total + candidate.seats, 0)).toBe(100)
    expect(view.election?.seatsAllocated).toBe(view.election?.totalSeats)
    expect(result.events.some((event) => event.type === 'election-resolved')).toBe(true)
  })

  it('replays a K26-004 golden command log with snapshots, hashes, complete events, and view equality', () => {
    const fixture = K26_004_SYNTHETIC_GOLDEN
    const first = replay(fixture.win.seed, fixture.win.commands)
    const second = replay(fixture.win.seed, fixture.win.commands)

    expect(first.snapshot).toEqual(second.snapshot)
    expect(first.snapshot.hash).toBe(second.snapshot.hash)
    expect(first.snapshot.hash).toBe(fixture.win.expectedHash)
    expect(first.events).toEqual(second.events)
    expect(first.events).toEqual(fixture.win.expectedEvents)
    expect(narrowView(first.view)).toEqual(narrowView(second.view))
    expect(narrowView(first.view)).toEqual(fixture.win.expectedView)

    expect(replay(fixture.win.seed + 1, fixture.win.commands).snapshot.hash).toBe(fixture.changedSeedHash)
    const changedCommands = fixture.win.commands.map((command) => command.type === 'publish-poll' ? { ...command, share: 48 } : command) as readonly EngineCommand[]
    expect(replay(fixture.win.seed, changedCommands).snapshot.hash).toBe(fixture.changedCommandHash)
  })

  it('covers the stable defeat branch and its explainable projection', () => {
    const fixture = K26_004_SYNTHETIC_GOLDEN.defeat
    const result = replay(fixture.seed, fixture.commands)
    expect(result.snapshot.hash).toBe(fixture.expectedHash)
    expect(result.events).toEqual(fixture.expectedEvents)
    expect(narrowView(result.view)).toEqual(fixture.expectedView)
    expect(result.view.election?.winner).toBe('opponent')
    expect(result.view.election?.causes?.some((cause) => cause.startsWith('defeat:'))).toBe(true)
  })

  it('rejects unavailable media periods instead of silently selecting a fallback', () => {
    const initial = { ...createInitialState(1), date: '2026-02-01' as CanonicalState['date'], dayIndex: 396 }
    const agenda = applyCommand(initial, { type: 'open-agenda' })
    expect(agenda.accepted).toBe(true)
    if (!agenda.accepted) return
    const unavailable = applyCommand(agenda.state, { type: 'open-media' })
    expect(unavailable.accepted).toBe(false)
    expect(unavailable.errors).toEqual(['MEDIA_UNAVAILABLE:AFTER_DATA_CUTOFF'])
    expect(unavailable.state).toBe(agenda.state)
    expect(unavailable.eventSequence).toEqual([])
  })

  it('rejects wrong phase and duplicate inputs without changing hash, events, or state', () => {
    const initial = createInitialState(1)
    const wrongPhase = applyCommand(initial, { type: 'publish-poll', pollId: 'p', subjectId: 'player', share: 50, marginOfError: 2, sampleSize: 100, sourceLabel: 'simulated' })
    expect(wrongPhase.accepted).toBe(false)
    expect(createSnapshot(wrongPhase.state)).toEqual(createSnapshot(initial))

    const opened = applyCommand(initial, { type: 'open-agenda' })
    expect(opened.accepted).toBe(true)
    if (!opened.accepted) return
    const media = applyCommand(opened.state, { type: 'open-media' })
    expect(media.accepted).toBe(true)
    if (!media.accepted) return
    const published = applyCommand(media.state, { type: 'publish-media', mediaId: 'media-1', headline: 'Headline', sourceLabel: 'simulated' })
    expect(published.accepted).toBe(true)
    if (!published.accepted) return
    const before = createSnapshot(published.state)
    const duplicate = applyCommand(published.state, { type: 'publish-media', mediaId: 'media-1', headline: 'Changed', sourceLabel: 'simulated' })
    expect(duplicate.accepted).toBe(false)
    expect(createSnapshot(duplicate.state)).toEqual(before)
    expect(duplicate.eventSequence).toEqual([])
  })
})
