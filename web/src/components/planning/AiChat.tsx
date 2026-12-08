import { useEffect, useRef, useState } from 'react'
import { StrategyConvert } from './StrategyConvert'

interface Msg {
  role: 'user' | 'assistant'
  content: string
}

// crypto.randomUUID() is only available in secure contexts (https/localhost);
// the app is served over plain http on the tailnet, so provide a fallback.
function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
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

const SUGGESTIONS = [
  'Explain the Kalshi 15m BTC window',
  'What edges exist over a coinflip?',
  'Draft a mean-reversion exit rule',
  'How is Brier score computed?',
]

// minimal markdown: **bold**, `code`, ```fenced blocks```
function renderMd(text: string) {
  const blocks: { type: 'code' | 'text'; body: string }[] = []
  const fence = /```(\w*)\n?([\s\S]*?)```/g
  let m: RegExpExecArray | null
  let last = 0
  while ((m = fence.exec(text)) !== null) {
    if (m.index > last) blocks.push({ type: 'text', body: text.slice(last, m.index) })
    blocks.push({ type: 'code', body: m[2] })
    last = m.index + m[0].length
  }
  if (last < text.length) blocks.push({ type: 'text', body: text.slice(last) })
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
      if (part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>
      if (part.startsWith('`') && part.endsWith('`'))
        return (
          <code key={i} className="px-1.5 py-0.5 rounded bg-neutral-200/70 text-[13px] font-mono">
            {part.slice(1, -1)}
          </code>
        )
      return <span key={i}>{part}</span>
    })
  return blocks.map((b, i) =>
    b.type === 'code' ? (
      <div key={i} className="relative group my-2">
        <pre className="rounded-lg bg-neutral-900 text-neutral-100 p-3 text-[12.5px] font-mono overflow-x-auto whitespace-pre">{b.body}</pre>
        <button
          onClick={() => navigator.clipboard?.writeText(b.body)}
          className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 transition px-2 py-0.5 rounded bg-neutral-700 text-white text-[10px]"
        >
          Copy
        </button>
      </div>
    ) : (
      <p key={i} className="whitespace-pre-wrap leading-relaxed">
        {inline(b.body)}
      </p>
    ),
  )
}

