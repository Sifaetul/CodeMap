'use client';

import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

function renderInlineMarkdown(text: string, isLight: boolean): React.ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length >= 2) {
      return (
        <code
          key={i}
          className={`px-1.5 py-0.5 rounded font-mono text-[11.5px] ${
            isLight
              ? 'bg-slate-200/80 text-indigo-700'
              : 'bg-gray-900/90 text-indigo-200 border border-gray-700/80'
          }`}
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length >= 4) {
      return (
        <strong key={i} className={isLight ? 'font-semibold text-slate-900' : 'font-semibold text-white'}>
          {tok.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

function CodeFence({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="my-2 rounded-xl overflow-hidden border border-gray-700/80 bg-[#070b18] text-gray-100 shadow-inner">
      <div className="flex items-center justify-between px-3 py-1.5 bg-gray-900/90 border-b border-gray-800 text-[10px] font-mono text-gray-400">
        <span className="uppercase tracking-wider text-indigo-300">{lang || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-gray-400 hover:text-white transition"
        >
          {copied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="p-3 text-[11.5px] leading-relaxed font-mono overflow-x-auto text-slate-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** Lightweight safe Markdown renderer for code-grounded AI chat replies. */
export default function ChatMarkdown({
  text,
  variant = 'dark',
}: {
  text: string;
  variant?: 'dark' | 'light';
}) {
  const isLight = variant === 'light';
  const blocks = text.split(/```([^\n]*)\n([\s\S]*?)```/g);
  const nodes: React.ReactNode[] = [];

  for (let i = 0; i < blocks.length; i += 3) {
    const prose = blocks[i] || '';
    if (prose.trim()) {
      const lines = prose.split(/\r?\n/);
      lines.forEach((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          nodes.push(<div key={`sp-${i}-${idx}`} className="h-1.5" />);
          return;
        }
        if (trimmed.startsWith('#### ')) {
          nodes.push(
            <h4
              key={`h4-${i}-${idx}`}
              className={`text-xs font-bold uppercase tracking-wider mt-2.5 mb-1 ${
                isLight ? 'text-indigo-700' : 'text-indigo-300'
              }`}
            >
              {renderInlineMarkdown(trimmed.slice(5), isLight)}
            </h4>
          );
          return;
        }
        if (trimmed.startsWith('### ') || trimmed.startsWith('## ')) {
          const content = trimmed.replace(/^#{2,3}\s+/, '');
          nodes.push(
            <h3
              key={`h3-${i}-${idx}`}
              className={`text-sm font-bold mt-2 mb-1 ${
                isLight ? 'text-slate-900' : 'text-white'
              }`}
            >
              {renderInlineMarkdown(content, isLight)}
            </h3>
          );
          return;
        }
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          nodes.push(
            <div key={`li-${i}-${idx}`} className="flex gap-1.5 items-start pl-1 my-0.5">
              <span className={isLight ? 'text-indigo-500 mt-0.5' : 'text-purple-400 mt-0.5'}>•</span>
              <span className="flex-1 break-words">{renderInlineMarkdown(trimmed.slice(2), isLight)}</span>
            </div>
          );
          return;
        }
        nodes.push(
          <p key={`p-${i}-${idx}`} className="break-words my-0.5">
            {renderInlineMarkdown(line, isLight)}
          </p>
        );
      });
    }

    if (i + 2 < blocks.length) {
      const lang = (blocks[i + 1] || '').trim();
      const code = (blocks[i + 2] || '').replace(/\n$/, '');
      nodes.push(<CodeFence key={`code-${i}`} lang={lang} code={code} />);
    }
  }

  return <div className="space-y-0.5 text-[13px] leading-relaxed">{nodes}</div>;
}
