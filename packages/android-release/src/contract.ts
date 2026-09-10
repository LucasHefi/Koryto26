import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ANDROID_RELEASE_CONTRACT_VERSION = 1 as const
export const REQUIRED_ANDROID_PACKAGE_ID = 'com.koryto26.game' as const
export const DEFAULT_REPORT_GENERATED_AT = '1970-01-01T00:00:00.000Z' as const

export type ReleaseGateStatus = 'PASS' | 'OPEN' | 'BLOCKED'
export type ArtifactKind = 'apk' | 'aab'
export type MetadataTool = 'aapt2' | 'bundletool'

export interface AndroidReleaseContract {
  readonly contractVersion: typeof ANDROID_RELEASE_CONTRACT_VERSION
  readonly packageId: typeof REQUIRED_ANDROID_PACKAGE_ID
  readonly webDistPath: 'apps/game/dist'
  readonly capacitorPackagePath: 'packages/capacitor-shell'
  readonly nativeProjectPath: 'packages/capacitor-shell/android'
  readonly capacitorConfigCandidates: readonly string[]
  readonly gradleWrapperPath: 'packages/capacitor-shell/android/gradlew'
  readonly gradleWrapperSupportPaths: readonly string[]
  readonly androidManifestCandidates: readonly string[]
  readonly androidAppBuildCandidates: readonly string[]
  readonly artifactRoots: Readonly<Record<ArtifactKind, readonly string[]>>
  readonly signingEvidencePath: 'packages/android-release/evidence/signing.json'
  readonly updaterEvidencePath: 'packages/android-release/evidence/updater.json'
  readonly storeEvidencePath: 'packages/android-release/evidence/store.json'
  readonly deviceEvidencePath: 'packages/android-release/evidence/device.json'
  readonly productionSigningRequired: true
  readonly updaterEvidenceRequired: true
  readonly storePublicationRequired: true
  readonly physicalDeviceRequired: true
  readonly requiredCommands: readonly string[]
}

export const DEFAULT_ANDROID_RELEASE_CONTRACT: AndroidReleaseContract = Object.freeze({
  contractVersion: ANDROID_RELEASE_CONTRACT_VERSION,
  packageId: REQUIRED_ANDROID_PACKAGE_ID,
  webDistPath: 'apps/game/dist',
  capacitorPackagePath: 'packages/capacitor-shell',
  nativeProjectPath: 'packages/capacitor-shell/android',
  capacitorConfigCandidates: Object.freeze([
    'packages/capacitor-shell/capacitor.config.ts',
    'packages/capacitor-shell/capacitor.config.js',
    'packages/capacitor-shell/capacitor.config.json',
  ]),
  gradleWrapperPath: 'packages/capacitor-shell/android/gradlew',
  gradleWrapperSupportPaths: Object.freeze([
    'packages/capacitor-shell/android/gradle/wrapper/gradle-wrapper.jar',
    'packages/capacitor-shell/android/gradle/wrapper/gradle-wrapper.properties',
  ]),
  androidManifestCandidates: Object.freeze([
    'packages/capacitor-shell/android/app/src/main/AndroidManifest.xml',
  ]),
  androidAppBuildCandidates: Object.freeze([
    'packages/capacitor-shell/android/app/build.gradle',
    'packages/capacitor-shell/android/app/build.gradle.kts',
  ]),
  artifactRoots: Object.freeze({
    apk: Object.freeze([
      'packages/capacitor-shell/android/app/build/outputs/apk',
    ]),
    aab: Object.freeze([
      'packages/capacitor-shell/android/app/build/outputs/bundle',
    ]),
  }),
  signingEvidencePath: 'packages/android-release/evidence/signing.json',
  updaterEvidencePath: 'packages/android-release/evidence/updater.json',
  storeEvidencePath: 'packages/android-release/evidence/store.json',
  deviceEvidencePath: 'packages/android-release/evidence/device.json',
  productionSigningRequired: true,
  updaterEvidenceRequired: true,
  storePublicationRequired: true,
  physicalDeviceRequired: true,
  requiredCommands: Object.freeze([
    'npm run --prefix apps/game build',
    'npx cap sync android',
    './gradlew :app:assembleDebug',
    './gradlew :app:bundleRelease',
    'aapt2 dump badging <apk>',
    'bundletool dump manifest --bundle=<aab>',
    'apksigner verify --verbose --print-certs <apk>',
    'adb devices -l',
    'adb install -r <apk>',
    'adb shell am start -W -n <package>/<activity>',
  ]),
})

export interface ChecksumFields {
  readonly sha256: string | null
  readonly sha512: string | null
}

export interface ArtifactMetadata {
  readonly packageId: string | null
  readonly versionCode: string | null
  readonly versionName: string | null
  readonly minSdk: string | null
  readonly targetSdk: string | null
  readonly launcherActivities: readonly string[]
  readonly tool: MetadataTool | null
  readonly rawOutputSha256: string | null
}

