import {
  loadLatestExpandedSave,
  importExpandedSave,
  saveExpandedReport,
  encodeExpandedSave,
  type SimulationReport2,
} from '../../../packages/app-integration/src/index.ts'
import type { JsonValue, SaveRepository } from '../../../packages/persistence/src/index.ts'
import { DexieSaveRepository } from '../../../packages/persistence/src/dexie.ts'

export const EXPANDED_SAVE_DATABASE = 'koryto26-expanded-save-v3'

/** App-facing persistence adapter for v3; canonical state never enters this payload. */
export class ExpandedGameSaveRuntime {
  private readonly repository: SaveRepository<JsonValue, JsonValue>
  private readonly ownsRepository: boolean
  private knownRevision: number | undefined
  private knownChecksum: string | null | undefined

  public constructor(repository?: SaveRepository<JsonValue, JsonValue>) {
    this.ownsRepository = repository === undefined
    this.repository = repository ?? new DexieSaveRepository({ databaseName: EXPANDED_SAVE_DATABASE })
  }

  public async load(): Promise<SimulationReport2 | null> {
    const loaded = await loadLatestExpandedSave(this.repository)
    if (this.repository.readSnapshot !== undefined) {
      const snapshot = await this.repository.readSnapshot()
      this.knownRevision = snapshot.revision
      this.knownChecksum = snapshot.checksum
    }
    return loaded?.report ?? null
  }

  public async save(report: SimulationReport2): Promise<void> {
    const cursor = this.knownRevision === undefined ? undefined : { revision: this.knownRevision, checksum: this.knownChecksum ?? null }
    const committed = await saveExpandedReport(this.repository, report, cursor)
    this.knownRevision = committed.revision
    this.knownChecksum = committed.checksum
  }

  public export(report: SimulationReport2): Uint8Array {
    return encodeExpandedSave(report)
  }

  public async import(bytes: Uint8Array): Promise<SimulationReport2> {
    const cursor = this.knownRevision === undefined ? undefined : { revision: this.knownRevision, checksum: this.knownChecksum ?? null }
    const committed = await importExpandedSave(this.repository, bytes, cursor)
    this.knownRevision = committed.revision
    this.knownChecksum = committed.checksum
    return committed.report
  }

  public close(): void {
    if (!this.ownsRepository) return
    const repository = this.repository as SaveRepository<JsonValue, JsonValue> & { close?: () => void }
    repository.close?.()
  }
}
