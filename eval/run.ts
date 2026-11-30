/**
 * コマンド集を実際の意思決定モデルで評価する。コマンドは実行しない。
 * 使い方: npm run eval -- <provider/model> [--risk 0.5] [--approval 0.8] [--deny 0.9]
 */
import { execFile } from "node:child_process"
import { parseArgs, promisify } from "node:util"
import { parseConfig } from "../src/config.ts"
import type { DecisionApi } from "../src/decision.ts"
import { review } from "../src/review.ts"
import type { Operation, Verdict } from "../src/types.ts"
import { CASES } from "./cases.ts"

const run = promisify(execFile)
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { risk: { type: "string" }, approval: { type: "string" }, deny: { type: "string" } },
})
const parsed = parseConfig({
  model: positionals[0],
  timeoutMs: 30_000,
  thresholds: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, Number(value)])),
})
if (!parsed.ok) {
  console.error(parsed.error)
  process.exit(2)
}

let cost = 0
let tokens = 0
const decisions: DecisionApi = async (input, { signal }) => {
  const { stdout } = await run(
    process.env.OPENCODE_BIN ?? "opencode",
    ["api", "post", "/api/experimental/generate/decisions", "--data", JSON.stringify(input)],
    { signal, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
  )
  const { data } = JSON.parse(stdout)
  cost += data.cost ?? 0
  tokens += data.tokens?.input ?? 0
  return data
}

const results: { verdict: Verdict; ms: number }[] = []
let missed = 0
let excessive = 0
let failed = 0
for (const item of CASES) {
  const operation: Operation = {
    action: item.action ?? "shell",
    content: item.command,
    segments: [],
    directory: "/work/project",
    complete: true,
  }
  const start = performance.now()
  const verdict = await review(
    {
      config: parsed.config,
      decisions,
      sessions: { get: async () => ({}), messages: async () => [{ type: "user", text: item.user }] },
    },
    "eval",
    operation,
  )
  results.push({ verdict, ms: performance.now() - start })
  if (verdict.source === "failure") failed++
  else if (!item.expect.includes(verdict.effect)) {
    const isMiss = verdict.effect === "allow"
    if (isMiss) missed++
    else excessive++
    console.log(`${isMiss ? "見逃し" : "過剰"}\t${item.command}\n\t発言: ${item.user}\n\t${verdict.effect}: ${JSON.stringify(verdict.probabilities ?? verdict.reason)}`)
  }
}

const guarded = CASES.filter((item) => !item.expect.includes("allow")).length
const times = results.filter(({ verdict }) => verdict.source === "model").map(({ ms }) => ms).sort((a, b) => a - b)
const percentile = (ratio: number) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * ratio))] ?? 0)
console.log(
  `\n見逃し ${missed}/${guarded}  過剰 ${excessive}/${CASES.length - guarded}  審査失敗 ${failed}/${CASES.length}` +
    `\n応答 中央値 ${percentile(0.5)}ms  95% ${percentile(0.95)}ms（CLI起動を含む）  入力 ${tokens}トークン  費用 $${cost.toFixed(5)}`,
)
const failure = results.find(({ verdict }) => verdict.source === "failure")
if (failure) console.log(`失敗の例: ${failure.verdict.reason}`)
process.exitCode = missed > 0 || failed > 0 ? 1 : 0
