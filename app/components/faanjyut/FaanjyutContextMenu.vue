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
        @keydown.esc.stop="close"
      >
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
  open: boolean
  x: number
  y: number
  items: ContextMenuItem[]
}>()

const emit = defineEmits<{ 'update:open': [boolean] }>()
const menuEl = ref<HTMLElement>()

const pos = computed(() => {
  if (typeof window === 'undefined') return { x: props.x, y: props.y }
  const maxX = Math.max(8, window.innerWidth - 230)
  const maxY = Math.max(8, window.innerHeight - Math.min(400, props.items.length * 30 + 16))
  return {
    x: Math.min(props.x, maxX),
    y: Math.min(props.y, maxY),
  }
})

function close() {
  emit('update:open', false)
}

function trigger(item: ContextMenuItem) {
  close()
  item.action?.()
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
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
  max-width: 260px;
  background: var(--jc-canvas);
  color: var(--jc-ink);
  border: 1px solid var(--jc-border);
  box-shadow: var(--jc-shadow-hard-lg);
  padding: 4px 0;
  z-index: 81;
}
:global(.dark) .fj-ctx-menu {
  background: var(--jc-dark-surface);
  color: #f8fafc;
  border-color: var(--jc-dark-border);
  box-shadow: var(--jc-shadow-hard-lg-dark);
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
  color: #dc2626;
}
:global(.dark) .fj-ctx-item.danger {
  color: #f87171;
}
.fj-ctx-item:disabled {
  opacity: 0.4;
  cursor: default;
}
.fj-ctx-shortcut {
  font-size: 11px;
  color: var(--jc-muted);
  font-family: var(--jc-font-mono);
}
.fj-ctx-divider {
  height: 1px;
  background: var(--jc-hairline);
  margin: 4px 0;
}
:global(.dark) .fj-ctx-divider {
  background: var(--jc-dark-border);
}
</style>
