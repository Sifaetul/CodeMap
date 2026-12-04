'use client';

import React, { useMemo, useState } from 'react';
import { CheckCircle2, ShieldAlert, Sparkles, X } from 'lucide-react';

export interface SecurityFindingItem {
  id: string;
  rule_id: string;
  severity: 'critical' | 'high' | 'medium' | string;
  category: string;
  title: string;
  description: string;
  recommendation: string;
  node_id: string;
  node_name: string;
  file_id?: string | null;
  file_path: string;
  line_number: number;
  snippet: string;
}

export interface SecurityAuditData {
  score: number;
  grade: string;
  counts: { critical: number; high: number; medium: number; total: number };
  findings: SecurityFindingItem[];
  node_security: Record<string, { severity: 'critical' | 'high' | 'medium'; count: number }>;
}

const SEV_STYLE: Record<string, { pill: string; border: string; label: string }> = {
  critical: {
    pill: 'bg-rose-500/20 text-rose-300 border-rose-500/45',
    border: 'border-rose-500/35 hover:border-rose-400/60',
    label: 'CRITICAL',
  },
  high: {
    pill: 'bg-orange-500/20 text-orange-300 border-orange-500/45',
    border: 'border-orange-500/35 hover:border-orange-400/60',
    label: 'HIGH',
  },
  medium: {
    pill: 'bg-amber-500/20 text-amber-300 border-amber-500/45',
    border: 'border-amber-500/35 hover:border-amber-400/60',
    label: 'MEDIUM',
  },
};

