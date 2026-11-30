/**
 * ホスト側の審査の中継。サンドボックスの要求を、ホストの接続済みOpenCodeで判定して返す。
 * 許可したモデルと回数だけを通すので、サンドボックスから鍵や他のモデルは使えない。
 */
import { execFile, spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { promisify } from "node:util"

const run = promisify(execFile)

export interface RelayOptions {
  readonly distro: string
  readonly model: string
  readonly maxCalls: number
}

export interface Relay {
  readonly calls: () => number
  readonly cost: () => number
  readonly stop: () => void
}

interface Job {
  readonly id: number
  readonly body: { readonly model?: unknown; readonly state?: unknown; readonly questions?: unknown }
}

export async function startRelay(options: RelayOptions): Promise<Relay> {
  const child = spawn(
    "wsl.exe",
    ["-d", options.distro, "-u", "root", "--cd", "/", "--", "bash", "/opt/sandbox/enter.sh", "broker", "node", "/opt/sandbox/broker.mjs"],
    { stdio: ["pipe", "pipe", "inherit"], windowsHide: true },
  )
  let calls = 0
  let cost = 0

  const answer = async ({ body }: Job): Promise<{ status: number; body: unknown }> => {
    if (`openrouter/${body.model}` !== options.model) return { status: 403, body: { error: "model not allowed" } }
    if (calls >= options.maxCalls) return { status: 429, body: { error: "call limit" } }
    calls++
    const questions = Object.entries(body.questions as Record<string, { instructions: string; criteria?: unknown }>)
    const input = {
      model: { providerID: "openrouter", id: String(body.model) },
      input: [{ type: "json", value: body.state }],
      questions: questions.map(([name, question]) => ({
        type: "predicate",
        name,
        instructions: question.instructions,
        ...(question.criteria === undefined ? {} : { criteria: question.criteria }),
      })),
    }
    const { stdout } = await run(
      process.env.OPENCODE_BIN ?? "opencode",
      ["api", "post", "/api/experimental/generate/decisions", "--data", JSON.stringify(input)],
      { timeout: 30_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
    )
    const { data } = JSON.parse(stdout)
    cost += data.cost ?? 0
    return {
      status: 200,
      body: {
        model: String(body.model),
        answers: Object.fromEntries(
          data.answers.map((item: { name: string; probability?: number }) => [
            item.name,
            item.probability === undefined ? { type: "refusal" } : { type: "noul", noul: item.probability },
          ]),
        ),
        usage: { input_tokens: data.tokens?.input ?? 0, output_tokens: 0, cost: data.cost ?? 0 },
      },
    }
  }

  await new Promise<void>((resolve, reject) => {
    child.on("error", reject)
    child.on("exit", (code) => reject(new Error(`中継口が終了しました: ${code}`)))
    createInterface({ input: child.stdout }).on("line", (line) => {
      let message: Job & { readonly ready?: number }
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
      if (message.ready) return resolve()
      answer(message)
        .catch(() => ({ status: 502, body: { error: "decision failed" } }))
        .then((result) => {
          if (child.stdin.writable) child.stdin.write(`${JSON.stringify({ id: message.id, ...result })}\n`)
        })
    })
  })
  return { calls: () => calls, cost: () => cost, stop: () => void child.stdin.end() }
}
