import {
  ADVANCED_REGEX_MAX_PATTERN_LENGTH,
  ADVANCED_REGEX_MAX_INPUT_LENGTH,
  ADVANCED_FORMULA_MAX_LENGTH,
  ADVANCED_FORMULA_MAX_PAREN_DEPTH,
  ADVANCED_FORMULA_MAX_TOKENS,
  getAdvancedFilterErrorMessage,
  isSafeRegexPattern,
  checkFormulaComplexity,
  testAdvancedRegex,
  buildSearchableRowText,
  type AdvancedFilterFieldKey,
  type RowFilterContext,
  type AdvancedFilterRegexConditionPayload,
  type AdvancedFormulaErrorCode,
  type AdvancedRegexErrorCode,
  type FormulaFunctionName,
  type FormulaNode,
  type AdvancedFilterError,
  type RegexCompileResult,
  type FormulaParseResult,
  type FormulaEvaluationResult
} from '~shared/entriesAdvancedFilter'
import { ADVANCED_FILTER_FIELDS } from '~shared/entriesTableConstants'

export {
  ADVANCED_REGEX_MAX_PATTERN_LENGTH,
  ADVANCED_REGEX_MAX_INPUT_LENGTH,
  ADVANCED_FORMULA_MAX_LENGTH,
  ADVANCED_FORMULA_MAX_PAREN_DEPTH,
  ADVANCED_FORMULA_MAX_TOKENS,
  getAdvancedFilterErrorMessage,
  isSafeRegexPattern,
  checkFormulaComplexity,
  testAdvancedRegex,
  buildSearchableRowText
}

export type {
  AdvancedFilterFieldKey,
  RowFilterContext,
  AdvancedFilterRegexConditionPayload,
  AdvancedFormulaErrorCode,
  AdvancedRegexErrorCode,
  FormulaFunctionName,
  FormulaNode,
  AdvancedFilterError,
  RegexCompileResult,
  FormulaParseResult,
  FormulaEvaluationResult
}

type FormulaValue = string | number | boolean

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

const REGEXMATCH_CACHE_LIMIT = 128
const regexMatchCache = new Map<string, RegexCompileResult>()

function createAdvancedFilterError(code: AdvancedRegexErrorCode | AdvancedFormulaErrorCode, detail?: string): AdvancedFilterError {
  return {
    code,
    message: getAdvancedFilterErrorMessage(code, detail),
    detail
  }
}

export function compileAdvancedRegex(pattern: string, flags = 'i'): RegexCompileResult {
  const trimmed = String(pattern ?? '').trim()
  if (!trimmed) return { ok: false, error: createAdvancedFilterError('empty_pattern') }
  if (trimmed.length > ADVANCED_REGEX_MAX_PATTERN_LENGTH) return { ok: false, error: createAdvancedFilterError('pattern_too_long') }
  if (!/^[imu]*$/.test(flags) || new Set(flags).size !== flags.length) return { ok: false, error: createAdvancedFilterError('invalid_flags') }

  // 先驗證語法，確保無效括號/轉義回報 invalid_pattern 而非 unsafe_pattern
  let regex: RegExp
  try {
    regex = new RegExp(trimmed, flags)
  } catch {
    return { ok: false, error: createAdvancedFilterError('invalid_pattern') }
  }

  if (!isSafeRegexPattern(trimmed)) return { ok: false, error: createAdvancedFilterError('unsafe_pattern') }
  return { ok: true, regex }
}

function getCachedRegexMatch(pattern: string, flags: string): RegexCompileResult {
  const key = `${pattern}\0${flags}`
  const cached = regexMatchCache.get(key)
  if (cached) return cached
  const result = compileAdvancedRegex(pattern, flags)
  if (regexMatchCache.size >= REGEXMATCH_CACHE_LIMIT) {
    const oldestKey = regexMatchCache.keys().next().value
    if (oldestKey !== undefined) regexMatchCache.delete(oldestKey)
  }
  regexMatchCache.set(key, result)
  return result
}

