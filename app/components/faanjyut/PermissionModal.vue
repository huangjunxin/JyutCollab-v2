<template>
  <UModal v-model:open="open" title="字表權限" :ui="{ content: 'max-w-4xl' }" :dismissible="!dirty && !saving">
    <template #body>
      <div class="flex flex-wrap gap-4 text-sm">
        <aside class="flex flex-col gap-1">
          <strong>角色默認值</strong>
          <button v-for="(name, key) in roles" :key="key" :disabled="saving || dirty"
            :aria-pressed="id === 'role:' + key" @click="choose('role:' + key)">{{ name }}</button>
          <strong class="mt-3">成員單獨設置</strong>
          <input v-model="search" placeholder="搜索成員" />
          <div class="overflow-auto max-h-[35vh] grid">
            <button v-for="u in filtered" :key="u.id" :aria-pressed="id === u.id"
              :disabled="saving || dirty" @click="choose(u.id)">{{ u.name }} <small>{{ u.username }}</small></button>
          </div>
        </aside>
        <main v-if="loaded" class="flex-1 min-w-[220px]">
          <strong>{{ member ? member.name + '（' + roles[role] + '）' : roles[role] + '的默認權限' }}</strong>
          <p class="text-muted mb-2">{{ member ? '單獨設置優先於角色默認值。' : '保存後將影響該角色下所有使用默認值的成員。' }}</p>
          <fieldset :disabled="!writeEnabled || saving">
            <details v-for="group in accessGroups" :key="group.name" open>
              <summary>{{ group.name }}</summary>
              <label v-for="key in group.keys" :key="key">
                {{ accessLabels[key] }}
                <select :value="choice(items[key])" @change="change(items, key, $event)">
                  <option value="">默認（{{ defaults.items[key] ? '允許' : '禁止' }}）</option>
                  <option value="true">允許</option><option value="false">禁止</option>
                </select>
              </label>
            </details>
            <details>
              <summary>域內列單獨授權（{{ Object.keys(domestic).length }}）</summary>
              <p class="text-muted my-1">單列設置優先。未指定時，按全部域內讀音權限和主站方言授權判斷。</p>
              <input v-model="term" placeholder="搜索地名或列號" />
              <label v-for="col in dialects" :key="col.id">
                {{ col.label }} {{ col.sourceColumnLetter }}
                <select :value="choice(domestic[col.id])" @change="change(domestic, col.id, $event)">
                  <option value="">默認（{{ inherited(col) }}）</option>
                  <option value="true">允許</option><option value="false">禁止</option>
                </select>
              </label>
            </details>
          </fieldset>
        </main>
      </div>
      <p v-if="error" class="text-error" role="alert">{{ error }}</p>
    </template>
    <template #footer>
      <span v-if="dirty" class="text-sm">切換前請保存或放棄修改</span>
      <UButton class="ml-auto" variant="outline" color="neutral" :disabled="saving" @click="() => { if (dirty) choose(id); else open = false }">{{ dirty ? '放棄修改' : '關閉' }}</UButton>
      <UButton :disabled="!dirty || !writeEnabled" :loading="saving" @click="save">{{ member ? '保存成員權限' : '保存角色默認值' }}</UButton>
    </template>
  </UModal>
</template>
<script setup lang="ts">
import { accessGroups, accessLabels, resolveAccess, editableDomestic, type AccessOverrides } from '~shared/faanjyut-access'
import { extractFaanJyutError } from '~/utils/faanjyutFormat'
import type { WorkspaceColumn } from '~/types/faanjyut-workspace'
const props = defineProps<{ columns: WorkspaceColumn[]; writeEnabled: boolean }>()
const emit = defineEmits<{ saved: [] }>()
const open = defineModel<boolean>('open')
const roles = { contributor: '貢獻者', reviewer: '審核員', admin: '管理員' }
type Role = keyof typeof roles
type Member = { id: string; username: string; name: string; role: Role; dialectPermissions: { dialectName: string }[] }
const users = ref<Member[]>([])
const records = ref<Record<string, AccessOverrides>>({})
const id = ref('role:contributor')
const items = ref<Record<string, boolean>>({})
const domestic = ref<Record<string, boolean>>({})
const search = ref('')
const term = ref('')
const loaded = ref(false)
const saving = ref(false)
const dirty = ref(false)
const error = ref('')
const member = computed(() => users.value.find(u => u.id === id.value))
const role = computed(() => member.value?.role ?? id.value.slice(5) as Role)
const defaults = computed(() => resolveAccess(role.value, member.value ? records.value['role:' + role.value] : undefined))
const filtered = computed(() => users.value.filter(u => (u.name + u.username).toLowerCase().includes(search.value.trim().toLowerCase())))
const dialects = computed(() => props.columns.filter(c => c.sourceRole === 'domestic' &&
  [c.label, c.fullName, c.sourceColumnLetter].some(v => v?.toLowerCase().includes(term.value.trim().toLowerCase()))))
function inherited(col: WorkspaceColumn) {
  const faanjyut = { ...defaults.value, items: { ...defaults.value.items, ...items.value } }
  if (!member.value && !faanjyut.items.allDomestic) return '按方言授權'
  return editableDomestic({ role: role.value, faanjyut, dialectPermissions: member.value?.dialectPermissions }, col) ? '允許' : '禁止'
}
function choose(key: string) {
  id.value = key
  items.value = { ...records.value[key]?.items }
  domestic.value = { ...records.value[key]?.domestic }
  term.value = ''
  dirty.value = false
  error.value = ''
}
const choice = (value?: boolean) => value === undefined ? '' : String(value)
function change(map: Record<string, boolean>, key: string, event: Event) {
  const value = (event.target as HTMLSelectElement).value
  if (value) map[key] = value === 'true'
  else delete map[key]
  dirty.value = true
}
onMounted(async () => {
  try {
    const { data } = await $fetch<{ data: { users: Member[]; records: Record<string, AccessOverrides> } }>('/api/faanjyut/permissions')
    users.value = data.users
    records.value = data.records
    choose(id.value)
    loaded.value = true
  } catch (e) { error.value = extractFaanJyutError(e) }
})
async function save() {
  saving.value = true
  try {
    const body = { id: id.value, items: items.value, domestic: domestic.value }
    await $fetch('/api/faanjyut/permissions', { method: 'PUT', body })
    records.value[id.value] = body
    choose(id.value)
    emit('saved')
  } catch (e) { error.value = extractFaanJyutError(e) }
  finally { saving.value = false }
}
</script>
<style scoped>
aside { flex: 0 1 200px }
button, select, input { padding:4px 8px; text-align:left; cursor:pointer }
select, input { border:1px solid var(--ui-border); background:var(--ui-bg) }
button[aria-pressed=true], summary { background:var(--ui-bg-muted); font-weight:600 }
summary { cursor:pointer; padding:5px 8px; margin:8px 0 4px }
label { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:3px 8px }
label:hover { background:var(--ui-bg-muted) }
</style>
