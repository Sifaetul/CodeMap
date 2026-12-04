'use client';

import React, { useMemo, useState } from 'react';
import { Code2, ExternalLink, Flame, FolderOpen, GitCommit, LocateFixed, Sparkles, X } from 'lucide-react';

export interface ChurnHotspotItem {
  file_id: string;
  file_path: string;
  file_name: string;
  language: string;
  commits: number;
  additions: number;
  deletions: number;
  lines_changed: number;
  authors_count: number;
  last_author?: string | null;
  last_commit_at?: string | null;
  max_complexity: number;
  bug_magnet_score: number;
  is_bug_magnet: boolean;
  github_url?: string | null;
}

export interface ChurnHotspotsData {
  is_git_backed: boolean;
  repo_url?: string | null;
  commit_hash?: string | null;
  total_commits: number;
  bug_magnet_count: number;
  hotspots: ChurnHotspotItem[];
  node_churn: Record<string, { commits: number; bug_magnet_score: number; is_bug_magnet: boolean }>;
}

export function buildVsCodeFileUri(localRoot: string, filePath: string, line = 1): string | null {
  const cleanRoot = localRoot.trim().replace(/[\\/]+$/, '');
  const cleanRel = filePath.trim().replace(/^\/+/, '');
  if (!cleanRoot || !cleanRel) return null;
  const safeLine = Math.max(1, line || 1);
  return `vscode://file/${cleanRoot}/${cleanRel}:${safeLine}`;
}

