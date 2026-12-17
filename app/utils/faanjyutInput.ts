import type { WorkspaceColumn, EditSession } from '~/types/faanjyut-workspace'
import { parseFaanjyutSenses, parseFaanjyutSenseReferences } from '~shared/faanjyut-senses'

function circled(n: number) {
  return String.fromCodePoint(n <= 20 ? 0x245f + n : n <= 35 ? 0x3250 + n - 20 : 0x32b0 + n - 35)
}

export function senseSymbols(definition: string, editingDefinition: boolean, column?: WorkspaceColumn) {
  const { senses } = parseFaanjyutSenses(definition)
  const symbols = editingDefinition
    ? ['{' + (senses.length + 1) + '}', '；', '～', '｜', '『』', '「」', '〔〕', '[]', '（）', '⟨꞉⟩', '«»', '〖〗']
    : column?.sourceRole === 'external' ? [', ', '; ', ': ', '/', '()', '[]', '|', '“”', '～', '*']
    : column?.sourceColumnLetter === 'A' ? ['n.', '?', '/', '；']
    : column?.sourceRole === 'domestic' ? ['/', '；', '?', '^', '罕', '()', '[]', '_', '*', "'"]
    : ['*', "'", '/', ';', '～', '｜', '（）', '[]']
  const refs = editingDefinition || column?.sourceRole === 'external' ? [] : senses.filter(s => s.index > 0 && s.index <= 50)
    .map(s => ({ label: circled(s.index), hint: s.text }))
  return [...refs, ...symbols.map(label => ({ label, hint: '' }))]
}

export function referenceText(definition: string, value: string) {
  const { senses } = parseFaanjyutSenses(definition)
  return parseFaanjyutSenseReferences(value).map(index =>
    circled(index) + ' ' + (senses.find(s => s.index === index)?.text || '未有對應義項'),
  ).join('，')
}

const editors = new WeakMap<EditSession, HTMLTextAreaElement>()

export function rememberSelection(event: Event, session: EditSession | null) {
  const el = event.target
  if (!session || !(el instanceof HTMLTextAreaElement) || el.value !== session.value) return
  editors.set(session, el)
  session.cursor = [el.selectionStart, el.selectionEnd]
}

export function focusEditor(el?: HTMLTextAreaElement, session?: EditSession | null) {
  if (!el || !session) return
  const [start, end] = session.cursor ?? [el.value.length, el.value.length]
  el.focus({ preventScroll: true })
  el.setSelectionRange(start, end)
  editors.set(session, el)
}

export function insertAtSelection(session: EditSession | null, fallback: HTMLTextAreaElement | undefined, text: string) {
  const current = session && editors.get(session)
  const el = current?.isConnected ? current : fallback
  if (!el) return
  const [start, end] = session?.cursor ?? [el.selectionStart, el.selectionEnd]
  const paired = '『「〔[（⟨«〖(“'.includes(text[0] ?? '')
  const selected = el.value.slice(start, end)
  const insert = paired && selected ? text[0] + selected + text.at(-1) : text
  const caret = start + insert.length - (paired && !selected ? 1 : 0)
  el.setRangeText(insert, start, end, 'end')
  el.focus({ preventScroll: true })
  el.setSelectionRange(caret, caret)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
