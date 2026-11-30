'use client';

import React, { useEffect, useRef, useState } from 'react';
import { LocateFixed, Map as MapIcon, Minus, Plus } from 'lucide-react';

export type CanvasNode = {
  id: string;
  position: { x: number; y: number };
  width?: number;
  height?: number;
  data: {
    type: string;
    name: string;
    dimmed?: boolean;
    showHealth?: boolean;
    impactDepth?: number | null;
    instability?: number;
    pagerank?: number;
    ca?: number;
    ce?: number;
    [key: string]: unknown;
  };
};

export type CanvasEdge = {
  id: string;
  source: string;
  target: string;
  type: string;
  color: string;
  strokeWidth: number;
  opacity: number;
  dashed?: boolean;
  highlighted?: boolean;
  arrow?: boolean;
};

type Camera = { x: number; y: number; zoom: number };

type Props = {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  selectedNodeId: string | null;
  focusRequest: { nodeId: string; nonce: number } | null;
  hasRightDrawer?: boolean;
  onNodeClick: (nodeId: string) => void;
  onPaneClick: () => void;
  onNodePositionChange?: (nodeId: string, pos: { x: number; y: number }) => void;
};

const DEFAULT_W = 220;
const DEFAULT_H = 64;
const MIN_ZOOM = 0.02;
const MAX_ZOOM = 2.5;

const TYPE_STYLES: Record<string, { c1: string; c2: string; minimap: string }> = {
  folder: { c1: '#c9a85a', c2: '#f3dfa2', minimap: '#f3dfa2' },
  file: { c1: '#2fa89a', c2: '#5fd4c4', minimap: '#5fd4c4' },
  module: { c1: '#5a5ee8', c2: '#8187ff', minimap: '#8187ff' },
  class: { c1: '#3f8fd6', c2: '#7cc4f5', minimap: '#7cc4f5' },
  function: { c1: '#8a74e8', c2: '#b49cf5', minimap: '#b49cf5' },
};

function drawRoundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + '…').width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${text.slice(0, lo)}…` : '…';
}

function drawTypeGlyph(ctx: CanvasRenderingContext2D, type: string, cx: number, cy: number) {
  ctx.save();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (type === 'folder') {
    ctx.moveTo(cx - 6, cy - 3);
    ctx.lineTo(cx - 2, cy - 3);
    ctx.lineTo(cx, cy - 1);
    ctx.lineTo(cx + 6, cy - 1);
    ctx.lineTo(cx + 6, cy + 5);
    ctx.lineTo(cx - 6, cy + 5);
    ctx.closePath();
  } else if (type === 'file') {
    ctx.moveTo(cx - 4, cy - 6);
    ctx.lineTo(cx + 1, cy - 6);
    ctx.lineTo(cx + 5, cy - 2);
    ctx.lineTo(cx + 5, cy + 6);
    ctx.lineTo(cx - 4, cy + 6);
    ctx.closePath();
  } else if (type === 'module') {
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx + 6, cy - 2);
    ctx.lineTo(cx, cy + 2);
    ctx.lineTo(cx - 6, cy - 2);
    ctx.closePath();
    ctx.moveTo(cx - 6, cy + 2);
    ctx.lineTo(cx, cy + 6);
    ctx.lineTo(cx + 6, cy + 2);
  } else if (type === 'class') {
    ctx.rect(cx - 5, cy - 5, 10, 10);
    ctx.moveTo(cx - 5, cy);
    ctx.lineTo(cx + 5, cy);
  } else {
    ctx.moveTo(cx - 2, cy - 4);
    ctx.lineTo(cx - 6, cy);
    ctx.lineTo(cx - 2, cy + 4);
    ctx.moveTo(cx + 2, cy - 4);
    ctx.lineTo(cx + 6, cy);
    ctx.lineTo(cx + 2, cy + 4);
  }
  ctx.stroke();
  ctx.restore();
}

export default function ArchitectureCanvas({
  nodes,
  edges,
  selectedNodeId,
  focusRequest,
  hasRightDrawer = false,
  onNodeClick,
  onPaneClick,
  onNodePositionChange,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);

  const [showMinimap, setShowMinimap] = useState(true);
  const [cursorStyle, setCursorStyle] = useState<'grab' | 'grabbing' | 'pointer'>('grab');
  const [hoverTip, setHoverTip] = useState<{ x: number; y: number; name: string; type: string } | null>(null);

  // Latest props in refs so RAF render loop never re-binds listeners
  const nodesRef = useRef<CanvasNode[]>(nodes);
  const edgesRef = useRef<CanvasEdge[]>(edges);
  const selectedRef = useRef<string | null>(selectedNodeId);
  const hasDrawerRef = useRef<boolean>(hasRightDrawer);
  const showMinimapRef = useRef<boolean>(showMinimap);

  const nodeMapRef = useRef<Map<string, CanvasNode>>(new Map());
  const boundsRef = useRef({ minX: 0, minY: 0, maxX: 1000, maxY: 600 });
  const hoveredIdRef = useRef<string | null>(null);

  const camRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const targetCamRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const sizeRef = useRef<{ w: number; h: number }>({ w: 1200, h: 800 });
  const hasInitializedFitRef = useRef(false);
  const rafRef = useRef<number>(0);

  const onNodeClickRef = useRef(onNodeClick);
  const onPaneClickRef = useRef(onPaneClick);
  const onPosChangeRef = useRef(onNodePositionChange);
  onNodeClickRef.current = onNodeClick;
  onPaneClickRef.current = onPaneClick;
  onPosChangeRef.current = onNodePositionChange;

  selectedRef.current = selectedNodeId;
  hasDrawerRef.current = hasRightDrawer;
  showMinimapRef.current = showMinimap;

  const scheduleFrameRef = useRef<() => void>(() => {});

  const computeFitCamera = (instant: boolean) => {
    const { w, h } = sizeRef.current;
    const b = boundsRef.current;
    const availW = hasDrawerRef.current && w > 900 ? w * 0.66 : w;
    const contentW = Math.max(1, b.maxX - b.minX);
    const contentH = Math.max(1, b.maxY - b.minY);
    const pad = 48;
    const z = Math.min(1.15, Math.max(MIN_ZOOM, Math.min((availW - pad * 2) / contentW, (h - pad * 2) / contentH)));
    const next: Camera = {
      x: (availW - contentW * z) / 2 - b.minX * z,
      y: (h - contentH * z) / 2 - b.minY * z,
      zoom: z,
    };
    targetCamRef.current = next;
    if (instant) {
      camRef.current = { ...next };
    }
    scheduleFrameRef.current();
  };

  // Index nodes & compute world bounds whenever nodes change
  useEffect(() => {
    nodesRef.current = nodes;
    const map = new Map<string, CanvasNode>();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      map.set(n.id, n);
      const nw = n.width ?? DEFAULT_W;
      const nh = n.height ?? DEFAULT_H;
      if (n.position.x < minX) minX = n.position.x;
      if (n.position.y < minY) minY = n.position.y;
      if (n.position.x + nw > maxX) maxX = n.position.x + nw;
      if (n.position.y + nh > maxY) maxY = n.position.y + nh;
    }
    nodeMapRef.current = map;
    if (nodes.length > 0) {
      boundsRef.current = { minX, minY, maxX, maxY };
      if (!hasInitializedFitRef.current) {
        hasInitializedFitRef.current = true;
        computeFitCamera(true);
      }
    }
    scheduleFrameRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes]);

  useEffect(() => {
    edgesRef.current = edges;
    scheduleFrameRef.current();
  }, [edges]);

  useEffect(() => {
    scheduleFrameRef.current();
  }, [selectedNodeId, showMinimap]);

  // Smooth camera glide when focusing a node from Search / Connections / Impact
  useEffect(() => {
    if (!focusRequest) return;
    const n = nodeMapRef.current.get(focusRequest.nodeId);
    if (!n) return;
    const { w, h } = sizeRef.current;
    const nw = n.width ?? DEFAULT_W;
    const nh = n.height ?? DEFAULT_H;
    const availW = w > 900 ? w * 0.66 : w;
    const zoom = 1.08;
    targetCamRef.current = {
      x: availW / 2 - (n.position.x + nw / 2) * zoom,
      y: h / 2 - (n.position.y + nh / 2) * zoom,
      zoom,
    };
    scheduleFrameRef.current();
  }, [focusRequest]);

  // Main render + ResizeObserver + non-passive wheel zoom setup
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      sizeRef.current = { w, h };
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;

      const mm = minimapRef.current;
      if (mm) {
        const mw = 168;
        const mh = 112;
        mm.width = Math.floor(mw * dpr);
        mm.height = Math.floor(mh * dpr);
        mm.style.width = `${mw}px`;
        mm.style.height = `${mh}px`;
      }
      scheduleFrame();
    };

    const drawArrowhead = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      color: string,
      size: number
    ) => {
      const angle = Math.atan2(y2 - y1, x2 - x1);
      ctx.save();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - size * Math.cos(angle - Math.PI / 6), y2 - size * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(x2 - size * Math.cos(angle + Math.PI / 6), y2 - size * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const drawMinimap = (cam: Camera, vw: number, vh: number) => {
      const mm = minimapRef.current;
      if (!mm || !showMinimapRef.current) return;
      const mctx = mm.getContext('2d');
      if (!mctx) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const mw = 168;
      const mh = 112;
      mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      mctx.clearRect(0, 0, mw, mh);

      const b = boundsRef.current;
      const bw = Math.max(1, b.maxX - b.minX);
      const bh = Math.max(1, b.maxY - b.minY);
      const pad = 8;
      const scale = Math.min((mw - pad * 2) / bw, (mh - pad * 2) / bh);
      const ox = (mw - bw * scale) / 2 - b.minX * scale;
      const oy = (mh - bh * scale) / 2 - b.minY * scale;

      for (const n of nodesRef.current) {
        const palette = TYPE_STYLES[n.data?.type] || TYPE_STYLES.function;
        mctx.fillStyle = palette.minimap;
        mctx.globalAlpha = n.data?.dimmed ? 0.2 : 0.85;
        const x = ox + n.position.x * scale;
        const y = oy + n.position.y * scale;
        const nw = Math.max(2, (n.width ?? DEFAULT_W) * scale);
        const nh = Math.max(2, (n.height ?? DEFAULT_H) * scale);
        mctx.fillRect(x, y, nw, nh);
      }
      mctx.globalAlpha = 1;

      // Viewport indicator frame
      const vx1 = -cam.x / cam.zoom;
      const vy1 = -cam.y / cam.zoom;
      const vx2 = (vw - cam.x) / cam.zoom;
      const vy2 = (vh - cam.y) / cam.zoom;
      const rx = ox + vx1 * scale;
      const ry = oy + vy1 * scale;
      const rw = (vx2 - vx1) * scale;
      const rh = (vy2 - vy1) * scale;
      mctx.strokeStyle = '#a8adff';
      mctx.lineWidth = 1.25;
      mctx.fillStyle = 'rgba(129, 135, 255, 0.14)';
      mctx.fillRect(rx, ry, rw, rh);
      mctx.strokeRect(rx, ry, rw, rh);
    };

    const drawScene = () => {
      const { w: vw, h: vh } = sizeRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cam = camRef.current;
      const zoom = cam.zoom;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, vw, vh);

      // Subtle spatial grid dots directly in world transform (skip when too dense)
      if (zoom >= 0.25) {
        const gridStep = zoom < 0.5 ? 56 : 28;
        const screenStep = gridStep * zoom;
        if (screenStep >= 10) {
          const startX = ((cam.x % screenStep) + screenStep) % screenStep;
          const startY = ((cam.y % screenStep) + screenStep) % screenStep;
          ctx.fillStyle = 'rgba(148, 163, 184, 0.15)';
          ctx.beginPath();
          for (let gx = startX; gx < vw; gx += screenStep) {
            for (let gy = startY; gy < vh; gy += screenStep) {
              ctx.rect(gx, gy, 1.3, 1.3);
            }
          }
          ctx.fill();
        }
      }

      // World transform
      ctx.save();
      ctx.translate(cam.x, cam.y);
      ctx.scale(zoom, zoom);

      const invZ = 1 / zoom;
      const margin = 120 * invZ;
      const visMinX = -cam.x * invZ - margin;
      const visMinY = -cam.y * invZ - margin;
      const visMaxX = (vw - cam.x) * invZ + margin;
      const visMaxY = (vh - cam.y) * invZ + margin;

      const nodeMap = nodeMapRef.current;
      const allEdges = edgesRef.current;

      // Batch non-highlighted edges by visual style so 4,000+ edges stroke in a few GPU batches
      const buckets = new Map<
        string,
        {
          color: string;
          width: number;
          opacity: number;
          dashed: boolean;
          arrow: boolean;
          segments: [number, number, number, number][];
        }
      >();
      const topEdges: { sx: number; sy: number; tx: number; ty: number; edge: CanvasEdge }[] = [];

      for (const e of allEdges) {
        const sNode = nodeMap.get(e.source);
        const tNode = nodeMap.get(e.target);
        if (!sNode || !tNode) continue;
        const sw = sNode.width ?? DEFAULT_W;
        const sh = sNode.height ?? DEFAULT_H;
        const tw = tNode.width ?? DEFAULT_W;
        const sx = sNode.position.x + sw / 2;
        const sy = sNode.position.y + sh;
        const tx = tNode.position.x + tw / 2;
        const ty = tNode.position.y;

        if (
          Math.max(sx, tx) < visMinX ||
          Math.min(sx, tx) > visMaxX ||
          Math.max(sy, ty) < visMinY ||
          Math.min(sy, ty) > visMaxY
        ) {
          continue;
        }

        if (e.highlighted) {
          topEdges.push({ sx, sy, tx, ty, edge: e });
          continue;
        }
        const key = `${e.color}|${e.strokeWidth}|${e.opacity}|${e.dashed ? 1 : 0}|${e.arrow ? 1 : 0}`;
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = {
            color: e.color,
            width: e.strokeWidth,
            opacity: e.opacity,
            dashed: Boolean(e.dashed),
            arrow: Boolean(e.arrow),
            segments: [],
          };
          buckets.set(key, bucket);
        }
        bucket.segments.push([sx, sy, tx, ty]);
      }

      const curveControlTarget = (sx: number, sy: number, tx: number, ty: number): [number, number] => {
        if (zoom < 0.35 || Math.abs(tx - sx) < 4) return [sx, sy];
        const dy = Math.max(24, Math.abs(ty - sy) * 0.45);
        return [tx, ty - dy];
      };

      const drawCurvedSegment = (sx: number, sy: number, tx: number, ty: number) => {
        ctx.moveTo(sx, sy);
        if (zoom < 0.35 || Math.abs(tx - sx) < 4) {
          ctx.lineTo(tx, ty);
        } else {
          const dy = Math.max(24, Math.abs(ty - sy) * 0.45);
          ctx.bezierCurveTo(sx, sy + dy, tx, ty - dy, tx, ty);
        }
      };

      buckets.forEach((b) => {
        ctx.save();
        ctx.strokeStyle = b.color;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const minScreenPx = b.width >= 2.4 ? 2.1 : 1.65;
        ctx.lineWidth = Math.max(b.width, minScreenPx * invZ);
        ctx.globalAlpha = b.opacity;
        if (b.dashed && zoom >= 0.3) ctx.setLineDash([7, 5]);
        ctx.beginPath();
        for (const [sx, sy, tx, ty] of b.segments) {
          drawCurvedSegment(sx, sy, tx, ty);
        }
        ctx.stroke();

        if (b.arrow && zoom >= 0.25 && b.segments.length <= 500) {
          ctx.setLineDash([]);
          const arrowSize = Math.min(20, Math.max(9, 9 * invZ));
          for (const [sx, sy, tx, ty] of b.segments) {
            const [cx, cy] = curveControlTarget(sx, sy, tx, ty);
            drawArrowhead(cx, cy, tx, ty, b.color, arrowSize);
          }
        }
        ctx.restore();
      });

      for (const { sx, sy, tx, ty, edge } of topEdges) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        // Soft outer glow halo so highlighted dependency/call lines stand out sharply
        ctx.strokeStyle = edge.color;
        ctx.lineWidth = Math.max(edge.strokeWidth * 2.3, 6 * invZ);
        ctx.globalAlpha = 0.25;
        ctx.beginPath();
        drawCurvedSegment(sx, sy, tx, ty);
        ctx.stroke();

        // Bold crisp core line
        ctx.lineWidth = Math.max(edge.strokeWidth, 3.0 * invZ);
        ctx.globalAlpha = edge.opacity;
        if (edge.dashed) ctx.setLineDash([7, 5]);
        ctx.beginPath();
        drawCurvedSegment(sx, sy, tx, ty);
        ctx.stroke();

        ctx.setLineDash([]);
        // Clear port dots at source bottom and target top
        const portR = Math.min(8, Math.max(3.2, 3.4 * invZ));
        ctx.fillStyle = edge.color;
        ctx.beginPath();
        ctx.arc(sx, sy, portR, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(tx, ty, portR * 0.85, 0, Math.PI * 2);
        ctx.fill();

        if (edge.arrow && zoom >= 0.16) {
          const [cx, cy] = curveControlTarget(sx, sy, tx, ty);
          const arrowSize = Math.min(24, Math.max(11, 11 * invZ));
          drawArrowhead(cx, cy, tx, ty, edge.color, arrowSize);
        }
        ctx.restore();
      }

      // Nodes with semantic zoom Level-of-Detail (LOD)
      const selId = selectedRef.current;
      const hovId = hoveredIdRef.current;
      const lod = zoom < 0.22 ? 0 : zoom < 0.45 ? 1 : 2;
      const invLine = Math.max(1, invZ);

      for (const n of nodesRef.current) {
        const nx = n.position.x;
        const ny = n.position.y;
        const nw = n.width ?? DEFAULT_W;
        const nh = n.height ?? DEFAULT_H;

        if (nx + nw < visMinX || nx > visMaxX || ny + nh < visMinY || ny > visMaxY) {
          continue;
        }

        const data = n.data;
        const palette = TYPE_STYLES[data.type] || TYPE_STYLES.function;
        const isSelected = n.id === selId;
        const isHovered = n.id === hovId;
        const impactDepth = typeof data.impactDepth === 'number' ? data.impactDepth : null;
        const instability = typeof data.instability === 'number' ? data.instability : 0;
        const pagerank = typeof data.pagerank === 'number' ? data.pagerank : 0;

        let borderColor = 'rgba(255, 255, 255, 0.12)';
        let borderW = 1;
        if (impactDepth === 1) {
          borderColor = '#f43f5e';
          borderW = 2;
        } else if (impactDepth !== null && impactDepth >= 2) {
          borderColor = '#fbbf24';
          borderW = 2;
        } else if (isSelected) {
          borderColor = '#a8adff';
          borderW = 2;
        } else if (isHovered) {
          borderColor = 'rgba(255, 255, 255, 0.36)';
          borderW = 1.5;
        } else if (data.showHealth && data.type !== 'folder' && data.type !== 'file') {
          if (instability >= 0.7) borderColor = 'rgba(251, 113, 133, 0.75)';
          else if (pagerank >= 0.5) borderColor = 'rgba(252, 211, 77, 0.75)';
        }

        ctx.save();
        if (data.dimmed) ctx.globalAlpha = 0.28;

        if (lod === 0) {
          // Ultra-fast overview block
          ctx.fillStyle = '#0d1430';
          ctx.fillRect(nx, ny, nw, nh);
          ctx.fillStyle = palette.c2;
          ctx.fillRect(nx, ny, 14, nh);
          ctx.strokeStyle = isSelected || impactDepth !== null ? borderColor : 'rgba(255,255,255,0.16)';
          ctx.lineWidth = (isSelected ? 2.5 : 1) * invLine;
          ctx.strokeRect(nx, ny, nw, nh);
          ctx.restore();
          continue;
        }

        // LOD 1 & LOD 2 rounded card
        drawRoundRectPath(ctx, nx, ny, nw, nh, 12);
        ctx.fillStyle = '#0d1430';
        ctx.fill();
        ctx.lineWidth = borderW;
        ctx.strokeStyle = borderColor;
        ctx.stroke();

        if (lod === 1) {
          // Medium zoom: clean accent chip + single-line label
          drawRoundRectPath(ctx, nx + 12, ny + 18, 8, 28, 4);
          ctx.fillStyle = palette.c2;
          ctx.fill();
          ctx.font = '600 13px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
          ctx.fillStyle = '#f1f5f9';
          ctx.textBaseline = 'middle';
          ctx.fillText(fitText(ctx, data.name || '', nw - 38), nx + 28, ny + nh / 2);
          ctx.restore();
          continue;
        }

        // LOD 2: Full crisp detail card
        drawRoundRectPath(ctx, nx + 14, ny + 15, 34, 34, 8);
        const grad = ctx.createLinearGradient(nx + 14, ny + 15, nx + 48, ny + 49);
        grad.addColorStop(0, palette.c1);
        grad.addColorStop(1, palette.c2);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.18)';
        ctx.lineWidth = 1;
        ctx.stroke();
        drawTypeGlyph(ctx, data.type, nx + 31, ny + 32);

        // Type label
        ctx.font = '700 10px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillStyle = '#94a3b8';
        ctx.textBaseline = 'top';
        ctx.fillText((data.type || 'node').toUpperCase(), nx + 58, ny + 14);

        // Entity name
        ctx.font = '600 13.5px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillStyle = '#f1f5f9';
        ctx.fillText(fitText(ctx, data.name || '', nw - 82), nx + 58, ny + 30);

        // Status / Impact / PR badge
        if (impactDepth !== null) {
          const pillBg = impactDepth === 1 ? 'rgba(244, 63, 94, 0.22)' : 'rgba(245, 158, 11, 0.22)';
          const pillFg = impactDepth === 1 ? '#fda4af' : '#fcd34d';
          drawRoundRectPath(ctx, nx + nw - 32, ny + 8, 24, 16, 4);
          ctx.fillStyle = pillBg;
          ctx.fill();
          ctx.font = '700 9px ui-monospace, SFMono-Regular, monospace';
          ctx.fillStyle = pillFg;
          ctx.textBaseline = 'middle';
          ctx.fillText(`${impactDepth}h`, nx + nw - 26, ny + 16);
        } else if (data.showHealth && data.type !== 'folder' && data.type !== 'file') {
          const label = `PR ${Math.round(pagerank * 100)}`;
          drawRoundRectPath(ctx, nx + nw - 44, ny + 8, 36, 16, 4);
          ctx.fillStyle = 'rgba(255,255,255,0.06)';
          ctx.fill();
          ctx.font = '600 9px ui-monospace, SFMono-Regular, monospace';
          ctx.fillStyle = '#cbd5e1';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, nx + nw - 40, ny + 16);
        } else if (data.type !== 'folder' && data.type !== 'file' && data.type !== 'module') {
          ctx.beginPath();
          ctx.arc(nx + nw - 12, ny + 13, 3, 0, Math.PI * 2);
          ctx.fillStyle = '#4ade80';
          ctx.fill();
        }

        ctx.restore();
      }

      ctx.restore();
      drawMinimap(cam, vw, vh);
    };

    const tick = () => {
      rafRef.current = 0;
      const cam = camRef.current;
      const tgt = targetCamRef.current;
      const dx = tgt.x - cam.x;
      const dy = tgt.y - cam.y;
      const dz = tgt.zoom - cam.zoom;
      const settling = Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1 || Math.abs(dz) > 0.0002;

      if (settling) {
        const alpha = 0.28;
        cam.x += dx * alpha;
        cam.y += dy * alpha;
        cam.zoom += dz * alpha;
      } else {
        cam.x = tgt.x;
        cam.y = tgt.y;
        cam.zoom = tgt.zoom;
      }

      drawScene();
      if (settling) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    const scheduleFrame = () => {
      if (!rafRef.current) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    scheduleFrameRef.current = scheduleFrame;

    // Wheel & trackpad pinch-zoom handler (non-passive so browser never zooms page or rubber-bands)
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 28;
      else if (e.deltaMode === 2) dy *= 240;

      // Trackpad pinch gestures set ctrlKey=true with smaller deltaY increments
      const sensitivity = e.ctrlKey ? 0.011 : 0.0024;
      const factor = Math.exp(-dy * sensitivity);

      const tgt = targetCamRef.current;
      const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, tgt.zoom * factor));
      if (nextZoom === tgt.zoom) return;

      const worldX = (mx - tgt.x) / tgt.zoom;
      const worldY = (my - tgt.y) / tgt.zoom;
      tgt.x = mx - worldX * nextZoom;
      tgt.y = my - worldY * nextZoom;
      tgt.zoom = nextZoom;
      setHoverTip((prev) => (prev ? null : prev));
      scheduleFrame();
    };

    const hitTest = (sx: number, sy: number): CanvasNode | null => {
      const cam = camRef.current;
      const wx = (sx - cam.x) / cam.zoom;
      const wy = (sy - cam.y) / cam.zoom;
      const list = nodesRef.current;
      for (let i = list.length - 1; i >= 0; i--) {
        const n = list[i];
        const nw = n.width ?? DEFAULT_W;
        const nh = n.height ?? DEFAULT_H;
        if (wx >= n.position.x && wx <= n.position.x + nw && wy >= n.position.y && wy <= n.position.y + nh) {
          return n;
        }
      }
      return null;
    };

    let draggingMode: 'none' | 'pan' | 'node' = 'none';
    let dragNode: CanvasNode | null = null;
    let startClientX = 0;
    let startClientY = 0;
    let lastClientX = 0;
    let lastClientY = 0;
    let movedDist = 0;

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      startClientX = lastClientX = e.clientX;
      startClientY = lastClientY = e.clientY;
      movedDist = 0;

      const hit = hitTest(sx, sy);
      if (hit) {
        draggingMode = 'node';
        dragNode = hit;
      } else {
        draggingMode = 'pan';
        dragNode = null;
        setCursorStyle('grabbing');
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (draggingMode === 'pan') {
        const dx = e.clientX - lastClientX;
        const dy = e.clientY - lastClientY;
        lastClientX = e.clientX;
        lastClientY = e.clientY;
        movedDist += Math.hypot(dx, dy);
        camRef.current.x += dx;
        camRef.current.y += dy;
        targetCamRef.current.x = camRef.current.x;
        targetCamRef.current.y = camRef.current.y;
        setHoverTip(null);
        scheduleFrame();
        return;
      }

      if (draggingMode === 'node' && dragNode) {
        const dx = e.clientX - lastClientX;
        const dy = e.clientY - lastClientY;
        lastClientX = e.clientX;
        lastClientY = e.clientY;
        movedDist += Math.hypot(dx, dy);
        if (movedDist > 4) {
          dragNode.position.x += dx / camRef.current.zoom;
          dragNode.position.y += dy / camRef.current.zoom;
          setHoverTip(null);
          scheduleFrame();
        }
        return;
      }

      // Hover detection when idle (update React tooltip only when hovered node changes)
      const hit = hitTest(sx, sy);
      const nextId = hit ? hit.id : null;
      if (hoveredIdRef.current !== nextId) {
        hoveredIdRef.current = nextId;
        setCursorStyle(hit ? 'pointer' : 'grab');
        if (hit && camRef.current.zoom < 0.5) {
          const cardScreenX = hit.position.x * camRef.current.zoom + camRef.current.x;
          const cardScreenY = hit.position.y * camRef.current.zoom + camRef.current.y;
          setHoverTip({ x: cardScreenX, y: cardScreenY, name: hit.data.name, type: hit.data.type });
        } else {
          setHoverTip(null);
        }
        scheduleFrame();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
      const mode = draggingMode;
      const targetNode = dragNode;
      draggingMode = 'none';
      dragNode = null;

      const totalDist = Math.hypot(e.clientX - startClientX, e.clientY - startClientY);
      if (mode === 'node' && targetNode) {
        if (totalDist <= 4) {
          onNodeClickRef.current(targetNode.id);
        } else {
          onPosChangeRef.current?.(targetNode.id, { ...targetNode.position });
        }
      } else if (mode === 'pan' && totalDist <= 4) {
        onPaneClickRef.current();
      }

      const rect = canvas.getBoundingClientRect();
      const hit = hitTest(e.clientX - rect.left, e.clientY - rect.top);
      setCursorStyle(hit ? 'pointer' : 'grab');
    };

    const onDoubleClick = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const hit = hitTest(sx, sy);
      if (hit) {
        const nw = hit.width ?? DEFAULT_W;
        const nh = hit.height ?? DEFAULT_H;
        const { w, h } = sizeRef.current;
        const zoom = Math.max(1.05, camRef.current.zoom);
        targetCamRef.current = {
          x: w / 2 - (hit.position.x + nw / 2) * zoom,
          y: h / 2 - (hit.position.y + nh / 2) * zoom,
          zoom,
        };
        onNodeClickRef.current(hit.id);
        scheduleFrame();
      } else {
        // Double click empty space zooms in slightly toward cursor
        const tgt = targetCamRef.current;
        const nextZoom = Math.min(MAX_ZOOM, tgt.zoom * 1.4);
        const wx = (sx - tgt.x) / tgt.zoom;
        const wy = (sy - tgt.y) / tgt.zoom;
        targetCamRef.current = { x: sx - wx * nextZoom, y: sy - wy * nextZoom, zoom: nextZoom };
        scheduleFrame();
      }
    };

    const ro = new ResizeObserver(updateSize);
    ro.observe(container);
    updateSize();

    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('dblclick', onDoubleClick);

    return () => {
      cancelAnimationFrame(rafRef.current);
      ro.disconnect();
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('dblclick', onDoubleClick);
    };
  }, []);

  const zoomStep = (multiplier: number) => {
    const { w, h } = sizeRef.current;
    const cx = w / 2;
    const cy = h / 2;
    const tgt = targetCamRef.current;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, tgt.zoom * multiplier));
    const wx = (cx - tgt.x) / tgt.zoom;
    const wy = (cy - tgt.y) / tgt.zoom;
    targetCamRef.current = { x: cx - wx * nextZoom, y: cy - wy * nextZoom, zoom: nextZoom };
    scheduleFrameRef.current();
  };

  const handleMinimapInteract = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const mm = minimapRef.current;
    if (!mm) return;
    const rect = mm.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const b = boundsRef.current;
    const bw = Math.max(1, b.maxX - b.minX);
    const bh = Math.max(1, b.maxY - b.minY);
    const pad = 8;
    const scale = Math.min((168 - pad * 2) / bw, (112 - pad * 2) / bh);
    const ox = (168 - bw * scale) / 2 - b.minX * scale;
    const oy = (112 - bh * scale) / 2 - b.minY * scale;

    const worldX = (mx - ox) / scale;
    const worldY = (my - oy) / scale;
    const { w, h } = sizeRef.current;
    const z = camRef.current.zoom;
    camRef.current.x = w / 2 - worldX * z;
    camRef.current.y = h / 2 - worldY * z;
    targetCamRef.current = { ...camRef.current };
    scheduleFrameRef.current();
  };

  return (
    <div ref={containerRef} className="w-full h-full relative overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        style={{ cursor: cursorStyle, touchAction: 'none' }}
        className="block w-full h-full"
      />

      {hoverTip && (
        <div
          className="pointer-events-none absolute z-20 px-2.5 py-1 rounded-md bg-slate-950/95 border border-white/15 text-xs text-slate-100 shadow-lg whitespace-nowrap"
          style={{ left: Math.min(hoverTip.x + 12, sizeRef.current.w - 200), top: Math.max(8, hoverTip.y - 28) }}
        >
          <span className="uppercase text-[10px] text-indigo-300 font-semibold mr-1.5">{hoverTip.type}</span>
          <span className="font-mono">{hoverTip.name}</span>
        </div>
      )}

      {/* Smooth Zoom & Fit Controls */}
      <div className="absolute top-4 left-4 z-10 flex flex-col rounded-xl overflow-hidden border border-white/10 bg-[#0d1430]/95 shadow-xl">
        <button
          type="button"
          onClick={() => zoomStep(1.35)}
          className="p-2 text-[#a8adff] hover:bg-[#6d72f6]/25 border-b border-white/10 transition-colors"
          title="Zoom in"
          aria-label="Zoom in"
        >
          <Plus size={15} />
        </button>
        <button
          type="button"
          onClick={() => zoomStep(1 / 1.35)}
          className="p-2 text-[#a8adff] hover:bg-[#6d72f6]/25 border-b border-white/10 transition-colors"
          title="Zoom out"
          aria-label="Zoom out"
        >
          <Minus size={15} />
        </button>
        <button
          type="button"
          onClick={() => computeFitCamera(false)}
          className="p-2 text-[#a8adff] hover:bg-[#6d72f6]/25 border-b border-white/10 transition-colors"
          title="Fit view"
          aria-label="Fit view"
        >
          <LocateFixed size={15} />
        </button>
        <button
          type="button"
          onClick={() => setShowMinimap((v) => !v)}
          className={`p-2 transition-colors ${showMinimap ? 'text-indigo-200 bg-[#6d72f6]/25' : 'text-slate-500 hover:text-[#a8adff]'}`}
          title="Toggle minimap"
          aria-label="Toggle minimap"
        >
          <MapIcon size={15} />
        </button>
      </div>

      {/* Ultra-lightweight Canvas MiniMap */}
      {showMinimap && (
        <div className="hidden sm:block absolute bottom-4 left-4 z-10 rounded-xl border border-slate-700/80 bg-[#0f172a]/90 shadow-xl overflow-hidden">
          <canvas
            ref={minimapRef}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              handleMinimapInteract(e);
            }}
            onPointerMove={(e) => {
              if (e.buttons & 1) handleMinimapInteract(e);
            }}
            className="block cursor-crosshair"
          />
        </div>
      )}
    </div>
  );
}
