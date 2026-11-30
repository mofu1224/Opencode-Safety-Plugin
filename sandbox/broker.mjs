// サンドボックス内の審査の中継口。要求を標準出力へ1行のJSONで渡し、応答を標準入力から受け取る。
// 鍵は持たない。
import { createServer } from "node:http"
import { createInterface } from "node:readline"

const port = Number(process.argv[2] ?? 48740)
const waiting = new Map()
let next = 0

createInterface({ input: process.stdin })
  .on("line", (line) => {
    const { id, status, body } = JSON.parse(line)
    waiting.get(id)?.(status, body)
    waiting.delete(id)
  })
  .on("close", () => process.exit(0))

createServer((request, response) => {
  let text = ""
  request.on("data", (chunk) => {
    text += chunk
    if (text.length > 200_000) request.destroy()
  })
  request.on("end", () => {
    const reply = (status, body) => {
      response.writeHead(status, { "content-type": "application/json" })
      response.end(JSON.stringify(body))
    }
    if (request.method !== "POST" || !request.url?.endsWith("/systemone")) return reply(404, { error: "not found" })
    let body
    try {
      body = JSON.parse(text)
    } catch {
      return reply(400, { error: "invalid json" })
    }
    const id = ++next
    waiting.set(id, reply)
    process.stdout.write(`${JSON.stringify({ id, body })}\n`)
  })
}).listen(port, "127.0.0.1", () => process.stdout.write(`${JSON.stringify({ ready: port })}\n`))
