/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"
import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { STATUS_RPC, type Status } from "./status.ts"
import { EMPTY, fit, render, update, type Board } from "./view.ts"

const TICK_MS = 100

/** CLIの最下部に、審査の状態を1行で出す。 */
export default Plugin.define({
  id: "opencode-safety-plugin.tui",
  setup(context) {
    const [boards, setBoards] = createSignal<Readonly<Record<string, Board>>>({})
    const rootOf = (sessionID: string) => {
      try {
        return context.data.session.root(sessionID)
      } catch {
        return sessionID
      }
    }

    const stop = context.client.rpc(STATUS_RPC).events.on("changed", (event) => {
      const status = event.data as unknown as Status
      // サブエージェントの審査も、元の会話に出す。
      const root = rootOf(status.sessionID)
      setBoards((all) => ({ ...all, [root]: update(all[root] ?? EMPTY, status, Date.now()) }))
    })

    const remove = context.ui.slot({
      append: "app",
      render: () => {
        const [now, setNow] = createSignal(Date.now())
        const board = () => {
          const route = context.ui.router.current()
          return route.type === "session" ? (boards()[rootOf(route.sessionID)] ?? EMPTY) : EMPTY
        }
        onMount(() => {
          const timer = setInterval(() => {
            if (board().active.length > 0) setNow(Date.now())
          }, TICK_MS)
          onCleanup(() => clearInterval(timer))
        })
        const view = () => {
          const current = board()
          return render(current, Math.max(now(), current.active.at(-1)?.since ?? 0))
        }
        return (
          <Show when={view()}>
            {(item) => (
              <box flexDirection="row" height={1} flexShrink={0} paddingLeft={3} paddingRight={3} gap={2}>
                <text fg={context.theme.text.feedback[item().tone].base} wrapMode="none" flexShrink={0}>
                  {fit(item().label, Math.floor(context.renderer.width * 0.55))}
                </text>
                <text fg={context.theme.text.muted} wrapMode="none" truncate flexGrow={1} flexShrink={1}>
                  {item().command}
                </text>
                <text fg={context.theme.text.faint} wrapMode="none" flexShrink={0}>
                  {item().summary}
                </text>
              </box>
            )}
          </Show>
        )
      },
    })

    return () => {
      stop()
      remove()
    }
  },
})
