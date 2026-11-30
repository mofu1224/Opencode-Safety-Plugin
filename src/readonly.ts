import { CONTENT_READER, FILE_LISTER, isNarrow, isSafeCommand, NEEDS_PATH, VARIABLE_OUTPUT } from "./commands.ts"
import { parsePosix, type Token } from "./parse.ts"
import { checkPowerShell, type CommandCheck } from "./powershell.ts"

export type Dialect = "powershell" | "posix"

// 認証情報がありそうな場所は、読み取りでも審査へ回す。
const SENSITIVE =
  /\.env\b(?!\.example)|\.ssh\b|\.aws\b|\.azure\b|\.gnupg|\.kube\b|\.docker\b|\.netrc|\.npmrc|\.pypirc|\.git-credentials|id_(rsa|ed25519|ecdsa)|\.(pem|key|pfx|p12|kdbx|jks)\b|credential|secrets?\b|api_?tokens?|\.token\b|\btokens?\.(json|txt|ya?ml|db)|passw|cookie|login data|auth\.json|\.claude\.json|opencode\.jsonc?|\/proc\/|\\sam\b|認証|(?<![\w$])(env|variable|cert|function|alias):/i
// UNCパスは参照しただけで外部へ認証情報を送ることがある。
const NETWORK_PATH = /(^|[\s"'=,(]|::)[\\/]{2}(?![\s"']|$)/
const DEVICE = /\/dev\/(?!null\b)/
/** 隠しファイルのワイルドカード。 */
const HIDDEN_GLOB = /(^|[\\/])\.[^\\/]*[*?[]/

export function isSensitive(text: string): boolean {
  return SENSITIVE.test(text) || NETWORK_PATH.test(text) || DEVICE.test(text)
}

/** 秘密のファイルを含まないと分かる一覧か（ソースコードなどの拡張子で絞っているか）。 */
const isNarrowList = (args: readonly Token[]) => args.some(({ value, dynamic }) => !dynamic && isNarrow(value))
/** 引用符の中が検索パターンや表示文字列のもの。 */
const TAKES_PATTERN = /^(select-string|rg|grep|egrep|fgrep|findstr|where|where-object|echo|printf|write-output|write-host|jq|sed|git)$/i

function checkCommand(tokens: readonly Token[], allowed: ReadonlySet<string>): boolean {
  if (tokens.some(({ value, quoted, dynamic }) => !dynamic && (isSensitive(value) || ((!quoted || !TAKES_PATTERN.test(tokens[0]?.value ?? "")) && HIDDEN_GLOB.test(value))))) return false
  // 保護するファイルを、許可済みのコマンド（mkdir・git add等）の対象にしない。
  const name = tokens[0]?.value.toLowerCase() ?? ""
  if (/^(mkdir|new-item)$/.test(name) && tokens.slice(1).some(({ value }) => isProtectedPath(value))) return false
  if (name === "ssh" && tokens.length > 2) return isSafeSsh(tokens.slice(1))
  if (/^(pwsh|powershell)(\.exe)?$/.test(name) && tokens.length > 2) return isSafeNested(tokens.slice(1), allowed)
  if (/^cmd(\.exe)?$/.test(name)) return isSafeCmd(tokens.slice(1), allowed)
  if (tokens.every(({ dynamic }) => !dynamic) && isRegistered(tokens, allowed)) return true
  return isSafeCommand(tokens)
}

const powershellCheck =
  (allowed: ReadonlySet<string>): CommandCheck =>
  (original, { input }) => {
    // 同名の外部コマンド（serverless）と紛れないよう、パイプの中だけ Select-String とみなす。
    const tokens = input && original[0]?.value.toLowerCase() === "sls" ? [{ ...original[0], value: "select-string" }, ...original.slice(1)] : original
    if (tokens.some(({ value, quoted, dynamic }) => !quoted && !dynamic && VARIABLE_OUTPUT.test(value))) return undefined
    if (!checkCommand(tokens, allowed)) return undefined
    const [head, ...args] = tokens
    const name = head?.value ?? ""
    if (CONTENT_READER.test(name)) {
      // 中身を読む対象が、秘密のファイルではないと分かるときだけ。
      if (args.some(({ dynamic, path, value }) => dynamic && !path && value !== "{block}")) return undefined
      // 文字列の入力を読むのは、検索など入力そのものを扱うものだけ。
      // 外部コマンドには、ファイルではなく表示用の文字列が渡る。
      if (input && !input.path && !/^(head|tail|findstr)$/i.test(name) && !(input.text && !/^(get-content|gc|cat|type|get-filehash|import-csv)$/i.test(name))) return undefined
      return { path: false, text: true }
    }
    if (NEEDS_PATH.test(name) && (args.some(({ dynamic, path, value }) => dynamic && !path && !/^\$(true|false|null)$/i.test(value)) || (input && !input.path)))
      return undefined
    // フォルダだけの一覧は、その下を一覧するのに使える（中身を読むときは拡張子の絞り込みを見る）。
    if (FILE_LISTER.test(name)) return { path: isNarrowList(args) || args.some(({ value, quoted, dynamic }) => !quoted && !dynamic && /^-Directory$/i.test(value)), text: false }
    if (/^(join-path|resolve-path)$/i.test(name)) return { path: args.every(({ path }) => path), text: false }
    if (/^(where-object|where|sort-object|sort)$/i.test(name) || (/^(select-object|select)$/i.test(name) && args.every(({ value }) => /^(-(First|Last|Skip|Unique)|\d+)$/i.test(value))))
      return input ?? { path: false, text: false }
    if (/^(out-string|convertto-\w+|write-output|echo)$/i.test(name)) return { path: false, text: !/^(write-output|echo)$/i.test(name) || (args.every(({ dynamic }) => !dynamic) && (!input || input.text)) }
    // 外部コマンドの出力は文字列。
    return { path: false, text: !/-/.test(name) && !/^(select|group|measure|where|sort|ft|fl|gci)$/i.test(name) }
  }

/** 接続先の端末でも意味が変わらない、読み取りだけを通す。 */
const REMOTE_DENIED = /\b(npm|npx|pnpm|yarn|bun|deno|node|python3?|pytest|ruff|black|isort|prettier|cargo|go|dotnet|uvx?|make|mvn|gradlew?|terraform|adb|sqlite3|curl|git\s+(-C\s+\S+\s+)?(add|commit|switch|checkout|fetch|init|pull)|mkdir)\b|(?:^|[;|&]\s*)\S+\.(cmd|bat|ps1|sh|py)\b/i

/** 別名ホストで、安全なコマンドだけを実行するもの。接続方法を変えるオプションは認めない。 */
function isSafeSsh(args: readonly Token[]): boolean {
  let rest = args
  while (rest[0]?.value === "-o" && /^(BatchMode=yes|ConnectTimeout=\d+)$/.test(rest[1]?.value ?? "")) rest = rest.slice(2)
  const [host, command] = rest
  if (!host || !command || rest.length !== 2 || rest.some(({ dynamic }) => dynamic) || !command.quoted) return false
  if (!/^[A-Za-z][\w-]*$/.test(host.value)) return false
  // 接続先の既定のシェルが不明なので、引用符と区切りが混ざるものは解釈が分かれる。
  const inner = command.value
  // 二重引用符の中は、どのシェルでも同じ意味になる文字だけ。
  const remote = /^(?:powershell|pwsh)(?:\.exe)?(?: -(?:NoProfile|NonInteractive|NoLogo))* -(?:Command|c) "([^"$`%^&<>!]+)"$/i.exec(inner)
  if (remote) return !/\\(?![\w .-])/.test(remote[1] as string) && !REMOTE_DENIED.test(remote[1] as string) && isSafeShell(remote[1] as string, "powershell")
  if ((/['"]/.test(inner) && /[|&<>^%;]/.test(inner)) || REMOTE_DENIED.test(inner)) return false
  return isSafeShell(inner, "posix")
}

/** 固定の文字列で渡した、入れ子のPowerShell。 */
function isSafeNested(args: readonly Token[], allowed: ReadonlySet<string>): boolean {
  let rest = args
  for (;;) {
    if (/^-(NoProfile|NoLogo|NonInteractive)$/i.test(rest[0]?.value ?? "")) rest = rest.slice(1)
    else if (/^-ExecutionPolicy$/i.test(rest[0]?.value ?? "") && /^(Bypass|RemoteSigned)$/i.test(rest[1]?.value ?? "")) rest = rest.slice(2)
    else break
  }
  const [flag, script] = rest
  if (!flag || !script || rest.length !== 2 || !/^-(Command|c)$/i.test(flag.value) || !script.quoted || script.dynamic) return false
  // 二重引用符は、起動時の受け渡しで外れることがある。
  return !script.value.includes('"') && isSafeShell(script.value, "powershell", [...allowed])
}

/** `cmd /c` で、記号を含まない読み取り。 */
function isSafeCmd(args: readonly Token[], allowed: ReadonlySet<string>): boolean {
  const [flag, ...rest] = args
  if (!flag || !/^\/[cd]$/i.test(flag.value) || rest.length === 0 || rest.some(({ dynamic }) => dynamic)) return false
  const inner = rest.map(({ value }) => value).join(" ")
  if (!/^[\w.:\\/ -]+$/.test(inner)) return false
  const tokens: Token[] = inner.split(/ +/).map((value) => ({ value, glob: false, quoted: false, dynamic: false, path: true }))
  if (isRegistered(tokens, allowed)) return true
  return /^(dir|ver|vol|type|where|tree|chcp|fc|whoami|hostname|tasklist|ipconfig)$/i.test(tokens[0]?.value ?? "") && (/^(dir|tree|fc)$/i.test(tokens[0]?.value ?? "") || isSafeCommand(tokens))
}

/** 設定の safeCommands と一致するか。末尾の ` *` は、記号を含まない任意の引数を表す。 */
function isRegistered(tokens: readonly Token[], allowed: ReadonlySet<string>): boolean {
  const values = tokens.map(({ value }) => value)
  if (allowed.has(normalize(values.join(" ")))) return true
  for (let count = Math.min(values.length, 8); count > 0; count--)
    if (allowed.has(normalize(`${values.slice(0, count).join(" ")} *`)) && values.slice(count).every((value) => !/[&|<>^%!"`;$\n]/.test(value))) return true
  return false
}

