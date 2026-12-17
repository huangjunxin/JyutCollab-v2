export type Logic = 'and' | 'or'
export const operators = { contains: '包含', regex: '正則匹配', normal: '有值', null: '未填', absent: '無此詞 (_)' }
export type FilterCondition = {
  ids: string[]
  state: keyof typeof operators
  text?: string
  all?: boolean
}
export type FilterGroup = { logic: Logic; rules: ColumnFilterRule[] }
export type ColumnFilterRule = (FilterCondition | FilterGroup) & { not?: boolean }

export function condition(id?: string): FilterCondition {
  return { ids: id ? [id] : [], state: 'contains', text: '', all: false }
}

export function filterLabel(rule: ColumnFilterRule, name: (id: string) => string): string {
  const label = 'rules' in rule
    ? '(' + rule.rules.map(child => filterLabel(child, name)).join(rule.logic === 'and' ? ' 且 ' : ' 或 ') + ')'
    : rule.ids.map(name).join(rule.all ? ' 和 ' : ' 或 ') + ' ' + operators[rule.state] +
      (rule.state === 'contains' || rule.state === 'regex' ? '「' + rule.text + '」' : '')
  return rule.not ? '非 ' + label : label
}

export function filterError(rules: ColumnFilterRule[]) {
  const ids = new Set<string>()
  let count = 0
  function check(list: ColumnFilterRule[], depth: number): string {
    if (depth > 5) return '條件組最多嵌套 5 層'
    for (const rule of list) {
      if (++count > 32) return '條件及分組合計最多 32 項'
      if ('rules' in rule) {
        if (!rule.rules.length) return '請添加條件或刪除空組'
        const error = check(rule.rules, depth + 1)
        if (error) return error
      } else {
        if (!rule.ids.length) return '請選擇要篩選的列'
        rule.ids.forEach(id => ids.add(id))
        if (ids.size > 32) return '最多可同時篩選 32 列'
        if ((rule.state === 'regex' || rule.state === 'contains') && !rule.text) return '請輸入搜索內容'
      }
    }
    return ''
  }
  return check(rules, 1)
}

export function parseColumnRules(json: string): ColumnFilterRule[] {
  function parse(input: any, depth: number): ColumnFilterRule[] {
    if (!Array.isArray(input) || depth > 5) throw Error('列條件格式錯誤')
    return input.map(r => {
      const not = r.not === true || undefined
      if (Array.isArray(r.rules) && (r.logic === 'and' || r.logic === 'or')) {
        return { logic: r.logic, rules: parse(r.rules, depth + 1), not }
      }
      const ids = r.ids ?? [r.columnId]
      const state = r.state === 'cleared' ? 'null' : r.state
      if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string' && id && id.length <= 128) ||
          !Object.hasOwn(operators, state) || (r.text != null && (typeof r.text !== 'string' || r.text.length > 100))) {
        throw Error('列條件格式錯誤')
      }
      return { ids: [...new Set<string>(ids)], state, text: r.text, all: r.all === true, not }
    })
  }
  const rules = parse(JSON.parse(json), 1)
  const error = filterError(rules)
  if (error) throw Error(error)
  return rules
}
