import { loadMediaRegistry } from './index.ts'
import type { MediaRegistry } from './index.ts'

/** Verified media-channel metadata for the 1993 start period. Reach is open. */
export const CZECH_1993_MEDIA_REGISTRY: MediaRegistry = loadMediaRegistry({
  schemaVersion: 1,
  kind: 'media-registry',
  registryId: 'cz-media-1993-v1',
  dataCutoff: '1993-12-31',
  sources: [
    {
      sourceId: 'src:ct:history-1993',
      label: 'Česká televize — historie vysílání a programové okruhy od 1. 1. 1993',
      sourceKind: 'official',
      locator: 'https://www.ceskatelevize.cz/vse-o-ct/historie/novodoba-historie-ct/ceska-televize-od-roku-1993/ktere-okruhy-pro-ct/',
      trust: 'verified',
    },
    {
      sourceId: 'src:cro:history-1993',
      label: 'Český rozhlas — historie rozhlasu a vznik samostatného vysílání od 1. 1. 1993',
      sourceKind: 'official',
      locator: 'https://informace.rozhlas.cz/pripomente-si-historii-rozhlasu-7738396',
      trust: 'verified',
    },
  ],
  channels: [
    {
      schemaVersion: 1,
      kind: 'historical-channel',
      channelId: 'channel:ct1',
      medium: 'television',
      name: 'ČT1',
      validFrom: '1993-01-01',
      geography: 'national',
      accessPrerequisites: ['televizní přijímač'],
      sourceIds: ['src:ct:history-1993'],
    },
    {
      schemaVersion: 1,
      kind: 'historical-channel',
      channelId: 'channel:ct2',
      medium: 'television',
      name: 'ČT2',
      validFrom: '1993-01-01',
      geography: 'national',
      accessPrerequisites: ['televizní přijímač'],
      sourceIds: ['src:ct:history-1993'],
    },
    {
      schemaVersion: 1,
      kind: 'historical-channel',
      channelId: 'channel:ct3',
      medium: 'television',
      name: 'ČT3',
      validFrom: '1993-01-01',
      geography: 'national',
      accessPrerequisites: ['televizní přijímač'],
      sourceIds: ['src:ct:history-1993'],
    },
    {
      schemaVersion: 1,
      kind: 'historical-channel',
      channelId: 'channel:cro-radiozurnal',
      medium: 'radio',
      name: 'Český rozhlas Radiožurnál (ČRo 1)',
      validFrom: '1993-01-01',
      geography: 'national',
      accessPrerequisites: ['rádiový přijímač'],
      sourceIds: ['src:cro:history-1993'],
    },
  ],
  reachProfiles: [],
  agendaEffects: [],
})
