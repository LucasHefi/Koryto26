import { isAbsolute, resolve } from 'node:path'

export const CAPACITOR_SHELL_CONTRACT_VERSION = 1 as const
export const REQUIRED_PACKAGE_ID = 'com.koryto26.game' as const
export const DEFAULT_WEB_DIST_PATH = '../../apps/game/dist' as const

export type CapacitorBuildProfile = 'debug'
export type CapacitorSigningBoundary = 'debug-keystore-only'

export interface CapacitorShellConfig {
  readonly contractVersion: typeof CAPACITOR_SHELL_CONTRACT_VERSION
  readonly packageId: string
  readonly webDistPath: string
  readonly buildProfile: CapacitorBuildProfile
  readonly signingBoundary: CapacitorSigningBoundary
  readonly productionSigning: false
  readonly android: {
    readonly modulePath: 'android'
    readonly webAssetDirectory: 'android/app/src/main/assets/public'
    readonly minSdk: number
    readonly targetSdk: number
    readonly compileSdk: number
  }
}

export const DEFAULT_CAPACITOR_SHELL_CONFIG: CapacitorShellConfig = Object.freeze({
  contractVersion: CAPACITOR_SHELL_CONTRACT_VERSION,
  packageId: REQUIRED_PACKAGE_ID,
  webDistPath: DEFAULT_WEB_DIST_PATH,
  buildProfile: 'debug',
  signingBoundary: 'debug-keystore-only',
  productionSigning: false,
  android: Object.freeze({
    modulePath: 'android',
    webAssetDirectory: 'android/app/src/main/assets/public',
    minSdk: 26,
    targetSdk: 35,
    compileSdk: 35,
  }),
})

export type CapacitorConfigErrorCode =
  | 'contract-version-mismatch'
  | 'package-id-mismatch'
  | 'package-id-invalid'
  | 'web-dist-path-empty'
  | 'web-dist-path-must-be-relative'
  | 'build-profile-must-be-debug'
  | 'production-signing-not-allowed'

export interface CapacitorConfigError {
  readonly code: CapacitorConfigErrorCode
  readonly path: string
  readonly message: string
}

export type CapacitorConfigValidation =
  | { readonly ok: true; readonly value: CapacitorShellConfig }
  | { readonly ok: false; readonly error: CapacitorConfigError }

function isValidationFailure(
  result: CapacitorConfigValidation,
): result is Extract<CapacitorConfigValidation, { readonly ok: false }> {
  return result.ok === false
}

function invalid(
  code: CapacitorConfigErrorCode,
  path: string,
  message: string,
): CapacitorConfigValidation {
  return { ok: false, error: { code, path, message } }
}

export function validateCapacitorShellConfig(
  config: CapacitorShellConfig,
): CapacitorConfigValidation {
  if (config.contractVersion !== CAPACITOR_SHELL_CONTRACT_VERSION) {
    return invalid('contract-version-mismatch', 'contractVersion', 'Unsupported Capacitor shell contract version.')
  }
  if (config.packageId !== REQUIRED_PACKAGE_ID) {
    return invalid('package-id-mismatch', 'packageId', `Package ID must be ${REQUIRED_PACKAGE_ID}.`)
  }
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(config.packageId)) {
    return invalid('package-id-invalid', 'packageId', 'Package ID must be a dot-separated Android application ID.')
  }
  if (config.webDistPath.length === 0) {
    return invalid('web-dist-path-empty', 'webDistPath', 'Web dist input must not be empty.')
  }
  if (isAbsolute(config.webDistPath)) {
    return invalid('web-dist-path-must-be-relative', 'webDistPath', 'Web dist input must be relative to the package boundary.')
  }
  if (config.buildProfile !== 'debug') {
    return invalid('build-profile-must-be-debug', 'buildProfile', 'This integration boundary only permits debug builds.')
  }
  if (config.productionSigning !== false) {
    return invalid('production-signing-not-allowed', 'productionSigning', 'Production signing is outside this debug-only contract.')
  }
  return { ok: true, value: config }
}

export function resolveWebDistPath(packageRoot: string, webDistPath: string): string {
  if (isAbsolute(webDistPath)) {
    throw new Error('Web dist input must be relative to the package boundary.')
  }
  return resolve(packageRoot, webDistPath)
}

export interface CapacitorGenerationContract {
  readonly kind: 'capacitor-android-shell-contract'
  readonly contractVersion: typeof CAPACITOR_SHELL_CONTRACT_VERSION
  readonly packageId: typeof REQUIRED_PACKAGE_ID
  readonly webDistPath: string
  readonly buildProfile: 'debug'
  readonly signingBoundary: 'debug-keystore-only'
  readonly productionSigning: false
  readonly nativeProjectPath: 'android'
  readonly webAssetDirectory: 'android/app/src/main/assets/public'
  readonly commands: readonly [
    'npm run --prefix apps/game build',
    'npx cap sync android',
    './gradlew :app:assembleDebug',
  ]
}

export function createCapacitorGenerationContract(
  config: CapacitorShellConfig,
): CapacitorGenerationContract {
  const validation = validateCapacitorShellConfig(config)
  if (isValidationFailure(validation)) {
    throw new Error(`${validation.error.code}: ${validation.error.message}`)
  }
  return Object.freeze({
    kind: 'capacitor-android-shell-contract',
    contractVersion: CAPACITOR_SHELL_CONTRACT_VERSION,
    packageId: REQUIRED_PACKAGE_ID,
    webDistPath: config.webDistPath,
    buildProfile: 'debug',
    signingBoundary: 'debug-keystore-only',
    productionSigning: false,
    nativeProjectPath: 'android',
    webAssetDirectory: 'android/app/src/main/assets/public',
    commands: Object.freeze([
      'npm run --prefix apps/game build',
      'npx cap sync android',
      './gradlew :app:assembleDebug',
    ] as const),
  })
}
