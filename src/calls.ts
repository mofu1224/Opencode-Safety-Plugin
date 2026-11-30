import type { Operation } from "./types.ts"

interface Call {
  readonly sessionID: string
  readonly id: string
  readonly command: string
  readonly directory: string | undefined
}

export interface PermissionInput {
  readonly sessionID: string
  readonly action: string
  readonly resources: readonly string[]
  readonly metadata?: Readonly<Record<string, unknown>> | undefined
  readonly source?: { readonly id: string } | undefined
}

/** 権限判定には分割後の断片しか届かないため、実行前フックでコマンド全文を控えて突き合わせる。 */
export class ShellCalls {
  readonly #calls = new Map<string, Call>()
  static readonly LIMIT = 500

  start(sessionID: string, id: string, input: unknown): void {
    if (typeof input !== "object" || input === null) return
    const { command, workdir } = input as Record<string, unknown>
    if (typeof command !== "string") return
    const key = `${sessionID}:${id}`
    this.#calls.delete(key)
    this.#calls.set(key, { sessionID, id, command, directory: typeof workdir === "string" ? workdir : undefined })
    if (this.#calls.size > ShellCalls.LIMIT) {
      const oldest = this.#calls.keys().next().value
      if (oldest !== undefined) this.#calls.delete(oldest)
    }
  }

  finish(sessionID: string, id: string): void {
    this.#calls.delete(`${sessionID}:${id}`)
  }

  /** 権限要求を審査対象に変換する。全文が分からなければ complete を false にする。 */
  resolve(event: PermissionInput, directory: string): Operation {
    const base = { action: event.action, segments: event.resources, directory }
    const metadata = event.metadata ?? {}
    if (event.action !== "shell") {
      const complete = metadata.input !== undefined
      const content = complete ? JSON.stringify(metadata.input) : event.resources.join("\n")
      return { ...base, content, complete }
    }
    // 自動化の登録では、コマンド全文がメタデータに入る。
    if (typeof metadata.command === "string") return { ...base, content: metadata.command, complete: true }
    const call = event.source && this.#calls.get(`${event.sessionID}:${event.source.id}`)
    if (!call) return { ...base, content: event.resources.join("\n"), complete: false }
    return { ...base, content: call.command, directory: call.directory ?? directory, complete: true }
  }
}
