import { Buffer } from "node:buffer"
import { redact } from "./redact.ts"
import type { Evidence, Operation } from "./types.ts"

export const MAX_COMMAND = 40_000
const MAX_MESSAGE = 4_000
const MAX_MESSAGES_TOTAL = 12_000
const MAX_MESSAGES = 6

export interface SessionReader {
  get(sessionID: string): Promise<{ readonly parentID?: string | null | undefined }>
  messages(sessionID: string): Promise<readonly { readonly type: string; readonly text?: unknown }[]>
}

/** PowerShellの -EncodedCommand を復号する。 */
export function decodeCommands(command: string): string[] {
  const pattern = /\s[-/]e(?:nc|c|ncodedcommand|ncoded)?\s+["']?([A-Za-z0-9+/=]{8,})/gi
  return [...command.matchAll(pattern)].map((match) => Buffer.from(match[1] ?? "", "base64").toString("utf16le"))
}

/**
 * 直近のユーザー発言。サブエージェントのセッションでは依頼文をエージェントが書くため、
 * 最上位のセッションまでさかのぼり、人の発言だけを読む。
 */
export async function readUserMessages(reader: SessionReader, sessionID: string): Promise<string[]> {
  let current = sessionID
  for (let depth = 0; ; depth++) {
    const parent = (await reader.get(current)).parentID
    if (!parent) break
    if (depth >= 16) throw new Error("セッションの親をたどれません")
    current = parent
  }
  const texts = (await reader.messages(current))
    .filter((message) => message.type === "user" && typeof message.text === "string")
    .map((message) => stripInjected(message.text as string))
    .filter((text) => text !== "")

  const selected: string[] = []
  let total = 0
  for (const text of texts.slice(-MAX_MESSAGES).reverse()) {
    const clipped = text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE)}…<TRUNCATED>` : text
    if (total + clipped.length > MAX_MESSAGES_TOTAL) break
    total += clipped.length
    selected.unshift(clipped)
  }
  return selected
}

/** ユーザーが書いていない挿入文と貼り付けを除く。貼り付けの中の指示を承認とみなさないため。 */
function stripInjected(text: string): string {
  return text
    .replace(/<(system-reminder|system-update|pasted_content)\b[^>]*>[\s\S]*?(<\/\1[^>]*>|$)/gi, "<OMITTED>")
    .trim()
}

/** 審査に渡す証拠。長すぎるときは、切り詰めて見落とすより審査不能として扱う。 */
export function buildEvidence(operation: Operation, userMessages: readonly string[]): Evidence | undefined {
  const decoded = decodeCommands(operation.content)
  const length = operation.content.length + decoded.reduce((sum, text) => sum + text.length, 0)
  if (length > MAX_COMMAND) return undefined
  return {
    action: operation.action,
    command: redact(operation.content),
    decoded: decoded.map(redact),
    directory: redact(operation.directory),
    userMessages: userMessages.map(redact),
  }
}
