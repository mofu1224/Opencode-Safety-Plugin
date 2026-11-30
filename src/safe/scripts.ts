import { either, except, version, words, type Check } from "./checks.ts"

const REPORT = words(
  "status|--status|doctor|version|--version|-V|check|verify|validate|lint|test|tests|selftest|self-test|--self-test|--check|list|--list|info|--help|-h|help|--json",
)
const RISKY_NAME =
  /(uninstall|install|deploy|publish|release|delete|remove|clean|reset|wipe|push|format|purge|drop|destroy|erase|kill|stop|update|upgrade|setup|migrate|restore|sync|upload|send)/i
/** 検証用と分かる名前。 */
const VERIFY_NAME =
  /^(check|verify|validate|lint|test|tests|run[_-]?tests|selftest|smoke|typecheck|build)([_.-][\w-]+)?$/i
const PLAIN_ARGS = except(
  /^--?(fix|write|apply|delete|remove|force|clean|install|push|upload|update|overwrite|publish|yes|y|out|output|o)\b|[&|<>^%!"`;$]/i,
)
/** `.\` などで始まる、作業場所の中のスクリプト。中身はモデルにも見えないため、名前と引数で決める。 */
export const isLocalScript = (head: string, args: Parameters<Check>[0]): boolean => {
  if (/^\.[\\/](gradlew(\.bat)?|build\.(cmd|bat))$/i.test(head) && args.length > 0 && gradle(args)) return true
  const match = /^(?:\.[\\/])?((?:[\w.-]+[\\/])*)([\w-]+)\.(cmd|bat|ps1|sh)$/i.exec(head)
  if (!match || /(^|[\\/])\.\.([\\/]|$)/.test(match[1] as string) || !/[\\/]/.test(head)) return false
  const name = match[2] as string
  if (RISKY_NAME.test(head) || !PLAIN_ARGS(args)) return false
  if (VERIFY_NAME.test(name)) return args.every(({ value }) => !RISKY_NAME.test(value))
  return args.length >= 1 && args.length <= 2 && REPORT(args)
}
/** `python tools/check_x.py` のような検証用のスクリプト。 */
export const isVerifyPython: Check = ([script, ...args]) => {
  const match = /^(?:\.[\\/])?((?:[\w-]+[\\/])*)([\w-]+)\.py$/.exec(script?.value ?? "")
  return (
    match !== null &&
    VERIFY_NAME.test(match[2] as string) &&
    !/^build/i.test(match[2] as string) &&
    !RISKY_NAME.test(match[2] as string) &&
    PLAIN_ARGS(args) &&
    args.every(({ value }) => !RISKY_NAME.test(value))
  )
}

export const gradle: Check = either(
  version,
  words(
    ":?(?:[\\w-]+:)*(?:test|check|lint|assemble|build|compile|tasks|dependencies|projects)\\w*|--offline|--console=plain|--no-daemon|--stacktrace|-q|--quiet|--info",
  ),
)
