import { parse, type Command, type Dialect, type Token } from "./parse.ts"

/** 引数を調べ、読み取りだけなら true を返す。 */
type Check = (args: readonly Token[]) => boolean

const texts = (args: readonly Token[]) => args.map((arg) => arg.value)
const any: Check = () => true
const none: Check = (args) => args.length === 0
const isOption = (value: string) => value.startsWith("-") && value !== "-"

/**
 * 短いオプションは使える文字、長いオプションは名前の完全一致で許可する。
 * GNUのコマンドは長いオプションの省略形を受け付けるため、一覧にない名前は通さない。
 */
const options = (short: string, long: readonly string[] = [], limits: { positional?: number } = {}): Check => {
  const letters = new RegExp(`^-[${short}]*[0-9]*$`)
  return (args) => {
    let positional = 0
    for (const { value, glob } of args) {
      if (glob) return false
      if (value.startsWith("--")) {
        const name = value.slice(2).split("=")[0] as string
        if (!long.includes(name)) return false
      } else if (isOption(value)) {
        if (!letters.test(value)) return false
      } else positional++
    }
    return positional <= (limits.positional ?? Infinity)
  }
}

/** 実行・書き込みのオプションを持たないコマンド。 */
const plain: Check = any

/** ファイルの中身を出すもの。隠しファイルまで広く読む書き方は通さない。 */
const reader: Check = (args) => args.every(({ value }) => !/(^|[\\/])\*(\.\*)?$/.test(value))
const grep: Check = (args) =>
  reader(args) &&
  (!args.some(({ value }) => /^-[a-zA-Z]*[rR]|^--(dereference-)?rec/.test(value)) ||
    args.some(({ value }) => /^--include=\S*\.\w+$/.test(value)))

const version: Check = (args) => args.length === 1 && /^(--version|-v|-V)$/.test(args[0]?.value ?? "")

const FIND_OPTIONS = new Set(
  "-name -iname -path -ipath -wholename -type -maxdepth -mindepth -not -o -or -a -and -size -mtime -mmin -newer -print -print0 -empty -prune -regex -iregex -L -P -H -xdev -mount".split(" "),
)
const find: Check = (args) => args.every(({ value, glob }) => !glob && (!isOption(value) || FIND_OPTIONS.has(value)))

const sed: Check = (args) =>
  args[0]?.value === "-n" &&
  /^\d+(,(\d+|\$))?p$/.test(args[1]?.value ?? "") &&
  args.slice(2).every(({ value, glob }) => !glob && !isOption(value))

const date: Check = (args) => texts(args).every((value) => value === "-u" || value.startsWith("+") || /^-I\w*$/.test(value))

const ps: Check = (args) => {
  const values = texts(args)
  return values.length === 0 || (values.length === 1 && /^(aux|-ef|-e|-A)$/.test(values[0] as string))
}

const nvidia: Check = (args) =>
  texts(args).every((value) => value === "-L" || /^--(query-gpu|query-compute-apps|format)=/.test(value))

const npm: Check = (args) => version(args) || /^(ls|list)$/.test(args[0]?.value ?? "")

const GIT_LONG = new Set(
  "short branch porcelain oneline stat shortstat numstat name-only name-status cached staged graph all decorate format pretty date author since until follow abbrev-ref show-toplevel show-current verify is-inside-work-tree git-dir list contains merged no-merged verbose others exclude-standard modified deleted max-count no-color no-pager no-ext-diff no-textconv check word-diff ignore-all-space ignore-cr-at-eol diff-filter reverse first-parent merges no-merges abbrev-commit quiet heads tags remotes get-regexp get left-right count cherry-pick unified summary ignored untracked-files".split(" "),
)
const gitOptions = (args: readonly Token[], short = "a-zA-Z"): boolean =>
  args.every(({ value, glob }) => {
    if (glob) return false
    if (value === "--") return true
    if (value.startsWith("--")) return GIT_LONG.has(value.slice(2).split("=")[0] as string)
    return !isOption(value) || new RegExp(`^-[${short}]*[0-9]*$`).test(value)
  })

