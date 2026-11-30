import type { Token } from "./parse.ts"

/** 引数を調べ、安全なら true を返す。 */
type Check = (args: readonly Token[]) => boolean

const texts = (args: readonly Token[]) => args.map((arg) => arg.value)
const isOption = (value: string) => value.startsWith("-") && value !== "-"
const any: Check = () => true
const none: Check = (args) => args.length === 0
const all =
  (pattern: RegExp): Check =>
  (args) =>
    args.every(({ value }) => pattern.test(value))
const either =
  (...checks: Check[]): Check =>
  (args) =>
    checks.some((check) => check(args))
/** 最初の引数（サブコマンド）で決める。 */
const sub =
  (table: Readonly<Record<string, Check>>): Check =>
  ([head, ...rest]) =>
    head !== undefined && Object.hasOwn(table, head.value) && (table[head.value] as Check)(rest)
/** 禁止のオプションを含まない。 */
const except =
  (pattern: RegExp): Check =>
  (args) =>
    args.every(({ value, glob }) => !glob && !pattern.test(value))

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
        if (!long.includes(value.slice(2).split("=")[0] as string)) return false
      } else if (isOption(value)) {
        if (!letters.test(value)) return false
      } else positional++
    }
    return positional <= (limits.positional ?? Infinity)
  }
}

const version: Check = (args) => args.length === 1 && /^(--version|-v|-V|-version|version)$/.test(args[0]?.value ?? "")

/** ファイルの中身を出すもの。隠しファイルまで広く読む書き方は通さない。 */
const CODE = String.raw`\.(?:tsx?|jsx?|[mc]?[jt]s|py|cs|rs|go|java|kt|c|cc|cpp|h|hpp|md|css|scss|html|vue|svelte|sh|psm?1|bat|cmd|lua|shader|hlsl|uxml|uss|asmdef|log)`
const BROAD = new RegExp(`[*?[](?!.*${CODE}$)`, "i")
/** ワイルドカードは、ソースコードなどの拡張子で絞ったものだけ。 */
export const isNarrow = (value: string): boolean => new RegExp(`\\*${CODE}$`, "i").test(value)
const reader: Check = (args) => args.every(({ value, dynamic }) => dynamic || !BROAD.test(value))
/** 引用符の中は検索パターンなので、ワイルドカードとは見ない。 */
const patternReader: Check = (args) => args.every(({ value, quoted, dynamic }) => dynamic || quoted || !BROAD.test(value))
const selectString: Check = (args) => {
  let name = ""
  let positional = 0
  for (const { value, quoted, dynamic } of args) {
    if (!quoted && !dynamic && /^-[a-z]/i.test(value)) {
      name = value.toLowerCase()
      continue
    }
    const isPath = /^-(p|pa|pat|path|l\w*)$/.test(name) || (!name.startsWith("-pat") && positional > 0 && !name)
    if (isPath && !dynamic && BROAD.test(value)) return false
    positional++
    if (!/^-(path|pattern|literalpath|include|exclude)$/.test(name)) name = ""
  }
  return true
}
const grep: Check = (args) =>
  patternReader(args) &&
  (!args.some(({ value }) => /^-[a-zA-Z]*[rR]|^--(dereference-)?rec/.test(value)) ||
    args.some(({ value }) => /^--include=\S*\.\w+$/.test(value)))

const FIND_OPTIONS = new Set(
  "-name -iname -path -ipath -wholename -type -maxdepth -mindepth -not -o -or -a -and -size -mtime -mmin -newer -print -print0 -empty -prune -regex -iregex -L -P -H -xdev -mount".split(" "),
)
const find: Check = (args) => args.every(({ value, glob }) => !glob && (!isOption(value) || FIND_OPTIONS.has(value)))
const sed: Check = (args) =>
  args[0]?.value === "-n" &&
  /^\d+(,(\d+|\$))?p$/.test(args[1]?.value ?? "") &&
  args.slice(2).every(({ value, glob }) => !glob && !isOption(value))