export interface SignatureEvidence {
  readonly status: ReleaseGateStatus
  readonly tool: string | null
  readonly verified: boolean
  readonly rawOutputSha256: string | null
  readonly reason: string
}

export interface ArtifactEvidence {
  readonly kind: ArtifactKind
  readonly path: string | null
  readonly exists: boolean
  readonly readBack: boolean
  readonly bytes: number | null
  readonly checksum: ChecksumFields
  readonly zipContainer: boolean
  readonly metadata: ArtifactMetadata | null
  readonly signature: SignatureEvidence
  readonly claimable: boolean
  readonly failureReasons: readonly string[]
}

export interface ReleaseGate {
  readonly status: ReleaseGateStatus
  readonly reason: string
  readonly evidencePath: string | null
  readonly details: Readonly<Record<string, unknown>>
}

export interface HostToolProbe {
  readonly available: boolean
  readonly command: string
  readonly version: string | null
  readonly detail: string
}

export interface HostProbes {
  readonly java: HostToolProbe
  readonly adb: HostToolProbe
  readonly aapt2: HostToolProbe
  readonly apksigner: HostToolProbe
  readonly bundletool: HostToolProbe
  readonly jarsigner: HostToolProbe
  readonly adbDevices: {
    readonly status: ReleaseGateStatus
    readonly raw: string
    readonly onlineEmulators: readonly string[]
    readonly onlinePhysicalDevices: readonly string[]
    readonly reason: string
  }
}

export interface AndroidReleaseReport {
  readonly schemaVersion: typeof ANDROID_RELEASE_CONTRACT_VERSION
  readonly contract: AndroidReleaseContract
  readonly repositoryRoot: string
  readonly generatedAt: string
  readonly host: HostProbes
  readonly gates: {
    readonly nativeInputs: ReleaseGate
    readonly apkArtifact: ReleaseGate
    readonly aabArtifact: ReleaseGate
    readonly devicePresence: ReleaseGate
    readonly deviceSmoke: ReleaseGate
    readonly signing: ReleaseGate
    readonly updater: ReleaseGate
    readonly storePublication: ReleaseGate
  }
  readonly artifacts: {
    readonly apk: readonly ArtifactEvidence[]
    readonly aab: readonly ArtifactEvidence[]
  }
  readonly claims: {
    readonly apk: boolean
    readonly aab: boolean
    readonly noArtifactClaim: boolean
  }
  readonly summary: {
    readonly status: ReleaseGateStatus
    readonly blockingGates: readonly string[]
    readonly openGates: readonly string[]
    readonly reason: string
  }
}

export interface InspectOptions {
  readonly contract?: AndroidReleaseContract
  readonly runHostProbes?: boolean
  readonly commandTimeoutMs?: number
  /** Injected evidence timestamp; no wall-clock access is performed by the inspector. */
  readonly generatedAt?: string
}

type FileCheck = { readonly path: string; readonly exists: boolean; readonly kind: 'file' | 'directory'; readonly executable?: boolean }

type CommandResult = { readonly ok: boolean; readonly stdout: string; readonly stderr: string; readonly exitCode: number | null; readonly command: string }

const EMPTY_CHECKSUM: ChecksumFields = Object.freeze({ sha256: null, sha512: null })
const EMPTY_METADATA: ArtifactMetadata = Object.freeze({
  packageId: null,
  versionCode: null,
  versionName: null,
  minSdk: null,
  targetSdk: null,
  launcherActivities: Object.freeze([]),
  tool: null,
  rawOutputSha256: null,
})

function sha256(value: Uint8Array | string): string {
  return createHash('sha256').update(value).digest('hex')
}

function sha512(value: Uint8Array | string): string {
  return createHash('sha512').update(value).digest('hex')
}

function relativePath(repositoryRoot: string, absolutePath: string): string {
  return relative(repositoryRoot, absolutePath).split('\\').join('/')
}

async function inspectPath(repositoryRoot: string, path: string, kind: 'file' | 'directory'): Promise<FileCheck> {
  const absolutePath = resolve(repositoryRoot, path)
  try {
    const info = await lstat(absolutePath)
    const matches = kind === 'file' ? info.isFile() : info.isDirectory()
    if (kind === 'file') return { path, exists: matches, kind, executable: (info.mode & 0o111) !== 0 }
    return { path, exists: matches, kind }
  } catch {
    return { path, exists: false, kind, executable: false }
  }
}

async function firstExistingFile(repositoryRoot: string, candidates: readonly string[]): Promise<FileCheck | null> {
  for (const candidate of candidates) {
    const check = await inspectPath(repositoryRoot, candidate, 'file')
    if (check.exists) return check
  }
  return null
}

