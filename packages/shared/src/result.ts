export type ContractErrorCode =
  | 'INVALID_JSON'
  | 'INVALID_ISO_DATE'
  | 'INVALID_ENTITY_ID'
  | 'INVALID_UNIT'
  | 'INVALID_COMMAND'
  | 'INVALID_EVENT'
  | 'INVALID_TICK_RESULT'
  | 'INVALID_VIEW_MODEL'
  | 'SERIALIZATION_ERROR';

export interface ContractError {
  readonly code: ContractErrorCode;
  readonly message: string;
  readonly path?: string;
}

export type Result<T, E = ContractError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export type Failure<E> = { readonly ok: false; readonly error: E };

export function isFailure<T, E>(result: Result<T, E>): result is Failure<E> {
  return result.ok === false;
}

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}
