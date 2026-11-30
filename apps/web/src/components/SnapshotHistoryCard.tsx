'use client';

import { useEffect, useState } from 'react';
import { GitCompare, History } from 'lucide-react';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

type SnapshotItem = {
  snapshot_id: string;
  source: string;
  source_type: string;
  created_at: string | null;
  status: string;
  stage: string | null;
};

type SnapshotDiff = {
  comparable: boolean;
  detail?: string;
  base_snapshot_id?: string;
  head_snapshot_id?: string;
  deltas?: {
    files: number;
    entities: number;
    findings: number;
    calls: number;
    imports: number;
  };
  added_files?: string[];
  removed_files?: string[];
  added_entities?: { path: string; type: string; name: string }[];
  removed_entities?: { path: string; type: string; name: string }[];
  introduced_findings?: { type: string; description: string }[];
  resolved_findings?: { type: string; description: string }[];
};

const fmtDelta = (val: number) => (val > 0 ? `+${val}` : String(val));

export default function SnapshotHistoryCard({
  projectId,
  refreshKey,
}: {
  projectId: string;
  refreshKey: string;
}) {
  const [snapshots, setSnapshots] = useState<SnapshotItem[]>([]);
  const [baseId, setBaseId] = useState('');
  const [headId, setHeadId] = useState('');
  const [diff, setDiff] = useState<SnapshotDiff | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) return;
    fetch(`${API}/api/projects/${projectId}/snapshots`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: SnapshotItem[]) => {
        setSnapshots(rows);
        if (rows.length >= 2) {
          setHeadId((prev) => prev || rows[0].snapshot_id);
          setBaseId((prev) => prev || rows[1].snapshot_id);
        }
      })
      .catch(() => setSnapshots([]));
  }, [projectId, refreshKey]);

  const compareSnapshots = async (bId: string, hId: string) => {
    if (!bId || !hId || bId === hId) return;
    const token = localStorage.getItem('token');
    if (!token) return;
    setLoadingDiff(true);
    try {
      const res = await fetch(
        `${API}/api/projects/${projectId}/snapshots/diff?base_id=${encodeURIComponent(bId)}&head_id=${encodeURIComponent(hId)}`,
        { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }
      );
      if (res.ok) setDiff(await res.json());
    } finally {
      setLoadingDiff(false);
    }
  };

  if (snapshots.length === 0) return null;

  return (
    <section className="card card-body space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <History size={16} className="text-indigo-600" />
          <h2 className="card-title">Snapshot history &amp; diff</h2>
          <span className="text-xs text-slate-400">({snapshots.length})</span>
        </div>

        {snapshots.length >= 2 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="Base snapshot"
              value={baseId}
              onChange={(e) => setBaseId(e.target.value)}
              className="input py-1 px-2 text-xs w-auto"
            >
              {snapshots.map((s, idx) => (
                <option key={s.snapshot_id} value={s.snapshot_id}>
                  #{snapshots.length - idx} ({s.status})
                </option>
              ))}
            </select>
            <span className="text-slate-400">→</span>
            <select
              aria-label="Head snapshot"
              value={headId}
              onChange={(e) => setHeadId(e.target.value)}
              className="input py-1 px-2 text-xs w-auto"
            >
              {snapshots.map((s, idx) => (
                <option key={s.snapshot_id} value={s.snapshot_id}>
                  #{snapshots.length - idx} ({s.status})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => compareSnapshots(baseId, headId)}
              disabled={loadingDiff || !baseId || !headId || baseId === headId}
              className="btn btn-secondary py-1 px-2.5 text-xs"
            >
              <GitCompare size={13} /> {loadingDiff ? 'Comparing…' : 'Compare'}
            </button>
          </div>
        )}
      </div>

      <div className="divide-y divide-slate-100 text-xs">
        {snapshots.slice(0, 5).map((s, idx) => (
          <div key={s.snapshot_id} className="py-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono text-slate-400">#{snapshots.length - idx}</span>
              <span className="truncate text-slate-700" title={s.source}>{s.source}</span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <span
                className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${
                  s.status === 'COMPLETED'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : s.status === 'FAILED'
                      ? 'bg-red-50 text-red-700 border-red-200'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                }`}
              >
                {s.status}
              </span>
              <span className="text-slate-400 hidden sm:inline">
                {s.created_at ? new Date(s.created_at).toLocaleString() : '—'}
              </span>
            </div>
          </div>
        ))}
      </div>

      {diff?.comparable && diff.deltas && (
        <div className="pt-4 border-t border-slate-200 space-y-3">
          <div className="flex flex-wrap gap-2 text-xs">
            {[
              ['Files', diff.deltas.files],
              ['Entities', diff.deltas.entities],
              ['Calls', diff.deltas.calls],
              ['Findings', diff.deltas.findings],
            ].map(([label, val]) => (
              <span
                key={String(label)}
                className={`px-2.5 py-1 rounded-lg border font-mono ${
                  Number(val) > 0
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : Number(val) < 0
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                }`}
              >
                {label}: {fmtDelta(Number(val))}
              </span>
            ))}
          </div>

          {((diff.added_files?.length || 0) > 0 || (diff.removed_files?.length || 0) > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {(diff.added_files?.length || 0) > 0 && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                  <div className="font-medium text-emerald-800 mb-1">
                    Added files ({diff.added_files!.length})
                  </div>
                  <ul className="space-y-0.5 font-mono text-emerald-700 truncate">
                    {diff.added_files!.slice(0, 6).map((f) => (
                      <li key={f} className="truncate">+ {f}</li>
                    ))}
                  </ul>
                </div>
              )}
              {(diff.removed_files?.length || 0) > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3">
                  <div className="font-medium text-red-700 mb-1">
                    Removed files ({diff.removed_files!.length})
                  </div>
                  <ul className="space-y-0.5 font-mono text-red-600 truncate">
                    {diff.removed_files!.slice(0, 6).map((f) => (
                      <li key={f} className="truncate">- {f}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
