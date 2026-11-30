/**
 * シェルのコマンドを、意味を確実に決められる範囲だけ解析する。
 * 少しでも解釈が分かれる書き方は undefined を返し、モデルの審査に回す。
 */
export type Dialect = "powershell" | "posix"

export interface Token {
  /** 引用符を外した値。 */
  readonly value: string
  /** 引用符の外に、先頭のワイルドカードがある（ファイル名がオプションに化けうる）。 */
  readonly glob: boolean
  readonly quoted: boolean
  /** PowerShellの変数を含む。 */
  readonly variable: boolean
}

export interface Command {
  readonly tokens: readonly Token[]
  /** 直前のコマンドの出力を受け取る。 */
  readonly piped: boolean
  /** 代入先の変数名。 */
  readonly assign?: string
}

// PowerShellが引用符・ダッシュ・空白とみなす文字と、制御文字。
const CONFUSING_RANGES: readonly (readonly [number, number])[] = [
  [0x00, 0x08],
  [0x0b, 0x1f],
  [0x7f, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200f],
  [0x2012, 0x2015],
  [0x2018, 0x201f],
  [0x2028, 0x202f],
  [0x205f, 0x2060],
  [0x3000, 0x3000],
  [0xfeff, 0xfeff],
]
const isConfusing = (text: string) =>
  [...text].some((char) => {
    const code = char.codePointAt(0) as number
    return CONFUSING_RANGES.some(([from, to]) => code >= from && code <= to)
  })

// 出力を捨てるか、標準エラーを合流させるだけのリダイレクト。
const HARMLESS_REDIRECT = /^(?:2>&1|[12]?>\s*(?:\/dev\/null|\$null)(?=$|[\s;|]))/
const SAFE_VARIABLE =
  /^\$(?:\{?(?:HOME|PWD|USERPROFILE)\}?(?![\w:])|env:(?:TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|ProgramFiles|windir)(?!\w)|(?:null|true|false|LASTEXITCODE|PWD)(?![\w:]))/i
