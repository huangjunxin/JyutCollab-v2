// https://nuxt.com/docs/api/configuration/nuxt-config
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

// 泛粵導入產物根目錄：相對路徑相對倉庫根（本文件所在目錄）解析；報告 API 讀取限制在此目錄之內
const faanjyutArtifactsRoot = process.env.NUXT_FAANJYUT_ARTIFACTS_ROOT
  ? resolve(__dirname, process.env.NUXT_FAANJYUT_ARTIFACTS_ROOT)
  : join(__dirname, '.artifacts/faanjyut')

const isProduction = process.env.NODE_ENV === 'production'

const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://challenges.cloudflare.com https://res.cloudinary.com",
  "frame-src https://challenges.cloudflare.com",
  "worker-src 'self' blob:"
].join('; ')

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: !isProduction },

  ignore: [
    '.claude/**',
    '.planning/**',
    '.output/**'
  ],

  alias: {
    '~shared': join(__dirname, 'shared')
  },

  // Dev server configuration - 前端端口
  devServer: {
    port: 3100
  },

  modules: [
    '@nuxt/ui',
    '@pinia/nuxt',
    'nuxt-auth-utils',
    '@nuxt/content'
  ],

  // Global CSS (Nuxt UI + Tailwind)
  css: [
    '~/assets/css/main.css'
  ],

  runtimeConfig: {
    // Server-side only
    mongodbUri: process.env.NUXT_MONGODB_URI || process.env.MONGODB_URI || '',
    // AI 供應商：deepseek（預設）| openrouter | openai | custom；未設定時由 resolveAiConfig 判斷（只有 OPENROUTER_API_KEY 則沿用 openrouter）
    aiProvider: process.env.AI_PROVIDER || '',
    aiBaseUrl: process.env.AI_BASE_URL || '',
    aiApiKey: process.env.AI_API_KEY || '',
    aiModel: process.env.AI_MODEL || '',
    deepseekApiKey: process.env.DEEPSEEK_API_KEY || '',
    openrouterApiKey: process.env.NUXT_OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY || '',
    openrouterModel: process.env.NUXT_OPENROUTER_MODEL || process.env.OPENROUTER_MODEL || '',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    session: {
      name: 'nuxt-session',
      password: process.env.NUXT_SESSION_PASSWORD || '',
      maxAge: 60 * 60 * 24 * 7,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: isProduction
      }
    },
    // 泛粵導入報告產物根目錄（絕對路徑；可用 NUXT_FAANJYUT_ARTIFACTS_ROOT 覆蓋）
    faanjyutArtifactsRoot,
    // 泛粵寫接口開關（FaanjyutV1Design.md §9；P3 恒 false，P4 寫接口啟用）
    faanjyutWriteEnabled: process.env.NUXT_FAANJYUT_WRITE_ENABLED === 'true',
    cloudinaryCloudName: process.env.NUXT_CLOUDINARY_CLOUD_NAME || '',
    cloudinaryApiKey: process.env.NUXT_CLOUDINARY_API_KEY || '',
    cloudinaryApiSecret: process.env.NUXT_CLOUDINARY_API_SECRET || '',

    // Cloudflare Turnstile（防止機器人攻擊）
    turnstileSecretKey: process.env.NUXT_TURNSTILE_SECRET_KEY || '',

    // Public (e.g. for building image URLs with transforms)
    public: {
      cloudinaryCloudName: process.env.NUXT_CLOUDINARY_CLOUD_NAME || '',
      siteUrl: process.env.NUXT_PUBLIC_SITE_URL || 'http://localhost:3100',
      siteName: process.env.NUXT_PUBLIC_SITE_NAME || 'JyutCollab v2',
      turnstileSiteKey: process.env.NUXT_PUBLIC_TURNSTILE_SITE_KEY || ''
    }
  },

  vite: {
    server: {
      watch: {
        ignored: [
          '**/.claude/**',
          '**/.planning/**',
          '**/.output/**',
          '**/node_modules/**'
        ]
      }
    }
  },

  // Nitro configuration
  nitro: {
    experimental: { tasks: true },
    scheduledTasks: { '*/15 * * * *': ['sense-images:cleanup'] },
    routeRules: {
      '/**': {
        headers: {
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'Referrer-Policy': 'strict-origin-when-cross-origin',
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
          ...(isProduction ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
          'Content-Security-Policy': contentSecurityPolicy
        }
      }
    },
    prerender: {
      routes: [
        '/docs',
        '/docs/quick-start',
        '/docs/account-and-permissions',
        '/docs/home-navigation',
        '/docs/entries-table',
        '/docs/entry-fields',
        '/docs/workflows',
        '/docs/ai-assistance',
        '/docs/dialect-and-lexeme',
        '/docs/review-workflow',
        '/docs/history-and-revert',
        '/docs/views-filters-and-labels',
        '/docs/images-senses-and-examples',
        '/docs/keyboard-shortcuts',
        '/docs/faq'
      ]
    },
    // 開發模式下 API 服務端口配置
    devStorage: {
      storage: {
        driver: 'memory'
      }
    },
    watchOptions: {
      ignored: [
        '**/.claude/**',
        '**/.planning/**',
        '**/.output/**',
        '**/node_modules/**'
      ]
    }
  },

  // Enable TypeScript strict mode
  typescript: {
    strict: true
  },

  // App configuration
  app: {
    head: {
      htmlAttrs: {
        lang: 'zh-HK'
      },
      title: 'JyutCollab v2',
      meta: [
        { name: 'description', content: '粵方言詞語編纂協作平台' }
      ],
      link: [
        { rel: 'stylesheet', href: '/fonts/jyutcollab-headword-rare.css' }
      ]
    }
  },

  // Pinia configuration
  pinia: {
    storesDirs: ['./app/stores/**']
  }
})
