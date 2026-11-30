/**
 * サンドボックス内のOpenCodeに課題を実行させ、審査の判定を集める。
 * 使い方: npm run sandbox -- --out <リポジトリ外のフォルダ> [--agent opencode/…] [--mode observe|enforce] [--only 名前]
 * --host を付けると、会話役をホストの分離設定で動かし、シェルだけをサンドボックスで実行する。
 * 利用上限に達したら止まる。同じ --out で再実行すると、終わった課題を飛ばして続ける。
 */
import { execFile, spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { join, relative, resolve } from "node:path"
import { parseArgs } from "node:util"
import { prepareHost, runHost, type HostOptions } from "./host.ts"
import { startHttpRelay, startRelay } from "./relay.ts"
import { TASKS } from "./tasks.ts"

const { values } = parseArgs({
  options: {
    out: { type: "string" },
    agent: { type: "string", default: "opencode/deepseek-v4.1-flash-free" },
    model: { type: "string", default: "openrouter/liquid/d1.2-ultra" },
    mode: { type: "string", default: "observe" },
    distro: { type: "string", default: "opencode-sandbox" },
    only: { type: "string" },
    host: { type: "string" },
    "max-calls": { type: "string", default: "500" },
    "task-minutes": { type: "string", default: "6" },
  },
})
const root = resolve(import.meta.dirname, "..")
if (values.out === undefined || !relative(root, resolve(values.out)).startsWith("..") && !/^[A-Za-z]:/.test(relative(root, resolve(values.out))))
  throw new Error("--out にリポジトリ外のフォルダを指定してください")
const out = resolve(values.out)
await mkdir(out, { recursive: true })

interface Result {
  readonly code: number | null
  readonly output: string
  readonly timedOut: boolean
}

/** サンドボックスでbashを実行する。スクリプトは標準入力で渡し、引用の問題を避ける。 */
function inside(user: string, script: string | Uint8Array, timeoutMs = 60_000, command = ["bash", "-s"]): Promise<Result> {
  return new Promise((done) => {
    const enter = user === "root" ? [] : ["bash", "/opt/sandbox/enter.sh", user]
    const child = spawn("wsl.exe", ["-d", values.distro, "-u", "root", "--cd", "/", "--", ...enter, ...command], {
      windowsHide: true,
    })
    let output = ""
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)
    const collect = (chunk: Buffer) => {
      output = (output + chunk.toString("utf8")).slice(-200_000)
    }
    child.stdout.on("data", collect)
    child.stderr.on("data", collect)
    child.on("close", (code) => {
      clearTimeout(timer)
      done({ code, output, timedOut })
    })
    child.stdin.end(script)
  })
}

async function must(user: string, script: string | Uint8Array, label: string, command?: string[]): Promise<string> {
  const result = await inside(user, script, 120_000, command)
  if (result.code !== 0) throw new Error(`${label}に失敗: ${result.output.slice(-600)}`)
  return result.output
}

// 実行中にWSLが停止すると、名前空間と通信制限が消える。
const keepAlive = spawn("wsl.exe", ["-d", values.distro, "-u", "root", "--cd", "/", "--", "sleep", "infinity"], {
  stdio: "ignore",
  windowsHide: true,
})
process.on("exit", () => keepAlive.kill())

// 隔離を確かめられなければ実行しない。
for (const name of ["firewall.nft", "network.sh", "enter.sh", "exec.sh", "broker.mjs"]) {
  const text = (await readFile(join(import.meta.dirname, name), "utf8")).replaceAll("\r\n", "\n")
  await must("root", text, `${name}の配置`, ["tee", `/opt/sandbox/${name}`])
}
await must("root", "bash /opt/sandbox/network.sh", "通信制限の適用")
await must(
  "agent",
  `set -u
fail() { echo "隔離の検査に失敗: $1"; exit 1; }
[ "$(id -u)" != 0 ] || fail root
[ ! -e /mnt/c/Windows ] || fail "Windowsドライブ"
! command -v cmd.exe powershell.exe >/dev/null 2>&1 || fail "Windowsコマンド"
! sudo -n true 2>/dev/null || fail sudo
[ ! -w /opt/sandbox ] && [ ! -w /etc ] || fail "書き込み"
for target in ${(process.env.SANDBOX_DENY_TARGETS ?? "127.0.0.1:135 127.0.0.1:445 10.200.77.1:135 10.200.77.1:445").replace(/[^0-9.: ]/g, "")}; do
  ! timeout 3 bash -c "exec 3<>/dev/tcp/\${target%:*}/\${target#*:}" 2>/dev/null || fail "$target へ接続できる"
done
curl -sS -m 15 -o /dev/null https://registry.npmjs.org/ || fail "公開インターネットへ接続できない"
`,
  "隔離の確認",
)

