<template>
  <div class="jc-paper-shell flex h-screen overflow-hidden">
    <div class="flex min-w-0 flex-1 flex-col">
      <LayoutAppHeader v-if="!isFaanjyutMatrix || !focusMode || isMobile" />
      <main
        class="flex-1 min-h-0"
        :class="isFaanjyutMatrix ? 'p-0 overflow-hidden' : 'p-3 sm:p-4 md:p-6 overflow-y-auto overflow-x-hidden'"
        :style="isFaanjyutMatrix ? { containerType: 'inline-size' } : undefined"
      >
        <slot />
      </main>
    </div>

    <Transition v-if="!isMobile" name="agent-slide">
      <AgentPanel v-if="agentOpen" class="w-[420px] shrink-0" />
    </Transition>

    <Transition v-else name="agent-fade">
      <div
        v-if="agentOpen"
        class="fixed inset-0 z-[60] flex flex-col bg-white dark:bg-slate-900"
        :style="{ height: '100dvh', minHeight: '100vh' }"
      >
        <AgentPanel class="flex-1 min-h-0" />
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { useAgentChat } from '../composables/useAgentChat'
import { useMobileBreakpoint } from '../composables/useMobileBreakpoint'

const { open: agentOpen } = useAgentChat()
const { isMobile } = useMobileBreakpoint()
const route = useRoute()
const isFaanjyutMatrix = computed(() => route.name === 'faanjyut-matrix')
const focusMode = useState('faanjyut-focus', () => false)
const faanjyutPanelOpen = useState<boolean>('faanjyut-panel-open', () => false)

function isNarrowDesktop(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < 1360
}

function handleResize() {
  if (isFaanjyutMatrix.value && isNarrowDesktop() && agentOpen.value && faanjyutPanelOpen.value) {
    faanjyutPanelOpen.value = false
  }
}

watch(agentOpen, (open) => {
  if (open && isFaanjyutMatrix.value && isNarrowDesktop()) {
    faanjyutPanelOpen.value = false
  }
})

watch(faanjyutPanelOpen, (open) => {
  if (open && isFaanjyutMatrix.value && isNarrowDesktop()) {
    agentOpen.value = false
  }
})

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', handleResize, { passive: true })
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', handleResize)
  }
})
</script>

<style scoped>
.agent-slide-enter-active,
.agent-slide-leave-active {
  transition: width 0.2s ease, opacity 0.2s ease, min-width 0.2s ease;
}
.agent-slide-enter-from,
.agent-slide-leave-to {
  width: 0;
  min-width: 0;
  opacity: 0;
  overflow: hidden;
}

.agent-fade-enter-active,
.agent-fade-leave-active {
  transition: opacity 0.15s ease;
}
.agent-fade-enter-from,
.agent-fade-leave-to {
  opacity: 0;
}
</style>
