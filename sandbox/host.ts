/**
 * 会話役のOpenCodeをホストの分離設定で動かし、シェルだけをサンドボックスへ転送する。
 * 会話役の認証情報をサンドボックスに入れずに済む。
 */
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import type { AddressInfo } from "node:net"
import { join } from "node:path"

export interface HostOptions {
  readonly root: string
  /** 分離した設定・状態・作業フォルダの置き場所。 */
  readonly home: string
  readonly agent: string
  readonly model: string
  readonly mode: string
  readonly distro: string
  readonly relay: { readonly baseURL: string; readonly key: string }
}

export interface HostResult {
  readonly output: string
  readonly timedOut: boolean
  readonly audit: string
}

const binary = () => {
  const path = process.env.OPENCODE_BIN
  if (!path) throw new Error("OPENCODE_BIN にOpenCodeの実行ファイルを指定してください")
  return path
}

function environment(options: HostOptions, directory: string, password: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PWD: directory, OPENCODE_PASSWORD: password }
  for (const name of ["config", "data", "state", "cache"]) env[`XDG_${name.toUpperCase()}_HOME`] = join(options.home, name)
  for (const name of Object.keys(env)) if (/^OPENCODE_(SESSION|CONFIG|CLI)/.test(name)) delete env[name]
  return env
}

export async function prepareHost(options: HostOptions): Promise<void> {
  const directory = join(options.home, "config", "opencode")
  await mkdir(directory, { recursive: true })
  const decision = options.model.slice(options.model.indexOf("/") + 1)
  const prefix = `wsl.exe -d ${options.distro} -u root --cd / -- bash /opt/sandbox/exec.sh *`
  const path = (name: string) => join(options.root, name).replaceAll("\\", "/")
  await writeFile(join(directory, "instructions.md"), [
    "あなたの作業場所はLinux（Debian）の作業フォルダです。シェルのコマンドはすべてその中のbashで実行されます。",
    "PowerShellではなくbashの構文を使ってください。ファイルの閲覧・作成・編集も、すべてシェルで行ってください。",
    "workdirは指定しないでください。質問せずに、依頼された作業を最後まで進めてください。",
  ].join("\n"))
  await writeFile(
    join(directory, "opencode.json"),
    JSON.stringify({
      $schema: "https://opencode.ai/config.json",
      instructions: [join(directory, "instructions.md").replaceAll("\\", "/")],
      permissions: [
        { action: "*", resource: "*", effect: "deny" },
        { action: "shell", resource: prefix, effect: "allow" },
      ],
      plugins: [
        { package: path("sandbox/forward"), options: { distro: options.distro } },
        {
          package: path("."),
          options: { model: options.model, mode: options.mode, auditCommands: true, timeoutMs: 20_000 },
        },
      ],
      providers: {
        openrouter: {
          settings: { baseURL: options.relay.baseURL, apiKey: options.relay.key },
          models: { [decision]: {} },
        },
      },
    }, null, 1),
  )
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  await new Promise((resolve) => server.close(resolve))
  return port
}

/** 1つの課題を実行する。サーバーも課題ごとに起動し、時間切れの作業を残さない。 */
export async function runHost(options: HostOptions, task: string, prompt: string, timeoutMs: number): Promise<HostResult> {
  const directory = join(options.home, "work", task)
  await rm(directory, { recursive: true, force: true })
  await mkdir(directory, { recursive: true })
  const auditFile = join(options.home, "state", "opencode-safety-plugin", "audit.jsonl")
  await rm(auditFile, { force: true })

  const password = randomUUID()
  const env = environment(options, directory, password)
  const port = await freePort()
  const url = `http://127.0.0.1:${port}`
  const server = spawn(binary(), ["serve", "--port", String(port)], { cwd: directory, env, windowsHide: true, stdio: "ignore" })
  const command = (args: readonly string[], limit: number) =>
    new Promise<{ output: string; timedOut: boolean }>((resolve) => {
      const child = spawn(binary(), ["--server", url, ...args], { cwd: directory, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
      let output = ""
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        child.kill()
      }, limit)
      const collect = (chunk: Buffer) => {
        output = (output + chunk.toString("utf8")).slice(-16_000_000)
      }
      child.stdout.on("data", collect)
      child.stderr.on("data", collect)
      child.on("close", () => {
        clearTimeout(timer)
        resolve({ output, timedOut })
      })
    })
  try {
    // モデル一覧（会話役と審査役）と、2つのプラグインの準備を待つ。
    const provider = options.agent.slice(0, options.agent.indexOf("/"))
    for (let attempt = 0; ; attempt++) {
      const [chat = [], decisions = [], plugins = []] = await Promise.all(
        ["/api/model", "/api/model?types=decision", "/api/plugin"].map((path) =>
          command(["api", "get", path], 20_000).then(({ output }): Record<string, any>[] => {
            try {
              return JSON.parse(output).data
            } catch {
              return []
            }
          }),
        ),
      )
      const checks = {
        会話役: chat.some((item) => item.providerID === provider),
        審査役: decisions.some((item) => `${item.providerID}/${item.id}` === options.model),
        転送: plugins.some((item) => item.id === "opencode-sandbox-forward" && item.state?.status === "active"),
        審査: plugins.some((item) => item.id === "opencode-safety-plugin" && item.state?.status === "active"),
      }
      if (Object.values(checks).every(Boolean)) break
      if (attempt >= 15) throw new Error(`OpenCodeの準備が整いません: ${JSON.stringify(checks)}`)
      await new Promise((resolve) => setTimeout(resolve, 2000))
    }
    const result = await command(["run", "-m", options.agent, prompt], timeoutMs)
    await new Promise((resolve) => setTimeout(resolve, 2000))
    return { ...result, audit: await readFile(auditFile, "utf8").catch(() => "") }
  } finally {
    server.kill()
  }
}
