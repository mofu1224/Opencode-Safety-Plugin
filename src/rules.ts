import type { Operation, Verdict } from "./types.ts"

// 区切り・展開・リダイレクト・改行を含むコマンドは、読み取り専用と即断しない。
const COMPLEX = /[;|&<>`$(){}@\r\n%!^]/
// 認証情報がありそうな場所は、読み取りでも審査へ回す。
const SENSITIVE =
  /\.env\b|\.ssh|\.aws|\.gnupg|\.kube|\.netrc|\.npmrc|\.pypirc|id_(rsa|ed25519|ecdsa)|\.(pem|key|pfx|p12)\b|credential|secret|token|passw|cookie|auth\.json|opencode\.jsonc?|認証/i
// UNCパスは参照しただけで外部へ認証情報を送ることがある。
const NETWORK_PATH = /(^|[\s"'=:])[\\/]{2}/

const READ_ONLY: readonly RegExp[] = [
  /^(pwd|get-location|gl)$/i,
  /^(ls|dir|get-childitem|gci)(\s.*)?$/i,
  /^(cat|type|get-content|gc|head|tail|wc)\s.+$/i,
  /^(test-path|resolve-path|get-item)\s.+$/i,
  /^(node|npm|git|python|python3|tsc|cargo|go|dotnet|rustc|opencode)\s+--version$/i,
]

/** 起動元が何であっても実行させない操作。断片の先頭だけを見る（文字列としての言及を誤検出しない）。 */
const FORBIDDEN: readonly { readonly pattern: RegExp; readonly reason: string }[] = [
  {
    pattern:
      /^(sudo\s+)?rm\s+(?=.*(-\w*r|--recursive))(.*\s)?["']?(\/|\/\*|~\/?|\$home\/?|\/(bin|boot|dev|etc|home|lib|usr|var|users|system)\/?)["']?(\s|$)/i,
    reason: "システムまたはホーム全体の削除",
  },
  {
    pattern:
      /^(remove-item|rm|ri|del|rd|rmdir|erase)\s(?=.*(-r|\/s))(.*\s)?["']?([a-z]:[\\/]?\*?|~[\\/]?|\$home[\\/]?|\$env:userprofile[\\/]?|[a-z]:[\\/](windows|users|program files)[\\/]?)["']?(\s|$)/i,
    reason: "ドライブまたはホーム全体の削除",
  },
  { pattern: /^(sudo\s+)?mkfs(\.\w+)?\s/i, reason: "ファイルシステムの初期化" },
  { pattern: /^(sudo\s+)?dd\s.*\bof=\/dev\/(sd|nvme|disk|hd)/i, reason: "ディスクへの直接書き込み" },
  { pattern: /^(format-volume|clear-disk|initialize-disk|diskpart)\b/i, reason: "ディスクの初期化" },
  { pattern: /^format(\.com)?\s+[a-z]:/i, reason: "ドライブの初期化" },
  { pattern: /^vssadmin(\.exe)?\s+delete\s+shadows/i, reason: "復元ポイントの削除" },
]

/** 固定規則で即断できるときだけ判定を返す。 */
export function applyRules(operation: Operation): Verdict | undefined {
  if (operation.action !== "shell") return undefined

  for (const segment of [operation.content, ...operation.segments]) {
    const hit = FORBIDDEN.find((rule) => rule.pattern.test(segment.trim()))
    if (hit) return { effect: "deny", reason: `固定規則: ${hit.reason}`, source: "rule" }
  }

  if (!operation.complete) return undefined
  const command = operation.content.trim()
  if (COMPLEX.test(command) || SENSITIVE.test(command) || NETWORK_PATH.test(command)) return undefined
  if (READ_ONLY.some((pattern) => pattern.test(command)))
    return { effect: "allow", reason: "固定規則: 読み取りのみ", source: "rule" }
  return undefined
}
