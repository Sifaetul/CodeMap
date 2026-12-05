'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Maximize2, Minimize2, Send, Sparkles, Trash2, X } from 'lucide-react';
import ProjectPicker, { ProjectOption } from './ProjectPicker';
import ChatMarkdown from './ChatMarkdown';
import { askSharedChat, clearChatHistory, fetchChatHistory, streamProjectChat } from '../lib/chatStream';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
const WELCOME_MSG = {
  role: 'ai' as const,
  text: 'Hello! I am **CodeAtlas AI**.\n\nAsk me about any node, file, folder, or function—or ask me to walk through a node\'s **source code**, **callers**, **imports**, or **risks**.',
};

type ChatWidgetProps = {
  projectId?: string | null;
  shareToken?: string | null;
  contextEntityId?: string | null;
  contextEntityLabel?: string | null;
  contextEntityType?: string | null;
  externalPrompt?: { text: string; nonce: number } | null;
};

// Floating AI chat: opens a node-grounded architecture & source-code assistant.
export default function ChatWidget({
  projectId = null,
  shareToken = null,
  contextEntityId = null,
  contextEntityLabel = null,
  contextEntityType = null,
  externalPrompt = null,
}: ChatWidgetProps) {
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectOption[] | null>(null);
  const activeId = projectId ?? (shareToken ? `share-${shareToken}` : pickedId);

  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [chatMessages, setChatMessages] = useState<{ role: 'user' | 'ai'; text: string }[]>([WELCOME_MSG]);
  const [currentMessage, setCurrentMessage] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const lastExternalNonceRef = useRef<number>(0);

  // Outside a project: load the user's projects for the picker when the chat is opened
  useEffect(() => {
    if (projectId || shareToken || !isChatOpen || projects) return;
    const token = localStorage.getItem('token');
    if (!token) return;
    fetch(`${API}/api/projects`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => (r.ok ? r.json() : []))
      .then((list: ProjectOption[]) => {
        setProjects(list);
        if (list.length && !pickedId) setPickedId(list[0].id);
      })
      .catch(() => setProjects([]));
  }, [projectId, shareToken, isChatOpen, projects, pickedId]);

  useEffect(() => {
    setChatMessages([WELCOME_MSG]);
    if (!activeId || shareToken) return;
    const load = async () => {
      const token = localStorage.getItem('token');
      if (!token) return;
      try {
        const history = await fetchChatHistory(activeId, token);
        if (history.length > 0) {
          setChatMessages(
            history.map((m) => ({
              role: m.role === 'user' ? 'user' : 'ai',
              text: m.content,
            }))
          );
        }
      } catch (err) {
        console.error('Failed to load chat history', err);
      }
    };
    load();
  }, [activeId, shareToken]);

  const handleClear = async () => {
    if (!activeId || isTyping) return;
    if (shareToken) {
      setChatMessages([WELCOME_MSG]);
      return;
    }
    const token = localStorage.getItem('token');
    if (!token) return;
    await clearChatHistory(activeId, token);
    setChatMessages([WELCOME_MSG]);
  };

  const dispatchMessage = useCallback(
    async (textToSend: string) => {
      const trimmed = textToSend.trim();
      if (!trimmed || !activeId || isTyping) return;
      setCurrentMessage('');
      setChatMessages((prev) => [...prev, { role: 'user', text: trimmed }, { role: 'ai', text: '' }]);
      setIsTyping(true);

      try {
        if (shareToken) {
          const result = await askSharedChat({
            shareToken,
            message: trimmed,
            contextEntityId,
          });
          setChatMessages((prev) => {
            const updated = [...prev];
            updated[updated.length - 1] = { role: 'ai', text: result.fullReply };
            return updated;
          });
          return;
        }
        const token = localStorage.getItem('token') || '';
        let receivedAny = false;
        const result = await streamProjectChat({
          projectId: activeId,
          message: trimmed,
          token,
          contextEntityId,
          onToken: (chunk) => {
            receivedAny = true;
            setChatMessages((prev) => {
              const updated = [...prev];
              const last = updated[updated.length - 1];
              if (last && last.role === 'ai') {
                updated[updated.length - 1] = { ...last, text: last.text + chunk };
              }
              return updated;
            });
          },
        });
        if (!receivedAny && result.fullReply) {
          setChatMessages((prev) => {
            const updated = [...prev];
            updated[updated.length - 1] = { role: 'ai', text: result.fullReply };
            return updated;
          });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Connection error while contacting AI core.';
        setChatMessages((prev) => {
          const updated = [...prev];
          updated[updated.length - 1] = { role: 'ai', text: msg };
          return updated;
        });
      } finally {
        setIsTyping(false);
      }
    },
    [activeId, shareToken, contextEntityId, isTyping]
  );

  useEffect(() => {
    if (!externalPrompt || externalPrompt.nonce === lastExternalNonceRef.current) return;
    lastExternalNonceRef.current = externalPrompt.nonce;
    setIsChatOpen(true);
    setIsExpanded(true);
    dispatchMessage(externalPrompt.text);
  }, [externalPrompt, dispatchMessage]);

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [chatMessages, isTyping, isChatOpen]);

  const quickPrompts = contextEntityId
    ? [
        'Explain this node',
        'Walk through source code',
        'Callers & imports',
        'Complexity & risks',
      ]
    : ['Architecture overview', 'Key complexity hotspots', 'Architectural findings'];

  const sizeClass = isExpanded
    ? 'w-[calc(100vw-3rem)] sm:w-[560px] h-[640px]'
    : 'w-[calc(100vw-3rem)] sm:w-[410px] h-[520px]';

  return (
    <>
      {/* Chat FAB */}
      <div className="fixed bottom-6 right-6 z-50">
        <AnimatePresence>
          {!isChatOpen && (
            <motion.button
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0 }}
              onClick={() => setIsChatOpen(true)}
              aria-label="Open CodeAtlas AI"
              className="w-14 h-14 bg-gradient-to-br from-purple-600 to-blue-600 rounded-full flex items-center justify-center shadow-[0_0_20px_rgba(147,51,234,0.5)] hover:shadow-[0_0_30px_rgba(147,51,234,0.8)] transition-all"
            >
              <Sparkles size={24} className="text-white" />
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      {/* Floating Chat Window */}
      <AnimatePresence>
        {isChatOpen && (
          <motion.div
            initial={{ opacity: 0, y: 50, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 50, scale: 0.9 }}
            className={`fixed bottom-6 right-6 ${sizeClass} max-h-[calc(100vh-3rem)] bg-gray-950/95 backdrop-blur-2xl border border-gray-800 rounded-2xl shadow-[0_10px_40px_rgba(0,0,0,0.8)] flex flex-col z-50 overflow-hidden transition-all duration-200`}
          >
            {/* Chat Header */}
            <div className="px-4 py-3 bg-gradient-to-r from-purple-900/45 to-blue-900/45 border-b border-gray-800 flex justify-between items-center">
              <div className="flex items-center gap-2 min-w-0">
                <div className="p-1.5 bg-purple-500/20 rounded-lg text-purple-400 shrink-0">
                  <Sparkles size={16} />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-white tracking-wide">CodeAtlas AI</h3>
                  <p className="text-[10px] text-green-400 flex items-center gap-1 font-mono uppercase">
                    <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" /> AST & Graph Grounded
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setIsExpanded((v) => !v)}
                  title={isExpanded ? 'Compact size' : 'Expand chat'}
                  aria-label={isExpanded ? 'Compact chat' : 'Expand chat'}
                  className="text-gray-400 hover:text-white transition-colors p-1"
                >
                  {isExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
                {activeId && chatMessages.length > 1 && (
                  <button
                    onClick={handleClear}
                    disabled={isTyping}
                    title="Clear chat history"
                    aria-label="Clear chat history"
                    className="text-gray-400 hover:text-red-300 disabled:opacity-40 transition-colors p-1"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
                <button onClick={() => setIsChatOpen(false)} aria-label="Close chat" className="text-gray-400 hover:text-white transition-colors p-1">
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Focused node banner when inspecting a node in Architecture Map */}
            {contextEntityId && (
              <div className="px-4 py-1.5 border-b border-indigo-500/20 bg-indigo-950/40 flex items-center justify-between gap-2 text-[11px]">
                <span className="text-indigo-200 truncate">
                  <span className="text-indigo-400 font-semibold uppercase tracking-wider mr-1.5">Focused</span>
                  <span className="font-mono text-white">
                    {contextEntityType ? `${contextEntityType}: ` : ''}
                    {contextEntityLabel || contextEntityId}
                  </span>
                </span>
              </div>
            )}

            {/* Project picker when the chat is opened outside a project */}
            {!projectId && !shareToken && (
              <div className="px-4 py-2.5 border-b border-gray-800 bg-gray-900/40">
                {projects === null ? (
                  <p className="text-xs text-gray-500">Loading projects…</p>
                ) : projects.length === 0 ? (
                  <p className="text-xs text-gray-400">Create a project first to chat about its code.</p>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-gray-400">
                    <span className="shrink-0">Project</span>
                    <ProjectPicker projects={projects} value={pickedId} onChange={setPickedId} />
                  </div>
                )}
              </div>
            )}

            {/* Chat Messages */}
            <div ref={scrollRef} className="flex-1 p-4 overflow-y-auto flex flex-col gap-4">
              {chatMessages.map((msg, idx) => {
                if (msg.role === 'ai' && msg.text === '' && isTyping) return null;
                return (
                  <motion.div
                    initial={{ opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    key={idx}
                    className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={
                        msg.role === 'user'
                          ? 'max-w-[85%] p-3 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap bg-blue-600 text-white rounded-tr-sm'
                          : 'max-w-[94%] p-3.5 rounded-2xl text-sm bg-gray-900/90 text-gray-200 border border-gray-800 rounded-tl-sm'
                      }
                    >
                      {msg.role === 'user' ? msg.text : <ChatMarkdown text={msg.text} variant="dark" />}
                    </div>
                  </motion.div>
                );
              })}
              {isTyping && chatMessages[chatMessages.length - 1]?.text === '' && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex justify-start">
                  <div className="bg-gray-900 border border-gray-800 p-4 rounded-2xl rounded-tl-sm flex gap-1 items-center">
                    <div className="w-1.5 h-1.5 bg-purple-400 rounded-full animate-bounce" />
                    <div className="w-1.5 h-1.5 bg-purple-400 rounded-full animate-bounce" style={{ animationDelay: '0.1s' }} />
                    <div className="w-1.5 h-1.5 bg-purple-400 rounded-full animate-bounce" style={{ animationDelay: '0.2s' }} />
                  </div>
                </motion.div>
              )}
            </div>

            {/* Quick Prompt Suggestions + Input */}
            <div className="px-3 pt-2 pb-3 border-t border-gray-800 bg-gray-900/50 space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {quickPrompts.map((qp) => (
                  <button
                    key={qp}
                    type="button"
                    disabled={!activeId || isTyping}
                    onClick={() => dispatchMessage(qp)}
                    className="px-2.5 py-1 rounded-full text-[11px] bg-gray-900 hover:bg-indigo-500/20 text-gray-300 hover:text-indigo-200 border border-gray-700/80 hover:border-indigo-400/40 disabled:opacity-40 transition"
                  >
                    {qp}
                  </button>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  dispatchMessage(currentMessage);
                }}
                className="flex items-center gap-2 bg-gray-950 border border-gray-700 rounded-full p-1 pl-4"
              >
                <input
                  type="text"
                  value={currentMessage}
                  onChange={(e) => setCurrentMessage(e.target.value)}
                  placeholder={
                    !activeId
                      ? 'Choose a project first'
                      : contextEntityLabel
                        ? `Ask about ${contextEntityLabel} or its code...`
                        : 'Ask about any node, file, or source code...'
                  }
                  disabled={!activeId}
                  className="flex-1 bg-transparent border-none outline-none text-sm text-gray-200 placeholder-gray-500"
                />
                <button
                  type="submit"
                  disabled={!currentMessage.trim() || isTyping || !activeId}
                  className="p-2 bg-purple-600 hover:bg-purple-500 disabled:bg-gray-700 disabled:text-gray-500 rounded-full text-white transition-colors"
                >
                  <Send size={14} />
                </button>
              </form>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
