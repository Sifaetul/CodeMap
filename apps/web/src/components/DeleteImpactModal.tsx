'use client';

import React, { useEffect } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  FileWarning,
  FlaskConical,
  GitBranch,
  Globe,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';

export interface ImpactedNodeItem {
  id: string;
  name: string;
  type: string;
  file_path: string;
  depth: number;
  relation_type?: 'calls' | 'imports' | 'chain' | string;
  line_number?: number | null;
  reason?: string;
  chain?: string[];
}

export interface ImpactIssue {
  severity: 'critical' | 'warning' | 'info' | string;
  category: string;
  title: string;
  detail: string;
}

export interface ImpactReportData {
  target_id: string;
  target_name: string;
  max_depth: number;
  risk_level: string;
  safe_to_delete?: boolean;
  summary?: string;
  total_impacted: number;
  direct_count: number;
  transitive_count: number;
  affected_files_count: number;
  affected_files: string[];
  impacted_nodes: ImpactedNodeItem[];
  api_routes_at_risk?: { method: string; route: string; file_path: string; scope: string }[];
  database_effects?: { name: string; kind: string; file_path: string }[];
  tests_affected?: { name: string; file_path: string }[];
  newly_orphaned?: { id: string; name: string; type: string; file_path: string }[];
  issues?: ImpactIssue[];
  delete_checklist?: string[];
  depths: Record<string, number>;
}

interface DeleteImpactModalProps {
  isOpen: boolean;
  nodeName: string;
  nodeType: string;
  nodePath: string;
  subtreeCount: number;
  loading: boolean;
  report: ImpactReportData | null;
  onClose: () => void;
  onConfirmDelete: () => void;
  onAskAi: () => void;
  onGeneratePatch?: () => void;
  onFocusNode: (nodeId: string) => void;
}

