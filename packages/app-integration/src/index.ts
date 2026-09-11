export * from './ports.ts'
export { createTrustedAction, deserializeTrustedAction, isTrustedAction, serializeTrustedAction } from './trusted-action.ts'
export { createApplicationIntegration } from './integration.ts'
export {
  createCommandEnvelope,
  createEngineWorkerTransport,
  createUnavailableWorkerTransport,
  createInitialWorkerRequest,
} from './engine-worker.ts'
export { createEngineWorkerHandler, type EngineWorkerHandler } from './engine-worker-handler.ts'
export { MAX_SIMULATION_ACTIONS, parseSimulationPlan, runSimulation } from './simulation.ts'
export type { SimulationAction, SimulationPlan, SimulationTraceEntry, SimulationReport } from './simulation.ts'
export { MAX_EXPANDED_SIMULATION_ACTIONS, parseSimulationPlan2, runSimulation2 } from './expanded-simulation.ts'
export type { ExpandedSimulationOrigin, SimulationPlan2, SimulationTraceEntry2, SimulationReport2 } from './expanded-simulation.ts'
export {
  EXPANDED_SAVE_KIND,
  EXPANDED_SAVE_PAYLOAD_SCHEMA_VERSION,
  createExpandedSavePayload,
  decodeExpandedSave,
  encodeExpandedSave,
  importExpandedSave,
  loadLatestExpandedSave,
  measureExpandedSave,
  saveExpandedReport,
} from './expanded-save.ts'
export type { ExpandedSaveCommit, ExpandedSaveCursor, ExpandedSaveLoad, ExpandedSavePayload, ExpandedSaveSize } from './expanded-save.ts'
export { composeVerticalSlice } from './composition.ts'
export { createApp } from './vertical-slice.ts'
export { createProjectionCoalescer, interpolatePresentation, projectCanonicalState, projectKpis } from './projection.ts'
export { PROJECTION_SCHEMA_VERSION } from './projection.ts'
export type { ProjectionKpis, ProjectionMetric, ProjectionMetricId, ProjectionProvenance, ProjectionSnapshot, ProjectionStatus } from './projection.ts'
export type {
  PwaPort,
  SavePort,
  ScenarioDataPort,
  SchedulerPort,
  VerticalSlice,
  VerticalSliceDependencies,
} from './composition.ts'
export type {
  AppBriefingInput,
  AppCommand,
  AppDispatchResult,
  AppErrorCode,
  AppOptions,
  AppPhase,
  AppProjection,
  ApplicationAdapter,
  ElectionWinner,
  HistoricalDataProjection,
  HistoricalPackInput,
  ImplementationProjection,
  LegislationProjection,
  MediaProjectionItem,
  NegotiationOutcome,
  NegotiationProjection,
  OfferProjection,
  PollProjectionItem,
} from './vertical-slice.ts'
export {
  AppIntegrationError,
  APP_INTEGRATION_SCHEMA_VERSION,
  IMPLEMENTATION_LAG_DAYS,
} from './vertical-slice.ts'
export {
  createTrustedExpandedAction,
  deserializeTrustedExpandedAction,
  isTrustedExpandedAction,
  serializeTrustedExpandedAction,
} from './expanded-action.ts'
export type { TrustedExpandedAction } from './expanded-action.ts'
