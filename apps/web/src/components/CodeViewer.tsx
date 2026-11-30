'use client';

import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';

const KEYWORDS = new Set([
  'def', 'class', 'import', 'from', 'as', 'return', 'async', 'await', 'if', 'elif', 'else',
  'for', 'while', 'try', 'except', 'finally', 'with', 'raise', 'yield', 'pass', 'break',
  'continue', 'lambda', 'in', 'is', 'not', 'and', 'or', 'True', 'False', 'None',
  'function', 'const', 'let', 'var', 'export', 'default', 'interface', 'type', 'enum',
  'extends', 'implements', 'new', 'throw', 'catch', 'switch', 'case', 'true', 'false', 'null', 'undefined',
  'func', 'package', 'struct', 'go', 'defer', 'range', 'public', 'private', 'protected', 'static', 'void',
]);

// Safe token-based highlighter returning React spans (no raw HTML injection).
const TOKEN_REGEX = /(#.*$|\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|@\w+|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/gm;

function highlightLine(line: string): React.ReactNode[] {
  if (!line) return [' '];
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;
  TOKEN_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TOKEN_REGEX.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    let cls = 'text-slate-200';
    if (token.startsWith('#') || token.startsWith('//')) {
      cls = 'text-slate-500 italic';
    } else if (token.startsWith('"') || token.startsWith("'") || token.startsWith('`')) {
      cls = 'text-emerald-300';
    } else if (token.startsWith('@')) {
      cls = 'text-amber-300';
    } else if (/^\d/.test(token)) {
      cls = 'text-sky-300';
    } else if (KEYWORDS.has(token)) {
      cls = 'text-indigo-300 font-medium';
    }
    nodes.push(
      <span key={key++} className={cls}>
        {token}
      </span>
    );
    lastIndex = TOKEN_REGEX.lastIndex;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }
  return nodes;
}

export default function CodeViewer({
  code,
  filename,
  startLine = 1,
}: {
  code: string;
  filename: string;
  startLine?: number;
}) {
  const [copied, setCopied] = useState(false);
  const lines = useMemo(() => (code || '// Source code could not be loaded or analyzed').split('\n'), [code]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code || '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  return (
    <div className="flex-1 bg-[#0d1117] rounded-xl overflow-hidden border border-gray-800 shadow-[inset_0_2px_15px_rgba(0,0,0,0.6)]">
      <div className="flex items-center justify-between px-4 py-2 bg-gray-900/80 border-b border-gray-800 backdrop-blur">
        <div className="flex space-x-2">
          <div className="w-2.5 h-2.5 rounded-full bg-red-500/80 shadow-[0_0_5px_rgba(239,68,68,0.5)]"></div>
          <div className="w-2.5 h-2.5 rounded-full bg-yellow-500/80 shadow-[0_0_5px_rgba(234,179,8,0.5)]"></div>
          <div className="w-2.5 h-2.5 rounded-full bg-green-500/80 shadow-[0_0_5px_rgba(34,197,94,0.5)]"></div>
        </div>
        <div className="text-[11px] text-gray-400 font-mono truncate max-w-[180px]" title={filename}>
          {filename}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-[10px] text-gray-300 border border-gray-700 transition"
          aria-label="Copy source code"
        >
          {copied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <div className="p-4 overflow-auto text-[12.5px] font-mono leading-relaxed max-h-[calc(100vh-320px)] custom-scrollbar">
        <table className="w-full border-collapse">
          <tbody>
            {lines.map((line, idx) => (
              <tr key={idx} className="hover:bg-white/[0.03]">
                <td className="select-none pr-4 text-right text-slate-600 text-[11px] align-top w-10">
                  {startLine + idx}
                </td>
                <td className="whitespace-pre text-slate-200">{highlightLine(line)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
