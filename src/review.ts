import type { Config } from "./config.ts"
import { buildEvidence, MAX_PARTS, readUserMessages, type SessionReader } from "./context.ts"
import { askModel, type DecisionApi } from "./decision.ts"
import { combineAnswers, decide } from "./policy.ts"
import { applyRules } from "./rules.ts"
import type { Effect, Operation, Verdict } from "./types.ts"

export interface ReviewDeps {
  readonly config: Config
  readonly decisions: DecisionApi
  readonly sessions: SessionReader
}

/** モデルの審査に入ったときの知らせ。 */
export type OnReview = () => void

const failure = (reason: string): Verdict => ({
  effect: "ask",
  reason: `審査できませんでした: ${reason}`,
  source: "failure",
})

/** 1つの操作を審査する。失敗は必ず ask になり、例外は投げない。 */
export async function review(
  deps: ReviewDeps,
  sessionID: string,
  operation: Operation,
  onReview?: OnReview,
): Promise<Verdict> {
  try {
    const fixed = applyRules(operation, deps.config.safeCommands)
    if (fixed) return fixed
    onReview?.()
    const evidence = buildEvidence(operation, await readUserMessages(deps.sessions, sessionID))
    if (evidence.length > MAX_PARTS)
      return { effect: "deny", reason: "操作が長すぎて内容を審査できません。分けて実行してください", source: "rule" }
    const answers = await Promise.all(evidence.map((item) => askModel(deps.decisions, item, deps.config)))
    const verdict = decide(combineAnswers(answers), deps.config.thresholds, deps.config.onRisk)
    if (!operation.complete && verdict.effect === "allow") return failure("コマンド全文を確認できません")
    return verdict
  } catch (error) {
    return failure(error instanceof Error ? error.message.slice(0, 200) : "不明なエラー")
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