export default function HotspotsDrawer({
  isOpen,
  loading,
  data,
  localRepoRoot,
  onChangeLocalRepoRoot,
  onFocusNode,
  onClose,
}: {
  isOpen: boolean;
  loading: boolean;
  data: ChurnHotspotsData | null;
  localRepoRoot: string;
  onChangeLocalRepoRoot: (path: string) => void;
  onFocusNode: (nodeId: string) => void;
  onClose: () => void;
}) {
  const [onlyMagnets, setOnlyMagnets] = useState(false);
  const [showVsCodeSetup, setShowVsCodeSetup] = useState(false);

  const items = useMemo(() => {
    const list = data?.hotspots || [];
    if (!onlyMagnets) return list;
    return list.filter((item) => item.is_bug_magnet);
  }, [data, onlyMagnets]);

  if (!isOpen) return null;

  return (
    <aside className="w-80 sm:w-96 h-full bg-gray-950/92 border-r border-amber-500/25 backdrop-blur-2xl shadow-2xl flex flex-col z-20 shrink-0">
      <div className="px-4 py-3.5 border-b border-gray-800/90 flex items-center justify-between gap-2 bg-gradient-to-r from-amber-950/45 via-slate-950 to-slate-950">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-400/40 text-amber-300 flex items-center justify-center shrink-0">
            <Flame size={16} />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white truncate">Git Churn & Bug Magnets</h3>
            <p className="text-[11px] text-amber-200/75 truncate">Recent Commits × Structural Complexity</p>
          </div>
        </div>
        <button
          onClick={onClose}
          aria-label="Close Hotspots Drawer"
          className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-gray-800 transition"
        >
          <X size={15} />
        </button>
      </div>

      <div className="p-3.5 border-b border-gray-800/80 space-y-3 bg-gray-900/40">
        {data && (
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-gray-950/80 border border-gray-800 px-2 py-2">
              <div className="text-[10px] uppercase tracking-wider text-gray-500">Commits</div>
              <div className="text-sm font-mono font-bold text-slate-100 mt-0.5">{data.total_commits}</div>
            </div>
            <div className="rounded-xl bg-gray-950/80 border border-amber-500/35 px-2 py-2">
              <div className="text-[10px] uppercase tracking-wider text-amber-300/80">Bug Magnets</div>
              <div className="text-sm font-mono font-bold text-amber-300 mt-0.5">{data.bug_magnet_count}</div>
            </div>
            <div className="rounded-xl bg-gray-950/80 border border-gray-800 px-2 py-2">
              <div className="text-[10px] uppercase tracking-wider text-gray-500">Tracked Files</div>
              <div className="text-sm font-mono font-bold text-sky-300 mt-0.5">{data.hotspots.length}</div>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setOnlyMagnets(false)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
                !onlyMagnets
                  ? 'border-amber-400/55 bg-amber-500/15 text-amber-200'
                  : 'border-gray-800 bg-gray-900 text-gray-400 hover:text-gray-200'
              }`}
            >
              All Files
            </button>
            <button
              onClick={() => setOnlyMagnets(true)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
                onlyMagnets
                  ? 'border-orange-400/55 bg-orange-500/15 text-orange-200'
                  : 'border-gray-800 bg-gray-900 text-gray-400 hover:text-gray-200'
              }`}
            >
              Bug Magnets
            </button>
          </div>
          <button
            onClick={() => setShowVsCodeSetup((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] border transition ${
              localRepoRoot
                ? 'border-sky-500/40 bg-sky-500/10 text-sky-200'
                : 'border-gray-800 bg-gray-900 text-gray-300 hover:border-gray-700'
            }`}
            title="Configure local clone folder for one-click VS Code links"
          >
            <FolderOpen size={12} />
            VS Code Path
          </button>
        </div>

        {(showVsCodeSetup || (!localRepoRoot && items.length > 0)) && (
          <div className="rounded-xl bg-gray-950/90 border border-gray-800 p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-gray-400">
              <span className="font-medium text-gray-200 flex items-center gap-1.5">
                <Code2 size={12} className="text-sky-400" />
                Local Repo Path (optional for VS Code links)
              </span>
              {showVsCodeSetup && (
                <button
                  onClick={() => setShowVsCodeSetup(false)}
                  className="text-[10px] text-gray-500 hover:text-gray-300"
                >
                  Hide
                </button>
              )}
            </div>
            <input
              type="text"
              value={localRepoRoot}
              onChange={(e) => onChangeLocalRepoRoot(e.target.value)}
              placeholder="/Users/you/projects/repo-name"
              className="w-full px-2.5 py-1.5 rounded-lg bg-gray-900 border border-gray-800 text-xs font-mono text-gray-200 placeholder:text-gray-600 focus:outline-none focus:border-sky-500/60"
            />
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
        {loading ? (
          <div className="flex items-center gap-2 text-xs text-gray-400 py-8 justify-center">
            <div className="w-4 h-4 border-2 border-amber-400 border-t-transparent rounded-full animate-spin" />
            Analyzing commit churn history…
          </div>
        ) : !data || data.hotspots.length === 0 ? (
          <div className="rounded-xl border border-gray-800 bg-gray-900/50 p-4 text-center space-y-2">
            <GitCommit size={22} className="mx-auto text-gray-500" />
            <p className="text-xs font-medium text-gray-200">
              {data?.is_git_backed === false
                ? 'No Git commit history found'
                : 'No high-churn files recorded yet'}
            </p>
            <p className="text-[11px] text-gray-400 leading-relaxed">
              {data?.is_git_backed === false
                ? 'ZIP/local snapshots without .git metadata cannot compute historical commit churn. Import via Git URL to unlock Bug Magnet detection.'
                : 'Trigger a fresh repository re-analysis to populate per-file Git churn metrics.'}
            </p>
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-4 text-center space-y-1.5">
            <Sparkles size={18} className="mx-auto text-emerald-400" />
            <p className="text-xs font-medium text-emerald-200">No Bug Magnets detected</p>
            <p className="text-[11px] text-emerald-200/70">Switch to All Files to inspect normal commit activity.</p>
          </div>
        ) : (
          items.map((item) => {
            const vscodeUri = buildVsCodeFileUri(localRepoRoot, item.file_path, 1);
            return (
              <div
                key={item.file_id}
                className={`rounded-xl border p-3 transition bg-gray-900/65 space-y-2 ${
                  item.is_bug_magnet
                    ? 'border-amber-500/45 hover:border-amber-400/70 bg-gradient-to-br from-amber-950/25 via-gray-900/70 to-gray-950'
                    : 'border-gray-800 hover:border-gray-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    onClick={() => onFocusNode(item.file_id)}
                    className="text-left min-w-0 group"
                  >
                    <div className="text-xs font-semibold text-white group-hover:text-amber-300 transition truncate">
                      {item.file_name}
                    </div>
                    <div className="text-[10px] font-mono text-gray-400 truncate mt-0.5" title={item.file_path}>
                      {item.file_path}
                    </div>
                  </button>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      item.is_bug_magnet
                        ? 'bg-orange-500/20 text-orange-200 border-orange-400/50'
                        : 'bg-slate-800 text-slate-300 border-slate-700'
                    }`}
                  >
                    {item.is_bug_magnet ? 'BUG MAGNET' : `SCORE ${item.bug_magnet_score}`}
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-1.5 text-center text-[10px] font-mono">
                  <div className="rounded-lg bg-gray-950/75 border border-gray-800/80 py-1 px-1">
                    <div className="text-gray-500">COMMITS</div>
                    <div className="text-amber-300 font-semibold">{item.commits}</div>
                  </div>
                  <div className="rounded-lg bg-gray-950/75 border border-gray-800/80 py-1 px-1">
                    <div className="text-gray-500">CHURN</div>
                    <div className="text-emerald-300 font-semibold">
                      +{item.additions}/-{item.deletions}
                    </div>
                  </div>
                  <div className="rounded-lg bg-gray-950/75 border border-gray-800/80 py-1 px-1">
                    <div className="text-gray-500">AUTHORS</div>
                    <div className="text-sky-300 font-semibold">{item.authors_count}</div>
                  </div>
                  <div className="rounded-lg bg-gray-950/75 border border-gray-800/80 py-1 px-1">
                    <div className="text-gray-500">MAX CC</div>
                    <div className="text-rose-300 font-semibold">{item.max_complexity}</div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[10px] text-gray-500 truncate">
                    {item.last_author ? `Last by ${item.last_author}` : item.language}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => onFocusNode(item.file_id)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium bg-amber-500/15 text-amber-200 border border-amber-400/35 hover:bg-amber-500/25 transition"
                    >
                      <LocateFixed size={11} /> Focus
                    </button>
                    {item.github_url && (
                      <a
                        href={item.github_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium bg-gray-800 text-gray-200 border border-gray-700 hover:border-gray-500 transition"
                      >
                        <ExternalLink size={11} /> GitHub
                      </a>
                    )}
                    {vscodeUri ? (
                      <a
                        href={vscodeUri}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium bg-sky-500/15 text-sky-200 border border-sky-400/35 hover:bg-sky-500/25 transition"
                      >
                        <Code2 size={11} /> VS Code
                      </a>
                    ) : (
                      <button
                        onClick={() => setShowVsCodeSetup(true)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium bg-gray-900 text-gray-400 border border-gray-800 hover:text-gray-200 transition"
                      >
                        <Code2 size={11} /> VS Code
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