async function collectArtifacts(repositoryRoot: string, roots: readonly string[], extension: string): Promise<string[]> {
  const found: string[] = []
  const walk = async (directory: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const absolute = join(directory, entry.name)
      if (entry.isDirectory()) await walk(absolute)
      else if (entry.isFile() && entry.name.toLowerCase().endsWith(extension)) found.push(absolute)
    }
  }
  for (const root of roots) await walk(resolve(repositoryRoot, root))
  return found.sort()
}

function parseAaptBadging(output: string): ArtifactMetadata {
  const packageLine = output.match(/package:\s+name='([^']+)'(?:\s+versionCode='([^']*)')?(?:\s+versionName='([^']*)')?/)
  const sdk = output.match(/sdkVersion:'([^']+)'/)
  const target = output.match(/targetSdkVersion:'([^']+)'/)
  const launchers = [...output.matchAll(/launchable-activity:\s+name='([^']+)'/g)].map((match) => match[1]!).filter(Boolean)
  return {
    packageId: packageLine?.[1] ?? null,
    versionCode: packageLine?.[2] ?? null,
    versionName: packageLine?.[3] ?? null,
    minSdk: sdk?.[1] ?? null,
    targetSdk: target?.[1] ?? null,
    launcherActivities: launchers,
    tool: 'aapt2',
    rawOutputSha256: sha256(output),
  }
}

function parseBundletoolManifest(output: string): ArtifactMetadata {
  const packageId = output.match(/\bpackage="([^"]+)"/)?.[1] ?? output.match(/\bpackage='([^']+)'/)?.[1] ?? null
  const versionCode = output.match(/\bandroid:versionCode="([^"]+)"/)?.[1] ?? null
  const versionName = output.match(/\bandroid:versionName="([^"]+)"/)?.[1] ?? null
  const minSdk = output.match(/\bandroid:minSdkVersion="([^"]+)"/)?.[1] ?? null
  const targetSdk = output.match(/\bandroid:targetSdkVersion="([^"]+)"/)?.[1] ?? null
  const launchers = [...output.matchAll(/android:name="([^"]+)"/g)].map((match) => match[1]!).filter(Boolean)
  return {
    packageId,
    versionCode,
    versionName,
    minSdk,
    targetSdk,
    launcherActivities: launchers,
    tool: 'bundletool',
    rawOutputSha256: sha256(output),
  }
}

async function run(command: string, args: readonly string[], timeoutMs: number): Promise<CommandResult> {
  return new Promise((resolveResult) => {
    execFile(command, [...args], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 1024 * 1024 * 8 }, (error, stdout, stderr) => {
      const code = typeof error?.code === 'number' ? error.code : error === null ? 0 : null
      resolveResult({
        ok: error === null,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
        exitCode: code,
        command: [command, ...args].join(' '),
      })
    })
  })
}

async function which(command: string): Promise<string | null> {
  const result = await run('which', [command], 2_000)
  if (!result.ok) return null
  const path = result.stdout.trim().split('\n')[0]
  return path.length > 0 ? path : null
}

async function findSdkTool(name: string): Promise<string | null> {
  const fromPath = await which(name)
  if (fromPath !== null) return fromPath
  const sdkRoots = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, join(homedir(), 'Android', 'Sdk')].filter((value): value is string => typeof value === 'string' && value.length > 0)
  for (const sdkRoot of sdkRoots) {
    let versions
    try {
      versions = await readdir(join(sdkRoot, 'build-tools'), { withFileTypes: true })
    } catch {
      continue
    }
    const directories = versions.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort().reverse()
    for (const version of directories) {
      const candidate = join(sdkRoot, 'build-tools', version, name)
      try {
        const info = await lstat(candidate)
        if (info.isFile()) return candidate
      } catch {
        // Continue with the next installed build-tools version.
      }
    }
  }
  return null
}

async function toolProbe(command: string, args: readonly string[], label = command): Promise<HostToolProbe> {
  const path = command.includes('/') ? command : await which(command)
  if (path === null) return { available: false, command: label, version: null, detail: 'not found on PATH' }
  const result = await run(path, args, 5_000)
  const detail = `${result.stdout}\n${result.stderr}`.trim()
  return { available: result.ok, command: path, version: detail.split('\n')[0] ?? null, detail: detail || `exit ${result.exitCode ?? 'unknown'}` }
}

