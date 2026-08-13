import type { WorkerBridgeRequest } from './protocol.ts';

/** Platform-neutral port implemented by a browser Worker adapter or a test double. */
export interface WorkerBridgeTransport {
  readonly postMessage: (message: WorkerBridgeRequest) => void;
  readonly subscribe: (listener: (message: unknown) => void) => () => void;
}
