import { all, any, either, exact, except, isOption, none, options, sub, texts, version, type Check } from "./checks.ts"
import type { Token } from "./parse.ts"
import { isLocalScript, isVerifyPython, TOOLS } from "./tools.ts"

/** ファイルの中身を出すもの。隠しファイルまで広く読む書き方は通さない。 */
const CODE = String.raw`\.(?:tsx?|jsx?|[mc]?[jt]s|py|cs|rs|go|java|kt|c|cc|cpp|h|hpp|md|css|scss|html|vue|svelte|sh|psm?1|bat|cmd|lua|shader|hlsl|glsl|cginc|uxml|uss|asmdef|log|rb|php|swift|kts|gradle|proto|sql|scala|dart|exs?|jl|r|less|sass|astro|mdx|svg|csv|rst|tex|diff|patch)`
const BROAD = new RegExp(`[*?[](?!.*${CODE}$)`, "i")
/** ワイルドカードは、ソースコードなどの拡張子で絞ったものだけ。 */
export const isNarrow = (value: string): boolean => new RegExp(`\\*${CODE}$`, "i").test(value)
/** 変数に続く、広いワイルドカード。 */
const broadSuffix = (value: string) => /[\\/][^\\/]*[*?][^\\/\s|]*$/.test(value) && !isNarrow(value.replace(/["')]+$/, ""))
const reader: Check = (args) => args.every(({ value, dynamic }) => (dynamic ? !broadSuffix(value) : !BROAD.test(value)))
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
    if (isPath && (dynamic ? broadSuffix(value) : BROAD.test(value))) return false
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
  /^(\d+(,(\+?\d+|\$))?p;?)+$|^\/[^\/]+\/(,(\/[^\/]+\/|\+\d+|\$))?p$/.test(args[1]?.value ?? "") &&
  args.slice(2).every(({ value, glob }) => !glob && !isOption(value))
const rg = except(/^--(pre|hostname-bin|search-zip|hidden|no-ignore|unrestricted)|^-[a-zA-Z.]*[zu.]/)
const jq: Check = (args) =>
  args.every(({ value, glob }) => !glob && !/env|input|import|include|getpath\(\[?"env/i.test(value) && !/^(-[a-zA-Z]*[fL]|--from-file|--rawfile|--slurpfile)/.test(value))

const GIT_LONG = new Set(
  "short branch porcelain oneline stat shortstat numstat name-only name-status cached staged graph all decorate format pretty date author since until follow abbrev-ref show-toplevel show-current verify is-inside-work-tree git-dir list contains merged no-merged verbose others exclude-standard modified deleted max-count no-color no-pager no-ext-diff no-textconv check word-diff ignore-all-space ignore-cr-at-eol ignore-space-at-eol diff-filter reverse first-parent merges no-merges abbrev-commit quiet heads tags remotes left-right count cherry-pick unified summary ignored untracked-files grep find-renames raw patch no-patch full-history topo-order date-order ignore-blank-lines minimal patience histogram function-context binary full-index skip not branches simplify-by-decoration boundary children parents symbolic-full-name is-bare-repository is-shallow-repository git-common-dir show-cdup points-to sort column omit-empty show-pulls walk-reflogs name long directory killed recurse-submodules ignore-submodules ahead-behind find-copies color color-words compact-summary cc exit-code src-prefix dst-prefix no-prefix inter-hunk-context all-match invert-grep regexp-ignore-case perl-regexp extended-regexp fixed-strings use-mailmap cherry cherry-mark cherry-pick left-only right-only abbrev root line-porcelain incremental show-email show-name show-number disk-usage exclude object-only full-tree full-name deduplicate no-index no-renames line-number files-with-matches ignore-case word-regexp heading break and or max-depth committer shortstat absolute-git-dir show-prefix error-unmatch stage eol dirstat".split(" "),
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
    else if (rest[0]?.value === "-c" && /^(core\.(quotepath|safecrlf|autocrlf|fsmonitor)=(false|off|0)|color\.ui=(false|never|always)|core\.pager=cat|log\.showsignature=false|i18n\.\w+=utf-?8)$/i.test(rest[1]?.value ?? "")) rest = rest.slice(2)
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
    "ls-remote": all(/^(origin|upstream|--heads|--tags|--refs|-h|-t|-q|HEAD|main|master|refs\/[\w./*-]+)$/),
    "name-rev": gitOptions, cherry: gitOptions, "range-diff": gitOptions, whatchanged: gitOptions, "diff-tree": gitOptions, "diff-index": gitOptions, "diff-files": gitOptions,
    "check-ref-format": gitOptions, "check-attr": all(/^(-a|--all|--|[^-].*)$/), "verify-commit": all(/^(-v|[\w./~^-]+)$/), "verify-tag": all(/^(-v|[\w./~^-]+)$/),
    // -O は束ねた形でも外部コマンドを起動する。
    grep: (tail) => gitOptions(tail) && tail.every(({ value }) => !isOption(value) || value.startsWith("--") || /^-[a-zA-NP-Z]+[0-9]*$/.test(value)) && !tail.some(({ value }) => value === "--no-index"),
    "symbolic-ref": all(/^(HEAD|--short|-q|refs\/remotes\/origin\/HEAD)$/), fsck: all(/^(--no-dangling|--full|--no-progress|--connectivity-only)$/),
    lfs: sub({ "ls-files": all(/^(-[las]|--\w+|[\w./-]+)$/), status: none, version: none, env: none }), "sparse-checkout": sub({ list: none }), rerere: sub({ status: none }), notes: sub({ list: none, show: none }), bisect: sub({ log: none }), version: none,
    init: all(/^(-q|--quiet|-b|main|master|\.|[A-Za-z][\w-]*)$/),
    pull: (tail) => tail[0]?.value === "--ff-only" && tail.length <= 3 && all(/^(--ff-only|[A-Za-z][\w./-]*)$/)(tail),
    "check-ignore": all(/^(-v|[^-].*)$/),
    "count-objects": all(/^-[vH]+$/),
    reflog: (tail) => tail.length === 0 || (/^(show|-\d+)$/.test(tail[0]?.value ?? "") && gitOptions(tail)),
    branch: either(all(/^(-a|-r|-v|-vv|-l|-avv|-av|-rv|--list|--show-current|--all|--remotes|--verbose|--no-color|--sort=-?\w+|--format=.*)$/), (tail) => /^(--list|--contains|--merged|--no-merged|--points-at)$/.test(tail[0]?.value ?? "") && tail.length <= 2 && !isOption(tail[1]?.value ?? "x")),
    tag: (tail) => tail.length === 0 || (/^(--contains|--points-at|--merged)$/.test(tail[0]?.value ?? "") && tail.length === 2 && !isOption(tail[1]?.value ?? "-")) || (/^(-l|--list|-n\d*)$/.test(tail[0]?.value ?? "") && all(/^(-[ln]\d*|--list|[^-].*)$/)(tail)),
    remote: (tail) => tail.length === 0 || (tail.length === 2 && /^(show|get-url)$/.test(tail[0]?.value ?? "") && /^[\w-]+$/.test(tail[1]?.value ?? "")) || (tail.length === 1 && /^(-v|--verbose)$/.test(tail[0]?.value ?? "")),
    stash: (tail) => tail[0]?.value === "list" ? tail.length === 1 : tail[0]?.value === "show" && all(/^(show|-p|--stat|--name-only|--name-status|stash@\{\d+\}|\d+)$/)(tail),
    worktree: (tail) => tail.length >= 1 && tail[0]?.value === "list" && all(/^(list|--porcelain)$/)(tail),
    submodule: (tail) => tail.length === 1 && tail[0]?.value === "status",
    config: (tail) =>
      (tail.length === 1 && /^(user\.(name|email)|core\.\w+|init\.defaultbranch|pull\.rebase|push\.default)$/i.test(tail[0]?.value ?? "")) ||
      (tail.length === 2 && /^--(global|local|system)$/.test(tail[0]?.value ?? "") && /^(user\.(name|email)|core\.\w+|init\.defaultbranch)$/i.test(tail[1]?.value ?? "")) ||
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
    fetch: (tail) => tail.length === 0 || (tail.length <= 4 && all(/^(origin|upstream|--all|-q|--quiet|--tags|--no-tags|main|master|dev|develop)$/)(tail)),
  }))(rest)
}

// プロジェクトの検証コマンド。実行する内容はモデルにも見えないため、定型のものはモデルを通さない。
const SCRIPTS = /^((test|lint|build|check|typecheck|type-check|types|tsc|validate|verify|compile|coverage|format|fmt)(:(?!.*(deploy|publish|release|push|clean|reset|prod))[\w:-]+)?|format:check|format-check)$/
const RELATIVE_DIR = /^(?:\.[\\/])?[A-Za-z][\w-]*(?:[\\/][A-Za-z][\w-]*)*$/
const npmRead = except(/^(--(registry|userconfig|globalconfig|prefix|node-options|script-shell|call|cache|logs-dir)|-c$)/)
const pipRead = all(/^([^-].*|--(outdated|not-required|user|local|format=\w+|format|files|verbose)|-[voul])$/)
const npm: Check = either(
  version,
  sub({
    audit: (args) => all(/^(--prefix|[A-Za-z][\w\\/-]*|--json|--production|--omit=dev|--audit-level=\w+)$/)(args) && args[0]?.value !== "fix" && args.every(({ value }) => value !== "fix" && value !== "signatures"), doctor: none, ping: none, fund: none, search: npmRead, query: npmRead, pkg: (args) => args[0]?.value === "get" && npmRead(args),
    pack: (args) => args.some(({ value }) => value === "--dry-run") && all(/^(--dry-run|--json|--silent)$/)(args),
    // 固定済みの依存の導入だけ（新しいパッケージの指定は審査する）。
    ci: all(/^(--ignore-scripts|--no-audit|--no-fund|--silent|--legacy-peer-deps|--prefer-offline|--offline)$/),
    install: all(/^(--ignore-scripts|--no-audit|--no-fund|--silent|--legacy-peer-deps|--prefer-offline|--offline|--frozen-lockfile)$/),
    ls: npmRead, list: npmRead, view: npmRead, info: npmRead, outdated: npmRead, explain: npmRead, root: none, prefix: none, why: npmRead,
    test: all(/^(-s|--silent)$/),
    t: none,
    run: (args) => {
      const at = args.findIndex(({ value }) => value === "--prefix")
      if (at >= 0 && !RELATIVE_DIR.test(args[at + 1]?.value ?? "")) return false
      const rest = at < 0 ? args : args.filter((_, index) => index !== at && index !== at + 1)
      if (rest.length === 0) return at < 0
      const names = rest.filter(({ value }) => !isOption(value))
      return names.length === 1 && SCRIPTS.test(names[0]?.value ?? "") && all(/^(-s|--silent|[^-].*)$/)(rest)
    },
  }),
)
const pytestArgs = except(/^(--basetemp(?!=(\.[\\/])?\.cache[\\/][\w-]+$)|-p$|-p\w|-c$|--rootdir|--confcutdir|-o$|--override|--pastebin|--junit|--html|--report-log|--pdb|--debug)/)
/** `-p no:…` はプラグインを外すだけ。 */
const pytest: Check = (args) => pytestArgs(args.filter(({ value }, index) => !(value === "-p" && /^no:\w+$/.test(args[index + 1]?.value ?? "")) && !(args[index - 1]?.value === "-p" && /^no:\w+$/.test(value))))
const tsc: Check = either(version, (args) => args.some(({ value }) => /^--noEmit$/i.test(value)) && all(/^(--noEmit|-p|--project|--pretty|false|true|--skipLibCheck|--strict|[\w./\\-]+\.(json|ts|tsx))$/i)(args))
const eslint = except(/^(-c$|--config|--rulesdir|--resolve-plugins|--plugin|--parser|-o$|--output|-f$|--format$|--cache-l|--ext-config|--stdin)/)
// 整形は、内容の意味を変えない。
const ruff = either(version, sub({ check: except(/^(--config|-o$|--output-file|--cache-dir|--watch|--unsafe|--add-noqa)/), format: except(/^--(config|cache-dir|stdin)/), version: none, rule: any, linter: none }))
const prettier: Check = either(version, (args) => args.some(({ value }) => /^(--check|-c|--list-different|-l|--write|-w)$/.test(value)) && except(/^(--config|--plugin|--ignore-path)/)(args))
const npx: Check = ([first, ...rest]) => {
  if (first && /^(--yes|-y)$/.test(first.value)) {
    const [name, ...tail] = rest
    // 公式の名前だけ。取得するだけのものと静的検査。
    if (/^pyright(@[\w.-]+)?$/.test(name?.value ?? "")) return (TOOLS.get("pyright") as Check)(tail)
    if (/^defuddle(@[\w.-]+)?$/.test(name?.value ?? "")) return tail[0]?.value === "parse" && /^https:\/\/[\w.-]+(\/[\w./%~+-]*)?$/.test(tail[1]?.value ?? "") && all(/^(--md|-m|--markdown|--json|-j|-p|--property|title|description|domain)$/)(tail.slice(2))
    return false
  }
  const start = first && /^--(no-install|no)$/.test(first.value) ? rest : first ? [first, ...rest] : []
  const tool = TOOLS.get(start[0]?.value ?? "")
  if (tool && /^(pyright|biome|stylelint|markdownlint|knip|depcheck|cspell|oxlint)$/.test(start[0]?.value ?? "")) return tool(start.slice(1))
  return sub({ tsc, eslint, prettier, vitest: (args) => args[0]?.value === "run" && except(/^(-c$|--config|--outputFile|--root|-r$|--dir)/)(args), playwright: either(version, (args) => args[0]?.value === "test" && except(/^(-c$|--config|--output|-o$|--update|-u$|--ui|--headed|--debug)/)(args)), "@playwright/cli": version })(start)
}
const python: Check = either(version, (args) => {
  let rest = [...args]
  while (/^-(B|u|I|s|E|P|Xutf8)$/.test(rest[0]?.value ?? "") || (/^-X$/.test(rest[0]?.value ?? "") && /^(utf8|dev|importtime)$/.test(rest[1]?.value ?? ""))) rest = rest.slice(rest[0]?.value === "-X" ? 2 : 1)
  if (isVerifyPython(rest)) return true
  if (rest[0]?.value !== "-m") return false
  const tool = TOOLS.get(rest[1]?.value ?? "")
  if (tool && /^(flake8|pylint|bandit|vulture|pyflakes|pycodestyle|pydocstyle|black|isort|pip_audit|mypy|pyright)$/.test(rest[1]?.value ?? "")) return tool(rest.slice(2))
  if (/^[a-z_]\w*(\.\w+)*$/.test(rest[1]?.value ?? "") && !/install|delete|remove|deploy|publish|clean|http/i.test(rest[1]?.value ?? "") && rest.length >= 3 && all(/^(--help|--version|status|doctor|--json)$/)(rest.slice(2))) return true
  return sub({
    pytest, ruff, mypy: except(/^(--config|--python-exec|--install-types|--cache-dir|--\w+-report)/), pyright: except(/^(-p$|--project|--pythonpath)/),
    py_compile: all(/^[^-]/), compileall: all(/^(-q|[^-].*)$/), unittest: all(/^(discover|-[vsqptkbf]|[\w./\\*-]+)$/), "json.tool": (tail) => tail.length <= 1 && all(/^[^-]/)(tail),
    pip: sub({ list: pipRead, show: pipRead, freeze: pipRead, check: none, "--version": none, index: all(/^(versions|[\w.-]+)$/), debug: none, inspect: none }),
    site: none, platform: none, sysconfig: none, tabnanny: all(/^[^-]/), dis: all(/^[^-]/), coverage: sub({ report: all(/^(-m|--skip-covered|--sort=\w+)$/) }),
  })(rest.slice(1))
})
const node: Check = either(version, (args) => args[0]?.value === "--check" && args.length === 2 && !isOption(args[1]?.value ?? "-"), (args) =>
  args[0]?.value === "--test" && args.every(({ value }, index) => args[index - 1]?.value === "--test-name-pattern" || /^(--test|--test-reporter=(spec|dot|tap)|--test-name-pattern(=.*)?|--test-timeout=\d+|--test-concurrency=\d+|(?!-)(.*[\\/])?tests?[\\/].*|(.*[\\/])?test[_-][\w.*-]+\.[cm]?[jt]s|.*\.(test|spec)\.\w+)$/.test(value)))
const cargo = either(version, sub({ test: except(/^(--config|--target-dir|--manifest|-Z|--out-dir)/), build: except(/^(--config|--target-dir|--out-dir|-Z|--artifact)/), check: except(/^(--config|--target-dir|-Z)/), clippy: except(/^(--config|--target-dir|-Z|--fix)/), fmt: except(/^--(config|manifest)|^--$/), fetch: none, doc: all(/^--no-deps$/), search: any, audit: none, tree: except(/^--(config|manifest)/), metadata: except(/^--(config|manifest)/) }))
const go = either(version, sub({ version: none, list: except(/^-(exec|toolexec|overlay|mod)/), test: except(/^-{1,2}(exec|toolexec|o$|overlay|modfile|c$|.*profile|trace|outputdir)/), build: (args) => except(/^-{1,2}(exec|toolexec|o$|o=|overlay|modfile)/)(args), vet: except(/^-{1,2}(vettool|toolexec|overlay)/), env: all(/^[A-Z]+$/), fmt: all(/^[\w./]+$/), doc: any, mod: sub({ download: none, verify: none, graph: none, why: any }) }))
const dotnet = either(version, sub({ restore: all(/^(--nologo|-v|[mq]|minimal|quiet|[\w./\\-]+\.(sln|slnx|csproj))$/i), list: except(/^--(config|source)/), nuget: exact("list source"),  "--info": none, "--list-sdks": none, "--list-runtimes": none, build: all(/^(-c|--configuration|Debug|Release|--nologo|--no-restore|-v|[mq]|minimal|quiet|[\w./\\-]+\.(sln|slnx|csproj))$/i), test: all(/^(-c|--configuration|Debug|Release|--nologo|--no-restore|--no-build|-v|[mq]|minimal|quiet|[\w./\\-]+\.(sln|slnx|csproj))$/i) }))
/** 取得だけ。送信の指定があれば通さない。 */
const ghApi: Check = (args) =>
  /^\/?(repos|orgs|users?|search|rate_limit|gists|notifications|licenses)\b[\w./{}?=&:%+-]*$/.test(args[0]?.value ?? "") &&
  !/token|secret|key/i.test(args[0]?.value ?? "") &&
  args.slice(1).every(({ value }, index, rest) => !/env/i.test(value) && (/^(--paginate|-q|--jq|--silent|-i|--include)$/.test(value) || /^(-q|--jq)$/.test(rest[index - 1]?.value ?? "")))
const READ_GH = either(version, exact("status", "extension list", "alias list", "org list", "cache list", "variable list", "auth status", "gist list", "project list"), (args) => {
  const [group, action] = texts(args)
  if (group === "api") {
    // 取得と明示したもの。値は固定の文字だけ。
    const at = args.findIndex(({ value }) => /^(-X|--method)$/.test(value))
    if (at < 0) return ghApi(args.slice(1))
    if (args[at + 1]?.value !== "GET" || args.filter(({ value }) => /^(-X|--method)/.test(value)).length !== 1) return false
    const rest = args.filter((_, index) => index !== at && index !== at + 1)
    return ghApi(rest.slice(1).filter(({ value }, index, list) => !(/^(-f|--raw-field)$/.test(value) && /^\w+=[\w.:/ -]+$/.test(list[index + 1]?.value ?? "")) && !(/^(-f|--raw-field)$/.test(list[index - 1]?.value ?? "") && /^\w+=[\w.:/ -]+$/.test(value))))
  }
  if (group === "search") return /^(repos|issues|prs|code|commits)$/.test(action ?? "") && except(/^(-w$|--web)/)(args)
  if (args.some(({ value }) => /^--web|env/i.test(value) || (value === "-w" && !(group === "run" && action === "list")))) return false
  return (/^(pr|issue|run|repo|release|workflow|label|ruleset)$/.test(group ?? "") && /^(view|list|status|checks|diff|watch)$/.test(action ?? "")) || (group === "auth" && action === "status" && args.length === 2)
})

/** 変数へ書き出すオプション。固定とみなした変数を差し替えられる。 */
export const VARIABLE_OUTPUT = /^-(ov|outv\w*|pv|pipelinev\w*|ev|errorv\w*|wv|warningv\w*|iv|informationv\w*|sv|sessionv\w*)(:|$)/i
const cmdletOptions: Check = (args) =>
  args.every(({ value, quoted, dynamic }) => dynamic || quoted || !isOption(value) || (/^-[A-Za-z]\w*:?(\$(true|false))?$|^-\d+$/.test(value) && !/^-(com$|comp$|compu|cim|cn$|cr)/i.test(value) && !VARIABLE_OUTPUT.test(value)))
const SAFE_MEMBERS = /^(Name|FullName|Length|LastWriteTime|Extension|BaseName|Directory|DirectoryName|Count|Id|ProcessName|Path|Line|LineNumber|Value|Status|Trim|ToString|ToLower|ToUpper|CommandLine|Message|Source|Version)$/i
const forEach: Check = (args) => {
  if (args.length === 1 && SAFE_MEMBERS.test(args[0]?.value ?? "")) return true
  return args.length > 0 && args.every(({ value }) => value === "{block}" || /^-(Begin|Process|End)$/i.test(value))
}
/** ディレクトリの作成。 */
const newItem: Check = (args) =>
  args.some(({ value }, index) => /^-ItemType$/i.test(value) && /^Directory$/i.test(args[index + 1]?.value ?? "")) &&
  args.filter(({ value }) => /^-(ItemType|Type)$/i.test(value)).length === 1 &&
  args.every(({ value, dynamic, path }) => (!dynamic || (path && !/hooks/i.test(value))) && (!isOption(value) || /^-(ItemType|Force|Path|Name)$/i.test(value)))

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
  ["sort", (args) => options("bdfghnrRuVkt", ["numeric-sort", "reverse", "unique", "key"])(args) || args.every(({ value, glob, dynamic }) => dynamic || (!glob && (!isOption(value) || /^-(Property|Desc\w*|Unique|Top|Bottom|Stable|\d+)$/i.test(value))))],
  ["uniq", options("cdiu", ["count"], { positional: 0 })],
  ["tree", options("adfihLIDs", ["du", "dirsfirst", "noreport"])],
  ["mkdir", all(/^(-p|[^-].*)$/)],
  ["rg", rg],
  ["jq", jq],
  ["find", find],
  ["sed", sed],
  ["clear-host", none],
  ["import-csv", (args) => reader(args) && cmdletOptions(args)],
  ["gps gsv gp gl gm gcm gu", cmdletOptions],
  ["get-winevent new-timespan new-guid get-random join-string wait-process", cmdletOptions],
  ["date", all(/^(-u|\+.*|-I\w*)$/)],
  ["ps", (args) => args.length === 0 || (args.length === 1 && /^(aux|-ef|-e|-A)$/.test(args[0]?.value ?? "")) || (args.length === 2 && args[0]?.value === "-p" && /^\d+$/.test(args[1]?.value ?? ""))],
  ["nvidia-smi", all(/^(-L|-q|-i|--(query-gpu|query-compute-apps|format|id)=.*|[\w.]+)$/)],
  ["ipconfig", all(/^\/all$/i)],
  ["schtasks", (args) => /^\/query$/i.test(args[0]?.value ?? "") && all(/^(\/query|\/fo|\/tn|\/v|\/nh|list|table|csv|[^/].*)$/i)(args)],
  ["sc", sub({ query: any, queryex: any, qc: any })],
  ["reg", sub({ query: any })],
    ["brew", sub({ list: any, info: any, outdated: any, "--version": none, "--prefix": any })],
    ["defaults", sub({ read: any })],
    ["wsl", all(/^(-l|-v|--list|--verbose|--status|--version|-q|--quiet|--online|-o)$/)],
    ["opencode", either(version, exact("agent list", "session list", "plugin list", "stats", "mcp ls"), sub({ models: any, service: sub({ status: none }), mcp: sub({ list: none }), auth: sub({ list: none }), api: ([method, path, ...rest]) => method?.value === "get" && path !== undefined && rest.length === 0 && /^\/api\/(info|plugin|model|integration|agent|provider|session|project|mcp|command|skill|location|permission)([/?][\w=&?/%.:\\[\]-]*)?$|^\/openapi\.json$/.test(path.value) }))],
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
  ["uv", either(version, exact("sync", "sync --frozen", "sync --locked", "lock --check", "cache dir", "cache size", "tool list", "pip check"), sub({ tree: pipRead, version: none, pip: sub({ list: pipRead, show: pipRead, freeze: pipRead, check: none, tree: pipRead }), python: sub({ list: pipRead, find: pipRead }), tool: ([first, ...rest]) => first?.value === "run" && sub({ ruff })(rest), run: (list) => {
    let items = [...list]
    while (/^--(frozen|offline|no-sync|locked|no-cache|quiet)$/.test(items[0]?.value ?? "") || (/^--(python|project)$/.test(items[0]?.value ?? "") && /^([\d.]+|[A-Za-z][\w-]*)$/.test(items[1]?.value ?? ""))) items = items.slice(/^--(python|project)$/.test(items[0]?.value ?? "") ? 2 : 1)
    const [tool, ...rest] = items
    return sub({ pytest, ruff, mypy: except(/^(--config|--python-exec|--install-types)/), pyright: TOOLS.get("pyright") as Check, python })([tool as Token, ...rest].filter(Boolean)) } }))],
  ["uvx", sub({ ruff, "py-spy": either(version, (args) => args[0]?.value === "dump" && all(/^(dump|--pid|\d+|--locals)$/)(args)) })],
  ["cargo", cargo],
  ["go", go],
  ["dotnet", dotnet],
  ["gh", READ_GH],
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
  /(credential|secret|clipboard|securestring|variable|password|keyvault|test-connection|test-netconnection|pssession|cimsession|webrequest|history|event$|eventsubscriber|job$|gpresult|token|certificate|bitlocker|recoverykey)|^(get-uptime-server|test-wsman|get-content|select-string|select-xml|get-help|measure-command|test-json-remote|get-pfxcertificate|get-cmsmessage|test-modulemanifest|group-policy)$/

/** 仮想環境など、場所を指定したPython。 */
const LOCAL_PYTHON = /^(?:\.{0,2}|~|[A-Za-z]:|[\w.-]+)[\\/](?:[^*?[\]]*[\\/])?(python|pytest|ruff)3?(?:\.exe)?$/i

/** 置き場所の分かっている道具。 */
const TRUSTED_TOOL =
  /^(?:[A-Za-z]:[\\/](?:Program Files(?: \(x86\))?|Windows)[\\/](?:[\w .()-]+[\\/])*|\/(?:usr\/(?:local\/)?|opt\/homebrew\/)?s?bin\/|(?:\.[\\/])?(?:[\w][\w.-]*|\.[\w][\w.-]*)[\\/](?:[\w.-]+[\\/])*)(git|gh|uv|uvx|tsc|eslint|prettier|vitest|gitleaks|tailscale|ffmpeg|ffprobe|adb|nvidia-smi|rg|jq|pyright|mypy|black|isort|opencode|curl|where|whoami|hostname|tasklist|systeminfo|netstat|ipconfig|reg|sc|schtasks|findstr|wsl|powercfg|ls|cat|grep|find|sed|head|tail|wc|stat|file|ps|uname|sw_vers|sysctl|system_profiler|diskutil|launchctl|lsof|du|df|brew|node|cargo|go|dotnet|codesign|plutil|defaults)(?:\.exe|\.cmd)?$/i

/** 変数や式を渡してよいもの（コマンドレットと、その別名）。 */
const ACCEPTS_DYNAMIC = /^(\w+-\w+|sls|gps|gsv|gp|gl|gm|gcm|select|group|measure|ft|fl|where|echo|ls|dir|gci|cat|type|gc|sort|cd|sl)$/i
export const CONTENT_READER = /^(get-content|gc|cat|type|select-string|sls|convertfrom-stringdata|get-filehash|head|tail|findstr|format-hex|import-csv)$/i
/** 場所を受け取るもの。式で組み立てた場所は通さない。 */
export const NEEDS_PATH =
  /^(get-childitem|gci|ls|dir|get-item|get-itemproperty|get-itempropertyvalue|get-acl|test-path|resolve-path|set-location|push-location|cd|sl|get-filehash|get-itemstate)$/i
export const FILE_LISTER = /^(get-childitem|gci|ls|dir|get-item)$/i

export function isSafeCommand(tokens: readonly Token[]): boolean {
  const [head, ...args] = tokens
  if (!head || head.dynamic) return false
  // bashでは \ が消えてオプションに化けるため、\ を含むオプションは通さない。
  if (args.some(({ value, dynamic }) => !dynamic && value.includes("\\") && value.replaceAll("\\", "").startsWith("-"))) return false
  if (isLocalScript(head.value, args)) return args.every(({ dynamic }) => !dynamic)
  const venv = LOCAL_PYTHON.exec(head.value)
  const name = (venv?.[1] ?? head.value).toLowerCase()
  if (venv) {
    if (args.some(({ dynamic }) => dynamic)) return false
    return name === "python" ? python(args) : name === "pytest" ? pytest(args) : name === "ruff" ? ruff(args) : false
  }
  const tool = TRUSTED_TOOL.exec(head.value)
  if (tool) {
    if (args.some(({ dynamic }) => dynamic)) return false
    return isSafeCommand([{ ...head, value: (tool[1] as string).toLowerCase() }, ...args])
  }
  if (!/^(?:[a-z][\w.-]*|7z)$/.test(name)) return false
  // 時間を測る・区切るだけの包み。
  if (name === "time" || (name === "timeout" && /^\d+[smh]?$/.test(args[0]?.value ?? ""))) {
    const inner = name === "time" ? args : args.slice(1)
    return inner.length > 0 && !inner[0]?.quoted && isSafeCommand(inner)
  }
  // 「git -C 場所」の場所だけは、変数でもよい。
  if (name === "git" && args[0]?.value === "-C" && args[1]?.dynamic && args[1].path) return isSafeCommand([head, ...args.slice(2)])
  if (args.some(({ dynamic }) => dynamic) && !ACCEPTS_DYNAMIC.test(name)) return false
  const check = COMMANDS.get(name) ?? COMMANDS.get(name.replace(/\.exe$/, ""))
  const extra = TOOLS.get(name) ?? TOOLS.get(name.replace(/\.exe$/, ""))
  if (check || extra) return (check?.(args) ?? false) || (extra?.(args) ?? false)
  return READ_CMDLET.test(name) && !NOT_READ.test(name) && cmdletOptions(args)
}
