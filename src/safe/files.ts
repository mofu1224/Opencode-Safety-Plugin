import { except, isOption, type Check } from "./checks.ts"

/** ファイルの中身を出すもの。隠しファイルまで広く読む書き方は通さない。 */
const CODE = String.raw`\.(?:tsx?|jsx?|[mc]?[jt]s|py|cs|rs|go|java|kt|c|cc|cpp|h|hpp|md|css|scss|html|vue|svelte|sh|psm?1|bat|cmd|lua|shader|hlsl|glsl|cginc|uxml|uss|asmdef|log|rb|php|swift|kts|gradle|proto|sql|scala|dart|exs?|jl|r|less|sass|astro|mdx|svg|csv|rst|tex|diff|patch)`
const BROAD = new RegExp(`[*?[](?!.*${CODE}$)`, "i")
/** ワイルドカードは、ソースコードなどの拡張子で絞ったものだけ。 */
export const isNarrow = (value: string): boolean => new RegExp(`\\*${CODE}$`, "i").test(value)
/** 変数に続く、広いワイルドカード。 */
const broadSuffix = (value: string) =>
  /[\\/][^\\/]*[*?][^\\/\s|]*$/.test(value) && !isNarrow(value.replace(/["')]+$/, ""))
export const reader: Check = (args) =>
  args.every(({ value, dynamic }) => (dynamic ? !broadSuffix(value) : !BROAD.test(value)))
/** 引用符の中は検索パターンなので、ワイルドカードとは見ない。 */
export const patternReader: Check = (args) =>
  args.every(({ value, quoted, dynamic }) => dynamic || quoted || !BROAD.test(value))
export const selectString: Check = (args) => {
  let name = ""
  let positional = 0
  for (const { value, quoted, dynamic } of args) {
    if (!quoted && !dynamic && /^-[a-z]/i.test(value)) {
      name = value.toLowerCase()
      continue
    }
    const isPath = /^-(p|pa|pat|path|l\w*)$/.test(name) || (!name.startsWith("-pat") && positional > 0 && !name)
    if (isPath && (dynamic ? broadSuffix(value) : BROAD.test(value))) return false
    positional++
    if (!/^-(path|pattern|literalpath|include|exclude)$/.test(name)) name = ""
  }
  return true
}
export const grep: Check = (args) =>
  patternReader(args) &&
  (!args.some(({ value }) => /^-[a-zA-Z]*[rR]|^--(dereference-)?rec/.test(value)) ||
    args.some(({ value }) => /^--include=\S*\.\w+$/.test(value)))

const FIND_OPTIONS = new Set(
  "-name -iname -path -ipath -wholename -type -maxdepth -mindepth -not -o -or -a -and -size -mtime -mmin -newer -print -print0 -empty -prune -regex -iregex -L -P -H -xdev -mount".split(
    " ",
  ),
)
export const find: Check = (args) =>
  args.every(({ value, glob }) => !glob && (!isOption(value) || FIND_OPTIONS.has(value)))
export const sed: Check = (args) =>
  args[0]?.value === "-n" &&
  /^(\d+(,(\+?\d+|\$))?p;?)+$|^\/[^\/]+\/(,(\/[^\/]+\/|\+\d+|\$))?p$/.test(args[1]?.value ?? "") &&
  args.slice(2).every(({ value, glob }) => !glob && !isOption(value))
export const rg = except(/^--(pre|hostname-bin|search-zip|hidden|no-ignore|unrestricted)|^-[a-zA-Z.]*[zu.]/)
export const jq: Check = (args) =>
  args.every(
    ({ value, glob }) =>
      !glob &&
      !/env|input|import|include|getpath\(\[?"env/i.test(value) &&
      !/^(-[a-zA-Z]*[fL]|--from-file|--rawfile|--slurpfile)/.test(value),
  )
