/** 設定ファイル（JSON・JSONC）の、必要な所だけを書き換える。コメントと書式は残す。 */
import { applyEdits, modify, parse, type JSONPath, type ParseError } from "jsonc-parser"

export interface Change {
  readonly mode: "enforce" | "observe"
  /** 基本設定を ask にする操作。 */
  readonly actions: readonly string[]
  readonly package?: string | undefined
}

const PLUGIN = /opencode-safety-plugin/i
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function read(text: string): Record<string, unknown> {
  const errors: ParseError[] = []
  const value: unknown = parse(text, errors, { allowTrailingComma: true })
  if (errors.length > 0 || !isRecord(value)) throw new Error("設定ファイルを読めません（JSON・JSONCの誤り）")
  return value
}

/** この設定ファイルに、プラグインの登録があるか。 */
export function hasPlugin(text: string): boolean {
  const { plugins } = read(text.replace(/^﻿/, ""))
  return Array.isArray(plugins) && plugins.some((entry) => isRecord(entry) && PLUGIN.test(String(entry.package)))
}

/** 切り替えたあとの本文を返す。想定外の形なら例外にして、何も書かせない。 */
export function changeSettings(original: string, change: Change): string {
  const bom = original.startsWith("﻿") ? "﻿" : ""
  let text = original.slice(bom.length)
  const indent = /\n([ \t]+)\S/.exec(text)?.[1] ?? "  "
  const formattingOptions = {
    insertSpaces: !indent.startsWith("\t"),
    tabSize: indent.startsWith("\t") ? 1 : indent.length,
    eol: text.includes("\r\n") ? "\r\n" : "\n",
  }
  const set = (path: JSONPath, value: unknown, extra: object = {}) => {
    text = applyEdits(text, modify(text, path, value, { formattingOptions, ...extra }))
  }

  const { plugins } = read(text)
  const found = Array.isArray(plugins)
    ? plugins.flatMap((entry, index) => (isRecord(entry) && PLUGIN.test(String(entry.package)) ? [index] : []))
    : []
  if (found.length !== 1)
    throw new Error(`プラグインの登録（package と options を持つ形）が1つではありません（${found.length}個）`)
  const at = found[0] as number
  set(["plugins", at, "options", "mode"], change.mode)
  if (change.package !== undefined) set(["plugins", at, "package"], change.package)

  const { permission, permissions } = read(text)
  if (permissions === undefined && isRecord(permission)) changeObject(permission)
  else if (permissions === undefined && permission === undefined) changeList([])
  else if (Array.isArray(permissions)) changeList(permissions)
  else throw new Error("権限設定の形を判別できません。手動で変更してください")

  /** 以前の形（操作名をキーにしたもの）。 */
  function changeObject(rules: Record<string, unknown>) {
    for (const action of [...change.actions].reverse()) {
      if (change.mode === "observe") {
        if (rules[action] === "ask") set(["permission", action], undefined)
      } else if (!(action in rules))
        // 利用者の細かい規則が後に来るよう、全体の規則の直後に置く。
        set(["permission", action], "ask", { getInsertionIndex: (names: string[]) => names.indexOf("*") + 1 })
    }
  }

  /** 今の形（規則の並び。後の一致が優先）。 */
  function changeList(rules: readonly unknown[]) {
    const same = (rule: unknown, action: string) =>
      isRecord(rule) && rule.action === action && rule.resource === "*" && rule.effect === "ask"
    if (change.mode === "observe") {
      for (let index = rules.length - 1; index >= 0; index--)
        if (change.actions.some((action) => same(rules[index], action))) set(["permissions", index], undefined)
      return
    }
    if (permissions === undefined) set(["permissions"], [])
    const start = rules.findLastIndex((rule) => isRecord(rule) && rule.action === "*" && rule.resource === "*") + 1
    for (const action of [...change.actions].reverse())
      if (!rules.slice(start).some((rule) => same(rule, action)))
        set(["permissions", start], { action, resource: "*", effect: "ask" }, { isArrayInsertion: true })
  }

  read(text)
  return bom + text
}
