import type { WorkerBridgeRequest } from './protocol.ts';

/** Platform-neutral port implemented by a browser Worker adapter or a test double. */
export interface WorkerBridgeTransport {
  readonly postMessage: (message: WorkerBridgeRequest) => void;
  readonly subscribe: (listener: (message: unknown) => void) => () => void;
  readonly close?: () => void;
}

export interface MessagePortLike {
  readonly postMessage: (message: unknown) => void;
  readonly addEventListener: (type: 'message', listener: (event: { readonly data: unknown }) => void) => void;
  readonly removeEventListener: (type: 'message', listener: (event: { readonly data: unknown }) => void) => void;
  readonly close?: () => void;
}

export type WorkerLike = MessagePortLike & { readonly terminate?: () => void };

/** Adapts a browser Worker or MessagePort without importing browser globals. */
export function createMessagePortTransport(port: MessagePortLike): WorkerBridgeTransport {
  const listeners = new Set<(message: unknown) => void>();
  let closed = false;
  const onMessage = (event: { readonly data: unknown }): void => {
    for (const listener of listeners) listener(event.data);
  };
  const onFailure = (event: { readonly error?: unknown }): void => {
    const message = event.error instanceof Error ? event.error.message : 'Worker transport became unavailable.'
    const failure = { protocolVersion: 1, kind: 'TransportFailure', reason: message }
    try {
      for (const listener of listeners) listener(failure)
    } finally {
      cleanup()
    }
  }
  const cleanup = (): void => {
    if (closed) return;
    closed = true;
    port.removeEventListener('message', onMessage);
    eventPort.removeEventListener('error', onFailure);
    eventPort.removeEventListener('messageerror', onFailure);
    listeners.clear();
    port.close?.();
    (port as WorkerLike).terminate?.();
  };
  port.addEventListener('message', onMessage);
  const eventPort = port as unknown as { addEventListener: (type: string, listener: (event: any) => void) => void; removeEventListener: (type: string, listener: (event: any) => void) => void }
  eventPort.addEventListener('error', onFailure);
  eventPort.addEventListener('messageerror', onFailure);
  return {
    postMessage: (message) => port.postMessage(message),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    close: cleanup,
  };
}
