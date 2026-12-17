const metadataLabels: Record<string, string> = {
  CZ: '釋義',
  K: '代表字',
  A: '綜合音',
  I: '行標記',
  DQ: '詞頭',
  J: '訓讀字',
  M: '拆字',
  DS: '轉指',
  DI: '大類',
  DJ: '中類',
  DK: '小類',
  F: '構擬',
  G: '構擬來源',
  DD: '語法',
  DP: '語體',
  DF: '古源',
  DG: '古源音',
  DH: '古源義',
  DL: '舊例',
  DM: '舊例音',
  DN: '舊例義',
}

const metadataAliases: Record<string, string[]> = {
  J: ['訓', '訓讀字頭', '讀音字頭'], K: ['繁', '字頭'], A: ['綜'], M: ['IDS', '表意文字描述序列'], DP: ['俗/常', '俗／常'],
  DQ: ['字頭'], CZ: ['完整釋義'], I: ['標記'], DS: ['導向'], DD: ['語法標記'],
  F: ['原始粵語擬構'], G: ['原始粵語擬構來源'],
  DF: ['錔', '詞源'], DG: ['音', '詞源音'], DH: ['義', '詞源義'],
  DL: ['例', '例詞'], DM: ['例音', '例詞音'], DN: ['例義', '例詞義'],
}

export function resolveFaanjyutColumnMeta(column: {
  label: string
  sourceRole: string
  sourceColumnLetter?: string
}) {
  const letter = column.sourceColumnLetter ?? ''
  const role = column.sourceRole
  return {
    displayLabel: metadataLabels[letter] ?? column.label,
    aliases: metadataAliases[letter] ?? [],
    role: role === 'domestic' || role === 'external' ? role : 'meta',
  }
}

export function defaultMatrix(columns: { id: string; sourceColumnLetter?: string; sourceRole: string }[]) {
  const byLetter = (letters: string[]) => letters.flatMap(letter =>
    columns.filter(c => c.sourceColumnLetter === letter).map(c => c.id))
  const frozenColumnIds = byLetter(['A', 'CZ', 'I'])
  const dialects = columns.filter(c => c.sourceRole === 'domestic').map(c => c.id)
  return { matrixColumns: [...frozenColumnIds, ...dialects], frozenColumnIds }
}
