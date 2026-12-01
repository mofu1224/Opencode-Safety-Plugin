export type Effect = "allow" | "ask" | "deny"

export interface Verdict {
  readonly effect: Effect
  readonly reason: string
  /** 判定の出どころ。failure は審査できなかったことを表す。 */
  readonly source: "rule" | "model" | "failure"
  readonly probabilities?: Readonly<Record<string, number>>
}

/** 審査対象の操作。秘匿処理の前の値。 */
export interface Operation {
  readonly action: string
  /** シェルはコマンド全文、MCPは入力のJSON。 */
  readonly content: string
  /** OpenCodeが分割したコマンド断片。 */
  readonly segments: readonly string[]
  readonly directory: string
  /** 全文を特定できたか。できなければ自動許可しない。 */
  readonly complete: boolean
  /** シェルの構文。cmdなど不明なものは undefined で、固定規則では許可しない。 */
  readonly shell: "powershell" | "posix" | undefined
}

/** 何への返事かが分かる発言。inReplyTo はエージェントの文で、ユーザーの言葉ではない。 */
export interface Reply {
  readonly inReplyTo: string
  readonly reply: string
}

export interface Evidence {
  readonly action: string
  readonly command: string
  readonly decoded: readonly string[]
  readonly directory: string
  /** 1段目（承認の判断）だけに渡す。 */
  readonly userMessages?: readonly (string | Reply)[]
  /** 長い操作を分けたときの位置。 */
  readonly part?: string
}
