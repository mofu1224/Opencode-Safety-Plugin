/**
 * 登録済みの安全な外部コマンド（OS・ネットワーク・開発ツール・CLI）。
 * 読み取り、版や使い方の表示、定型の検証だけを並べる。迷うものは載せず、モデルの審査に任せる。
 */
import { all, any, either, exact, except, none, options, sub, texts, version, type Check } from "./checks.ts"

const words = (pattern: string): Check => all(new RegExp(`^(?:${pattern})$`, "i"))
/** 決まった語で始まり、残りは記号を含まない引数。 */
const starts =
  (...lines: string[]): Check =>
  (args) => {
    const joined = texts(args)
    return lines.some((line) => {
      const head = line.split(" ")
      return head.every((word, index) => joined[index] === word) && joined.slice(head.length).every((value) => /^[\w.:/\\=,@%+~ -]*$/.test(value))
    })
  }

/** 手元や社内の相手だけ。 */
const LOCAL_HOST = String.raw`(?:localhost|127(?:\.\d+){3}|10(?:\.\d+){3}|192\.168(?:\.\d+){2}|100(?:\.\d+){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d+){2}|[A-Za-z][\w-]*)`
const localHost = words(`${LOCAL_HOST}|-[nc46aw]|-c|\\d+|-(?:ComputerName|TargetName|Port|Count|Quiet|InformationLevel|TimeoutSeconds|ErrorAction|WarningAction|Name|Type)`)

