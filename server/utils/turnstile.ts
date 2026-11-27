/**
 * Verify a Cloudflare Turnstile token.
 * Fail-closed on verification or network errors in production.
 */
export async function verifyTurnstile(token: string, remoteIp?: string): Promise<boolean> {
  const config = useRuntimeConfig()
  const secretKey = config.turnstileSecretKey

  // 未設定 secret key 時僅在開發環境跳過驗證
  if (!secretKey) {
    const msg = '[Turnstile] NUXT_TURNSTILE_SECRET_KEY 未設定，跳過驗證'
    if (process.dev) {
      console.warn(msg)
    } else {
      console.error(msg)
    }
    return !!process.dev
  }

  if (!token) {
    return false
  }

  try {
    const params = new URLSearchParams({
      secret: secretKey,
      response: token
    })
    if (remoteIp && remoteIp !== 'unknown') {
      params.set('remoteip', remoteIp)
    }

    const result = await $fetch<{ success: boolean; 'error-codes'?: string[] }>(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      {
        method: 'POST',
        body: params,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        timeout: 5000
      }
    )

    if (!result.success) {
      console.warn('[Turnstile] 驗證失敗:', result['error-codes'])
    }

    return result.success === true
  } catch (err) {
    console.error('[Turnstile] siteverify 請求失敗:', err)
    return false
  }
}
