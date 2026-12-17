import type { WorkspaceColumn } from '~/types/faanjyut-workspace'

export function normalizeHex(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const clean = raw.trim().replace(/^#/, '')
  if (/^[\da-f]{6}$/i.test(clean)) return `#${clean.toLowerCase()}`
  if (/^[\da-f]{3}$/i.test(clean)) {
    return `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`.toLowerCase()
  }
  return undefined
}

function hexToRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ]
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)))
  return `#${[clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA)
  const lumB = relativeLuminance(hexB)
  const hi = Math.max(lumA, lumB)
  const lo = Math.min(lumA, lumB)
  return (hi + 0.05) / (lo + 0.05)
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0)
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  return [h / 6, s, l]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = l * 255
    return [v, v, v]
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t
    if (tt < 0) tt += 1
    if (tt > 1) tt -= 1
    if (tt < 1 / 6) return p + (q - p) * 6 * tt
    if (tt < 1 / 2) return q
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [
    hue2rgb(p, q, h + 1 / 3) * 255,
    hue2rgb(p, q, h) * 255,
    hue2rgb(p, q, h - 1 / 3) * 255,
  ]
}

function adjustLightness(hex: string, delta: number, satDelta = 0): string {
  const [r, g, b] = hexToRgb(hex)
  const [h, s, l] = rgbToHsl(r, g, b)
  const nextL = Math.max(0.08, Math.min(0.94, l + delta))
  const nextS = Math.max(0, Math.min(1, s + satDelta))
  const [nr, ng, nb] = hslToRgb(h, nextS, nextL)
  return rgbToHex(nr, ng, nb)
}

export function adaptColumnColorForDark(hex: string, role: 'header' | 'cell'): string {
  const [r, g, b] = hexToRgb(hex)
  const [h, s, l] = rgbToHsl(r, g, b)
  const minL = role === 'header' ? 0.25 : 0.20
  const maxL = role === 'header' ? 0.36 : 0.30
  const mappedL = minL + Math.min(1, Math.max(0, l)) * (maxL - minL)
  const mappedS = s < 0.08 ? s : Math.max(0.20, Math.min(0.68, s * 0.82))
  const [nr, ng, nb] = hslToRgb(h, mappedS, mappedL)
  return rgbToHex(nr, ng, nb)
}

export function pickReadableTextColor(bgHex: string, preferredFg?: string): string {
  const normalizedPref = normalizeHex(preferredFg)
  if (normalizedPref && contrastRatio(bgHex, normalizedPref) >= 4.5) {
    return normalizedPref
  }
  const darkText = '#0f172a'
  const lightText = '#f8fafc'
  const text = contrastRatio(bgHex, darkText) >= contrastRatio(bgHex, lightText) ? darkText : lightText
  if (contrastRatio(bgHex, text) >= 4.5) return text
  return contrastRatio(bgHex, '#000000') >= 4.5 ? '#000000' : '#ffffff'
}

export function extractColumnBaseColor(column?: WorkspaceColumn | null): string | undefined {
  if (!column?.style) return undefined
  return normalizeHex(column.style.backgroundColor || column.style.color)
}

export function extractColumnPreferredText(column?: WorkspaceColumn | null): string | undefined {
  if (!column?.style) return undefined
  return normalizeHex(column.style.foregroundColor || column.style.defaultTextColor)
}

export function getColumnHeaderStyle(column: WorkspaceColumn, isDark: boolean): {
  backgroundColor: string
  color: string
  rawColor?: string
} {
  const base = extractColumnBaseColor(column)
  if (!base) {
    const fallbackBg = isDark ? '#273449' : '#e9edf3'
    return {
      backgroundColor: fallbackBg,
      color: pickReadableTextColor(fallbackBg, extractColumnPreferredText(column)),
    }
  }
  const bg = isDark
    ? adaptColumnColorForDark(base, 'header')
    : adjustLightness(base, -0.045, 0.04)
  const fg = pickReadableTextColor(bg, extractColumnPreferredText(column))
  return { backgroundColor: bg, color: fg, rawColor: base }
}

export function getColumnCellStyle(
  column: WorkspaceColumn,
  state: string | undefined,
  value: string,
  isDark: boolean,
  darkEmpty = false,
): {
  backgroundColor: string
  color: string
  backgroundImage?: string
} {
  const base = extractColumnBaseColor(column)
  const contrast = darkEmpty && (column.sourceRole === 'domestic' || column.sourceRole === 'external')
  const tinted = base
    ? isDark
      ? `color-mix(in srgb, ${adaptColumnColorForDark(base, 'cell')} 22%, #0f172a)`
      : `color-mix(in srgb, ${base} 12%, #f8fafc)`
    : isDark
      ? '#0f172a'
      : '#f8fafc'

  if (state === 'cleared') {
    return {
      backgroundColor: isDark ? '#422e15' : '#fef3c7',
      color: isDark ? '#fcd34d' : '#92400e',
    }
  }

  if (state === 'absent' || value === '_') {
    return {
      backgroundColor: contrast ? '#66686c' : isDark ? '#3c4657' : '#d8dde6',
      color: contrast || isDark ? '#fff' : '#1f2937',
      backgroundImage: isDark
        ? 'repeating-linear-gradient(-45deg, transparent, transparent 5px, rgba(148,163,184,0.10) 5px, rgba(148,163,184,0.10) 6px)'
        : 'repeating-linear-gradient(-45deg, transparent, transparent 5px, rgba(15,23,42,0.06) 5px, rgba(15,23,42,0.06) 6px)',
    }
  }

  if (!value) {
    return {
      backgroundColor: contrast ? '#414244' : tinted,
      color: isDark ? '#cbd5e1' : '#334155',
    }
  }

  if (!base) {
    return {
      backgroundColor: isDark ? '#1e293b' : '#ffffff',
      color: pickReadableTextColor(isDark ? '#1e293b' : '#ffffff', extractColumnPreferredText(column)),
    }
  }

  const bg = isDark ? adaptColumnColorForDark(base, 'cell') : base
  const fg = pickReadableTextColor(bg, extractColumnPreferredText(column))
  return { backgroundColor: bg, color: fg }
}

export function getColumnSwatchStyle(column: WorkspaceColumn, isDark: boolean): {
  backgroundColor: string
  color: string
} {
  const base = extractColumnBaseColor(column)
  if (!base) {
    return {
      backgroundColor: isDark ? '#334155' : '#e2e8f0',
      color: pickReadableTextColor(isDark ? '#334155' : '#e2e8f0', extractColumnPreferredText(column)),
    }
  }
  const bg = isDark ? adaptColumnColorForDark(base, 'header') : base
  const fg = pickReadableTextColor(bg, extractColumnPreferredText(column))
  return { backgroundColor: bg, color: fg }
}
