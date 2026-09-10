#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = resolve(import.meta.dirname, '../..')
const packageId = 'com.koryto26.game'
const activity = `${packageId}/.MainActivity`
const defaultApk = 'packages/capacitor-shell/android/app/build/outputs/apk/debug/app-debug.apk'
const fresh = process.argv.includes('--fresh')

function fail(message, exitCode = 1) {
  console.error(`ANDROID_E2E_${exitCode === 2 ? 'OPEN' : 'FAIL'}: ${message}`)
  process.exitCode = exitCode
  throw new Error(message)
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    timeout: options.timeout ?? 30_000,
    maxBuffer: 2 * 1024 * 1024,
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  if (result.error || result.status !== 0) {
    fail(`${command} ${args.join(' ')} exited ${result.status ?? 'unknown'}${output ? `: ${output}` : ''}`)
  }
  return output
}

function resolveRepositoryApk() {
  const configured = process.env.KORYTO_ANDROID_APK || defaultApk
  const candidate = isAbsolute(configured) ? configured : resolve(root, configured)
  if (!existsSync(candidate)) fail(`APK is missing: ${relative(root, candidate)}`, 2)
  const actual = realpathSync(candidate)
  const repositoryRelative = relative(root, actual)
  if (repositoryRelative.startsWith('..') || isAbsolute(repositoryRelative)) {
    fail('APK path must resolve inside the repository.')
  }
  return { absolute: actual, relative: repositoryRelative.split('\\').join('/') }
}

function selectDevice() {
  const output = run('adb', ['devices', '-l'])
  const devices = output.split(/\r?\n/)
    .map((line) => line.match(/^(\S+)\s+device\b/)?.[1])
    .filter(Boolean)
  const requested = process.env.KORYTO_ANDROID_SERIAL
  if (requested) {
    if (!devices.includes(requested)) fail(`requested Android serial is not online: ${requested}`, 2)
    return requested
  }
  if (devices.length === 0) fail('no online Android device or emulator is available', 2)
  if (devices.length > 1) fail('multiple Android targets are online; set KORYTO_ANDROID_SERIAL', 2)
  return devices[0]
}

function adb(serial, args, options) {
  return run('adb', ['-s', serial, ...args], options)
}

function startApp(serial) {
  const output = adb(serial, ['shell', 'am', 'start', '-W', '-n', activity])
  if (!/^Status:\s+ok$/m.test(output)) fail(`Android activity did not report Status: ok: ${output}`)
}

function assertForeground(serial) {
  const output = adb(serial, ['shell', 'dumpsys', 'activity', 'activities'])
  if (!new RegExp(`topResumedActivity=.*${packageId.replaceAll('.', '\\.')}/\\.MainActivity`).test(output)) {
    fail(`${packageId} is not the top resumed activity`)
  }
}

const delay = (milliseconds) => new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds))

class CdpClient {
  constructor(url) {
    this.socket = new WebSocket(url)
    this.nextId = 1
    this.pending = new Map()
    this.opened = new Promise((resolveOpen, rejectOpen) => {
      const timeout = setTimeout(() => rejectOpen(new Error('CDP WebSocket open timed out')), 10_000)
      this.socket.addEventListener('open', () => { clearTimeout(timeout); resolveOpen() }, { once: true })
      this.socket.addEventListener('error', () => { clearTimeout(timeout); rejectOpen(new Error('CDP WebSocket failed to open')) }, { once: true })
    })
    this.socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data))
      if (!message.id) return
      const pending = this.pending.get(message.id)
      if (!pending) return
      this.pending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error.message || 'CDP command failed'))
      else pending.resolve(message.result)
    })
  }

  async send(method, params = {}) {
    await this.opened
    const id = this.nextId++
    const result = new Promise((resolveResult, rejectResult) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id)
        rejectResult(new Error(`CDP ${method} timed out`))
      }, 10_000)
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timeout); resolveResult(value) },
        reject: (error) => { clearTimeout(timeout); rejectResult(error) },
      })
    })
    this.socket.send(JSON.stringify({ id, method, params }))
    return result
  }

  async evaluate(expression) {
    const response = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text || 'WebView evaluation failed')
    return response.result?.value
  }

  close() {
    this.socket.close()
  }
}

