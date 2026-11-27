<template>
  <div class="min-h-screen flex">
    <!-- Left side - Decorative -->
    <div class="hidden lg:flex lg:w-1/2 bg-[var(--jc-paper)] dark:bg-[var(--jc-dark-bg)] border-r border-[var(--jc-border)] dark:border-[var(--jc-dark-border)] relative overflow-hidden">
      <!-- Background pattern -->
      <div class="absolute inset-0 opacity-10">
        <div class="absolute top-32 right-32 w-80 h-80 bg-white dark:bg-gray-600 rounded-full blur-3xl"></div>
        <div class="absolute bottom-32 left-32 w-64 h-64 bg-white dark:bg-gray-600 rounded-full blur-3xl"></div>
      </div>

      <div class="relative z-10 flex flex-col justify-center items-center w-full p-12 text-[var(--jc-ink)] dark:text-gray-100">
        <!-- Logo -->
        <div class="mb-8">
          <div class="w-24 h-24 bg-[var(--jc-accent-surface)] flex items-center justify-center shadow-[var(--jc-shadow-hard-lg)]">
            <UIcon name="i-heroicons-user-plus" class="w-12 h-12 text-white" />
          </div>
        </div>

        <h1 class="jc-serif text-4xl font-bold mb-4 text-center text-[var(--jc-accent)]">加入社區</h1>
        <p class="jc-serif text-xl text-[var(--jc-body)] dark:text-gray-300 mb-8 text-center">成為粵語詞條貢獻者</p>

        <!-- Benefits -->
        <div class="space-y-4 max-w-md">
          <div class="flex items-center gap-4 bg-white/75 dark:bg-gray-800/75 backdrop-blur-sm border border-[var(--jc-border)] dark:border-[var(--jc-dark-border)] shadow-[var(--jc-shadow-hard)] p-4">
            <div class="w-10 h-10 bg-[var(--jc-accent-soft-strong)] text-[var(--jc-accent)] flex items-center justify-center flex-shrink-0">
              <UIcon name="i-heroicons-document-text" class="w-5 h-5" />
            </div>
            <span class="text-sm">創建和編輯粵語詞條</span>
          </div>
          <div class="flex items-center gap-4 bg-white/75 dark:bg-gray-800/75 backdrop-blur-sm border border-[var(--jc-border)] dark:border-[var(--jc-dark-border)] shadow-[var(--jc-shadow-hard)] p-4">
            <div class="w-10 h-10 bg-[var(--jc-accent-soft-strong)] text-[var(--jc-accent)] flex items-center justify-center flex-shrink-0">
              <UIcon name="i-heroicons-clock" class="w-5 h-5" />
            </div>
            <span class="text-sm">追蹤您的編輯歷史</span>
          </div>
          <div class="flex items-center gap-4 bg-white/75 dark:bg-gray-800/75 backdrop-blur-sm border border-[var(--jc-border)] dark:border-[var(--jc-dark-border)] shadow-[var(--jc-shadow-hard)] p-4">
            <div class="w-10 h-10 bg-[var(--jc-accent-soft-strong)] text-[var(--jc-accent)] flex items-center justify-center flex-shrink-0">
              <UIcon name="i-heroicons-users" class="w-5 h-5" />
            </div>
            <span class="text-sm">參與社區協作審核</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Right side - Register form -->
    <div class="w-full lg:w-1/2 flex items-center justify-center p-8 jc-paper-shell">
      <div class="w-full max-w-md">
        <!-- Mobile header -->
        <div class="lg:hidden text-center mb-8">
          <div class="inline-flex items-center justify-center w-16 h-16 bg-[var(--jc-accent-surface)] shadow-[var(--jc-shadow-hard)] mb-4">
            <UIcon name="i-heroicons-book-open" class="w-8 h-8 text-white" />
          </div>
          <h2 class="jc-serif text-2xl font-bold text-gray-900 dark:text-white">註冊 JyutCollab</h2>
        </div>

        <!-- Desktop header -->
        <div class="hidden lg:block mb-8">
          <h2 class="jc-serif text-3xl font-bold text-gray-900 dark:text-white">創建賬户</h2>
          <p class="mt-2 text-gray-600 dark:text-gray-400">加入粵語詞條協作社區</p>
        </div>

        <!-- Register card -->
        <UCard class="jc-card-lg border border-[var(--jc-border)]">
          <form @submit.prevent="handleSubmit" class="space-y-5">
            <!-- Username -->
            <div>
              <label for="register-username" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">用戶名 <span class="text-red-500">*</span></label>
              <UInput
                id="register-username"
                v-model="form.username"
                placeholder="請輸入用戶名（2–50 個字符）"
                maxlength="50"
                size="lg"
                icon="i-heroicons-at-symbol"
                class="w-full"
              />
            </div>

            <!-- Email -->
            <div>
              <label for="register-email" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">郵箱 <span class="text-red-500">*</span></label>
              <UInput
                id="register-email"
                v-model="form.email"
                type="email"
                placeholder="請輸入郵箱"
                maxlength="254"
                size="lg"
                icon="i-heroicons-envelope"
                class="w-full"
              />
            </div>

            <!-- Password -->
            <div>
              <label for="register-password" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">密碼 <span class="text-red-500">*</span></label>
              <UInput
                id="register-password"
                v-model="form.password"
                type="password"
                placeholder="請輸入密碼（8–128 位，須含字母及數字）"
                maxlength="128"
                size="lg"
                icon="i-heroicons-lock-closed"
                class="w-full"
              />
              <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                密碼須至少 8 個字符，並包含至少一個字母與一個數字
              </p>
            </div>

            <!-- Display name (optional) -->
            <div>
              <label for="register-display-name" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                顯示名稱
                <span class="text-gray-400 font-normal">(可選)</span>
              </label>
              <UInput
                id="register-display-name"
                v-model="form.displayName"
                placeholder="可選，最多 100 個字符"
                maxlength="100"
                size="lg"
                icon="i-heroicons-identification"
                class="w-full"
              />
            </div>

            <!-- Dialect selection (required, multiple) -->
            <div>
              <label for="register-dialects" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                您要貢獻的方言點
                <span class="text-red-500">*</span>
                <span class="text-gray-400 font-normal">（可多選）</span>
              </label>
              <USelect
                id="register-dialects"
                v-model="form.dialects"
                multiple
                :items="dialectOptions"
                value-key="value"
                placeholder="請選擇方言點（可多選）"
                size="lg"
                class="w-full"
              />
              <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                註冊後您將成為所選方言點的貢獻者，可創建和編輯該些方言點的詞條；請至少選擇一項
              </p>
            </div>

            <!-- Native dialect (optional) -->
            <div>
              <label for="register-native-dialect" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                母語方言
                <span class="text-gray-400 font-normal">(可選)</span>
              </label>
              <USelectMenu
                id="register-native-dialect"
                v-model="formNativeDialectModel"
                :items="DIALECT_OPTIONS_OPTIONAL_FOR_COMBO"
                value-key="value"
                placeholder="可選"
                size="lg"
                class="w-full"
              />
            </div>

            <!-- Turnstile -->
            <TurnstileWidget
              ref="turnstileRef"
              @token="onTurnstileToken"
              @error="onTurnstileError"
            />

            <!-- Error message -->
            <UAlert
              v-if="error"
              color="error"
              variant="subtle"
              icon="i-heroicons-exclamation-triangle"
              title="註冊失敗"
              :description="error"
              class="mt-4"
            />

            <!-- Submit button -->
            <UButton
              type="submit"
              color="primary"
              size="xl"
              block
              :loading="loading"
              class="mt-6 shadow-[var(--jc-shadow-hard)] transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5"
            >
              註冊
            </UButton>
          </form>

          <!-- Login link -->
          <div class="mt-6 pt-6 border-t border-gray-200 dark:border-gray-700 text-center">
            <p class="text-sm text-gray-600 dark:text-gray-400">
              已有賬號？
              <NuxtLink to="/login" class="text-primary font-medium hover:underline">
                立即登錄
              </NuxtLink>
            </p>
          </div>
        </UCard>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useAuth, type RegisterPayload } from '~/composables/useAuth'
