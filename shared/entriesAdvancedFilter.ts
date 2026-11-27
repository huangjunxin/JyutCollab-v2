/**
 * 詞條進階篩選公式解析、求值與安全正則編譯（前後端單一真源）
 */
import { ADVANCED_FILTER_FIELDS } from './entriesTableConstants'

export const ADVANCED_REGEX_MAX_PATTERN_LENGTH = 200
export const ADVANCED_REGEX_MAX_INPUT_LENGTH = 2000
export const ADVANCED_FORMULA_MAX_LENGTH = 1000
export const ADVANCED_FORMULA_MAX_PAREN_DEPTH = 32
export const ADVANCED_FORMULA_MAX_TOKENS = 500

export type AdvancedFilterFieldKey = (typeof ADVANCED_FILTER_FIELDS)[number]
export type RowFilterContext = Record<AdvancedFilterFieldKey, string>

export interface AdvancedFilterRegexConditionPayload {
  field: AdvancedFilterFieldKey | 'any'
  pattern: string
  flags: string
}

export type AdvancedFormulaErrorCode =
  | 'empty_formula'
  | 'unsupported_token'
  | 'unknown_field'
  | 'unknown_function'
  | 'wrong_argument_count'
  | 'non_boolean_result'
  | 'evaluation_error'
  | 'unexpected_end'

export type AdvancedRegexErrorCode =
  | 'empty_pattern'
  | 'pattern_too_long'
  | 'invalid_flags'
  | 'invalid_pattern'
  | 'unsafe_pattern'

export type FormulaFunctionName =
  | 'AND'
  | 'OR'
  | 'NOT'
  | 'LEN'
  | 'ISBLANK'
  | 'REGEXMATCH'
  | 'CONTAINS'
  | 'STARTSWITH'
  | 'ENDSWITH'

export type FormulaNode =
  | { type: 'literal'; value: string | number | boolean }
  | { type: 'field'; key: AdvancedFilterFieldKey }
  | { type: 'call'; name: FormulaFunctionName; args: FormulaNode[] }
  | { type: 'comparison'; operator: '=' | '<>' | '>' | '>=' | '<' | '<='; left: FormulaNode; right: FormulaNode }

export interface AdvancedFilterError {
  code: AdvancedRegexErrorCode | AdvancedFormulaErrorCode
  message: string
  detail?: string
}

export type RegexCompileResult = { ok: true; regex: RegExp } | { ok: false; error: AdvancedFilterError }
export type FormulaParseResult = { ok: true; ast: FormulaNode } | { ok: false; error: AdvancedFilterError }
type FormulaValue = string | number | boolean
export type FormulaEvaluationResult = { ok: true; value: boolean } | { ok: false; error: AdvancedFilterError }

type Token =
  | { type: 'identifier'; value: string }
  | { type: 'string'; value: string }
  | { type: 'number'; value: number }
  | { type: 'boolean'; value: boolean }
  | { type: 'operator'; value: '=' | '<>' | '>' | '>=' | '<' | '<=' }
  | { type: 'paren'; value: '(' | ')' }
  | { type: 'comma'; value: ',' }
  | { type: 'eof' }

const FORMULA_FUNCTIONS: Record<FormulaFunctionName, { min: number; max: number }> = {
  AND: { min: 1, max: Number.POSITIVE_INFINITY },
  OR: { min: 1, max: Number.POSITIVE_INFINITY },
  NOT: { min: 1, max: 1 },
  LEN: { min: 1, max: 1 },
  ISBLANK: { min: 1, max: 1 },
  REGEXMATCH: { min: 2, max: 3 },
  CONTAINS: { min: 2, max: 2 },
  STARTSWITH: { min: 2, max: 2 },
  ENDSWITH: { min: 2, max: 2 }
}

const FIELD_SET = new Set<string>(ADVANCED_FILTER_FIELDS)
const FUNCTION_SET = new Set<string>(Object.keys(FORMULA_FUNCTIONS))