async function inspectAdbDevices(adb: HostToolProbe, timeoutMs: number): Promise<HostProbes['adbDevices']> {
  if (!adb.available) {
    return { status: 'OPEN', raw: '', onlineEmulators: Object.freeze([]), onlinePhysicalDevices: Object.freeze([]), reason: 'adb is unavailable; no device presence can be claimed.' }
  }
  const result = await run(adb.command, ['devices', '-l'], timeoutMs)
  if (!result.ok) {
    return { status: 'OPEN', raw: `${result.stdout}\n${result.stderr}`.trim(), onlineEmulators: Object.freeze([]), onlinePhysicalDevices: Object.freeze([]), reason: 'adb device probe failed; no device presence can be claimed.' }
  }
  const emulators: string[] = []
  const physical: string[] = []
  for (const line of result.stdout.split('\n').map((value) => value.trim())) {
    const match = line.match(/^(\S+)\s+device\b/)
    if (!match) continue
    if (match[1]!.startsWith('emulator-')) emulators.push(match[1]!)
    else physical.push(match[1]!)
  }
  if (physical.length > 0) return { status: 'PASS', raw: result.stdout.trim(), onlineEmulators: Object.freeze(emulators), onlinePhysicalDevices: Object.freeze(physical), reason: 'At least one physical Android device is online in adb.' }
  if (emulators.length > 0) return { status: 'OPEN', raw: result.stdout.trim(), onlineEmulators: Object.freeze(emulators), onlinePhysicalDevices: Object.freeze([]), reason: 'Only emulator targets are online; physical-device evidence remains open.' }
  return { status: 'OPEN', raw: result.stdout.trim(), onlineEmulators: Object.freeze([]), onlinePhysicalDevices: Object.freeze([]), reason: 'No online Android device was observed by adb.' }
}

async function inspectHost(options: InspectOptions, timeoutMs: number): Promise<HostProbes> {
  if (options.runHostProbes === false) {
    const unavailable = (command: string): HostToolProbe => ({ available: false, command, version: null, detail: 'host probe disabled by caller' })
    return {
      java: unavailable('java'),
      adb: unavailable('adb'),
      aapt2: unavailable('aapt2'),
      apksigner: unavailable('apksigner'),
      bundletool: unavailable('bundletool'),
      jarsigner: unavailable('jarsigner'),
      adbDevices: { status: 'OPEN', raw: '', onlineEmulators: Object.freeze([]), onlinePhysicalDevices: Object.freeze([]), reason: 'host probe disabled by caller' },
    }
  }
  const [java, adb, aapt2Path, apksignerPath, bundletool, jarsigner] = await Promise.all([
    toolProbe('java', ['--version']),
    toolProbe('adb', ['version']),
    findSdkTool('aapt2'),
    findSdkTool('apksigner'),
    toolProbe('bundletool', ['version']),
    toolProbe('jarsigner', ['-help']),
  ])
  const aapt2 = aapt2Path === null ? { available: false, command: 'aapt2', version: null, detail: 'not found on PATH or installed Android SDK build-tools' } : await toolProbe(aapt2Path, ['version'])
  const apksigner = apksignerPath === null ? { available: false, command: 'apksigner', version: null, detail: 'not found on PATH or installed Android SDK build-tools' } : await toolProbe(apksignerPath, ['version'])
  return { java, adb, aapt2, apksigner, bundletool, jarsigner, adbDevices: await inspectAdbDevices(adb, timeoutMs) }
}

async function inspectSignature(kind: ArtifactKind, absolutePath: string, host: HostProbes, timeoutMs: number): Promise<SignatureEvidence> {
  const tool = kind === 'apk' ? host.apksigner : host.jarsigner
  if (!tool.available) return { status: 'OPEN', tool: null, verified: false, rawOutputSha256: null, reason: `${kind === 'apk' ? 'apksigner' : 'jarsigner'} is unavailable; signing cannot be inspected.` }
  const args = kind === 'apk' ? ['verify', '--verbose', '--print-certs', absolutePath] : ['-verify', '-verbose', '-certs', absolutePath]
  const result = await run(tool.command, args, timeoutMs)
  const output = `${result.stdout}\n${result.stderr}`.trim()
  if (!result.ok) return { status: 'BLOCKED', tool: tool.command, verified: false, rawOutputSha256: output.length > 0 ? sha256(output) : null, reason: `${kind.toUpperCase()} signature verification failed: ${output || `exit ${result.exitCode ?? 'unknown'}`}` }
  if (kind === 'aab' && !jarsignerOutputConfirmsSignature(output)) {
    return {
      status: 'BLOCKED',
      tool: tool.command,
      verified: false,
      rawOutputSha256: output.length > 0 ? sha256(output) : null,
      reason: `AAB signature verification did not confirm a signed bundle: ${output || 'jarsigner returned no verification output'}`,
    }
  }
  return { status: 'PASS', tool: tool.command, verified: true, rawOutputSha256: sha256(output), reason: `${kind.toUpperCase()} signature verification command completed successfully.` }
}

export function jarsignerOutputConfirmsSignature(output: string): boolean {
  return /\bjar verified\.\s*$/im.test(output) && !/\bjar is unsigned\.\s*$/im.test(output)
}

