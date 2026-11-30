'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { Activity, Code, GitMerge, FileText, ArrowLeft, Terminal, Network, X, Flame, Gauge, Download } from 'lucide-react';
import ArchitectureCanvas, { CanvasEdge, CanvasNode, EdgeRouteHint, FolderRegion } from '@/components/ArchitectureCanvas';
import UserMenu from '@/components/UserMenu';
import ChatWidget from '@/components/ChatWidget';
import GraphSearch, { SearchItem } from '@/components/GraphSearch';
import CodeViewer from '@/components/CodeViewer';

const NODE_W = 220;
const NODE_H = 64;
const ROOT_W = 340;
const ROOT_H = 92;
const GAP_X = 48;
const GAP_Y = 88;
const ROOT_GAP_Y = 136;
const SPINE_GUTTER = 30;

type Box = {
  id: string;
  w: number;
  h: number;
  count: number;
  isFolder: boolean;
  place: (x: number, y: number, out: Record<string, { x: number; y: number }>) => void;
};

// Packs child boxes into wrapped rows and records orthogonal tree-bus routing hints
// so folder-to-file connections branch neatly without crossing through sibling cards.
const packRows = (
  boxes: Box[],
  parentId?: string,
  gapY = GAP_Y,
  edgeRoutes?: Record<string, EdgeRouteHint>
) => {
  const area = boxes.reduce((a, b) => a + (b.w + GAP_X) * (b.h + gapY), 0);
  const widest = boxes.reduce((m, b) => Math.max(m, b.w), 0);
  const targetW = Math.max(widest, Math.sqrt(area * 2.5));
  const rows: { items: Box[]; w: number; h: number }[] = [];
  let row = { items: [] as Box[], w: 0, h: 0 };
  boxes.forEach((b) => {
    const nextW = row.items.length ? row.w + GAP_X + b.w : b.w;
    if (row.items.length && nextW > targetW) {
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
      r.items.forEach((b) => {
        if (parentId && edgeRoutes) {
          edgeRoutes[`${parentId}->${b.id}`] = {
            spineX,
            rowBusY: hasMultiRows ? rowBusY : parentBusY,
            parentBusY,
          };
        }
        b.place(cx, cy, out);
        cx += b.w + GAP_X;
      });
      cy += r.h + gapY;
    });
  };
  return { w, h, place };
};

// Lays out the containment hierarchy (root > folder > file > module > function/class) only.
// Call and import edges are drawn on top without distorting the tree layout.
const getLayoutedNodes = (nodes: any[], edges: any[]) => {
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

  const boxFor = (id: string): Box => {
    visiting.add(id);
    const node = nodeById.get(id);
    const isRoot = Boolean(node?.data?.isRoot);
    const isFolder = node?.data?.type === 'folder';
    const selfW = isRoot ? ROOT_W : NODE_W;
    const selfH = isRoot ? ROOT_H : NODE_H;
    const gapY = isRoot ? ROOT_GAP_Y : GAP_Y;

    const kids = (children[id] || []).filter((k) => !visiting.has(k));
    const self = (x: number, y: number, out: Record<string, { x: number; y: number }>) => {
      out[id] = { x, y };
    };
    if (!kids.length) {
      visiting.delete(id);
      return { id, w: selfW, h: selfH, count: 1, isFolder, place: self };
    }

    const childBoxes = kids.map(boxFor).sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      if (b.count !== a.count) return b.count - a.count;
      return a.id.localeCompare(b.id);
    });
    const totalCount = 1 + childBoxes.reduce((acc, cb) => acc + cb.count, 0);
    const block = packRows(childBoxes, id, gapY, edgeRoutes);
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
        self(x + (w - selfW) / 2, y, out);
        block.place(x + (w - block.w) / 2, y + selfH + gapY, out);

        if (isFolder) {
          const fullPath = String(node?.data?.full_path || node?.data?.name || '');
          const depth = fullPath ? fullPath.split('/').filter(Boolean).length : 1;
          if (depth <= 2) {
            folderRegions.push({
              id,
              label: fullPath || node?.data?.name || 'folder',
              depth,
              x: x - 14,
              y: y - 12,
              w: w + 28,
              h: totalH + 26,
              color: depth === 1 ? '#a5b4fc' : '#5eead4',
            });
          }
        }
      },
    };
  };

  const roots = nodes
    .filter((n) => !hasParent.has(n.id))
    .map((n) => boxFor(n.id))
    .sort((a, b) => (a.id === 'project-root' ? -1 : b.id === 'project-root' ? 1 : b.count - a.count));
  const positions: Record<string, { x: number; y: number }> = {};
  packRows(roots).place(0, 0, positions);

  // Outer regions render underneath inner nested regions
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