async function connectWebView(serial) {
  let forwardedPort = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const pid = adb(serial, ['shell', 'pidof', packageId]).trim().split(/\s+/)[0]
    if (pid) {
      const sockets = adb(serial, ['shell', 'cat', '/proc/net/unix'])
      if (sockets.includes(`@webview_devtools_remote_${pid}`)) {
        forwardedPort = Number(adb(serial, ['forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`]).trim())
        break
      }
    }
    await delay(250)
  }
  if (!Number.isSafeInteger(forwardedPort) || forwardedPort <= 0) fail('WebView DevTools socket was not available')

  try {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      try {
        const targets = await fetch(`http://127.0.0.1:${forwardedPort}/json`).then((response) => response.json())
        const page = targets.find((target) => target.type === 'page' && target.url === 'https://localhost/')
        if (page?.webSocketDebuggerUrl) {
          const client = new CdpClient(page.webSocketDebuggerUrl)
          await client.send('Runtime.enable')
          return { client, forwardedPort }
        }
      } catch {}
      await delay(250)
    }
  } catch (error) {
    adb(serial, ['forward', '--remove', `tcp:${forwardedPort}`])
    throw error
  }
  adb(serial, ['forward', '--remove', `tcp:${forwardedPort}`])
  fail('WebView page target was not available')
}

async function waitFor(client, expression, description, timeout = 15_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await client.evaluate(expression)) return
    await delay(200)
  }
  fail(`timed out waiting for ${description}`)
}

async function closeWebView(serial, connection) {
  connection.client.close()
  try {
    adb(serial, ['forward', '--remove', `tcp:${connection.forwardedPort}`])
  } catch {}
}

async function main() {
  const apk = resolveRepositoryApk()
  const serial = selectDevice()
  const isEmulator = serial.startsWith('emulator-')
  if (fresh && !isEmulator && process.env.KORYTO_ANDROID_ALLOW_PHYSICAL_RESET !== '1') {
    fail('--fresh refuses to clear a physical device without KORYTO_ANDROID_ALLOW_PHYSICAL_RESET=1')
  }

  const install = adb(serial, ['install', '-r', apk.absolute], { timeout: 120_000 })
  if (!/\bSuccess\b/.test(install)) fail(`APK installation did not report Success: ${install}`)
  if (fresh) {
    const cleared = adb(serial, ['shell', 'pm', 'clear', packageId])
    if (!/\bSuccess\b/.test(cleared)) fail(`app-data reset did not report Success: ${cleared}`)
  }

  adb(serial, ['logcat', '-c'])
  startApp(serial)
  assertForeground(serial)

  let connection = null
  let action = 'restored-agenda'
  try {
    connection = await connectWebView(serial)
    await waitFor(
      connection.client,
      `document.body?.innerText.includes('Stav republiky na jednom místě') || document.body?.innerText.includes('Rozhodnutí dne')`,
      'briefing or restored agenda shell',
    )
    const bodyBefore = await connection.client.evaluate('document.body.innerText')
    if (!bodyBefore.includes('Rozhodnutí dne')) {
      const clicked = await connection.client.evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes('Otevřít agendu'))
        if (!button) return false
        button.click()
        return true
      })()`)
      if (!clicked) fail('briefing action button was not found in the WebView DOM')
      action = 'briefing-to-agenda'
    }
    await waitFor(connection.client, `document.body?.innerText.includes('Rozhodnutí dne') && document.body?.innerText.includes('Výpočetní modul připraven')`, 'Worker-backed agenda')
    await delay(750)
    await closeWebView(serial, connection)
    connection = null

    adb(serial, ['shell', 'am', 'force-stop', packageId])
    startApp(serial)
    assertForeground(serial)
    connection = await connectWebView(serial)
    await waitFor(connection.client, `document.body?.innerText.includes('Rozhodnutí dne') && document.body?.innerText.includes('Výpočetní modul připraven')`, 'saved agenda after cold restart')
    await closeWebView(serial, connection)
    connection = null
  } finally {
    if (connection !== null) await closeWebView(serial, connection)
  }

  const fatal = adb(serial, ['logcat', '-d', '-v', 'brief'])
    .split(/\r?\n/)
    .filter((line) => /FATAL EXCEPTION|Process: com\.koryto26\.game|crash.*com\.koryto26\.game/i.test(line))
  if (fatal.length > 0) fail(`fatal runtime log detected: ${fatal.slice(-8).join(' | ')}`)

  const sha256 = createHash('sha256').update(readFileSync(apk.absolute)).digest('hex')
  console.log(`KORYTO_DEVICE_DEVICE=${serial}`)
  console.log(`KORYTO_DEVICE_FOREGROUND=${activity}`)
  console.log(`KORYTO_DEVICE_FLOW=${action}>cold-restart-restored`)
  console.log(`KORYTO_DEVICE_APK=${apk.relative}`)
  console.log(`KORYTO_DEVICE_APK_SHA256=${sha256}`)
}

try {
  await main()
} catch (error) {
  if (process.exitCode === undefined || process.exitCode === 0) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
