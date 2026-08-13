export type AuditStatus = 'PASS' | 'PARTIAL' | 'OPEN'

export interface ShellSource {
  indexHtml: string
  entryTsx: string
  stylesCss: string
}

export interface AuditCheck {
  id: string
  label: string
  status: AuditStatus
  detail: string
}

export interface RuntimeGate {
  id: string
  status: 'OPEN'
  detail: string
}

export interface AuditReport {
  evidenceMode: 'static-source'
  overall: AuditStatus
  checks: AuditCheck[]
  runtimeGates: RuntimeGate[]
  summary: string
}

const CZECH_COPY_MARKERS = [
  'hra',
  'hru',
  'spust',
  'vyber',
  'další',
  'tah',
  'nová',
  'pokrač',
  'nastavení',
  'uložit',
  'zpět',
]

const RUNTIME_GATES: RuntimeGate[] = [
  {
    id: 'browser-keyboard-focus',
    status: 'OPEN',
    detail: 'Chybí skutečný browser test Tab/Shift+Tab, Enter/Space, focus-visible a focus order v živém DOM.',
  },
  {
    id: 'mobile-viewport-touch',
    status: 'OPEN',
    detail: 'Chybí ověření v reálném browseru a na device viewportu alespoň pro 320/375/768 px, dotykové cíle, zoom a horizontální overflow.',
  },
  {
    id: 'computed-contrast',
    status: 'OPEN',
    detail: 'Zdrojový audit nepočítá vykreslený kontrast; chybí computed-style měření textu, fokusového kroužku a stavů v light/dark/forced-colors.',
  },
  {
    id: 'assistive-technology',
    status: 'OPEN',
    detail: 'Chybí ověření se screen readerem/Accessibility Tree a kontrola skutečných přístupných názvů po renderu.',
  },
]

function htmlAttribute(source: string, element: string, attribute: string): string | undefined {
  const match = source.match(new RegExp(`(?:<${element}\\b|^)[^>]*\\b${attribute}\\s*=\\s*["']([^"']+)["']`, 'i'))
  return match?.[1]?.trim()
}

function hasViewportContract(indexHtml: string): boolean {
  const metaTags = indexHtml.match(/<meta\b[^>]*>/gi) ?? []
  return metaTags.some((tag) => {
    const name = htmlAttribute(tag, 'meta', 'name')?.toLowerCase()
    const content = htmlAttribute(tag, 'meta', 'content')?.toLowerCase().replace(/\s+/g, '')
    return name === 'viewport' && content?.includes('width=device-width') === true && /initial-scale=1(?:\.0)?(?:,|\/?$)/.test(content)
  })
}

function visibleCopy(entryTsx: string): string {
  return [...entryTsx.matchAll(/>([^<>]+)</g)]
    .map((match) => match[1].replace(/\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim())
    .filter((text) => text.length > 0)
    .join(' ')
}

interface Control {
  tag: string
  source: string
  content: string
}

function controls(entryTsx: string): Control[] {
  const found: Control[] = []
  const openingTag = /<(button|a|input|select|textarea)(?:\s|>)/gi
  for (const match of entryTsx.matchAll(openingTag)) {
    const tag = match[1].toLowerCase()
    const start = match.index + match[0].length
    let cursor = start
    let braceDepth = 0
    let quote: '"' | "'" | null = null

    while (cursor < entryTsx.length) {
      const character = entryTsx[cursor]
      if (quote !== null) {
        if (character === quote && entryTsx[cursor - 1] !== '\\\\') quote = null
      } else if (character === '"' || character === "'") {
        quote = character
      } else if (character === '{') {
        braceDepth += 1
      } else if (character === '}' && braceDepth > 0) {
        braceDepth -= 1
      } else if (character === '>' && braceDepth === 0) {
        break
      }
      cursor += 1
    }

    if (cursor >= entryTsx.length) continue
    const source = entryTsx.slice(start, cursor)
    const selfClosing = /\/\s*$/.test(source)
    let content = ''
    if (!selfClosing && !['input', 'select', 'textarea'].includes(tag)) {
      const closing = new RegExp(`</${tag}\\s*>`, 'ig')
      closing.lastIndex = cursor + 1
      const closingMatch = closing.exec(entryTsx)
      if (closingMatch !== null) content = entryTsx.slice(cursor + 1, closingMatch.index)
    }
    found.push({ tag, source, content })
  }
  return found
}

function stripMarkup(value: string): string {
  return value.replace(/<[^>]+>/g, ' ').replace(/\{[^}]*\}/g, ' ').replace(/\s+/g, ' ').trim()
}

