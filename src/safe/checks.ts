import type { Token } from "./parse.ts"

/** 引数を調べ、安全なら true を返す。 */
export type Check = (args: readonly Token[]) => boolean

export const texts = (args: readonly Token[]) => args.map((arg) => arg.value)
export const isOption = (value: string) => value.startsWith("-") && value !== "-"
export const any: Check = () => true
export const none: Check = (args) => args.length === 0
export const all =
  (pattern: RegExp): Check =>
  (args) =>
    args.every(({ value }) => pattern.test(value))
export const either =
  (...checks: Check[]): Check =>
  (args) =>
    checks.some((check) => check(args))
/** 最初の引数（サブコマンド）で決める。 */
export const sub =
  (table: Readonly<Record<string, Check>>): Check =>
  ([head, ...rest]) =>
    head !== undefined && Object.hasOwn(table, head.value) && (table[head.value] as Check)(rest)
/** 禁止のオプションを含まない。 */
export const except =
  (pattern: RegExp): Check =>
  (args) =>
    args.every(({ value, glob }) => !glob && !pattern.test(value))

/**
 * 短いオプションは使える文字、長いオプションは名前の完全一致で許可する。
 * GNUのコマンドは長いオプションの省略形を受け付けるため、一覧にない名前は通さない。
 */
export const options = (short: string, long: readonly string[] = [], limits: { positional?: number } = {}): Check => {
  const letters = new RegExp(`^-[${short}]*[0-9]*$`)
  return (args) => {
    let positional = 0
    for (const { value, glob } of args) {
      if (glob) return false
      if (value.startsWith("--")) {
        if (!long.includes(value.slice(2).split("=")[0] as string)) return false
      } else if (isOption(value)) {
        if (!letters.test(value)) return false
      } else positional++
    }
    return positional <= (limits.positional ?? Infinity)
  }
}

export const version: Check = (args) =>
  args.length === 1 && /^(--version|-v|-V|-version|version)$/.test(args[0]?.value ?? "")
/** 決まった語の並びだけ。 */
export const exact =
  (...lines: string[]): Check =>
  (args) =>
    lines.includes(texts(args).join(" "))
/** 大文字小文字を区別しない、決まった語だけ。 */
export const words = (pattern: string): Check => all(new RegExp(`^(?:${pattern})$`, "i"))
