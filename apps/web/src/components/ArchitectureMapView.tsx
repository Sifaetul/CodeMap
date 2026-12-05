'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { Activity, Code, Code2, ExternalLink, GitCommit, GitMerge, FileText, ArrowLeft, Terminal, Network, X, Flame, Gauge, Download, Undo2, Sparkles, Trash2, RotateCcw, AlertTriangle, ArrowRight, Globe, Scale, ShieldAlert, CheckCircle2, Share2, Lock, Route, Compass, Wand2 } from 'lucide-react';
import ArchitectureCanvas, { CanvasEdge, CanvasNode, EdgeRouteHint, FolderRegion } from '@/components/ArchitectureCanvas';
import UserMenu from '@/components/UserMenu';
import ChatWidget from '@/components/ChatWidget';
import GraphSearch, { SearchItem } from '@/components/GraphSearch';
import CodeViewer from '@/components/CodeViewer';
import DeleteImpactModal, { ImpactReportData } from '@/components/DeleteImpactModal';
import ShareProjectModal from '@/components/ShareProjectModal';
import FlowTracerDrawer, { FlowEndpointItem, FlowSuggestedEntry, FlowTraceData } from '@/components/FlowTracerDrawer';
import OnboardingTourCard, { OnboardingTourData } from '@/components/OnboardingTourCard';
import SecurityAuditDrawer, { SecurityAuditData } from '@/components/SecurityAuditDrawer';
import HotspotsDrawer, { ChurnHotspotsData, buildVsCodeFileUri } from '@/components/HotspotsDrawer';
import RulesLinterDrawer, { BoundaryRulePayload, BoundaryRulesData } from '@/components/RulesLinterDrawer';
import RefactorPatchModal, { RefactorMode, RefactorPatchData } from '@/components/RefactorPatchModal';

const NODE_W = 220;
const NODE_H = 64;
const ROOT_W = 340;
const ROOT_H = 92;
const GAP_X = 64;
const GAP_Y = 104;
const ROOT_GAP_Y = 152;
const LEAF_TOP_GAP = 42;
const LEAF_MULTI_GAP = 84;
const STACK_INDENT = 54;
const STACK_GAP_Y = 22;
const MAX_LEAF_COL_ITEMS = 12;
const SPINE_GUTTER = 36;
const encodeEntityPath = (id: string) => id.split('/').map(encodeURIComponent).join('/');

type Box = {
  id: string;
  w: number;
  h: number;
  count: number;
  isFolder: boolean;
  isLeafGroup?: boolean;
  place: (x: number, y: number, out: Record<string, { x: number; y: number }>, parentBusY?: number) => void;
};

// Packs hierarchical branch subtrees cleanly into balanced horizontal rows with orthogonal bus routing.
const packBranchRow = (
  boxes: Box[],
  parentId?: string,
  gapY = GAP_Y,
  maxRowW = 1380,
  edgeRoutes?: Record<string, EdgeRouteHint>
) => {
  const rows: { items: Box[]; w: number; h: number }[] = [];
  let row = { items: [] as Box[], w: 0, h: 0 };
  boxes.forEach((b) => {
    const nextW = row.items.length ? row.w + GAP_X + b.w : b.w;
    if (row.items.length && nextW > maxRowW) {
      rows.push(row);
      row = { items: [], w: 0, h: 0 };
    }
    row.w = row.items.length ? row.w + GAP_X + b.w : b.w;
    row.h = Math.max(row.h, b.h);
    row.items.push(b);
  });
  if (row.items.length) rows.push(row);

  const hasMultiRows = rows.length > 1;
  const spinePad = hasMultiRows ? SPINE_GUTTER : 0;
  const contentW = rows.reduce((m, r) => Math.max(m, r.w), 0);
  const w = contentW + spinePad;
  const h = rows.reduce((t, r, i) => t + r.h + (i ? gapY : 0), 0);

  const place = (x: number, y: number, out: Record<string, { x: number; y: number }>) => {
    let cy = y;
    const spineX = hasMultiRows ? x + 10 : undefined;
    const parentBusY = y - gapY * (hasMultiRows ? 0.62 : 0.45);
    rows.forEach((r) => {
      let cx = x + spinePad + (contentW - r.w) / 2;
      const rowBusY = cy - gapY * 0.42;
      const busY = hasMultiRows ? rowBusY : parentBusY;
      r.items.forEach((b) => {
        if (b.isLeafGroup) {
          b.place(cx, cy, out, busY);
        } else {
          if (parentId && edgeRoutes) {
            edgeRoutes[`${parentId}->${b.id}`] = {
              mode: 'bus',
              spineX,
              rowBusY: busY,
              parentBusY,
            };
          }
          b.place(cx, cy, out);
        }
        cx += b.w + GAP_X;
      });
      cy += r.h + gapY;
    });
  };
  return { w, h, place };
};

// Stacks direct leaf items inside tidy indented vertical spine columns (├─ cards) so folders
// remain narrow, scannable, and clearly connected without wide horizontal scatter.
const buildLeafColumnsBox = (
  leafIds: string[],
  parentId: string,
  nodeById: Map<string, any>,
  needsBus: boolean,
  edgeRoutes: Record<string, EdgeRouteHint>
): Box => {
  const numCols = Math.max(1, Math.ceil(leafIds.length / MAX_LEAF_COL_ITEMS));
  const perCol = Math.ceil(leafIds.length / numCols);
  const cols: string[][] = [];
  for (let i = 0; i < leafIds.length; i += perCol) {
    cols.push(leafIds.slice(i, i + perCol));
  }
  const colW = STACK_INDENT + NODE_W;
  const colGap = 48;
  const w = cols.length * colW + Math.max(0, cols.length - 1) * colGap;
  const maxItems = cols.reduce((m, c) => Math.max(m, c.length), 0);
  const h = maxItems * NODE_H + Math.max(0, maxItems - 1) * STACK_GAP_Y;

  return {
    id: `__leaves__${parentId}`,
    w,
    h,
    count: leafIds.length,
    isFolder: false,
    isLeafGroup: true,
    place: (x, y, out, parentBusY) => {
      cols.forEach((col, cIdx) => {
        const colX = x + cIdx * (colW + colGap);
        const spineX = colX + 14;
        let cy = y;
        col.forEach((cid) => {
          out[cid] = { x: colX + STACK_INDENT, y: cy };
          edgeRoutes[`${parentId}->${cid}`] =
            needsBus || cols.length > 1 || typeof parentBusY === 'number'
              ? { mode: 'spine', spineX, parentBusY: parentBusY ?? y - LEAF_MULTI_GAP * 0.52 }
              : { mode: 'spine', spineX };
          const n = nodeById.get(cid);
          cy += (n?.data?.isRoot ? ROOT_H : NODE_H) + STACK_GAP_Y;
        });
      });
    },
  };
};

// Lays out only currently visible containment hierarchy using balanced branch rows + vertical
// leaf spines. Calls and imports overlay without distorting the structural grid.
const getLayoutedNodes = (
  nodes: any[],
  edges: any[],
  staticCounts: Record<string, number> = {},
  highlightedRegionId: string | null = null
) => {
  const nodeById = new Map<string, any>();
  nodes.forEach((n) => nodeById.set(n.id, n));

  const children: Record<string, string[]> = {};
  const hasParent = new Set<string>();
  const ids = new Set(nodes.map((n) => n.id));
  edges.forEach((e) => {
    if (e.type !== 'containment' || !ids.has(e.source) || !ids.has(e.target) || hasParent.has(e.target)) return;
    (children[e.source] ||= []).push(e.target);
    hasParent.add(e.target);
  });

  const edgeRoutes: Record<string, EdgeRouteHint> = {};
  const folderRegions: FolderRegion[] = [];
  const visiting = new Set<string>();
  const typeOrder: Record<string, number> = { folder: 0, file: 1, module: 2, class: 3, function: 4 };

  const boxFor = (id: string): Box => {
    visiting.add(id);
    const node = nodeById.get(id);
    const isRoot = Boolean(node?.data?.isRoot);
    const isFolder = node?.data?.type === 'folder';
    const selfW = isRoot ? ROOT_W : NODE_W;
    const selfH = isRoot ? ROOT_H : NODE_H;

    const pushNodeRegion = (rx: number, ry: number, rw: number, rh: number, padX: number, padTop: number, padBottom: number) => {
      const fullPath = String(node?.data?.full_path || node?.data?.name || '');
      const depth = node?.data?.isSyntheticGroup ? 1 : fullPath ? fullPath.split('/').filter(Boolean).length : 1;
      const isExplicitHighlight = highlightedRegionId === id;
      if ((isFolder && depth <= 2) || isExplicitHighlight) {
        folderRegions.push({
          id,
          label: fullPath || node?.data?.name || (isFolder ? 'folder' : 'file'),
          kind: isFolder ? 'folder' : 'file',
          itemCount: staticCounts[id] ?? (children[id]?.length || 0),
          isHighlighted: isExplicitHighlight,
          depth: isExplicitHighlight && (!isFolder || depth > 2) ? 2 : depth,
          x: rx - padX,
          y: ry - padTop,
          w: rw + padX * 2,
          h: rh + padTop + padBottom,
          color: isExplicitHighlight ? '#38bdf8' : depth === 1 ? '#a5b4fc' : '#5eead4',
        });
      }
    };

    const kids = (children[id] || []).filter((k) => !visiting.has(k));
    if (!kids.length) {
      visiting.delete(id);
      return {
        id,
        w: selfW,
        h: selfH,
        count: 1,
        isFolder,
        place: (x, y, out) => {
          out[id] = { x, y };
        },
      };
    }

    const branchIds = kids.filter((k) => (children[k] || []).some((gk) => !visiting.has(gk) && gk !== k));
    const leafIds = kids
      .filter((k) => !branchIds.includes(k))
      .sort((a, b) => {
        const na = nodeById.get(a);
        const nb = nodeById.get(b);
        const oa = typeOrder[na?.data?.type || ''] ?? 9;
        const ob = typeOrder[nb?.data?.type || ''] ?? 9;
        if (oa !== ob) return oa - ob;
        return String(na?.data?.name || a).localeCompare(String(nb?.data?.name || b));
      });

    // Only leaves directly under this parent: ultra-compact indented vertical spine column(s)
    if (!branchIds.length) {
      const multiCol = leafIds.length > MAX_LEAF_COL_ITEMS;
      const topGap = isRoot ? ROOT_GAP_Y : multiCol ? LEAF_MULTI_GAP : LEAF_TOP_GAP;
      const leafBox = buildLeafColumnsBox(leafIds, id, nodeById, isRoot || multiCol, edgeRoutes);
      visiting.delete(id);
      const w = Math.max(selfW, leafBox.w);
      const totalH = selfH + topGap + leafBox.h;
      return {
        id,
        w,
        h: totalH,
        count: 1 + leafBox.count,
        isFolder,
        place: (x, y, out) => {
          const selfX = isRoot || multiCol ? x + (w - selfW) / 2 : x;
          out[id] = { x: selfX, y };
          const childY = y + selfH + topGap;
          const busY = y + selfH + topGap * 0.48;
          const leafX = isRoot || multiCol ? x + (w - leafBox.w) / 2 : x;
          leafBox.place(leafX, childY, out, isRoot || multiCol ? busY : undefined);
          pushNodeRegion(x, y, w, totalH, 20, 22, 20);
        },
      };
    }

    const branchBoxes = branchIds.map(boxFor).sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      const sa = staticCounts[a.id] ?? a.count;
      const sb = staticCounts[b.id] ?? b.count;
      if (sb !== sa) return sb - sa;
      return a.id.localeCompare(b.id);
    });
    if (leafIds.length > 0) {
      const leafBox = buildLeafColumnsBox(leafIds, id, nodeById, true, edgeRoutes);
      branchBoxes.unshift(leafBox);
    }

    const totalCount = 1 + branchBoxes.reduce((acc, cb) => acc + cb.count, 0);
    const gapY = isRoot ? ROOT_GAP_Y : GAP_Y;
    const maxRowW = isRoot ? 4800 : 3200;
    const block = packBranchRow(branchBoxes, id, gapY, maxRowW, edgeRoutes);
    visiting.delete(id);
    const w = Math.max(selfW, block.w);
    const totalH = selfH + gapY + block.h;

    return {
      id,
      w,
      h: totalH,
      count: totalCount,
      isFolder,
      place: (x, y, out) => {
        out[id] = { x: x + (w - selfW) / 2, y };
        block.place(x + (w - block.w) / 2, y + selfH + gapY, out);
        pushNodeRegion(x, y, w, totalH, 22, 26, 22);
      },
    };
  };

  const roots = nodes
    .filter((n) => !hasParent.has(n.id))
    .map((n) => boxFor(n.id))
    .sort((a, b) => {
      if (a.id === 'project-root') return -1;
      if (b.id === 'project-root') return 1;
      const sa = staticCounts[a.id] ?? a.count;
      const sb = staticCounts[b.id] ?? b.count;
      if (sa !== sb) return sa - sb;
      return a.id.localeCompare(b.id);
    });
  const positions: Record<string, { x: number; y: number }> = {};
  packBranchRow(roots, undefined, GAP_Y, 5200).place(0, 0, positions);

  folderRegions.sort((a, b) => a.depth - b.depth);

  const layoutedNodes = nodes.map((n) => ({
    ...n,
    width: n.data?.isRoot ? ROOT_W : NODE_W,
    height: n.data?.isRoot ? ROOT_H : NODE_H,
    position: positions[n.id] || { x: 0, y: 0 },
  }));
  return { layoutedNodes, folderRegions, edgeRoutes };
};

const EDGE_COLORS: Record<string, string> = { call: '#5ad2ff', dependency: '#fde047', containment: '#8b93ff' };

type HierarchyMeta = {
  parentOf: Record<string, string>;
  childrenOf: Record<string, string[]>;
  hasExpandable: (id: string) => boolean;
  descendantCountOf: Record<string, number>;
};

function buildHierarchyMeta(rawNodes: CanvasNode[], rawEdges: any[]): HierarchyMeta {
  const byId = new Map<string, CanvasNode>();
  rawNodes.forEach((n) => byId.set(n.id, n));
  const parentOf: Record<string, string> = {};
  const childrenOf: Record<string, string[]> = {};
  rawEdges.forEach((e) => {
    if (e.type !== 'containment' || !byId.has(e.source) || !byId.has(e.target) || parentOf[e.target]) return;
    parentOf[e.target] = e.source;
    (childrenOf[e.source] ||= []).push(e.target);
  });

  const descendantCountOf: Record<string, number> = {};
  const countMemo = (id: string, stack = new Set<string>()): number => {
    if (typeof descendantCountOf[id] === 'number') return descendantCountOf[id];
    if (stack.has(id)) return 0;
    stack.add(id);
    let total = 0;
    for (const cid of childrenOf[id] || []) {
      const child = byId.get(cid);
      const isEmptyModuleWrapper =
        child?.data?.type === 'module' && (childrenOf[cid] || []).length === 0;
      if (!isEmptyModuleWrapper) {
        total += 1 + countMemo(cid, stack);
      }
    }
    stack.delete(id);
    descendantCountOf[id] = total;
    return total;
  };
  rawNodes.forEach((n) => countMemo(n.id));

  const hasExpandable = (id: string) => (descendantCountOf[id] || 0) > 0;
  return { parentOf, childrenOf, hasExpandable, descendantCountOf };
}