function tokenizeFormula(input: string): { ok: true; tokens: Token[] } | { ok: false; error: AdvancedFilterError } {
  if (input.length > ADVANCED_FORMULA_MAX_LENGTH) {
    return { ok: false, error: createAdvancedFilterError('evaluation_error') }
  }

  const tokens: Token[] = []
  let index = 0
  let parenDepth = 0

  while (index < input.length) {
    const char = input[index]!
    if (/\s/.test(char)) {
      index += 1
      continue
    }

    if (tokens.length >= ADVANCED_FORMULA_MAX_TOKENS) {
      return { ok: false, error: createAdvancedFilterError('evaluation_error') }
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
      if (!closed) {
        return { ok: false, error: createAdvancedFilterError('unexpected_end') }
      }
      tokens.push({ type: 'string', value })
      continue
    }

    if (char === '(' || char === ')') {
      if (char === '(') {
        parenDepth += 1
        if (parenDepth > ADVANCED_FORMULA_MAX_PAREN_DEPTH) {
          return { ok: false, error: createAdvancedFilterError('evaluation_error') }
        }
      } else {
        parenDepth -= 1
        if (parenDepth < 0) {
          return { ok: false, error: createAdvancedFilterError('unsupported_token', char) }
        }
      }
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

  if (parenDepth !== 0) {
    return { ok: false, error: createAdvancedFilterError('unexpected_end') }
  }

  tokens.push({ type: 'eof' })
  return { ok: true, tokens }
}

class FormulaParser {
  private index = 0

  constructor(private readonly tokens: Token[]) {}

  parse(): FormulaParseResult {
    const expression = this.parseExpression(0)
    if (!expression.ok) return expression
    if (this.current().type !== 'eof') return { ok: false, error: createAdvancedFilterError('unsupported_token') }
    return { ok: true, ast: expression.ast }
  }

  private parseExpression(depth: number): FormulaParseResult {
    if (depth > ADVANCED_FORMULA_MAX_PAREN_DEPTH) {
      return { ok: false, error: createAdvancedFilterError('evaluation_error') }
    }
    const left = this.parsePrimary(depth)
    if (!left.ok) return left
    const token = this.current()
    if (token.type !== 'operator') return left
    this.advance()
    const right = this.parsePrimary(depth)
    if (!right.ok) return right
    return { ok: true, ast: { type: 'comparison', operator: token.value, left: left.ast, right: right.ast } }
  }

  private parsePrimary(depth: number): FormulaParseResult {
    if (depth > ADVANCED_FORMULA_MAX_PAREN_DEPTH) {
      return { ok: false, error: createAdvancedFilterError('evaluation_error') }
    }
    const token = this.current()
    if (token.type === 'eof') return { ok: false, error: createAdvancedFilterError('unexpected_end') }
    if (token.type === 'string' || token.type === 'number' || token.type === 'boolean') {
      this.advance()
      return { ok: true, ast: { type: 'literal', value: token.value } }
    }
    if (token.type === 'identifier') return this.parseIdentifier(token.value, depth)
    if (token.type === 'paren' && token.value === '(') {
      this.advance()
      const expression = this.parseExpression(depth + 1)
      if (!expression.ok) return expression
      if (!this.matchParen(')')) return { ok: false, error: createAdvancedFilterError('unexpected_end') }
      return expression
    }
    return { ok: false, error: createAdvancedFilterError('unsupported_token') }
  }

  private parseIdentifier(value: string, depth: number): FormulaParseResult {
    this.advance()
    const upper = value.toUpperCase()
    const nextToken = this.current()
    if (nextToken.type === 'paren' && nextToken.value === '(') {
      if (!FUNCTION_SET.has(upper)) return { ok: false, error: createAdvancedFilterError('unknown_function', value) }
      this.advance()
      const args = this.parseArguments(upper as FormulaFunctionName, depth + 1)
      if (!args.ok) return args
      return { ok: true, ast: { type: 'call', name: upper as FormulaFunctionName, args: args.args } }
    }
    if (FIELD_SET.has(value)) return { ok: true, ast: { type: 'field', key: value as AdvancedFilterFieldKey } }
    return { ok: false, error: createAdvancedFilterError('unknown_field', value) }
  }

  private parseArguments(name: FormulaFunctionName, depth: number): { ok: true; args: FormulaNode[] } | { ok: false; error: AdvancedFilterError } {
    if (depth > ADVANCED_FORMULA_MAX_PAREN_DEPTH) {
      return { ok: false, error: createAdvancedFilterError('evaluation_error') }
    }
    const args: FormulaNode[] = []
    if (this.matchParen(')')) return this.validateArgumentCount(name, args)

    while (true) {
      const arg = this.parseExpression(depth)
      if (!arg.ok) return arg
      args.push(arg.ast)
      if (this.matchParen(')')) return this.validateArgumentCount(name, args)
      if (!this.matchComma()) return { ok: false, error: createAdvancedFilterError('unexpected_end') }
    }
  }

  private validateArgumentCount(name: FormulaFunctionName, args: FormulaNode[]): { ok: true; args: FormulaNode[] } | { ok: false; error: AdvancedFilterError } {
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

  const tokenized = tokenizeFormula(normalized)
  if (!tokenized.ok) return tokenized
  return new FormulaParser(tokenized.tokens).parse()
}

function evaluateNode(node: FormulaNode, context: RowFilterContext): { ok: true; value: FormulaValue } | { ok: false; error: AdvancedFilterError } {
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

function toFiniteNonBooleanNumber(value: FormulaValue): number | null {
  if (typeof value === 'boolean') return null
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

function evaluateComparison(node: Extract<FormulaNode, { type: 'comparison' }>, context: RowFilterContext): { ok: true; value: boolean } | { ok: false; error: AdvancedFilterError } {
  const left = evaluateNode(node.left, context)
  if (!left.ok) return left
  const right = evaluateNode(node.right, context)
  if (!right.ok) return right

  const leftNumber = toFiniteNonBooleanNumber(left.value)
  const rightNumber = toFiniteNonBooleanNumber(right.value)
  const useNumericComparison = leftNumber !== null && rightNumber !== null
  const leftComparable = useNumericComparison ? leftNumber : String(left.value).toLowerCase()
  const rightComparable = useNumericComparison ? rightNumber : String(right.value).toLowerCase()

  switch (node.operator) {
    case '=':
      return { ok: true, value: leftComparable === rightComparable }
    case '<>':
      return { ok: true, value: leftComparable !== rightComparable }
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

function evaluateCall(node: Extract<FormulaNode, { type: 'call' }>, context: RowFilterContext): { ok: true; value: FormulaValue } | { ok: false; error: AdvancedFilterError } {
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
      const normalizedFlags = flags !== undefined ? String(flags) : 'i'
      const compiled = getCachedRegexMatch(String(pattern ?? ''), normalizedFlags)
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

function evaluateBooleanArgs(args: FormulaValue[], evaluate: (values: boolean[]) => boolean): { ok: true; value: boolean } | { ok: false; error: AdvancedFilterError } {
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
