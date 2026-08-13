import type { WorkerBridgeTransport } from '../../worker-bridge/src/transport.ts'
import type { ApplicationIntegration, ApplicationIntegrationOptions } from './ports.ts'
import { createApplicationIntegration } from './integration.ts'

/**
 * Runtime dependencies owned by the surrounding packages. These are ports on
 * purpose: app-integration never imports a browser API or owns persistence.
 * Concrete implementations can be supplied by the engine worker, scheduler,
 * historical-data loader, persistence/save-io adapters, and PWA shell.
 */
export interface VerticalSliceDependencies {
  readonly transport: WorkerBridgeTransport
  readonly scheduler: SchedulerPort
  readonly scenarioData: ScenarioDataPort
  readonly save: SavePort
  readonly pwa: PwaPort
  readonly issuedAt?: string
}

export interface SchedulerPort {
  readonly mode: 'deterministic'
  readonly advance: (request: { readonly from: string; readonly unit: 'day' | 'month'; readonly amount: number }) => { readonly to: string; readonly elapsedDays: number }
}

export interface ScenarioDataPort {
  readonly packId: string
  readonly rulePackId: string
  readonly dataCutoff: string
  readonly load: () => Promise<void> | void
}

export interface SavePort {
  readonly save: (request: { readonly gameDate: string; readonly stateHash: string; readonly commands: readonly unknown[] }) => Promise<void>
  readonly loadLatest: () => Promise<{ readonly gameDate: string; readonly stateHash: string } | null>
}

export interface PwaPort {
  readonly offline: true
  readonly confirmSaveBeforeUpdate: () => Promise<boolean> | boolean
}

export interface VerticalSlice {
  readonly app: ApplicationIntegration
  readonly dependencies: Readonly<VerticalSliceDependencies>
}

/**
 * Compose the first application slice without transferring canonical state to
 * the UI. Runtime sequencing remains: action -> command envelope -> worker
 * bridge -> projected snapshot -> application state/view-model.
 */
export function composeVerticalSlice(dependencies: VerticalSliceDependencies): VerticalSlice {
  const options: ApplicationIntegrationOptions = {
    transport: dependencies.transport,
    ...(dependencies.issuedAt === undefined ? {} : { issuedAt: dependencies.issuedAt }),
  }
  return Object.freeze({
    app: createApplicationIntegration(options),
    dependencies,
  })
}
