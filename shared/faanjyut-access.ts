export const accessGroups = [
  { name: '單元格', keys: ['definition', 'characters', 'composite', 'theme', 'metadata', 'external', 'allDomestic'] },
  { name: '詞條', keys: ['create', 'withdraw', 'move', 'merge', 'split', 'delete', 'restore'] },
  { name: '協作', keys: ['comment', 'moderate', 'notation', 'columns'] },
] as const
export const accessLabels = {
  definition: '釋義和語法', characters: '代表字、訓讀字、俗字和 IDS', composite: '綜合音和擬構',
  theme: '詞場分類', metadata: '標記、出處等其他資料', external: '域外讀音', allDomestic: '全部域內讀音',
  create: '新增詞條', withdraw: '撤回本人新增且他人未改動的詞條',
  move: '移動詞條', merge: '合併詞條', split: '拆分詞條和撤銷拆分', delete: '刪除任意詞條', restore: '從回收站恢復',
  comment: '發表和管理自己的批註', moderate: '管理他人批註', notation: '維護可編輯列的音系', columns: '管理列設置和列說明',
}
export type AccessKey = keyof typeof accessLabels
export type AccessOverrides = { items?: Partial<Record<AccessKey, boolean>>; domestic?: Record<string, boolean> }
export type SheetAccess = { items: Record<AccessKey, boolean>; domestic: Record<string, boolean> }
export type SheetUser = { role: string; dialectPermissions?: { dialectName: string }[]; faanjyut?: SheetAccess }

export function resolveAccess(role: string, defaults?: AccessOverrides, member?: AccessOverrides): SheetAccess {
  const admin = role === 'admin'
  return {
    items: {
      definition: true, characters: true, composite: true, theme: true, metadata: true, external: true, allDomestic: admin,
      create: true, withdraw: true, move: admin, merge: admin, split: admin, delete: admin, restore: admin,
      comment: true, moderate: admin, notation: true, columns: admin,
      ...defaults?.items, ...member?.items,
    },
    domestic: { ...defaults?.domestic, ...member?.domestic },
  }
}

export function may(user: SheetUser, key: AccessKey) {
  return (user.faanjyut ?? resolveAccess(user.role)).items[key]
}

export function editableDomestic(user: SheetUser, column: { id: string; dialectId?: string }) {
  return user.faanjyut?.domestic[column.id] ??
    (may(user, 'allDomestic') || !!user.dialectPermissions?.some(p => p.dialectName === column.dialectId))
}

export function metadataAccess(letter: string): AccessKey {
  if (['CZ', 'DD'].includes(letter)) return 'definition'
  if (['K', 'J', 'M', 'DP'].includes(letter)) return 'characters'
  if (['A', 'F', 'G'].includes(letter)) return 'composite'
  if (['DI', 'DJ', 'DK'].includes(letter)) return 'theme'
  return 'metadata'
}
