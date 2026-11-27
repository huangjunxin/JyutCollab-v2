<template>
  <div class="min-h-screen flex">
    <!-- Left side - Decorative -->
    <div class="hidden lg:flex lg:w-1/2 bg-[var(--jc-paper)] dark:bg-[var(--jc-dark-bg)] border-r border-[var(--jc-border)] dark:border-[var(--jc-dark-border)] relative overflow-hidden">
      <!-- Background pattern -->
      <div class="absolute inset-0 opacity-10">
        <div class="absolute top-20 left-20 w-72 h-72 bg-white dark:bg-gray-600 rounded-full blur-3xl"></div>
        <div class="absolute bottom-20 right-20 w-96 h-96 bg-white dark:bg-gray-600 rounded-full blur-3xl"></div>
      </div>

      <div class="relative z-10 flex flex-col justify-center items-center w-full p-12 text-[var(--jc-ink)] dark:text-gray-100">
        <!-- Logo -->
        <div class="mb-8">
          <div class="w-24 h-24 bg-[var(--jc-accent-surface)] flex items-center justify-center shadow-[var(--jc-shadow-hard-lg)]">
            <UIcon name="i-heroicons-book-open" class="w-12 h-12 text-white" />
          </div>
        </div>

        <h1 class="jc-serif text-4xl font-bold mb-4 text-center text-[var(--jc-accent)]">JyutCollab</h1>
        <p class="jc-serif text-xl text-[var(--jc-body)] dark:text-gray-300 mb-8 text-center">粵方言詞語編纂協作平台</p>

        <!-- Features -->
        <div class="space-y-4 max-w-md">
          <div class="flex items-center gap-4 bg-white/75 dark:bg-gray-800/75 backdrop-blur-sm border border-[var(--jc-border)] dark:border-[var(--jc-dark-border)] shadow-[var(--jc-shadow-hard)] p-4">
            <div class="w-10 h-10 bg-[var(--jc-accent-soft-strong)] text-[var(--jc-accent)] flex items-center justify-center flex-shrink-0">
              <UIcon name="i-heroicons-pencil-square" class="w-5 h-5" />
            </div>
            <span class="text-sm">協作編寫粵語詞條</span>
          </div>
          <div class="flex items-center gap-4 bg-white/75 dark:bg-gray-800/75 backdrop-blur-sm border border-[var(--jc-border)] dark:border-[var(--jc-dark-border)] shadow-[var(--jc-shadow-hard)] p-4">
            <div class="w-10 h-10 bg-[var(--jc-accent-soft-strong)] text-[var(--jc-accent)] flex items-center justify-center flex-shrink-0">
              <UIcon name="i-heroicons-sparkles" class="w-5 h-5" />
            </div>
            <span class="text-sm">AI 智能輔助建議</span>
          </div>
          <div class="flex items-center gap-4 bg-white/75 dark:bg-gray-800/75 backdrop-blur-sm border border-[var(--jc-border)] dark:border-[var(--jc-dark-border)] shadow-[var(--jc-shadow-hard)] p-4">
            <div class="w-10 h-10 bg-[var(--jc-accent-soft-strong)] text-[var(--jc-accent)] flex items-center justify-center flex-shrink-0">
              <UIcon name="i-heroicons-globe-alt" class="w-5 h-5" />
            </div>
            <span class="text-sm">多方言區管理</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Right side - Login form -->
    <div class="w-full lg:w-1/2 flex items-center justify-center p-8 jc-paper-shell">
      <div class="w-full max-w-md">
        <!-- Mobile header -->
        <div class="lg:hidden text-center mb-8">
          <div class="inline-flex items-center justify-center w-16 h-16 bg-[var(--jc-accent-surface)] shadow-[var(--jc-shadow-hard)] mb-4">
            <UIcon name="i-heroicons-book-open" class="w-8 h-8 text-white" />
          </div>
          <h2 class="jc-serif text-2xl font-bold text-gray-900 dark:text-white">登錄 JyutCollab</h2>
        </div>

        <!-- Desktop header -->
        <div class="hidden lg:block mb-8">
          <h2 class="jc-serif text-3xl font-bold text-gray-900 dark:text-white">歡迎回來</h2>
          <p class="mt-2 text-gray-600 dark:text-gray-400">登錄您的賬户繼續協作</p>
        </div>

        <!-- Login card -->
        <UCard class="jc-card-lg border border-[var(--jc-border)]">
          <form @submit.prevent="handleSubmit" class="space-y-5">
            <!-- Email -->
            <div>
              <label for="login-email" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">郵箱</label>
              <UInput
                id="login-email"
                name="email"
                type="email"
                autocomplete="username"
                placeholder="請輸入郵箱"
                maxlength="254"
                size="lg"
                icon="i-heroicons-envelope"
                class="w-full"
              />
            </div>

            <!-- Password -->
            <div>
              <label for="login-password" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">密碼</label>
              <UInput
                id="login-password"
                name="password"
                type="password"
                autocomplete="current-password"
                placeholder="請輸入密碼"
                maxlength="128"
                size="lg"
                icon="i-heroicons-lock-closed"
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
              title="登錄失敗"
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
              登錄
            </UButton>
          </form>

          <!-- Google OAuth -->
          <div class="mt-5">
            <div class="relative mb-4">
              <div class="absolute inset-0 flex items-center">
                <div class="w-full border-t border-gray-200 dark:border-gray-700"></div>
              </div>
              <div class="relative flex justify-center text-xs">
                <span class="bg-white dark:bg-[var(--jc-dark-surface)] px-2 text-gray-500 dark:text-gray-400">或</span>
              </div>
            </div>
            <UButton
              block
              size="xl"
              variant="outline"
              :loading="googleLoading"
              @click="handleGoogleLogin"
              class="w-full"
            >
              <UIcon name="i-heroicons-user-circle" class="w-5 h-5 mr-2" />
              使用 Google 登錄
            </UButton>
          </div>

          <!-- Register link -->
          <div class="mt-6 pt-6 border-t border-gray-200 dark:border-gray-700 text-center">
            <p class="text-sm text-gray-600 dark:text-gray-400">
              還沒有賬號？
              <NuxtLink to="/register" class="text-primary font-medium hover:underline">
                立即註冊
              </NuxtLink>
            </p>
          </div>
        </UCard>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useAuth } from '~/composables/useAuth'