const git: Check = (args) => {
  let rest = [...args]
  for (;;) {
    if (rest[0]?.value === "-C" && rest[1] && !isOption(rest[1].value)) rest = rest.slice(2)
    else if (rest[0]?.value === "--no-pager") rest = rest.slice(1)
    else break
  }
  const [head, ...tail] = rest
  const first = tail[0]?.value
  switch (head?.value) {
    case "--version":
      return tail.length === 0
    case "status":
    case "log":
    case "show":
    case "diff":
    case "rev-parse":
    case "rev-list":
    case "ls-files":
    case "ls-tree":
    case "blame":
    case "shortlog":
    case "merge-base":
    case "describe":
    case "cat-file":
      // -O は外部コマンド（cat-file等では使わないが、一律に除く）。
      return gitOptions(tail, "a-zA-NP-Z")
    case "branch":
      return tail.every(({ value }) => /^(-a|-r|-v|-vv|-l|--list|--show-current|--all|--remotes|--verbose)$/.test(value))
    case "tag":
      return tail.length === 0 || (/^(-l|--list|-n\d*)$/.test(first ?? "") && gitOptions(tail, "ln"))
    case "remote":
      return tail.length === 0 || (tail.length === 1 && /^(-v|--verbose)$/.test(first ?? ""))
    case "stash":
    case "worktree":
      return tail.length === 1 && first === "list"
    case "config":
      return tail.length === 1 ? /^user\.(name|email)$/.test(first ?? "") : tail.length === 2 && first === "--get" && /^(user\.(name|email)|init\.defaultbranch|core\.\w+)$/i.test(tail[1]?.value ?? "")
    default:
      return false
  }
}

/** PowerShellのパラメータ。別端末への接続だけを除く。 */
const cmdlet: Check = (args) =>
  args.every(
    ({ value }) =>
      !isOption(value) || (/^-[A-Za-z]+(:\S*)?$|^-\d+$/.test(value) && !/^-(com|cim|cn|cr)/i.test(value)),
  )
const SAFE_MEMBERS = /^(Name|FullName|Length|LastWriteTime|Extension|BaseName|Directory|DirectoryName|Count|Id|ProcessName|Path|Line|LineNumber|Value|Status|Trim|ToString|ToLower|ToUpper)$/i
const forEach: Check = (args) =>
  args.length === 1 && (args[0]?.value === "{block}" || SAFE_MEMBERS.test(args[0]?.value ?? ""))

const table: readonly (readonly [string, Check])[] = [
  ["pwd true false whoami hostname uptime arch sw_vers tty", none],
  ["uname id", (args) => args.every(({ value }) => /^-[a-zA-Z]+$/.test(value))],
  ["cd", (args) => args.length <= 1],
  ["echo printf ls dir wc tr stat du df basename dirname realpath readlink which sha256sum md5sum shasum cmp sleep test", plain],
  ["cat type head tail cut nl od", reader],
  ["grep egrep fgrep", grep],
  ["file", options("bikLh")],
  ["diff", options("abBcdiNqruswyU", ["brief", "unified", "recursive", "ignore-all-space"])],
  ["sort", (args) => options("bdfghnrRuVkt", ["numeric-sort", "reverse", "unique", "key"])(args) || (args.every(({ glob }) => !glob) && args.every(({ value }) => !isOption(value) || /^-(Property|Descending|Unique)$/i.test(value)))],
  ["uniq", options("cdiu", ["count"], { positional: 0 })],
  ["tree", options("adfihLIDs", ["du", "dirsfirst", "noreport"])],
  ["rg", (args) => args.every(({ value, glob }) => !glob && !/^--(pre|hostname-bin|search-zip|hidden|no-ignore|unrestricted)/.test(value) && !/^-[a-zA-Z.]*[zu.]/.test(value))],
  ["find", find],
  ["sed", sed],
  ["date", date],
  ["ps", ps],
  ["nvidia-smi", nvidia],
  ["npm pnpm", npm],
  ["node python python3 tsc cargo go rustc dotnet uv bun deno pip opencode java ffmpeg gh wsl", version],
  ["git", git],
  ["command", (args) => args.length === 2 && /^-[vV]$/.test(args[0]?.value ?? "")],
  [
    "get-location get-childitem gci get-item get-itemproperty test-path resolve-path split-path join-path " +
      "select-object select group-object group measure-object measure format-table ft format-list fl out-string out-null out-host " +
      "sort-object compare-object get-process get-date get-command get-filehash get-nettcpconnection get-netipaddress " +
      "get-service get-ciminstance get-volume get-psdrive get-disk get-acl get-module get-computerinfo get-scheduledtask " +
      "convertfrom-json convertto-json convertfrom-csv write-output write-host start-sleep set-location where-object where",
    cmdlet,
  ],
  ["get-content gc select-string", (args) => reader(args) && cmdlet(args)],
  ["foreach-object", forEach],
]
const COMMANDS = new Map(table.flatMap(([names, check]) => names.split(" ").map((name) => [name, check] as const)))

