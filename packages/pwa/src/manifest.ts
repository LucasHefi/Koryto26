export type PwaDisplayMode = 'fullscreen' | 'standalone' | 'minimal-ui' | 'browser'

export interface PwaIcon {
  readonly src: string
  readonly sizes: string
  readonly type: string
  readonly purpose?: 'any' | 'maskable' | 'monochrome'
}

export interface PwaManifest {
  readonly id: string
  readonly name: string
  readonly shortName: string
  readonly startUrl: string
  readonly scope?: string
  readonly display: PwaDisplayMode
  readonly themeColor: string
  readonly backgroundColor?: string
  readonly icons: readonly PwaIcon[]
}

/**
 * Creates an immutable manifest value for an app shell.
 *
 * The package deliberately models the manifest instead of writing a browser
 * manifest or registering a service worker. An application adapter can map
 * this value to its platform-specific manifest format.
 */
export function createPwaManifest(manifest: PwaManifest): PwaManifest {
  const icons = manifest.icons.map((icon) => Object.freeze({ ...icon }))
  return Object.freeze({
    ...manifest,
    icons: Object.freeze(icons),
  })
}