export default function SecurityAuditDrawer({
  isOpen,
  loading,
  audit,
  onFocusNode,
  onAskAi,
  onClose,
}: {
  isOpen: boolean;
  loading: boolean;
  audit: SecurityAuditData | null;
  onFocusNode: (nodeId: string) => void;
  onAskAi: (finding: SecurityFindingItem) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<'all' | 'critical' | 'high' | 'medium'>('all');

  const filtered = useMemo(() => {
    const items = audit?.findings || [];
    if (filter === 'all') return items;
    return items.filter((f) => f.severity === filter);
  }, [audit, filter]);

  if (!isOpen) return null;

  const gradeColor =
    !audit || audit.grade === 'A'
      ? 'text-emerald-300 border-emerald-500/40 bg-emerald-500/15'
      : audit.grade === 'B' || audit.grade === 'C'
        ? 'text-amber-300 border-amber-500/40 bg-amber-500/15'
        : 'text-rose-300 border-rose-500/40 bg-rose-500/15';

  return (
    <aside className="w-80 sm:w-96 h-full bg-gray-950/92 border-r border-rose-500/25 backdrop-blur-2xl shadow-2xl flex flex-col z-20 shrink-0">
      <div className="px-4 py-3.5 border-b border-gray-800/90 flex items-center justify-between gap-2 bg-gradient-to-r from-rose-950/45 via-slate-950 to-slate-950">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-rose-500/15 border border-rose-400/40 text-rose-300 flex items-center justify-center shrink-0">
            <ShieldAlert size={16} />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white truncate">Security & Auth Lens</h3>
            <p className="text-[11px] text-rose-200/75 truncate">Secrets, Injection & Unprotected Routes</p>
          </div>
        </div>
        <button
          onClick={onClose}
          aria-label="Close Security Audit"
          className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition"
        >
          <X size={15} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 custom-scrollbar">
        {loading ? (
          <div className="p-4 rounded-xl bg-rose-950/20 border border-rose-500/25 text-xs text-rose-200 flex items-center gap-2.5">
            <span className="w-3.5 h-3.5 rounded-full border-2 border-rose-400 border-t-transparent animate-spin" />
            Scanning repository for exposures…
          </div>
        ) : !audit ? (
          <div className="text-xs text-gray-400">No audit data loaded yet.</div>
        ) : (
          <>
            <div className="p-3.5 rounded-xl bg-gray-900/75 border border-gray-800 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-gray-400 font-semibold">
                    Posture Score
                  </div>
                  <div className="text-2xl font-bold text-white tabular-nums mt-0.5">
                    {audit.score}
                    <span className="text-sm text-gray-400 font-normal"> / 100</span>
                  </div>
                </div>
                <div className={`w-12 h-12 rounded-xl border flex items-center justify-center text-xl font-black ${gradeColor}`}>
                  {audit.grade}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5 text-center">
                <div className="bg-gray-950/75 border border-rose-500/30 rounded-lg py-1.5">
                  <div className="text-sm font-bold text-rose-300">{audit.counts.critical}</div>
                  <div className="text-[9px] uppercase text-gray-400">Critical</div>
                </div>
                <div className="bg-gray-950/75 border border-orange-500/30 rounded-lg py-1.5">
                  <div className="text-sm font-bold text-orange-300">{audit.counts.high}</div>
                  <div className="text-[9px] uppercase text-gray-400">High</div>
                </div>
                <div className="bg-gray-950/75 border border-amber-500/30 rounded-lg py-1.5">
                  <div className="text-sm font-bold text-amber-300">{audit.counts.medium}</div>
                  <div className="text-[9px] uppercase text-gray-400">Medium</div>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 bg-gray-900/80 p-1 rounded-xl border border-gray-800">
              {(['all', 'critical', 'high', 'medium'] as const).map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => setFilter(lvl)}
                  className={`flex-1 py-1 rounded-lg text-[11px] font-medium capitalize transition ${
                    filter === lvl
                      ? 'bg-rose-500/25 text-rose-100 border border-rose-400/40'
                      : 'text-gray-400 hover:text-gray-200 border border-transparent'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>

            {filtered.length === 0 ? (
              <div className="p-4 rounded-xl bg-emerald-950/30 border border-emerald-500/35 text-xs text-emerald-200 flex items-center gap-2.5">
                <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
                <span>
                  {audit.findings.length === 0
                    ? 'Clean scan! No hardcoded secrets, SQL injection risks, or unprotected mutation endpoints found.'
                    : `No ${filter} security findings in this view.`}
                </span>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filtered.map((fnd) => {
                  const st = SEV_STYLE[fnd.severity] || SEV_STYLE.medium;
                  return (
                    <div
                      key={fnd.id}
                      className={`p-3 rounded-xl bg-gray-900/75 border ${st.border} space-y-2 transition`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border shrink-0 ${st.pill}`}>
                          {st.label} · {fnd.category.toUpperCase()}
                        </span>
                        <span className="text-[10px] font-mono text-gray-400">L{fnd.line_number}</span>
                      </div>

                      <div className="text-xs font-semibold text-white leading-snug">{fnd.title}</div>
                      <p className="text-[11px] text-gray-300 leading-relaxed">{fnd.description}</p>

                      {fnd.snippet && (
                        <pre className="p-2 rounded-lg bg-gray-950 border border-gray-800 text-[10px] font-mono text-rose-200/90 overflow-x-auto">
                          {fnd.snippet}
                        </pre>
                      )}

                      <p className="text-[11px] text-emerald-300/90 leading-snug">
                        <strong>Fix:</strong> {fnd.recommendation}
                      </p>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          onClick={() => onFocusNode(fnd.node_id)}
                          className="px-2.5 py-1 rounded-lg bg-gray-950 hover:bg-gray-800 border border-gray-700 text-[11px] font-mono text-gray-200 truncate max-w-[165px]"
                          title={fnd.file_path}
                        >
                          Locate: {fnd.node_name || fnd.file_path}
                        </button>
                        <button
                          onClick={() => onAskAi(fnd)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-purple-500/20 hover:bg-purple-500/30 border border-purple-400/40 text-[11px] font-medium text-purple-200 shrink-0 transition"
                        >
                          <Sparkles size={11} /> Fix w/ AI
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
