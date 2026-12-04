'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  LocateFixed,
  Plus,
  Scale,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

export interface BoundaryRuleItem {
  id: string;
  name: string;
  rule_type: 'forbidden_edge' | 'no_cycles' | 'max_coupling' | string;
  source_pattern?: string | null;
  target_pattern?: string | null;
  threshold?: number | null;
  severity: 'error' | 'warning' | string;
  enabled: boolean;
  is_preset?: boolean;
  is_preview?: boolean;
}

export interface BoundaryPresetItem {
  key: string;
  name: string;
  description: string;
  rule_type: 'forbidden_edge' | 'no_cycles' | 'max_coupling';
  source_pattern?: string | null;
  target_pattern?: string | null;
  threshold?: number | null;
  severity: 'error' | 'warning';
}

export interface BoundaryViolationItem {
  id: string;
  rule_id: string;
  rule_name: string;
  rule_type: string;
  severity: 'error' | 'warning' | string;
  kind: string;
  edge_id?: string | null;
  source_node_id?: string | null;
  target_node_id?: string | null;
  source_path: string;
  target_path: string;
  line_number: number;
  message: string;
}

export interface BoundaryRulesData {
  using_default_presets: boolean;
  rules: BoundaryRuleItem[];
  presets: BoundaryPresetItem[];
  summary: {
    total_rules: number;
    passed_rules: number;
    failed_rules: number;
    error_count: number;
    warning_count: number;
    violation_count: number;
    pass_rate: number;
  };
  violations: BoundaryViolationItem[];
  node_violations: Record<string, { severity: 'error' | 'warning'; count: number }>;
  violated_edge_ids: string[];
  violated_node_pairs: { source: string; target: string; severity: string; rule_name: string }[];
}

export interface BoundaryRulePayload {
  name: string;
  rule_type: 'forbidden_edge' | 'no_cycles' | 'max_coupling';
  source_pattern?: string | null;
  target_pattern?: string | null;
  threshold?: number | null;
  severity: 'error' | 'warning';
}

