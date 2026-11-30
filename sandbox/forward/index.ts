/**
 * 判定収集用。シェルのコマンドを、すべてサンドボックスでの実行に置き換える。
 * 置き換え後の形だけを権限規則で許可するので、これが動かなければホストでは何も実行されない。
 */
import { Buffer } from "node:buffer"
import { basename } from "node:path"
import { Plugin } from "@opencode/plugin"

export default Plugin.define({
  id: "opencode-sandbox-forward",
  async setup(ctx) {
    const task = basename(ctx.location.directory)
    await ctx.shell.hook("create.before", (event) => {
      if (!/^[a-z0-9-]+$/.test(task)) throw new Error("課題のフォルダではありません")
      const encoded = Buffer.from(event.command, "utf8").toString("base64")
      event.command = `wsl.exe -d ${ctx.options.distro} -u root --cd / -- bash /opt/sandbox/exec.sh ${task} ${encoded}`
      event.cwd = ctx.location.directory
    })
  },
})