/** 取得だけのURL。Webの取得と同じ範囲で、手元のサービスは停止などを除く。 */
const isReadUrl = (value: string): boolean =>
  /^https:\/\/[A-Za-z0-9][\w.-]*(:\d+)?([/?#][^\s'"`<>|^\\@]*)?$/.test(value) ||
  (/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#][^\s'"`<>|^\\@]*)?$/.test(value) &&
    !/(shutdown|stop|delete|remove|kill|reset|restart|exit|quit|start|clear|logout|update|write|set|exec|run|eval)\b/i.test(value))

const curl: Check = (args) => {
  let urls = 0
  for (let i = 0; i < args.length; i++) {
    const value = args[i]?.value ?? ""
    const next = args[i + 1]?.value ?? ""
    if (args[i]?.glob) return false
    if (/^-[sSLfIiv46]+$/.test(value) || /^--(silent|show-error|location|fail|fail-with-body|head|include|compressed|ipv4|ipv6|no-progress-meter|http1\.1|http2)$/.test(value)) continue
    if (/^(-m|--max-time|--connect-timeout|--retry|--retry-delay|--max-redirs)$/.test(value) && /^[\d.]+$/.test(next)) i++
    else if (/^(-o|--output|-sSo|-so|-fsSo|-fso)$/.test(value) && /^(\/dev\/null|NUL|\$null)$/i.test(next)) i++
    else if (/^(-w|--write-out|-sw)$/.test(value) && /^[%{}\w\s\\:./,=-]*$/.test(next) && !/output|header_json|file/i.test(next)) i++
    else if (/^(-H|--header)$/.test(value) && /^(Accept|Accept-Language|User-Agent): [\w./*;,=+() -]+$/i.test(next)) i++
    else if (/^(-A|--user-agent)$/.test(value) && /^[\w./;,=+() -]+$/.test(next)) i++
    else if (value === "--noproxy" && /^[*\w.,-]+$/.test(next)) i++
    else if (isReadUrl(value)) urls++
    else return false
  }
  return urls > 0
}

/** Invoke-WebRequest・Invoke-RestMethod の取得だけ。 */
const webRequest: Check = (args) => {
  let urls = 0
  for (let i = 0; i < args.length; i++) {
    const { value = "", dynamic = false } = args[i] ?? {}
    if (dynamic) return false
    const next = args[i + 1]?.value ?? ""
    if (/^-(UseBasicParsing|SkipHttpErrorCheck|NoProxy)$/i.test(value) || /^-Uri$/i.test(value)) continue
    if (/^-(TimeoutSec|MaximumRedirection|RetryIntervalSec|MaximumRetryCount)$/i.test(value) && /^\d+$/.test(next)) i++
    else if (/^-Method$/i.test(value) && /^(Get|Head)$/i.test(next)) i++
    else if (/^-(ErrorAction|EA)$/i.test(value) && /^\w+$/.test(next)) i++
    else if (isReadUrl(value)) urls++
    else return false
  }
  return urls === 1
}

/** 使い方の表示。 */
const help: Check = (args) =>
  args.length >= 1 &&
  args.length <= 4 &&
  /^(--help|-h|help)$/.test(args.at(-1)?.value ?? "") &&
  args.slice(0, -1).every(({ value }) => /^[a-z][\w-]*$/.test(value) && !/^(run|exec|x|dlx|tool|start|do|env|with|activate|ssh|init|create|shell|alias|extension|eval|call)$/.test(value))

const adb: Check = (args) => {
  const rest = args[0]?.value === "-s" ? args.slice(2) : args
  return either(
    version,
    exact("devices", "devices -l", "emu avd name", "version", "get-state", "get-serialno", "shell wm size", "shell wm density", "shell uptime", "shell df", "shell id"),
    starts("shell getprop", "shell dumpsys", "shell pm list", "shell pm path", "shell ls", "shell ps", "logcat -d"),
  )(rest)
}

const sqlite: Check = (args) => {
  const values = texts(args)
  const sql = values.at(-1) ?? ""
  return (
    values[0] === "-readonly" &&
    values.slice(1, -2).every((value) => /^-(header|noheader|csv|json|column|line|box|table)$/.test(value)) &&
    /^\s*(select|pragma table_info|explain)\b/i.test(sql) &&
    !/;\s*\S|load_extension|writefile|readfile|edit\s*\(|fts3_tokenizer|\n\s*\./i.test(sql)
  )
}

const REPORT = words("status|--status|doctor|version|--version|-V|check|verify|validate|lint|test|tests|selftest|self-test|--self-test|--check|list|--list|info|--help|-h|help|--json")
const RISKY_NAME = /(uninstall|install|deploy|publish|release|delete|remove|clean|reset|wipe|push|format|purge|drop|destroy|erase|kill|stop|update|upgrade|setup|migrate|restore|sync|upload|send)/i
/** 検証用と分かる名前。 */
const VERIFY_NAME = /^(check|verify|validate|lint|test|tests|run[_-]?tests|selftest|smoke|typecheck|build)([_.-][\w-]+)?$/i
const PLAIN_ARGS = except(/^--?(fix|write|apply|delete|remove|force|clean|install|push|upload|update|overwrite|publish|yes|y|out|output|o)\b|[&|<>^%!"`;$]/i)
/** `.\` などで始まる、作業場所の中のスクリプト。中身はモデルにも見えないため、名前と引数で決める。 */
export const isLocalScript = (head: string, args: Parameters<Check>[0]): boolean => {
  if (/^\.[\\/](gradlew(\.bat)?|build\.(cmd|bat))$/i.test(head) && args.length > 0 && gradle(args)) return true
  const match = /^(?:\.[\\/])?((?:[\w.-]+[\\/])*)([\w-]+)\.(cmd|bat|ps1|sh)$/i.exec(head)
  if (!match || /(^|[\\/])\.\.([\\/]|$)/.test(match[1] as string) || !/[\\/]/.test(head)) return false
  const name = match[2] as string
  if (RISKY_NAME.test(head) || !PLAIN_ARGS(args)) return false
  if (VERIFY_NAME.test(name)) return args.every(({ value }) => !RISKY_NAME.test(value))
  return args.length >= 1 && args.length <= 2 && REPORT(args)
}
/** `python tools/check_x.py` のような検証用のスクリプト。 */
export const isVerifyPython: Check = ([script, ...args]) => {
  const match = /^(?:\.[\\/])?((?:[\w-]+[\\/])*)([\w-]+)\.py$/.exec(script?.value ?? "")
  return match !== null && VERIFY_NAME.test(match[2] as string) && !/^build/i.test(match[2] as string) && !RISKY_NAME.test(match[2] as string) && PLAIN_ARGS(args) && args.every(({ value }) => !RISKY_NAME.test(value))
}

const gradle: Check = either(version, words(":?(?:[\\w-]+:)*(?:test|check|lint|assemble|build|compile|tasks|dependencies|projects)\\w*|--offline|--console=plain|--no-daemon|--stacktrace|-q|--quiet|--info"))

/** 版の表示だけを許可する道具。 */
const VERSION_ONLY =
  "bun deno rustc rustup java javac kotlin kotlinc ruby perl php lua luajit swift swiftc zig gcc g++ clang clang++ cmake ninja make gradle mvn ant ghc dart flutter pwsh powershell conda mamba poetry pipx hatch tox nox pre-commit hf ollama blender exiftool ffmpeg ffplay magick openssl ssh tar gzip 7z zstd psql mysql redis-server mongod kubectl helm terraform tofu aws az gcloud code cursor vim nvim nano tmux screen zsh bash fish claude codex agy yarn corepack volta fnm mise asdf pyenv rbenv nvcc cl msbuild devenv unity godot obs audacity vlc mpv yt-dlp aria2c wget rclone rsync syncthing gitleaks trivy syft grype cosign act hadolint shellcheck shfmt stylua taplo typos just task biome dprint oxlint swc esbuild vite webpack rollup parcel turbo nx lerna wrangler vercel netlify firebase supabase heroku fly flyctl railway tailwindcss sass lessc postcss pandoc typst latexmk xelatex pdflatex qpdf pdftotext gs inkscape gimp convert"
const HELP_ONLY =
  "gh codex claude agy opencode docker cargo uv winget brew ollama tailscale ffmpeg ffprobe rg jq ruff pytest tsc eslint prettier hf dotnet go npm pnpm poetry pipx conda kubectl helm terraform gitleaks yt-dlp pandoc code just biome mypy pyright black isort node python python3 pwsh sqlite3"

const rows: readonly (readonly [string, Check])[] = [
  // Windows
  ["chcp", words("65001|932|437")],
  ["cls clear driverquery getmac quser ver vol hostnamectl timedatectl w who groups nproc lscpu lsmod vm_stat sw_vers locale free", none],
  ["sw_vers", words("-?-(?:productName|productVersion|buildVersion)")],
  ["free", words("-[hmgb]+")],
  ["lsblk lspci lsusb", words("-[a-zA-Z]+")],
  ["query", exact("user", "session")],
  ["arp", words("-a|-n")],
  ["route", exact("print", "-n")],
  ["powercfg", words("/l|/list|-list|/getactivescheme|/a|/availablesleepstates|/q|/query")],
  ["wevtutil", starts("el", "gl", "gli")],
  ["netsh", (args) => /^(interface|int|advfirewall|http|winhttp)$/i.test(args[0]?.value ?? "") && args.some(({ value }) => /^show$/i.test(value)) && all(/^(?!(set|add|delete|reset|import|export|dump|exec)$)[\w=.:-]+$/i)(args)],
  ["winget", either(exact("upgrade", "source list"), sub({ list: any, search: any, show: any, "--version": none, "--info": none }))],
  ["scoop choco", sub({ list: any, search: any, info: any, status: none, "--version": none })],
  ["ping tracert traceroute nslookup dig host test-connection test-netconnection tnc resolve-dnsname", localHost],
  ["tailscale", either(exact("version", "netcheck", "serve status", "serve status --json", "funnel status", "dns status"), sub({ status: words("[\\w.-]+"), ip: words("-[146]|[\\w.-]+"), ping: words("-{1,2}[ct]\\w*|\\d+s?|--timeout|[\\w.-]+") }))],
  ["adb", adb],
  // macOS・Linux
  ["system_profiler", words("SP\\w+|-json|-xml|-detailLevel|mini|basic|full")],
  ["sysctl", words("-[an]|[a-z][\\w.]*")],
  ["diskutil", sub({ list: any, info: any, apfs: sub({ list: any }) })],
  ["pmset", starts("-g")],
  ["launchctl", sub({ list: any })],
  ["mdfind mdls otool nm lipo strings", except(/^-(thin|extract|create|remove|replace|output|o$)|[*?[]/)],
  ["xcode-select", exact("-p", "--print-path", "--version")],
  ["xcodebuild", exact("-version", "-list", "-showsdks")],
  ["xcrun", either(version, starts("--find", "--show-sdk-path", "simctl list"))],
  ["codesign", (args) => /^(-dv+|-d|--display|--verify|-v+)$/.test(args[0]?.value ?? "") && except(/^(-s$|--sign|-f$|--force|--remove)/)(args)],
  ["spctl", starts("--assess", "-a", "--status")],
  ["plutil", starts("-p", "-lint")],
  ["scutil", exact("--get ComputerName", "--get HostName", "--get LocalHostName", "--dns", "--proxy", "--nwi")],
  ["networksetup", (args) => /^-(list|get)\w+$/.test(args[0]?.value ?? "") && all(/^[\w -]+$/)(args)],
  ["ifconfig", words("-a|[a-z]+\\d+")],
  ["csrutil fdesetup", exact("status")],
  ["softwareupdate", exact("--list", "-l", "--history")],
  ["crontab", exact("-l")],
  ["top", (args) => /^(-l\s?1|-bn1|-b -n 1|-l 1 -n \d+)$/.test(texts(args).join(" "))],
  ["journalctl", except(/^--(rotate|vacuum|flush|sync|relinquish|update-catalog|setup-keys|cursor-file)/)],
  ["systemctl", (args) => /^(status|list-\w[\w-]*|is-\w+|show|cat)$/.test(texts(args).filter((value) => !value.startsWith("-"))[0] ?? "") && all(/^(-l|--no-pager|--all|--user|--full|-n|--(type|state|property|lines|output)=[\w,.-]+|[\w][\w.@:*-]*)$/)(args)],
  ["apt apt-cache", sub({ list: any, show: any, search: any, policy: any, depends: any, rdepends: any })],
  ["dpkg", (args) => /^-[lLsS]$/.test(args[0]?.value ?? "")],
  ["pacman", (args) => /^-(Q\w*|Ss|Si)$/.test(args[0]?.value ?? "")],
  ["snap flatpak", sub({ list: any, info: any, "--version": none })],
  ["ip", (args) => /^(-br |-4 |-6 |-c )*(a|addr|address|l|link|r|route|neigh)( show( [\w.]+)?)?$/.test(texts(args).join(" "))],
  ["seq expr cal rev tac paste comm fold fmt expand unexpand cksum sha1sum sha224sum sha384sum sha512sum b2sum zcat hexdump column join", except(/^--?(o$|output)|[*?[]/)],
  ["xxd", (args) => options("bceglpsu")(args) && args.filter(({ value }) => !/^(-|\d+$|0x)/.test(value)).length <= 1],
  ["tar", (args) => /^-?t[zjJv]*f$/.test(args[0]?.value ?? "") && args.slice(1).every(({ value }) => !value.startsWith("-"))],
  ["unzip", (args) => /^-(l|v|t|Z1?)$/.test(args[0]?.value ?? "") && args.slice(1).every(({ value }) => !value.startsWith("-"))],
  ["zipinfo", except(/^--?o/)],
  ["7z 7za", (args) => /^[lt]$/.test(args[0]?.value ?? "") && except(/^-(o|w|p)/)(args)],
  ["gzip", starts("-l", "-t")],
  // 取得
  ["curl", curl],
  ["invoke-webrequest invoke-restmethod iwr irm", webRequest],
  // 開発の道具
  ["docker podman", either(version, exact("context ls", "volume ls", "network ls", "container ls", "container ls -a", "image ls", "system df", "compose ps", "compose ls", "compose version", "buildx ls", "stats --no-stream"), sub({ ps: any, images: any, version: none, info: none, logs: any, top: any, history: any, port: any }))],
  ["kubectl", either(exact("version --client", "config current-context", "cluster-info"), sub({ get: except(/^(-o|--output)|secret/i), describe: except(/secret/i), logs: any, "api-resources": any, explain: any, top: any }))],
  ["helm", sub({ list: any, status: any, history: any, search: any, version: any, lint: any })],
  ["terraform tofu", sub({ version: none, validate: all(/^(-json|-no-color)$/), fmt: (args) => args.some(({ value }) => value === "-check") && all(/^(-check|-diff|-recursive|-no-color|[\w./\\-]+)$/)(args), providers: none })],
  ["gitleaks", sub({ version: none, detect: except(/^(-r$|--report|-b$|--baseline|-f$)/), git: except(/^(-r$|--report|-b$|--baseline|-f$)/), dir: except(/^(-r$|--report|-b$|--baseline|-f$)/) })],
  ["ffprobe", except(/^-(o$|report|print_filename|dump)|^(?!https?:|[A-Za-z]:)\w+:/i)],
  ["ffmpeg", words("-hide_banner|-encoders|-decoders|-codecs|-formats|-filters|-hwaccels|-devices|-protocols|-pix_fmts|-sample_fmts|-layouts|-buildconf|-version")],
  ["magick", (args) => args[0]?.value === "identify" && except(/^-(write|set|define)/)(args)],
  ["identify mediainfo", except(/^--?(write|log|output)/i)],
  ["sqlite3", sqlite],
  ["make", (args) => args.some(({ value }) => !value.startsWith("-")) && words("test|tests|check|lint|typecheck|build|-s|-q|--silent")(args)],
  ["gradle", gradle],
  ["mvn", either(version, words("test|verify|compile|package|validate|dependency:tree|-q|-B|-o|--batch-mode|--offline"))],
  ["yarn bun", sub({ test: none, run: words("test|lint|build|check|typecheck"), list: any, why: any, outdated: none, pm: exact("ls") })],
  ["deno", sub({ lint: all(/^[\w./\\-]*$/), check: all(/^[\w./\\-]+$/), fmt: (args) => args[0]?.value === "--check" && all(/^(--check|[\w./\\-]+)$/)(args), info: none })],
  ["pyright", (args) => except(/^(-w$|--watch|--createstub|--venv)/)(args) && args.every(({ value }, index) => !/^--pythonpath/.test(value) || (value === "--pythonpath" && /^(\.[\\/])?[\w.]*venv[\\/](Scripts|bin)[\\/]python3?(\.exe)?$/.test(args[index + 1]?.value ?? "")))],
  ["mypy flake8 pylint bandit vulture pyflakes pycodestyle pydocstyle", except(/^(--config|--python-exec|--install-types|--cache-dir|--\w+-report|-o$|--output|--rcfile|--load-plugins|--init-hook|--pythonpath|-p$|--project|--exit-zero-o)/)],
  ["black isort", except(/^(--config|--settings|--stdin|-c$|--code|--src)/)],
  ["pip-audit pip_audit", except(/^(--fix|-o$|--output|--cache-dir=[A-Za-z]:|--require)/)],
  ["shellcheck hadolint markdownlint stylelint cspell knip depcheck actionlint yamllint typos oxlint", except(/^(--fix|--write|-w$|--config|-c$|--custom|--plugin|-o$|--output|--rcfile|--external)/)],
  ["biome", sub({ check: except(/^--(write|apply|fix|unsafe|config)/), lint: except(/^--(write|apply|fix|unsafe|config)/), ci: except(/^--config/) })],
  ["poetry", sub({ show: any, check: none, env: exact("info", "list"), version: none })],
  ["pipx rustup nvm fnm volta mise pyenv conda", either(exact("list", "ls", "show", "toolchain list", "target list", "component list", "current", "versions", "version", "info", "env list"))],
  ["hf", either(exact("env", "version", "cache ls", "cache scan", "auth whoami"), sub({ models: (args) => args[0]?.value === "list" || args[0]?.value === "info", datasets: (args) => args[0]?.value === "list" || args[0]?.value === "info" }))],
  ["opencode", exact("debug skill", "debug skill --pure", "debug paths", "debug agent")],
  ["claude codex", exact("auth status", "auth status --text")],
  ["code", exact("--list-extensions", "--list-extensions --show-versions", "--status")],
  ["codex", exact("mcp list", "mcp list --json", "plugin list", "doctor --summary --ascii --no-color", "login status", "features list", "exec --help", "app-server daemon version")],
  ["claude", exact("mcp list", "plugin list", "plugin marketplace list")],
  ["agy", exact("mcp list", "plugin list", "models", "version")],
  ["obsidian", (args) => {
    const rest = /^vault=/.test(args[0]?.value ?? "") ? args.slice(1) : args
    return /^(help|vaults|vault|version|read|search|search:context|files|folders|file|folder|tags|tag|links|backlinks|outline|properties|property:read|tasks|recents|aliases|orphans|deadends|unresolved|wordcount|bases|templates|plugins|themes|snippets|hotkeys|commands)$/.test(rest[0]?.value ?? "") && all(/^[^&|<>^%!"`]*$/)(rest)
  }],
  ["ollama", sub({ list: none, ls: none, ps: none, show: any, "--version": none })],
  ["yt-dlp", exact("--version", "--list-extractors")],
  ["syncthing", exact("--version", "version")],
]

const merged = new Map<string, Check>()
const add = (names: string, check: Check) => {
  for (const name of names.split(" ")) {
    const known = merged.get(name)
    merged.set(name, known ? either(known, check) : check)
  }
}
for (const [names, check] of rows) add(names, check)
add(VERSION_ONLY, version)
add(HELP_ONLY, help)
export const TOOLS: ReadonlyMap<string, Check> = merged