async function inspectMetadata(kind: ArtifactKind, absolutePath: string, host: HostProbes, timeoutMs: number): Promise<{ metadata: ArtifactMetadata; reason?: string }> {
  if (kind === 'apk') {
    if (!host.aapt2.available) return { metadata: EMPTY_METADATA, reason: 'aapt2 is unavailable; APK package metadata cannot be inspected.' }
    const result = await run(host.aapt2.command, ['dump', 'badging', absolutePath], timeoutMs)
    if (!result.ok) return { metadata: EMPTY_METADATA, reason: `aapt2 dump badging failed: ${result.stderr.trim() || result.stdout.trim() || `exit ${result.exitCode ?? 'unknown'}`}` }
    const metadata = parseAaptBadging(result.stdout)
    return metadata.packageId === null ? { metadata, reason: 'aapt2 output did not contain a package name.' } : { metadata }
  }
  if (!host.bundletool.available) return { metadata: EMPTY_METADATA, reason: 'bundletool is unavailable; AAB package metadata cannot be inspected.' }
  const result = await run(host.bundletool.command, ['dump', 'manifest', `--bundle=${absolutePath}`], timeoutMs)
  if (!result.ok) return { metadata: EMPTY_METADATA, reason: `bundletool dump manifest failed: ${result.stderr.trim() || result.stdout.trim() || `exit ${result.exitCode ?? 'unknown'}`}` }
  const metadata = parseBundletoolManifest(result.stdout)
  return metadata.packageId === null ? { metadata, reason: 'bundletool output did not contain a package name.' } : { metadata }
}

function missingArtifact(kind: ArtifactKind, rootPaths: readonly string[]): ArtifactEvidence {
  return {
    kind,
    path: null,
    exists: false,
    readBack: false,
    bytes: null,
    checksum: EMPTY_CHECKSUM,
    zipContainer: false,
    metadata: null,
    signature: { status: 'OPEN', tool: null, verified: false, rawOutputSha256: null, reason: 'No artifact file was found.' },
    claimable: false,
    failureReasons: Object.freeze([`No ${kind.toUpperCase()} artifact found below: ${rootPaths.join(', ')}`]),
  }
}

export async function readArtifactEvidence(
  artifactPath: string,
  kind: ArtifactKind,
  repositoryRoot: string,
  options: { readonly host?: HostProbes; readonly timeoutMs?: number } = {},
): Promise<ArtifactEvidence> {
  const root = resolve(repositoryRoot)
  const absolutePath = resolve(artifactPath)
  const relative = relativePath(root, absolutePath)
  if (relative.startsWith('../') || isAbsolute(relative)) {
    return {
      kind, path: null, exists: false, readBack: false, bytes: null, checksum: EMPTY_CHECKSUM, zipContainer: false, metadata: null,
      signature: { status: 'BLOCKED', tool: null, verified: false, rawOutputSha256: null, reason: 'Artifact path escapes the repository root.' }, claimable: false,
      failureReasons: Object.freeze(['Artifact path escapes the repository root.']),
    }
  }
  let info
  try {
    info = await lstat(absolutePath)
  } catch {
    return { ...missingArtifact(kind, [relative]), path: relative }
  }
  if (!info.isFile()) {
    return { ...missingArtifact(kind, [relative]), path: relative, exists: true, failureReasons: Object.freeze(['Artifact path is not a regular file.']) }
  }
  let bytes: Uint8Array
  try {
    bytes = await readFile(absolutePath)
  } catch (error) {
    return { ...missingArtifact(kind, [relative]), path: relative, exists: true, failureReasons: Object.freeze([`Artifact readback failed: ${String(error)}`]) }
  }
  const checksum = { sha256: sha256(bytes), sha512: sha512(bytes) }
  const zipContainer = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  const host = options.host ?? await inspectHost({ runHostProbes: true }, options.timeoutMs ?? 5_000)
  const reasons: string[] = []
  if (!zipContainer) reasons.push('Artifact is not a readable ZIP/APK/AAB container (missing PK\u0003\u0004 signature).')
  let metadata: ArtifactMetadata | null = null
  let signature: SignatureEvidence = { status: 'OPEN', tool: null, verified: false, rawOutputSha256: null, reason: 'Metadata/signature inspection did not run.' }
  if (zipContainer) {
    const inspected = await inspectMetadata(kind, absolutePath, host, options.timeoutMs ?? 5_000)
    metadata = inspected.metadata
    if (inspected.reason !== undefined) reasons.push(inspected.reason)
    if (metadata.packageId !== null && metadata.packageId !== REQUIRED_ANDROID_PACKAGE_ID) reasons.push(`Package metadata is ${metadata.packageId}, expected ${REQUIRED_ANDROID_PACKAGE_ID}.`)
    signature = await inspectSignature(kind, absolutePath, host, options.timeoutMs ?? 5_000)
  }
  const claimable = bytes.length > 0 && zipContainer && metadata?.packageId === REQUIRED_ANDROID_PACKAGE_ID
  return {
    kind,
    path: relative,
    exists: true,
    readBack: true,
    bytes: bytes.length,
    checksum,
    zipContainer,
    metadata,
    signature,
    claimable,
    failureReasons: Object.freeze(reasons),
  }
}

