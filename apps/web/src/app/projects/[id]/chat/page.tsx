'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ChevronRight, Send, Sparkles, Trash2 } from 'lucide-react';
import ChatMarkdown from '@/components/ChatMarkdown';
import { clearChatHistory, fetchChatHistory, streamProjectChat } from '@/lib/chatStream';

type PageMsg = { role: 'user' | 'assistant'; content: string; sources?: string[] };

const INITIAL_MESSAGE: PageMsg = {
  role: 'assistant',
  content: 'Hello! I am grounded on this repository. Ask me anything about the architecture or code.',
};

export default function ChatPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const [messages, setMessages] = useState<PageMsg[]>([INITIAL_MESSAGE]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      router.push('/login');
      return;
    }
    fetchChatHistory(params.id, token).then((history) => {
      if (history.length > 0) {
        setMessages(history.map((m) => ({
          role: m.role === 'user' ? 'user' : 'assistant',
          content: m.content,
        })));
      }
    });
  }, [params.id, router]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, loading]);

  const handleClear = async () => {
    if (loading) return;
    const token = localStorage.getItem('token');
    if (!token) return router.push('/login');
    await clearChatHistory(params.id, token);
    setMessages([INITIAL_MESSAGE]);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || loading) return;

    const token = localStorage.getItem('token');
    if (!token) return router.push('/login');

    const userMessage = input.trim();
    setMessages((prev) => [...prev, { role: 'user', content: userMessage }, { role: 'assistant', content: '' }]);
    setInput('');
    setLoading(true);

    try {
      let receivedAny = false;
      const result = await streamProjectChat({
        projectId: params.id,
        message: userMessage,
        token,
        onToken: (chunk) => {
          receivedAny = true;
          setMessages((prev) => {
            const updated = [...prev];
            const last = updated[updated.length - 1];
            if (last && last.role === 'assistant') {
              updated[updated.length - 1] = { ...last, content: last.content + chunk };
            }
            return updated;
          });
        },
      });
      if (result.unauthorized) {
        localStorage.removeItem('token');
        router.push('/login');
        return;
      }
      if (!receivedAny && result.fullReply) {
        setMessages((prev) => {
          const updated = [...prev];
          updated[updated.length - 1] = { role: 'assistant', content: result.fullReply };
          return updated;
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error connecting to the AI server.';
      setMessages((prev) => {
        const updated = [...prev];
        updated[updated.length - 1] = { role: 'assistant', content: msg };
        return updated;
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="page max-w-4xl flex flex-col" style={{ height: 'calc(100vh - 4rem)' }}>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/projects">Projects</Link>
        <ChevronRight size={14} />
        <Link href={`/projects/${params.id}`}>Project</Link>
        <ChevronRight size={14} />
        <span className="text-slate-900">AI assistant</span>
      </nav>
      <div className="flex items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center"><Sparkles size={20} /></span>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">AI assistant</h1>
            <p className="text-sm text-slate-500">Live streamed answers grounded in this repository.</p>
          </div>
        </div>
        {messages.length > 1 && (
          <button
            type="button"
            onClick={handleClear}
            disabled={loading}
            className="btn btn-secondary text-xs"
          >
            <Trash2 size={14} /> Clear history
          </button>
        )}
      </div>

      <div className="card flex-1 flex flex-col min-h-0">
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-6 space-y-4">
          {messages.map((m, i) => {
            if (m.role === 'assistant' && m.content === '' && loading) return null;
            return (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`px-4 py-3 rounded-2xl max-w-[88%] text-sm leading-relaxed ${m.role === 'user' ? 'bg-indigo-600 text-white rounded-br-md whitespace-pre-wrap' : 'bg-slate-100 text-slate-800 rounded-bl-md'}`}>
                  {m.role === 'user' ? (
                    <div>{m.content}</div>
                  ) : (
                    <ChatMarkdown text={m.content} variant="light" />
                  )}
                  {m.sources && m.sources.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-slate-200 text-xs text-slate-500">
                      <span className="font-semibold">Sources:</span> {m.sources.join(', ')}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {loading && messages[messages.length - 1]?.content === '' && (
            <div className="flex justify-start">
              <div className="px-4 py-3 rounded-2xl rounded-bl-md bg-slate-100 text-slate-500 text-sm animate-pulse">Thinking…</div>
            </div>
          )}
        </div>

        <form onSubmit={handleSend} className="flex gap-2 p-4 border-t border-slate-200">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={loading}
            className="input flex-1"
            placeholder="Ask about the codebase…"
            aria-label="Message"
          />
          <button disabled={loading || !input.trim()} className="btn btn-primary">
            <Send size={16} /> Send
          </button>
        </form>
      </div>
    </div>
  );
}