export function getAdvancedFilterErrorMessage(
  code: AdvancedRegexErrorCode | AdvancedFormulaErrorCode,
  detail?: string
): string {
  const messages: Record<AdvancedRegexErrorCode | AdvancedFormulaErrorCode, string> = {
    empty_pattern: '請輸入正則表達式。',
    pattern_too_long: '正則表達式太長，請縮短後再試。',
    invalid_flags: '正則表達式旗標只支援 i、m、u。',
    invalid_pattern: '正則表達式格式無效，請檢查括號、斜線或轉義符號。',
    unsafe_pattern: '此正則表達式存在回溯風險，請簡化重複或分支條件。',
    empty_formula: '請輸入公式。',
    unsupported_token: '公式包含未支援的符號。',
    unknown_field: detail ? `未知欄位：${detail}。請使用下方列出的欄位名稱。` : '未知欄位。請使用下方列出的欄位名稱。',
    unknown_function: detail ? `未支援的函數：${detail}。` : '未支援的函數。',
    wrong_argument_count: detail ? `${detail} 的參數數量不正確。` : '函數的參數數量不正確。',
    non_boolean_result: '篩選公式必須回傳 TRUE 或 FALSE。',
    evaluation_error: '公式計算失敗，請檢查欄位和參數。',
    unexpected_end: '公式尚未完成，請檢查括號或參數。'
  }
  return messages[code]
}

function createAdvancedFilterError(
  code: AdvancedRegexErrorCode | AdvancedFormulaErrorCode,
  detail?: string
): AdvancedFilterError {
  return {
    code,
    message: getAdvancedFilterErrorMessage(code, detail),
    detail
  }
}

/**
 * 靜態檢測災難性回溯（ReDoS）風險：
 * - 禁止反向引用（\1..\9, \k<...>）
 * - 禁止重複量詞巢狀（如 (a+)+、(\d+)+、([a-z]+)+、(a{1,10})+、((a)+)+）
 * - 禁止含分支選擇或 lookaround 的重複群組（如 (a|a)+）
 * - 限制群組深度、量詞總數、過大量詞範圍及連續萬用字元重複
 */
