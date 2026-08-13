import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import process from 'node:process'

import {
  DEFAULT_CAPACITOR_SHELL_CONFIG,
  createCapacitorGenerationContract,
  resolveWebDistPath,
  validateCapacitorShellConfig,
  type CapacitorConfigValidation,
} from '../src/index.ts'

const packageRoot = resolve(process.cwd())
const repositoryRoot = resolve(packageRoot, '../..')
const config = DEFAULT_CAPACITOR_SHELL_CONFIG
const validation = validateCapacitorShellConfig(config)

function isValidationFailure(
  result: CapacitorConfigValidation,
): result is Extract<CapacitorConfigValidation, { readonly ok: false }> {
  return result.ok === false
}

function blocked(reason: string): false {
  console.error(`BLOCKED: ${reason}`)
  process.exitCode = 2
  return false
}

async function main(): Promise<void> {
  if (isValidationFailure(validation)) {
    blocked(`${validation.error.code}: ${validation.error.message}`)
    return
  }

  const distPath = resolveWebDistPath(packageRoot, config.webDistPath)
  const expectedDistPath = resolve(repositoryRoot, 'apps/game/dist')
  if (distPath !== expectedDistPath) {
    blocked(`web dist resolves to ${distPath}, expected ${expectedDistPath}`)
    return
  }

  try {
    const distStats = await stat(distPath)
    if (!distStats.isDirectory()) {
      blocked(`web dist input is not a directory: ${distPath}`)
      return
    }
  } catch {
    blocked(`web dist input is unavailable: ${distPath}`)
    return
  }

  const nativeProjectPath = resolve(packageRoot, 'android')
  try {
    const nativeStats = await stat(nativeProjectPath)
    if (!nativeStats.isDirectory()) {
      blocked(`Android shell directory is not a directory: ${nativeProjectPath}`)
      return
    }
  } catch {
    blocked('Capacitor Android project is not present; no APK is claimed.')
    return
  }

  const gradleWrapper = resolve(nativeProjectPath, 'gradlew')
  try {
    await stat(gradleWrapper)
  } catch {
    blocked('Gradle wrapper is not present; native build is not claimed.')
    return
  }

  const contract = createCapacitorGenerationContract(config)
  console.log(JSON.stringify({
    status: 'OPEN',
    reason: 'Contract is valid, but native APK verification is intentionally unavailable until the shell/toolchain are supplied.',
    contract,
    distPath,
    nativeProjectPath,
    productionSigning: false,
  }, null, 2))
}

await main()