export default function DeleteImpactModal({
  isOpen,
  nodeName,
  nodeType,
  nodePath,
  subtreeCount,
  loading,
  report,
  onClose,
  onConfirmDelete,
  onAskAi,
  onGeneratePatch,
  onFocusNode,
}: DeleteImpactModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isSafe = Boolean(report?.safe_to_delete);
  const directItems = (report?.impacted_nodes || []).filter((n) => n.depth === 1);
  const rippleItems = (report?.impacted_nodes || []).filter((n) => n.depth >= 2);
  const apiRoutes = report?.api_routes_at_risk || [];
  const dbEffects = report?.database_effects || [];
  const testsAffected = report?.tests_affected || [];
  const orphans = report?.newly_orphaned || [];
  const issues = report?.issues || [];
  const checklist = report?.delete_checklist || [];

  const verdictStyle = isSafe
    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
    : report?.risk_level === 'CRITICAL' || report?.risk_level === 'HIGH'
      ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
      : 'bg-amber-500/20 text-amber-300 border-amber-500/40';

  const verdictText = isSafe
    ? 'SAFE TO REMOVE'
    : report?.risk_level === 'CRITICAL'
      ? 'CRITICAL BREAKAGE'
      : report?.risk_level === 'HIGH'
        ? 'HIGH RISK'
        : 'CAUTION · MEDIUM RISK';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-impact-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl bg-[#0a0f22] border border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.75)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/10 flex items-start justify-between gap-4 bg-gradient-to-r from-rose-500/10 via-[#0d1430] to-transparent">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-rose-300">
                <Trash2 size={13} /> Pre-Delete Impact Review
              </span>
              {!loading && report && (
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${verdictStyle}`}>
                  {verdictText}
                </span>
              )}
              <span className="px-2 py-0.5 rounded bg-white/5 text-[10px] font-mono uppercase text-slate-300 border border-white/10">
                {nodeType}
              </span>
            </div>
            <h3 id="delete-impact-title" className="text-lg font-bold text-white truncate">
              Delete <span className="font-mono text-[#a8adff]">{nodeName}</span>?
            </h3>
            <p className="text-xs text-slate-400 font-mono truncate mt-0.5">
              {nodePath}
              {subtreeCount > 1 ? ` · includes ${subtreeCount} nested node(s)` : ''}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close delete review"
            className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white transition shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 custom-scrollbar">
          {loading || !report ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-300">
              <div className="w-8 h-8 border-2 border-slate-700 border-t-rose-400 rounded-full animate-spin" />
              <p className="text-sm">Analyzing callers, module imports, API endpoints, and downstream ripples…</p>
            </div>
          ) : (
            <>
              {/* Executive Verdict */}
              <div
                className={`p-4 rounded-xl border flex items-start gap-3 ${
                  isSafe
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-100'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-100'
                }`}
              >
                {isSafe ? (
                  <CheckCircle2 size={18} className="text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert size={18} className="text-rose-400 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1 text-sm leading-relaxed">
                  <p className="font-medium">{report.summary}</p>
                  <p className="text-xs opacity-80">
                    Removing this node hides it safely from the architecture map and highlights broken links across surviving dependents (you can Undo or Restore anytime).
                  </p>
                </div>
              </div>

              {/* 4 KPI Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                  <div className="text-[11px] text-slate-400">Breaks Directly</div>
                  <div className="text-xl font-bold font-mono text-rose-300 mt-1">{report.direct_count}</div>
                  <div className="text-[10px] text-slate-500 mt-0.5">Direct callers & imports</div>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                  <div className="text-[11px] text-slate-400">Ripple Effect</div>
                  <div className="text-xl font-bold font-mono text-amber-300 mt-1">{report.transitive_count}</div>
                  <div className="text-[10px] text-slate-500 mt-0.5">Indirect chain steps</div>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                  <div className="text-[11px] text-slate-400">API / DB Risk</div>
                  <div className="text-xl font-bold font-mono text-sky-300 mt-1">
                    {apiRoutes.length + dbEffects.length}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {apiRoutes.length} routes · {dbEffects.length} DB refs
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10">
                  <div className="text-[11px] text-slate-400">Tests & Orphans</div>
                  <div className="text-xl font-bold font-mono text-purple-300 mt-1">
                    {testsAffected.length + orphans.length}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {testsAffected.length} tests · {orphans.length} unused
                  </div>
                </div>
              </div>

              {/* Issues Found */}
              {issues.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    System Effects & Potential Issues
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {issues.map((iss, idx) => {
                      const tone =
                        iss.severity === 'critical'
                          ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                          : iss.severity === 'warning'
                            ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                            : 'bg-sky-500/10 border-sky-500/30 text-sky-200';
                      return (
                        <div key={`${iss.category}-${idx}`} className={`p-3 rounded-xl border ${tone}`}>
                          <div className="flex items-center gap-1.5 text-xs font-semibold">
                            <AlertTriangle size={13} className="shrink-0" />
                            <span>{iss.title}</span>
                          </div>
                          <p className="text-[11px] opacity-85 mt-1 leading-relaxed">{iss.detail}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Direct Breakage List */}
              {directItems.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-rose-300 flex items-center gap-1.5">
                    <FileWarning size={13} /> Direct Breakage ({directItems.length})
                  </h4>
                  <ul className="max-h-44 overflow-y-auto space-y-1.5 pr-1 custom-scrollbar">
                    {directItems.map((item) => (
                      <li key={item.id}>
                        <button
                          onClick={() => {
                            onClose();
                            onFocusNode(item.id);
                          }}
                          className="w-full text-left p-2.5 rounded-xl bg-white/[0.03] hover:bg-rose-500/10 border border-white/10 hover:border-rose-500/30 transition"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-semibold text-white truncate">{item.name}</span>
                            <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold shrink-0">
                              DIRECT · {item.relation_type === 'imports' ? 'IMPORT' : 'CALL'}
                            </span>
                          </div>
                          {item.file_path && (
                            <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">{item.file_path}</div>
                          )}
                          {item.reason && (
                            <div className="text-[11px] text-rose-200/85 mt-1">{item.reason}</div>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Indirect Ripple List */}
              {rippleItems.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                    <GitBranch size={13} /> Indirect Ripple Chain ({rippleItems.length})
                  </h4>
                  <ul className="max-h-40 overflow-y-auto space-y-1.5 pr-1 custom-scrollbar">
                    {rippleItems.map((item) => (
                      <li key={item.id}>
                        <button
                          onClick={() => {
                            onClose();
                            onFocusNode(item.id);
                          }}
                          className="w-full text-left p-2.5 rounded-xl bg-white/[0.03] hover:bg-amber-500/10 border border-white/10 hover:border-amber-500/30 transition"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-semibold text-white truncate">{item.name}</span>
                            <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold shrink-0">
                              STEP {item.depth}
                            </span>
                          </div>
                          {item.chain && item.chain.length > 1 ? (
                            <div className="flex flex-wrap items-center gap-1 text-[11px] text-slate-300 font-mono mt-1">
                              {item.chain.map((step, i) => (
                                <React.Fragment key={`${step}-${i}`}>
                                  {i > 0 && <ArrowRight size={10} className="text-amber-400 shrink-0" />}
                                  <span className={i === item.chain!.length - 1 ? 'text-rose-300' : ''}>{step}</span>
                                </React.Fragment>
                              ))}
                            </div>
                          ) : (
                            item.reason && <div className="text-[11px] text-amber-200/85 mt-1">{item.reason}</div>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* API Routes, DB Effects, Tests & Newly Orphaned */}
              {(apiRoutes.length > 0 || dbEffects.length > 0 || testsAffected.length > 0 || orphans.length > 0) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {apiRoutes.length > 0 && (
                    <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-1.5">
                      <div className="font-semibold text-sky-300 flex items-center gap-1.5">
                        <Globe size={13} /> Exposed API Routes ({apiRoutes.length})
                      </div>
                      <ul className="space-y-1 text-[11px] font-mono text-slate-300 max-h-24 overflow-y-auto">
                        {apiRoutes.map((ep, i) => (
                          <li key={i} className="truncate">
                            <span className="text-sky-400">{ep.method}</span> {ep.route}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {dbEffects.length > 0 && (
                    <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-1.5">
                      <div className="font-semibold text-teal-300 flex items-center gap-1.5">
                        <Database size={13} /> Database Impact ({dbEffects.length})
                      </div>
                      <ul className="space-y-1 text-[11px] font-mono text-slate-300 max-h-24 overflow-y-auto">
                        {dbEffects.map((d, i) => (
                          <li key={i} className="truncate">
                            {d.name} <span className="text-slate-500">({d.kind})</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {testsAffected.length > 0 && (
                    <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-1.5">
                      <div className="font-semibold text-purple-300 flex items-center gap-1.5">
                        <FlaskConical size={13} /> Tests Affected ({testsAffected.length})
                      </div>
                      <ul className="space-y-1 text-[11px] font-mono text-slate-300 max-h-24 overflow-y-auto">
                        {testsAffected.map((t, i) => (
                          <li key={i} className="truncate">{t.name}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {orphans.length > 0 && (
                    <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 space-y-1.5">
                      <div className="font-semibold text-amber-300 flex items-center gap-1.5">
                        <AlertTriangle size={13} /> Newly Orphaned Code ({orphans.length})
                      </div>
                      <ul className="space-y-1 text-[11px] font-mono text-slate-300 max-h-24 overflow-y-auto">
                        {orphans.map((o) => (
                          <li key={o.id} className="truncate">{o.name}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Checklist */}
              {checklist.length > 0 && (
                <div className="p-3.5 rounded-xl bg-[#0d1430] border border-[#8187ff]/25 space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#a8adff]">
                    Recommended Removal Steps
                  </div>
                  <ol className="list-decimal list-inside space-y-1 text-xs text-slate-300">
                    {checklist.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-white/10 bg-black/25 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={onAskAi}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-purple-500/20 text-purple-200 border border-purple-400/40 hover:bg-purple-500/30 transition disabled:opacity-50"
            >
              <Sparkles size={14} /> Ask AI: Refactor & Safe Removal Plan
            </button>
            {onGeneratePatch && (
              <button
                onClick={onGeneratePatch}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-indigo-500/20 text-indigo-200 border border-indigo-400/40 hover:bg-indigo-500/30 transition disabled:opacity-50"
              >
                <Wand2 size={14} /> Generate .patch
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5 ml-auto">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 transition"
            >
              Cancel
            </button>
            <button
              onClick={onConfirmDelete}
              disabled={loading}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition disabled:opacity-50 ${
                isSafe
                  ? 'bg-emerald-500/25 hover:bg-emerald-500/35 text-emerald-100 border border-emerald-400/40'
                  : 'bg-rose-500/25 hover:bg-rose-500/35 text-rose-100 border border-rose-400/50'
              }`}
            >
              <Trash2 size={14} />
              {isSafe ? 'Remove Safe Node' : 'Remove Node & Flag Broken Refs'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