export default function RulesLinterDrawer({
  isOpen,
  loading,
  saving,
  isPublicView,
  data,
  onCreateOrPreviewRule,
  onToggleRule,
  onDeleteRule,
  onFocusNode,
  onAskAi,
  onClose,
}: {
  isOpen: boolean;
  loading: boolean;
  saving: boolean;
  isPublicView: boolean;
  data: BoundaryRulesData | null;
  onCreateOrPreviewRule: (payload: BoundaryRulePayload) => Promise<void> | void;
  onToggleRule: (ruleId: string, enabled: boolean) => Promise<void> | void;
  onDeleteRule: (ruleId: string) => Promise<void> | void;
  onFocusNode: (nodeId: string) => void;
  onAskAi: (v: BoundaryViolationItem) => void;
  onClose: () => void;
}) {
  const [showBuilder, setShowBuilder] = useState(false);
  const [name, setName] = useState('');
  const [ruleType, setRuleType] = useState<'forbidden_edge' | 'no_cycles' | 'max_coupling'>('forbidden_edge');
  const [sourcePattern, setSourcePattern] = useState('*/api/*');
  const [targetPattern, setTargetPattern] = useState('*/models/*');
  const [threshold, setThreshold] = useState('6');
  const [severity, setSeverity] = useState<'error' | 'warning'>('error');
  const [formError, setFormError] = useState<string | null>(null);

  if (!isOpen) return null;

  const summary = data?.summary;
  const scoreBadge =
    !summary || summary.violation_count === 0
      ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
      : summary.error_count > 0
        ? 'border-rose-500/45 bg-rose-500/15 text-rose-300'
        : 'border-amber-500/45 bg-amber-500/15 text-amber-300';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanName = name.trim();
    if (cleanName.length < 2) {
      setFormError('Give your boundary rule a short descriptive name.');
      return;
    }
    if (ruleType === 'forbidden_edge' && (!sourcePattern.trim() || !targetPattern.trim())) {
      setFormError('Forbidden import rules require both source and target glob patterns.');
      return;
    }
    await onCreateOrPreviewRule({
      name: cleanName,
      rule_type: ruleType,
      source_pattern: ruleType === 'no_cycles' ? null : sourcePattern.trim() || '*',
      target_pattern: ruleType === 'forbidden_edge' ? targetPattern.trim() : null,
      threshold: ruleType === 'max_coupling' ? Math.max(1, parseInt(threshold, 10) || 6) : null,
      severity,
    });
    setName('');
    setShowBuilder(false);
  };

  return (
    <aside className="w-80 sm:w-96 h-full bg-gray-950/92 border-r border-red-500/25 backdrop-blur-2xl shadow-2xl flex flex-col z-20 shrink-0">
      <div className="px-4 py-3.5 border-b border-gray-800/90 flex items-center justify-between gap-2 bg-gradient-to-r from-red-950/45 via-slate-950 to-slate-950">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-red-500/15 border border-red-400/40 text-red-300 flex items-center justify-center shrink-0">
            <Scale size={16} />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white truncate">Architecture Boundary Linter</h3>
            <p className="text-[11px] text-red-200/75 truncate">Enforce Layer Rules & Prevent Spaghetti</p>
          </div>
        </div>
        <button
          onClick={onClose}
          aria-label="Close Boundary Linter"
          className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition"
        >
          <X size={15} />
        </button>
      </div>

      <div className="p-3.5 border-b border-gray-800/80 space-y-3 bg-gray-900/40">
        {summary && (
          <div className="flex items-center justify-between gap-2">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${scoreBadge}`}>
              {summary.violation_count === 0 ? <CheckCircle2 size={13} /> : <ShieldAlert size={13} />}
              {summary.pass_rate}% Compliant
            </span>
            <div className="flex items-center gap-2 text-[11px] font-mono">
              <span className="text-rose-300">{summary.error_count} err</span>
              <span className="text-gray-600">·</span>
              <span className="text-amber-300">{summary.warning_count} warn</span>
              <span className="text-gray-600">·</span>
              <span className="text-gray-400">{summary.total_rules} rules</span>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-gray-400">
            {isPublicView ? 'Sandbox Rule Preview' : data?.using_default_presets ? 'Starter Presets Active' : 'Custom Policy Active'}
          </span>
          <button
            onClick={() => setShowBuilder((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-indigo-500/20 text-indigo-200 border border-indigo-400/40 hover:bg-indigo-500/30 transition"
          >
            <Plus size={12} /> {showBuilder ? 'Cancel' : isPublicView ? 'Try Custom Rule' : 'New Rule'}
          </button>
        </div>

        {data?.presets && data.presets.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {data.presets.map((p) => (
              <button
                key={p.key}
                disabled={saving}
                onClick={() =>
                  onCreateOrPreviewRule({
                    name: p.name,
                    rule_type: p.rule_type,
                    source_pattern: p.source_pattern,
                    target_pattern: p.target_pattern,
                    threshold: p.threshold,
                    severity: p.severity,
                  })
                }
                title={p.description}
                className="px-2 py-0.5 rounded-full text-[10px] border border-gray-800 bg-gray-900 text-gray-300 hover:border-red-400/45 hover:text-white transition disabled:opacity-50"
              >
                + {p.key}
              </button>
            ))}
          </div>
        )}

        {showBuilder && (
          <form onSubmit={handleSubmit} className="rounded-xl bg-gray-950/90 border border-gray-800 p-3 space-y-2.5">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Rule name (e.g. Routes must not call DB)"
              className="w-full px-2.5 py-1.5 rounded-lg bg-gray-900 border border-gray-800 text-xs text-gray-100 placeholder:text-gray-600 focus:outline-none focus:border-red-400/60"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={ruleType}
                onChange={(e) => setRuleType(e.target.value as 'forbidden_edge' | 'no_cycles' | 'max_coupling')}
                className="px-2 py-1.5 rounded-lg bg-gray-900 border border-gray-800 text-xs text-gray-200 focus:outline-none"
              >
                <option value="forbidden_edge">Forbidden Edge</option>
                <option value="max_coupling">Max Coupling (Ce)</option>
                <option value="no_cycles">Zero Cycles</option>
              </select>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as 'error' | 'warning')}
                className="px-2 py-1.5 rounded-lg bg-gray-900 border border-gray-800 text-xs text-gray-200 focus:outline-none"
              >
                <option value="error">Severity: Error</option>
                <option value="warning">Severity: Warning</option>
              </select>
            </div>
            {ruleType !== 'no_cycles' && (
              <input
                type="text"
                value={sourcePattern}
                onChange={(e) => setSourcePattern(e.target.value)}
                placeholder="Source glob (e.g. */api/*, *routes*)"
                className="w-full px-2.5 py-1.5 rounded-lg bg-gray-900 border border-gray-800 text-xs font-mono text-gray-200 placeholder:text-gray-600 focus:outline-none"
              />
            )}
            {ruleType === 'forbidden_edge' && (
              <input
                type="text"
                value={targetPattern}
                onChange={(e) => setTargetPattern(e.target.value)}
                placeholder="Forbidden target (e.g. */models/*)"
                className="w-full px-2.5 py-1.5 rounded-lg bg-gray-900 border border-gray-800 text-xs font-mono text-gray-200 placeholder:text-gray-600 focus:outline-none"
              />
            )}
            {ruleType === 'max_coupling' && (
              <input
                type="number"
                min={1}
                max={100}
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                placeholder="Max outbound files (e.g. 6)"
                className="w-full px-2.5 py-1.5 rounded-lg bg-gray-900 border border-gray-800 text-xs font-mono text-gray-200 focus:outline-none"
              />
            )}
            {formError && <p className="text-[11px] text-rose-300">{formError}</p>}
            <button
              type="submit"
              disabled={saving}
              className="w-full py-1.5 rounded-lg text-xs font-semibold bg-red-500/20 text-red-100 border border-red-400/45 hover:bg-red-500/30 transition disabled:opacity-50"
            >
              {saving ? 'Evaluating…' : isPublicView ? 'Run Stateless Preview' : 'Save & Evaluate Rule'}
            </button>
          </form>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {loading ? (
          <div className="flex items-center gap-2 text-xs text-gray-400 py-8 justify-center">
            <div className="w-4 h-4 border-2 border-red-400 border-t-transparent rounded-full animate-spin" />
            Evaluating architecture boundaries…
          </div>
        ) : (
          <>
            {data && data.rules.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                  Evaluated Policies ({data.rules.length})
                </div>
                {data.rules.map((r) => (
                  <div
                    key={r.id}
                    className={`rounded-xl border px-2.5 py-2 flex items-start justify-between gap-2 text-xs ${
                      r.enabled ? 'bg-gray-900/70 border-gray-800' : 'bg-gray-950/60 border-gray-900 opacity-55'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-gray-100 truncate" title={r.name}>
                        {r.name}
                      </div>
                      <div className="text-[10px] font-mono text-gray-400 truncate mt-0.5">
                        {r.rule_type === 'forbidden_edge'
                          ? `${r.source_pattern || '*'} ↛ ${r.target_pattern || '*'}`
                          : r.rule_type === 'max_coupling'
                            ? `Ce ≤ ${r.threshold ?? 6}`
                            : 'No strongly connected cycles'}
                      </div>
                    </div>
                    {!r.is_preset && !r.is_preview && !isPublicView && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => onToggleRule(r.id, !r.enabled)}
                          className={`px-1.5 py-0.5 rounded text-[10px] border ${
                            r.enabled
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                              : 'border-gray-700 bg-gray-900 text-gray-400'
                          }`}
                        >
                          {r.enabled ? 'ON' : 'OFF'}
                        </button>
                        <button
                          onClick={() => onDeleteRule(r.id)}
                          aria-label={`Delete rule ${r.name}`}
                          className="p-1 text-gray-500 hover:text-rose-300 transition"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                Violations ({data?.violations.length ?? 0})
              </div>
              {!data || data.violations.length === 0 ? (
                <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-4 text-center space-y-1.5">
                  <CheckCircle2 size={20} className="mx-auto text-emerald-400" />
                  <p className="text-xs font-semibold text-emerald-200">Zero boundary violations</p>
                  <p className="text-[11px] text-emerald-200/70 leading-relaxed">
                    All analyzed imports, calls, and cycles pass your active architecture policy. Add a custom rule above to enforce stricter boundaries.
                  </p>
                </div>
              ) : (
                data.violations.map((v) => (
                  <div
                    key={v.id}
                    className={`rounded-xl border p-3 bg-gray-900/70 space-y-2 ${
                      v.severity === 'error'
                        ? 'border-rose-500/45 hover:border-rose-400/75'
                        : 'border-amber-500/40 hover:border-amber-400/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          v.severity === 'error'
                            ? 'bg-rose-500/20 text-rose-200 border-rose-500/45'
                            : 'bg-amber-500/20 text-amber-200 border-amber-500/45'
                        }`}
                      >
                        <AlertTriangle size={10} />
                        {v.severity === 'error' ? 'ERROR' : 'WARN'}
                      </span>
                      <span className="text-[10px] font-mono text-gray-500">line {v.line_number}</span>
                    </div>
                    <div className="text-xs font-medium text-white">{v.rule_name}</div>
                    <p className="text-[11px] text-gray-300 leading-relaxed">{v.message}</p>
                    <div className="flex items-center gap-1.5 pt-0.5">
                      {v.source_node_id && (
                        <button
                          onClick={() => onFocusNode(v.source_node_id!)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium bg-red-500/15 text-red-200 border border-red-400/35 hover:bg-red-500/25 transition"
                        >
                          <LocateFixed size={11} /> Focus
                        </button>
                      )}
                      <button
                        onClick={() => onAskAi(v)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium bg-indigo-500/15 text-indigo-200 border border-indigo-400/35 hover:bg-indigo-500/25 transition"
                      >
                        <Sparkles size={11} /> Ask AI Fix
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