const rg = except(/^--(pre|hostname-bin|search-zip|hidden|no-ignore|unrestricted)|^-[a-zA-Z.]*[zu.]/)
const jq: Check = (args) =>
  args.every(({ value, glob }) => !glob && !/env|input|import|include|getpath\(\[?"env/i.test(value) && !/^(-[a-zA-Z]*[fL]|--from-file|--rawfile|--slurpfile)/.test(value))

const GIT_LONG = new Set(
  "short branch porcelain oneline stat shortstat numstat name-only name-status cached staged graph all decorate format pretty date author since until follow abbrev-ref show-toplevel show-current verify is-inside-work-tree git-dir list contains merged no-merged verbose others exclude-standard modified deleted max-count no-color no-pager no-ext-diff no-textconv check word-diff ignore-all-space ignore-cr-at-eol ignore-space-at-eol diff-filter reverse first-parent merges no-merges abbrev-commit quiet heads tags remotes left-right count cherry-pick unified summary ignored untracked-files grep find-renames raw patch no-patch full-history topo-order date-order absolute-git-dir show-prefix error-unmatch stage eol dirstat".split(" "),
)
const gitOptions: Check = (args) =>
  args.every(({ value, glob }) => {
    if (glob) return false
    if (value === "--") return true
    if (value.startsWith("--")) return GIT_LONG.has(value.slice(2).split("=")[0] as string)
    // -O は外部コマンドや並び順ファイルの指定。
    return !isOption(value) || /^-([a-zA-NP-Z]*[0-9]*|[SGLU].*)$/.test(value)
  })
const git: Check = (args) => {
  let rest = [...args]
  for (;;) {
    if (rest[0]?.value === "-C" && rest[1] && !isOption(rest[1].value)) rest = rest.slice(2)
    else if (rest[0]?.value === "-c" && /^core\.quotepath=(false|off|0)$/i.test(rest[1]?.value ?? "")) rest = rest.slice(2)
    else if (rest[0]?.value === "--no-pager") rest = rest.slice(1)
    else break
  }
  const name = /^[a-z][\w./-]*$/i
  return either(version, sub({
    status: gitOptions,
    log: gitOptions,
    show: gitOptions,
    diff: gitOptions,
    "rev-parse": gitOptions,
    "rev-list": gitOptions,
    "ls-files": gitOptions,
    "ls-tree": gitOptions,
    blame: gitOptions,
    shortlog: gitOptions,
    "merge-base": gitOptions,
    describe: gitOptions,
    "cat-file": gitOptions,
    "show-ref": gitOptions,
    "for-each-ref": gitOptions,
    "check-ignore": all(/^(-v|[^-].*)$/),
    "count-objects": all(/^-[vH]+$/),
    reflog: (tail) => tail.length === 0 || (/^(show|-\d+)$/.test(tail[0]?.value ?? "") && gitOptions(tail)),
    branch: all(/^(-a|-r|-v|-vv|-l|-avv|-av|--list|--show-current|--all|--remotes|--verbose|--no-color)$/),
    tag: (tail) => tail.length === 0 || (/^(-l|--list|-n\d*)$/.test(tail[0]?.value ?? "") && all(/^(-[ln]\d*|--list|[^-].*)$/)(tail)),
    remote: (tail) => tail.length === 0 || (tail.length === 1 && /^(-v|--verbose)$/.test(tail[0]?.value ?? "")),
    stash: (tail) => tail.length === 1 && tail[0]?.value === "list",
    worktree: (tail) => tail.length >= 1 && tail[0]?.value === "list" && all(/^(list|--porcelain)$/)(tail),
    submodule: (tail) => tail.length === 1 && tail[0]?.value === "status",
    config: (tail) =>
      (tail.length === 1 && /^user\.(name|email)$/.test(tail[0]?.value ?? "")) ||
      (tail.length === 2 && tail[0]?.value === "--get" && /^(user\.(name|email)|init\.defaultbranch|core\.\w+)$/i.test(tail[1]?.value ?? "")),
    // 戻せる変更だけ。
    add: all(/^(-A|-u|-N|--all|--update|--|[^-].*)$/),
    commit: (tail) => {
      let i = 0
      for (; i < tail.length; i++) {
        const value = tail[i]?.value ?? ""
        if (/^(-m|-qm|-am|-aqm|-qam)$/.test(value)) i++
        else if (!/^(-q|-a|--quiet|-s)$/.test(value)) return false
      }
      return i === tail.length && tail.some(({ value }) => /^-[aq]*m$/.test(value))
    },
    switch: (tail) => tail.length === 2 && tail[0]?.value === "-c" && name.test(tail[1]?.value ?? ""),
    checkout: (tail) => tail.length === 2 && tail[0]?.value === "-b" && name.test(tail[1]?.value ?? ""),
    "ls-remote": all(/^(origin|upstream|--heads|--tags|-h|-t|-q|HEAD|main|master|refs\/[\w./-]+)$/),
    fetch: (tail) => tail.length === 0 || (tail.length === 1 && /^(origin|upstream|--all|-q)$/.test(tail[0]?.value ?? "")),
  }))(rest)
}

// プロジェクトの検証コマンド。実行する内容はモデルにも見えないため、定型のものはモデルを通さない。
const SCRIPTS = /^(test|lint|build|check|typecheck|type-check|tsc|format:check|lint:check|test:unit|test:ci|validate|verify|compile)$/
const npmRead = except(/^(--(registry|userconfig|globalconfig|prefix|node-options|script-shell|call|cache|logs-dir)|-c$)/)
const pipRead = all(/^([^-].*|--(outdated|not-required|user|local|format=\w+|format|files|verbose)|-[voul])$/)
const npm: Check = either(
  version,
  sub({
    ls: npmRead, list: npmRead, view: npmRead, info: npmRead, outdated: npmRead, explain: npmRead, root: none, prefix: none, why: npmRead,
    test: all(/^(-s|--silent)$/),
    t: none,
    run: (args) => {
      const names = args.filter(({ value }) => !isOption(value))
      return names.length === 1 && SCRIPTS.test(names[0]?.value ?? "") && all(/^(-s|--silent|[^-].*)$/)(args)
    },
  }),
)
const pytest = except(/^(--basetemp|-p$|-p\w|-c$|--rootdir|--confcutdir|-o$|--override|--pastebin|--junit|--html|--report-log|--pdb|--debug)/)
const tsc: Check = either(version, (args) => args.some(({ value }) => /^--noEmit$/i.test(value)) && all(/^(--noEmit|-p|--project|--pretty|false|true|--skipLibCheck|--strict|[\w./\\-]+\.(json|ts|tsx))$/i)(args))
const eslint = except(/^(-c$|--fix|--config|--rulesdir|--resolve-plugins|--plugin|--parser|-o$|--output|--format|-f$|--cache-l|--ext-config|--stdin)/)
const ruff = sub({ check: except(/^(--config|-o$|--output|--cache-dir|--watch)/), format: (args) => args.some(({ value }) => /^--(check|diff)$/.test(value)) && except(/^--(config|cache-dir)/)(args), version: none })
const prettier: Check = (args) => args.some(({ value }) => /^(--check|-c|--list-different|-l)$/.test(value)) && except(/^(--config|--plugin|--write|-w$|--ignore-path)/)(args)
const npx: Check = ([first, ...rest]) => {
  const start = first && /^--(no-install|no)$/.test(first.value) ? rest : first ? [first, ...rest] : []
  return sub({ tsc, eslint, prettier, vitest: (args) => args[0]?.value === "run" && except(/^(-c$|--config|--outputFile|--root|-r$|--dir)/)(args), playwright: version })(start)
}
const python: Check = either(version, (args) => {
  const rest = args.filter(({ value }, index) => !(index < 2 && /^-(X|B|u|I|W|utf8|Xutf8)$/.test(value)) && !(index === 1 && value === "utf8"))
  if (rest[0]?.value !== "-m") return false
  return sub({
    pytest, ruff, mypy: except(/^(--config|--python-exec|--install-types|--cache-dir|--\w+-report)/), pyright: except(/^(-p$|--project|--pythonpath)/),
    py_compile: all(/^[^-]/), compileall: all(/^(-q|[^-].*)$/), unittest: all(/^(discover|-v|-s|-q|[\w./\\-]+)$/), "json.tool": (tail) => tail.length <= 1 && all(/^[^-]/)(tail),
    pip: sub({ list: pipRead, show: pipRead, freeze: pipRead, check: none, "--version": none }),
  })(rest.slice(1))
})
const node: Check = either(version, (args) => args[0]?.value === "--check" && args.length === 2 && !isOption(args[1]?.value ?? "-"), (args) =>
  args[0]?.value === "--test" && all(/^(--test|--test-reporter=(spec|dot|tap)|--test-name-pattern=.*|[^-].*([\\/]|^)tests?[\\/].*|.*\.(test|spec)\.\w+)$/)(args))
const cargo = either(version, sub({ test: except(/^(--config|--target-dir|--manifest|-Z|--out-dir)/), build: except(/^(--config|--target-dir|--out-dir|-Z|--artifact)/), check: except(/^(--config|--target-dir|-Z)/), clippy: except(/^(--config|--target-dir|-Z|--fix)/), fmt: (args) => args.some(({ value }) => value === "--check") && except(/^--config/)(args), tree: except(/^--(config|manifest)/), metadata: except(/^--(config|manifest)/) }))
const go = either(version, sub({ version: none, list: except(/^-(exec|toolexec|overlay|mod)/), test: except(/^-{1,2}(exec|toolexec|o$|overlay|modfile|c$|.*profile|trace|outputdir)/), build: (args) => except(/^-{1,2}(exec|toolexec|o$|o=|overlay|modfile)/)(args), vet: except(/^-{1,2}(vettool|toolexec|overlay)/) }))
const dotnet = either(version, sub({ "--info": none, "--list-sdks": none, "--list-runtimes": none, build: all(/^(-c|--configuration|Debug|Release|--nologo|--no-restore|-v|[mq]|minimal|quiet|[\w./\\-]+\.(sln|slnx|csproj))$/i), test: all(/^(-c|--configuration|Debug|Release|--nologo|--no-restore|--no-build|-v|[mq]|minimal|quiet|[\w./\\-]+\.(sln|slnx|csproj))$/i) }))
/** 取得だけ。送信の指定があれば通さない。 */
const ghApi: Check = (args) =>
  /^\/?(repos|orgs|users|search|rate_limit|gists|notifications|licenses)\b[\w./{}?=&:%+-]*$/.test(args[0]?.value ?? "") &&
  !/token|secret|key/i.test(args[0]?.value ?? "") &&
  args.slice(1).every(({ value }, index, rest) => !/env/i.test(value) && (/^(--paginate|-q|--jq|--silent|-i|--include)$/.test(value) || /^(-q|--jq)$/.test(rest[index - 1]?.value ?? "")))
const READ_GH = either(version, (args) => {
  const [group, action] = texts(args)
  if (group === "api") return ghApi(args.slice(1))
  if (args.some(({ value }) => /^(-w$|--web)|env/i.test(value))) return false
  return (/^(pr|issue|run|repo|release|workflow|label|ruleset)$/.test(group ?? "") && /^(view|list|status|checks|diff|watch)$/.test(action ?? "")) || (group === "auth" && action === "status" && args.length === 2)
})

const cmdletOptions: Check = (args) =>
  args.every(({ value, quoted, dynamic }) => dynamic || quoted || !isOption(value) || (/^-[A-Za-z]\w*:?(\$(true|false))?$|^-\d+$/.test(value) && !/^-(com|cim|cn$|cr)/i.test(value)))
const SAFE_MEMBERS = /^(Name|FullName|Length|LastWriteTime|Extension|BaseName|Directory|DirectoryName|Count|Id|ProcessName|Path|Line|LineNumber|Value|Status|Trim|ToString|ToLower|ToUpper|CommandLine|Message|Source|Version)$/i
const forEach: Check = (args) => {
  if (args.length === 1 && SAFE_MEMBERS.test(args[0]?.value ?? "")) return true
  return args.length > 0 && args.every(({ value }) => value === "{block}" || /^-(Begin|Process|End)$/i.test(value))
}
/** ディレクトリの作成。 */
const newItem: Check = (args) =>
  args.some(({ value }, index) => /^-ItemType$/i.test(value) && /^Directory$/i.test(args[index + 1]?.value ?? "")) &&
  args.filter(({ value }) => /^-(ItemType|Type)$/i.test(value)).length === 1 &&
  args.every(({ value, dynamic }) => !dynamic && (!isOption(value) || /^-(ItemType|Force|Path|Name)$/i.test(value)))

const table: readonly (readonly [string, Check])[] = [
  ["pwd true false whoami hostname uptime arch sw_vers tty tasklist systeminfo ver", none],
  ["uname id", all(/^-[a-zA-Z]+$/)],
  ["cd", (args) => args.length <= 1],
  ["echo printf ls dir wc tr stat du df basename dirname realpath readlink which where.exe sha256sum md5sum shasum cmp sleep test lsof pgrep netstat", any],
  ["ss", except(/^-[a-zA-Z]*K|^--kill/)],
  ["cat type head tail cut nl od", reader],
  ["grep egrep fgrep", grep],
  ["findstr", patternReader],
  ["file", options("bikLh")],
  ["diff", options("abBcdiNqruswyU", ["brief", "unified", "recursive", "ignore-all-space"])],
  ["sort", (args) => options("bdfghnrRuVkt", ["numeric-sort", "reverse", "unique", "key"])(args) || args.every(({ value, glob, dynamic }) => dynamic || (!glob && (!isOption(value) || /^-(Property|Descending|Unique)$/i.test(value))))],
  ["uniq", options("cdiu", ["count"], { positional: 0 })],
  ["tree", options("adfihLIDs", ["du", "dirsfirst", "noreport"])],
  ["mkdir", all(/^(-p|[^-].*)$/)],
  ["rg", rg],
  ["jq", jq],
  ["find", find],
  ["sed", sed],
  ["date", all(/^(-u|\+.*|-I\w*)$/)],
  ["ps", (args) => args.length === 0 || (args.length === 1 && /^(aux|-ef|-e|-A)$/.test(args[0]?.value ?? ""))],
  ["nvidia-smi", all(/^(-L|-q|-i|--(query-gpu|query-compute-apps|format|id)=.*|[\w.]+)$/)],
  ["ipconfig", all(/^\/all$/i)],
  ["schtasks", (args) => /^\/query$/i.test(args[0]?.value ?? "") && all(/^(\/query|\/fo|\/tn|\/v|\/nh|list|table|csv|[^/].*)$/i)(args)],
  ["sc", sub({ query: any, queryex: any, qc: any })],
  ["reg", sub({ query: any })],
  ["winget", sub({ list: any, search: any, show: any, "--version": none })],
  ["brew", sub({ list: any, info: any, outdated: any, "--version": none, "--prefix": any })],
  ["launchctl", sub({ list: any })],
  ["defaults", sub({ read: any })],
  ["docker", either(version, sub({ ps: any, images: any, version: none, info: none, logs: any }))],
  ["wsl", all(/^(-l|-v|--list|--verbose|--status|--version|-q|--quiet|--online|-o)$/)],
  ["ollama", sub({ list: none, ps: none, show: any, "--version": none })],
  ["opencode", either(version, sub({ models: any, service: sub({ status: none }), mcp: sub({ list: none }), auth: sub({ list: none }), api: ([method, path, ...rest]) => method?.value === "get" && path !== undefined && rest.length === 0 && /^\/api\/(info|plugin|model|integration|agent|provider|session)([/?][\w=&?/-]*)?$/.test(path.value) }))],
  ["npm pnpm", npm],
  ["npx", npx],
  ["node", node],
  ["python python3 py", python],
  ["pytest", pytest],
  ["ruff", ruff],
  ["tsc", tsc],
  ["eslint", eslint],
  ["prettier", prettier],
  ["pip pip3", either(version, sub({ list: pipRead, show: pipRead, freeze: pipRead, check: none }))],
  ["uv", either(version, sub({ tree: pipRead, version: none, pip: sub({ list: pipRead, show: pipRead, freeze: pipRead, check: none, tree: pipRead }), python: sub({ list: pipRead }), run: ([tool, ...rest]) => sub({ pytest, ruff, mypy: except(/^(--config|--python-exec)/) })([tool as Token, ...rest].filter(Boolean)) }))],
  ["cargo", cargo],
  ["go", go],
  ["dotnet", dotnet],
  ["gh", READ_GH],
  ["bun deno rustc java ffmpeg magick claude codex agy", version],
  ["git", git],
  ["command", (args) => args.length === 2 && /^-[vV]$/.test(args[0]?.value ?? "")],
  ["get-content gc", (args) => reader(args) && cmdletOptions(args)],
  ["select-string", (args) => selectString(args) && cmdletOptions(args)],
  ["foreach-object", forEach],
  ["new-item", newItem],
  ["select group measure ft fl gci sl out-string out-null out-host out-default write-output write-host start-sleep set-location push-location pop-location join-path split-path resolve-path where where-object sort-object", cmdletOptions],
  ["write-warning write-error write-verbose write-progress", cmdletOptions],
  ["measure-command", (args) => args.length === 1 && args[0]?.value === "{block}"],
]
const COMMANDS = new Map(table.flatMap(([names, check]) => names.split(" ").map((name) => [name, check] as const)))

/** 名前だけで読み取りと分かるコマンドレット。接続先に問い合わせるもの、秘密を出すものは除く。 */
const READ_CMDLET = /^((get|test|select|compare|measure|convertto|convertfrom|group)-[a-z]+|format-(table|list|wide|custom|hex))$/
const NOT_READ =
  /(credential|secret|clipboard|securestring|variable|password|keyvault|test-connection|test-netconnection|pssession|cimsession|webrequest|random|history|event$|eventsubscriber|job$|gpresult|token|certificate|bitlocker|recoverykey)|^(get-uptime-server|test-wsman|get-content|select-string|select-xml|get-help|measure-command|test-json-remote|get-pfxcertificate|get-cmsmessage|test-modulemanifest|group-policy)$/

/** 仮想環境など、場所を指定したPython。 */
const LOCAL_PYTHON = /^(?:\.{0,2}|~|[A-Za-z]:|[\w.-]+)[\\/](?:[^*?[\]]*[\\/])?(python|pytest|ruff)3?(?:\.exe)?$/i

/** 変数や式を渡してよいもの（コマンドレットと、その別名）。 */
const ACCEPTS_DYNAMIC = /^(\w+-\w+|select|group|measure|ft|fl|where|echo|ls|dir|gci|cat|type|gc|sort|cd|sl)$/i
export const CONTENT_READER = /^(get-content|gc|cat|type|select-string|convertfrom-stringdata|get-filehash|head|tail|findstr|format-hex)$/i
/** 場所を受け取るもの。式で組み立てた場所は通さない。 */
export const NEEDS_PATH =
  /^(get-childitem|gci|ls|dir|get-item|get-itemproperty|get-itempropertyvalue|get-acl|test-path|resolve-path|set-location|push-location|cd|sl|get-filehash|get-itemstate)$/i
export const FILE_LISTER = /^(get-childitem|gci|ls|dir|get-item)$/i

export function isSafeCommand(tokens: readonly Token[]): boolean {
  const [head, ...args] = tokens
  if (!head || head.dynamic) return false
  // bashでは \ が消えてオプションに化けるため、\ を含むオプションは通さない。
  if (args.some(({ value, dynamic }) => !dynamic && value.includes("\\") && value.replaceAll("\\", "").startsWith("-"))) return false
  const venv = LOCAL_PYTHON.exec(head.value)
  const name = (venv?.[1] ?? head.value).toLowerCase()
  if (venv) {
    if (args.some(({ dynamic }) => dynamic)) return false
    return name === "python" ? python(args) : name === "pytest" ? pytest(args) : name === "ruff" ? ruff(args) : false
  }
  if (!/^[a-z][\w.-]*$/.test(name)) return false
  if (args.some(({ dynamic }) => dynamic) && !ACCEPTS_DYNAMIC.test(name)) return false
  const check = COMMANDS.get(name) ?? COMMANDS.get(name.replace(/\.exe$/, ""))
  if (check) return check(args)
  return READ_CMDLET.test(name) && !NOT_READ.test(name) && cmdletOptions(args)
}
