'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, Sparkles, Wand2, X } from 'lucide-react';

export type RefactorMode = 'safe_remove' | 'decouple' | 'simplify';

export interface RefactorPatchData {
  entity_id: string;
  target_name: string;
  mode: RefactorMode;
  source: 'ast-engine' | 'ai-assisted' | string;
  title: string;
  rationale: string;
  files_modified: string[];
  diff: string;
  warnings?: string[];
}

export default function RefactorPatchModal({
  isOpen,
  loading,
  error,
  patch,
  onSelectMode,
  onClose,
}: {
  isOpen: boolean;
  loading: boolean;
  error?: string | null;
  patch: RefactorPatchData | null;
  onSelectMode: (mode: RefactorMode) => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const diffLines = useMemo(() => (patch?.diff ? patch.diff.split('\n') : []), [patch?.diff]);

  if (!isOpen) return null;

  const activeMode = patch?.mode || 'safe_remove';

  const handleCopy = async () => {
    if (!patch?.diff) return;
    try {
      await navigator.clipboard.writeText(patch.diff);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be unavailable in insecure contexts
    }
  };

  const handleDownload = () => {
    if (!patch?.diff) return;
    const safeName = (patch.target_name || 'refactor').replace(/[^A-Za-z0-9_.-]/g, '_');
    const blob = new Blob([patch.diff + '\n'], { type: 'text/x-diff;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}-${activeMode}.patch`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="refactor-patch-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl bg-[#0a0f22] border border-indigo-400/25 shadow-[0_24px_80px_rgba(0,0,0,0.8)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-white/10 flex items-start justify-between gap-4 bg-gradient-to-r from-indigo-500/15 via-[#0d1430] to-transparent">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-300">
                <Wand2 size={13} /> Auto-Refactor Patch Generator
              </span>
              {patch && !loading && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-purple-500/20 text-purple-200 border border-purple-400/40">
                  <Sparkles size={10} />
                  {patch.source === 'ai-assisted' ? 'AI-Assisted Diff' : 'AST Engine Diff'}
                </span>
              )}
            </div>
            <h3 id="refactor-patch-title" className="text-lg font-bold text-white truncate">
              {patch?.title || 'Generating Unified Refactor Diff…'}
            </h3>
            {patch?.rationale && <p className="text-xs text-slate-300/90 mt-1">{patch.rationale}</p>}
          </div>
          <button
            onClick={onClose}
            aria-label="Close refactor patch preview"
            className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white transition shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-6 py-3 border-b border-white/10 bg-gray-950/60 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            {(
              [
                ['safe_remove', 'Safe Remove'],
                ['decouple', 'Decouple Interface'],
                ['simplify', 'Extract Guard / Simplify'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                disabled={loading}
                onClick={() => onSelectMode(m)}
                className={`px-3 py-1 rounded-lg text-xs font-medium border transition disabled:opacity-50 ${
                  activeMode === m
                    ? 'border-indigo-400/60 bg-indigo-500/25 text-indigo-100'
                    : 'border-gray-800 bg-gray-900/80 text-gray-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {patch && patch.files_modified.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {patch.files_modified.map((fp) => (
                <span
                  key={fp}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-gray-900 border border-gray-800 text-[10px] font-mono text-sky-300"
                >
                  <FileCode2 size={10} /> {fp}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-auto p-5 bg-[#060914] font-mono text-xs leading-relaxed">
          {loading ? (
            <div className="py-14 flex flex-col items-center justify-center gap-3 text-slate-300">
              <div className="w-7 h-7 border-2 border-slate-700 border-t-indigo-400 rounded-full animate-spin" />
              <p className="text-xs">Building unified .patch across target & dependent files…</p>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 text-center space-y-1.5 font-sans">
              <p className="text-sm font-semibold text-rose-200">Could not generate refactor patch</p>
              <p className="text-xs text-rose-300/90">{error}</p>
            </div>
          ) : !patch?.diff ? (
            <div className="py-12 text-center space-y-2 text-slate-400">
              <p className="text-sm text-slate-200 font-sans font-medium">No concrete text hunks generated for this selection.</p>
              <p className="text-xs font-sans">
                {patch?.warnings?.[0] || 'Try switching mode above or selecting a specific function, class, or file node.'}
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-gray-800/90 overflow-x-auto bg-[#080c1b]">
              {diffLines.map((line, idx) => {
                let cls = 'text-slate-300';
                if (line.startsWith('+++') || line.startsWith('---')) {
                  cls = 'text-white font-bold bg-slate-900/90';
                } else if (line.startsWith('@@')) {
                  cls = 'text-cyan-300 bg-cyan-950/35';
                } else if (line.startsWith('+')) {
                  cls = 'text-emerald-300 bg-emerald-500/10';
                } else if (line.startsWith('-')) {
                  cls = 'text-rose-300 bg-rose-500/10';
                }
                return (
                  <div key={idx} className={`px-3.5 py-0.5 whitespace-pre ${cls}`}>
                    {line || ' '}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-white/10 bg-black/25 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-slate-400">
            Apply locally with <code className="px-1.5 py-0.5 rounded bg-gray-900 text-sky-300">git apply file.patch</code> after reviewing.
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={handleCopy}
              disabled={loading || !patch?.diff}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 transition disabled:opacity-40"
            >
              {copied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
              {copied ? 'Copied Diff' : 'Copy Diff'}
            </button>
            <button
              onClick={handleDownload}
              disabled={loading || !patch?.diff}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-500/25 hover:bg-indigo-500/35 text-indigo-100 border border-indigo-400/50 transition disabled:opacity-40"
            >
              <Download size={13} /> Download .patch
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
