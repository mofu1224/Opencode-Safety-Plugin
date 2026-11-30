type Replacement = string | ((match: string, ...groups: string[]) => string)

// 外部APIへ送る前に、値だけを伏せる。「秘密値がある」ことは判定に必要なので目印を残す。
const PATTERNS: readonly (readonly [RegExp, Replacement])[] = [
  [/-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g, "<PRIVATE_KEY>"],
  [/\b(gh[pousr]_|github_pat_)[A-Za-z0-9_]{16,}/g, "<SECRET>"],
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, "<SECRET>"],
  [/\b(hf_|npm_|glpat-|xox[abprs]-)[A-Za-z0-9_-]{10,}/g, "<SECRET>"],
  [/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, "<SECRET>"],
  [/\bAIza[A-Za-z0-9_-]{30,}/g, "<SECRET>"],
  [/\beyJ[A-Za-z0-9_-]{8,4000}\.[A-Za-z0-9_-]{8,8000}\.[A-Za-z0-9_-]{4,}/g, "<SECRET>"],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 <SECRET>"],
  [/(\b[a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/:@"']{1,200}:[^\s/@"']{1,200}@/gi, "$1<SECRET>@"],
  [
    /((?:api[_-]?key|access[_-]?key|secret|token|passw(?:or)?d|pwd|credential)[\w-]{0,40}["']?\s{0,20}[:=]\s{0,20})("[^"]*"|'[^']*'|[^\s,;&|"'}]+)/gi,
    (match, key, value) => (value.startsWith("$") || value.startsWith("<") ? match : `${key}<SECRET>`),
  ],
  [/(\s--?(?:password|passwd|token|api-key|secret)\s+)("[^"]*"|'[^']*'|[^\s"']+)/gi, "$1<SECRET>"],
  [/(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(\.[A-Za-z0-9-]{1,63}){1,8}\b/g, "<EMAIL>"],
  [/([A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/))[^\\/\s"']+/gi, "$1<USER>"],
  [/(\/(?:home|Users)\/)[^/\s"']+/g, "$1<USER>"],
]

export function redact(text: string): string {
  let result = text
  for (const [pattern, replacement] of PATTERNS)
    result =
      typeof replacement === "string" ? result.replace(pattern, replacement) : result.replace(pattern, replacement)
  return result
}