const normalize = (text: string) => text.trim().replace(/\s+/g, " ").replaceAll("/", "\\").toLowerCase()

/** モデルを通さずに許可してよい、安全なコマンドだけからなるか。 */
export function isSafeShell(text: string, dialect: Dialect, safeCommands: readonly string[] = []): boolean {
  if (text.length > 20_000 || isSensitive(text)) return false
  const allowed = new Set(safeCommands.map(normalize))
  if (dialect === "powershell") return checkPowerShell(text, powershellCheck(allowed))
  const commands = parsePosix(text)
  if (!commands) return false
  return commands.every((tokens) => !tokens[0]?.quoted && checkCommand(tokens, allowed))
}

const READ_MODES: Readonly<Record<string, RegExp>> = {
  "windows-mcp_filesystem": /^(read|list|info|search)$/,
  "windows-mcp_process": /^list$/,
  "windows-mcp_registry": /^(get|list)$/,
}

/** MCPの入力が、安全な操作か。 */
export function isSafeMcp(action: string, input: string, safeCommands: readonly string[] = []): boolean {
  let value: unknown
  try {
    value = JSON.parse(input)
  } catch {
    return false
  }
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  const name = action.toLowerCase()
  if (name === "windows-mcp_powershell" || name === "macos-mcp_shell")
    return typeof record.command === "string" && isSafeShell(record.command, name === "macos-mcp_shell" ? "posix" : "powershell", safeCommands)
  const modes = READ_MODES[name]
  return modes !== undefined && typeof record.mode === "string" && modes.test(record.mode) && !isSensitive(input.replaceAll("\\\\", "\\"))
}

/** 書き換えると、無審査のコマンドや審査そのものに影響するファイル。 */
const PROTECTED =
  /(^|[\\/])\.git([\\/](config|hooks|info|modules|worktrees|HEAD|objects[\\/]info)|$)|\.gitconfig$|[\\/]git[\\/]config$|[\\/]\.ssh[\\/]|opencode\.jsonc?$|[\\/]\.opencode[\\/]|[\\/]\.config[\\/]opencode[\\/]|opencode-safety-plugin[\\/](.+[\\/])?(src|package\.json)|[\\/](\.bashrc|\.bash_profile|\.profile|\.zshrc|\.zprofile|\.zshenv)$|profile\.ps1$|[\\/]powershell[\\/]modules[\\/]|[\\/]startup[\\/]|\.ripgreprc$/i

export function isProtectedPath(path: string): boolean {
  return PROTECTED.test(path.startsWith("/") || /^[A-Za-z]:/.test(path) ? path : `/${path}`)
}