import type { DialectId } from '~shared/dialects'
import { DIALECT_OPTIONS_FOR_SELECT, DIALECT_OPTIONS_OPTIONAL_FOR_COMBO, NATIVE_DIALECT_NONE } from '~/utils/dialects'

definePageMeta({
  middleware: ['guest'],
  layout: false
})

const { register } = useAuth()
const config = useRuntimeConfig()
const hasTurnstile = Boolean(config.public.turnstileSiteKey)

const form = reactive({
  username: '',
  email: '',
  password: '',
  displayName: '',
  dialects: [] as DialectId[],
  nativeDialect: NATIVE_DIALECT_NONE as string
})

const dialectOptions = DIALECT_OPTIONS_FOR_SELECT

/** 母語方言：Combobox 不允許 value 為空，用 NATIVE_DIALECT_NONE；提交時轉回 undefined */
const formNativeDialectModel = computed({
  get: () => (form.nativeDialect === '' ? NATIVE_DIALECT_NONE : form.nativeDialect) as string,
  set: (v: string | { value: string; label: string } | undefined) => {
    const val = (typeof v === 'object' && v && 'value' in v) ? (v as { value: string }).value : (v ?? NATIVE_DIALECT_NONE)
    form.nativeDialect = val === NATIVE_DIALECT_NONE ? '' : val
  }
})

const loading = ref(false)
const error = ref('')
const turnstileToken = ref('')
const turnstileRef = ref<{ reset: () => void }>()

function onTurnstileToken(token: string) {
  turnstileToken.value = token
}

function onTurnstileError() {
  turnstileToken.value = ''
}

async function handleSubmit() {
  const trimmedUsername = form.username.trim()
  const trimmedEmail = form.email.trim()

  if (!trimmedUsername || !trimmedEmail || !form.password) {
    error.value = '請填寫所有必填項'
    return
  }

  if (trimmedUsername.length < 2) {
    error.value = '用戶名至少 2 個字符'
    return
  }

  if (form.password.length < 8) {
    error.value = '密碼至少 8 個字符'
    return
  }

  if (!/[A-Za-z]/.test(form.password) || !/[0-9]/.test(form.password)) {
    error.value = '密碼須包含至少一個字母與一個數字'
    return
  }

  if (!form.dialects.length) {
    error.value = '請至少選擇一個方言點'
    return
  }

  if (hasTurnstile && !turnstileToken.value) {
    error.value = '請先完成人機安全驗證'
    return
  }

  loading.value = true
  error.value = ''

  const payload: RegisterPayload = {
    username: trimmedUsername,
    email: trimmedEmail,
    password: form.password,
    displayName: form.displayName.trim() || undefined,
    dialects: form.dialects,
    nativeDialect: (form.nativeDialect && form.nativeDialect !== NATIVE_DIALECT_NONE) ? form.nativeDialect : undefined,
    turnstileToken: turnstileToken.value
  }
  const result = await register(payload)

  if (!result.success) {
    error.value = result.error || '註冊失敗'
    turnstileRef.value?.reset()
    turnstileToken.value = ''
  }

  loading.value = false
}
</script>