export function AiChat() {
  const [chats, setChats] = useState<Chat[]>(loadChats)
  const [activeId, setActiveId] = useState<string>(() => loadChats()[0]?.id || '')
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<number | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)

  const active = chats.find((c) => c.id === activeId)

  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(chats.slice(0, 30)))
    } catch {
      // storage full or unavailable — keep the session in memory
    }
  }, [chats])
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [active?.messages.length, busy])
  useEffect(() => {
    const ta = taRef.current
    if (ta) {
      ta.style.height = 'auto'
      ta.style.height = Math.min(ta.scrollHeight, 160) + 'px'
    }
  }, [input])

  const newChat = () => {
    const c: Chat = { id: newId(), title: 'New chat', messages: [] }
    setChats((p) => [c, ...p])
    setActiveId(c.id)
    taRef.current?.focus()
  }

  const send = async (textArg?: string) => {
    const text = (textArg ?? input).trim()
    if (!text || busy) return
    let chat = active
    if (!chat) {
      chat = { id: newId(), title: 'New chat', messages: [] }
      setChats((p) => [chat as Chat, ...p])
      setActiveId(chat.id)
    }
    const chatId = chat.id
    const history: Msg[] = [...chat.messages, { role: 'user', content: text }]
    setChats((p) => p.map((c) => (c.id === chatId ? { ...c, title: c.messages.length === 0 ? text.slice(0, 40) : c.title, messages: history } : c)))
    setInput('')
    setBusy(true)
    try {
      const r = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history.slice(-20).map((m) => ({ role: m.role, content: m.content })) }),
      })
      let d: any = null
      try { d = await r.json() } catch { /* non-JSON error body */ }
      const detail = d && d.detail ? (typeof d.detail === 'string' ? d.detail : JSON.stringify(d.detail)) : ''
      const reply = (d && (d.content || detail)) || (r.ok ? '(no reply)' : `Request failed (${r.status})`)
      setChats((p) => p.map((c) => (c.id === chatId ? { ...c, messages: [...c.messages, { role: 'assistant', content: reply }] } : c)))
    } catch (e) {
      setChats((p) => p.map((c) => (c.id === chatId ? { ...c, messages: [...c.messages, { role: 'assistant', content: `Network error: ${e}` }] } : c)))
    } finally {
      setBusy(false)
    }
  }

  const del = (id: string) => {
    setChats((p) => p.filter((c) => c.id !== id))
    if (id === activeId) setActiveId('')
  }

  return (
    <div className="flex h-[calc(100vh-72px)] w-full bg-[#F1ECE2]">
      {/* sidebar — Open-WebUI style dark */}
      <aside className="w-60 shrink-0 bg-[#EAE3D4] text-[#1A1813] border-r border-[#D5CCBA] flex flex-col">
        <div className="p-3">
          <button
            onClick={newChat}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-xl bg-[#1A1813] text-[#F1ECE2] hover:bg-[#3A3428] transition text-sm font-medium"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 5v14M5 12h14" />
            </svg>
            New chat
          </button>
        </div>
        <div className="px-4 pb-1 text-[10px] uppercase tracking-widest text-[#6B655A]">Conversations</div>
        <div className="flex-1 overflow-y-auto px-2 space-y-0.5">
          {chats.map((c) => (
            <div key={c.id} className={`group flex items-center rounded-lg ${c.id === activeId ? 'bg-[#D5CCBA]' : 'hover:bg-[#E0D8C6]'}`}>
              <button onClick={() => setActiveId(c.id)} className="flex-1 text-left px-3 py-2 truncate text-[13px] text-[#1A1813]">
                {c.title}
              </button>
              <button onClick={() => del(c.id)} className="opacity-0 group-hover:opacity-100 pr-2 text-[#6B655A] hover:text-red-500 text-xs">
                ✕
              </button>
            </div>
          ))}
        </div>
        <div className="p-3 border-t border-[#D5CCBA] flex items-center gap-2 text-[11px] text-[#6B655A]">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
          glm-5 · 9Router
        </div>
      </aside>

      {/* chat column */}
      <div className="flex-1 flex flex-col min-w-0 bg-white">
        <div className="h-12 border-b border-neutral-200 flex items-center px-6 gap-3">
          <span className="text-sm font-semibold text-neutral-800">{active?.title ?? 'New chat'}</span>
          <span className="px-2 py-0.5 rounded-full bg-[#F1ECE2] border border-[#D5CCBA] text-[10px] text-[#6B655A] font-medium">glm-5</span>
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="max-w-3xl mx-auto px-6 py-6 space-y-6">
            {(!active || active.messages.length === 0) && (
              <div className="pt-24 text-center">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-[#D5CCBA] flex items-center justify-center text-[#1A1813] text-xl font-bold">
                  A
                </div>
                <h2 className="mt-4 text-xl font-semibold text-[#1A1813]">How can I help?</h2>
                <p className="text-sm text-[#6B655A] mt-1">Markets, strategy logic, Pine snippets — on our own model lane.</p>
                <div className="mt-6 grid grid-cols-2 gap-2 max-w-lg mx-auto">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      onClick={() => send(s)}
                      className="text-left text-[13px] px-3 py-2.5 rounded-xl border border-neutral-200 hover:border-neutral-400 hover:bg-neutral-50 transition text-neutral-700"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {active?.messages.map((m, i) => (
              <div key={i} className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : ''}`}>
                {m.role === 'assistant' && (
                  <div className="w-8 h-8 shrink-0 rounded-lg bg-[#D5CCBA] flex items-center justify-center text-[#1A1813] text-xs font-bold">
                    A
                  </div>
                )}
                <div className={`max-w-[78%] group ${m.role === 'user' ? 'bg-[#E7E0D2] text-[#1A1813] border border-[#D5CCBA] rounded-2xl rounded-br-md px-4 py-2.5 text-[14px] whitespace-pre-wrap' : 'text-[14px] text-[#1A1813]'}`}>
                  {m.role === 'assistant' ? (
                    <div className="space-y-1">
                      {renderMd(m.content)}
                      <button
                        onClick={() => {
                          navigator.clipboard?.writeText(m.content)
                          setCopied(i)
                          setTimeout(() => setCopied(null), 1200)
                        }}
                        className="opacity-0 group-hover:opacity-100 mt-1 text-[11px] text-neutral-400 hover:text-neutral-600"
                      >
                        {copied === i ? '✓ Copied' : 'Copy'}
                      </button>
                    </div>
                  ) : (
                    m.content
                  )}
                </div>
              </div>
            ))}
            {busy && (
              <div className="flex gap-3">
                <div className="w-8 h-8 rounded-lg bg-[#D5CCBA] flex items-center justify-center text-[#1A1813] text-xs font-bold">A</div>
                <div className="flex gap-1 items-center h-8">
                  {[0, 1, 2].map((d) => (
                    <span key={d} className="w-1.5 h-1.5 rounded-full bg-neutral-400 animate-bounce" style={{ animationDelay: `${d * 150}ms` }} />
                  ))}
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* composer */}
        <div className="border-t border-neutral-200 p-4 bg-white">
          <div className="max-w-3xl mx-auto">
            <div className="flex items-end gap-2 rounded-2xl border border-neutral-300 focus-within:ring-1 focus-within:ring-neutral-400 bg-white shadow-sm px-3 py-2">
              <textarea
                ref={taRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    send()
                  }
                }}
                placeholder="Message the AI…"
                rows={1}
                className="flex-1 resize-none outline-none text-[14px] text-neutral-800 placeholder:text-neutral-400 max-h-40 bg-transparent"
              />
              <button
                onClick={() => send()}
                disabled={busy || !input.trim()}
                className="w-9 h-9 shrink-0 rounded-xl bg-[#1A1813] hover:bg-[#3A3428] disabled:opacity-30 text-[#F1ECE2] flex items-center justify-center transition"
                title="Send"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M3.4 20.4l17.5-8.4c.8-.4.8-1.6 0-2L3.4 1.6c-.7-.3-1.4.3-1.2 1L4 10.2c.1.4.4.7.8.7l7.7.8-7.7.8c-.4 0-.7.3-.8.7L2.2 19.4c-.2.7.5 1.3 1.2 1z" />
                </svg>
              </button>
            </div>
            <div className="mt-1.5 text-center text-[10px] text-neutral-400">Enter to send · Shift+Enter for a new line · plans always require your approval</div>
          </div>
        </div>
      </div>

      {/* converter panel */}
      <div className="w-[400px] shrink-0 border-l border-neutral-200 bg-neutral-50 overflow-y-auto hidden 2xl:block">
        <div className="p-3 text-xs font-semibold uppercase tracking-widest text-neutral-500">Strategy converter</div>
        <div className="p-2">
          <StrategyConvert />
        </div>
      </div>
    </div>
  )
}
