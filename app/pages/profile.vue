<template>
  <div class="max-w-2xl mx-auto">
    <h1 class="text-2xl font-bold text-gray-900 dark:text-white mb-6">個人資料</h1>

    <!-- Loading -->
    <div v-if="loading" class="flex-1 min-h-72 flex flex-col items-center justify-center bg-white dark:bg-slate-800 border border-[var(--jc-border)] dark:border-[var(--jc-dark-border)] shadow-[var(--jc-shadow-hard)]">
      <div class="relative">
        <div class="w-12 h-12 border-4 border-gray-200 dark:border-gray-700 rounded-full"></div>
        <div class="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin absolute top-0 left-0"></div>
      </div>
      <p class="mt-4 text-gray-500 dark:text-gray-400">加載中...</p>
    </div>

    <!-- Content -->
    <template v-else-if="profile">
      <UCard class="shadow-sm border border-gray-200 dark:border-gray-700">
        <!-- 頭像與基本資訊（只讀） -->
        <div class="flex flex-col sm:flex-row gap-6 mb-8">
          <div class="flex-shrink-0">
            <UAvatar
              :alt="profile.username"
              :src="profile.avatarUrl || undefined"
              size="xl"
              class="bg-primary text-white font-sans font-bold antialiased ring-4 ring-gray-100 dark:ring-gray-800 [&_span]:font-sans [&_span]:font-bold [&_span]:text-white"
            />
          </div>
          <div class="flex-1 min-w-0">
            <p class="text-lg font-semibold text-gray-900 dark:text-white">
              {{ profile.displayName || profile.username }}
            </p>
            <p class="text-sm text-gray-500 dark:text-gray-400">@{{ profile.username }}</p>
            <p class="text-sm text-gray-600 dark:text-gray-300 mt-1 flex items-center gap-1">
              <UIcon name="i-heroicons-envelope" class="w-4 h-4 flex-shrink-0" />
              {{ profile.email }}
            </p>
            <p class="mt-2">
              <UBadge :color="roleBadgeColor[profile.role] ?? 'neutral'" variant="subtle" size="sm">
                {{ roleLabel }}
              </UBadge>
            </p>
          </div>
        </div>

        <!-- 已連結帳號 -->
        <div class="mb-8 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-4">
          <h3 class="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">已連結帳號</h3>
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-3">
              <div class="w-9 h-9 flex items-center justify-center border border-gray-200 dark:border-gray-700 bg-white dark:bg-slate-800 text-gray-700 dark:text-gray-200">
                <UIcon name="i-heroicons-globe-alt" class="w-5 h-5" />
              </div>
              <div>
                <p class="text-sm font-medium text-gray-900 dark:text-white">Google</p>
                <p class="text-xs text-gray-500 dark:text-gray-400">
                  {{ profile.hasGoogle ? '已連結' : '未連結' }}
                </p>
              </div>
            </div>
            <UButton
              v-if="profile.hasGoogle"
              variant="outline"
              color="error"
              size="sm"
              :loading="unlinkingGoogle"
              @click="openUnlinkConfirm"
            >
              解除連結
            </UButton>
            <UButton
              v-else
              variant="outline"
              size="sm"
              :loading="linkingGoogle"
              @click="handleLinkGoogle"
            >
              連結 Google 帳號
            </UButton>
          </div>
        </div>

        <!-- 統計（只讀） -->
        <div class="grid grid-cols-2 gap-4 mb-8">
          <div class="rounded-lg bg-gray-100 dark:bg-gray-800 p-4 text-center">
            <p class="text-2xl font-bold text-primary">{{ profile.contributionCount ?? 0 }}</p>
            <p class="text-xs text-gray-500 dark:text-gray-400">貢獻詞條</p>
          </div>
          <div class="rounded-lg bg-gray-100 dark:bg-gray-800 p-4 text-center">
            <p class="text-2xl font-bold text-primary">{{ profile.reviewCount ?? 0 }}</p>
            <p class="text-xs text-gray-500 dark:text-gray-400">審核詞條</p>
          </div>
        </div>

        <!-- 可編輯表單 -->
        <form @submit.prevent="handleSubmit" class="space-y-5">
          <h3 class="text-sm font-medium text-gray-700 dark:text-gray-300">編輯資料</h3>

          <div>
            <label for="profile-display-name" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">顯示名稱</label>
            <UInput
              id="profile-display-name"
              v-model="form.displayName"
              placeholder="可選，最多 100 個字符"
              maxlength="100"
              size="lg"
              icon="i-heroicons-identification"
              class="w-full"
            />
          </div>

          <div>
            <label for="profile-location" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">所在地</label>
            <UInput
              id="profile-location"
              v-model="form.location"
              placeholder="例如：香港、廣州（最多 100 個字符）"
              maxlength="100"
              size="lg"
              icon="i-heroicons-map-pin"
              class="w-full"
            />
          </div>

          <div>
            <span class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              可貢獻的方言
              <span class="text-gray-400 font-normal">（由管理員授權）</span>
            </span>
            <p v-if="profile.role === 'reviewer' || profile.role === 'admin'" class="text-xs text-gray-500 dark:text-gray-400 mb-2">
              您可審核所有方言；下列項目只顯示額外授權記錄
            </p>
            <div class="flex flex-wrap gap-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 px-3 py-2 min-h-11">
              <UBadge
                v-for="dialect in form.dialects"
                :key="dialect"
                color="neutral"
                variant="soft"
              >
                {{ dialectLabel(dialect) }}
              </UBadge>
              <span v-if="form.dialects.length === 0" class="text-sm text-gray-500 dark:text-gray-400">
                暫無方言權限
              </span>
            </div>
          </div>

          <div>
            <label for="profile-native-dialect" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">母語方言</label>
            <USelectMenu
              id="profile-native-dialect"
              v-model="formNativeDialectModel"
              :items="DIALECT_OPTIONS_OPTIONAL_FOR_COMBO"
              value-key="value"
              placeholder="不填"
              size="lg"
              class="w-full"
            />
          </div>

          <div>
            <label for="profile-avatar-url" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">頭像網址</label>
            <UInput
              id="profile-avatar-url"
              v-model="form.avatarUrl"
              placeholder="https://..."
              maxlength="500"
              size="lg"
              icon="i-heroicons-photo"
              class="w-full"
            />
            <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">僅支援 http:// 或 https:// 網址，留空即可清除頭像</p>
          </div>

          <div>
            <label for="profile-bio" class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">簡介</label>
            <UTextarea
              id="profile-bio"
              v-model="form.bio"
              placeholder="簡短介紹（可選，最多 500 個字符）"
              :rows="3"
              maxlength="500"
              class="w-full"
            />
          </div>

          <UAlert
            v-if="error"
            color="error"
            variant="subtle"
            icon="i-heroicons-exclamation-triangle"
            title="保存失敗"
            :description="error"
          />
          <UAlert
            v-if="success"
            color="success"
            variant="subtle"
            icon="i-heroicons-check-circle"
            title="已保存"
          />

          <UButton
            type="submit"
            color="primary"
            size="lg"
            :loading="saving"
          >
            保存
          </UButton>
        </form>
      </UCard>
    </template>

    <!-- Error state -->
    <UAlert
      v-else-if="loadError"
      color="error"
      variant="subtle"
      icon="i-heroicons-exclamation-triangle"
      title="無法載入個人資料"
      :description="loadError"
    />

    <!-- Unlink Google Confirmation Modal -->
    <UModal v-model:open="unlinkConfirmOpen">
      <template #content>
        <UCard class="jc-modal-card w-full max-w-md rounded-none [&>*]:rounded-none">
          <template #header>
            <div class="flex items-center gap-2">
              <UIcon name="i-heroicons-exclamation-triangle" class="w-5 h-5 text-error" />
              <h3 class="text-lg font-semibold">解除 Google 連結</h3>
            </div>
          </template>

          <p class="text-gray-600 dark:text-gray-400">
            確定要解除 Google 帳號連結嗎？解除後將無法使用 Google 登錄。
          </p>

          <template #footer>
            <div class="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <UButton color="neutral" variant="ghost" class="w-full rounded-none sm:w-auto [&>*]:rounded-none" @click="closeUnlinkConfirm">
                取消
              </UButton>
              <UButton
                color="error"
                :loading="unlinkingGoogle"
                class="w-full rounded-none sm:w-auto [&>*]:rounded-none"
                @click="confirmUnlinkGoogle"
              >
                確認解除
              </UButton>
            </div>
          </template>
        </UCard>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { useProfileUpdatedUser } from '~/composables/useAuth'
