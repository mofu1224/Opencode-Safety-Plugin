import assert from "node:assert/strict"
import { test } from "node:test"
import { oneLine, type Status } from "../src/status.ts"
import { EMPTY, fit, render, STALE_MS, tint, update } from "../src/view.ts"

const status = (value: Partial<Status>): Status => ({
  id: "1",
  sessionID: "s",
  action: "shell",
  command: "make",
  state: "reviewing",
  mode: "enforce",
  reason: "",
  source: "",
  elapsedMs: 0,
  ...value,
})

test("表示: 何もなければ出さない", () => assert.equal(render(EMPTY, 0), undefined))

test("表示: 審査中から結果へ切り替わる", () => {
  const reviewing = update(EMPTY, status({ reason: "承認を確認中" }), 1000)
  assert.deepEqual(render(reviewing, 1400), {
    tone: "info",
    label: "◌ 承認を確認中 0.4秒",
    command: "make",
    summary: "許可0 拒否0 確認0",
  })
  const second = update(reviewing, status({ reason: "安全性を審査中" }), 1500)
  assert.equal(render(second, 1900)?.label, "◌ 安全性を審査中 0.9秒")
  assert.equal(second.active.length, 1)
  const result = { state: "allow", source: "model", elapsedMs: 512, reason: "承認あり（98%）" } as const
  const done = update(second, status(result), 1500)
  assert.deepEqual(render(done, 9000), {
    tone: "success",
    label: "✓ 許可 承認あり（98%） 512ms",
    command: "make",
    summary: "許可1 拒否0 確認0",
  })
})

test("表示: 登録済み・拒否・要確認・観察・MCP", () => {
  const label = (value: Partial<Status>) => render(update(EMPTY, status(value), 0), 0)
  assert.equal(label({ state: "allow", source: "rule" })?.label, "✓ 許可 登録済み")
  assert.deepEqual(
    [label({ state: "deny", reason: "元に戻せない変更（98%）" })?.label, label({ state: "deny" })?.tone],
    ["✗ 拒否 元に戻せない変更（98%）", "error"],
  )
  assert.equal(label({ state: "ask", reason: "審査できませんでした: 時間切れ" })?.tone, "warning")
  assert.equal(label({ state: "deny", mode: "observe", reason: "x" })?.label, "✗ 拒否（観察のみ） x")
  assert.equal(
    label({ state: "allow", action: "windows-mcp_PowerShell", command: "{}" })?.command,
    "windows-mcp_PowerShell {}",
  )
})

test("表示: 並行する審査を数え、終わったものだけ外す", () => {
  const reason = "承認を確認中"
  let board = update(EMPTY, status({ id: "a", command: "a", reason }), 0)
  board = update(board, status({ id: "b", command: "b", reason }), 100)
  assert.match(render(board, 200)?.label ?? "", /承認を確認中（ほか1件）/)
  board = update(board, status({ id: "b", command: "b", state: "deny", reason: "x" }), 300)
  assert.equal(render(board, 300)?.command, "a")
  board = update(board, status({ id: "a", command: "a", state: "allow", source: "model" }), 400)
  assert.equal(render(board, 400)?.summary, "許可1 拒否1 確認0")
})

test("表示: 終了の知らせが来ない審査は残さない", () => {
  const board = update(EMPTY, status({}), 0)
  assert.equal(render(board, STALE_MS), undefined)
  assert.equal(update(board, status({ id: "2" }), STALE_MS).active.length, 1)
})

test("表示: 制御文字を除き、幅に収める", () => {
  assert.equal(oneLine("a\r\n\tb\u001b[31mc‮d"), "a b [31mc d")
  assert.equal(oneLine("x".repeat(400)).length, 301)
  assert.equal(fit("abc", 10), "abc")
  assert.equal(fit("あいうえお", 6), "あい…")
  assert.equal(fit("abc", 0), "")
})

test("表示: 背景色は、画面の背景に状態の色を少しだけ混ぜる", () => {
  const green = { r: 0, g: 1, b: 0 }
  assert.equal(tint(green, { r: 0, g: 0, b: 0, a: 1 }, "dark"), "#003800")
  assert.equal(tint(green, { r: 1, g: 1, b: 1, a: 1 }, "light"), "#c7ffc7")
  assert.equal(tint(green, { r: 0, g: 0, b: 0, a: 0 }, "light"), "#c1f9c1")
})