function hasJsxAttribute(source: string, name: string): boolean {
  return new RegExp(`\\b${name}\\s*=\\s*(?:["'][^"']*["']|\\{[^}]*\\}|` + '`[^`]*`' + `)`, 's').test(source)
}

function controlHasAccessibleName(control: Control): boolean {
  // This is a source audit, not a JSX parser. Accept literal JSX attributes
  // and expression-backed labels, including handlers containing `=>`.
  const ariaLabel = hasJsxAttribute(control.source, 'aria-label')
  const labelledBy = hasJsxAttribute(control.source, 'aria-labelledby')
  const placeholder = hasJsxAttribute(control.source, 'placeholder')
  const title = hasJsxAttribute(control.source, 'title')
  const text = stripMarkup(control.content)
  return Boolean(ariaLabel || labelledBy || text || placeholder || title)
}

function hasFocusMarker(stylesCss: string): boolean {
  return /:focus-visible\b[^{}]*\{[^}]*\b(outline|box-shadow)\s*:/is.test(stylesCss)
}

function hasInteractiveColorMarkers(stylesCss: string): boolean {
  return /(?:button|\.\w*action\w*|a)(?:[^{}])*\{[^}]*\bcolor\s*:[^;}]+;[^}]*\bbackground(?:-color)?\s*:[^;}]+;/is.test(stylesCss)
}

function hasSemanticColorTokens(stylesCss: string): boolean {
  return /:root\s*\{[^}]*--[a-z0-9-]+\s*:/is.test(stylesCss)
}

function auditViewport(indexHtml: string): AuditCheck {
  return {
    id: 'viewport-meta',
    label: 'Viewport meta',
    status: hasViewportContract(indexHtml) ? 'PASS' : 'OPEN',
    detail: hasViewportContract(indexHtml)
      ? 'index.html obsahuje width=device-width a initial-scale=1.'
      : 'Chybí bezpečný mobile-first viewport meta tag.',
  }
}

function auditLanguage(indexHtml: string): AuditCheck {
  const lang = htmlAttribute(indexHtml, 'html', 'lang')?.toLowerCase()
  if (lang === 'cs' || lang?.startsWith('cs-')) {
    return { id: 'document-language', label: 'Document language', status: 'PASS', detail: `Dokument deklaruje lang="${lang}".` }
  }
  if (lang) {
    return { id: 'document-language', label: 'Document language', status: 'PARTIAL', detail: `Dokument má lang="${lang}", ale audit contract očekává češtinu (cs).` }
  }
  return { id: 'document-language', label: 'Document language', status: 'OPEN', detail: 'Dokument nemá deklarovaný lang atribut.' }
}

function auditCopy(indexHtml: string, entryTsx: string): AuditCheck {
  const lang = htmlAttribute(indexHtml, 'html', 'lang')?.toLowerCase()
  const copy = visibleCopy(entryTsx).toLowerCase()
  const hasCopy = copy.length > 0
  const hasCzechMarker = CZECH_COPY_MARKERS.some((marker) => copy.includes(marker)) || /[ěščřžýáíéúůďťňó]/i.test(copy)

  if (!hasCopy) return { id: 'copy-localization', label: 'Czech copy', status: 'OPEN', detail: 'Ve vstupním shellu nebyl nalezen kontrolovatelný viditelný copy text.' }
  if ((lang === 'cs' || lang?.startsWith('cs-')) && hasCzechMarker) {
    return { id: 'copy-localization', label: 'Czech copy', status: 'PASS', detail: 'Shell má český jazykový kontext a staticky rozpoznatelný český copy text.' }
  }
  if (hasCzechMarker) {
    return { id: 'copy-localization', label: 'Czech copy', status: 'PARTIAL', detail: 'Český copy marker existuje, ale document language není cs.' }
  }
  return { id: 'copy-localization', label: 'Czech copy', status: 'OPEN', detail: 'Statický audit nenašel český copy marker; aktuální text je převážně anglický.' }
}