import type { AuthUser, DialectPermission } from '~/types/auth'
import {
  getDialectLabel,
  DIALECT_OPTIONS_OPTIONAL_FOR_COMBO,
  NATIVE_DIALECT_NONE,
  normalizeNativeDialect
} from '~/utils/dialects'

definePageMeta({
  middleware: ['auth'],
  layout: 'default'
})

interface Profile extends AuthUser {
  location?: string
  nativeDialect?: string
  bio?: string
  hasGoogle?: boolean
  dialectPermissions: DialectPermission[]
  contributionCount: number
  reviewCount: number
  createdAt?: string
  updatedAt?: string
}

const profile = ref<Profile | null>(null)
const loading = ref(true)
const loadError = ref('')
const saving = ref(false)
const linkingGoogle = ref(false)
const unlinkingGoogle = ref(false)
const unlinkConfirmOpen = ref(false)
const error = ref('')
const success = ref(false)

const { session, fetch: fetchSession } = useUserSession()
const toast = useToast()
const route = useRoute()
const router = useRouter()

const form = reactive({
  displayName: '',
  location: '',
  dialects: [] as string[],
  nativeDialect: '',
  avatarUrl: '',
  bio: ''
})

const formNativeDialectModel = computed({
  get: () => (form.nativeDialect === '' ? NATIVE_DIALECT_NONE : form.nativeDialect),
  set: (v: string | { value: string; label: string } | undefined) => {
    const val = (typeof v === 'object' && v && 'value' in v) ? v.value : (v ?? NATIVE_DIALECT_NONE)
    form.nativeDialect = val === NATIVE_DIALECT_NONE ? '' : val
  }
})

