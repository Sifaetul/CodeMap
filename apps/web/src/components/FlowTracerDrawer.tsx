'use client';

import React from 'react';
import { Database, Globe, Layers, Route, X } from 'lucide-react';

export interface FlowEndpointItem {
  id: string;
  entity_id: string;
  method: string;
  route: string;
  framework?: string;
  handler_name: string;
  file_path: string;
  start_line?: number | null;
}

export interface FlowSuggestedEntry {
  entity_id: string;
  name: string;
  type: string;
  file_path: string;
  start_line?: number | null;
  outgoing_calls?: number;
}

export interface FlowTraceStep {
  step_index: number;
  id: string;
  name: string;
  type: string;
  role: string;
  depth: number;
  file_path: string;
  start_line?: number | null;
  parent_id?: string | null;
  edge_type: string;
  line_number?: number | null;
  api_method?: string | null;
  api_route?: string | null;
  db_operations: string[];
}

export interface FlowTraceData {
  root: {
    id: string;
    name: string;
    method?: string | null;
    route?: string | null;
    title: string;
  };
  summary: string;
  step_count: number;
  files_count: number;
  steps: FlowTraceStep[];
  edges: { id: string; source: string; target: string; edge_type: string; line_number?: number | null }[];
  database_touches: { name: string; kind: string; entity_id: string; file_path: string; operations: string[] }[];
  depths: Record<string, number>;
}

const METHOD_COLORS: Record<string, string> = {
  GET: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  POST: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  PUT: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  PATCH: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  DELETE: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
};

