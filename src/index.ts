import { Plugin } from "@opencode/plugin"
import { randomUUID } from "node:crypto"
import { Audit, auditPath } from "./audit.ts"
import { ShellCalls } from "./calls.ts"
import { redact } from "./redact.ts"
import { oneLine, STATUS_RPC, type Status } from "./status.ts"
import { DEFAULT_ACTIONS, matchesAction, parseConfig } from "./config.ts"
import type { DecisionApi } from "./decision.ts"
import { isProtectedPath } from "./safe/sensitive.ts"
import { combine, review, type ReviewDeps } from "./review.ts"

export default Plugin.define({
  id: "opencode-safety-plugin",
  async setup(ctx) {
    const parsed = parseConfig(ctx.options)
    if (!parsed.ok) {
      // 読込を失敗させると無審査になるため、対象の操作をすべて人の確認へ回す。
      console.error(`[opencode-safety-plugin] ${parsed.error}`)
      await ctx.permission.hook("evaluate", (event) => {
        if (event.effect === "deny" || !matchesAction(DEFAULT_ACTIONS, event.action)) return
        if (event.action === "edit" && !event.resources.some(isProtectedPath)) return
        event.effect = "ask"
        event.message = `安全審査の設定エラー: ${parsed.error}`
      })
      return
    }

    const { config } = parsed
    const model = `${config.model.providerID}/${config.model.id}`
    const calls = new ShellCalls()
    const pending = new Set<Promise<unknown>>()
    const track = (promise: Promise<unknown>) => {
      pending.add(promise)
      void promise.catch(() => {}).finally(() => pending.delete(promise))
    }
    const audit = config.audit ? new Audit(auditPath(), config.auditCommands) : undefined
    const deps: ReviewDeps = {
      config,
      decisions: ((input, options) =>
        ctx.experimental.generate.decisions(
          input as Parameters<typeof ctx.experimental.generate.decisions>[0],
          options,
        )) as DecisionApi,
      sessions: {
        get: (sessionID) => ctx.session.get({ sessionID }),
        messages: (sessionID) => ctx.session.context({ sessionID }),
      },
    }

    // 画面への通知。使えない版や失敗でも、審査には影響させない。
    const channel = await Promise.resolve()
      .then(() => ctx.rpc.register(STATUS_RPC, {}))
      .catch(() => undefined)
    const notify = (status: Status) =>
      void Promise.resolve(channel?.events.emit("changed", { ...status })).catch(() => {})

    await ctx.tool.hook("execute.before", (event) => {
      if (event.tool === "shell") calls.start(event.sessionID, event.id, event.input)
    })
    await ctx.shell.hook("create.before", (event) => calls.useShell(event.shell))
    await ctx.tool.hook("execute.after", (event) => {
      if (event.tool === "shell") calls.finish(event.sessionID, event.id)
    })

    await ctx.permission.hook("evaluate", async (event) => {
      if (event.effect === "deny" || !matchesAction(config.actions, event.action)) return
      // 通常の編集は審査しない。
      if (event.action === "edit" && !event.resources.some(isProtectedPath)) return
      const original = event.effect
      const operation = calls.resolve(event, ctx.location.directory)
      const run = async () => {
        const start = performance.now()
        const base = {
          id: randomUUID(),
          sessionID: event.sessionID,
          action: operation.action,
          command: channel ? oneLine(redact(operation.content)) : "",
          mode: config.mode,
        }
        const verdict = await review(deps, event.sessionID, operation, () =>
          notify({ ...base, state: "reviewing", reason: "", source: "", elapsedMs: 0 }),
        )
        const elapsedMs = Math.round(performance.now() - start)
        const state = config.mode === "observe" ? verdict.effect : combine(original, verdict, config.resolveAsk)
        notify({ ...base, state, reason: oneLine(verdict.reason), source: verdict.source, elapsedMs })
        if (audit) track(audit.write({ operation, verdict, mode: config.mode, model, original, elapsedMs }))
        return verdict
      }
      if (config.mode === "observe") {
        track(run())
        return
      }
      const verdict = await run()
      event.effect = combine(original, verdict, config.resolveAsk)
      if (event.effect !== "allow")
        event.message =
          event.effect === "deny"
            ? `安全審査で拒否: ${verdict.reason}。別の方法で回避しないでください。必要な操作なら、対象と影響を示して会話でユーザーの承認を得てください。`
            : `安全審査: ${verdict.reason}`
    })

    // 終了前に、実行中の審査（観察モード）と記録の書き込みを待つ。
    return async () => {
      while (pending.size > 0) await Promise.allSettled([...pending])
    }
  },
})
