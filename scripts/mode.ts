/**
 * 本番の設定を、強制（enforce）か観察（observe）に切り替える。
 * 強制では、プラグインを読み込めないときに人への確認になるよう、シェルとシェル相当のMCPの基本設定も ask にする。
 * 使い方: npm run mode -- enforce|observe [--package <配置先>]
 */
import { readFile, rename, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { FALLBACK_ACTIONS } from "../src/config.ts"

const { positionals, values } = parseArgs({ allowPositionals: true, options: { package: { type: "string" } } })
const mode = positionals[0]
if (mode !== "enforce" && mode !== "observe") throw new Error("enforce か observe を指定してください")

const path = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode", "opencode.json")
const before = await readFile(path, "utf8")

/** 書式を保つため、1か所だけの一致を置き換える。 */
function replace(text: string, pattern: RegExp, value: (match: string, ...groups: string[]) => string): string {
  const found = text.match(new RegExp(pattern, "g"))?.length ?? 0
  if (found !== 1)
    throw new Error(`設定の書き方を判別できません（${pattern.source}: ${found}か所）。手動で変更してください`)
  return text.replace(pattern, value)
}

let text = replace(before, /"mode":\s*"(?:enforce|observe)"/, () => `"mode": "${mode}"`)
for (const action of FALLBACK_ACTIONS)
  text = text.replace(new RegExp(`^[ \\t]*"${action}":[ \\t]*"ask",[ \\t]*\\r?\\n`, "m"), "")
if (mode === "enforce")
  text = replace(
    text,
    /("permission":\s*\{\r?\n)([ \t]*)("\*":\s*"allow",)(\r?\n)/,
    (_, open, indent, all, newline) =>
      `${open}${indent}${all}${newline}${FALLBACK_ACTIONS.map((action) => `${indent}"${action}": "ask",${newline}`).join("")}`,
  )
if (values.package !== undefined) {
  const target = values.package.replaceAll("\\", "/")
  text = replace(text, /"package":\s*"[^"]*opencode-safety-plugin[^"]*"/i, () => `"package": "${target}"`)
}

// 壊れた設定を書かない。
const config = JSON.parse(text)
const expected = mode === "enforce" ? "ask" : undefined
if (config.permission?.["*"] !== "allow" || FALLBACK_ACTIONS.some((action) => config.permission[action] !== expected))
  throw new Error("権限設定が想定と違います。手動で確認してください")
if (text === before) console.log("変更はありません")
else {
  await writeFile(`${path}.tmp`, text)
  await rename(`${path}.tmp`, path)
  console.log(`切り替えました: ${mode}`)
}