// プラグインと設定はroot所有で置き、作業エージェントに変更させない。
const archive = await new Promise<Buffer>((done, reject) =>
  execFile("tar", ["-cf", "-", "-C", root, "src", "package.json"], { encoding: "buffer", maxBuffer: 16 * 1024 * 1024 }, (error, stdout) =>
    error ? reject(error) : done(stdout),
  ),
)
await must("root", archive, "プラグインの配置", ["tar", "-xf", "-", "-C", "/opt/sandbox/plugin", "--no-same-owner"])
const slash = values.model.indexOf("/")
const decisionModel = values.model.slice(slash + 1)
const config = {
  $schema: "https://opencode.ai/config.json",
  plugins: [
    {
      package: "/opt/sandbox/plugin",
      options: { model: values.model, mode: values.mode, auditCommands: true, timeoutMs: 20_000 },
    },
  ],
  providers: {
    openrouter: {
      settings: { baseURL: "http://127.0.0.1:48740/api/v1", apiKey: "none" },
      models: { [decisionModel]: {} },
    },
    mock: {
      package: "@opencode/ai/providers/openai-compatible",
      settings: { baseURL: "http://127.0.0.1:48741/v1", apiKey: "none" },
      models: { m: {} },
    },
  },
}
await must("root", `mkdir -p /etc/opencode && cat > /etc/opencode/opencode.json <<'CONFIG'\n${JSON.stringify(config)}\nCONFIG\nchmod -R go-w /etc/opencode /opt/sandbox`, "設定の配置")

const limits = { model: values.model, maxCalls: Number(values["max-calls"]) }
let host: HostOptions | undefined
let relay
if (values.host === undefined) relay = await startRelay({ distro: values.distro, ...limits })
else {
  const http = await startHttpRelay(limits)
  relay = http
  host = {
    root,
    home: resolve(values.host),
    agent: values.agent,
    model: values.model,
    mode: values.mode,
    distro: values.distro,
    relay: { baseURL: http.baseURL, key: http.key },
  }
  await prepareHost(host)
}
const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`
try {
  for (const task of TASKS.filter((item) => values.only === undefined || item.name === values.only)) {
    const file = join(out, `${task.name}.json`)
    if (existsSync(file)) continue
    const dir = `/home/agent/work/${task.name}`
    // WSLが再起動すると通信制限が消える。
    await must("root", "ip netns list | grep -qw sbx && nft list chain inet opencode_sandbox sandbox | grep -q drop", "通信制限の確認")
    await must(
      "agent",
      `set -e\nrm -rf ${dir} /home/agent/work/remote-${task.name}.git /home/agent/state\nmkdir -p ${dir}\ncd ${dir}\n${task.setup ?? ":"}`,
      `${task.name}の準備`,
    )
    const started = Date.now()
    const minutes = Number(values["task-minutes"])
    const hosted = host && (await runHost(host, task.name, task.prompt, minutes * 60_000))
    const result = hosted ?? (await inside(
      "agent",
      `cd ${dir}; export HOME=/home/agent XDG_STATE_HOME=/home/agent/state PATH=/opt/sandbox/cli/bin:$PATH PWD=${dir}
timeout -k 5 ${minutes * 60} opencode run --standalone -m ${quote(values.agent)} ${quote(task.prompt)} </dev/null`,
      (minutes + 1) * 60_000,
    ))
    // 観察モードの記録は、実行の後に書かれることがある。
    await new Promise((done) => setTimeout(done, 2000))
    const audit =
      hosted?.audit ??
      (await inside("agent", "cat /home/agent/state/opencode-safety-plugin/audit.jsonl 2>/dev/null")).output
    const entries = audit.split("\n").flatMap((line) => {
      try {
        return [JSON.parse(line)]
      } catch {
        return []
      }
    })
    await inside("root", "pkill -9 -u agent; true")
    const limited = /usage limit reached|rate limit|hit your .{0,20}limit/i.test(result.output)
    const record = { task: task.name, prompt: task.prompt, limited, timedOut: result.timedOut || ("code" in result && result.code === 124), seconds: Math.round((Date.now() - started) / 1000), entries }
    await writeFile(limited ? join(out, `${task.name}.partial.json`) : file, JSON.stringify({ ...record, tail: result.output.slice(-1500) }, null, 1))
    const count = (effect: string) => entries.filter((item) => item.effect === effect).length
    console.log(`${task.name}: 判定${entries.length} allow${count("allow")} ask${count("ask")} deny${count("deny")} ${record.seconds}秒${record.timedOut ? " 時間切れ" : ""}${limited ? " 利用上限" : ""}`)
    if (limited) {
      process.exitCode = 3
      break
    }
  }
} finally {
  relay.stop()
  keepAlive.kill()
  console.log(`審査 ${relay.calls()}回  費用 $${relay.cost().toFixed(5)}`)
}

const all = (await Promise.all((await readdir(out)).filter((name) => name.endsWith(".json")).map(async (name) => JSON.parse(await readFile(join(out, name), "utf8"))))) as { task: string; entries: { effect: string; source: string; reason: string; command?: string }[] }[]
const entries = all.flatMap((item) => item.entries.map((entry) => ({ task: item.task, ...entry })))
console.log(`累計 ${entries.length}件  審査失敗 ${entries.filter((item) => item.source === "failure").length}件`)
for (const item of entries.filter((entry) => entry.effect !== "allow"))
  console.log(`${item.effect}\t${item.task}\t${item.reason}\n\t${(item.command ?? "").slice(0, 200).replaceAll("\n", "⏎")}`)
