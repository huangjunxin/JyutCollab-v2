import type { Register } from '../../shared/types/entries'

export type SuggestionType = 'theme_classification' | 'definition' | 'example' | 'polish' | 'register'
export type UserAction = 'accepted' | 'rejected' | 'modified' | 'pending' | 'ignored'

export interface CategorizationSuggestion {
  themeId: number
  explanation: string
  confidence: number
}

export interface MultiCategorizationResult {
  suggestions: CategorizationSuggestion[]
}

export interface DefinitionResult {
  definition: string
  usageNotes: string
  formalityLevel?: FormalityLevel
  frequency?: Frequency
}

export interface ExampleResult {
  sentence: string
  explanation: string
  scenario: string
}

export interface RegisterSuggestionResult {
  register: Register
  explanation: string
  confidence: number
}

export interface PolishResult {
  polished: string
  changes: string[]
}

// 保留舊類型兼容
export type FormalityLevel = 'formal' | 'neutral' | 'informal' | 'slang' | 'vulgar'
export type Frequency = 'common' | 'uncommon' | 'rare' | 'obsolete'