definePageMeta({
  middleware: ['guest'],
  layout: false
})

const { login } = useAuth()
const config = useRuntimeConfig()
const route = useRoute()
const hasTurnstile = Boolean(config.public.turnstileSiteKey)

const loading = ref(false)
const googleLoading = ref(false)
const error = ref('')
const turnstileToken = ref('')
const turnstileRef = ref<{ reset: () => void }>()

const OAUTH_ERRORS: Record<string, string> = {
  google_auth_failed: 'Google 登錄失敗，請稍後重試',
  google_email_exists: '此電郵已註冊密碼帳號，請先使用密碼登錄，再於個人資料頁連結 Google 帳號',
  google_account_disabled: '此帳號已被停用，請聯絡管理員'
}

function applyOAuthError(rawError: unknown) {
  const code = Array.isArray(rawError) ? rawError[0] : rawError
  if (typeof code === 'string' && code) {
    error.value = OAUTH_ERRORS[code] || OAUTH_ERRORS.google_auth_failed!
  }
}

onMounted(() => {
  applyOAuthError(route.query.error)
})

watch(() => route.query.error, (val) => {
  applyOAuthError(val)
})

function onTurnstileToken(token: string) {
  turnstileToken.value = token
}

function onTurnstileError() {
  turnstileToken.value = ''
}

function handleGoogleLogin() {
  googleLoading.value = true
  error.value = ''
  window.location.assign('/auth/google')
}

async function handleSubmit(event: SubmitEvent) {
  const fields = new FormData(event.currentTarget as HTMLFormElement)
  const email = String(fields.get('email') ?? '').trim()
  const password = String(fields.get('password') ?? '')
  if (!email || !password) {
    error.value = '請填寫郵箱和密碼'
    return
  }

  if (hasTurnstile && !turnstileToken.value) {
    error.value = '請先完成人機安全驗證'
    return
  }

  loading.value = true
  error.value = ''

  const result = await login(email, password, turnstileToken.value)

  if (!result.success) {
    error.value = result.error || '登錄失敗'
    turnstileRef.value?.reset()
    turnstileToken.value = ''
  }

  loading.value = false
}
</script>
