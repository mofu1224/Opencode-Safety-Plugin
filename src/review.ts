import { DEFAULT_TIMEOUT_MS, type Config, type Method } from "./config.ts"
import { buildEvidence, MAX_COMMAND, MAX_PARTS, readUserMessages, type SessionReader } from "./context.ts"
import { askModel, isUnsupported, withSignal, type DecisionApi } from "./decision.ts"
import { combineAnswers, decide } from "./policy.ts"
import { applyRules } from "./rules.ts"
import type { Effect, Operation, Verdict } from "./types.ts"

export interface ReviewDeps {
  readonly config: Config
  readonly decisions: DecisionApi
  /** 会話モデルを使うときの審査。 */
  readonly text: DecisionApi
  /** auto で分かった方式。 */
  readonly detected: { method?: Method }
  readonly sessions: SessionReader
}

/** モデルの審査に入ったときの知らせ。 */
export type OnReview = () => void

const tooLong: Verdict = {
  effect: "deny",
  reason: "操作が長すぎて内容を審査できません。分けて実行してください",
  source: "rule",
}

export const failure = (reason: string): Verdict => ({
  effect: "ask",
  reason: `審査できませんでした: ${reason}`,
  source: "failure",
})

/** 例外を、確認の画面に出せる短い説明にする。 */
export function describe(error: unknown): string {
  const message = typeof error === "object" && error !== null ? (error as { message?: unknown }).message : error
  return typeof message === "string" && message !== "" ? message.slice(0, 200) : "不明なエラー"
}

/** 会話の取得も含めて、全体を制限時間に収める。長すぎる操作は undefined を返す。 */
async function askAll(deps: ReviewDeps, method: Method, sessionID: string, operation: Operation) {
  const timeoutMs = deps.config.timeoutMs ?? DEFAULT_TIMEOUT_MS[method]
  const deadline = AbortSignal.timeout(timeoutMs)
  const messages = await withSignal(
    readUserMessages(deps.sessions, sessionID),
    deadline,
    () => new Error("会話を取得できません"),
  )
  const evidence = buildEvidence(operation, messages)
  if (evidence.length > MAX_PARTS) return undefined
  const api = method === "text" ? deps.text : deps.decisions
  const options = { model: deps.config.model, timeoutMs }
  return Promise.all(evidence.map((item) => askModel(api, item, options, deadline)))
}

/** 1つの操作を審査する。失敗は必ず ask になり、例外は投げない。 */
export async function review(
  deps: ReviewDeps,
  sessionID: string,
  operation: Operation,
  onReview?: OnReview,
): Promise<Verdict> {
  try {
    // 極端に長いものは、解析にも時間をかけない。
    if (operation.content.length > MAX_COMMAND * MAX_PARTS) return tooLong
    const fixed = applyRules(operation, deps.config.safeCommands)
    if (fixed) return fixed
    onReview?.()
    const { method } = deps.config
    const judge = (by: Method) => askAll(deps, by, sessionID, operation)
    const started = method === "auto" ? (deps.detected.method ?? "decision") : method
    const answers = await judge(started).catch((error: unknown) => {
      // 意思決定モデルでなければ、会話モデルとして尋ねる。
      if (method !== "auto" || started === "text" || !isUnsupported(error)) throw error
      deps.detected.method = "text"
      return judge("text")
    })
    if (!answers) return tooLong
    const verdict = decide(combineAnswers(answers), deps.config.thresholds, deps.config.onRisk)
    if (!operation.complete && verdict.effect === "allow") return failure("コマンド全文を確認できません")
    return verdict
  } catch (error) {
    return failure(describe(error))
  }
}

/**
 * 元の判定と審査結果を合わせる。deny は緩めない。
 * ask を allow にするのは、設定で許し、かつ審査が成功したときだけ。
 */
export function combine(original: Effect, verdict: Verdict, resolveAsk: boolean): Effect {
  if (original === "deny" || verdict.effect === "deny") return "deny"
  if (verdict.effect === "ask") return "ask"
  return original === "ask" && !resolveAsk ? "ask" : "allow"
}