export function isSafeRegexPattern(pattern: string): boolean {
  if (pattern.length > ADVANCED_REGEX_MAX_PATTERN_LENGTH) return false

  interface GroupFrame {
    hasQuantifier: boolean
    hasAlternation: boolean
    isLookaround: boolean
  }

  const stack: GroupFrame[] = [{ hasQuantifier: false, hasAlternation: false, isLookaround: false }]
  let inCharClass = false
  let totalQuantifiers = 0
  let consecutiveUnboundedWildcards = 0

  const readQuantifier = (startIdx: number): { endIdx: number; repeatsMultiple: boolean; unbounded: boolean } | null => {
    const ch = pattern[startIdx]
    if (ch === '+' || ch === '*') {
      let endIdx = startIdx + 1
      if (pattern[endIdx] === '?') endIdx++
      return { endIdx, repeatsMultiple: true, unbounded: true }
    }
    if (ch === '?') {
      let endIdx = startIdx + 1
      if (pattern[endIdx] === '?') endIdx++
      return { endIdx, repeatsMultiple: false, unbounded: false }
    }
    if (ch === '{') {
      const m = pattern.slice(startIdx).match(/^\{(\d+)(?:,(\d*))?\}\??/)
      if (!m) return null
      const min = Number(m[1])
      const maxStr = m[2]
      if (min > 100) return { endIdx: -1, repeatsMultiple: true, unbounded: true }
      if (maxStr === undefined) {
        return { endIdx: startIdx + m[0].length, repeatsMultiple: min > 1, unbounded: false }
      }
      if (maxStr === '') {
        return { endIdx: startIdx + m[0].length, repeatsMultiple: true, unbounded: true }
      }
      const max = Number(maxStr)
      if (max > 100 || max < min) return { endIdx: -1, repeatsMultiple: true, unbounded: true }
      return { endIdx: startIdx + m[0].length, repeatsMultiple: max > 1, unbounded: false }
    }
    return null
  }

  const consumeAtomQuantifier = (afterAtomIdx: number, isWildcard: boolean): number => {
    const q = readQuantifier(afterAtomIdx)
    if (!q) {
      consecutiveUnboundedWildcards = 0
      return afterAtomIdx
    }
    if (q.endIdx === -1) return -1
    totalQuantifiers++
    if (totalQuantifiers > 10) return -1
    if (q.repeatsMultiple) {
      stack[stack.length - 1]!.hasQuantifier = true
    }
    if (isWildcard && q.unbounded) {
      consecutiveUnboundedWildcards++
      if (consecutiveUnboundedWildcards > 1) return -1
    } else {
      consecutiveUnboundedWildcards = 0
    }
    return q.endIdx
  }

  let i = 0
  while (i < pattern.length) {
    const ch = pattern[i]!

    if (ch === '\\') {
      const next = pattern[i + 1]
      if (!next) return false
      if (inCharClass) {
        i += 2
        continue
      }
      if (/[1-9]/.test(next) || next === 'k') {
        return false
      }
      let atomEnd = i + 2
      if ((next === 'p' || next === 'P' || next === 'u') && pattern[atomEnd] === '{') {
        const closeBrace = pattern.indexOf('}', atomEnd + 1)
        if (closeBrace === -1) return false
        atomEnd = closeBrace + 1
      } else if (next === 'x') {
        atomEnd = Math.min(pattern.length, i + 4)
      } else if (next === 'u') {
        atomEnd = Math.min(pattern.length, i + 6)
      }
      const nextIdx = consumeAtomQuantifier(atomEnd, false)
      if (nextIdx === -1) return false
      i = nextIdx
      continue
    }

    if (inCharClass) {
      if (ch === ']') {
        inCharClass = false
        const nextIdx = consumeAtomQuantifier(i + 1, false)
        if (nextIdx === -1) return false
        i = nextIdx
        continue
      }
      i++
      continue
    }

    if (ch === '[') {
      inCharClass = true
      consecutiveUnboundedWildcards = 0
      i++
      continue
    }

    if (ch === '(') {
      if (stack.length > 8) return false
      const rest = pattern.slice(i + 1)
      let isLookaround = false
      let advance = 1
      if (rest.startsWith('?<=') || rest.startsWith('?<!')) {
        isLookaround = true
        advance = 4
      } else if (rest.startsWith('?=') || rest.startsWith('?!')) {
        isLookaround = true
        advance = 3
      } else if (rest.startsWith('?:')) {
        advance = 3
      } else if (rest.startsWith('?<')) {
        const closeAngle = rest.indexOf('>', 2)
        if (closeAngle === -1) return false
        advance = closeAngle + 2
      }
      stack.push({ hasQuantifier: false, hasAlternation: false, isLookaround })
      consecutiveUnboundedWildcards = 0
      i += advance
      continue
    }

    if (ch === ')') {
      if (stack.length <= 1) return false
      const closed = stack.pop()!
      const parent = stack[stack.length - 1]!
      const q = readQuantifier(i + 1)
      if (q) {
        if (q.endIdx === -1) return false
        totalQuantifiers++
        if (totalQuantifiers > 10) return false
        if (q.repeatsMultiple) {
          if (closed.hasQuantifier || closed.hasAlternation || closed.isLookaround) {
            return false
          }
          parent.hasQuantifier = true
        } else if (closed.hasQuantifier) {
          parent.hasQuantifier = true
        }
        i = q.endIdx
        continue
      }
      if (closed.hasQuantifier) parent.hasQuantifier = true
      i++
      continue
    }

    if (ch === '|') {
      stack[stack.length - 1]!.hasAlternation = true
      consecutiveUnboundedWildcards = 0
      i++
      continue
    }

    const nextIdx = consumeAtomQuantifier(i + 1, ch === '.')
    if (nextIdx === -1) return false
    i = nextIdx
  }

  return stack.length === 1 && !inCharClass
}

/**
 * 預檢公式括號深度與 Token 上限，防止深層括號遞迴造成堆疊溢位
 */
