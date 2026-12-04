'use client';

import { useState } from 'react';
import { Check, Copy, ExternalLink, Globe, Lock, RefreshCw, Share2, X } from 'lucide-react';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

export interface ShareProjectModalProps {
  isOpen: boolean;
  projectId: string;
  projectName: string;
  isPublic: boolean;
  shareToken: string | null;
  onClose: () => void;
  onUpdated: (next: { is_public: boolean; share_token: string | null }) => void;
}

export default function ShareProjectModal({
  isOpen,
  projectId,
  projectName,
  isPublic,
  shareToken,
  onClose,
  onUpdated,
}: ShareProjectModalProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copiedField, setCopiedField] = useState<'url' | 'md' | null>(null);

  if (!isOpen) return null;

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const shareUrl = shareToken ? `${origin}/share/${shareToken}` : '';
  const badgeUrl = shareToken ? `${API}/api/public/share/${shareToken}/badge.svg` : '';
  const badgeMarkdown = shareToken
    ? `[![CodeAtlas Map](${badgeUrl})](${shareUrl})`
    : '';

  const copyText = async (text: string, field: 'url' | 'md') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      setError('Clipboard permission denied in this browser.');
    }
  };

  const handleEnableOrRotate = async (rotate = false) => {
    setBusy(true);
    setError('');
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API}/api/projects/${projectId}/share`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ rotate }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Could not update share settings');
      onUpdated({ is_public: Boolean(data.is_public), share_token: data.share_token || null });
    } catch (err: any) {
      setError(err.message || 'Share update failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    setError('');
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API}/api/projects/${projectId}/share`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Could not disable public sharing');
      onUpdated({ is_public: false, share_token: null });
    } catch (err: any) {
      setError(err.message || 'Failed to revoke link');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-slate-950 border border-slate-800 shadow-2xl overflow-hidden text-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 bg-gradient-to-r from-indigo-950/60 via-slate-900 to-slate-950 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/20 border border-indigo-400/40 text-indigo-300 flex items-center justify-center shrink-0">
              <Share2 size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-white truncate">Share Architecture Map</h3>
              <p className="text-xs text-slate-400 truncate">{projectName}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close share dialog"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <span
                className={`mt-0.5 p-2 rounded-lg border ${
                  isPublic
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                {isPublic ? <Globe size={16} /> : <Lock size={16} />}
              </span>
              <div>
                <div className="text-sm font-medium text-white">
                  {isPublic ? 'Public read-only link active' : 'Private project'}
                </div>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  {isPublic
                    ? 'Anyone with this link can explore the interactive map, search symbols, and inspect impact safely (no edits allowed).'
                    : 'Only your signed-in account can access this architecture map.'}
                </p>
              </div>
            </div>
            {isPublic ? (
              <button
                onClick={handleRevoke}
                disabled={busy}
                className="shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/15 text-rose-300 border border-rose-500/35 hover:bg-rose-500/25 transition disabled:opacity-50"
              >
                Revoke Link
              </button>
            ) : (
              <button
                onClick={() => handleEnableOrRotate(false)}
                disabled={busy}
                className="shrink-0 px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-500 transition disabled:opacity-50"
              >
                {busy ? 'Enabling…' : 'Enable Public Link'}
              </button>
            )}
          </div>

          {isPublic && shareToken && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-300">
                  <span className="font-medium">Interactive Share URL</span>
                  <button
                    onClick={() => handleEnableOrRotate(true)}
                    disabled={busy}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-indigo-300 transition"
                    title="Invalidate old link and generate a new token"
                  >
                    <RefreshCw size={11} className={busy ? 'animate-spin' : ''} /> Rotate link
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={shareUrl}
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-slate-200 focus:outline-none"
                  />
                  <button
                    onClick={() => copyText(shareUrl, 'url')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-indigo-500/20 text-indigo-200 border border-indigo-400/40 hover:bg-indigo-500/30 transition shrink-0"
                  >
                    {copiedField === 'url' ? <Check size={13} /> : <Copy size={13} />}
                    {copiedField === 'url' ? 'Copied' : 'Copy'}
                  </button>
                  <a
                    href={shareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-300 hover:text-white hover:border-slate-500 transition"
                    title="Open shared map in new tab"
                  >
                    <ExternalLink size={14} />
                  </a>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-300">GitHub README Live Badge</span>
                  <img src={badgeUrl} alt="CodeAtlas badge preview" className="h-[22px]" />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={badgeMarkdown}
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-[11px] font-mono text-slate-300 focus:outline-none"
                  />
                  <button
                    onClick={() => copyText(badgeMarkdown, 'md')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 transition shrink-0"
                  >
                    {copiedField === 'md' ? <Check size={13} /> : <Copy size={13} />}
                    {copiedField === 'md' ? 'Copied' : 'Copy MD'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