/** PowerShellの変数とプロパティの参照。メソッド呼び出しとドライブ（env:など）は含めない。 */
const PROPERTY = /^\$[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*(?![\w:([])/
const SUBEXPRESSION = /^\$\(\$[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\)/
const ASSIGNMENT = /^\$([A-Za-z_]\w*)\s*=\s*(?=[^=\s])/
const VALUE = String.raw`(?:'[^']*'|"[^"$\x60\\]*"|\d+|\$true|\$false|\$null)`
const TEST = String.raw`\$_(?:\.\w+)*(?:\s+-[ci]?(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch)\s+${VALUE})?`
/** Where-Object の条件のうち、プロパティと定数の比較だけのもの。 */
const FILTER = new RegExp(String.raw`^\{\s*${TEST}(?:\s+-(?:and|or)\s+${TEST})*\s*\}`, "i")
/** ForEach-Object のうち、プロパティや文字列を出すだけのもの。 */
const PROJECTION = /^\{\s*(?:\$_(?:\.[A-Za-z_]\w*)*|"(?:[^"$`\\]|\$_(?![\w.:([])|\$\(\$_(?:\.[A-Za-z_]\w*)*\)|\\(?=[A-Za-z0-9_.*-]))*")\s*\}/

/** 変数の参照なら、その長さを返す。 */
function variableLength(text: string, dialect: Dialect): { readonly length: number; readonly dynamic: boolean } | undefined {
  const safe = SAFE_VARIABLE.exec(text)
  if (safe) return { length: safe[0].length, dynamic: false }
  if (dialect !== "powershell") return undefined
  const match = SUBEXPRESSION.exec(text) ?? PROPERTY.exec(text)
  return match ? { length: match[0].length, dynamic: true } : undefined
}

export function parse(text: string, dialect: Dialect): Command[] | undefined {
  if (isConfusing(text)) return undefined
  const commands: Command[] = []
  let tokens: Token[] = []
  let piped = false
  let assign: string | undefined
  let value = ""
  let active = false
  let quoted = false
  let glob = false
  let variable = false
  let i = 0

  const endToken = () => {
    if (active) tokens.push({ value, glob, quoted, variable })
    value = ""
    active = quoted = glob = variable = false
  }
  const endCommand = (pipe: boolean): boolean => {
    endToken()
    if (tokens.length > 0) commands.push({ tokens, piped, ...(assign === undefined ? {} : { assign }) })
    else if (pipe || assign !== undefined) return false
    tokens = []
    assign = undefined
    piped = pipe
    return true
  }

  while (i < text.length) {
    const char = text[i] as string
    const rest = text.slice(i)
    const start = !active && tokens.length === 0
    if (char === " " || char === "\t") {
      endToken()
      i++
    } else if (char === "\n" || char === ";") {
      if (!endCommand(false)) return undefined
      i++
    } else if (char === "|") {
      const or = rest.startsWith("||")
      if (!endCommand(!or)) return undefined
      i += or ? 2 : 1
      if (text[i] === "&") return undefined
    } else if (rest.startsWith("&&")) {
      if (!endCommand(false)) return undefined
      i += 2
    } else if (char === "'") {
      const end = text.indexOf("'", i + 1)
      if (end < 0 || text[end - 1] === "\\") return undefined
      value += text.slice(i + 1, end)
      active = quoted = true
      i = end + 1
    } else if (char === '"') {
      const end = text.indexOf('"', i + 1)
      if (end < 0) return undefined
      const inner = text.slice(i + 1, end)
      if (/[`\\!]/.test(inner.replace(/\\(?=[A-Za-z0-9_.$ -])/g, ""))) return undefined
      // bashでは \$ が変数でなくなるだけなので、どちらの解釈でも安全かを変数として調べる。
      for (let at = inner.indexOf("$"); at >= 0; at = inner.indexOf("$", at + 1)) {
        const found = variableLength(inner.slice(at), dialect)
        if (!found) return undefined
        if (found.dynamic) variable = true
        at += found.length - 1
      }
      value += inner
      active = quoted = true
      i = end + 1
    } else if (char === "\\") {
      // Windowsのパス区切りとしての \ だけを認める。
      if (!/^\\[A-Za-z0-9_.*-]/.test(rest)) return undefined
      value += char
      active = true
      i++
    } else if (char === "$") {
      const assignment = start && !piped && assign === undefined && dialect === "powershell" && ASSIGNMENT.exec(rest)
      if (assignment) {
        assign = assignment[1] as string
        i += assignment[0].length
        continue
      }
      const found = variableLength(rest, dialect)
      if (!found) return undefined
      if (found.dynamic) variable = true
      value += rest.slice(0, found.length)
      active = true
      i += found.length
    } else if (char === ">" || (!active && /[12]/.test(char) && rest[1] === ">")) {
      const match = HARMLESS_REDIRECT.exec(rest)
      if (!match || active) return undefined
      i += match[0].length
      // 「2>&1x」のような続きは別の意味になる。
      if (i < text.length && !/[\s;|]/.test(text[i] as string)) return undefined
    } else if (char === "{") {
      const head = tokens[0]?.value.toLowerCase() ?? ""
      const pattern = /^(where-object|where)$/.test(head) ? FILTER : head === "foreach-object" ? PROJECTION : undefined
      const match = pattern?.exec(rest)
      if (dialect !== "powershell" || !match || active || tokens.length !== 1) return undefined
      tokens.push({ value: "{block}", glob: false, quoted: true, variable: false })
      i += match[0].length
      if (i < text.length && !/[\s;|]/.test(text[i] as string)) return undefined
    } else if (/[&<`(){}@^!%]/.test(char) || (char === "#" && !active)) {
      return undefined
    } else {
      if (!active && /[*?[]/.test(char)) glob = true
      value += char
      active = true
      i++
    }
  }
  const dangling = piped && tokens.length === 0 && !active
  if (dangling || !endCommand(false)) return undefined
  return commands.length > 0 ? commands : undefined
}
