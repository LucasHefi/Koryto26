import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const { auditGameShell } = await import('./audit.ts')
const appRoot = resolve(import.meta.dirname, '../..')

function readCurrentShell() {
  return {
    indexHtml: readFileSync(resolve(appRoot, 'index.html'), 'utf8'),
    entryTsx: readFileSync(resolve(appRoot, 'src/main.tsx'), 'utf8'),
    stylesCss: readFileSync(resolve(appRoot, 'src/styles.css'), 'utf8'),
  }
}

function check(report, id) {
  const result = report.checks.find((candidate) => candidate.id === id)
  assert.ok(result, `missing audit check: ${id}`)
  return result
}

test('current game shell is assessed without executing a browser', () => {
  const report = auditGameShell(readCurrentShell())

  assert.equal(report.evidenceMode, 'static-source')
  assert.equal(report.overall, 'PASS')
  assert.equal(check(report, 'viewport-meta').status, 'PASS')
  assert.equal(check(report, 'document-language').status, 'PASS')
  assert.equal(check(report, 'copy-localization').status, 'PASS')
  assert.equal(check(report, 'button-labels').status, 'PASS')
  assert.equal(check(report, 'focusable-controls').status, 'PASS')
  assert.equal(check(report, 'contrast-markers').status, 'PASS')
  assert.ok(report.runtimeGates.every((gate) => gate.status === 'OPEN'))
})

test('fixture with Czech copy and semantic focus/contrast markers can pass static checks', () => {
  const fixture = {
    indexHtml: '<html lang="cs"><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body></body></html>',
    entryTsx: `
      <main>
        <h1>Nová hra</h1>
        <p>Vyberte další tah.</p>
        <button type="button" aria-label="Spustit hru">Spustit</button>
      </main>
    `,
    stylesCss: `
      :root { --surface: #10231d; --text: #f1f4e9; --focus: #f1f4e9; }
      button:focus-visible { outline: 3px solid var(--focus); outline-offset: 3px; }
      button { color: var(--surface); background: #a7cf77; }
    `,
  }

  const report = auditGameShell(fixture)

  assert.equal(report.overall, 'PASS')
  for (const id of ['viewport-meta', 'document-language', 'copy-localization', 'button-labels', 'focusable-controls', 'contrast-markers']) {
    assert.equal(check(report, id).status, 'PASS')
  }
  assert.ok(report.runtimeGates.every((gate) => gate.status === 'OPEN'))
})

test('static report distinguishes partial source evidence from open runtime gates', () => {
  const report = auditGameShell(readCurrentShell())
  const rendered = report.summary

  assert.match(rendered, /PASS/)
  assert.match(rendered, /OPEN/)
  assert.match(rendered, /browser/i)
  assert.match(rendered, /device/i)
})
