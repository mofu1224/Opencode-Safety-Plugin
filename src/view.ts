import type { Status } from "./status.ts"

/** CLIの表示の組み立て。画面の部品から切り離し、単体で試せるようにする。 */

/** 終了の知らせを受け取れなかった審査を、残り続けさせない。審査の制限時間の上限より長い。 */
export const STALE_MS = 65_000

export interface Active extends Status {
  readonly since: number
}

export interface Board {
  readonly active: readonly Active[]
  readonly last: Status | undefined
  readonly counts: { readonly allow: number; readonly ask: number; readonly deny: number }
}

export const EMPTY: Board = { active: [], last: undefined, counts: { allow: 0, ask: 0, deny: 0 } }

/** 1つの知らせを反映する。 */
export function update(board: Board, status: Status, now: number): Board {
  const active = board.active.filter((item) => item.id !== status.id && now - item.since < STALE_MS)
  if (status.state === "reviewing") {
    // 次の段へ進んでも、経過時間は最初から数える。
    const since = board.active.find((item) => item.id === status.id)?.since ?? now
    return { ...board, active: [...active, { ...status, since }] }
  }
  return { active, last: status, counts: { ...board.counts, [status.state]: board.counts[status.state] + 1 } }
}

export type Tone = "info" | "success" | "warning" | "error"

export interface View {
  readonly tone: Tone
  /** 状態と理由。 */
  readonly label: string
  readonly command: string
  /** 会話の中での件数。 */
  readonly summary: string
}

const seconds = (ms: number) => `${(Math.max(0, ms) / 1000).toFixed(1)}秒`
const time = (ms: number) => (ms < 1000 ? `${Math.round(ms)}ms` : seconds(ms))
const name = (status: Status) => (status.action === "shell" ? status.command : `${status.action} ${status.command}`)

function result(status: Status): { tone: Tone; label: string } {
  const observed = status.mode === "observe" ? "（観察のみ）" : ""
  switch (status.state) {
    case "deny":
      return { tone: "error", label: `✗ 拒否${observed} ${status.reason}` }
    case "ask":
      return { tone: "warning", label: `? 要確認${observed} ${status.reason}` }
    default:
      return {
        tone: "success",
        label: `✓ 許可${observed} ${status.source === "rule" ? "登録済み" : `${status.reason} ${time(status.elapsedMs)}`}`,
      }
  }
}

/** 表示する内容。まだ何もなければ undefined。 */
export function render(board: Board, now: number): View | undefined {
  const { allow, ask, deny } = board.counts
  const summary = `許可${allow} 拒否${deny} 確認${ask}`
  const active = board.active.filter((item) => now - item.since < STALE_MS)
  const current = active.at(-1)
  if (current) {
    const others = active.length > 1 ? `（ほか${active.length - 1}件）` : ""
    return { tone: "info", label: `◌ ${current.reason}${others} ${seconds(now - current.since)}`, command: name(current), summary }
  }
  return board.last && { ...result(board.last), command: name(board.last), summary }
}

interface Rgb {
  readonly r: number
  readonly g: number
  readonly b: number
  readonly a?: number
}

const STRENGTH = 0.22
/** 灰色は、隣り合う入力欄の灰色と見分けられる濃さにする。 */
export const GRAY_STRENGTH = 0.42

/** 文字が読める薄さの背景色。状態の色を、画面の背景に少しだけ混ぜる。 */
export function tint(color: Rgb, background: Rgb, mode: "dark" | "light", strength = STRENGTH): string {
  // 背景が透明なテーマでは、明暗から推定する。
  const plain = mode === "dark" ? 0.08 : 0.97
  const base = background.a === 0 ? { r: plain, g: plain, b: plain } : background
  const mix = (from: number, to: number) =>
    Math.round(Math.min(1, Math.max(0, from + (to - from) * strength)) * 255)
      .toString(16)
      .padStart(2, "0")
  return `#${mix(base.r, color.r)}${mix(base.g, color.g)}${mix(base.b, color.b)}`
}
/** 表示幅に収める。全角は2桁として数える。 */
export function fit(value: string, width: number): string {
  let used = 0
  let output = ""
  for (const char of value) {
    const size = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]|\p{Extended_Pictographic}/u.test(char) ? 2 : 1
    if (used + size > width - 1) return width > 0 ? `${output}…` : ""
    used += size
    output += char
  }
  return output
}