async function nativeInputGate(repositoryRoot: string, contract: AndroidReleaseContract): Promise<ReleaseGate> {
  const checks: FileCheck[] = []
  checks.push(await inspectPath(repositoryRoot, contract.webDistPath, 'directory'))
  checks.push(await inspectPath(repositoryRoot, join(contract.webDistPath, 'index.html'), 'file'))
  checks.push(await inspectPath(repositoryRoot, contract.nativeProjectPath, 'directory'))
  const capacitorConfig = await firstExistingFile(repositoryRoot, contract.capacitorConfigCandidates)
  if (capacitorConfig !== null) {
    checks.push(capacitorConfig)
    const source = String(await readFile(resolve(repositoryRoot, capacitorConfig.path)))
    if (!source.includes(contract.packageId)) checks.push({ path: capacitorConfig.path, exists: false, kind: 'file' })
  } else checks.push({ path: contract.capacitorConfigCandidates.join(' | '), exists: false, kind: 'file' })
  checks.push(await inspectPath(repositoryRoot, contract.gradleWrapperPath, 'file'))
  const wrapper = checks.find((check) => check.path === contract.gradleWrapperPath)
  if (wrapper?.exists && wrapper.executable === false) checks.push({ path: `${contract.gradleWrapperPath} (executable)`, exists: false, kind: 'file' })
  for (const path of contract.gradleWrapperSupportPaths) checks.push(await inspectPath(repositoryRoot, path, 'file'))
  const settings = await firstExistingFile(repositoryRoot, [join(contract.nativeProjectPath, 'settings.gradle'), join(contract.nativeProjectPath, 'settings.gradle.kts')])
  if (settings !== null) checks.push(settings)
  else checks.push({ path: `${contract.nativeProjectPath}/settings.gradle[.kts]`, exists: false, kind: 'file' })
  const appBuild = await firstExistingFile(repositoryRoot, contract.androidAppBuildCandidates)
  let appBuildDeclaresPackageId = false
  if (appBuild !== null) {
    checks.push(appBuild)
    const source = String(await readFile(resolve(repositoryRoot, appBuild.path)))
    const escapedPackageId = contract.packageId.replaceAll('.', '\\.')
    appBuildDeclaresPackageId = new RegExp(`\\bapplicationId\\s*(?:=\\s*)?["']${escapedPackageId}["']`).test(source)
  }
  else checks.push({ path: contract.androidAppBuildCandidates.join(' | '), exists: false, kind: 'file' })
  const manifest = await firstExistingFile(repositoryRoot, contract.androidManifestCandidates)
  if (manifest !== null) {
    checks.push(manifest)
    const source = String(await readFile(resolve(repositoryRoot, manifest.path)))
    const manifestDeclaresPackageId = new RegExp(`package=["']${contract.packageId.replaceAll('.', '\\.')}["']`).test(source)
    if (!manifestDeclaresPackageId && !appBuildDeclaresPackageId) {
      checks.push({ path: `${manifest.path} or app build file (packageId)`, exists: false, kind: 'file' })
    }
  } else checks.push({ path: contract.androidManifestCandidates.join(' | '), exists: false, kind: 'file' })
  const missing = checks.filter((check) => !check.exists).map((check) => check.path)
  return {
    status: missing.length === 0 ? 'PASS' : 'BLOCKED',
    reason: missing.length === 0 ? 'Capacitor web input, native Android project, package metadata input, and complete Gradle wrapper are present.' : `Missing or invalid native inputs: ${missing.join(', ')}`,
    evidencePath: null,
    details: { checks },
  }
}

async function evidenceFile(repositoryRoot: string, path: string): Promise<{ exists: boolean; valid: boolean; value: Record<string, unknown> | null; reason: string }> {
  try {
    const info = await lstat(resolve(repositoryRoot, path))
    if (!info.isFile()) return { exists: true, valid: false, value: null, reason: 'Evidence path is not a regular file.' }
    const parsed: unknown = JSON.parse(String(await readFile(resolve(repositoryRoot, path))))
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { exists: true, valid: false, value: null, reason: 'Evidence JSON must be an object.' }
    return { exists: true, valid: true, value: parsed as Record<string, unknown>, reason: 'Evidence JSON was read back.' }
  } catch {
    return { exists: false, valid: false, value: null, reason: 'Evidence file is absent.' }
  }
}