const ROLE_STYLES: Record<string, { label: string; cls: string }> = {
  endpoint: { label: 'API ROUTE', cls: 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40' },
  auth: { label: 'AUTH GUARD', cls: 'bg-purple-500/20 text-purple-200 border-purple-400/40' },
  service: { label: 'SERVICE', cls: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40' },
  data_access: { label: 'DATA I/O', cls: 'bg-amber-500/20 text-amber-200 border-amber-400/40' },
  database: { label: 'DB MODEL', cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40' },
};

export default function FlowTracerDrawer({
  isOpen,
  endpoints,
  suggestedEntries,
  activeTrace,
  loadingList,
  tracing,
  onSelectEntry,
  onFocusStep,
  onClearTrace,
  onClose,
}: {
  isOpen: boolean;
  endpoints: FlowEndpointItem[];
  suggestedEntries: FlowSuggestedEntry[];
  activeTrace: FlowTraceData | null;
  loadingList: boolean;
  tracing: boolean;
  onSelectEntry: (entityId: string) => void;
  onFocusStep: (entityId: string) => void;
  onClearTrace: () => void;
  onClose: () => void;
}) {
  if (!isOpen) return null;

  return (
    <aside className="w-80 sm:w-96 h-full bg-gray-950/92 border-r border-cyan-500/25 backdrop-blur-2xl shadow-2xl flex flex-col z-20 shrink-0">
      <div className="px-4 py-3.5 border-b border-gray-800/90 flex items-center justify-between gap-2 bg-gradient-to-r from-cyan-950/45 via-slate-950 to-slate-950">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-400/40 text-cyan-300 flex items-center justify-center shrink-0">
            <Route size={16} />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white truncate">Request Flow Tracer</h3>
            <p className="text-[11px] text-cyan-200/75 truncate">Route → Auth → Service → DB</p>
          </div>
        </div>
        <button
          onClick={onClose}
          aria-label="Close Flow Tracer"
          className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition"
        >
          <X size={15} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 custom-scrollbar">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
              <Globe size={12} className="text-cyan-400" />
              {endpoints.length > 0 ? `API Entrypoints (${endpoints.length})` : `Execution Entrypoints (${suggestedEntries.length})`}
            </span>
            {activeTrace && (
              <button
                onClick={onClearTrace}
                className="text-[11px] text-cyan-300 hover:text-white underline underline-offset-2"
              >
                Reset trace
              </button>
            )}
          </div>

          {loadingList ? (
            <div className="py-4 text-xs text-gray-400">Scanning entrypoints…</div>
          ) : endpoints.length > 0 ? (
            <div className="space-y-1.5 max-h-44 overflow-y-auto custom-scrollbar pr-0.5">
              {endpoints.map((ep) => {
                const active = activeTrace?.root?.id === ep.entity_id;
                return (
                  <button
                    key={ep.id}
                    onClick={() => onSelectEntry(ep.entity_id)}
                    className={`w-full px-2.5 py-2 rounded-xl border text-left transition flex items-center justify-between gap-2 ${
                      active
                        ? 'bg-cyan-500/15 border-cyan-400/60 shadow-[0_0_16px_rgba(34,211,238,0.16)]'
                        : 'bg-gray-900/70 border-gray-800 hover:border-cyan-500/40 hover:bg-gray-900'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold border shrink-0 ${
                          METHOD_COLORS[ep.method.toUpperCase()] || 'bg-slate-800 text-slate-200 border-slate-700'
                        }`}
                      >
                        {ep.method.toUpperCase()}
                      </span>
                      <span className="font-mono text-xs text-gray-100 truncate">{ep.route}</span>
                    </div>
                    <span className="text-[10px] font-mono text-gray-500 truncate max-w-[90px]">{ep.handler_name}</span>
                  </button>
                );
              })}
            </div>
          ) : suggestedEntries.length > 0 ? (
            <div className="space-y-1.5 max-h-40 overflow-y-auto custom-scrollbar">
              {suggestedEntries.map((cand) => {
                const active = activeTrace?.root?.id === cand.entity_id;
                return (
                  <button
                    key={cand.entity_id}
                    onClick={() => onSelectEntry(cand.entity_id)}
                    className={`w-full px-2.5 py-2 rounded-xl border text-left transition flex items-center justify-between gap-2 ${
                      active
                        ? 'bg-cyan-500/15 border-cyan-400/60'
                        : 'bg-gray-900/70 border-gray-800 hover:border-cyan-500/40'
                    }`}
                  >
                    <span className="font-mono text-xs text-gray-100 truncate">{cand.name}</span>
                    <span className="text-[10px] text-cyan-300 shrink-0">{cand.outgoing_calls} calls</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-gray-500 bg-gray-900/50 border border-gray-800 rounded-xl p-3">
              No HTTP endpoints detected automatically. Select any function or file on the map and click <strong>Trace Flow</strong>.
            </p>
          )}
        </div>

        {tracing && (
          <div className="p-4 rounded-xl bg-cyan-950/25 border border-cyan-500/30 text-xs text-cyan-200 flex items-center gap-2.5">
            <span className="w-3.5 h-3.5 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" />
            Tracing call chain and database writes…
          </div>
        )}

        {activeTrace && !tracing && (
          <div className="space-y-4 pt-2 border-t border-gray-800/80">
            <div className="p-3 rounded-xl bg-gray-900/75 border border-cyan-500/30 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white truncate">{activeTrace.root.title}</span>
                <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-[10px] font-bold text-cyan-200 shrink-0">
                  {activeTrace.step_count} steps
                </span>
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">{activeTrace.summary}</p>
              {activeTrace.database_touches.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {activeTrace.database_touches.map((dbItem) => (
                    <button
                      key={dbItem.entity_id}
                      onClick={() => onFocusStep(dbItem.entity_id)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-950/60 border border-emerald-500/35 text-[10px] font-mono text-emerald-200 hover:bg-emerald-900/60 transition"
                    >
                      <Database size={10} className="text-emerald-400" />
                      {dbItem.name}
                      <span className="text-emerald-400 font-bold">({dbItem.operations.join('/')})</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
                <Layers size={12} className="text-cyan-400" /> Execution Journey
              </div>
              <div className="relative pl-3.5 space-y-2 before:content-[''] before:absolute before:left-[6px] before:top-2 before:bottom-2 before:w-px before:bg-gradient-to-b before:from-cyan-400/70 before:to-emerald-400/40">
                {activeTrace.steps.map((st) => {
                  const roleMeta = ROLE_STYLES[st.role] || {
                    label: st.role.toUpperCase(),
                    cls: 'bg-slate-800 text-slate-300 border-slate-700',
                  };
                  return (
                    <button
                      key={`${st.step_index}-${st.id}`}
                      onClick={() => onFocusStep(st.id)}
                      className="relative w-full p-2.5 rounded-xl bg-gray-900/75 hover:bg-gray-800/90 border border-gray-800 hover:border-cyan-500/45 text-left transition space-y-1 group"
                    >
                      <span className="absolute -left-[13px] top-3.5 w-2.5 h-2.5 rounded-full bg-cyan-400 ring-2 ring-gray-950" />
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex items-center gap-1.5">
                          <span className="text-[10px] font-mono font-bold text-cyan-300 shrink-0">#{st.step_index}</span>
                          <span className="font-mono text-xs text-white truncate group-hover:text-cyan-200">
                            {st.name}
                          </span>
                        </div>
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border shrink-0 ${roleMeta.cls}`}>
                          {roleMeta.label}
                        </span>
                      </div>
                      {st.api_route && (
                        <div className="text-[10px] font-mono text-cyan-300">
                          {st.api_method} {st.api_route}
                        </div>
                      )}
                      {st.db_operations?.length > 0 && (
                        <div className="flex items-center gap-1 text-[10px] text-emerald-300">
                          <Database size={10} /> DB: {st.db_operations.join(', ')}
                        </div>
                      )}
                      {st.file_path && (
                        <div className="flex items-center justify-between text-[10px] font-mono text-gray-500">
                          <span className="truncate">{st.file_path}</span>
                          {st.line_number ? (
                            <span className="shrink-0 ml-2 text-gray-400">called L{st.line_number}</span>
                          ) : st.start_line ? (
                            <span className="shrink-0 ml-2 text-gray-400">L{st.start_line}</span>
                          ) : null}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