const roleLabels: Record<string, string> = {
  contributor: '貢獻者',
  reviewer: '審核員',
  admin: '管理員'
}

const roleBadgeColor: Record<string, 'primary' | 'neutral' | 'error'> = {
  contributor: 'neutral',
  reviewer: 'primary',
  admin: 'error'
}

const roleLabel = computed(() =>
  profile.value ? roleLabels[profile.value.role] ?? profile.value.role : ''
)

function dialectLabel(name: string) {
  return getDialectLabel(name)
}

function openUnlinkConfirm() {
  unlinkConfirmOpen.value = true
}

function closeUnlinkConfirm() {
  unlinkConfirmOpen.value = false
}

function isValidAvatarUrl(value: string): boolean {
  if (!value) return true
  if (value.length > 500) return false
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

async function loadProfile() {
  const hasGoogleQuery = route.query.google_linked === '1' || Boolean(route.query.google_link_error)
  if (route.query.google_linked === '1') {
    toast.add({ title: '已連結 Google 帳號', description: '之後可以使用 Google 登錄', color: 'success', icon: 'i-heroicons-check-circle' })
    await fetchSession()
  }
  if (route.query.google_link_error) {
    toast.add({ title: '連結失敗', description: String(route.query.google_link_error), color: 'error', icon: 'i-heroicons-exclamation-triangle' })
  }
  if (hasGoogleQuery) {
    router.replace({ path: '/profile', query: {} })
  }

  loading.value = true
  loadError.value = ''
  try {
    const res = await $fetch<{ success: boolean; data: Profile }>('/api/auth/me')
    if (res.success && res.data) {
      profile.value = res.data
      form.displayName = res.data.displayName ?? ''
      form.location = res.data.location ?? ''
      form.dialects = [...new Set((res.data.dialectPermissions ?? []).map(p => p.dialectName))]
      form.nativeDialect = normalizeNativeDialect(res.data.nativeDialect)
      form.avatarUrl = res.data.avatarUrl ?? ''
      form.bio = res.data.bio ?? ''
    }
  } catch (e: any) {
    loadError.value = e.data?.message ?? e.message ?? '請先登錄'
  } finally {
    loading.value = false
  }
}

async function handleLinkGoogle() {
  linkingGoogle.value = true
  try {
    await $fetch('/api/auth/me/link-google-intent', { method: 'POST' })
    window.location.assign('/auth/google')
  } catch (e: any) {
    linkingGoogle.value = false
    toast.add({
      title: '無法開始連結 Google',
      description: e?.data?.message ?? e?.message ?? '請稍後重試',
      color: 'error',
      icon: 'i-heroicons-exclamation-triangle'
    })
  }
}

async function confirmUnlinkGoogle() {
  unlinkConfirmOpen.value = false
  unlinkingGoogle.value = true
  try {
    const res = await $fetch<{ success: boolean; error?: string }>('/api/auth/me/unlink-google', {
      method: 'POST'
    })
    if (res.success) {
      if (profile.value) profile.value.hasGoogle = false
      toast.add({ title: '已解除 Google 連結', color: 'success', icon: 'i-heroicons-check-circle' })
    } else if (res.error) {
      toast.add({ title: '解除連結失敗', description: res.error, color: 'error', icon: 'i-heroicons-exclamation-triangle' })
    }
  } catch (e: any) {
    toast.add({ title: '解除連結失敗', description: e.data?.error ?? e.message ?? '請稍後重試', color: 'error', icon: 'i-heroicons-exclamation-triangle' })
  } finally {
    unlinkingGoogle.value = false
  }
}

async function handleSubmit() {
  error.value = ''
  success.value = false

  const trimmedAvatarUrl = form.avatarUrl.trim()
  if (!isValidAvatarUrl(trimmedAvatarUrl)) {
    error.value = '頭像網址須為有效的 http:// 或 https:// 連結（最多 500 個字符）'
    return
  }

  saving.value = true
  try {
    const body = {
      displayName: form.displayName.trim(),
      location: form.location.trim(),
      nativeDialect: form.nativeDialect,
      avatarUrl: trimmedAvatarUrl,
      bio: form.bio.trim()
    }
    const res = await $fetch<{ success: boolean; data?: Profile; error?: string }>('/api/auth/me', {
      method: 'PATCH',
      body
    })
    if (res.success && res.data) {
      profile.value = res.data
      form.displayName = res.data.displayName ?? ''
      form.location = res.data.location ?? ''
      form.nativeDialect = normalizeNativeDialect(res.data.nativeDialect)
      form.avatarUrl = res.data.avatarUrl ?? ''
      form.bio = res.data.bio ?? ''
      success.value = true

      const updatedUser = res.data
      if (session.value) {
        session.value = {
          ...session.value,
          user: {
            id: updatedUser.id,
            email: updatedUser.email,
            username: updatedUser.username,
            displayName: updatedUser.displayName,
            avatarUrl: updatedUser.avatarUrl,
            role: updatedUser.role,
            dialectPermissions: updatedUser.dialectPermissions ?? []
          }
        }
      }
      const profileUpdatedUser = useProfileUpdatedUser()
      profileUpdatedUser.value = { id: updatedUser.id, dialectPermissions: updatedUser.dialectPermissions ?? [] }
    } else if (res.success === false && (res as any).error) {
      error.value = (res as any).error
    }
  } catch (e: any) {
    error.value = e.data?.error ?? e.data?.message ?? e.message ?? '保存失敗'
  } finally {
    saving.value = false
  }
}

onMounted(loadProfile)
</script>