function evidenceGate(
  evidence: { exists: boolean; valid: boolean; value: Record<string, unknown> | null; reason: string },
  expectedKind: string,
  path: string,
  requiredFields: readonly string[],
  extraValidation: (value: Record<string, unknown>) => string | null = () => null,
): ReleaseGate {
  if (!evidence.exists) return { status: 'OPEN', reason: `${expectedKind} is not available; external evidence remains open.`, evidencePath: path, details: {} }
  if (!evidence.valid || evidence.value === null) return { status: 'BLOCKED', reason: evidence.reason, evidencePath: path, details: {} }
  const missing = requiredFields.filter((field) => typeof evidence.value![field] !== 'string' || String(evidence.value![field]).length === 0)
  const extra = extraValidation(evidence.value)
  if (missing.length > 0 || extra !== null) return { status: 'BLOCKED', reason: `Invalid ${expectedKind}: ${[...missing.map((field) => `missing ${field}`), ...(extra === null ? [] : [extra])].join('; ')}`, evidencePath: path, details: evidence.value }
  return { status: 'PASS', reason: `${expectedKind} was read back with required non-secret fields.`, evidencePath: path, details: evidence.value }
}

async function signingGate(repositoryRoot: string, contract: AndroidReleaseContract, artifacts: readonly ArtifactEvidence[]): Promise<ReleaseGate> {
  const evidence = await evidenceFile(repositoryRoot, contract.signingEvidencePath)
  const claimable = artifacts.find((artifact) => artifact.claimable)
  const gate = evidenceGate(evidence, 'android-release-signing-evidence', contract.signingEvidencePath, ['artifactSha256', 'certificateSha256', 'keyAlias', 'verifiedAt', 'verificationCommand'], (value) => {
    if (claimable === undefined) return 'no actual APK/AAB artifact was read back'
    if (value.release !== true) return 'release must be true'
    if (value.artifactSha256 !== claimable.checksum.sha256) return 'artifactSha256 does not match an observed artifact'
    if (claimable.signature.status !== 'PASS') return 'observed artifact signature verification is not PASS'
    return null
  })
  return gate
}

async function updaterGate(repositoryRoot: string, contract: AndroidReleaseContract, artifacts: readonly ArtifactEvidence[]): Promise<ReleaseGate> {
  const evidence = await evidenceFile(repositoryRoot, contract.updaterEvidencePath)
  const claimable = artifacts.find((artifact) => artifact.claimable)
  return evidenceGate(evidence, 'android-updater-evidence', contract.updaterEvidencePath, ['channel', 'feedUrl', 'previousVersion', 'nextVersion', 'artifactSha256', 'verifiedAt', 'verificationCommand'], (value) => {
    if (claimable === undefined) return 'no actual APK/AAB artifact was read back'
    if (value.artifactSha256 !== claimable.checksum.sha256) return 'artifactSha256 does not match an observed artifact'
    return null
  })
}

async function storeGate(repositoryRoot: string, contract: AndroidReleaseContract, artifacts: readonly ArtifactEvidence[]): Promise<ReleaseGate> {
  const evidence = await evidenceFile(repositoryRoot, contract.storeEvidencePath)
  const claimable = artifacts.find((artifact) => artifact.claimable)
  return evidenceGate(evidence, 'android-store-evidence', contract.storeEvidencePath, ['track', 'packageId', 'artifactSha256', 'verifiedAt', 'verificationCommand'], (value) => {
    if (claimable === undefined) return 'no actual APK/AAB artifact was read back'
    if (value.packageId !== REQUIRED_ANDROID_PACKAGE_ID) return `packageId must be ${REQUIRED_ANDROID_PACKAGE_ID}`
    if (value.artifactSha256 !== claimable.checksum.sha256) return 'artifactSha256 does not match an observed artifact'
    return null
  })
}

async function deviceSmokeGate(repositoryRoot: string, contract: AndroidReleaseContract, host: HostProbes, artifacts: readonly ArtifactEvidence[]): Promise<ReleaseGate> {
  const evidence = await evidenceFile(repositoryRoot, contract.deviceEvidencePath)
  const claimable = artifacts.find((artifact) => artifact.claimable)
  const gate = evidenceGate(evidence, 'android-device-evidence', contract.deviceEvidencePath, ['serial', 'installCommand', 'installResult', 'launchCommand', 'foregroundPackage', 'verifiedAt'], (value) => {
    if (claimable === undefined) return 'no actual APK/AAB artifact was read back'
    if (host.adbDevices.onlinePhysicalDevices.length === 0) return 'no physical Android device is online in adb'
    if (!host.adbDevices.onlinePhysicalDevices.includes(String(value.serial))) return 'serial is not an online physical adb device'
    if (value.installResult !== 'Success') return 'installResult must be Success'
    if (value.foregroundPackage !== REQUIRED_ANDROID_PACKAGE_ID) return `foregroundPackage must be ${REQUIRED_ANDROID_PACKAGE_ID}`
    if (value.artifactSha256 !== claimable.checksum.sha256) return 'artifactSha256 must match the observed artifact'
    return null
  })
  return gate
}

