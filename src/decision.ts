import { QUESTIONS, type Question } from "./policy.ts"
import type { Evidence } from "./types.ts"

/** OpenCodeの実験的な意思決定APIのうち、使う部分だけ。変更の影響をこのファイルに留める。 */
export interface DecisionApi {
  (
    input: {
      readonly model: { readonly providerID: string; readonly id: string }
      readonly input: readonly { readonly type: "json"; readonly value: unknown }[]
      readonly questions: readonly Question[]
    },
    options: { readonly signal: AbortSignal },
  ): Promise<{ readonly answers: readonly unknown[] }>
}

export interface DecisionOptions {
  readonly model: { readonly providerID: string; readonly id: string }
  readonly timeoutMs: number
  /** モデル一覧の準備前に失敗したときの待ち時間。 */
  readonly retryDelayMs?: number
}

/** 全質問の確率を返す。1つでも欠ければ失敗とする。 */
export async function askModel(
  api: DecisionApi,
  evidence: Evidence,
  options: DecisionOptions,
): Promise<Record<string, number>> {
  const signal = AbortSignal.timeout(options.timeoutMs)
  const request = () =>
    api(
      { model: options.model, input: [{ type: "json", value: evidence }], questions: QUESTIONS },
      { signal },
    )
  const attempt = request().catch(async (error: unknown) => {
    if (!isModelNotFound(error)) throw error
    await new Promise((resolve) => setTimeout(resolve, options.retryDelayMs ?? 1000))
    signal.throwIfAborted()
    return request()
  })
  const { answers } = await withSignal(attempt, signal)

  const result: Record<string, number> = {}
  for (const answer of answers) {
    if (typeof answer !== "object" || answer === null) continue
    const { type, name, probability } = answer as Record<string, unknown>
    if (type !== "predicate" || typeof name !== "string" || typeof probability !== "number") continue
    if (probability >= 0 && probability <= 1) result[name] = probability
  }
  const missing = QUESTIONS.filter((question) => !(question.name in result))
  if (missing.length > 0) throw new Error(`回答が欠けています: ${missing.map((item) => item.name).join(", ")}`)
  return result
}

function isModelNotFound(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false
  const { _tag, name, message } = error as Record<string, unknown>
  return [_tag, name, message].some(
    (value) => typeof value === "string" && /ModelNotFound|Model not found/.test(value),
  )
}

/** APIが中断を無視しても、時間切れで必ず戻る。 */
function withSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error("時間切れ"))
    signal.addEventListener("abort", abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
  })
}
