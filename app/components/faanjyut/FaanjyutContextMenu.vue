<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fj-ctx-backdrop"
      @click="close"
      @contextmenu.prevent="close"
    >
      <div
        ref="menuEl"
        class="fj-ctx-menu"
        role="menu"
        :style="{ left: `${pos.x}px`, top: `${pos.y}px` }"
        @click.stop
        @keydown.stop="onKeydown"
      >
        <div v-if="title" class="px-3 py-2 text-sm font-medium">{{ title }}</div>
        <template v-for="(item, idx) in items" :key="item.key">
          <div v-if="item.divider" class="fj-ctx-divider" />
          <button
            v-else
            type="button"
            role="menuitem"
            class="fj-ctx-item"
            :class="{ danger: item.danger }"
            :disabled="item.disabled"
            @click="trigger(item)"
          >
            <span class="fj-ctx-label">{{ item.label }}</span>
            <span v-if="item.shortcut" class="fj-ctx-shortcut">{{ item.shortcut }}</span>
          </button>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
export interface ContextMenuItem {
  key: string
  label?: string
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  divider?: boolean
  action?: () => void
}

const props = defineProps<{
  title?: string
  open: boolean
  x: number
  y: number
  items: ContextMenuItem[]
}>()

const emit = defineEmits<{ 'update:open': [boolean] }>()
const menuEl = ref<HTMLElement>()

let previous: HTMLElement | null = null
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault()
    close()
    return
  }
  const list = Array.from(menuEl.value?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [])
  if (!list.length) return
  const i = list.indexOf(event.target as HTMLButtonElement)
  const n = list.length
  const index = { ArrowDown: (i + 1) % n, ArrowUp: (i + n - 1) % n, Home: 0, End: n - 1 }[event.key]
  if (index === undefined) return
  event.preventDefault()
  list[index]?.focus()
}

const pos = computed(() => {
  if (typeof window === 'undefined') return { x: props.x, y: props.y }
  const maxX = Math.max(8, window.innerWidth - (menuEl.value?.offsetWidth ?? 230) - 8)
  const maxY = Math.max(8, window.innerHeight - (menuEl.value?.offsetHeight ?? 320) - 8)
  return {
    x: Math.max(8, Math.min(props.x, maxX)),
    y: Math.max(8, Math.min(props.y, maxY)),
  }
})

function close() {
  emit('update:open', false)
  previous?.focus({ preventScroll: true })
}

function trigger(item: ContextMenuItem) {
  close()
  item.action?.()
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      previous = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement : document.querySelector<HTMLElement>('.fj-input-proxy')
      void nextTick(() => {
        const first = menuEl.value?.querySelector<HTMLButtonElement>('button:not(:disabled)')
        first?.focus()
      })
    }
  },
)
</script>

<style scoped>
.fj-ctx-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
}
.fj-ctx-menu {
  position: fixed;
  min-width: 210px;
  max-width: min(260px, 96vw);
  max-height: calc(100dvh - 16px);
  overflow-y: auto;
  background: var(--fj-surface);
  color: var(--fj-ink);
  border: 1px solid var(--fj-border);
  box-shadow: var(--fj-editor-shadow);
  padding: 4px 0;
  z-index: 81;
}
.fj-ctx-item {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 12px;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.fj-ctx-item:hover:not(:disabled),
.fj-ctx-item:focus-visible {
  background: var(--jc-accent-soft);
  color: var(--jc-accent);
  outline: none;
}
.fj-ctx-item.danger {
  color: var(--fj-danger);
}
.fj-ctx-item:disabled {
  opacity: 0.4;
  cursor: default;
}
.fj-ctx-shortcut {
  font-size: 11px;
  color: var(--fj-muted);
  font-family: var(--jc-font-mono);
}
.fj-ctx-divider {
  height: 1px;
  background: var(--fj-hairline);
  margin: 4px 0;
}
</style>