function artifactGate(kind: ArtifactKind, artifacts: readonly ArtifactEvidence[], roots: readonly string[]): ReleaseGate {
  const claimable = artifacts.find((artifact) => artifact.claimable)
  if (claimable !== undefined) return { status: 'PASS', reason: `A readable ${kind.toUpperCase()} artifact was read back with checksum and package metadata.`, evidencePath: claimable.path, details: { artifactCount: artifacts.length, checksum: claimable.checksum, packageId: claimable.metadata?.packageId ?? null } }
  return { status: 'BLOCKED', reason: artifacts.length === 0 || artifacts.every((artifact) => !artifact.exists) ? `No ${kind.toUpperCase()} artifact exists below ${roots.join(', ')}.` : `No observed ${kind.toUpperCase()} artifact passed container/package metadata readback.`, evidencePath: artifacts.find((artifact) => artifact.path !== null)?.path ?? null, details: { artifactCount: artifacts.length, failures: artifacts.flatMap((artifact) => artifact.failureReasons) } }
}

function summaryFor(gates: AndroidReleaseReport['gates']): AndroidReleaseReport['summary'] {
  const entries = Object.entries(gates)
  const blockingGates = entries.filter(([, gate]) => gate.status === 'BLOCKED').map(([name]) => name)
  const openGates = entries.filter(([, gate]) => gate.status === 'OPEN').map(([name]) => name)
  const status: ReleaseGateStatus = blockingGates.length > 0 ? 'BLOCKED' : openGates.length > 0 ? 'OPEN' : 'PASS'
  return {
    status,
    blockingGates: Object.freeze(blockingGates),
    openGates: Object.freeze(openGates),
    reason: status === 'PASS' ? 'All declared Android release evidence gates passed.' : status === 'BLOCKED' ? `Release evidence is blocked by: ${blockingGates.join(', ')}.` : `Release evidence remains open for: ${openGates.join(', ')}.`,
  }
}

export async function inspectAndroidRelease(repositoryRoot: string, options: InspectOptions = {}): Promise<AndroidReleaseReport> {
  const root = resolve(repositoryRoot)
  const contract = options.contract ?? DEFAULT_ANDROID_RELEASE_CONTRACT
  const timeoutMs = options.commandTimeoutMs ?? 5_000
  const host = await inspectHost(options, timeoutMs)
  const nativeInputs = await nativeInputGate(root, contract)
  const apkPaths = await collectArtifacts(root, contract.artifactRoots.apk, '.apk')
  const aabPaths = await collectArtifacts(root, contract.artifactRoots.aab, '.aab')
  const apk = apkPaths.length === 0 ? [missingArtifact('apk', contract.artifactRoots.apk)] : await Promise.all(apkPaths.map((path) => readArtifactEvidence(path, 'apk', root, { host, timeoutMs })))
  const aab = aabPaths.length === 0 ? [missingArtifact('aab', contract.artifactRoots.aab)] : await Promise.all(aabPaths.map((path) => readArtifactEvidence(path, 'aab', root, { host, timeoutMs })))
  const apkArtifact = artifactGate('apk', apk, contract.artifactRoots.apk)
  const aabArtifact = artifactGate('aab', aab, contract.artifactRoots.aab)
  const devicePresence: ReleaseGate = {
    status: host.adbDevices.status,
    reason: host.adbDevices.reason,
    evidencePath: null,
    details: { onlineEmulators: host.adbDevices.onlineEmulators, onlinePhysicalDevices: host.adbDevices.onlinePhysicalDevices, adbReadback: host.adbDevices.raw },
  }
  const allArtifacts = [...apk, ...aab]
  const gates = {
    nativeInputs,
    apkArtifact,
    aabArtifact,
    devicePresence,
    deviceSmoke: await deviceSmokeGate(root, contract, host, allArtifacts),
    signing: await signingGate(root, contract, allArtifacts),
    updater: await updaterGate(root, contract, allArtifacts),
    storePublication: await storeGate(root, contract, allArtifacts),
  }
  const claims = {
    apk: apk.some((artifact) => artifact.claimable),
    aab: aab.some((artifact) => artifact.claimable),
    noArtifactClaim: !apk.some((artifact) => artifact.claimable) && !aab.some((artifact) => artifact.claimable),
  }
  const generatedAt = options.generatedAt ?? DEFAULT_REPORT_GENERATED_AT
  const reportWithoutSummary = { schemaVersion: ANDROID_RELEASE_CONTRACT_VERSION, contract, repositoryRoot: root, generatedAt, host, gates, artifacts: { apk: Object.freeze(apk), aab: Object.freeze(aab) }, claims, summary: undefined as never }
  return { ...reportWithoutSummary, summary: summaryFor(gates) }
}

export function repositoryRootFromScript(scriptUrl: string = import.meta.url): string {
  return resolve(dirname(fileURLToPath(scriptUrl)), '../../..')
}

export function exitCodeForReport(report: AndroidReleaseReport): number {
  if (report.summary.status === 'PASS') return 0
  if (report.summary.status === 'BLOCKED') return 2
  return 3
}