function computeCollapsedForLevel(
  level: 'folders' | 'files' | 'all',
  rawNodes: CanvasNode[],
  meta: HierarchyMeta
): Set<string> {
  const next = new Set<string>();
  if (level === 'all') return next;
  for (const n of rawNodes) {
    if (n.id === 'project-root' || !meta.hasExpandable(n.id)) continue;
    if (level === 'files') {
      if (n.data?.type === 'file') next.add(n.id);
    } else if (level === 'folders') {
      const isRootFiles = n.id === 'folder-__root_files__';
      const parentId = meta.parentOf[n.id];
      const isDeepFolder = n.data?.type === 'folder' && parentId && parentId !== 'project-root';
      if (n.data?.type === 'file' || isRootFiles || isDeepFolder) {
        next.add(n.id);
      }
    }
  }
  return next;
}

type PosHistoryEntry = {
  nodeId: string;
  prevPos: { x: number; y: number } | undefined;
  nextPos: { x: number; y: number };
};

export default function ArchitectureMapView({
  projectId,
  shareToken,
}: {
  projectId?: string;
  shareToken?: string;
}) {
  const router = useRouter();
  const isPublicView = Boolean(shareToken);
  const effectiveId = projectId || `share-${shareToken || 'demo'}`;
  const [projectMeta, setProjectMeta] = useState<{
    id: string;
    name: string;
    is_public?: boolean;
    share_token?: string | null;
    is_demo?: boolean;
  } | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [rawNodes, setRawNodes] = useState<CanvasNode[]>([]);
  const [allEdges, setAllEdges] = useState<any[]>([]);
  const [viewLevel, setViewLevel] = useState<'folders' | 'files' | 'all'>('files');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [dragState, setDragState] = useState<{
    manual: Record<string, { x: number; y: number }>;
    undo: PosHistoryEntry[];
    redo: PosHistoryEntry[];
  }>({ manual: {}, undo: [], redo: [] });
  const clearDragState = useCallback(() => {
    setDragState({ manual: {}, undo: [], redo: [] });
  }, []);
  const [fitViewNonce, setFitViewNonce] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingStage, setLoadingStage] = useState('Downloading graph...');
  const [showLayers, setShowLayers] = useState({ containment: true, call: false, dependency: false });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ nodeId: string; nonce: number } | null>(null);
  const [expandRequest, setExpandRequest] = useState<{ nodeId: string; nonce: number } | null>(null);
  const [aiPromptRequest, setAiPromptRequest] = useState<{ text: string; nonce: number } | null>(null);
  const [lastExpandedNodeId, setLastExpandedNodeId] = useState<string | null>(null);
  const [searchItems, setSearchItems] = useState<SearchItem[]>([]);
  const [entityDetails, setEntityDetails] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'logic'>('overview');
  const [showHealth, setShowHealth] = useState(false);
  const [showFlowDrawer, setShowFlowDrawer] = useState(false);
  const [flowEndpoints, setFlowEndpoints] = useState<FlowEndpointItem[]>([]);
  const [flowSuggestions, setFlowSuggestions] = useState<FlowSuggestedEntry[]>([]);
  const [flowsLoaded, setFlowsLoaded] = useState(false);
  const [loadingFlows, setLoadingFlows] = useState(false);
  const [tracingFlow, setTracingFlow] = useState(false);
  const [activeFlowTrace, setActiveFlowTrace] = useState<FlowTraceData | null>(null);
  const [showTourCard, setShowTourCard] = useState(false);
  const [loadingTour, setLoadingTour] = useState(false);
  const [tourData, setTourData] = useState<OnboardingTourData | null>(null);
  const [tourStepIndex, setTourStepIndex] = useState(0);
  const [showSecurityDrawer, setShowSecurityDrawer] = useState(false);
  const [loadingSecurity, setLoadingSecurity] = useState(false);
  const [securityAudit, setSecurityAudit] = useState<SecurityAuditData | null>(null);
  const [showHotspotsDrawer, setShowHotspotsDrawer] = useState(false);
  const [loadingHotspots, setLoadingHotspots] = useState(false);
  const [hotspotsData, setHotspotsData] = useState<ChurnHotspotsData | null>(null);
  const [showRulesDrawer, setShowRulesDrawer] = useState(false);
  const [loadingRules, setLoadingRules] = useState(false);
  const [savingRules, setSavingRules] = useState(false);
  const [rulesData, setRulesData] = useState<BoundaryRulesData | null>(null);
  const [patchModalOpen, setPatchModalOpen] = useState(false);
  const [loadingPatch, setLoadingPatch] = useState(false);
  const [patchError, setPatchError] = useState<string | null>(null);
  const [patchData, setPatchData] = useState<RefactorPatchData | null>(null);
  const [patchTargetId, setPatchTargetId] = useState<string | null>(null);
  const [localRepoRoot, setLocalRepoRoot] = useState('');
  const [showEntityVsCodeInput, setShowEntityVsCodeInput] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setLocalRepoRoot(localStorage.getItem(`codemap_local_root_${effectiveId}`) || '');
  }, [effectiveId]);

  const handleChangeLocalRepoRoot = useCallback(
    (value: string) => {
      setLocalRepoRoot(value);
      if (typeof window !== 'undefined') {
        localStorage.setItem(`codemap_local_root_${effectiveId}`, value);
      }
    },
    [effectiveId]
  );
  const [impactReport, setImpactReport] = useState<ImpactReportData | null>(null);
  const [simulatingImpact, setSimulatingImpact] = useState(false);
  const [removedRootIds, setRemovedRootIds] = useState<string[]>([]);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deleteImpactData, setDeleteImpactData] = useState<ImpactReportData | null>(null);
  const [loadingDeleteImpact, setLoadingDeleteImpact] = useState(false);
  const [showRemovedDrawer, setShowRemovedDrawer] = useState(false);
  const [typeFilter, setTypeFilter] = useState<'all' | 'file' | 'class' | 'function'>('all');
  const focusCounterRef = useRef(0);
  const activeEntityNodeRef = useRef<string | null>(null);
  const collapsedRef = useRef(collapsedIds);
  collapsedRef.current = collapsedIds;

  useEffect(() => {
    const fetchGraph = async () => {
      const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
      if (!isPublicView && !token) return router.push('/login');
      
      try {
        const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
        const graphUrl = shareToken
          ? `${apiBase}/api/public/share/${shareToken}/graph`
          : `${apiBase}/api/projects/${projectId}/graph`;
        const infoUrl = shareToken
          ? `${apiBase}/api/public/share/${shareToken}`
          : `${apiBase}/api/projects/${projectId}`;
        const reqInit: RequestInit = shareToken
          ? { cache: 'no-store' }
          : { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' };

        const [res, projRes] = await Promise.all([
          fetch(graphUrl, reqInit),
          fetch(infoUrl, reqInit),
        ]);

        if (!res.ok) {
          if (isPublicView) {
            setShareError('This shared architecture map link is unavailable or was revoked.');
          } else if (res.status === 401) {
            router.push('/login');
          }
          return;
        }

        if (res.ok) {
          const data = await res.json();
          const projData = projRes.ok ? await projRes.json() : null;
          if (projData) setProjectMeta(projData);
          const projectTitle = projData?.name || 'Repository Root';

          setLoadingStage(`Building layout for ${data.nodes.length} nodes...`);
          await new Promise((r) => setTimeout(r, 30));

          let styledNodes: any[] = data.nodes.map((n: any) => {
            const rawLabel = typeof n.data?.label === 'string' ? n.data.label : '';
            const colonIdx = rawLabel.indexOf(':');
            const parsedType = colonIdx >= 0 ? rawLabel.slice(0, colonIdx).trim() : 'node';
            const parsedName = colonIdx >= 0 ? rawLabel.slice(colonIdx + 1).trim() : rawLabel;
            return {
              ...n,
              type: 'custom',
              data: {
                ...n.data,
                type: n.data?.type || parsedType,
                name: n.data?.name || parsedName,
              },
            };
          });

          let rawEdges: any[] = [...data.edges];

          // Flatten redundant 1:1 file -> module wrappers so clicking +N on a file pops
          // its actual classes & functions right beneath that file card.
          if (styledNodes.length > 0) {
            const nodeMapTmp = new Map(styledNodes.map((n) => [n.id, n]));
            const fileChildMap = new Map<string, string[]>();
            for (const e of rawEdges) {
              if (e.type !== 'containment') continue;
              if (nodeMapTmp.get(e.source)?.data?.type === 'file') {
                const arr = fileChildMap.get(e.source) || [];
                arr.push(e.target);
                fileChildMap.set(e.source, arr);
              }
            }
            const moduleToFile = new Map<string, string>();
            fileChildMap.forEach((children, fileId) => {
              if (children.length === 1) {
                const only = nodeMapTmp.get(children[0]);
                if (only?.data?.type === 'module') {
                  moduleToFile.set(only.id, fileId);
                }
              }
            });
            if (moduleToFile.size > 0) {
              styledNodes = styledNodes.filter((n) => !moduleToFile.has(n.id));
              rawEdges = rawEdges
                .filter((e) => !(e.type === 'containment' && moduleToFile.has(e.target)))
                .map((e) => {
                  const s = moduleToFile.get(e.source) || e.source;
                  const t = moduleToFile.get(e.target) || e.target;
                  if (s === e.source && t === e.target) return e;
                  return { ...e, source: s, target: t };
                })
                .filter((e) => e.source !== e.target);
            }
          }
          if (styledNodes.length > 0) {
            const targetSet = new Set(
              rawEdges.filter((e) => e.type === 'containment').map((e) => e.target)
            );
            const topRoots = styledNodes.filter((n) => !targetSet.has(n.id));
            const topRootFiles = topRoots.filter((n) => n.data.type === 'file');
            const topRootOther = topRoots.filter((n) => n.data.type !== 'file');
            const filesCount = styledNodes.filter((n) => n.data.type === 'file').length;
            const entitiesCount = styledNodes.filter(
              (n) => n.data.type !== 'file' && n.data.type !== 'folder'
            ).length;
            const foldersCount = styledNodes.filter((n) => n.data.type === 'folder').length;

            styledNodes.unshift({
              id: 'project-root',
              type: 'root',
              data: {
                type: 'root',
                name: projectTitle,
                isRoot: true,
                filesCount,
                entitiesCount,
                foldersCount,
                full_path: '/',
              },
            });

            if (topRootFiles.length >= 3) {
              const rootFilesId = 'folder-__root_files__';
              styledNodes.push({
                id: rootFilesId,
                type: 'custom',
                data: {
                  type: 'folder',
                  name: 'Root files',
                  full_path: 'Root files',
                  isSyntheticGroup: true,
                },
              });
              rawEdges.push({
                id: `edge-contain-project-root-${rootFilesId}`,
                source: 'project-root',
                target: rootFilesId,
                type: 'containment',
              });
              topRootFiles.forEach((f) => {
                rawEdges.push({
                  id: `edge-contain-${rootFilesId}-${f.id}`,
                  source: rootFilesId,
                  target: f.id,
                  type: 'containment',
                });
              });
              topRootOther.forEach((rootItem) => {
                rawEdges.push({
                  id: `edge-contain-project-root-${rootItem.id}`,
                  source: 'project-root',
                  target: rootItem.id,
                  type: 'containment',
                });
              });
            } else {
              topRoots.forEach((rootItem) => {
                rawEdges.push({
                  id: `edge-contain-project-root-${rootItem.id}`,
                  source: 'project-root',
                  target: rootItem.id,
                  type: 'containment',
                });
              });
            }
          }

          const meta = buildHierarchyMeta(styledNodes, rawEdges);
          const initialCollapsed = computeCollapsedForLevel('files', styledNodes, meta);
          setRawNodes(styledNodes);
          setAllEdges(rawEdges);
          setCollapsedIds(initialCollapsed);
          clearDragState();
          setSearchItems(styledNodes.map((n: any) => ({ id: n.id, name: n.data.name, type: n.data.type })));
        }
      } catch (err) {
        console.error(err);
        if (isPublicView) setShareError('Failed to load shared architecture map.');
      } finally {
        setLoading(false);
      }
    };
    fetchGraph();
  }, [projectId, shareToken, isPublicView, router]);

  const hierarchyMeta = useMemo(() => buildHierarchyMeta(rawNodes, allEdges), [rawNodes, allEdges]);

  const removedStorageKey = `codemap_removed_nodes_${effectiveId}`;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(removedStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setRemovedRootIds(parsed.filter((v): v is string => typeof v === 'string'));
        }
      }
    } catch {
      /* ignore malformed localStorage */
    }
  }, [removedStorageKey]);

  useEffect(() => {
    if (!rawNodes.length) return;
    const validIds = new Set(rawNodes.map((n) => n.id));
    setRemovedRootIds((prev) => {
      const filtered = prev.filter((id) => validIds.has(id) && id !== 'project-root');
      if (filtered.length !== prev.length) {
        try {
          localStorage.setItem(removedStorageKey, JSON.stringify(filtered));
        } catch {
          /* ignore */
        }
        return filtered;
      }
      return prev;
    });
  }, [rawNodes, removedStorageKey]);

  const { hiddenByDeletionSet, brokenDepsByNodeId } = useMemo(() => {
    const hidden = new Set<string>();
    const queue = [...removedRootIds];
    for (const id of queue) {
      if (id !== 'project-root') hidden.add(id);
    }
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const ch of hierarchyMeta.childrenOf[cur] || []) {
        if (!hidden.has(ch)) {
          hidden.add(ch);
          queue.push(ch);
        }
      }
    }

    const broken: Record<string, { id: string; name: string; type: string; relation: string }[]> = {};
    if (hidden.size > 0) {
      const nodeMap = new Map(rawNodes.map((n) => [n.id, n]));
      for (const e of allEdges) {
        if (e.type !== 'call' && e.type !== 'dependency') continue;
        if (hidden.has(e.source) || !hidden.has(e.target)) continue;
        const tgtNode = nodeMap.get(e.target);
        const targetInfo = {
          id: e.target,
          name: String(tgtNode?.data?.name || e.target),
          type: String(tgtNode?.data?.type || 'entity'),
          relation: e.type === 'dependency' ? 'imports' : 'calls',
        };
        let cur: string | undefined = e.source;
        const guard = new Set<string>();
        while (cur && !guard.has(cur)) {
          guard.add(cur);
          if (!hidden.has(cur) && cur !== 'project-root') {
            const list = broken[cur] || [];
            if (!list.some((x) => x.id === targetInfo.id)) {
              list.push(targetInfo);
              broken[cur] = list;
            }
          }
          cur = hierarchyMeta.parentOf[cur];
        }
      }
    }
    return { hiddenByDeletionSet: hidden, brokenDepsByNodeId: broken };
  }, [removedRootIds, hierarchyMeta, rawNodes, allEdges]);

  const activeSearchItems = useMemo(
    () => searchItems.filter((item) => !hiddenByDeletionSet.has(item.id)),
    [searchItems, hiddenByDeletionSet]
  );

  const visibleGraph = useMemo(() => {
    const liveNodes = hiddenByDeletionSet.size
      ? rawNodes.filter((n) => !hiddenByDeletionSet.has(n.id))
      : rawNodes;
    if (!liveNodes.length) {
      return {
        layoutedNodes: [] as CanvasNode[],
        folderRegions: [] as FolderRegion[],
        edgeRoutes: {} as Record<string, EdgeRouteHint>,
        visibleIds: new Set<string>(),
        typeMatchCount: 0,
      };
    }

    let visibleRawNodes: CanvasNode[];
    let typeMatchCount = 0;

    if (typeFilter === 'class' || typeFilter === 'function') {
      const kept = new Set<string>(['project-root']);
      for (const n of liveNodes) {
        if (n.data?.type === typeFilter) {
          typeMatchCount += 1;
          let cur: string | undefined = n.id;
          const guard = new Set<string>();
          while (cur && !guard.has(cur)) {
            guard.add(cur);
            if (!hiddenByDeletionSet.has(cur)) kept.add(cur);
            cur = hierarchyMeta.parentOf[cur];
          }
        }
      }
      visibleRawNodes = liveNodes.filter((n) => kept.has(n.id));
    } else if (typeFilter === 'file') {
      const kept = new Set<string>(['project-root']);
      for (const n of liveNodes) {
        if (n.data?.type === 'file') {
          typeMatchCount += 1;
          let cur: string | undefined = n.id;
          const guard = new Set<string>();
          while (cur && !guard.has(cur)) {
            guard.add(cur);
            if (!hiddenByDeletionSet.has(cur)) kept.add(cur);
            cur = hierarchyMeta.parentOf[cur];
          }
        }
      }
      visibleRawNodes = liveNodes.filter((n) => kept.has(n.id));
    } else {
      visibleRawNodes = liveNodes.filter((n) => {
        let cur = hierarchyMeta.parentOf[n.id];
        const guard = new Set<string>();
        while (cur && !guard.has(cur)) {
          guard.add(cur);
          if (collapsedIds.has(cur) && hierarchyMeta.hasExpandable(cur)) {
            return false;
          }
          cur = hierarchyMeta.parentOf[cur];
        }
        return true;
      });
      typeMatchCount = visibleRawNodes.length;
    }

    const visibleIds = new Set(visibleRawNodes.map((n) => n.id));
    const visibleContainment = allEdges.filter(
      (e) => e.type === 'containment' && visibleIds.has(e.source) && visibleIds.has(e.target)
    );
    const layout = getLayoutedNodes(
      visibleRawNodes,
      visibleContainment,
      hierarchyMeta.descendantCountOf,
      lastExpandedNodeId
    );
    const annotatedNodes = layout.layoutedNodes.map((n) => ({
      ...n,
      data: {
        ...n.data,
        hasChildren:
          typeFilter === 'all' &&
          (hierarchyMeta.childrenOf[n.id] || []).some((ch) => !hiddenByDeletionSet.has(ch)),
        isCollapsed: typeFilter === 'all' && collapsedIds.has(n.id),
        hiddenCount: (hierarchyMeta.childrenOf[n.id] || []).filter((ch) => !hiddenByDeletionSet.has(ch)).length,
      },
    }));
    return {
      layoutedNodes: annotatedNodes,
      folderRegions: layout.folderRegions,
      edgeRoutes: layout.edgeRoutes,
      visibleIds,
      typeMatchCount,
    };
  }, [rawNodes, allEdges, collapsedIds, hierarchyMeta, lastExpandedNodeId, typeFilter, hiddenByDeletionSet]);

  // Compute aggregated coupling (Ca/Ce), instability, normalized centrality (0..100),
  // and clear traffic-light Health grades for EVERY node (Folders, Files, Classes, Functions).
  const healthByNodeId = useMemo(() => {
    type HealthMetric = {
      ca: number;
      ce: number;
      instability: number;
      normPR: number;
      healthGrade: 'healthy' | 'hotspot' | 'critical' | 'isolated';
      healthBadge: string;
    };
    const out: Record<string, HealthMetric> = {};
    if (!rawNodes.length) return out;

    const ancCache = new Map<string, string[]>();
    const getAncestors = (id: string): string[] => {
      const hit = ancCache.get(id);
      if (hit) return hit;
      const chain: string[] = [];
      let cur: string | undefined = id;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        if (cur !== 'project-root') chain.push(cur);
        cur = hierarchyMeta.parentOf[cur];
      }
      ancCache.set(id, chain);
      return chain;
    };

    const caMap = new Map<string, number>();
    const ceMap = new Map<string, number>();
    for (const e of allEdges) {
      if (e.type !== 'call' && e.type !== 'dependency') continue;
      const srcChain = getAncestors(e.source);
      const tgtChain = getAncestors(e.target);
      if (!srcChain.length || !tgtChain.length) continue;
      const srcSet = new Set(srcChain);
      const tgtSet = new Set(tgtChain);
      for (const id of tgtChain) {
        if (!srcSet.has(id)) caMap.set(id, (caMap.get(id) || 0) + 1);
      }
      for (const id of srcChain) {
        if (!tgtSet.has(id)) ceMap.set(id, (ceMap.get(id) || 0) + 1);
      }
    }

    // Roll up max entity PageRank + afferent pressure so folders/files also get normalized centrality
    const rawScore = new Map<string, number>();
    for (const n of rawNodes) {
      if (n.id === 'project-root') continue;
      const basePr = typeof n.data?.pagerank === 'number' ? n.data.pagerank : 0;
      const ca = caMap.get(n.id) ?? (typeof n.data?.ca === 'number' ? n.data.ca : 0);
      const score = basePr * 1000 + ca * 0.85;
      for (const anc of getAncestors(n.id)) {
        rawScore.set(anc, Math.max(rawScore.get(anc) || 0, score));
      }
    }
    let peakScore = 0;
    rawScore.forEach((v) => {
      if (v > peakScore) peakScore = v;
    });

    for (const n of rawNodes) {
      if (n.id === 'project-root') continue;
      const ca = caMap.get(n.id) ?? (typeof n.data?.ca === 'number' ? n.data.ca : 0);
      const ce = ceMap.get(n.id) ?? (typeof n.data?.ce === 'number' ? n.data.ce : 0);
      const total = ca + ce;
      const instability = total > 0 ? Number((ce / total).toFixed(2)) : 0;
      const normPR = peakScore > 0 ? Math.min(100, Math.round(((rawScore.get(n.id) || 0) / peakScore) * 100)) : 0;

      let healthGrade: HealthMetric['healthGrade'] = 'healthy';
      let healthBadge = 'HEALTHY';
      if (total === 0) {
        healthGrade = 'isolated';
        healthBadge = 'STATIC';
      } else if ((instability >= 0.72 && ce >= 3) || (ca >= 6 && ce >= 6) || (normPR >= 75 && instability >= 0.6)) {
        healthGrade = 'critical';
        healthBadge = ca >= 6 && ce >= 6 && instability < 0.72 ? `COUPLED ${ca}·${ce}` : `RISK ${Math.round(instability * 100)}%`;
      } else if (ca >= 4 || normPR >= 45) {
        healthGrade = 'hotspot';
        healthBadge = ca >= 4 ? `HUB · ${ca}in` : `PR ${normPR}`;
      } else {
        healthGrade = 'healthy';
        healthBadge = 'HEALTHY';
      }

      out[n.id] = { ca, ce, instability, normPR, healthGrade, healthBadge };
    }
    return out;
  }, [rawNodes, allEdges, hierarchyMeta]);

  const renderedNodes = useMemo(() => {
    const depths = impactReport?.depths as Record<string, number> | undefined;
    const flowDepths = activeFlowTrace?.depths as Record<string, number> | undefined;
    const nodeSecMap = showSecurityDrawer ? securityAudit?.node_security : undefined;
    const hasSecFindings = Boolean(showSecurityDrawer && securityAudit && securityAudit.findings.length > 0);
    const nodeChurnMap = showHotspotsDrawer ? hotspotsData?.node_churn : undefined;
    const hasHotspotFocus = Boolean(showHotspotsDrawer && hotspotsData && hotspotsData.hotspots.length > 0);
    const nodeRuleMap = showRulesDrawer ? rulesData?.node_violations : undefined;
    const hasRuleViolations = Boolean(showRulesDrawer && rulesData && rulesData.violations.length > 0);
    return visibleGraph.layoutedNodes.map((n) => {
      const depth = depths ? depths[n.id] : undefined;
      const flowStep = flowDepths ? flowDepths[n.id] : undefined;
      const secInfo = nodeSecMap ? nodeSecMap[n.id] : undefined;
      const churnInfo = nodeChurnMap ? nodeChurnMap[n.id] : undefined;
      const ruleInfo = nodeRuleMap ? nodeRuleMap[n.id] : undefined;
      const isTarget = impactReport && n.id === impactReport.target_id;
      const matchesType = typeFilter === 'all' || n.data?.type === typeFilter;
      const basePos = dragState.manual[n.id] || n.position;
      const hm = healthByNodeId[n.id];
      return {
        ...n,
        position: { x: basePos.x, y: basePos.y },
        data: {
          ...n.data,
          ca: hm ? hm.ca : n.data?.ca,
          ce: hm ? hm.ce : n.data?.ce,
          instability: hm ? hm.instability : n.data?.instability,
          pagerank: hm ? hm.normPR / 100 : n.data?.pagerank,
          healthGrade: hm?.healthGrade,
          healthBadge: hm?.healthBadge,
          showHealth,
          impactDepth: typeof depth === 'number' ? depth : null,
          flowStep: typeof flowStep === 'number' ? flowStep : null,
          securitySeverity: secInfo ? secInfo.severity : null,
          securityCount: secInfo ? secInfo.count : null,
          churnCount: churnInfo ? churnInfo.commits : null,
          isBugMagnet: Boolean(churnInfo?.is_bug_magnet),
          ruleViolationSeverity: ruleInfo ? ruleInfo.severity : null,
          ruleViolationCount: ruleInfo ? ruleInfo.count : null,
          brokenByDeletion: Boolean(brokenDepsByNodeId[n.id]?.length),
          contextMuted: typeFilter !== 'all' && !matchesType,
          dimmed: Boolean(
            (impactReport && !isTarget && typeof depth !== 'number') ||
              (activeFlowTrace && typeof flowStep !== 'number') ||
              (hasSecFindings && !secInfo && !n.data?.isRoot) ||
              (hasHotspotFocus && !churnInfo && !n.data?.isRoot) ||
              (hasRuleViolations && !ruleInfo && !n.data?.isRoot)
          ),
        },
      };
    });
  }, [visibleGraph.layoutedNodes, dragState.manual, healthByNodeId, showHealth, impactReport, activeFlowTrace, showSecurityDrawer, securityAudit, showHotspotsDrawer, hotspotsData, showRulesDrawer, rulesData, typeFilter, brokenDepsByNodeId]);

  const healthCounts = useMemo(() => {
    const counts = { critical: 0, hotspot: 0, healthy: 0, isolated: 0 };
    if (!showHealth) return counts;
    for (const n of renderedNodes) {
      if (n.data?.isRoot) continue;
      const g = n.data?.healthGrade;
      if (g === 'critical') counts.critical += 1;
      else if (g === 'hotspot') counts.hotspot += 1;
      else if (g === 'healthy') counts.healthy += 1;
      else counts.isolated += 1;
    }
    return counts;
  }, [renderedNodes, showHealth]);

  // Structure edges render for visible containment nodes; Calls & Imports automatically remap
  // collapsed internal functions onto their nearest visible File or Folder card (deduplicated).
  const edges: CanvasEdge[] = useMemo(() => {
    const depths = impactReport?.depths as Record<string, number> | undefined;
    const { visibleIds, edgeRoutes } = visibleGraph;
    const visibleAncestor = (id: string): string | null => {
      if (hiddenByDeletionSet.has(id)) return null;
      let cur: string | undefined = id;
      const guard = new Set<string>();
      while (cur && !guard.has(cur)) {
        if (hiddenByDeletionSet.has(cur)) return null;
        if (visibleIds.has(cur)) return cur;
        guard.add(cur);
        cur = hierarchyMeta.parentOf[cur];
      }
      return null;
    };

    const flowEdgePairs = new Set<string>();
    const flowEdgeList: { source: string; target: string; type: string }[] = [];
    if (activeFlowTrace?.edges) {
      for (const fe of activeFlowTrace.edges) {
        const s = visibleAncestor(fe.source);
        const t = visibleAncestor(fe.target);
        if (!s || !t || s === t) continue;
        const pk = `${s}->${t}`;
        if (!flowEdgePairs.has(pk)) {
          flowEdgePairs.add(pk);
          flowEdgeList.push({ source: s, target: t, type: fe.edge_type || 'call' });
        }
      }
    }

    const ruleViolationPairs = new Set<string>();
    const ruleViolationList: { source: string; target: string; type: string }[] = [];
    if (showRulesDrawer && rulesData?.violated_node_pairs) {
      for (const vp of rulesData.violated_node_pairs) {
        const s = visibleAncestor(vp.source);
        const t = visibleAncestor(vp.target);
        if (!s || !t || s === t) continue;
        const pk = `${s}->${t}`;
        if (!ruleViolationPairs.has(pk)) {
          ruleViolationPairs.add(pk);
          ruleViolationList.push({ source: s, target: t, type: 'dependency' });
        }
      }
    }

    const grouped = new Map<
      string,
      { id: string; source: string; target: string; type: string; isImpact: boolean; isFlow: boolean; isRuleViolation: boolean; touchesSelected: boolean; touchesImpact: boolean; weight: number }
    >();

    for (const e of allEdges) {
      const isContainment = e.type === 'containment';
      if (isContainment) {
        if (!visibleIds.has(e.source) || !visibleIds.has(e.target)) continue;
      }

      const src = isContainment ? e.source : visibleAncestor(e.source);
      const tgt = isContainment ? e.target : visibleAncestor(e.target);
      if (!src || !tgt || src === tgt) continue;

      const rawImpact = Boolean(
        depths &&
          (e.source === impactReport?.target_id || typeof depths[e.source] === 'number') &&
          (e.target === impactReport?.target_id || typeof depths[e.target] === 'number') &&
          !isContainment
      );
      const isFlow = !isContainment && flowEdgePairs.has(`${src}->${tgt}`);
      const isRuleViolation = !isContainment && ruleViolationPairs.has(`${src}->${tgt}`);
      const touchesImpact = Boolean(
        depths &&
          ((src === impactReport?.target_id || typeof depths[src] === 'number') &&
            (tgt === impactReport?.target_id || typeof depths[tgt] === 'number'))
      );
      const touchesSelected = Boolean(selectedNodeId && (src === selectedNodeId || tgt === selectedNodeId));
      const key = isContainment ? `c|${e.id}` : `${e.type}|${src}|${tgt}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.weight += 1;
        existing.isImpact = existing.isImpact || rawImpact;
        existing.isFlow = existing.isFlow || isFlow;
        existing.isRuleViolation = existing.isRuleViolation || isRuleViolation;
        existing.touchesSelected = existing.touchesSelected || touchesSelected;
        existing.touchesImpact = existing.touchesImpact || touchesImpact;
      } else {
        grouped.set(key, {
          id: isContainment ? e.id : `remapped-${e.type}-${src}-${tgt}`,
          source: src,
          target: tgt,
          type: e.type,
          isImpact: rawImpact,
          isFlow,
          isRuleViolation,
          touchesSelected,
          touchesImpact,
          weight: 1,
        });
      }
    }

    // Ensure synthesized trace edges still render even if filtered or synthetic
    flowEdgeList.forEach((fe) => {
      const hasExisting = Array.from(grouped.values()).some(
        (g) => g.source === fe.source && g.target === fe.target && g.type !== 'containment'
      );
      if (!hasExisting) {
        const key = `${fe.type}|${fe.source}|${fe.target}`;
        grouped.set(key, {
          id: `flow-${fe.source}-${fe.target}`,
          source: fe.source,
          target: fe.target,
          type: fe.type === 'dependency' ? 'dependency' : 'call',
          isImpact: false,
          isFlow: true,
          isRuleViolation: false,
          touchesSelected: false,
          touchesImpact: false,
          weight: 1,
        });
      }
    });

    ruleViolationList.forEach((rv) => {
      const hasExisting = Array.from(grouped.values()).some(
        (g) => g.source === rv.source && g.target === rv.target && g.type !== 'containment'
      );
      if (!hasExisting) {
        const key = `dependency|${rv.source}|${rv.target}`;
        grouped.set(key, {
          id: `rule-${rv.source}-${rv.target}`,
          source: rv.source,
          target: rv.target,
          type: 'dependency',
          isImpact: false,
          isFlow: false,
          isRuleViolation: true,
          touchesSelected: false,
          touchesImpact: false,
          weight: 1,
        });
      }
    });

    const hasOverlayLayer = showLayers.call || showLayers.dependency;
    const result: CanvasEdge[] = [];
    grouped.forEach((g) => {
      if (!g.touchesSelected && !g.touchesImpact && !g.isFlow && !g.isRuleViolation && !(showLayers as any)[g.type]) return;
      const isStructure = g.type === 'containment';
      const color = g.isImpact
        ? '#fb7185'
        : g.isRuleViolation
          ? '#ef4444'
          : g.isFlow
            ? '#22d3ee'
            : EDGE_COLORS[g.type] || EDGE_COLORS.containment;
      const highlighted = g.isImpact || g.isRuleViolation || g.isFlow || g.touchesSelected;
      const base = isStructure
        ? hasOverlayLayer
          ? 1.45
          : 1.85
        : highlighted
          ? Math.min(3.8, 2.5 + Math.log2(Math.max(1, g.weight)) * 0.4)
          : 1.25;
      result.push({
        id: g.id,
        source: g.source,
        target: g.target,
        type: g.type,
        color,
        strokeWidth: highlighted ? Math.max(g.isFlow || g.isRuleViolation ? 3.2 : 2.9, base + 1.4) : base,
        opacity: highlighted
          ? 1
          : selectedNodeId || impactReport || activeFlowTrace || (showRulesDrawer && ruleViolationList.length > 0)
            ? isStructure
              ? 0.2
              : 0.12
            : isStructure
              ? hasOverlayLayer
                ? 0.4
                : 0.68
              : 0.28,
        dashed: g.type === 'dependency' || g.isRuleViolation,
        highlighted,
        arrow: !isStructure,
        route: isStructure ? edgeRoutes[`${g.source}->${g.target}`] : undefined,
      });
    });
    return result;
  }, [allEdges, showLayers, selectedNodeId, impactReport, activeFlowTrace, showRulesDrawer, rulesData, visibleGraph, hierarchyMeta, hiddenByDeletionSet]);

  const handleNodeClick = useCallback(async (nodeId: string) => {
    activeEntityNodeRef.current = nodeId;
    setSelectedNodeId(nodeId);
    setEntityDetails(null);
    setActiveTab('overview');
    if (impactReport && impactReport.target_id !== nodeId && typeof impactReport.depths?.[nodeId] !== 'number') {
      setImpactReport(null);
    }

    const targetNode = rawNodes.find((n) => n.id === nodeId);
    const childIds = new Set(hierarchyMeta.childrenOf[nodeId] || []);
    const localChildren = rawNodes
      .filter((n) => childIds.has(n.id))
      .map((n) => ({ id: n.id, name: n.data.name, type: n.data.type }));

    const collectSubtree = (rootId: string): Set<string> => {
      const ids = new Set<string>([rootId]);
      const queue = [rootId];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const ch of hierarchyMeta.childrenOf[cur] || []) {
          if (!ids.has(ch)) {
            ids.add(ch);
            queue.push(ch);
          }
        }
      }
      return ids;
    };

    const getLocalIncomingCallers = () => {
      const subtree = collectSubtree(nodeId);
      const nodeById = new Map(rawNodes.map((n) => [n.id, n]));
      const seen = new Set<string>();
      const callersOut: { id: string; name: string; type: string }[] = [];
      for (const edge of allEdges) {
        if (edge.type !== 'call' && edge.type !== 'dependency') continue;
        if (!subtree.has(edge.target) || subtree.has(edge.source)) continue;
        const srcNode = nodeById.get(edge.source);
        if (!srcNode || seen.has(srcNode.id)) continue;
        seen.add(srcNode.id);
        callersOut.push({
          id: srcNode.id,
          name: String(srcNode.data?.name || srcNode.id),
          type: edge.type === 'dependency' ? 'import' : String(srcNode.data?.type || 'entity'),
        });
        if (callersOut.length >= 50) break;
      }
      return callersOut;
    };

    if (nodeId === 'project-root') {
      setEntityDetails({
        name: targetNode?.data?.name || 'Repository Root',
        type: 'repository',
        file_path: '/',
        start_line: 1,
        end_line: targetNode?.data?.filesCount || 1,
        callers: [],
        callees: localChildren,
        source_code: `// Repository overview: ${targetNode?.data?.filesCount ?? 0} files, ${targetNode?.data?.foldersCount ?? 0} folders, ${targetNode?.data?.entitiesCount ?? 0} entities.`,
      });
      return;
    }

    const applyFallbackDetails = () => {
      if (activeEntityNodeRef.current !== nodeId) return;
      const isFolder = nodeId.startsWith('folder-');
      const folderPath = isFolder
        ? nodeId.slice('folder-'.length)
        : String(targetNode?.data?.full_path || nodeId);
      const fallbackName = String(
        targetNode?.data?.name || (isFolder ? folderPath.split('/').pop() || folderPath : nodeId)
      );
      setEntityDetails({
        id: nodeId,
        name: fallbackName,
        type: targetNode?.data?.type || (isFolder ? 'folder' : 'entity'),
        file_path: folderPath,
        start_line: 1,
        end_line: Math.max(localChildren.length, 1),
        callers: getLocalIncomingCallers(),
        callees: localChildren,
        source_code: isFolder
          ? `# Directory: ${folderPath}\n# Contains ${localChildren.length} item(s):\n` +
            localChildren.map((c) => `#  - ${c.name} (${c.type})`).join('\n')
          : '// Source code details unavailable right now.',
      });
    };

    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    try {
      const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
      const safePath = encodeEntityPath(nodeId);
      const entityUrl = shareToken
        ? `${apiBase}/api/public/share/${shareToken}/entities/${safePath}`
        : `${apiBase}/api/projects/${projectId}/entities/${safePath}`;
      const res = await fetch(entityUrl, shareToken ? undefined : { headers: { Authorization: `Bearer ${token}` } });
      if (activeEntityNodeRef.current !== nodeId) return;
      if (res.ok) {
        const payload = await res.json();
        const serverCallers = Array.isArray(payload.callers) ? payload.callers : [];
        if (serverCallers.length === 0 && nodeId !== 'project-root') {
          payload.callers = getLocalIncomingCallers();
        }
        setEntityDetails(payload);
      } else {
        applyFallbackDetails();
      }
    } catch(e) {
      console.error(e);
      applyFallbackDetails();
    }
  }, [projectId, shareToken, impactReport, rawNodes, allEdges, hierarchyMeta]);

  const handleToggleCollapse = useCallback((nodeId: string) => {
    const wasCollapsed = collapsedRef.current.has(nodeId);
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (wasCollapsed) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
    focusCounterRef.current += 1;
    setExpandRequest({ nodeId, nonce: focusCounterRef.current });
    setLastExpandedNodeId(wasCollapsed ? nodeId : null);
    clearDragState();
  }, [clearDragState]);

  const handleSelectViewLevel = useCallback(
    (level: 'folders' | 'files' | 'all') => {
      setViewLevel(level);
      setTypeFilter('all');
      setCollapsedIds(computeCollapsedForLevel(level, rawNodes, hierarchyMeta));
      setLastExpandedNodeId(null);
      clearDragState();
      setFitViewNonce((n) => n + 1);
    },
    [rawNodes, hierarchyMeta, clearDragState]
  );

  const handleSelectTypeFilter = useCallback(
    (t: 'all' | 'file' | 'class' | 'function') => {
      setTypeFilter(t);
      setLastExpandedNodeId(null);
      clearDragState();
      setFitViewNonce((n) => n + 1);
    },
    [clearDragState]
  );

  const handleNodePositionChange = useCallback((nodeId: string, pos: { x: number; y: number }) => {
    setDragState((prev) => {
      const prevPos = prev.manual[nodeId] ? { ...prev.manual[nodeId] } : undefined;
      if (prevPos && Math.hypot(prevPos.x - pos.x, prevPos.y - pos.y) < 0.5) {
        return prev;
      }
      return {
        manual: { ...prev.manual, [nodeId]: { x: pos.x, y: pos.y } },
        undo: [...prev.undo.slice(-49), { nodeId, prevPos, nextPos: { x: pos.x, y: pos.y } }],
        redo: [],
      };
    });
  }, []);

  const handleUndoMove = useCallback(() => {
    setDragState((prev) => {
      if (!prev.undo.length) return prev;
      const entry = prev.undo[prev.undo.length - 1];
      const nextManual = { ...prev.manual };
      if (entry.prevPos) {
        nextManual[entry.nodeId] = { ...entry.prevPos };
      } else {
        delete nextManual[entry.nodeId];
      }
      return {
        manual: nextManual,
        undo: prev.undo.slice(0, -1),
        redo: [...prev.redo.slice(-49), entry],
      };
    });
  }, []);

  const handleRedoMove = useCallback(() => {
    setDragState((prev) => {
      if (!prev.redo.length) return prev;
      const entry = prev.redo[prev.redo.length - 1];
      return {
        manual: { ...prev.manual, [entry.nodeId]: { ...entry.nextPos } },
        undo: [...prev.undo.slice(-49), entry],
        redo: prev.redo.slice(0, -1),
      };
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'z') {
          e.preventDefault();
          if (e.shiftKey) handleRedoMove();
          else handleUndoMove();
        } else if (key === 'y' && !e.shiftKey) {
          e.preventDefault();
          handleRedoMove();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndoMove, handleRedoMove]);

  const selectedNodeData = useMemo(() => {
    if (!selectedNodeId) return null;
    const raw = rawNodes.find((n) => n.id === selectedNodeId)?.data;
    if (!raw) return null;
    const hm = healthByNodeId[selectedNodeId];
    return hm
      ? {
          ...raw,
          ca: hm.ca,
          ce: hm.ce,
          instability: hm.instability,
          pagerank: hm.normPR,
          healthGrade: hm.healthGrade,
          healthBadge: hm.healthBadge,
        }
      : raw;
  }, [rawNodes, selectedNodeId, healthByNodeId]);

  const deleteTargetInfo = useMemo(() => {
    if (!deleteTargetId) {
      return { name: '', type: 'entity', path: '', subtreeCount: 0 };
    }
    const targetNode = rawNodes.find((n) => n.id === deleteTargetId);
    let subtreeCount = 0;
    const seen = new Set<string>([deleteTargetId]);
    const queue = [...(hierarchyMeta.childrenOf[deleteTargetId] || [])];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (seen.has(cur) || hiddenByDeletionSet.has(cur)) continue;
      seen.add(cur);
      subtreeCount += 1;
      for (const ch of hierarchyMeta.childrenOf[cur] || []) {
        queue.push(ch);
      }
    }
    return {
      name: String(targetNode?.data?.name || deleteTargetId),
      type: String(targetNode?.data?.type || 'entity'),
      path: String(targetNode?.data?.file_path || targetNode?.data?.path || ''),
      subtreeCount,
    };
  }, [deleteTargetId, rawNodes, hierarchyMeta, hiddenByDeletionSet]);

  const buildLocalImpactFallback = useCallback(
    (nodeId: string): ImpactReportData => {
      const nodeMap = new Map(rawNodes.map((n) => [n.id, n]));
      const targetNode = nodeMap.get(nodeId);
      const targetName = String(targetNode?.data?.name || nodeId);

      const seedSet = new Set<string>([nodeId]);
      const sq = [nodeId];
      while (sq.length > 0) {
        const cur = sq.shift()!;
        for (const ch of hierarchyMeta.childrenOf[cur] || []) {
          if (!seedSet.has(ch)) {
            seedSet.add(ch);
            sq.push(ch);
          }
        }
      }

      const reverseAdj = new Map<string, { id: string; rel: string }[]>();
      for (const e of allEdges) {
        if (e.type !== 'call' && e.type !== 'dependency') continue;
        if (e.source === e.target) continue;
        const arr = reverseAdj.get(e.target) || [];
        arr.push({ id: e.source, rel: e.type === 'dependency' ? 'imports' : 'calls' });
        reverseAdj.set(e.target, arr);
      }

      const depths: Record<string, number> = {};
      const parents: Record<string, { id: string; rel: string }> = {};
      const queue: { id: string; depth: number }[] = Array.from(seedSet).map((id) => ({ id, depth: 0 }));
      const visited = new Set<string>(seedSet);
      while (queue.length > 0) {
        const { id, depth } = queue.shift()!;
        if (depth >= 5) continue;
        for (const inc of reverseAdj.get(id) || []) {
          if (!visited.has(inc.id) && !hiddenByDeletionSet.has(inc.id)) {
            visited.add(inc.id);
            const nd = depth + 1;
            depths[inc.id] = nd;
            parents[inc.id] = { id, rel: inc.rel };
            queue.push({ id: inc.id, depth: nd });
          }
        }
      }

      const impactedNodes = Object.entries(depths)
        .filter(([id]) => {
          const t = nodeMap.get(id)?.data?.type;
          return t && t !== 'folder' && t !== 'root';
        })
        .map(([id, depth]) => {
          const n = nodeMap.get(id);
          const pInfo = parents[id];
          const pName = String(nodeMap.get(pInfo?.id || '')?.data?.name || targetName);
          const chain: string[] = [String(n?.data?.name || id)];
          let cur = id;
          const seen = new Set<string>([id]);
          while (parents[cur] && chain.length < 6) {
            const nxt = parents[cur].id;
            if (seen.has(nxt)) break;
            seen.add(nxt);
            chain.push(seedSet.has(nxt) ? targetName : String(nodeMap.get(nxt)?.data?.name || nxt));
            if (seedSet.has(nxt)) break;
            cur = nxt;
          }
          return {
            id,
            name: String(n?.data?.name || id),
            type: String(n?.data?.type || 'entity'),
            file_path: String(n?.data?.full_path || ''),
            depth,
            relation_type: depth === 1 ? pInfo?.rel || 'calls' : 'chain',
            reason:
              depth === 1
                ? pInfo?.rel === 'imports'
                  ? `Imports \`${pName}\` directly — removing breaks module imports`
                  : `Calls \`${pName}\` directly`
                : `Depends indirectly via \`${pName}\` (${depth} steps away)`,
            chain,
          };
        })
        .sort((a, b) => a.depth - b.depth || a.name.localeCompare(b.name));

      const directCount = impactedNodes.filter((n) => n.depth === 1).length;
      const transCount = impactedNodes.filter((n) => n.depth >= 2).length;
      const total = impactedNodes.length;
      const files = Array.from(new Set(impactedNodes.map((n) => n.file_path).filter(Boolean)));
      const safe = total === 0;
      const riskLevel = total >= 15 ? 'CRITICAL' : total >= 6 ? 'HIGH' : total >= 2 ? 'MEDIUM' : 'LOW';

      return {
        target_id: nodeId,
        target_name: targetName,
        max_depth: 5,
        risk_level: riskLevel,
        safe_to_delete: safe,
        summary: safe
          ? `Safe to remove: \`${targetName}\` has no active upstream callers or imports depending on it.`
          : `Removing \`${targetName}\` affects ${total} component(s) (${directCount} direct breakage, ${transCount} indirect ripple).`,
        total_impacted: total,
        direct_count: directCount,
        transitive_count: transCount,
        affected_files_count: files.length,
        affected_files: files,
        impacted_nodes: impactedNodes,
        api_routes_at_risk: [],
        database_effects: [],
        tests_affected: [],
        newly_orphaned: [],
        issues: safe
          ? [
              {
                severity: 'info',
                category: 'safe',
                title: 'No External Dependents Detected',
                detail: `No other modules or callers depend on \`${targetName}\`.`,
              },
            ]
          : [
              {
                severity: directCount > 0 ? 'critical' : 'warning',
                category: 'broken_calls',
                title: `${directCount} Direct Dependent(s), ${transCount} Ripple`,
                detail: 'Direct callers or importers will break unless refactored before removal.',
              },
            ],
        delete_checklist: safe
          ? [`Verify no dynamic imports reference \`${targetName}\` before removing.`]
          : [`Refactor or update the ${directCount} direct dependent(s) first.`],
        depths,
      };
    },
    [rawNodes, allEdges, hierarchyMeta, hiddenByDeletionSet]
  );

  const fetchImpactReport = useCallback(
    async (nodeId: string): Promise<ImpactReportData> => {
      if (nodeId === 'folder-__root_files__' || nodeId === 'project-root') {
        return buildLocalImpactFallback(nodeId);
      }
      const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
      const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
      const safePath = encodeEntityPath(nodeId);
      const impactUrl = shareToken
        ? `${apiBase}/api/public/share/${shareToken}/entities/${safePath}/impact?max_depth=5`
        : `${apiBase}/api/projects/${projectId}/entities/${safePath}/impact?max_depth=5`;
      try {
        const res = await fetch(
          impactUrl,
          shareToken ? { method: 'POST' } : { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
        );
        if (res.ok) {
          return await res.json();
        }
      } catch (e) {
        console.error(e);
      }
      return buildLocalImpactFallback(nodeId);
    },
    [projectId, shareToken, buildLocalImpactFallback]
  );

  const runImpactSimulation = useCallback(async () => {
    if (!selectedNodeId) return;
    setActiveFlowTrace(null);
    setSimulatingImpact(true);
    try {
      const data = await fetchImpactReport(selectedNodeId);
      setImpactReport(data);
    } finally {
      setSimulatingImpact(false);
    }
  }, [selectedNodeId, fetchImpactReport]);

  const traceFlowForNode = useCallback(
    async (entryId: string) => {
      if (!entryId || entryId === 'project-root' || entryId.startsWith('folder-')) return;
      setShowFlowDrawer(true);
      setShowSecurityDrawer(false);
      setShowHotspotsDrawer(false);
      setShowRulesDrawer(false);
      setImpactReport(null);
      setShowHealth(false);
      setTracingFlow(true);
      try {
        const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
        const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
        const traceUrl = shareToken
          ? `${apiBase}/api/public/share/${shareToken}/flows/trace?entity_id=${encodeURIComponent(entryId)}&max_depth=6`
          : `${apiBase}/api/projects/${projectId}/flows/trace?entity_id=${encodeURIComponent(entryId)}&max_depth=6`;
        const res = await fetch(traceUrl, shareToken ? undefined : { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) return;
        const traceData: FlowTraceData = await res.json();
        setActiveFlowTrace(traceData);

        // Reveal every function/class along the traced execution journey
        const ancestorsToOpen = new Set<string>();
        traceData.steps.forEach((st) => {
          let cur = hierarchyMeta.parentOf[st.id];
          const guard = new Set<string>();
          while (cur && !guard.has(cur)) {
            guard.add(cur);
            ancestorsToOpen.add(cur);
            cur = hierarchyMeta.parentOf[cur];
          }
        });
        if (ancestorsToOpen.size > 0) {
          setCollapsedIds((prev) => {
            const next = new Set(prev);
            ancestorsToOpen.forEach((aid) => next.delete(aid));
            return next;
          });
          setTypeFilter('all');
          clearDragState();
        }
        focusCounterRef.current += 1;
        setFocusRequest({ nodeId: entryId, nonce: focusCounterRef.current });
      } catch (e) {
        console.error(e);
      } finally {
        setTracingFlow(false);
      }
    },
    [projectId, shareToken, hierarchyMeta, clearDragState]
  );

  const toggleFlowDrawer = useCallback(async () => {
    if (showFlowDrawer) {
      setShowFlowDrawer(false);
      return;
    }
    setShowFlowDrawer(true);
    setShowSecurityDrawer(false);
    setShowHotspotsDrawer(false);
    setShowRulesDrawer(false);
    setShowTourCard(false);
    setShowHealth(false);
    if (!flowsLoaded) {
      setLoadingFlows(true);
      try {
        const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
        const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
        const url = shareToken
          ? `${apiBase}/api/public/share/${shareToken}/flows`
          : `${apiBase}/api/projects/${projectId}/flows`;
        const res = await fetch(url, shareToken ? undefined : { headers: { Authorization: `Bearer ${token}` } });
        if (res.ok) {
          const payload = await res.json();
          const eps: FlowEndpointItem[] = Array.isArray(payload.flows) ? payload.flows : [];
          const sugs: FlowSuggestedEntry[] = Array.isArray(payload.suggested_entries) ? payload.suggested_entries : [];
          setFlowEndpoints(eps);
          setFlowSuggestions(sugs);
          setFlowsLoaded(true);
          const firstEntry = eps[0]?.entity_id || sugs[0]?.entity_id;
          if (firstEntry && !activeFlowTrace) {
            traceFlowForNode(firstEntry);
          }
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoadingFlows(false);
      }
    }
  }, [showFlowDrawer, flowsLoaded, shareToken, projectId, activeFlowTrace, traceFlowForNode]);

  const openDeleteReview = useCallback(
    async (nodeId: string) => {
      if (!nodeId || nodeId === 'project-root') return;
      setDeleteTargetId(nodeId);
      setDeleteModalOpen(true);
      if (impactReport && impactReport.target_id === nodeId) {
        setDeleteImpactData(impactReport);
        setLoadingDeleteImpact(false);
        return;
      }
      setLoadingDeleteImpact(true);
      setDeleteImpactData(null);
      try {
        const data = await fetchImpactReport(nodeId);
        setDeleteImpactData(data);
      } finally {
        setLoadingDeleteImpact(false);
      }
    },
    [impactReport, fetchImpactReport]
  );

  const persistRemovedIds = useCallback(
    (nextIds: string[]) => {
      setRemovedRootIds(nextIds);
      try {
        localStorage.setItem(removedStorageKey, JSON.stringify(nextIds));
      } catch {
        /* ignore */
      }
    },
    [removedStorageKey]
  );

  const confirmDeleteNode = useCallback(() => {
    if (!deleteTargetId || deleteTargetId === 'project-root') return;
    const nextIds = removedRootIds.includes(deleteTargetId)
      ? removedRootIds
      : [...removedRootIds, deleteTargetId];
    persistRemovedIds(nextIds);
    setDeleteModalOpen(false);
    if (selectedNodeId === deleteTargetId) {
      setSelectedNodeId(null);
      setEntityDetails(null);
    }
    if (impactReport?.target_id === deleteTargetId) {
      setImpactReport(null);
    }
    setDeleteTargetId(null);
    clearDragState();
  }, [deleteTargetId, removedRootIds, persistRemovedIds, selectedNodeId, impactReport, clearDragState]);

  const handleUndoRemove = useCallback(() => {
    if (removedRootIds.length === 0) return;
    persistRemovedIds(removedRootIds.slice(0, -1));
    clearDragState();
  }, [removedRootIds, persistRemovedIds, clearDragState]);

  const handleRestoreNode = useCallback(
    (nodeId: string) => {
      persistRemovedIds(removedRootIds.filter((id) => id !== nodeId));
      clearDragState();
    },
    [removedRootIds, persistRemovedIds, clearDragState]
  );

  const handleRestoreAll = useCallback(() => {
    persistRemovedIds([]);
    setShowRemovedDrawer(false);
    clearDragState();
  }, [persistRemovedIds, clearDragState]);

  const exportDiagram = useCallback((format: 'mermaid' | 'json') => {
    const safeId = (id: string) => id.replace(/[^A-Za-z0-9_]/g, '_');
    let content = '';
    let ext = 'json';
    let mime = 'application/json';
    if (format === 'mermaid') {
      ext = 'mmd';
      mime = 'text/plain;charset=utf-8';
      const lines = ['graph TD'];
      rawNodes.forEach((n) => {
        const label = String(n.data?.name || n.id).replace(/"/g, "'");
        lines.push(`  ${safeId(n.id)}["${n.data?.type || 'node'}: ${label}"]`);
      });
      allEdges
        .filter((e) => e.type !== 'containment')
        .forEach((e) => {
          const arrow = e.type === 'dependency' ? '-.->' : '-->';
          lines.push(`  ${safeId(e.source)} ${arrow} ${safeId(e.target)}`);
        });
      content = lines.join('\n');
    } else {
      content = JSON.stringify({ nodes: rawNodes.map((n) => ({ id: n.id, ...n.data })), edges: allEdges }, null, 2);
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `architecture-${effectiveId.slice(0, 12)}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }, [rawNodes, allEdges, effectiveId]);

  // Search result picked: auto-expand collapsed ancestors, zoom to the node, and open its inspector
  const focusNode = useCallback(
    (id: string) => {
      const ancestors: string[] = [];
      let cur = hierarchyMeta.parentOf[id];
      const guard = new Set<string>();
      while (cur && !guard.has(cur)) {
        guard.add(cur);
        ancestors.push(cur);
        cur = hierarchyMeta.parentOf[cur];
      }
      const hadCollapsed = ancestors.some((a) => collapsedIds.has(a));
      if (hadCollapsed) {
        setCollapsedIds((prev) => {
          const next = new Set(prev);
          ancestors.forEach((a) => next.delete(a));
          return next;
        });
        clearDragState();
      }
      const triggerFocus = () => {
        focusCounterRef.current += 1;
        setFocusRequest({ nodeId: id, nonce: focusCounterRef.current });
      };
      if (hadCollapsed) {
        setTimeout(triggerFocus, 35);
      } else {
        triggerFocus();
      }
      handleNodeClick(id);
    },
    [handleNodeClick, hierarchyMeta, collapsedIds, clearDragState]
  );

  const selectTourStep = useCallback(
    (idx: number, sourceData?: OnboardingTourData | null) => {
      const dataToUse = sourceData || tourData;
      const chapter = dataToUse?.chapters?.[idx];
      setTourStepIndex(idx);
      if (chapter?.node_id) {
        focusNode(chapter.node_id);
      }
    },
    [tourData, focusNode]
  );

  const toggleOnboardingTour = useCallback(async () => {
    if (showTourCard) {
      setShowTourCard(false);
      return;
    }
    setShowTourCard(true);
    setShowFlowDrawer(false);
    setShowSecurityDrawer(false);
    setShowHotspotsDrawer(false);
    setShowRulesDrawer(false);
    setShowHealth(false);
    setActiveFlowTrace(null);
    if (tourData) {
      selectTourStep(tourStepIndex, tourData);
      return;
    }
    setLoadingTour(true);
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
      const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
      const url = shareToken
        ? `${apiBase}/api/public/share/${shareToken}/onboarding-tour`
        : `${apiBase}/api/projects/${projectId}/onboarding-tour`;
      const res = await fetch(url, shareToken ? undefined : { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        const data: OnboardingTourData = await res.json();
        setTourData(data);
        if (data.chapters?.length > 0) {
          selectTourStep(0, data);
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingTour(false);
    }
  }, [showTourCard, tourData, tourStepIndex, shareToken, projectId, selectTourStep]);

  const toggleSecurityAudit = useCallback(async () => {
    if (showSecurityDrawer) {
      setShowSecurityDrawer(false);
      return;
    }
    setShowSecurityDrawer(true);
    setShowFlowDrawer(false);
    setShowHotspotsDrawer(false);
    setShowRulesDrawer(false);
    setShowTourCard(false);
    setShowHealth(false);
    setActiveFlowTrace(null);
    if (securityAudit) return;
    setLoadingSecurity(true);
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
      const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
      const url = shareToken
        ? `${apiBase}/api/public/share/${shareToken}/security`
        : `${apiBase}/api/analysis/projects/${projectId}/security`;
      const res = await fetch(url, shareToken ? undefined : { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        const payload: SecurityAuditData = await res.json();
        setSecurityAudit(payload);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingSecurity(false);
    }
  }, [showSecurityDrawer, securityAudit, shareToken, projectId]);

  const toggleHotspotsDrawer = useCallback(async () => {
    if (showHotspotsDrawer) {
      setShowHotspotsDrawer(false);
      return;
    }
    setShowHotspotsDrawer(true);
    setShowSecurityDrawer(false);
    setShowFlowDrawer(false);
    setShowRulesDrawer(false);
    setShowTourCard(false);
    setShowHealth(false);
    setActiveFlowTrace(null);
    if (hotspotsData) return;
    setLoadingHotspots(true);
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
      const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
      const url = shareToken
        ? `${apiBase}/api/public/share/${shareToken}/churn`
        : `${apiBase}/api/analysis/projects/${projectId}/churn`;
      const res = await fetch(url, shareToken ? undefined : { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        const payload: ChurnHotspotsData = await res.json();
        setHotspotsData(payload);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingHotspots(false);
    }
  }, [showHotspotsDrawer, hotspotsData, shareToken, projectId]);

  const toggleRulesDrawer = useCallback(async () => {
    if (showRulesDrawer) {
      setShowRulesDrawer(false);
      return;
    }
    setShowRulesDrawer(true);
    setShowSecurityDrawer(false);
    setShowHotspotsDrawer(false);
    setShowFlowDrawer(false);
    setShowTourCard(false);
    setShowHealth(false);
    setActiveFlowTrace(null);
    if (rulesData) return;
    setLoadingRules(true);
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
      const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
      const url = shareToken
        ? `${apiBase}/api/public/share/${shareToken}/rules`
        : `${apiBase}/api/analysis/projects/${projectId}/rules`;
      const res = await fetch(url, shareToken ? undefined : { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        const payload: BoundaryRulesData = await res.json();
        setRulesData(payload);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingRules(false);
    }
  }, [showRulesDrawer, rulesData, shareToken, projectId]);

  const handleCreateOrPreviewRule = useCallback(
    async (payload: BoundaryRulePayload) => {
      setSavingRules(true);
      try {
        const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
        const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
        const url = shareToken
          ? `${apiBase}/api/public/share/${shareToken}/rules/preview`
          : `${apiBase}/api/analysis/projects/${projectId}/rules`;
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (!shareToken && token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          const nextData: BoundaryRulesData = await res.json();
          setRulesData(nextData);
        }
      } catch (e) {
        console.error(e);
      } finally {
        setSavingRules(false);
      }
    },
    [shareToken, projectId]
  );

  const handleToggleRule = useCallback(
    async (ruleId: string, enabled: boolean) => {
      if (shareToken || !projectId) return;
      setSavingRules(true);
      try {
        const token = localStorage.getItem('token');
        const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
        const res = await fetch(`${apiBase}/api/analysis/projects/${projectId}/rules/${ruleId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ enabled }),
        });
        if (res.ok) {
          setRulesData(await res.json());
        }
      } catch (e) {
        console.error(e);
      } finally {
        setSavingRules(false);
      }
    },
    [shareToken, projectId]
  );

  const handleDeleteRule = useCallback(
    async (ruleId: string) => {
      if (shareToken || !projectId) return;
      setSavingRules(true);
      try {
        const token = localStorage.getItem('token');
        const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
        const res = await fetch(`${apiBase}/api/analysis/projects/${projectId}/rules/${ruleId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          setRulesData(await res.json());
        }
      } catch (e) {
        console.error(e);
      } finally {
        setSavingRules(false);
      }
    },
    [shareToken, projectId]
  );

  const openRefactorPatch = useCallback(
    async (nodeId: string, mode: RefactorMode = 'decouple') => {
      if (!nodeId || nodeId === 'project-root') return;
      if (nodeId !== patchTargetId) setPatchData(null);
      setPatchTargetId(nodeId);
      setPatchModalOpen(true);
      setPatchError(null);
      setLoadingPatch(true);
      try {
        const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
        const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
        const encodedId = encodeEntityPath(nodeId);
        const url = shareToken
          ? `${apiBase}/api/public/share/${shareToken}/entities/${encodedId}/refactor-patch?mode=${mode}`
          : `${apiBase}/api/projects/${projectId}/entities/${encodedId}/refactor-patch?mode=${mode}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: shareToken || !token ? undefined : { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          setPatchData(await res.json());
        } else {
          const err = await res.json().catch(() => ({}));
          setPatchError(err.detail || `Server returned HTTP ${res.status}`);
        }
      } catch (e) {
        console.error(e);
        setPatchError(e instanceof Error ? e.message : 'Network error generating refactor patch');
      } finally {
        setLoadingPatch(false);
      }
    },
    [shareToken, projectId, patchTargetId]
  );

  if (loading) {
    return (
      <div className="h-screen bg-transparent flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 border-4 border-indigo-500 border-t-transparent rounded-full animate-spin"></div>
          <p className="text-slate-300 text-sm">{loadingStage}</p>
        </div>
      </div>
    );
  }

  if (shareError) {
    return (
      <div className="h-screen bg-transparent flex items-center justify-center p-6 text-slate-200">
        <div className="max-w-md w-full rounded-2xl bg-slate-950/90 border border-slate-800 p-7 text-center space-y-4 shadow-2xl">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/35 text-rose-300 flex items-center justify-center mx-auto">
            <Lock size={22} />
          </div>
          <h2 className="text-lg font-semibold text-white">Map Not Available</h2>
          <p className="text-sm text-slate-400 leading-relaxed">{shareError}</p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <Link
              href="/share/demo"
              className="px-4 py-2 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition"
            >
              Try Live Demo
            </Link>
            <Link
              href="/"
              className="px-4 py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
            >
              Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen bg-transparent flex flex-col font-sans text-gray-200 overflow-hidden relative">
            
      <header className="px-4 sm:px-5 py-2.5 border-b border-white/10 bg-slate-950/95 z-40 flex items-center justify-between gap-2 sm:gap-3 relative">
        <div className="flex items-center gap-2.5 sm:gap-3.5 shrink-0 min-w-0">
          <div className="w-9 h-9 bg-indigo-600 rounded-lg flex items-center justify-center shrink-0">
            <Network size={18} className="text-white" />
          </div>
          <div className="hidden md:block min-w-0 max-w-[260px] lg:max-w-[340px]">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-sm lg:text-base font-semibold text-white tracking-tight truncate">
                {projectMeta?.name || 'Architecture map'}
              </h1>
              {isPublicView && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border shrink-0 whitespace-nowrap ${
                    shareToken === 'demo' || projectMeta?.is_demo
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : 'bg-sky-500/15 text-sky-300 border-sky-500/40'
                  }`}
                >
                  {shareToken === 'demo' || projectMeta?.is_demo ? 'Live Demo' : 'Shared Map'}
                </span>
              )}
            </div>
            <p className="text-slate-400 text-[11px] mt-0.5 truncate">
              {isPublicView
                ? 'Interactive read-only sandbox'
                : 'Structure, calls and imports of this codebase'}
            </p>
          </div>
          {isPublicView && (
            <span
              className={`md:hidden px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border shrink-0 whitespace-nowrap ${
                shareToken === 'demo' || projectMeta?.is_demo
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-sky-500/15 text-sky-300 border-sky-500/40'
              }`}
            >
              {shareToken === 'demo' || projectMeta?.is_demo ? 'Demo' : 'Shared'}
            </span>
          )}
        </div>
        <div className="flex-1 flex justify-center min-w-[140px] max-w-md px-1 sm:px-3">
          <GraphSearch items={activeSearchItems} onPick={focusNode} projectId={projectId} shareToken={shareToken} />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {projectId && (
            <button
              onClick={() => setShareModalOpen(true)}
              className={`hidden sm:inline-flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-lg transition border ${
                projectMeta?.is_public
                  ? 'text-emerald-200 bg-emerald-500/15 border-emerald-500/40 hover:bg-emerald-500/25'
                  : 'text-indigo-200 bg-indigo-500/15 border-indigo-400/40 hover:bg-indigo-500/25'
              }`}
              title="Share public read-only link & README badge"
            >
              <Share2 size={14} /> {projectMeta?.is_public ? 'Shared' : 'Share'}
            </button>
          )}
          <button
            onClick={() => exportDiagram('mermaid')}
            className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-gray-300 bg-gray-900/80 hover:bg-gray-800 hover:text-white px-3 py-2 rounded-lg transition border border-gray-700"
            title="Export Mermaid diagram (.mmd)"
          >
            <Download size={14} /> Mermaid
          </button>
          <button
            onClick={() => exportDiagram('json')}
            className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-gray-300 bg-gray-900/80 hover:bg-gray-800 hover:text-white px-3 py-2 rounded-lg transition border border-gray-700"
            title="Export architecture graph JSON"
          >
            <Download size={14} /> JSON
          </button>
          {projectId ? (
            <>
              <button
                onClick={() => router.push(`/projects/${projectId}`)}
                className="flex items-center gap-2 text-sm font-medium text-gray-300 bg-gray-800/80 hover:bg-gray-700 hover:text-white px-4 py-2 rounded-lg transition-all border border-gray-700 shadow-sm"
              >
                <ArrowLeft size={16} /> Back to project
              </button>
              <UserMenu />
            </>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                href="/login"
                className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 transition"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="px-3.5 py-2 rounded-lg text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 transition shadow-sm"
              >
                Analyze Your Repo
              </Link>
            </div>
          )}
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden relative z-10">
        <FlowTracerDrawer
          isOpen={showFlowDrawer}
          endpoints={flowEndpoints}
          suggestedEntries={flowSuggestions}
          activeTrace={activeFlowTrace}
          loadingList={loadingFlows}
          tracing={tracingFlow}
          onSelectEntry={traceFlowForNode}
          onFocusStep={focusNode}
          onClearTrace={() => setActiveFlowTrace(null)}
          onClose={() => setShowFlowDrawer(false)}
        />
        <SecurityAuditDrawer
          isOpen={showSecurityDrawer}
          loading={loadingSecurity}
          audit={securityAudit}
          onFocusNode={(nid) => focusNode(nid)}
          onAskAi={(finding) => {
            focusCounterRef.current += 1;
            setAiPromptRequest({
              text: `Explain this ${finding.severity.toUpperCase()} security finding ("${finding.title}" in ${finding.file_path} line ${finding.line_number}) and write the exact secure fix.`,
              nonce: focusCounterRef.current,
            });
            focusNode(finding.node_id);
          }}
          onClose={() => setShowSecurityDrawer(false)}
        />
        <HotspotsDrawer
          isOpen={showHotspotsDrawer}
          loading={loadingHotspots}
          data={hotspotsData}
          localRepoRoot={localRepoRoot}
          onChangeLocalRepoRoot={handleChangeLocalRepoRoot}
          onFocusNode={(nid) => focusNode(nid)}
          onClose={() => setShowHotspotsDrawer(false)}
        />
        <RulesLinterDrawer
          isOpen={showRulesDrawer}
          loading={loadingRules}
          saving={savingRules}
          isPublicView={isPublicView}
          data={rulesData}
          onCreateOrPreviewRule={handleCreateOrPreviewRule}
          onToggleRule={handleToggleRule}
          onDeleteRule={handleDeleteRule}
          onFocusNode={(nid) => focusNode(nid)}
          onAskAi={(v) => {
            focusCounterRef.current += 1;
            setAiPromptRequest({
              text: `Explain this architecture boundary violation ("${v.rule_name}": ${v.message}) and propose how to decouple it safely.`,
              nonce: focusCounterRef.current,
            });
            if (v.source_node_id) focusNode(v.source_node_id);
          }}
          onClose={() => setShowRulesDrawer(false)}
        />
        <div className="flex-1 relative min-w-0">
          <ArchitectureCanvas
            nodes={renderedNodes}
            edges={edges}
            folderRegions={visibleGraph.folderRegions}
            selectedNodeId={selectedNodeId}
            focusRequest={focusRequest}
            expandRequest={expandRequest}
            fitViewNonce={fitViewNonce}
            hasRightDrawer={Boolean(selectedNodeId)}
            onNodeClick={handleNodeClick}
            onPaneClick={() => { setSelectedNodeId(null); setImpactReport(null); }}
            onToggleCollapse={handleToggleCollapse}
            onNodePositionChange={handleNodePositionChange}
          />

          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center gap-2 max-w-[calc(100%-24px)] pointer-events-none">
          <div className="pointer-events-auto flex flex-wrap justify-center items-center gap-1.5 sm:gap-2 bg-gray-950/92 border border-gray-800 rounded-2xl xl:rounded-full px-3 py-1.5 text-xs shadow-lg backdrop-blur-md">
            <div className="flex items-center gap-0.5 bg-gray-900/90 border border-gray-800 rounded-full p-0.5" title="Hierarchy detail level">
              {([
                ['folders', 'Folders'],
                ['files', 'Files'],
                ['all', 'All'],
              ] as const).map(([lvl, label]) => (
                <button
                  key={lvl}
                  onClick={() => handleSelectViewLevel(lvl)}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium transition ${
                    viewLevel === lvl
                      ? 'bg-indigo-500/30 text-indigo-100 border border-indigo-400/50'
                      : 'text-gray-400 hover:text-gray-200 border border-transparent'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="h-3.5 w-px bg-gray-800" />
            {([
              ['containment', 'Structure'],
              ['call', 'Calls'],
              ['dependency', 'Imports'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setShowLayers((prev) => ({ ...prev, [key]: !prev[key] }))}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${showLayers[key] ? 'border-gray-600 bg-gray-800 text-white' : 'border-transparent text-gray-500 hover:text-gray-300'}`}
              >
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: EDGE_COLORS[key], opacity: showLayers[key] ? 1 : 0.35 }} />
                {label}
              </button>
            ))}
            <button
              onClick={() => {
                setShowSecurityDrawer(false);
                setShowHotspotsDrawer(false);
                setShowRulesDrawer(false);
                setShowFlowDrawer(false);
                setShowTourCard(false);
                setShowHealth((v) => !v);
                setActiveFlowTrace(null);
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${showHealth ? 'border-amber-400/60 bg-amber-500/15 text-amber-200' : 'border-transparent text-gray-500 hover:text-gray-300'}`}
              title="Highlight PageRank and Instability metrics"
            >
              <Gauge size={12} />
              Health
            </button>
            <button
              onClick={() => {
                setShowSecurityDrawer(false);
                setShowHotspotsDrawer(false);
                setShowRulesDrawer(false);
                toggleFlowDrawer();
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${showFlowDrawer || activeFlowTrace ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-200' : 'border-transparent text-gray-500 hover:text-gray-300'}`}
              title="Trace End-to-End Request Flow (API Route -> Service -> DB)"
            >
              <Route size={12} />
              Flows
            </button>
            <button
              onClick={toggleOnboardingTour}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${showTourCard ? 'border-indigo-400/60 bg-indigo-500/20 text-indigo-100' : 'border-transparent text-gray-500 hover:text-gray-300'}`}
              title="Start 5-minute interactive codebase onboarding walkthrough"
            >
              <Compass size={12} />
              Tour
            </button>
            <button
              onClick={toggleSecurityAudit}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${showSecurityDrawer ? 'border-rose-400/60 bg-rose-500/15 text-rose-200' : 'border-transparent text-gray-500 hover:text-gray-300'}`}
              title="Inspect Security & Auth Exposure findings across the codebase"
            >
              <ShieldAlert size={12} />
              Security
            </button>
            <button
              onClick={toggleHotspotsDrawer}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${showHotspotsDrawer ? 'border-amber-400/60 bg-amber-500/15 text-amber-200' : 'border-transparent text-gray-500 hover:text-gray-300'}`}
              title="Detect Bug Magnets (Git Commit Churn × Complexity)"
            >
              <GitCommit size={12} />
              Hotspots
            </button>
            <button
              onClick={toggleRulesDrawer}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${showRulesDrawer ? 'border-red-400/60 bg-red-500/15 text-red-200' : 'border-transparent text-gray-500 hover:text-gray-300'}`}
              title="Lint layer boundaries, cycles, and coupling rules"
            >
              <Scale size={12} />
              Rules
            </button>
            <span className="h-3.5 w-px bg-gray-800 hidden sm:inline-block" />
            <div className="hidden sm:flex items-center gap-1">
              {(['all', 'file', 'class', 'function'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => handleSelectTypeFilter(t)}
                  className={`px-2 py-0.5 rounded-full capitalize ${typeFilter === t ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/40' : 'text-gray-500 hover:text-gray-300'}`}
                >
                  {t}
                </button>
              ))}
            </div>
            {dragState.undo.length > 0 && (
              <button
                onClick={handleUndoMove}
                className="flex items-center gap-1 px-2.5 py-1 rounded-full border border-indigo-400/40 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/25 transition"
                title="Undo last node move (Ctrl+Z / ⌘Z)"
              >
                <Undo2 size={12} /> Undo
              </button>
            )}
            {removedRootIds.length > 0 && (
              <div className="relative flex items-center gap-1">
                <button
                  onClick={() => setShowRemovedDrawer((v) => !v)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full border border-orange-500/45 bg-orange-500/15 text-orange-200 hover:bg-orange-500/25 transition"
                  title="Inspect or restore removed architecture nodes"
                >
                  <RotateCcw size={12} /> Removed ({removedRootIds.length})
                </button>
                {showRemovedDrawer && (
                  <div className="absolute top-9 right-0 w-72 bg-gray-950/95 border border-gray-800 rounded-xl shadow-2xl p-3 z-30 space-y-2 backdrop-blur-xl">
                    <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-gray-800/80">
                      <span className="text-[11px] font-semibold text-gray-200">
                        Removed From Map ({removedRootIds.length})
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={handleUndoRemove}
                          className="px-2 py-0.5 rounded bg-gray-900 hover:bg-gray-800 text-[10px] text-gray-200 border border-gray-700/80 transition"
                        >
                          Undo Last
                        </button>
                        <button
                          onClick={handleRestoreAll}
                          className="px-2 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-[10px] text-emerald-300 border border-emerald-500/35 transition"
                        >
                          Restore All
                        </button>
                      </div>
                    </div>
                    <ul className="max-h-48 overflow-y-auto space-y-1 custom-scrollbar">
                      {removedRootIds.map((id) => {
                        const rNode = rawNodes.find((n) => n.id === id);
                        const label = String(rNode?.data?.name || id);
                        const rType = String(rNode?.data?.type || 'entity');
                        return (
                          <li
                            key={id}
                            className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-gray-900/70 border border-gray-800/70"
                          >
                            <div className="min-w-0">
                              <div className="text-[11px] font-mono text-gray-200 truncate">{label}</div>
                              <div className="text-[9px] uppercase tracking-wider text-gray-500">{rType}</div>
                            </div>
                            <button
                              onClick={() => handleRestoreNode(id)}
                              className="shrink-0 px-2 py-0.5 rounded text-[10px] font-medium bg-indigo-500/20 text-indigo-200 border border-indigo-400/35 hover:bg-indigo-500/30 transition"
                            >
                              Restore
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}
            {impactReport && (
              <button
                onClick={() => setImpactReport(null)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-full border border-rose-500/50 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
              >
                <X size={12} /> Clear impact
              </button>
            )}
            {activeFlowTrace && (
              <button
                onClick={() => setActiveFlowTrace(null)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-full border border-cyan-500/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25"
              >
                <X size={12} /> Clear flow
              </button>
            )}
            <span className="text-gray-500 pl-1 hidden 2xl:inline">Hover to trace · Click + to expand</span>
          </div>

          {showHealth && (
            <div className="pointer-events-auto flex flex-wrap justify-center items-center gap-3 bg-gray-950/92 border border-amber-400/30 rounded-full px-3.5 py-1 text-[11px] shadow-lg backdrop-blur-md">
              <span className="text-amber-200 font-semibold">Health</span>
              <span className="h-3 w-px bg-gray-800" />
              <span className="flex items-center gap-1.5 text-rose-300" title="High instability (Ce >= 3) or heavy two-way coupling">
                <span className="w-2 h-2 rounded-full bg-rose-400" /> Fragile ({healthCounts.critical})
              </span>
              <span className="flex items-center gap-1.5 text-amber-300" title="Core dependency hub with high incoming usage / PageRank">
                <span className="w-2 h-2 rounded-full bg-amber-400" /> Core Hub ({healthCounts.hotspot})
              </span>
              <span className="flex items-center gap-1.5 text-emerald-300" title="Stable coupling and healthy call/import links">
                <span className="w-2 h-2 rounded-full bg-emerald-400" /> Healthy ({healthCounts.healthy})
              </span>
              <span className="flex items-center gap-1.5 text-slate-400" title="No outgoing or incoming call/import edges tracked">
                <span className="w-2 h-2 rounded-full bg-slate-500" /> Static ({healthCounts.isolated})
              </span>
            </div>
          )}

          {!showHealth && (showLayers.call || showLayers.dependency || typeFilter !== 'all' || Boolean(impactReport)) && (
            <div className="pointer-events-auto flex flex-wrap justify-center items-center gap-2.5 bg-gray-950/90 border border-gray-800 rounded-full px-3.5 py-1 text-[11px] text-slate-300 shadow-lg backdrop-blur-md">
              {impactReport && (
                <span className="flex items-center gap-2 pr-1 border-r border-gray-800">
                  <span className="inline-flex items-center gap-1 font-semibold text-rose-300">
                    <span className="w-2 h-2 rounded-full bg-rose-500" />
                    DIRECT = calls/imports target directly
                  </span>
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                    STEP 2+ = ripple effect through callers
                  </span>
                </span>
              )}
              {typeFilter !== 'all' && (
                <span>
                  {visibleGraph.typeMatchCount > 0 ? (
                    <>
                      Showing <strong className="text-white">{visibleGraph.typeMatchCount}</strong>{' '}
                      <span className="capitalize">{typeFilter}</span>
                      {visibleGraph.typeMatchCount === 1 ? '' : typeFilter === 'class' ? 'es' : 's'}
                    </>
                  ) : (
                    <span className="text-amber-300">No {typeFilter} nodes found in this repository</span>
                  )}
                </span>
              )}
              {typeFilter !== 'all' && (showLayers.call || showLayers.dependency) && (
                <span className="h-3 w-px bg-gray-800" />
              )}
              {(showLayers.call || showLayers.dependency) && (
                <span className="text-slate-400">
                  {showLayers.dependency && showLayers.call
                    ? 'Calls & Imports'
                    : showLayers.dependency
                      ? 'Imports'
                      : 'Calls'}{' '}
                  active · Hover or click any card to highlight its links
                </span>
              )}
            </div>
          )}
          </div>

          <OnboardingTourCard
            isOpen={showTourCard}
            loading={loadingTour}
            tour={tourData}
            stepIndex={tourStepIndex}
            onSelectStep={(idx) => selectTourStep(idx)}
            onAskAi={(prompt, ch) => {
              focusCounterRef.current += 1;
              setAiPromptRequest({
                text: prompt,
                nonce: focusCounterRef.current,
              });
              if (ch?.node_id) focusNode(ch.node_id);
            }}
            onClose={() => setShowTourCard(false)}
          />
        </div>

        <AnimatePresence>
          {selectedNodeId && (
            <motion.div 
              initial={{ x: '100%', opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: '100%', opacity: 0 }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="absolute sm:relative right-0 top-0 w-full sm:w-[390px] lg:w-[430px] shrink-0 max-w-full h-full bg-gray-950/95 border-l border-gray-800 shadow-[-20px_0_40px_rgba(0,0,0,0.5)] flex flex-col z-20"
            >
              <div className="p-5 border-b border-gray-800/60 flex justify-between items-start">
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-[#8187ff]/15 text-[#a8adff] border border-[#8187ff]/30">
                      Entity Viewer
                    </span>
                    <span className="flex h-2 w-2 relative">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#5fd4c4] opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-[#5fd4c4]"></span>
                    </span>
                  </div>
                  <h2 className="text-2xl font-bold text-white break-words pr-8">
                    {entityDetails ? entityDetails.name : 'Analyzing...'}
                  </h2>
                </div>
                <div className="flex items-center gap-1.5">
                  {selectedNodeId && selectedNodeId !== 'project-root' && (
                    <button
                      onClick={() => openDeleteReview(selectedNodeId)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-rose-500/15 text-rose-300 border border-rose-500/40 hover:bg-rose-500/25 transition"
                      title="Analyze system impact and remove this node from the architecture map"
                    >
                      <Trash2 size={13} /> Delete
                    </button>
                  )}
                  <button
                    onClick={() => {
                      focusCounterRef.current += 1;
                      setAiPromptRequest({
                        text: `Explain ${selectedNodeData?.name || entityDetails?.name || 'this node'} and its source code in detail`,
                        nonce: focusCounterRef.current,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-purple-500/20 text-purple-200 border border-purple-400/40 hover:bg-purple-500/30 transition"
                    title="Ask CodeAtlas AI about this node and its code"
                  >
                    <Sparkles size={13} /> Ask AI
                  </button>
                  <button
                    onClick={() => setSelectedNodeId(null)}
                    className="text-gray-500 hover:text-white p-2 rounded-lg bg-gray-900 border border-gray-800 transition-colors hover:bg-gray-800"
                  >
                    ✕
                  </button>
                </div>
              </div>
              
              <div className="flex border-b border-gray-800">
                <button 
                  onClick={() => setActiveTab('overview')}
                  className={`flex-1 py-3 text-sm font-medium transition-all ${activeTab === 'overview' ? 'text-[#a8adff] border-b-2 border-[#8187ff] bg-[#8187ff]/10' : 'text-gray-400 hover:text-gray-200'}`}
                >
                  <Activity size={16} className="inline mr-2" /> Overview
                </button>
                <button 
                  onClick={() => setActiveTab('logic')}
                  className={`flex-1 py-3 text-sm font-medium transition-all ${activeTab === 'logic' ? 'text-[#c4b2f7] border-b-2 border-[#b49cf5] bg-[#b49cf5]/10' : 'text-gray-400 hover:text-gray-200'}`}
                >
                  <Terminal size={16} className="inline mr-2" /> Source Code
                </button>
              </div>

              <div className="p-5 pb-20 flex-1 overflow-y-auto custom-scrollbar">
                {!entityDetails ? (
                  <div className="flex flex-col items-center justify-center h-full text-gray-500 space-y-4">
                    <div className="w-8 h-8 border-2 border-gray-600 border-t-[#8187ff] rounded-full animate-spin"></div>
                    <p className="text-sm text-slate-400">Loading details…</p>
                  </div>
                ) : (
                  <motion.div 
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.1 }}
                  >
                    {activeTab === 'overview' && (
                      <div className="space-y-6">
                        <div className="bg-gray-900/50 p-4 rounded-xl border border-gray-800/80 shadow-inner">
                          <div className="flex items-center gap-3 text-sm text-gray-300">
                            <FileText size={16} className="text-gray-500 shrink-0" />
                            <span className="font-mono bg-gray-950 px-2 py-1 rounded text-xs border border-gray-800 truncate min-w-0" title={entityDetails.file_path}>
                              {entityDetails.file_path}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 text-sm text-gray-400 mt-3">
                            <Code size={16} className="text-gray-500" />
                            <span>
                              {entityDetails.type === 'folder' || entityDetails.type === 'repository'
                                ? <>Items: <span className="text-white font-mono">{entityDetails.end_line ?? entityDetails.callees?.length ?? 0}</span></>
                                : <>Lines: <span className="text-white font-mono">{entityDetails.start_line ?? '—'}</span> to <span className="text-white font-mono">{entityDetails.end_line ?? '—'}</span></>}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 text-sm text-gray-400 mt-3">
                            <GitMerge size={16} className="text-gray-500" />
                            <span>Type: <span className="text-white font-mono capitalize">{entityDetails.type}</span></span>
                          </div>
                          {entityDetails.file_path && entityDetails.file_path !== 'Workspace Folder' && (
                            <div className="mt-3 pt-3 border-t border-gray-800/70 space-y-2">
                              <div className="flex flex-wrap items-center gap-2">
                                {entityDetails.github_url && (
                                  <a
                                    href={entityDetails.github_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-gray-800/90 text-gray-100 border border-gray-700 hover:border-gray-500 transition"
                                  >
                                    <ExternalLink size={12} className="text-indigo-300" /> View on GitHub
                                  </a>
                                )}
                                {(() => {
                                  const vsUri = buildVsCodeFileUri(
                                    localRepoRoot,
                                    entityDetails.file_path,
                                    entityDetails.start_line || 1
                                  );
                                  return vsUri ? (
                                    <a
                                      href={vsUri}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-sky-500/15 text-sky-200 border border-sky-400/40 hover:bg-sky-500/25 transition"
                                    >
                                      <Code2 size={12} /> Open in VS Code
                                    </a>
                                  ) : (
                                    <button
                                      onClick={() => setShowEntityVsCodeInput((v) => !v)}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-gray-900 text-gray-300 border border-gray-700 hover:border-sky-400/50 hover:text-sky-200 transition"
                                    >
                                      <Code2 size={12} className="text-sky-400" /> Open in VS Code
                                    </button>
                                  );
                                })()}
                              </div>
                              {showEntityVsCodeInput && (
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={localRepoRoot}
                                    onChange={(e) => handleChangeLocalRepoRoot(e.target.value)}
                                    placeholder="/Users/you/projects/repo-name"
                                    className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-gray-950 border border-gray-800 text-[11px] font-mono text-gray-200 placeholder:text-gray-600 focus:outline-none focus:border-sky-500/60"
                                  />
                                  <button
                                    onClick={() => setShowEntityVsCodeInput(false)}
                                    className="px-2 py-1 rounded-lg text-[10px] bg-gray-800 text-gray-300 hover:text-white"
                                  >
                                    Done
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                          {entityDetails.churn && (
                            <div className="mt-3 pt-3 border-t border-gray-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <span className="inline-flex items-center gap-1.5 text-amber-300 font-medium">
                                <GitCommit size={12} />
                                {entityDetails.churn.commits} commit{entityDetails.churn.commits === 1 ? '' : 's'}
                              </span>
                              <span className="font-mono text-gray-400">
                                <span className="text-emerald-400">+{entityDetails.churn.additions}</span>
                                {' / '}
                                <span className="text-rose-400">-{entityDetails.churn.deletions}</span>
                                {' · '}
                                {entityDetails.churn.authors_count} author{entityDetails.churn.authors_count === 1 ? '' : 's'}
                              </span>
                            </div>
                          )}
                          {selectedNodeData && typeof selectedNodeData.pagerank === 'number' && (
                            <div className="mt-4 pt-3 border-t border-gray-800/80 grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                              <div className="bg-gray-950/70 rounded-lg p-2 border border-gray-800/70">
                                <div className="text-[10px] text-gray-500 uppercase">Score / PR</div>
                                <div className="text-xs font-mono font-semibold text-amber-300 mt-0.5">{selectedNodeData.pagerank}</div>
                              </div>
                              <div className="bg-gray-950/70 rounded-lg p-2 border border-gray-800/70">
                                <div className="text-[10px] text-gray-500 uppercase">Ca (In)</div>
                                <div className="text-xs font-mono font-semibold text-sky-300 mt-0.5">{selectedNodeData.ca ?? 0}</div>
                              </div>
                              <div className="bg-gray-950/70 rounded-lg p-2 border border-gray-800/70">
                                <div className="text-[10px] text-gray-500 uppercase">Ce (Out)</div>
                                <div className="text-xs font-mono font-semibold text-indigo-300 mt-0.5">{selectedNodeData.ce ?? 0}</div>
                              </div>
                              <div className="bg-gray-950/70 rounded-lg p-2 border border-gray-800/70">
                                <div className="text-[10px] text-gray-500 uppercase">Instab.</div>
                                <div className="text-xs font-mono font-semibold text-teal-300 mt-0.5">{selectedNodeData.instability ?? 0}</div>
                              </div>
                            </div>
                          )}
                        </div>

                        {selectedNodeId && (brokenDepsByNodeId[selectedNodeId]?.length ?? 0) > 0 && (
                          <div className="p-3.5 rounded-xl bg-orange-950/35 border border-orange-500/45 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-orange-200 flex items-center gap-1.5">
                                <AlertTriangle size={14} className="text-orange-400 shrink-0" />
                                Broken Dependencies ({brokenDepsByNodeId[selectedNodeId].length})
                              </span>
                              <button
                                onClick={handleRestoreAll}
                                className="px-2 py-0.5 rounded text-[10px] font-medium bg-orange-500/20 text-orange-200 border border-orange-400/40 hover:bg-orange-500/30 transition"
                              >
                                Restore All
                              </button>
                            </div>
                            <p className="text-[11px] text-orange-100/80 leading-relaxed">
                              This node still depends on items you removed from the map. Removing those without updating this code will cause import or runtime errors:
                            </p>
                            <div className="space-y-1">
                              {brokenDepsByNodeId[selectedNodeId].map((b) => (
                                <div
                                  key={b.id}
                                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-gray-950/60 border border-orange-500/25 text-[11px]"
                                >
                                  <div className="min-w-0">
                                    <span className="text-orange-300 font-semibold mr-1.5 uppercase text-[10px]">
                                      {b.relation}
                                    </span>
                                    <span className="font-mono text-gray-200 truncate">{b.name}</span>
                                  </div>
                                  {removedRootIds.includes(b.id) && (
                                    <button
                                      onClick={() => handleRestoreNode(b.id)}
                                      className="shrink-0 px-2 py-0.5 rounded text-[10px] bg-emerald-500/20 text-emerald-200 border border-emerald-500/35 hover:bg-emerald-500/30 transition"
                                    >
                                      Restore
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {selectedNodeId !== 'project-root' && (
                        <div className="bg-gray-900/50 p-4 rounded-xl border border-gray-800/80 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h4 className="text-xs font-semibold text-white flex items-center gap-1.5">
                                <Flame size={14} className="text-rose-400" /> Impact & Deletion Analyzer
                              </h4>
                              <p className="text-[11px] text-gray-400 mt-0.5 leading-relaxed">
                                Traces direct callers and downstream chain reactions before you edit or delete this node.
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              onClick={runImpactSimulation}
                              disabled={simulatingImpact}
                              className="flex-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-500/20 text-indigo-200 border border-indigo-500/40 hover:bg-indigo-500/30 transition disabled:opacity-50"
                            >
                              {simulatingImpact ? 'Tracing…' : 'Analyze Impact'}
                            </button>
                            {selectedNodeId && !selectedNodeId.startsWith('folder-') && (
                              <button
                                onClick={() => traceFlowForNode(selectedNodeId)}
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-cyan-500/15 text-cyan-200 border border-cyan-500/40 hover:bg-cyan-500/25 transition shrink-0"
                                title="Trace forward request / call flow from this node"
                              >
                                <Route size={12} /> Trace Flow
                              </button>
                            )}
                            <button
                              onClick={() => selectedNodeId && openDeleteReview(selectedNodeId)}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 border border-rose-500/40 hover:bg-rose-500/30 transition shrink-0"
                            >
                              <Trash2 size={12} /> Review Delete
                            </button>
                            <button
                              onClick={() => selectedNodeId && openRefactorPatch(selectedNodeId, 'decouple')}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-purple-500/15 text-purple-200 border border-purple-500/40 hover:bg-purple-500/25 transition shrink-0"
                              title="Generate downloadable unified diff (.patch) refactoring or safe removal plan"
                            >
                              <Wand2 size={12} /> Generate Patch
                            </button>
                          </div>

                          {impactReport && (
                            <div className="pt-2.5 border-t border-gray-800/80 space-y-3">
                              {impactReport.target_id !== selectedNodeId && (
                                <div className="px-2.5 py-1.5 rounded-lg bg-indigo-950/40 border border-indigo-500/30 text-[11px] text-indigo-200 flex items-center justify-between gap-2">
                                  <span className="truncate">
                                    Map overlay active for <strong className="font-mono">{impactReport.target_name}</strong>
                                  </span>
                                  <button
                                    onClick={() => focusNode(impactReport.target_id)}
                                    className="shrink-0 text-[10px] underline hover:text-white"
                                  >
                                    Inspect
                                  </button>
                                </div>
                              )}

                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                                    impactReport.safe_to_delete
                                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                                      : impactReport.risk_level === 'CRITICAL' || impactReport.risk_level === 'HIGH'
                                        ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                                        : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                  }`}
                                >
                                  {impactReport.safe_to_delete ? (
                                    <CheckCircle2 size={12} />
                                  ) : (
                                    <ShieldAlert size={12} />
                                  )}
                                  {impactReport.safe_to_delete
                                    ? 'SAFE TO REMOVE'
                                    : `${impactReport.risk_level} BREAKAGE RISK`}
                                </span>
                                <button
                                  onClick={() => openDeleteReview(impactReport.target_id)}
                                  className="text-[11px] text-rose-300 hover:text-rose-200 font-medium underline underline-offset-2"
                                >
                                  Full Deletion Check →
                                </button>
                              </div>

                              {impactReport.summary && (
                                <p className="text-[11px] text-slate-300 leading-relaxed bg-gray-950/60 p-2.5 rounded-lg border border-gray-800/80">
                                  {impactReport.summary}
                                </p>
                              )}

                              <div className="grid grid-cols-4 gap-1.5 text-center">
                                <div className="bg-gray-950/70 border border-rose-500/30 rounded-lg py-1.5 px-1">
                                  <div className="text-sm font-bold text-rose-300">{impactReport.direct_count}</div>
                                  <div className="text-[9px] uppercase tracking-wider text-gray-400">Direct</div>
                                </div>
                                <div className="bg-gray-950/70 border border-amber-500/30 rounded-lg py-1.5 px-1">
                                  <div className="text-sm font-bold text-amber-300">{impactReport.transitive_count}</div>
                                  <div className="text-[9px] uppercase tracking-wider text-gray-400">Ripple</div>
                                </div>
                                <div className="bg-gray-950/70 border border-indigo-500/30 rounded-lg py-1.5 px-1">
                                  <div className="text-sm font-bold text-indigo-300">{impactReport.affected_files_count}</div>
                                  <div className="text-[9px] uppercase tracking-wider text-gray-400">Files</div>
                                </div>
                                <div className="bg-gray-950/70 border border-cyan-500/30 rounded-lg py-1.5 px-1">
                                  <div className="text-sm font-bold text-cyan-300">
                                    {(impactReport.api_routes_at_risk?.length || 0) +
                                      (impactReport.database_effects?.length || 0) +
                                      (impactReport.tests_affected?.length || 0)}
                                  </div>
                                  <div className="text-[9px] uppercase tracking-wider text-gray-400">Routes/DB</div>
                                </div>
                              </div>

                              {((impactReport.api_routes_at_risk?.length ?? 0) > 0 ||
                                (impactReport.issues?.length ?? 0) > 0) && (
                                <div className="space-y-1.5">
                                  {impactReport.api_routes_at_risk && impactReport.api_routes_at_risk.length > 0 && (
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-[10px] text-cyan-300 font-semibold flex items-center gap-1">
                                        <Globe size={11} /> Endpoints:
                                      </span>
                                      {impactReport.api_routes_at_risk.slice(0, 3).map((ep, idx) => (
                                        <span
                                          key={`${ep.method}-${ep.route}-${idx}`}
                                          className="px-1.5 py-0.5 rounded bg-cyan-950/50 border border-cyan-500/30 text-[10px] font-mono text-cyan-200"
                                        >
                                          {ep.method} {ep.route}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {impactReport.issues?.slice(0, 2).map((iss, idx) => (
                                    <div
                                      key={`${iss.category}-${idx}`}
                                      className={`p-2 rounded-lg border text-[11px] ${
                                        iss.severity === 'critical'
                                          ? 'bg-rose-950/35 border-rose-500/35 text-rose-200'
                                          : 'bg-amber-950/30 border-amber-500/30 text-amber-200'
                                      }`}
                                    >
                                      <div className="font-semibold">{iss.title}</div>
                                      <div className="text-[10px] opacity-85 mt-0.5 leading-snug">{iss.detail}</div>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {impactReport.impacted_nodes?.length > 0 ? (
                                <div className="space-y-2 max-h-60 overflow-y-auto custom-scrollbar pr-0.5">
                                  {impactReport.impacted_nodes.filter((n) => n.depth === 1).length > 0 && (
                                    <div className="space-y-1">
                                      <div className="text-[10px] font-bold uppercase tracking-wider text-rose-300 flex items-center justify-between">
                                        <span>Breaks Directly (Direct Dependents)</span>
                                        <span>{impactReport.impacted_nodes.filter((n) => n.depth === 1).length}</span>
                                      </div>
                                      {impactReport.impacted_nodes
                                        .filter((n) => n.depth === 1)
                                        .map((imp) => (
                                          <button
                                            key={imp.id}
                                            onClick={() => focusNode(imp.id)}
                                            className="w-full p-2 rounded-lg bg-gray-950/70 hover:bg-gray-800/80 border border-rose-500/25 text-left transition space-y-1"
                                          >
                                            <div className="flex items-center justify-between gap-2">
                                              <span className="font-mono text-xs text-gray-100 truncate">{imp.name}</span>
                                              <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[9px] font-bold shrink-0">
                                                DIRECT
                                              </span>
                                            </div>
                                            {imp.reason && (
                                              <div className="text-[10px] text-rose-200/85 truncate">{imp.reason}</div>
                                            )}
                                            {imp.file_path && (
                                              <div className="text-[10px] font-mono text-gray-500 truncate">{imp.file_path}</div>
                                            )}
                                          </button>
                                        ))}
                                    </div>
                                  )}

                                  {impactReport.impacted_nodes.filter((n) => n.depth >= 2).length > 0 && (
                                    <div className="space-y-1">
                                      <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300 flex items-center justify-between">
                                        <span>Indirect Ripple (Chain Reaction)</span>
                                        <span>{impactReport.impacted_nodes.filter((n) => n.depth >= 2).length}</span>
                                      </div>
                                      {impactReport.impacted_nodes
                                        .filter((n) => n.depth >= 2)
                                        .map((imp) => (
                                          <button
                                            key={imp.id}
                                            onClick={() => focusNode(imp.id)}
                                            className="w-full p-2 rounded-lg bg-gray-950/65 hover:bg-gray-800/80 border border-amber-500/20 text-left transition space-y-1"
                                          >
                                            <div className="flex items-center justify-between gap-2">
                                              <span className="font-mono text-xs text-gray-100 truncate">{imp.name}</span>
                                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/35 text-[9px] font-bold shrink-0">
                                                STEP {imp.depth}
                                              </span>
                                            </div>
                                            {imp.chain && imp.chain.length > 1 && (
                                              <div className="flex items-center flex-wrap gap-1 text-[10px] text-gray-400 font-mono">
                                                {imp.chain.map((seg, i) => (
                                                  <span key={`${imp.id}-seg-${i}`} className="inline-flex items-center gap-1">
                                                    {i > 0 && <ArrowRight size={10} className="text-amber-400/70 shrink-0" />}
                                                    <span className={i === 0 ? 'text-gray-200' : 'text-gray-400'}>{seg}</span>
                                                  </span>
                                                ))}
                                              </div>
                                            )}
                                          </button>
                                        ))}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <div className="p-2.5 rounded-lg bg-emerald-950/30 border border-emerald-500/30 text-[11px] text-emerald-200 flex items-center gap-2">
                                  <CheckCircle2 size={14} className="shrink-0 text-emerald-400" />
                                  No incoming callers or imports found. Removing this node looks safe.
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                        )}

                        <div>
                          <h4 className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-3 flex items-center gap-2">
                            <div className="w-1.5 h-1.5 bg-[#8187ff] rounded-full"></div> Connections
                          </h4>
                          <div className="space-y-4">
                            <div className="bg-gradient-to-r from-[#7cc4f5]/10 to-transparent p-4 rounded-xl border border-white/10 border-l-2 border-l-[#7cc4f5] hover:bg-[#7cc4f5]/15 transition-colors">
                              <span className="text-[10px] font-bold text-[#7cc4f5] uppercase block mb-2 tracking-wider">
                                {entityDetails.type === 'folder' || entityDetails.type === 'repository' ? 'Contains' : 'Calls'}
                              </span>
                              <ul className="text-sm space-y-2 text-gray-300">
                                {entityDetails.callees.length === 0 ? (
                                  <li className="text-gray-600 italic font-mono text-xs">
                                    {entityDetails.type === 'folder' || entityDetails.type === 'repository'
                                      ? 'No child files detected'
                                      : 'No outgoing calls detected'}
                                  </li>
                                ) :
                                  entityDetails.callees.map((c: any) => (
                                    <li key={c.id}>
                                      <button
                                        onClick={() => focusNode(c.id)}
                                        className="w-full flex items-center justify-between gap-2 text-left rounded-md px-1.5 py-0.5 hover:bg-[#7cc4f5]/15 transition"
                                      >
                                        <span className="flex items-center gap-2 flex-1 min-w-0">
                                          <span className="w-1.5 h-1.5 rounded-full bg-[#7cc4f5]/80 shrink-0"></span>
                                          <span className="font-mono break-all sm:truncate">{c.name}</span>
                                        </span>
                                        <span className="text-[10px] text-[#7cc4f5]/80 uppercase shrink-0">{c.type}</span>
                                      </button>
                                    </li>
                                  ))
                                }
                              </ul>
                            </div>
                            
                            <div className="bg-gradient-to-r from-[#b49cf5]/10 to-transparent p-4 rounded-xl border border-white/10 border-l-2 border-l-[#b49cf5] hover:bg-[#b49cf5]/15 transition-colors">
                              <span className="text-[10px] font-bold text-[#c4b2f7] uppercase block mb-2 tracking-wider">Called by</span>
                              <p className="text-xs text-gray-400 mb-3 leading-relaxed">Modifying this entity will affect the following dependents:</p>
                              <ul className="text-sm space-y-2 text-gray-300">
                                {entityDetails.callers.length === 0 ? <li className="text-gray-600 italic font-mono text-xs">No incoming calls detected</li> :
                                  entityDetails.callers.map((c: any) => (
                                    <li key={c.id}>
                                      <button
                                        onClick={() => focusNode(c.id)}
                                        className="w-full flex items-center justify-between gap-2 text-left rounded-md px-1.5 py-0.5 hover:bg-[#b49cf5]/15 transition"
                                      >
                                        <span className="flex items-center gap-2 flex-1 min-w-0">
                                          <span className="w-1.5 h-1.5 rounded-full bg-[#b49cf5]/80 shrink-0"></span>
                                          <span className="font-mono break-all sm:truncate">{c.name}</span>
                                        </span>
                                        <span className="text-[10px] text-[#c4b2f7]/80 uppercase shrink-0">{c.type}</span>
                                      </button>
                                    </li>
                                  ))
                                }
                              </ul>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {activeTab === 'logic' && (
                      <div className="h-full flex flex-col">
                        <div className="flex items-center justify-between mb-3">
                          <h4 className="text-[10px] font-bold text-gray-500 uppercase tracking-widest flex items-center gap-2">
                            <div className="w-1.5 h-1.5 bg-[#5fd4c4] rounded-full"></div> Source code
                          </h4>
                          <span className="text-[10px] text-gray-500 font-mono bg-gray-900 px-2 py-0.5 rounded border border-gray-800">Read-Only</span>
                        </div>
                        
                        <CodeViewer
                          code={entityDetails.source_code || '// Source code could not be loaded or analyzed'}
                          filename={entityDetails.file_path.split('/').pop() || entityDetails.name}
                          startLine={entityDetails.start_line || 1}
                        />
                      </div>
                    )}
                  </motion.div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <DeleteImpactModal
          isOpen={deleteModalOpen}
          nodeName={deleteTargetInfo.name}
          nodeType={deleteTargetInfo.type}
          nodePath={deleteTargetInfo.path}
          subtreeCount={deleteTargetInfo.subtreeCount}
          loading={loadingDeleteImpact}
          report={deleteImpactData}
          onClose={() => {
            setDeleteModalOpen(false);
            setDeleteTargetId(null);
          }}
          onConfirmDelete={confirmDeleteNode}
          onAskAi={() => {
            const name = deleteTargetInfo.name || 'this node';
            const total = deleteImpactData?.total_impacted ?? 0;
            const summary = deleteImpactData?.summary || '';
            setDeleteModalOpen(false);
            focusCounterRef.current += 1;
            setAiPromptRequest({
              text: `Create a safe step-by-step refactoring and deletion plan for "${name}" (${deleteTargetInfo.type}${deleteTargetInfo.path ? ` in ${deleteTargetInfo.path}` : ''}). It currently affects ${total} dependent nodes. ${summary}`,
              nonce: focusCounterRef.current,
            });
          }}
          onGeneratePatch={() => {
            const tid = deleteTargetId;
            setDeleteModalOpen(false);
            if (tid) openRefactorPatch(tid, 'safe_remove');
          }}
          onFocusNode={(nodeId) => {
            setDeleteModalOpen(false);
            focusNode(nodeId);
          }}
        />

        <RefactorPatchModal
          isOpen={patchModalOpen}
          loading={loadingPatch}
          error={patchError}
          patch={patchData}
          onSelectMode={(mode) => {
            if (patchTargetId) openRefactorPatch(patchTargetId, mode);
          }}
          onClose={() => {
            setPatchModalOpen(false);
            setPatchTargetId(null);
            setPatchError(null);
          }}
        />

        {projectId && (
          <ShareProjectModal
            isOpen={shareModalOpen}
            projectId={projectId}
            projectName={projectMeta?.name || 'Architecture Map'}
            isPublic={Boolean(projectMeta?.is_public)}
            shareToken={projectMeta?.share_token || null}
            onClose={() => setShareModalOpen(false)}
            onUpdated={(next) =>
              setProjectMeta((prev) =>
                prev ? { ...prev, is_public: next.is_public, share_token: next.share_token } : prev
              )
            }
          />
        )}

        <ChatWidget
          projectId={projectId || null}
          shareToken={shareToken || null}
          contextEntityId={selectedNodeId}
          contextEntityLabel={selectedNodeData?.name ?? entityDetails?.name ?? null}
          contextEntityType={selectedNodeData?.type ?? entityDetails?.type ?? null}
          externalPrompt={aiPromptRequest}
        />
      </div>


      <style jsx global>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
          height: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: rgba(0, 0, 0, 0.2);
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.15);
          border-radius: 10px;
        }
        .react-flow__attribution { display: none !important; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: rgba(255, 255, 255, 0.3);
        }
      `}</style>
    </div>
  );
}
