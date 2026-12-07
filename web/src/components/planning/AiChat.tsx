import { useEffect, useRef, useState } from 'react'
import { StrategyConvert } from './StrategyConvert'

interface Msg {
  role: 'user' | 'assistant'
  content: string
  ts: number
}

const STORE_KEY = 'algobots_ai_chats_v1'

interface Chat {
  id: string
  title: string
  messages: Msg[]
}

function loadChats(): Chat[] {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '[]')
  } catch {
    return []
  }
}

// AlgoBots: AI tab, Open-WebUI-style — chat with the model lane (9Router ->
// glm-5), history persisted locally, plus the strategy converter.
export function AiChat() {
  const [chats, setChats] = useState<Chat[]>(loadChats)
  const [activeId, setActiveId] = useState<string>(() => loadChats()[0]?.id || '')
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [showConvert, setShowConvert] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)

  const active = chats.find((c) => c.id === activeId)

  useEffect(() => {
    localStorage.setItem(STORE_KEY, JSON.stringify(chats.slice(0, 30)))
  }, [chats])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [active?.messages.length, busy])

  const newChat = () => {
    const c: Chat = { id: crypto.randomUUID(), title: 'New chat', messages: [] }
    setChats((prev) => [c, ...prev])
    setActiveId(c.id)
  }

  const send = async () => {
    const text = input.trim()
    if (!text || busy) return
    let chat = active
    if (!chat) {
      chat = { id: crypto.randomUUID(), title: text.slice(0, 40), messages: [] }
      setChats((prev) => [chat as Chat, ...prev])
      setActiveId(chat.id)
    }
    const userMsg: Msg = { role: 'user', content: text, ts: Date.now() }
    const history = [...chat.messages, userMsg]
    setChats((prev) => prev.map((c) => (c.id === chat!.id ? { ...c, title: c.messages.length === 0 ? text.slice(0, 40) : c.title, messages: history } : c)))
    setInput('')
    setBusy(true)
    try {
      const r = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: history.slice(-20).map((m) => ({ role: m.role, content: m.content })),
        }),
      })
      const d = await r.json()
      const reply: Msg = {
        role: 'assistant',
        content: d.content || d.detail || '(no reply)',
        ts: Date.now(),
      }
      setChats((prev) => prev.map((c) => (c.id === chat!.id ? { ...c, messages: [...c.messages, reply] } : c)))
    } catch (e) {
      setChats((prev) =>
        prev.map((c) => (c.id === chat!.id ? { ...c, messages: [...c.messages, { role: 'assistant', content: `Network error: ${e}`, ts: Date.now() }] } : c))
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-[calc(100vh-72px)] pt-[72px]">
      {/* sidebar */}
      <aside className="w-56 shrink-0 border-r border-neutral-200 bg-neutral-50 flex flex-col">
        <button
          onClick={newChat}
          className="m-3 px-3 py-2 rounded-lg bg-neutral-900 text-white text-sm font-medium hover:bg-neutral-700"
        >
          + New chat
        </button>
        <div className="px-3 pb-1 text-[10px] uppercase tracking-wide text-neutral-400">History</div>
        <div className="flex-1 overflow-y-auto px-2 space-y-1">
          {chats.map((c) => (
            <button
              key={c.id}
              onClick={() => setActiveId(c.id)}
              className={`w-full text-left px-2 py-1.5 rounded-md truncate text-xs ${
                c.id === activeId ? 'bg-neutral-200 text-neutral-900' : 'text-neutral-600 hover:bg-neutral-100'
              }`}
            >
              {c.title}
            </button>
          ))}
        </div>
        <div className="p-3 border-t border-neutral-200 text-[10px] text-neutral-400">glm-5 · 9Router lane</div>
      </aside>

      {/* chat area */}
      <div className="flex-1 flex flex-col min-w-0">
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
          {(active?.messages ?? []).map((m, i) => (
            <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[75%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap ${
                  m.role === 'user' ? 'bg-neutral-900 text-white' : 'bg-neutral-100 text-neutral-800'
                }`}
              >
                {m.content}
              </div>
            </div>
          ))}
          {busy && <div className="text-xs text-neutral-400 px-2">thinking…</div>}
          {active && active.messages.length === 0 && !busy && (
            <div className="text-sm text-neutral-400 max-w-md mx-auto mt-16 text-center">
              Ask anything — markets, strategy logic, or paste a Pine snippet. The model runs on our own lane.
            </div>
          )}
          <div ref={bottomRef} />
        </div>
        <div className="border-t border-neutral-200 p-4">
          <div className="flex gap-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send()
                }
              }}
              placeholder="Message the AI… (Enter to send, Shift+Enter for newline)"
              rows={2}
              className="flex-1 resize-none rounded-xl border border-neutral-300 px-3 py-2 text-sm text-neutral-800 bg-white focus:border-neutral-500 outline-none"
            />
            <button
              onClick={send}
              disabled={busy || !input.trim()}
              className="px-4 rounded-xl bg-neutral-900 text-white text-sm font-medium disabled:opacity-40 hover:bg-neutral-700"
            >
              Send
            </button>
          </div>
        </div>
      </div>

      {/* strategy converter drawer */}
      <div className="w-[420px] shrink-0 border-l border-neutral-200 bg-white overflow-y-auto hidden xl:block">
        <div className="p-3 sticky top-0 bg-white border-b border-neutral-200 flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Strategy converter</span>
          <button className="xl:hidden text-xs text-neutral-400" onClick={() => setShowConvert(false)}>
            ×
          </button>
        </div>
        <div className="p-2">
          <StrategyConvert />
        </div>
      </div>
    </div>
  )
}