export default function ArchitecturePage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [allEdges, setAllEdges] = useState<any[]>([]);
  const [folderRegions, setFolderRegions] = useState<FolderRegion[]>([]);
  const [edgeRoutes, setEdgeRoutes] = useState<Record<string, EdgeRouteHint>>({});
  const [loading, setLoading] = useState(true);
  const [loadingStage, setLoadingStage] = useState('Downloading graph...');
  const [showLayers, setShowLayers] = useState({ containment: true, call: false, dependency: false });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ nodeId: string; nonce: number } | null>(null);
  const [searchItems, setSearchItems] = useState<SearchItem[]>([]);
  const [entityDetails, setEntityDetails] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'logic'>('overview');
  const [showHealth, setShowHealth] = useState(false);
  const [impactReport, setImpactReport] = useState<any>(null);
  const [simulatingImpact, setSimulatingImpact] = useState(false);
  const [typeFilter, setTypeFilter] = useState<'all' | 'file' | 'class' | 'function'>('all');
  const focusCounterRef = useRef(0);

  useEffect(() => {
    const fetchGraph = async () => {
      const token = localStorage.getItem('token');
      if (!token) return router.push('/login');
      
      try {
        const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
        const [res, projRes] = await Promise.all([
          fetch(`${apiBase}/api/projects/${params.id}/graph`, {
            headers: { 'Authorization': `Bearer ${token}` }, cache: 'no-store'
          }),
          fetch(`${apiBase}/api/projects/${params.id}`, {
            headers: { 'Authorization': `Bearer ${token}` }, cache: 'no-store'
          }),
        ]);

        if (res.ok) {
          const data = await res.json();
          const projData = projRes.ok ? await projRes.json() : null;
          const projectTitle = projData?.name || 'Repository Root';

          setLoadingStage(`Building layout for ${data.nodes.length} nodes...`);
          // Let the loading message paint before the (synchronous) layout runs
          await new Promise((r) => setTimeout(r, 30));

          const styledNodes: any[] = data.nodes.map((n: any) => {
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

          const rawEdges: any[] = [...data.edges];
          if (styledNodes.length > 0) {
            const targetSet = new Set(
              rawEdges.filter((e) => e.type === 'containment').map((e) => e.target)
            );
            const topRoots = styledNodes.filter((n) => !targetSet.has(n.id));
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
            topRoots.forEach((rootItem) => {
              rawEdges.push({
                id: `edge-contain-project-root-${rootItem.id}`,
                source: 'project-root',
                target: rootItem.id,
                type: 'containment',
              });
            });
          }

          const layout = getLayoutedNodes(styledNodes, rawEdges);
          setNodes(layout.layoutedNodes);
          setFolderRegions(layout.folderRegions);
          setEdgeRoutes(layout.edgeRoutes);
          setSearchItems(styledNodes.map((n: any) => ({ id: n.id, name: n.data.name, type: n.data.type })));
          setAllEdges(rawEdges);
        }
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    fetchGraph();
  }, [params.id, router, setNodes]);

  const renderedNodes = useMemo(() => {
    const depths = impactReport?.depths as Record<string, number> | undefined;
    return nodes.map((n) => {
      const depth = depths ? depths[n.id] : undefined;
      const isTarget = impactReport && n.id === impactReport.target_id;
      const matchesType = typeFilter === 'all' || n.data?.type === typeFilter;
      return {
        ...n,
        data: {
          ...n.data,
          showHealth,
          impactDepth: typeof depth === 'number' ? depth : null,
          dimmed: !matchesType || Boolean(impactReport && !isTarget && typeof depth !== 'number'),
        },
      };
    });
  }, [nodes, showHealth, impactReport, typeFilter]);

  // Static (non-animated, unfiltered) edges. Calls/imports are hidden by default and always
  // shown for the selected node, which keeps large graphs readable and fast to pan/zoom.
  const edges: CanvasEdge[] = useMemo(() => {
    const depths = impactReport?.depths as Record<string, number> | undefined;
    const visible = allEdges.filter((e: any) => {
      const touchesSelected = selectedNodeId && (e.source === selectedNodeId || e.target === selectedNodeId);
      const touchesImpact = Boolean(
        depths &&
          ((e.source === impactReport?.target_id || typeof depths[e.source] === 'number') &&
            (e.target === impactReport?.target_id || typeof depths[e.target] === 'number'))
      );
      return touchesSelected || touchesImpact || (showLayers as any)[e.type];
    });

    return visible.map((e: any) => {
      const isImpactEdge = Boolean(
        depths &&
          (e.source === impactReport?.target_id || typeof depths[e.source] === 'number') &&
          (e.target === impactReport?.target_id || typeof depths[e.target] === 'number') &&
          e.type !== 'containment'
      );
      const color = isImpactEdge ? '#fb7185' : EDGE_COLORS[e.type] || EDGE_COLORS.containment;
      const highlighted = isImpactEdge || (!!selectedNodeId && (e.source === selectedNodeId || e.target === selectedNodeId));
      const isStructure = e.type === 'containment';
      const base = isStructure ? 2.1 : 2.6;
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: e.type,
        color,
        strokeWidth: highlighted ? base + 1.6 : base,
        opacity: highlighted ? 1 : selectedNodeId || impactReport ? 0.32 : isStructure ? 0.72 : 0.92,
        dashed: e.type === 'dependency',
        highlighted,
        arrow: !isStructure,
        route: isStructure ? edgeRoutes[`${e.source}->${e.target}`] : undefined,
      };
    });
  }, [allEdges, showLayers, selectedNodeId, impactReport, edgeRoutes]);

  const handleNodeClick = useCallback(async (nodeId: string) => {
    setSelectedNodeId(nodeId);
    setEntityDetails(null);
    setActiveTab('overview');
    if (impactReport && impactReport.target_id !== nodeId && typeof impactReport.depths?.[nodeId] !== 'number') {
      setImpactReport(null);
    }

    if (nodeId === 'project-root') {
      const rootNode = nodes.find((n) => n.id === 'project-root');
      const childIds = new Set(
        allEdges.filter((e) => e.source === 'project-root' && e.type === 'containment').map((e) => e.target)
      );
      const topChildren = nodes
        .filter((n) => childIds.has(n.id))
        .map((n) => ({ id: n.id, name: n.data.name, type: n.data.type }));
      setEntityDetails({
        name: rootNode?.data?.name || 'Repository Root',
        type: 'repository',
        file_path: '/',
        start_line: 1,
        end_line: rootNode?.data?.filesCount || 1,
        callers: [],
        callees: topChildren,
        source_code: `// Repository overview: ${rootNode?.data?.filesCount ?? 0} files, ${rootNode?.data?.foldersCount ?? 0} folders, ${rootNode?.data?.entitiesCount ?? 0} entities.`,
      });
      return;
    }

    const token = localStorage.getItem('token');
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000'}/api/projects/${params.id}/entities/${nodeId}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        setEntityDetails(await res.json());
      }
    } catch(e) {
      console.error(e);
    }
  }, [params.id, impactReport, nodes, allEdges]);

  const handleNodePositionChange = useCallback((nodeId: string, pos: { x: number; y: number }) => {
    setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, position: pos } : n)));
  }, []);

  const selectedNodeData = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId)?.data ?? null,
    [nodes, selectedNodeId]
  );

  const runImpactSimulation = useCallback(async () => {
    if (!selectedNodeId) return;
    setSimulatingImpact(true);
    const token = localStorage.getItem('token');
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000'}/api/projects/${params.id}/entities/${selectedNodeId}/impact?max_depth=5`,
        { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
      );
      if (res.ok) {
        setImpactReport(await res.json());
      }
    } catch (e) {
      console.error(e);
    } finally {
      setSimulatingImpact(false);
    }
  }, [params.id, selectedNodeId]);

  const exportDiagram = useCallback((format: 'mermaid' | 'json') => {
    const safeId = (id: string) => id.replace(/[^A-Za-z0-9_]/g, '_');
    let content = '';
    let ext = 'json';
    let mime = 'application/json';
    if (format === 'mermaid') {
      ext = 'mmd';
      mime = 'text/plain;charset=utf-8';
      const lines = ['graph TD'];
      nodes.forEach((n) => {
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
      content = JSON.stringify({ nodes: nodes.map((n) => ({ id: n.id, ...n.data })), edges: allEdges }, null, 2);
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `architecture-${params.id.slice(0, 8)}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }, [nodes, allEdges, params.id]);

  // Search result picked: zoom to the node, select it and open its details panel
  const focusNode = useCallback((id: string) => {
    focusCounterRef.current += 1;
    setFocusRequest({ nodeId: id, nonce: focusCounterRef.current });
    handleNodeClick(id);
  }, [handleNodeClick]);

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

  return (
    <div className="h-screen bg-transparent flex flex-col font-sans text-gray-200 overflow-hidden relative">
            
      <header className="px-5 py-3 border-b border-white/10 bg-slate-950/95 z-10 flex justify-between items-center relative">
        <div className="flex items-center gap-4">
          <div className="w-9 h-9 bg-indigo-600 rounded-lg flex items-center justify-center">
            <Network size={18} className="text-white" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white tracking-tight">Architecture map</h1>
            <p className="text-slate-400 text-xs mt-0.5">Structure, calls and imports of this codebase</p>
          </div>
        </div>
        <div className="flex-1 flex justify-center px-6">
          <GraphSearch items={searchItems} onPick={focusNode} projectId={params.id} />
        </div>
        <div className="flex items-center gap-2">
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
          <button
            onClick={() => router.push(`/projects/${params.id}`)}
            className="flex items-center gap-2 text-sm font-medium text-gray-300 bg-gray-800/80 hover:bg-gray-700 hover:text-white px-4 py-2 rounded-lg transition-all border border-gray-700 shadow-sm"
          >
            <ArrowLeft size={16} /> Back to project
          </button>
          <UserMenu />
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden relative z-10">
        <div className="flex-1 relative">
          <ArchitectureCanvas
            nodes={renderedNodes}
            edges={edges}
            folderRegions={folderRegions}
            selectedNodeId={selectedNodeId}
            focusRequest={focusRequest}
            hasRightDrawer={Boolean(selectedNodeId)}
            onNodeClick={handleNodeClick}
            onPaneClick={() => { setSelectedNodeId(null); setImpactReport(null); }}
            onNodePositionChange={handleNodePositionChange}
          />

          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 bg-gray-950/90 border border-gray-800 rounded-full px-3 py-1.5 text-xs">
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
              onClick={() => setShowHealth((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${showHealth ? 'border-amber-400/60 bg-amber-500/15 text-amber-200' : 'border-transparent text-gray-500 hover:text-gray-300'}`}
              title="Highlight PageRank and Instability metrics"
            >
              <Gauge size={12} />
              Health
            </button>
            <span className="h-3.5 w-px bg-gray-800 hidden sm:inline-block" />
            <div className="hidden sm:flex items-center gap-1">
              {(['all', 'file', 'class', 'function'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTypeFilter(t)}
                  className={`px-2 py-0.5 rounded-full capitalize ${typeFilter === t ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/40' : 'text-gray-500 hover:text-gray-300'}`}
                >
                  {t}
                </button>
              ))}
            </div>
            {impactReport && (
              <button
                onClick={() => setImpactReport(null)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-full border border-rose-500/50 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
              >
                <X size={12} /> Clear impact
              </button>
            )}
            <span className="text-gray-500 pl-1 hidden md:inline">Click a node to see its links</span>
          </div>
        </div>

        <AnimatePresence>
          {selectedNodeId && (
            <motion.div 
              initial={{ x: '100%', opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: '100%', opacity: 0 }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="absolute right-0 top-0 w-1/3 h-full bg-gray-950/95 border-l border-gray-800 shadow-[-20px_0_40px_rgba(0,0,0,0.5)] flex flex-col z-20"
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
                <button 
                  onClick={() => setSelectedNodeId(null)}
                  className="text-gray-500 hover:text-white p-2 rounded-lg bg-gray-900 border border-gray-800 transition-colors hover:bg-gray-800"
                >
                  ✕
                </button>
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

              <div className="p-5 flex-1 overflow-y-auto custom-scrollbar">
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
                            <FileText size={16} className="text-gray-500" />
                            <span className="font-mono bg-gray-950 px-2 py-1 rounded text-xs border border-gray-800 truncate" title={entityDetails.file_path}>
                              {entityDetails.file_path}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 text-sm text-gray-400 mt-3">
                            <Code size={16} className="text-gray-500" />
                            <span>Lines: <span className="text-white font-mono">{entityDetails.start_line}</span> to <span className="text-white font-mono">{entityDetails.end_line}</span></span>
                          </div>
                          <div className="flex items-center gap-3 text-sm text-gray-400 mt-3">
                            <GitMerge size={16} className="text-gray-500" />
                            <span>Type: <span className="text-white font-mono capitalize">{entityDetails.type}</span></span>
                          </div>
                          {selectedNodeData && typeof selectedNodeData.pagerank === 'number' && (
                            <div className="mt-4 pt-3 border-t border-gray-800/80 grid grid-cols-4 gap-2 text-center">
                              <div className="bg-gray-950/70 rounded-lg p-2 border border-gray-800/70">
                                <div className="text-[10px] text-gray-500 uppercase">PageRank</div>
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

                        {selectedNodeId !== 'project-root' && (
                        <div className="bg-gray-900/50 p-4 rounded-xl border border-gray-800/80 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <h4 className="text-xs font-semibold text-white flex items-center gap-1.5">
                                <Flame size={14} className="text-rose-400" /> Blast Radius Simulator
                              </h4>
                              <p className="text-[11px] text-gray-400 mt-0.5">See all upstream components affected by editing this node.</p>
                            </div>
                            <button
                              onClick={runImpactSimulation}
                              disabled={simulatingImpact}
                              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 border border-rose-500/40 hover:bg-rose-500/30 transition disabled:opacity-50 shrink-0"
                            >
                              {simulatingImpact ? 'Simulating…' : 'Simulate Impact'}
                            </button>
                          </div>

                          {impactReport && (
                            <div className="pt-2 border-t border-gray-800/80 space-y-2.5">
                              <div className="flex items-center justify-between text-xs">
                                <span className="text-gray-300">
                                  Impacted: <strong className="text-white">{impactReport.total_impacted}</strong> nodes across{' '}
                                  <strong className="text-white">{impactReport.affected_files_count}</strong> files
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                    impactReport.risk_level === 'CRITICAL' || impactReport.risk_level === 'HIGH'
                                      ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                                      : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                  }`}
                                >
                                  {impactReport.risk_level} RISK
                                </span>
                              </div>
                              {impactReport.impacted_nodes?.length > 0 && (
                                <ul className="max-h-36 overflow-y-auto space-y-1 text-xs custom-scrollbar">
                                  {impactReport.impacted_nodes.map((imp: any) => (
                                    <li key={imp.id}>
                                      <button
                                        onClick={() => focusNode(imp.id)}
                                        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-gray-950/60 hover:bg-gray-800/80 text-left transition"
                                      >
                                        <span className="font-mono text-gray-200 truncate">{imp.name}</span>
                                        <span className="text-[10px] text-rose-300 shrink-0 ml-2">{imp.depth} hop{imp.depth > 1 ? 's' : ''}</span>
                                      </button>
                                    </li>
                                  ))}
                                </ul>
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
                              <span className="text-[10px] font-bold text-[#7cc4f5] uppercase block mb-2 tracking-wider">Calls</span>
                              <ul className="text-sm space-y-2 text-gray-300">
                                {entityDetails.callees.length === 0 ? <li className="text-gray-600 italic font-mono text-xs">No outgoing calls detected</li> :
                                  entityDetails.callees.map((c: any) => (
                                    <li key={c.id}>
                                      <button
                                        onClick={() => focusNode(c.id)}
                                        className="w-full flex items-center justify-between gap-2 text-left rounded-md px-1.5 py-0.5 hover:bg-[#7cc4f5]/15 transition"
                                      >
                                        <span className="flex items-center gap-2 min-w-0">
                                          <span className="w-1.5 h-1.5 rounded-full bg-[#7cc4f5]/80 shrink-0"></span>
                                          <span className="font-mono truncate">{c.name}</span>
                                        </span>
                                        <span className="text-[10px] text-[#7cc4f5]/80 uppercase">{c.type}</span>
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
                                        <span className="flex items-center gap-2 min-w-0">
                                          <span className="w-1.5 h-1.5 rounded-full bg-[#b49cf5]/80 shrink-0"></span>
                                          <span className="font-mono truncate">{c.name}</span>
                                        </span>
                                        <span className="text-[10px] text-[#c4b2f7]/80 uppercase">{c.type}</span>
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

        <ChatWidget projectId={params.id} contextEntityId={selectedNodeId} />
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