export function checkFormulaComplexity(formula: string): string | null {
  if (formula.length > ADVANCED_FORMULA_MAX_LENGTH) return '公式過長'
  let depth = 0
  let maxDepth = 0
  let tokenCount = 0
  let inString = false

  for (let i = 0; i < formula.length; i++) {
    const ch = formula[i]!
    if (inString) {
      if (ch === '\\' && i + 1 < formula.length) {
        i++
        continue
      }
      if (ch === '"') inString = false
      continue
    }

    if (ch === '"') {
      inString = true
      tokenCount++
      continue
    }
    if (ch === '(') {
      depth++
      if (depth > maxDepth) maxDepth = depth
      if (maxDepth > ADVANCED_FORMULA_MAX_PAREN_DEPTH) return '公式括號巢狀過深'
      tokenCount++
      continue
    }
    if (ch === ')') {
      depth--
      if (depth < 0) return '公式括號不匹配'
      tokenCount++
      continue
    }
    if (ch === ',' || ch === '=' || ch === '<' || ch === '>') {
      tokenCount++
    } else if (!/\s/.test(ch) && (i === 0 || /[\s(),=<>"]/.test(formula[i - 1] || ''))) {
      tokenCount++
    }
    if (tokenCount > ADVANCED_FORMULA_MAX_TOKENS) return '公式過於複雜'
  }

  if (inString || depth !== 0) return '公式語法未閉合'
  return null
}

export function compileAdvancedRegex(pattern: string, flags = 'i'): RegexCompileResult {
  const trimmed = String(pattern ?? '').trim()
  if (!trimmed) return { ok: false, error: createAdvancedFilterError('empty_pattern') }
  if (trimmed.length > ADVANCED_REGEX_MAX_PATTERN_LENGTH) return { ok: false, error: createAdvancedFilterError('pattern_too_long') }
  if (!/^[imu]*$/.test(flags) || new Set(flags).size !== flags.length) {
    return { ok: false, error: createAdvancedFilterError('invalid_flags') }
  }
  if (!isSafeRegexPattern(trimmed)) return { ok: false, error: createAdvancedFilterError('unsafe_pattern') }

  try {
    return { ok: true, regex: new RegExp(trimmed, flags) }
  } catch {
    return { ok: false, error: createAdvancedFilterError('invalid_pattern') }
  }
}

export function testAdvancedRegex(regex: RegExp, value: string): boolean {
  regex.lastIndex = 0
  return regex.test(String(value ?? '').slice(0, ADVANCED_REGEX_MAX_INPUT_LENGTH))
}

function tokenizeFormula(input: string): { ok: true; tokens: Token[] } | { ok: false; error: AdvancedFilterError } {
  const tokens: Token[] = []
  let index = 0

  while (index < input.length) {
    const char = input[index]!
    if (/\s/.test(char)) {
      index += 1
      continue
    }

    if (/[A-Za-z_]/.test(char)) {
      const start = index
      index += 1
      while (index < input.length && /[A-Za-z0-9_]/.test(input[index]!)) index += 1
      const value = input.slice(start, index)
      const upper = value.toUpperCase()
      if (upper === 'TRUE' || upper === 'FALSE') tokens.push({ type: 'boolean', value: upper === 'TRUE' })
      else tokens.push({ type: 'identifier', value })
      continue
    }

    if (/\d/.test(char)) {
      const start = index
      index += 1
      while (index < input.length && /\d/.test(input[index]!)) index += 1
      if (input[index] === '.' && /\d/.test(input[index + 1] || '')) {
        index += 1
        while (index < input.length && /\d/.test(input[index]!)) index += 1
      }
      tokens.push({ type: 'number', value: Number(input.slice(start, index)) })
      continue
    }

    if (char === '"') {
      index += 1
      let value = ''
      let closed = false
      while (index < input.length) {
        const current = input[index]!
        if (current === '"') {
          index += 1
          tokens.push({ type: 'string', value })
          closed = true
          break
        }
        if (current === '\\') {
          const next = input[index + 1]
          if (next === '"' || next === '\\') {
            value += next
            index += 2
            continue
          }
        }
        value += current
        index += 1
      }
      if (closed) continue
      return { ok: false, error: createAdvancedFilterError('unexpected_end') }
    }

    if (char === '(' || char === ')') {
      tokens.push({ type: 'paren', value: char })
      index += 1
      continue
    }

    if (char === ',') {
      tokens.push({ type: 'comma', value: char })
      index += 1
      continue
    }

    const twoCharOperator = input.slice(index, index + 2)
    if (twoCharOperator === '<>' || twoCharOperator === '>=' || twoCharOperator === '<=') {
      tokens.push({ type: 'operator', value: twoCharOperator })
      index += 2
      continue
    }

    if (char === '=' || char === '>' || char === '<') {
      tokens.push({ type: 'operator', value: char })
      index += 1
      continue
    }

    return { ok: false, error: createAdvancedFilterError('unsupported_token', char) }
  }

  tokens.push({ type: 'eof' })
  return { ok: true, tokens }
}

class FormulaParser {
  private index = 0

  constructor(private readonly tokens: Token[]) {}

  parse(): FormulaParseResult {
    const expression = this.parseExpression()
    if (!expression.ok) return expression
    if (this.current().type !== 'eof') return { ok: false, error: createAdvancedFilterError('unsupported_token') }
    return { ok: true, ast: expression.ast }
  }

  private parseExpression(): FormulaParseResult {
    const left = this.parsePrimary()
    if (!left.ok) return left
    const token = this.current()
    if (token.type !== 'operator') return left
    this.advance()
    const right = this.parsePrimary()
    if (!right.ok) return right
    return { ok: true, ast: { type: 'comparison', operator: token.value, left: left.ast, right: right.ast } }
  }

  private parsePrimary(): FormulaParseResult {
    const token = this.current()
    if (token.type === 'eof') return { ok: false, error: createAdvancedFilterError('unexpected_end') }
    if (token.type === 'string' || token.type === 'number' || token.type === 'boolean') {
      this.advance()
      return { ok: true, ast: { type: 'literal', value: token.value } }
    }
    if (token.type === 'identifier') return this.parseIdentifier(token.value)
    if (token.type === 'paren' && token.value === '(') {
      this.advance()
      const expression = this.parseExpression()
      if (!expression.ok) return expression
      if (!this.matchParen(')')) return { ok: false, error: createAdvancedFilterError('unexpected_end') }
      return expression
    }
    return { ok: false, error: createAdvancedFilterError('unsupported_token') }
  }

  private parseIdentifier(value: string): FormulaParseResult {
    this.advance()
    const upper = value.toUpperCase()
    const nextToken = this.current()
    if (nextToken.type === 'paren' && nextToken.value === '(') {
      if (!FUNCTION_SET.has(upper)) return { ok: false, error: createAdvancedFilterError('unknown_function', value) }
      this.advance()
      const args = this.parseArguments(upper as FormulaFunctionName)
      if (!args.ok) return args
      return { ok: true, ast: { type: 'call', name: upper as FormulaFunctionName, args: args.args } }
    }
    if (FIELD_SET.has(value)) return { ok: true, ast: { type: 'field', key: value as AdvancedFilterFieldKey } }
    return { ok: false, error: createAdvancedFilterError('unknown_field', value) }
  }

  private parseArguments(name: FormulaFunctionName): { ok: true; args: FormulaNode[] } | { ok: false; error: AdvancedFilterError } {
    const args: FormulaNode[] = []
    if (this.matchParen(')')) return this.validateArgumentCount(name, args)

    while (true) {
      const arg = this.parseExpression()
      if (!arg.ok) return arg
      args.push(arg.ast)
      if (this.matchParen(')')) return this.validateArgumentCount(name, args)
      if (!this.matchComma()) return { ok: false, error: createAdvancedFilterError('unexpected_end') }
    }
  }

  private validateArgumentCount(
    name: FormulaFunctionName,
    args: FormulaNode[]
  ): { ok: true; args: FormulaNode[] } | { ok: false; error: AdvancedFilterError } {
    const rule = FORMULA_FUNCTIONS[name]
    if (args.length < rule.min || args.length > rule.max) return { ok: false, error: createAdvancedFilterError('wrong_argument_count', name) }
    return { ok: true, args }
  }

  private current(): Token {
    return this.tokens[this.index] || { type: 'eof' }
  }

  private advance(): Token {
    const token = this.current()
    this.index += 1
    return token
  }

  private matchParen(value: '(' | ')'): boolean {
    const token = this.current()
    if (token.type !== 'paren' || token.value !== value) return false
    this.advance()
    return true
  }

  private matchComma(): boolean {
    const token = this.current()
    if (token.type !== 'comma') return false
    this.advance()
    return true
  }
}

export function parseAdvancedFormula(input: string): FormulaParseResult {
  const trimmed = String(input ?? '').trim()
  const normalized = trimmed.startsWith('=') ? trimmed.slice(1).trim() : trimmed
  if (!normalized) return { ok: false, error: createAdvancedFilterError('empty_formula') }

  const complexityErr = checkFormulaComplexity(normalized)
  if (complexityErr) return { ok: false, error: createAdvancedFilterError('evaluation_error', complexityErr) }

  const tokenized = tokenizeFormula(normalized)
  if (!tokenized.ok) return tokenized
  return new FormulaParser(tokenized.tokens).parse()
}

function evaluateNode(
  node: FormulaNode,
  context: RowFilterContext
): { ok: true; value: FormulaValue } | { ok: false; error: AdvancedFilterError } {
  switch (node.type) {
    case 'literal':
      return { ok: true, value: node.value }
    case 'field':
      return { ok: true, value: context[node.key] ?? '' }
    case 'comparison':
      return evaluateComparison(node, context)
    case 'call':
      return evaluateCall(node, context)
  }
}

function evaluateComparison(
  node: Extract<FormulaNode, { type: 'comparison' }>,
  context: RowFilterContext
): { ok: true; value: boolean } | { ok: false; error: AdvancedFilterError } {
  const left = evaluateNode(node.left, context)
  if (!left.ok) return left
  const right = evaluateNode(node.right, context)
  if (!right.ok) return right

  if (node.operator === '=') return { ok: true, value: String(left.value).toLowerCase() === String(right.value).toLowerCase() }
  if (node.operator === '<>') return { ok: true, value: String(left.value).toLowerCase() !== String(right.value).toLowerCase() }

  const leftNumber = Number(left.value)
  const rightNumber = Number(right.value)
  const useNumericComparison = Number.isFinite(leftNumber)
    && Number.isFinite(rightNumber)
    && String(left.value).trim() !== ''
    && String(right.value).trim() !== ''
  const leftComparable = useNumericComparison ? leftNumber : String(left.value).toLowerCase()
  const rightComparable = useNumericComparison ? rightNumber : String(right.value).toLowerCase()

  switch (node.operator) {
    case '>':
      return { ok: true, value: leftComparable > rightComparable }
    case '>=':
      return { ok: true, value: leftComparable >= rightComparable }
    case '<':
      return { ok: true, value: leftComparable < rightComparable }
    case '<=':
      return { ok: true, value: leftComparable <= rightComparable }
  }
}

function evaluateCall(
  node: Extract<FormulaNode, { type: 'call' }>,
  context: RowFilterContext
): { ok: true; value: FormulaValue } | { ok: false; error: AdvancedFilterError } {
  const args: FormulaValue[] = []
  for (const argNode of node.args) {
    const arg = evaluateNode(argNode, context)
    if (!arg.ok) return arg
    args.push(arg.value)
  }

  switch (node.name) {
    case 'AND':
      return evaluateBooleanArgs(args, values => values.every(Boolean))
    case 'OR':
      return evaluateBooleanArgs(args, values => values.some(Boolean))
    case 'NOT':
      return evaluateBooleanArgs(args, values => !values[0])
    case 'LEN':
      return { ok: true, value: String(args[0] ?? '').length }
    case 'ISBLANK':
      return { ok: true, value: isBlankFormulaValue(args[0]) }
    case 'REGEXMATCH': {
      const [value, pattern, flags] = args
      const compiled = compileAdvancedRegex(String(pattern), flags ? String(flags) : 'i')
      if (!compiled.ok) return compiled
      return { ok: true, value: testAdvancedRegex(compiled.regex, String(value ?? '')) }
    }
    case 'CONTAINS':
      return { ok: true, value: normalizeText(args[0]).includes(normalizeText(args[1])) }
    case 'STARTSWITH':
      return { ok: true, value: normalizeText(args[0]).startsWith(normalizeText(args[1])) }
    case 'ENDSWITH':
      return { ok: true, value: normalizeText(args[0]).endsWith(normalizeText(args[1])) }
  }
}

function evaluateBooleanArgs(
  args: FormulaValue[],
  evaluate: (values: boolean[]) => boolean
): { ok: true; value: boolean } | { ok: false; error: AdvancedFilterError } {
  if (!args.every(arg => typeof arg === 'boolean')) return { ok: false, error: createAdvancedFilterError('evaluation_error') }
  return { ok: true, value: evaluate(args as boolean[]) }
}

function normalizeText(value: FormulaValue | undefined): string {
  return String(value ?? '').toLowerCase()
}

function isBlankFormulaValue(value: FormulaValue | undefined): boolean {
  const normalized = String(value ?? '').trim()
  return normalized === '' || normalized === '-' || normalized === '選擇分類' || normalized === '__none__'
}

export function evaluateAdvancedFormulaAst(ast: FormulaNode, context: RowFilterContext): FormulaEvaluationResult {
  try {
    const result = evaluateNode(ast, context)
    if (!result.ok) return result
    if (typeof result.value !== 'boolean') return { ok: false, error: createAdvancedFilterError('non_boolean_result') }
    return { ok: true, value: result.value }
  } catch {
    return { ok: false, error: createAdvancedFilterError('evaluation_error') }
  }
}

export function evaluateAdvancedFormula(input: string, context: RowFilterContext): FormulaEvaluationResult {
  const parsed = parseAdvancedFormula(input)
  if (!parsed.ok) return parsed
  return evaluateAdvancedFormulaAst(parsed.ast, context)
}

export function buildSearchableRowText(context: RowFilterContext): string {
  return ADVANCED_FILTER_FIELDS.map(key => context[key] || '').join(' ')
}
