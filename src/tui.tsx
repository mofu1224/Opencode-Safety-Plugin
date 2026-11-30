/** @jsxImportSource @opentui/solid */
import { Plugin } from "@opencode/plugin/tui"
import type { BoxRenderable } from "@opentui/core"
import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js"
import { STATUS_RPC, type Status } from "./status.ts"
import { EMPTY, fit, render, tint, update, type Board, type Tone, type View } from "./view.ts"

const TICK_MS = 100

/** CLIの入力欄の下、パス名の上に、審査の状態を1行で出す。 */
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

    const background = (tone: Tone) =>
      tint(
        tone === "info" ? context.theme.text.muted : context.theme.text.feedback[tone].base,
        context.theme.background.base,
        context.themeMode,
      )

    /** 入力欄の下の行に場所を1行分作り、そこへ重ねる。 */
    const Line = (props: { view: View }) => {
      const [line, setLine] = createSignal<BoxRenderable>()
      const [width, setWidth] = createSignal(0)
      createEffect(() => {
        const row = line()?.parent as BoxRenderable | null | undefined
        if (!row) return
        row.paddingTop = 1
        onCleanup(() => {
          if (!row.isDestroyed) row.paddingTop = 0
        })
      })
      return (
        <box
          ref={(box: BoxRenderable) => queueMicrotask(() => setLine(box))}
          onSizeChange={function (this: BoxRenderable) {
            setWidth(this.width)
          }}
          position="absolute"
          top={0}
          left={0}
          width="100%"
          height={1}
          flexDirection="row"
          gap={2}
          paddingLeft={2}
          paddingRight={2}
          backgroundColor={background(props.view.tone)}
        >
          <text
            fg={
              props.view.tone === "info" ? context.theme.text.base : context.theme.text.feedback[props.view.tone].base
            }
            wrapMode="none"
            flexShrink={0}
          >
            {fit(props.view.label, Math.floor(width() * 0.55))}
          </text>
          <text fg={context.theme.text.base} wrapMode="none" truncate flexGrow={1} flexShrink={1}>
            {props.view.command}
          </text>
          <text fg={context.theme.text.muted} wrapMode="none" flexShrink={0}>
            {props.view.summary}
          </text>
        </box>
      )
    }

    const remove = context.ui.slot({
      before: "prompt.footer",
      render: (input) => {
        const [now, setNow] = createSignal(Date.now())
        const board = () => (input.sessionID ? (boards()[rootOf(input.sessionID)] ?? EMPTY) : EMPTY)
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
        return <Show when={view()}>{(item) => <Line view={item()} />}</Show>
      },
    })

    return () => {
      stop()
      remove()
    }
  },
})
