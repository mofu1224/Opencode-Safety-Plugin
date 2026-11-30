/**
 * ホスト側の審査の中継。要求を、ホストの接続済みOpenCodeで判定して返す。
 * 許可したモデルと回数だけを通すので、サンドボックスから鍵や他のモデルは使えない。
 */
import { execFile, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { createInterface } from "node:readline"
import { promisify } from "node:util"

const run = promisify(execFile)

export interface RelayOptions {
  readonly model: string
  readonly maxCalls: number
}

export interface Relay {
  readonly calls: () => number
  readonly cost: () => number
  readonly stop: () => void
}

interface Body {
  readonly model?: unknown
  readonly state?: unknown
  readonly questions?: unknown
}

type Reply = { readonly status: number; readonly body: unknown }

function createJudge(options: RelayOptions) {
  let calls = 0
  let cost = 0
  const judge = async (body: Body): Promise<Reply> => {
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
  return {
    calls: () => calls,
    cost: () => cost,
    judge: (body: Body) =>
      judge(body).catch((error: { code?: unknown; stdout?: string; stderr?: string }): Reply => {
        // 既定のエラー文にはコマンドライン全体が入るため、APIの応答だけを出す。
        const detail = `${error.stdout ?? ""}${error.stderr ?? ""}`.slice(0, 300)
        console.error(`審査の中継に失敗: code=${String(error.code)} ${detail}`)
        return { status: 502, body: { error: "decision failed" } }
      }),
  }
}

/** サンドボックス内の中継口と、標準入出力でつなぐ。 */
export async function startRelay(options: RelayOptions & { readonly distro: string }): Promise<Relay> {
  const { judge, calls, cost } = createJudge(options)
  const child = spawn(
    "wsl.exe",
    ["-d", options.distro, "-u", "root", "--cd", "/", "--", "bash", "/opt/sandbox/enter.sh", "broker", "node", "/opt/sandbox/broker.mjs"],
    { stdio: ["pipe", "pipe", "inherit"], windowsHide: true },
  )
  await new Promise<void>((resolve, reject) => {
    child.on("error", reject)
    child.on("exit", (code) => reject(new Error(`中継口が終了しました: ${code}`)))
    createInterface({ input: child.stdout }).on("line", (line) => {
      let message: { readonly id: number; readonly body: Body; readonly ready?: number }
      try {
        message = JSON.parse(line)
      } catch {
        return
      }
      if (message.ready) return resolve()
      void judge(message.body).then((reply) => {
        if (child.stdin.writable) child.stdin.write(`${JSON.stringify({ id: message.id, ...reply })}\n`)
      })
    })
  })
  return { calls, cost, stop: () => void child.stdin.end() }
}

/** ホストで動かすOpenCode用。使い捨ての合言葉を持つ要求だけに答える。 */
export async function startHttpRelay(
  options: RelayOptions,
): Promise<Relay & { readonly baseURL: string; readonly key: string }> {
  const { judge, calls, cost } = createJudge(options)
  const key = randomUUID()
  const server = createServer((request, response) => {
    let text = ""
    request.on("data", (chunk) => {
      text += chunk
    })
    request.on("end", async () => {
      const send = ({ status, body }: Reply) => {
        response.writeHead(status, { "content-type": "application/json" })
        response.end(JSON.stringify(body))
      }
      if (request.headers.authorization !== `Bearer ${key}`) return send({ status: 401, body: {} })
      if (request.method !== "POST" || !request.url?.endsWith("/systemone")) return send({ status: 404, body: {} })
      try {
        send(await judge(JSON.parse(text)))
      } catch {
        send({ status: 400, body: {} })
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  return { calls, cost, stop: () => void server.close(), baseURL: `http://127.0.0.1:${port}/api/v1`, key }
}
