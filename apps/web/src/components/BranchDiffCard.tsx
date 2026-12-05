'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  GitPullRequest,
  Globe,
  ShieldAlert,
} from 'lucide-react';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

type BranchDiffReport = {
  repo_url: string;
  base_ref: string;
  head_ref: string;
  risk_level: 'LOW' | 'MEDIUM' | 'HIGH' | string;
  base_counts: { files: number; entities: number; endpoints: number; max_complexity: number };
  head_counts: { files: number; entities: number; endpoints: number; max_complexity: number };
  deltas: { files: number; entities: number; endpoints: number; max_complexity: number };
  added_files: string[];
  removed_files: string[];
  modified_files: string[];
  added_api_routes: { method: string; route: string; file_path: string }[];
  removed_api_routes: { method: string; route: string; file_path: string }[];
  potential_breaking_removals: {
    name: string;
    type: string;
    removed_from: string;
    still_referenced_in: string[];
  }[];
  pr_markdown_comment: string;
};

const fmtDelta = (val: number) => (val > 0 ? `+${val}` : String(val));

export default function BranchDiffCard({
  projectId,
  defaultRepoUrl,
  githubToken,
}: {
  projectId: string;
  defaultRepoUrl: string;
  githubToken?: string;
}) {
  const [baseRef, setBaseRef] = useState('main');
  const [headRef, setHeadRef] = useState('');
  const [repoUrl, setRepoUrl] = useState(defaultRepoUrl || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState<BranchDiffReport | null>(null);
  const [copiedPr, setCopiedPr] = useState(false);

  const effectiveUrl = repoUrl.trim() || defaultRepoUrl.trim();

  const handleCompare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!headRef.trim()) {
      setError('Enter a target branch, tag, or ref to compare against base.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API}/api/projects/${projectId}/compare-ref`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          base_ref: baseRef.trim() || 'main',
          head_ref: headRef.trim(),
          url: effectiveUrl || undefined,
          github_token: githubToken?.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || 'Branch comparison failed');
      }
      setReport(data);
    } catch (err: any) {
      setError(err.message || 'Could not compare branches');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!report?.pr_markdown_comment) return;
    try {
      await navigator.clipboard.writeText(report.pr_markdown_comment);
      setCopiedPr(true);
      setTimeout(() => setCopiedPr(false), 1800);
    } catch {
      // Clipboard may be blocked on insecure origins
    }
  };

  return (
    <section className="card card-body space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="card-title flex items-center gap-2">
            <GitPullRequest size={16} className="text-indigo-600" />
            PR &amp; Branch Architecture Diff Bot
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Compare structural changes across branches before merging and copy a ready-made GitHub PR architecture comment.
          </p>
        </div>
        {report && (
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border self-start ${
              report.risk_level === 'HIGH'
                ? 'bg-rose-50 text-rose-700 border-rose-200'
                : report.risk_level === 'MEDIUM'
                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
            }`}
          >
            {report.risk_level} IMPACT
          </span>
        )}
      </div>

      <form onSubmit={handleCompare} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
        <div className="sm:col-span-4">
          <label className="label">Base Branch</label>
          <input
            type="text"
            value={baseRef}
            onChange={(e) => setBaseRef(e.target.value)}
            placeholder="main"
            className="input font-mono text-xs"
            disabled={loading}
          />
        </div>
        <div className="sm:col-span-4">
          <label className="label">Target Branch / Tag</label>
          <input
            type="text"
            value={headRef}
            onChange={(e) => setHeadRef(e.target.value)}
            placeholder="feature/refactor"
            className="input font-mono text-xs"
            disabled={loading}
          />
        </div>
        <div className="sm:col-span-4 flex gap-2">
          <button type="submit" disabled={loading} className="btn btn-primary w-full text-xs py-2.5">
            {loading ? 'Comparing Refs…' : 'Compare Architecture'}
          </button>
        </div>

        {!defaultRepoUrl && (
          <div className="sm:col-span-12">
            <label className="label">GitHub Repository URL</label>
            <input
              type="text"
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              placeholder="https://github.com/owner/repo"
              className="input text-xs"
              disabled={loading}
            />
          </div>
        )}
      </form>

      {error && <div className="alert-error text-xs">{error}</div>}

      {report && (
        <div className="space-y-4 pt-2 border-t border-slate-100 animate-fade-in">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              ['Files', report.head_counts.files, report.deltas.files],
              ['Entities', report.head_counts.entities, report.deltas.entities],
              ['API Routes', report.head_counts.endpoints, report.deltas.endpoints],
              ['Max Complexity', report.head_counts.max_complexity, report.deltas.max_complexity],
            ].map(([label, val, delta]) => (
              <div key={String(label)} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
                <div className="text-[11px] text-slate-500">{label}</div>
                <div className="flex items-baseline justify-between mt-0.5">
                  <span className="text-lg font-bold text-slate-900 tabular-nums">{val}</span>
                  <span
                    className={`text-xs font-mono font-semibold ${
                      Number(delta) > 0
                        ? 'text-indigo-600'
                        : Number(delta) < 0
                          ? 'text-rose-600'
                          : 'text-slate-400'
                    }`}
                  >
                    {fmtDelta(Number(delta))}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {report.potential_breaking_removals.length > 0 && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-800">
                <ShieldAlert size={14} /> Potential Breaking Removals ({report.potential_breaking_removals.length})
              </div>
              <ul className="space-y-1 text-xs text-rose-900">
                {report.potential_breaking_removals.map((b, i) => (
                  <li key={i} className="font-mono text-[11px]">
                    <code>{b.name}</code> removed from <code>{b.removed_from}</code>, still referenced in{' '}
                    <code>{b.still_referenced_in.join(', ')}</code>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(report.added_api_routes.length > 0 || report.removed_api_routes.length > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {report.added_api_routes.length > 0 && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-1">
                  <div className="font-semibold text-emerald-800 flex items-center gap-1.5">
                    <Globe size={13} /> Added Endpoints ({report.added_api_routes.length})
                  </div>
                  {report.added_api_routes.map((ep, idx) => (
                    <div key={idx} className="font-mono text-[11px] text-emerald-900 truncate">
                      + {ep.method} {ep.route}
                    </div>
                  ))}
                </div>
              )}
              {report.removed_api_routes.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-1">
                  <div className="font-semibold text-amber-800 flex items-center gap-1.5">
                    <AlertTriangle size={13} /> Removed Endpoints ({report.removed_api_routes.length})
                  </div>
                  {report.removed_api_routes.map((ep, idx) => (
                    <div key={idx} className="font-mono text-[11px] text-amber-900 truncate">
                      - {ep.method} {ep.route}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-slate-900 text-slate-200 overflow-hidden">
            <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-950">
              <span className="text-[11px] font-medium text-slate-400">GitHub PR Architecture Comment (Markdown)</span>
              <button
                type="button"
                onClick={handleCopyMarkdown}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-indigo-500/20 text-indigo-200 border border-indigo-400/40 hover:bg-indigo-500/30 transition"
              >
                {copiedPr ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                {copiedPr ? 'Copied Markdown' : 'Copy PR Markdown'}
              </button>
            </div>
            <pre className="p-3.5 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap leading-relaxed">
              {report.pr_markdown_comment}
            </pre>
          </div>
        </div>
      )}
    </section>
  );
}
