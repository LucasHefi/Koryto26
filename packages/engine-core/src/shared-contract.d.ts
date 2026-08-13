declare module '@koryto26/shared' {
  /** Temporary type-only bridge: packages/shared is not in the root workspace globs yet. */
  export type ISODate = string & { readonly __type: 'ISODate' };
}