function auditButtons(entryTsx: string): AuditCheck {
  const foundControls = controls(entryTsx)
  if (foundControls.length === 0) {
    return { id: 'button-labels', label: 'Button labels', status: 'OPEN', detail: 'Ve vstupním shellu nebyl nalezen žádný button/link/form control.' }
  }
  const unnamed = foundControls.filter((control) => !controlHasAccessibleName(control))
  if (unnamed.length > 0) {
    return { id: 'button-labels', label: 'Button labels', status: 'OPEN', detail: `${unnamed.length} interaktivní control nemá staticky doložitelný accessible name.` }
  }
  return { id: 'button-labels', label: 'Button labels', status: 'PASS', detail: `${foundControls.length} interaktivní control má textový nebo ARIA název.` }
}

function auditFocusableControls(entryTsx: string): AuditCheck {
  const foundControls = controls(entryTsx)
  if (foundControls.length === 0) {
    return { id: 'focusable-controls', label: 'Focusable controls', status: 'OPEN', detail: 'Není co staticky ověřit; shell nemá nalezený nativní interaktivní prvek.' }
  }
  const negativeTabIndex = foundControls.filter((control) => /\btabIndex\s*=\s*["']?-\d+/i.test(control.source))
  if (negativeTabIndex.length > 0) {
    return { id: 'focusable-controls', label: 'Focusable controls', status: 'PARTIAL', detail: `${negativeTabIndex.length} control má záporný tabIndex a vyžaduje runtime focus model.` }
  }
  return { id: 'focusable-controls', label: 'Focusable controls', status: 'PASS', detail: `${foundControls.length} nativní interactive control je staticky focusovatelný.` }
}

function auditContrast(stylesCss: string): AuditCheck {
  const focusMarker = hasFocusMarker(stylesCss)
  const colorMarkers = hasInteractiveColorMarkers(stylesCss)
  const semanticTokens = hasSemanticColorTokens(stylesCss)
  if (focusMarker && colorMarkers && semanticTokens) {
    return { id: 'contrast-markers', label: 'Contrast markers', status: 'PASS', detail: 'CSS obsahuje focus-visible marker, foreground/background marker pro control a tokenizované barvy.' }
  }
  if (focusMarker && colorMarkers) {
    return { id: 'contrast-markers', label: 'Contrast markers', status: 'PARTIAL', detail: 'CSS obsahuje fokusový a foreground/background marker, ale neobsahuje tokenizovaný barevný kontrakt.' }
  }
  return { id: 'contrast-markers', label: 'Contrast markers', status: 'OPEN', detail: 'Chybí staticky dohledatelný focus-visible nebo foreground/background marker.' }
}

function overallStatus(checks: AuditCheck[]): AuditStatus {
  if (checks.length > 0 && checks.every((check) => check.status === 'PASS')) return 'PASS'
  if (checks.length > 0 && checks.every((check) => check.status === 'OPEN')) return 'OPEN'
  return 'PARTIAL'
}

export function auditGameShell(source: ShellSource): AuditReport {
  const checks = [
    auditViewport(source.indexHtml),
    auditLanguage(source.indexHtml),
    auditCopy(source.indexHtml, source.entryTsx),
    auditButtons(source.entryTsx),
    auditFocusableControls(source.entryTsx),
    auditContrast(source.stylesCss),
  ]
  const overall = overallStatus(checks)
  const summary = [
    `Static UX/a11y audit: ${overall}`,
    ...checks.map((check) => `${check.status} ${check.id}: ${check.detail}`),
    ...RUNTIME_GATES.map((gate) => `${gate.status} runtime/${gate.id}: ${gate.detail}`),
  ].join('\n')
  return { evidenceMode: 'static-source', overall, checks, runtimeGates: RUNTIME_GATES, summary }
}
