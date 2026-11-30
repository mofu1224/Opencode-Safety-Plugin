import { isSensitive } from "./sensitive.ts"
import { isSafeShell } from "./shell.ts"

const READ_MODES: Readonly<Record<string, RegExp>> = {
  "windows-mcp_filesystem": /^(read|list|info|search)$/,
  "windows-mcp_process": /^list$/,
  "windows-mcp_registry": /^(get|list)$/,
}

/** MCPの入力が、安全な操作か。 */
export function isSafeMcp(action: string, input: string, safeCommands: readonly string[] = []): boolean {
  let value: unknown
  try {
    value = JSON.parse(input)
  } catch {
    return false
  }
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  const name = action.toLowerCase()
  if (name === "windows-mcp_powershell" || name === "macos-mcp_shell")
    return (
      typeof record.command === "string" &&
      isSafeShell(record.command, name === "macos-mcp_shell" ? "posix" : "powershell", safeCommands)
    )
  const modes = READ_MODES[name]
  return (
    modes !== undefined &&
    typeof record.mode === "string" &&
    modes.test(record.mode) &&
    !isSensitive(input.replaceAll("\\\\", "\\"))
  )
}