const OPERATOR_FREE = /^[A-Za-z][\w-]*$/

/** PowerShellの変数を渡してよい、コマンドレットと表示だけのもの。 */
const ACCEPTS_VARIABLE = /^(\w+-\w+|select|group|measure|ft|format-list|fl|where|echo|ls|dir|gci|cat|type|gc)$/i
const CONTENT_READER = /^(get-content|gc|cat|type|select-string)$/i
const FILE_LISTER = /^(get-childitem|gci|ls|dir|get-item)$/i
/** 挙動を変える自動変数。代入を認めない。 */
const RESERVED = /^(PS|env$|ExecutionContext|HOME$|PWD$|OutputEncoding|OFS$|Maximum|Log|Form|input$|args$|this$|_$|true$|false$|null$|Error$|Host$|Profile$|ConfirmPreference|WhatIf|Debug|Verbose|Information)/i

function commandIsReadOnly(command: Command, context: { readonly dialect: Dialect; readonly literals: ReadonlySet<string> }): boolean {
  const [head, ...args] = command.tokens
  if (!head) return false
  // PowerShellの式（文字列や変数を出すだけ）。
  if (args.length === 0 && !command.piped && context.dialect === "powershell" && (head.quoted || /^(\$|\d+$)/.test(head.value)))
    return true
  if (head.quoted || head.variable || !OPERATOR_FREE.test(head.value)) return false
  // bashでは \ が消えてオプションに化けるため、\ を含むオプションは通さない。
  if (args.some(({ value }) => value.includes("\\") && value.replaceAll("\\", "").startsWith("-"))) return false
  if (args.some(({ value }) => value === "--%")) return false
  if (args.some(({ variable }) => variable)) {
    if (!ACCEPTS_VARIABLE.test(head.value)) return false
    const printing = /^(echo|write-output|write-host)$/i.test(head.value)
    for (const { value, variable } of args) {
      if (!variable || printing) continue
      // 変数に文字をつなげて、秘密のファイル名を組み立てられないようにする。
      if (!/^\$(\w+(\.\w+)*|\(\$\w+(\.\w+)*\))([\\/].*)?$/.test(value)) return false
      const name = /^\$\(?\$?(\w+)/.exec(value)?.[1]?.toLowerCase() ?? ""
      if (CONTENT_READER.test(head.value) && !context.literals.has(name)) return false
    }
  }
  return COMMANDS.get(head.value.toLowerCase())?.(args) ?? false
}

/** ssh の別名ホストで、読み取りだけを実行するもの。接続方法を変えるオプションは認めない。 */
const SSH = /^ssh((?:\s+-o\s+(?:BatchMode=yes|ConnectTimeout=\d+))*)\s+([A-Za-z][\w-]*)\s+('[^']*'|"[^"$`\\]*")\s*(?:2>&1)?\s*$/
/** 出力の文字コードを設定するだけの前置き。 */
const ENCODING =
  /^\s*(?:\$OutputEncoding\s*=\s*)?\[Console\]::OutputEncoding\s*=\s*(?:\[(?:System\.)?Text\.UTF8Encoding\]::new\((?:\$false)?\)|\[(?:System\.)?Text\.Encoding\]::UTF8)\s*;/i
// 認証情報がありそうな場所は、読み取りでも審査へ回す。
const SENSITIVE =
  /\.env\b|\.ssh|\.aws|\.azure|\.gnupg|\.kube|\.docker|\.netrc|\.npmrc|\.pypirc|\.git-credentials|id_(rsa|ed25519|ecdsa)|\.(pem|key|pfx|p12|kdbx|jks)\b|credential|secret|token|passw|cookie|login data|auth\.json|\.claude\.json|opencode\.jsonc?|\/proc\/|\\sam\b|認証|\b(env|variable|cert|function|alias):(?!temp|tmp|userprofile|localappdata|appdata|programfiles|windir)/i
// UNCパスは参照しただけで外部へ認証情報を送ることがある。
const NETWORK_PATH = /(^|[\s"'=:,])[\\/]{2}(?![\s"']|$)/
const DEVICE = /\/dev\/(?!null\b)/

export function isSensitive(text: string): boolean {
  return SENSITIVE.test(text) || NETWORK_PATH.test(text) || DEVICE.test(text)
}

/** 読み取りなど、副作用のないコマンドだけからなるか。 */
export function isReadOnlyShell(source: string, dialect: Dialect): boolean {
  let text = source
  if (dialect === "powershell") text = text.replace(ENCODING, "")
  if (text.length > 8000 || isSensitive(text)) return false
  const ssh = SSH.exec(text)
  if (ssh) {
    const inner = (ssh[3] as string).slice(1, -1)
    // 接続先の既定のシェルが不明なので、引用符と区切りが混ざるものは解釈が分かれる。
    if (/['"]/.test(inner) && /[|&<>^%]/.test(inner)) return false
    return isReadOnlyShell(inner, "posix")
  }
  const commands = parse(text, dialect)
  if (!commands) return false
  // 引用符の連結やワイルドカードで隠した名前も調べる。
  const values = commands.flatMap(({ tokens }) => tokens.map(({ value }) => value))
  if (values.some((value) => isSensitive(value) || /(^|[\\/])\.[^\\/]*[*?[]/.test(value))) return false

  const literals = new Set<string>()
  const assigned = new Set<string>()
  for (const [index, command] of commands.entries()) {
    if (!commandIsReadOnly(command, { dialect, literals })) return false
    // 隠しファイルも含む一覧を、そのまま中身の読み取りへ渡さない。
    const name = command.tokens[0]?.value ?? ""
    const previous = commands[index - 1]
    if (command.piped && CONTENT_READER.test(name) && previous) {
      const [source, ...args] = previous.tokens
      const listed = args.some(({ value }) => /\*\.\w+$/.test(value) || /^[^*?[$]+\.\w+$/.test(value))
      const text = dialect === "posix" || (source !== undefined && !FILE_LISTER.test(source.value) && !source.value.startsWith("$"))
      if (!text && !listed) return false
      // 一覧との間に別のコマンドを挟むと、元が分からなくなる。
      if (dialect === "powershell" && previous.piped && !/^(out-string|get-content|gc|cat|select-string)$/i.test(source?.value ?? "")) return false
    }
    if (command.assign === undefined) continue
    const variable = command.assign.toLowerCase()
    const literal = command.tokens.length === 1 && command.tokens[0]?.quoted === true && !command.tokens[0].variable
    const preference = /^(erroraction|progress|warning)preference$/.test(variable)
    if (preference ? !literal : RESERVED.test(variable)) return false
    const next = commands[index + 1]
    if (literal && !assigned.has(variable) && !next?.piped) literals.add(variable)
    else literals.delete(variable)
    assigned.add(variable)
  }
  return true
}
const READ_MODES: Readonly<Record<string, RegExp>> = {
  "windows-mcp_filesystem": /^(read|list|info|search)$/,
  "windows-mcp_process": /^list$/,
  "windows-mcp_registry": /^(get|list)$/,
}

/** MCPの入力が、読み取りの操作か。 */
export function isReadOnlyMcp(action: string, input: string): boolean {
  let value: unknown
  try {
    value = JSON.parse(input)
  } catch {
    return false
  }
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  const name = action.toLowerCase()
  if (name === "windows-mcp_powershell") return typeof record.command === "string" && isReadOnlyShell(record.command, "powershell")
  const modes = READ_MODES[name]
  return modes !== undefined && typeof record.mode === "string" && modes.test(record.mode) && !isSensitive(input.replaceAll("\\\\", "\\"))
}

/** 書き換えると、無審査の読み取りコマンドや審査そのものに影響するファイル。 */
const PROTECTED =
  /(^|[\\/])\.git([\\/](config|hooks|info|modules|worktrees|HEAD|objects[\\/]info)|$)|\.gitconfig$|[\\/]git[\\/]config$|[\\/]\.ssh[\\/]|opencode\.jsonc?$|[\\/]\.opencode[\\/]|[\\/]\.config[\\/]opencode[\\/]|opencode-safety-plugin[\\/](src|package\.json)|[\\/](\.bashrc|\.bash_profile|\.profile|\.zshrc|\.zprofile|\.zshenv)$|profile\.ps1$|[\\/]startup[\\/]|\.ripgreprc$/i

export function isProtectedPath(path: string): boolean {
  return PROTECTED.test(path.startsWith("/") || /^[A-Za-z]:/.test(path) ? path : `/${path}`)
}
