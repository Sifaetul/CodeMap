'use client';

import React from 'react';
import { ChevronLeft, ChevronRight, Compass, Sparkles, X } from 'lucide-react';

export interface OnboardingChapter {
  step_number: number;
  id: string;
  category: string;
  title: string;
  subtitle: string;
  node_id: string;
  node_name: string;
  node_type: string;
  file_path: string;
  explanation: string;
  key_facts: string[];
  ai_prompt: string;
}

export interface OnboardingTourData {
  project_name: string;
  estimated_minutes: number;
  chapters: OnboardingChapter[];
}

const CAT_COLORS: Record<string, string> = {
  OVERVIEW: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40',
  ENTRYPOINT: 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40',
  'CORE HUB': 'bg-amber-500/20 text-amber-200 border-amber-400/40',
  DATABASE: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40',
  HOTSPOT: 'bg-rose-500/20 text-rose-200 border-rose-400/40',
  TESTING: 'bg-purple-500/20 text-purple-200 border-purple-400/40',
};

export default function OnboardingTourCard({
  isOpen,
  loading,
  tour,
  stepIndex,
  onSelectStep,
  onAskAi,
  onClose,
}: {
  isOpen: boolean;
  loading: boolean;
  tour: OnboardingTourData | null;
  stepIndex: number;
  onSelectStep: (index: number) => void;
  onAskAi: (prompt: string, chapter: OnboardingChapter) => void;
  onClose: () => void;
}) {
  if (!isOpen) return null;

  const chapters = tour?.chapters || [];
  const total = chapters.length;
  const chapter = chapters[stepIndex] || null;

  return (
    <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 w-[min(calc(100%-24px),470px)] rounded-2xl bg-slate-950/95 border border-indigo-400/35 shadow-[0_16px_48px_rgba(0,0,0,0.75)] backdrop-blur-2xl overflow-hidden text-slate-200">
      <div className="px-4 py-2.5 bg-gradient-to-r from-indigo-950/70 via-slate-900 to-slate-950 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-6 h-6 rounded-lg bg-indigo-500/20 border border-indigo-400/40 text-indigo-300 flex items-center justify-center shrink-0">
            <Compass size={13} />
          </span>
          <span className="text-xs font-semibold text-white truncate">
            Guided Onboarding Tour
          </span>
          {tour && total > 0 && (
            <span className="text-[10px] text-indigo-200/75 font-mono shrink-0">
              ~{tour.estimated_minutes} min
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {total > 0 && (
            <span className="text-[11px] font-mono text-slate-400">
              {stepIndex + 1} / {total}
            </span>
          )}
          <button
            onClick={onClose}
            aria-label="Close Guided Tour"
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="p-5 flex items-center gap-3 text-xs text-slate-300">
          <span className="w-4 h-4 rounded-full border-2 border-indigo-400 border-t-transparent animate-spin" />
          Preparing guided architecture walkthrough…
        </div>
      ) : !chapter ? (
        <div className="p-4 text-xs text-slate-400">
          No tour chapters generated yet for this project. Import and analyze code first.
        </div>
      ) : (
        <div className="p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider border ${
                    CAT_COLORS[chapter.category] || 'bg-slate-800 text-slate-300 border-slate-700'
                  }`}
                >
                  {chapter.category}
                </span>
                <span className="text-[11px] font-mono text-slate-400 truncate">{chapter.subtitle}</span>
              </div>
              <h4 className="text-sm font-semibold text-white mt-1">{chapter.title}</h4>
            </div>
          </div>

          <p className="text-xs text-slate-300 leading-relaxed">{chapter.explanation}</p>

          {chapter.key_facts.length > 0 && (
            <ul className="space-y-1 bg-slate-900/70 border border-slate-800/90 rounded-xl p-2.5 text-[11px] text-slate-300">
              {chapter.key_facts.map((fact, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 mt-1.5 shrink-0" />
                  <span>{fact}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1">
              {chapters.map((ch, idx) => (
                <button
                  key={ch.id}
                  onClick={() => onSelectStep(idx)}
                  aria-label={`Jump to chapter ${idx + 1}: ${ch.title}`}
                  className={`h-1.5 rounded-full transition-all ${
                    idx === stepIndex ? 'w-5 bg-indigo-400' : 'w-1.5 bg-slate-700 hover:bg-slate-500'
                  }`}
                />
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => onAskAi(chapter.ai_prompt, chapter)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-purple-500/20 text-purple-200 border border-purple-400/40 hover:bg-purple-500/30 transition"
              >
                <Sparkles size={11} /> Ask AI
              </button>
              <button
                onClick={() => onSelectStep(Math.max(0, stepIndex - 1))}
                disabled={stepIndex === 0}
                className="p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white disabled:opacity-35 transition"
                aria-label="Previous chapter"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                onClick={() => (stepIndex < total - 1 ? onSelectStep(stepIndex + 1) : onClose())}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition"
              >
                {stepIndex < total - 1 ? (
                  <>
                    Next <ChevronRight size={13} />
                  </>
                ) : (
                  'Finish Tour'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
