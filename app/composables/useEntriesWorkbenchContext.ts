import type { ComputedRef, InjectionKey } from 'vue'
import type { Entry } from '~/types'
import type { EditableColumnDef } from '~/composables/useEntriesTableColumns'

export interface EntriesWorkbenchContext {
  columns: ComputedRef<EditableColumnDef[]>
  add: () => void
  save: (entry: Entry) => Promise<void>
  cancel: (entry: Entry) => Promise<void>
  duplicate: (entry: Entry) => void
  remove: (entry: Entry) => Promise<void>
  canEdit: (entry: Entry) => boolean
  canDelete: (entry: Entry) => boolean
  canSubmitRevision: (entry: Entry) => boolean
  canWithdrawRevision: (entry: Entry) => boolean
  startRevision: (entry: Entry) => Promise<void>
  withdrawRevision: (entry: Entry) => Promise<void>
  isSaving: (entry: Entry) => boolean
}

export const entriesWorkbenchKey: InjectionKey<EntriesWorkbenchContext> = Symbol('entries-workbench')

export function useEntriesWorkbenchContext(): EntriesWorkbenchContext {
  const context = inject(entriesWorkbenchKey)
  if (!context) throw new Error('Entries workbench context is missing')
  return context
}
