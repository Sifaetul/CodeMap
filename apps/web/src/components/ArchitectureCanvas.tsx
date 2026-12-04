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
    contextMuted?: boolean;
    showHealth?: boolean;
    impactDepth?: number | null;
    flowStep?: number | null;
    securitySeverity?: 'critical' | 'high' | 'medium' | null;
    securityCount?: number | null;
    churnCount?: number | null;
    isBugMagnet?: boolean;
    ruleViolationSeverity?: 'error' | 'warning' | null;
    ruleViolationCount?: number | null;
    brokenByDeletion?: boolean;
    instability?: number;
    pagerank?: number;
    ca?: number;
    ce?: number;
    healthGrade?: 'healthy' | 'hotspot' | 'critical' | 'isolated';
    healthBadge?: string;
    isRoot?: boolean;
    filesCount?: number;
    entitiesCount?: number;
    foldersCount?: number;
    hasChildren?: boolean;
    isCollapsed?: boolean;
    hiddenCount?: number;
    [key: string]: unknown;
  };
};

export type EdgeRouteHint = {
  mode?: 'bus' | 'spine';
  spineX?: number;
  rowBusY?: number;
  parentBusY?: number;
};

export type FolderRegion = {
  id: string;
  label: string;
  kind?: 'folder' | 'file';
  itemCount?: number;
  isHighlighted?: boolean;
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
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
  route?: EdgeRouteHint;
};

type Camera = { x: number; y: number; zoom: number };

type NodeAnim = {
  fromX: number;
  fromY: number;
  startScale: number;
  startAlpha: number;
  delayMs: number;
  isNewChild: boolean;
};

type TransitionAnim = {
  startMs: number;
  durationMs: number;
  maxEndMs: number;
  nodes: Map<string, NodeAnim>;
  highlightParentId: string | null;
  highlightChildIds: Set<string>;
  highlightUntilMs: number;
};

type Props = {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  folderRegions?: FolderRegion[];
  selectedNodeId: string | null;
  focusRequest: { nodeId: string; nonce: number } | null;
  expandRequest?: { nodeId: string; nonce: number } | null;
  fitViewNonce?: number;
  hasRightDrawer?: boolean;
  onNodeClick: (nodeId: string) => void;
  onPaneClick: () => void;
  onToggleCollapse?: (nodeId: string) => void;
  onNodePositionChange?: (nodeId: string, pos: { x: number; y: number }) => void;
};

const DEFAULT_W = 220;
const DEFAULT_H = 64;
const MIN_ZOOM = 0.02;
const MAX_ZOOM = 2.5;

const TYPE_STYLES: Record<
  string,
  { c1: string; c2: string; bgTop: string; bgBottom: string; rim: string; glow: string; pillBg: string; minimap: string }
> = {
  root: {
    c1: '#6366f1', c2: '#fde68a',
    bgTop: '#1c2254', bgBottom: '#0b102b',
    rim: 'rgba(253, 230, 138, 0.65)', glow: 'rgba(129, 140, 248, 0.28)', pillBg: 'rgba(253, 230, 138, 0.16)',
    minimap: '#fde68a',
  },
  folder: {
    c1: '#d4a341', c2: '#fde68a',
    bgTop: '#1d1934', bgBottom: '#0d1124',
    rim: 'rgba(253, 230, 138, 0.36)', glow: 'rgba(253, 230, 138, 0.16)', pillBg: 'rgba(253, 230, 138, 0.14)',
    minimap: '#fde68a',
  },
  file: {
    c1: '#14b8a6', c2: '#5eead4',
    bgTop: '#102436', bgBottom: '#0a1224',
    rim: 'rgba(94, 234, 212, 0.36)', glow: 'rgba(94, 234, 212, 0.16)', pillBg: 'rgba(94, 234, 212, 0.14)',
    minimap: '#5eead4',
  },
  module: {
    c1: '#6366f1', c2: '#a5b4fc',
    bgTop: '#161b42', bgBottom: '#0b1026',
    rim: 'rgba(165, 180, 252, 0.38)', glow: 'rgba(129, 140, 248, 0.18)', pillBg: 'rgba(129, 140, 248, 0.16)',
    minimap: '#a5b4fc',
  },
  class: {
    c1: '#0284c7', c2: '#7dd3fc',
    bgTop: '#10203e', bgBottom: '#091124',
    rim: 'rgba(125, 211, 252, 0.38)', glow: 'rgba(125, 211, 252, 0.18)', pillBg: 'rgba(125, 211, 252, 0.15)',
    minimap: '#7dd3fc',
  },
  function: {
    c1: '#9333ea', c2: '#d8b4fe',
    bgTop: '#1d143c', bgBottom: '#0d0c24',
    rim: 'rgba(216, 180, 254, 0.38)', glow: 'rgba(192, 132, 252, 0.18)', pillBg: 'rgba(192, 132, 252, 0.15)',
    minimap: '#d8b4fe',
  },
};

function getEdgeAnchors(
  sNode: CanvasNode,
  tNode: CanvasNode,
  edge: CanvasEdge,
  defaultW: number,
  defaultH: number
): { sx: number; sy: number; tx: number; ty: number } {
  const sw = sNode.width ?? defaultW;
  const sh = sNode.height ?? defaultH;
  const tw = tNode.width ?? defaultW;
  const th = tNode.height ?? defaultH;
  if (edge.type === 'containment') {
    if (edge.route?.mode === 'spine') {
      const useParentCenter = typeof edge.route.parentBusY === 'number';
      return {
        sx: useParentCenter
          ? sNode.position.x + sw / 2
          : typeof edge.route.spineX === 'number'
            ? edge.route.spineX
            : sNode.position.x + 16,
        sy: sNode.position.y + sh,
        tx: tNode.position.x,
        ty: tNode.position.y + th / 2,
      };
    }
    return {
      sx: sNode.position.x + sw / 2,
      sy: sNode.position.y + sh,
      tx: tNode.position.x + tw / 2,
      ty: tNode.position.y,
    };
  }

  // Overlay edges (Imports / Calls): route off card sides cleanly so vertical stacks and
  // horizontal columns never get sliced straight through by vertical lines.
  const sCx = sNode.position.x + sw / 2;
  const sCy = sNode.position.y + sh / 2;
  const tCx = tNode.position.x + tw / 2;
  const tCy = tNode.position.y + th / 2;
  const dx = tCx - sCx;
  const dy = tCy - sCy;

  if (Math.abs(dx) < 95 && Math.abs(dy) > 70) {
    return {
      sx: sNode.position.x + sw,
      sy: sCy,
      tx: tNode.position.x + tw,
      ty: tCy,
    };
  }
  if (Math.abs(dx) >= Math.abs(dy) * 0.85) {
    return {
      sx: dx >= 0 ? sNode.position.x + sw : sNode.position.x,
      sy: sCy,
      tx: dx >= 0 ? tNode.position.x : tNode.position.x + tw,
      ty: tCy,
    };
  }
  return {
    sx: sCx,
    sy: dy >= 0 ? sNode.position.y + sh : sNode.position.y,
    tx: tCx,
    ty: dy >= 0 ? tNode.position.y : tNode.position.y + th,
  };
}

// Smooth directional arch for Calls & Imports (same-column edges bow gracefully right into the
// open margin; cross-column edges arch oppositely by direction so A->B and B->A never collide).
function getOverlayBezierPoints(
  sx: number,
  sy: number,
  tx: number,
  ty: number
): [number, number, number, number] {
  const dx = tx - sx;
  const dy = ty - sy;
  const dist = Math.hypot(dx, dy);
  if (dist < 2) return [sx, sy, tx, ty];

  if (Math.abs(dx) < 85 && Math.abs(dy) > 70) {
    const bow = Math.min(185, Math.max(58, dist * 0.34));
    return [sx + bow, sy + dy * 0.25, tx + bow, ty - dy * 0.25];
  }

  const arch = Math.min(180, Math.max(26, dist * 0.17));
  const nx = dy / dist;
  const ny = -dx / dist;
  const mx = (sx + tx) * 0.5 + nx * arch;
  const my = (sy + ty) * 0.5 + ny * arch;
  return [
    sx + (mx - sx) * 0.65,
    sy + (my - sy) * 0.65,
    tx + (mx - tx) * 0.65,
    ty + (my - ty) * 0.65,
  ];
}

function getCollapsePillRect(
  nx: number,
  ny: number,
  nw: number,
  nh: number,
  data: CanvasNode['data'],
  zoom: number
): { x: number; y: number; w: number; h: number; label: string } | null {
  if (data.isRoot || !data.hasChildren || zoom < 0.18) return null;
  const countText = typeof data.hiddenCount === 'number' && data.hiddenCount > 0 ? String(data.hiddenCount) : '';
  const label = data.isCollapsed ? (countText ? `+${countText}` : '+') : '−';
  const scale = zoom < 0.36 ? Math.min(1.55, 0.38 / zoom) : 1;
  const h = Math.min(nh - 12, 19 * scale);
  const w = Math.max(24 * scale, (14 + label.length * 6.6) * scale);
  return {
    x: nx + nw - w - 8,
    y: ny + nh - h - 7,
    w,
    h,
    label,
  };
}

function buildTreePoints(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  route?: EdgeRouteHint
): [number, number][] {
  if (route?.mode === 'spine') {
    const railX = typeof route.spineX === 'number' ? route.spineX : sx;
    if (typeof route.parentBusY === 'number') {
      return [
        [sx, sy],
        [sx, route.parentBusY],
        [railX, route.parentBusY],
        [railX, ty],
        [tx, ty],
      ];
    }
    return [
      [railX, sy],
      [railX, ty],
      [tx, ty],
    ];
  }
  if (Math.abs(sx - tx) < 2 && (!route || route.spineX === undefined)) {
    return [
      [sx, sy],
      [tx, ty],
    ];
  }
  if (
    route &&
    typeof route.spineX === 'number' &&
    typeof route.parentBusY === 'number' &&
    typeof route.rowBusY === 'number'
  ) {
    return [
      [sx, sy],
      [sx, route.parentBusY],
      [route.spineX, route.parentBusY],
      [route.spineX, route.rowBusY],
      [tx, route.rowBusY],
      [tx, ty],
    ];
  }
  const busY = route && typeof route.rowBusY === 'number' ? route.rowBusY : (sy + ty) / 2;
  return [
    [sx, sy],
    [sx, busY],
    [tx, busY],
    [tx, ty],
  ];
}

function drawRoundedTreePolyline(ctx: CanvasRenderingContext2D, pts: [number, number][], r: number) {
  if (pts.length < 2) return;
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1];
    const [cx, cy] = pts[i];
    const [nx, ny] = pts[i + 1];
    const v1x = cx - px;
    const v1y = cy - py;
    const v2x = nx - cx;
    const v2y = ny - cy;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 0.5 || len2 < 0.5) {
      ctx.lineTo(cx, cy);
      continue;
    }
    const rad = Math.min(r, len1 * 0.48, len2 * 0.48);
    ctx.lineTo(cx - (v1x / len1) * rad, cy - (v1y / len1) * rad);
    ctx.quadraticCurveTo(cx, cy, cx + (v2x / len2) * rad, cy + (v2y / len2) * rad);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1]);
}

function samplePolylinePoint(pts: [number, number][], t: number): [number, number] {
  let total = 0;
  const segLens: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    segLens.push(len);
    total += len;
  }
  if (total <= 0.001) return pts[0];
  let target = Math.max(0, Math.min(1, t)) * total;
  for (let i = 0; i < segLens.length; i++) {
    const len = segLens[i];
    if (target <= len || i === segLens.length - 1) {
      const frac = len > 0 ? target / len : 0;
      return [
        pts[i][0] + (pts[i + 1][0] - pts[i][0]) * frac,
        pts[i][1] + (pts[i + 1][1] - pts[i][1]) * frac,
      ];
    }
    target -= len;
  }
  return pts[pts.length - 1];
}

function evalCubicBezier(
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  p3x: number,
  p3y: number,
  t: number
): [number, number] {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  return [
    uu * u * p0x + 3 * uu * t * p1x + 3 * u * tt * p2x + tt * t * p3x,
    uu * u * p0y + 3 * uu * t * p1y + 3 * u * tt * p2y + tt * t * p3y,
  ];
}

function getEdgeControlCurve(
  sx: number,
  sy: number,
  tx: number,
  ty: number
): [number, number, number, number] {
  const dy = Math.max(36, Math.abs(ty - sy) * 0.52);
  return [sx, sy + dy, tx, ty - dy];
}

function traceContainmentCurve(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  route?: EdgeRouteHint
) {
  drawRoundedTreePolyline(ctx, buildTreePoints(sx, sy, tx, ty, route), 15);
}

function sampleContainmentCurvePoint(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  t: number,
  route?: EdgeRouteHint
): [number, number] {
  return samplePolylinePoint(buildTreePoints(sx, sy, tx, ty, route), t);
}

type TreeBucketItem = {
  source: string;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  route?: EdgeRouteHint;
};

// Draws clean, single-pass tree canopies (╭───┼───╮) and vertical file-tree spines (├── / ╰──)
// per parent node so shared trunks never overdraw into thick bus bars.
function traceDeduplicatedTreeBucket(
  ctx: CanvasRenderingContext2D,
  items: TreeBucketItem[],
  r = 15
): [number, number][] {
  const bySource = new Map<string, TreeBucketItem[]>();
  for (const item of items) {
    let list = bySource.get(item.source);
    if (!list) {
      list = [];
      bySource.set(item.source, list);
    }
    list.push(item);
  }

  const junctions: [number, number][] = [];

  const traceSpineRail = (railX: number, topY: number, railItems: TreeBucketItem[]) => {
    const sorted = [...railItems].sort((a, b) => a.ty - b.ty);
    const last = sorted[sorted.length - 1];
    const effR = Math.min(14, Math.max(4, (last.tx - railX) * 0.45));
    const endRailY = Math.max(topY, last.ty - effR);
    ctx.moveTo(railX, topY);
    ctx.lineTo(railX, endRailY);
    ctx.quadraticCurveTo(railX, last.ty, Math.min(last.tx, railX + effR), last.ty);
    ctx.lineTo(last.tx, last.ty);

    for (let i = 0; i < sorted.length - 1; i++) {
      const cur = sorted[i];
      const curR = Math.min(effR, Math.max(4, cur.ty - topY));
      ctx.moveTo(railX, cur.ty - curR);
      ctx.quadraticCurveTo(railX, cur.ty, Math.min(cur.tx, railX + curR), cur.ty);
      ctx.lineTo(cur.tx, cur.ty);
    }
  };

  bySource.forEach((group) => {
    const multiRow: TreeBucketItem[] = [];
    const directRails = new Map<number, TreeBucketItem[]>();
    const canopyBus: TreeBucketItem[] = [];
    const canopyRails = new Map<number, TreeBucketItem[]>();

    for (const it of group) {
      if (it.route?.mode === 'spine') {
        const railKey = Math.round(it.route.spineX ?? it.sx);
        if (typeof it.route.parentBusY === 'number') {
          let list = canopyRails.get(railKey);
          if (!list) {
            list = [];
            canopyRails.set(railKey, list);
          }
          list.push(it);
        } else {
          let list = directRails.get(railKey);
          if (!list) {
            list = [];
            directRails.set(railKey, list);
          }
          list.push(it);
        }
      } else if (typeof it.route?.spineX === 'number') {
        multiRow.push(it);
      } else {
        canopyBus.push(it);
      }
    }

    for (const it of multiRow) {
      traceContainmentCurve(ctx, it.sx, it.sy, it.tx, it.ty, it.route);
    }

    directRails.forEach((rail) => {
      const railX = rail[0].route?.spineX ?? rail[0].sx;
      traceSpineRail(railX, rail[0].sy, rail);
    });

    if (canopyBus.length > 0 || canopyRails.size > 0) {
      const refItem = canopyBus[0] ?? Array.from(canopyRails.values())[0][0];
      const parentX = refItem.sx;
      const parentY = refItem.sy;
      const canopyY =
        canopyBus[0]?.route?.rowBusY ??
        canopyBus[0]?.route?.parentBusY ??
        refItem.route?.parentBusY ??
        (parentY + refItem.ty) / 2;

      type Drop = { x: number; endRailY: number; bottomLimitY: number; rail?: TreeBucketItem[] };
      const drops: Drop[] = [];

      for (const b of canopyBus) {
        drops.push({ x: b.tx, endRailY: b.ty, bottomLimitY: b.ty });
      }
      canopyRails.forEach((rail) => {
        const sorted = [...rail].sort((a, b) => a.ty - b.ty);
        const last = sorted[sorted.length - 1];
        const rx = sorted[0].route?.spineX ?? sorted[0].sx;
        const effR = Math.min(14, Math.max(4, (last.tx - rx) * 0.45));
        drops.push({
          x: rx,
          endRailY: Math.max(canopyY, last.ty - effR),
          bottomLimitY: last.ty,
          rail: sorted,
        });
      });

      drops.sort((a, b) => a.x - b.x);
      if (drops.length === 1 && !drops[0].rail && Math.abs(drops[0].x - parentX) < 2) {
        ctx.moveTo(parentX, parentY);
        ctx.lineTo(drops[0].x, drops[0].endRailY);
      } else if (drops.length > 0) {
        if (canopyY > parentY + 1) {
          ctx.moveTo(parentX, parentY);
          ctx.lineTo(parentX, canopyY);
        }
        junctions.push([parentX, canopyY]);

        const minDrop = drops[0];
        const maxDrop = drops[drops.length - 1];
        const barLeft = Math.min(parentX, minDrop.x);
        const barRight = Math.max(parentX, maxDrop.x);

        const roundLeft = minDrop.x < parentX - 1 && drops[0].x === barLeft;
        const roundRight = maxDrop.x > parentX + 1 && maxDrop.x === barRight;
        const rL = roundLeft
          ? Math.min(r, Math.max(4, (minDrop.endRailY - canopyY) * 0.45), (parentX - minDrop.x) * 0.45)
          : 0;
        const rR = roundRight
          ? Math.min(r, Math.max(4, (maxDrop.endRailY - canopyY) * 0.45), (maxDrop.x - parentX) * 0.45)
          : 0;

        const hStart = barLeft + rL;
        const hEnd = barRight - rR;
        if (hEnd > hStart + 0.5) {
          ctx.moveTo(hStart, canopyY);
          ctx.lineTo(hEnd, canopyY);
        }

        const finishRailArms = (rx: number, topY: number, sorted: TreeBucketItem[], skipVertical: boolean) => {
          const last = sorted[sorted.length - 1];
          const effR = Math.min(14, Math.max(4, (last.tx - rx) * 0.45));
          const endRailY = Math.max(topY, last.ty - effR);
          if (!skipVertical) {
            ctx.moveTo(rx, topY);
            ctx.lineTo(rx, endRailY);
          }
          ctx.quadraticCurveTo(rx, last.ty, Math.min(last.tx, rx + effR), last.ty);
          ctx.lineTo(last.tx, last.ty);
          for (let i = 0; i < sorted.length - 1; i++) {
            const cur = sorted[i];
            const curR = Math.min(effR, Math.max(4, cur.ty - canopyY));
            ctx.moveTo(rx, cur.ty - curR);
            ctx.quadraticCurveTo(rx, cur.ty, Math.min(cur.tx, rx + curR), cur.ty);
            ctx.lineTo(cur.tx, cur.ty);
          }
        };

        for (let i = 0; i < drops.length; i++) {
          const d = drops[i];
          if (i === 0 && roundLeft) {
            ctx.moveTo(barLeft + rL, canopyY);
            ctx.quadraticCurveTo(barLeft, canopyY, barLeft, canopyY + rL);
            if (d.rail) {
              ctx.lineTo(barLeft, Math.max(canopyY + rL, d.endRailY));
              finishRailArms(barLeft, canopyY + rL, d.rail, true);
            } else {
              ctx.lineTo(barLeft, d.endRailY);
            }
          } else if (i === drops.length - 1 && roundRight) {
            ctx.moveTo(barRight - rR, canopyY);
            ctx.quadraticCurveTo(barRight, canopyY, barRight, canopyY + rR);
            if (d.rail) {
              ctx.lineTo(barRight, Math.max(canopyY + rR, d.endRailY));
              finishRailArms(barRight, canopyY + rR, d.rail, true);
            } else {
              ctx.lineTo(barRight, d.endRailY);
            }
          } else {
            if (d.rail) {
              finishRailArms(d.x, canopyY, d.rail, false);
            } else {
              ctx.moveTo(d.x, canopyY);
              ctx.lineTo(d.x, d.endRailY);
            }
            if (Math.abs(d.x - parentX) >= 2 && d.x > barLeft + 0.5 && d.x < barRight - 0.5) {
              junctions.push([d.x, canopyY]);
            }
          }
        }
      }
    }
  });

  return junctions;
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function edgeRelationLabel(edgeType: string): string {
  if (edgeType === 'call') return 'calls';
  if (edgeType === 'dependency') return 'imports';
  if (edgeType === 'containment') return 'contains';
  return edgeType;
}

type HoverTip =
  | { kind: 'node'; x: number; y: number; name: string; type: string }
  | { kind: 'edge'; x: number; y: number; source: string; target: string; rel: string; color: string };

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
  if (type === 'root') {
    ctx.moveTo(cx, cy - 7);
    ctx.lineTo(cx, cy + 1);
    ctx.moveTo(cx - 6, cy + 5);
    ctx.lineTo(cx - 6, cy + 1);
    ctx.lineTo(cx + 6, cy + 1);
    ctx.lineTo(cx + 6, cy + 5);
    ctx.moveTo(cx, cy - 1);
    ctx.lineTo(cx, cy + 6);
    ctx.moveTo(cx - 3, cy - 5);
    ctx.lineTo(cx, cy - 8);
    ctx.lineTo(cx + 3, cy - 5);
  } else if (type === 'folder') {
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
  folderRegions = [],
  selectedNodeId,
  focusRequest,
  expandRequest = null,
  fitViewNonce = 0,
  hasRightDrawer = false,
  onNodeClick,
  onPaneClick,
  onToggleCollapse,
  onNodePositionChange,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);

  const [showMinimap, setShowMinimap] = useState(true);
  const [cursorStyle, setCursorStyle] = useState<'grab' | 'grabbing' | 'pointer'>('grab');
  const [hoverTip, setHoverTip] = useState<HoverTip | null>(null);

  // Latest props in refs so RAF render loop never re-binds listeners
  const nodesRef = useRef<CanvasNode[]>(nodes);
  const edgesRef = useRef<CanvasEdge[]>(edges);
  const regionsRef = useRef<FolderRegion[]>(folderRegions);
  const selectedRef = useRef<string | null>(selectedNodeId);
  const hasDrawerRef = useRef<boolean>(hasRightDrawer);
  const showMinimapRef = useRef<boolean>(showMinimap);

  regionsRef.current = folderRegions;

  const nodeMapRef = useRef<Map<string, CanvasNode>>(new Map());
  const boundsRef = useRef({ minX: 0, minY: 0, maxX: 1000, maxY: 600 });
  const hoveredIdRef = useRef<string | null>(null);
  const hoveredEdgeIdRef = useRef<string | null>(null);
  const hasActiveFlowRef = useRef(false);

  const camRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const targetCamRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const sizeRef = useRef<{ w: number; h: number }>({ w: 1200, h: 800 });
  const hasInitializedFitRef = useRef(false);
  const rafRef = useRef<number>(0);
  const expandReqRef = useRef(expandRequest);
  expandReqRef.current = expandRequest;
  const lastHandledExpandNonceRef = useRef(0);
  const animRef = useRef<TransitionAnim | null>(null);

  const onNodeClickRef = useRef(onNodeClick);
  const onPaneClickRef = useRef(onPaneClick);
  const onToggleCollapseRef = useRef(onToggleCollapse);
  const onPosChangeRef = useRef(onNodePositionChange);
  onNodeClickRef.current = onNodeClick;
  onPaneClickRef.current = onPaneClick;
  onToggleCollapseRef.current = onToggleCollapse;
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

  // Index nodes, keep clicked expand/collapse node pinned under cursor, and launch smooth pop-in animation
  useEffect(() => {
    const prevMap = nodeMapRef.current;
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

    const expReq = expandReqRef.current;
    if (
      hasInitializedFitRef.current &&
      prevMap.size > 0 &&
      expReq &&
      expReq.nonce !== lastHandledExpandNonceRef.current
    ) {
      lastHandledExpandNonceRef.current = expReq.nonce;
      const oldParent = prevMap.get(expReq.nodeId);
      const newParent = map.get(expReq.nodeId);
      const shiftX = oldParent && newParent ? newParent.position.x - oldParent.position.x : 0;
      const shiftY = oldParent && newParent ? newParent.position.y - oldParent.position.y : 0;

      // Pin clicked node so it does not jump away from cursor
      if (shiftX !== 0 || shiftY !== 0) {
        const z = camRef.current.zoom;
        camRef.current.x -= shiftX * z;
        camRef.current.y -= shiftY * z;
        targetCamRef.current.x = camRef.current.x;
        targetCamRef.current.y = camRef.current.y;
      }

      const animMap = new Map<string, NodeAnim>();
      const newChildIds = new Set<string>();
      const parentH = newParent?.height ?? DEFAULT_H;
      const parentBaseY = newParent ? newParent.position.y + parentH * 0.45 : 0;
      let newIdx = 0;
      let popMinX = newParent ? newParent.position.x : Infinity;
      let popMaxX = newParent ? newParent.position.x + (newParent.width ?? DEFAULT_W) : -Infinity;
      let popMinY = newParent ? newParent.position.y : Infinity;
      let popMaxY = newParent ? newParent.position.y + parentH : -Infinity;

      for (const n of nodes) {
        const prev = prevMap.get(n.id);
        if (prev) {
          const fromX = prev.position.x + shiftX;
          const fromY = prev.position.y + shiftY;
          if (Math.hypot(n.position.x - fromX, n.position.y - fromY) > 0.5) {
            animMap.set(n.id, {
              fromX,
              fromY,
              startScale: 1,
              startAlpha: 1,
              delayMs: 0,
              isNewChild: false,
            });
          }
        } else {
          newChildIds.add(n.id);
          const nw = n.width ?? DEFAULT_W;
          const nh = n.height ?? DEFAULT_H;
          if (n.position.x < popMinX) popMinX = n.position.x;
          if (n.position.x + nw > popMaxX) popMaxX = n.position.x + nw;
          if (n.position.y < popMinY) popMinY = n.position.y;
          if (n.position.y + nh > popMaxY) popMaxY = n.position.y + nh;
          animMap.set(n.id, {
            fromX: n.position.x,
            fromY: newParent ? Math.min(n.position.y, parentBaseY) : n.position.y - 24,
            startScale: 0.72,
            startAlpha: 0,
            delayMs: Math.min(newIdx * 14, 120),
            isNewChild: true,
          });
          newIdx += 1;
        }
      }

      // Gently nudge viewport if popped children spill off bottom/right while keeping parent clearly on screen
      if (newChildIds.size > 0 && newParent) {
        const { w, h } = sizeRef.current;
        const availW = hasDrawerRef.current && w > 900 ? w * 0.66 : w;
        const z = targetCamRef.current.zoom;
        const scrMaxY = popMaxY * z + targetCamRef.current.y;
        const scrMaxX = popMaxX * z + targetCamRef.current.x;
        const scrMinX = popMinX * z + targetCamRef.current.x;
        const parentScrY = newParent.position.y * z + targetCamRef.current.y;
        const pad = 32;

        if (scrMaxY > h - pad) {
          const neededUp = scrMaxY - (h - pad);
          const maxSafeUp = Math.max(0, parentScrY - pad);
          targetCamRef.current.y -= Math.min(neededUp, maxSafeUp);
        }
        if (scrMaxX > availW - pad) {
          const neededLeft = scrMaxX - (availW - pad);
          const parentScrX = newParent.position.x * z + targetCamRef.current.x;
          const maxSafeLeft = Math.max(0, parentScrX - pad);
          targetCamRef.current.x -= Math.min(neededLeft, maxSafeLeft);
        } else if (scrMinX < pad) {
          const neededRight = pad - scrMinX;
          const parentScrRight = (newParent.position.x + (newParent.width ?? DEFAULT_W)) * z + targetCamRef.current.x;
          const maxSafeRight = Math.max(0, availW - pad - parentScrRight);
          targetCamRef.current.x += Math.min(neededRight, maxSafeRight);
        }
      }

      const nowMs = performance.now();
      const durationMs = 280;
      const maxDelay = Math.min(Math.max(0, newIdx - 1) * 14, 120);
      animRef.current = {
        startMs: nowMs,
        durationMs,
        maxEndMs: nowMs + durationMs + maxDelay + 16,
        nodes: animMap,
        highlightParentId: newChildIds.size > 0 ? expReq.nodeId : null,
        highlightChildIds: newChildIds,
        highlightUntilMs: newChildIds.size > 0 ? nowMs + 1500 : nowMs + durationMs + 16,
      };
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
    if (!fitViewNonce) return;
    computeFitCamera(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitViewNonce]);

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

    const drawScene = (nowMs: number) => {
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

      // Render distinct frosted Folder / Subtree Container Zones so nested boundaries read clearly
      for (const reg of regionsRef.current) {
        if (
          reg.x + reg.w < visMinX ||
          reg.x > visMaxX ||
          reg.y + reg.h < visMinY ||
          reg.y > visMaxY
        ) {
          continue;
        }
        if (reg.depth > 1 && zoom < 0.2) continue;
        ctx.save();
        const radius = 18;
        drawRoundRectPath(ctx, reg.x, reg.y, reg.w, reg.h, radius);
        ctx.fillStyle = reg.isHighlighted
          ? 'rgba(14, 58, 92, 0.4)'
          : reg.depth === 1
            ? 'rgba(26, 37, 84, 0.42)'
            : 'rgba(15, 46, 62, 0.38)';
        ctx.fill();

        // Subtle top header wash inside container box so upper boundaries clearly anchor to the label
        ctx.save();
        drawRoundRectPath(ctx, reg.x, reg.y, reg.w, reg.h, radius);
        ctx.clip();
        const headerH = Math.min(76, reg.h * 0.35);
        const topWash = ctx.createLinearGradient(reg.x, reg.y, reg.x, reg.y + headerH);
        topWash.addColorStop(
          0,
          reg.isHighlighted
            ? 'rgba(56, 189, 248, 0.16)'
            : reg.depth === 1
              ? 'rgba(129, 140, 248, 0.15)'
              : 'rgba(45, 212, 191, 0.13)'
        );
        topWash.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = topWash;
        ctx.fillRect(reg.x, reg.y, reg.w, headerH);
        ctx.restore();

        // Soft outer aura + clear zone border
        drawRoundRectPath(ctx, reg.x, reg.y, reg.w, reg.h, radius);
        ctx.lineWidth = Math.max(3, 5 * invZ);
        ctx.strokeStyle = reg.isHighlighted
          ? 'rgba(56, 189, 248, 0.16)'
          : reg.depth === 1
            ? 'rgba(129, 140, 248, 0.14)'
            : 'rgba(45, 212, 191, 0.12)';
        ctx.stroke();

        drawRoundRectPath(ctx, reg.x, reg.y, reg.w, reg.h, radius);
        ctx.lineWidth = Math.max(1.25, (reg.depth === 1 ? 1.65 : 1.35) * invZ);
        ctx.strokeStyle = reg.isHighlighted
          ? 'rgba(56, 189, 248, 0.78)'
          : reg.depth === 1
            ? 'rgba(139, 147, 255, 0.58)'
            : 'rgba(56, 226, 200, 0.54)';
        if (reg.depth > 1) ctx.setLineDash([8 * invZ, 5 * invZ]);
        ctx.stroke();

        // Crisp self-explanatory Zone Header Badge centered strictly on pillY + ph/2
        if (zoom >= 0.15) {
          const tagFontPx = Math.min(20, Math.max(11, 11 * invZ));
          const countFontPx = tagFontPx * 0.9;
          ctx.setLineDash([]);
          const kindTag = reg.kind === 'file' ? 'File:' : reg.depth > 1 ? 'Subfolder:' : 'Folder:';
          const nameText = reg.label;
          const countText =
            typeof reg.itemCount === 'number' && reg.itemCount > 0
              ? `· ${reg.itemCount} ${reg.itemCount === 1 ? 'item' : 'items'}`
              : '';

          ctx.font = `700 ${tagFontPx}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
          const kindW = ctx.measureText(kindTag).width;
          const nameW = ctx.measureText(nameText).width;
          ctx.font = `600 ${countFontPx}px ui-monospace, SFMono-Regular, monospace`;
          const countW = countText ? ctx.measureText(countText).width : 0;

          const padX = tagFontPx * 0.75;
          const iconGap = tagFontPx * 1.4;
          const gap = tagFontPx * 0.4;
          const countGap = countText ? tagFontPx * 0.55 : 0;
          const pw = padX * 2 + iconGap + kindW + gap + nameW + countGap + countW;
          const ph = tagFontPx * 1.9;
          const pillX = reg.x + 14;
          const pillY = reg.y - ph / 2;
          const pillCy = pillY + ph / 2;

          drawRoundRectPath(ctx, pillX, pillY, pw, ph, ph * 0.38);
          ctx.fillStyle = 'rgba(8, 12, 30, 0.96)';
          ctx.fill();
          ctx.lineWidth = Math.max(1.15, 1.25 * invZ);
          ctx.strokeStyle = reg.color;
          ctx.stroke();

          // Vector folder/file icon inside left of pill
          const iconScale = tagFontPx / 13.5;
          ctx.save();
          ctx.translate(pillX + padX + tagFontPx * 0.45, pillCy);
          ctx.scale(iconScale, iconScale);
          drawTypeGlyph(ctx, reg.kind || 'folder', 0, 0);
          ctx.restore();

          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          let curX = pillX + padX + iconGap;
          ctx.font = `700 ${tagFontPx}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.fillStyle = reg.color;
          ctx.fillText(kindTag, curX, pillCy);
          curX += kindW + gap;

          ctx.fillStyle = '#f8fafc';
          ctx.fillText(nameText, curX, pillCy);
          curX += nameW + countGap;

          if (countText) {
            ctx.font = `600 ${countFontPx}px ui-monospace, SFMono-Regular, monospace`;
            ctx.fillStyle = '#94a3b8';
            ctx.fillText(countText, curX, pillCy);
          }
        }
        ctx.restore();
      }

      // Batch non-highlighted edges by visual style so 4,000+ edges stroke in a few GPU batches
      const buckets = new Map<
        string,
        {
          color: string;
          width: number;
          opacity: number;
          dashed: boolean;
          arrow: boolean;
          isContainment: boolean;
          items: { source: string; sx: number; sy: number; tx: number; ty: number; route?: EdgeRouteHint }[];
        }
      >();
      const topEdges: {
        sx: number;
        sy: number;
        tx: number;
        ty: number;
        sColor: string;
        tColor: string;
        edge: CanvasEdge;
      }[] = [];

      const hovEdgeId = hoveredEdgeIdRef.current;
      const hovId = hoveredIdRef.current;
      const hoverNeighborIds = new Set<string>();

      const activeAnim = animRef.current;
      const animPosMap = new Map<string, { x: number; y: number; scale: number; alpha: number }>();
      if (activeAnim && activeAnim.nodes.size > 0 && nowMs < activeAnim.maxEndMs) {
        activeAnim.nodes.forEach((entry, id) => {
          const n = nodeMap.get(id);
          if (!n) return;
          const elapsed = Math.max(0, nowMs - activeAnim.startMs - entry.delayMs);
          const rawT = Math.min(1, elapsed / activeAnim.durationMs);
          const ease = 1 - Math.pow(1 - rawT, 3);
          animPosMap.set(id, {
            x: entry.fromX + (n.position.x - entry.fromX) * ease,
            y: entry.fromY + (n.position.y - entry.fromY) * ease,
            scale: entry.startScale + (1 - entry.startScale) * ease,
            alpha: entry.startAlpha + (1 - entry.startAlpha) * Math.min(1, rawT * 1.4),
          });
        });
      }
      const getAnimPose = (n: CanvasNode) =>
        animPosMap.get(n.id) ?? { x: n.position.x, y: n.position.y, scale: 1, alpha: 1 };
      const showExpandGlow = Boolean(activeAnim && activeAnim.highlightParentId && nowMs < activeAnim.highlightUntilMs);

      for (const e of allEdges) {
        const sNode = nodeMap.get(e.source);
        const tNode = nodeMap.get(e.target);
        if (!sNode || !tNode) continue;
        const sPose = animPosMap.size ? getAnimPose(sNode) : null;
        const tPose = animPosMap.size ? getAnimPose(tNode) : null;
        const { sx, sy, tx, ty } = getEdgeAnchors(
          sPose ? { ...sNode, position: sPose } : sNode,
          tPose ? { ...tNode, position: tPose } : tNode,
          e,
          DEFAULT_W,
          DEFAULT_H
        );
        const touchesHover = hovId !== null && (e.source === hovId || e.target === hovId);
        if (touchesHover) {
          if (e.source !== hovId) hoverNeighborIds.add(e.source);
          if (e.target !== hovId) hoverNeighborIds.add(e.target);
        }
        if (hovEdgeId !== null && e.id === hovEdgeId) {
          hoverNeighborIds.add(e.source);
          hoverNeighborIds.add(e.target);
        }
        const isExpandEdge =
          showExpandGlow &&
          e.type === 'containment' &&
          (e.source === activeAnim!.highlightParentId || activeAnim!.highlightChildIds.has(e.target));

        const bowPad = e.type === 'containment' ? 0 : 195;
        const minEx = Math.min(sx, tx, e.route?.spineX ?? sx) - bowPad;
        const maxEx = Math.max(sx, tx, e.route?.spineX ?? sx) + bowPad;
        const minEy = Math.min(sy, ty, e.route?.parentBusY ?? sy, e.route?.rowBusY ?? sy) - bowPad;
        const maxEy = Math.max(sy, ty, e.route?.parentBusY ?? sy, e.route?.rowBusY ?? sy) + bowPad;

        if (maxEx < visMinX || minEx > visMaxX || maxEy < visMinY || minEy > visMaxY) {
          continue;
        }

        if (e.highlighted || e.id === hovEdgeId || touchesHover || isExpandEdge) {
          const sColor =
            e.color === '#fb7185' || e.color === '#ef4444'
              ? e.color
              : e.type === 'containment'
                ? TYPE_STYLES[sNode.data.type]?.c2 || e.color
                : e.color;
          const tColor =
            e.color === '#ef4444'
              ? '#fb7185'
              : e.color === '#fb7185'
                ? '#fbbf24'
                : e.type === 'containment'
                  ? TYPE_STYLES[tNode.data.type]?.c2 || e.color
                  : e.type === 'dependency'
                    ? '#34d399'
                    : '#c4b5fd';
          topEdges.push({ sx, sy, tx, ty, sColor, tColor, edge: { ...e, highlighted: true, opacity: 1 } });
          continue;
        }
        const isCont = e.type === 'containment';
        const key = `${e.color}|${e.strokeWidth}|${e.opacity}|${e.dashed ? 1 : 0}|${e.arrow ? 1 : 0}|${isCont ? 1 : 0}`;
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = {
            color: e.color,
            width: e.strokeWidth,
            opacity: e.opacity,
            dashed: Boolean(e.dashed),
            arrow: Boolean(e.arrow),
            isContainment: isCont,
            items: [],
          };
          buckets.set(key, bucket);
        }
        bucket.items.push({ source: e.source, sx, sy, tx, ty, route: e.route });
      }

      const drawEdgeLabelPill = (mx: number, my: number, label: string, color: string) => {
        const fontPx = Math.min(24, Math.max(10.5, 10.5 * invZ));
        ctx.save();
        ctx.font = `600 ${fontPx}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
        const textW = ctx.measureText(label).width;
        const padX = fontPx * 0.65;
        const padY = fontPx * 0.35;
        const bw = textW + padX * 2;
        const bh = fontPx + padY * 2;
        drawRoundRectPath(ctx, mx - bw / 2, my - bh / 2, bw, bh, bh / 2);
        ctx.fillStyle = 'rgba(8, 13, 34, 0.94)';
        ctx.fill();
        ctx.lineWidth = Math.max(1, 1.1 * invZ);
        ctx.strokeStyle = color;
        ctx.stroke();
        ctx.fillStyle = '#e2e8f0';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, mx, my);
        ctx.restore();
      };

      const curveControlTarget = (sx: number, sy: number, tx: number, ty: number): [number, number] => {
        if (zoom < 0.14 || Math.hypot(tx - sx, ty - sy) < 4) return [sx, sy];
        const [, , c2x, c2y] = getOverlayBezierPoints(sx, sy, tx, ty);
        return [c2x, c2y];
      };

      const drawCurvedSegment = (sx: number, sy: number, tx: number, ty: number) => {
        ctx.moveTo(sx, sy);
        if (zoom < 0.14 || Math.hypot(tx - sx, ty - sy) < 4) {
          ctx.lineTo(tx, ty);
        } else {
          const [c1x, c1y, c2x, c2y] = getOverlayBezierPoints(sx, sy, tx, ty);
          ctx.bezierCurveTo(c1x, c1y, c2x, c2y, tx, ty);
        }
      };

      buckets.forEach((b) => {
        ctx.save();
        ctx.strokeStyle = b.color;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const minScreenPx = b.isContainment ? (b.width >= 2.4 ? 1.85 : 1.35) : 1.05;
        const coreWidth = Math.max(b.width, minScreenPx * invZ);
        if (b.dashed && zoom >= 0.24) ctx.setLineDash([7, 5]);
        ctx.beginPath();
        let junctionDots: [number, number][] = [];
        if (b.isContainment) {
          junctionDots = traceDeduplicatedTreeBucket(ctx, b.items, 16);
        } else {
          for (const item of b.items) {
            drawCurvedSegment(item.sx, item.sy, item.tx, item.ty);
          }
        }
        // Subtle outer glow (kept ultra soft on passive background overlays to prevent visual noise)
        ctx.lineWidth = coreWidth * (b.isContainment ? 1.8 : 1.9);
        ctx.globalAlpha = b.opacity * (b.isContainment ? 0.09 : 0.07);
        ctx.stroke();

        // Crisp 1x core line
        ctx.lineWidth = coreWidth;
        ctx.globalAlpha = b.opacity;
        ctx.stroke();

        if (junctionDots.length > 0 && zoom >= 0.18) {
          ctx.fillStyle = b.color;
          ctx.globalAlpha = Math.min(1, b.opacity + 0.18);
          const jR = Math.min(5, Math.max(2.6, 2.8 * invZ));
          for (const [jx, jy] of junctionDots) {
            ctx.beginPath();
            ctx.arc(jx, jy, jR, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        if (b.arrow && zoom >= 0.4 && b.items.length <= 160) {
          ctx.setLineDash([]);
          const arrowSize = Math.min(16, Math.max(8, 8 * invZ));
          for (const item of b.items) {
            const [cx, cy] = curveControlTarget(item.sx, item.sy, item.tx, item.ty);
            drawArrowhead(cx, cy, item.tx, item.ty, b.color, arrowSize);
          }
        }
        ctx.restore();
      });

      hasActiveFlowRef.current = topEdges.length > 0 && topEdges.length <= 45;

      for (let edgeIdx = 0; edgeIdx < topEdges.length; edgeIdx++) {
        const { sx, sy, tx, ty, sColor, tColor, edge } = topEdges[edgeIdx];
        const isCont = edge.type === 'containment';

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const edgeGrad = ctx.createLinearGradient(sx, sy, tx, ty);
        edgeGrad.addColorStop(0, sColor);
        edgeGrad.addColorStop(1, tColor);

        const traceTopPath = () => {
          ctx.beginPath();
          if (isCont) traceContainmentCurve(ctx, sx, sy, tx, ty, edge.route);
          else drawCurvedSegment(sx, sy, tx, ty);
        };

        // Soft outer glow halo
        ctx.strokeStyle = edgeGrad;
        ctx.lineWidth = Math.max(edge.strokeWidth * 2.4, 6.5 * invZ);
        ctx.globalAlpha = 0.24;
        traceTopPath();
        ctx.stroke();

        // Bold crisp gradient core line
        ctx.lineWidth = Math.max(edge.strokeWidth, 3 * invZ);
        ctx.globalAlpha = edge.opacity;
        if (edge.dashed) ctx.setLineDash([8, 5]);
        traceTopPath();
        ctx.stroke();

        ctx.setLineDash([]);
        // Clear port dots at source and target anchors
        const portR = Math.min(7.5, Math.max(3.2, 3.4 * invZ));
        ctx.fillStyle = sColor;
        ctx.beginPath();
        ctx.arc(sx, sy, portR, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = tColor;
        ctx.beginPath();
        ctx.arc(tx, ty, portR * 0.9, 0, Math.PI * 2);
        ctx.fill();

        // Animated flow photon pulse along highlighted curves
        if (hasActiveFlowRef.current) {
          const t = ((nowMs * 0.00048) + edgeIdx * 0.19) % 1;
          let px: number;
          let py: number;
          if (isCont) {
            [px, py] = sampleContainmentCurvePoint(sx, sy, tx, ty, t, edge.route);
          } else if (zoom < 0.14 || Math.hypot(tx - sx, ty - sy) < 4) {
            px = sx + (tx - sx) * t;
            py = sy + (ty - sy) * t;
          } else {
            const [c1x, c1y, c2x, c2y] = getOverlayBezierPoints(sx, sy, tx, ty);
            [px, py] = evalCubicBezier(sx, sy, c1x, c1y, c2x, c2y, tx, ty, t);
          }
          const pulseR = Math.min(9, Math.max(3.6, 3.8 * invZ));
          ctx.fillStyle = tColor;
          ctx.globalAlpha = 0.4;
          ctx.beginPath();
          ctx.arc(px, py, pulseR * 1.9, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.globalAlpha = 0.95;
          ctx.beginPath();
          ctx.arc(px, py, pulseR * 0.85, 0, Math.PI * 2);
          ctx.fill();
        }

        if (edge.arrow && zoom >= 0.14) {
          const [cx, cy] = curveControlTarget(sx, sy, tx, ty);
          const arrowSize = Math.min(24, Math.max(11.5, 11.5 * invZ));
          ctx.globalAlpha = 1;
          drawArrowhead(cx, cy, tx, ty, tColor, arrowSize);
        }
        ctx.restore();
      }

      // Edge relation badges on highlighted edges
      if (topEdges.length > 0 && topEdges.length <= 28) {
        for (const { sx, sy, tx, ty, edge } of topEdges) {
          if (zoom >= 0.2 || edge.id === hovEdgeId) {
            let lx = (sx + tx) / 2;
            let ly = (sy + ty) / 2;
            if (edge.type === 'containment') {
              [lx, ly] = sampleContainmentCurvePoint(sx, sy, tx, ty, 0.52, edge.route);
            } else {
              const [c1x, c1y, c2x, c2y] = getOverlayBezierPoints(sx, sy, tx, ty);
              [lx, ly] = evalCubicBezier(sx, sy, c1x, c1y, c2x, c2y, tx, ty, 0.5);
            }
            drawEdgeLabelPill(lx, ly, edgeRelationLabel(edge.type), edge.color);
          }
        }
      }

      // Nodes with semantic zoom Level-of-Detail (LOD) & jewel glass card design
      const selId = selectedRef.current;
      const lod = zoom < 0.18 ? 0 : zoom < 0.36 ? 1 : 2;
      const invLine = Math.max(1, invZ);
      const landmarkPills: { x: number; y: number; text: string; color: string }[] = [];

      const drawCollapsePill = (
        pill: { x: number; y: number; w: number; h: number; label: string },
        collapsed: boolean,
        accent: string,
        pillBg: string
      ) => {
        drawRoundRectPath(ctx, pill.x, pill.y, pill.w, pill.h, pill.h / 2);
        ctx.fillStyle = collapsed ? pillBg : 'rgba(15, 23, 42, 0.9)';
        ctx.fill();
        ctx.lineWidth = collapsed ? 1.25 : 1;
        ctx.strokeStyle = collapsed ? accent : 'rgba(148, 163, 184, 0.5)';
        ctx.stroke();
        const fontPx = Math.max(10, Math.min(15, pill.h * 0.56));
        ctx.font = `700 ${fontPx}px ui-monospace, SFMono-Regular, monospace`;
        ctx.fillStyle = collapsed ? '#ffffff' : '#cbd5e1';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(pill.label, pill.x + pill.w / 2, pill.y + pill.h / 2 + 0.5);
        ctx.textAlign = 'left';
      };

      for (const n of nodesRef.current) {
        const { x: nx, y: ny, scale: nScale, alpha: nAlpha } = getAnimPose(n);
        const nw = n.width ?? DEFAULT_W;
        const nh = n.height ?? DEFAULT_H;

        if (nx + nw < visMinX || nx > visMaxX || ny + nh < visMinY || ny > visMaxY) {
          continue;
        }

        const data = n.data;
        const palette = TYPE_STYLES[data.type] || TYPE_STYLES.function;
        const isSelected = n.id === selId;
        const isHovered = n.id === hovId;
        const isHoverNeighbor = hoverNeighborIds.has(n.id);
        const isNewlyPopped =
          showExpandGlow && (n.id === activeAnim!.highlightParentId || activeAnim!.highlightChildIds.has(n.id));
        const impactDepth = typeof data.impactDepth === 'number' ? data.impactDepth : null;
        const flowStep = typeof data.flowStep === 'number' ? data.flowStep : null;
        const secSev = data.securitySeverity || null;
        const secCount = typeof data.securityCount === 'number' ? data.securityCount : 0;
        const churnCount = typeof data.churnCount === 'number' ? data.churnCount : 0;
        const isBugMagnet = Boolean(data.isBugMagnet);
        const ruleSev = data.ruleViolationSeverity || null;
        const ruleCount = typeof data.ruleViolationCount === 'number' ? data.ruleViolationCount : 0;
        const instability = typeof data.instability === 'number' ? data.instability : 0;
        const pagerank = typeof data.pagerank === 'number' ? data.pagerank : 0;
        const healthGrade = data.healthGrade;

        let healthAccent: string | null = null;
        let healthAura: string | null = null;
        let healthDim = false;
        if (data.showHealth && !data.isRoot) {
          if (healthGrade === 'critical' || (!healthGrade && instability >= 0.7)) {
            healthAccent = '#fb7185';
            healthAura = 'rgba(244, 63, 94, 0.34)';
          } else if (healthGrade === 'hotspot' || (!healthGrade && pagerank >= 0.5)) {
            healthAccent = '#fbbf24';
            healthAura = 'rgba(245, 158, 11, 0.3)';
          } else if (healthGrade === 'healthy') {
            healthAccent = '#34d399';
            healthAura = 'rgba(52, 211, 153, 0.24)';
          } else {
            healthAccent = '#64748b';
            healthAura = 'rgba(100, 116, 139, 0.14)';
            healthDim = true;
          }
        }

        let borderColor = palette.rim;
        let borderW = 1.35;
        let auraColor = palette.glow;
        let auraWidth = 3;
        if (impactDepth === 1) {
          borderColor = '#fb7185';
          borderW = 2.2;
          auraColor = 'rgba(244, 63, 94, 0.34)';
          auraWidth = 6;
        } else if (impactDepth !== null && impactDepth >= 2) {
          borderColor = '#fbbf24';
          borderW = 2;
          auraColor = 'rgba(251, 191, 36, 0.28)';
          auraWidth = 5;
        } else if (flowStep !== null) {
          borderColor = '#22d3ee';
          borderW = 2.25;
          auraColor = 'rgba(34, 211, 238, 0.36)';
          auraWidth = 6;
        } else if (secSev) {
          borderColor = secSev === 'critical' ? '#f43f5e' : secSev === 'high' ? '#fb923c' : '#eab308';
          borderW = secSev === 'critical' ? 2.3 : 2.0;
          auraColor =
            secSev === 'critical'
              ? 'rgba(244, 63, 94, 0.36)'
              : secSev === 'high'
                ? 'rgba(251, 146, 60, 0.32)'
                : 'rgba(234, 179, 8, 0.28)';
          auraWidth = 6;
        } else if (data.brokenByDeletion) {
          borderColor = '#fb923c';
          borderW = 2.1;
          auraColor = 'rgba(251, 146, 60, 0.32)';
          auraWidth = 5.5;
        } else if (ruleSev) {
          borderColor = ruleSev === 'error' ? '#ef4444' : '#f59e0b';
          borderW = ruleSev === 'error' ? 2.35 : 2.0;
          auraColor = ruleSev === 'error' ? 'rgba(239, 68, 68, 0.4)' : 'rgba(245, 158, 11, 0.3)';
          auraWidth = 6;
        } else if (isBugMagnet || churnCount > 0) {
          borderColor = isBugMagnet ? '#f97316' : '#f59e0b';
          borderW = isBugMagnet ? 2.25 : 1.8;
          auraColor = isBugMagnet ? 'rgba(249, 115, 22, 0.36)' : 'rgba(245, 158, 11, 0.25)';
          auraWidth = isBugMagnet ? 6 : 4.5;
        } else if (isSelected) {
          borderColor = '#a8adff';
          borderW = 2.4;
          auraColor = 'rgba(129, 140, 248, 0.36)';
          auraWidth = 6;
        } else if (isHovered) {
          borderColor = '#ffffff';
          borderW = 2;
          auraColor = 'rgba(255, 255, 255, 0.28)';
          auraWidth = 5;
        } else if (isHoverNeighbor || isNewlyPopped) {
          borderColor = '#38bdf8';
          borderW = 1.9;
          auraColor = 'rgba(56, 189, 248, 0.3)';
          auraWidth = 4.5;
        } else if (healthAccent) {
          borderColor = healthAccent;
          borderW = healthDim ? 1.15 : 2.15;
          auraColor = healthAura!;
          auraWidth = healthDim ? 2 : 5.2;
        }

        const accentRibbonColor =
          flowStep !== null && !isSelected && impactDepth === null
            ? '#06b6d4'
            : secSev && !isSelected && impactDepth === null
              ? secSev === 'critical'
                ? '#f43f5e'
                : secSev === 'high'
                  ? '#fb923c'
                  : '#eab308'
              : ruleSev && !isSelected && impactDepth === null
                ? ruleSev === 'error'
                  ? '#ef4444'
                  : '#f59e0b'
                : data.brokenByDeletion && !isSelected && impactDepth === null
                  ? '#fb923c'
                  : (isBugMagnet || churnCount > 0) && !isSelected && impactDepth === null
                    ? isBugMagnet
                      ? '#f97316'
                      : '#f59e0b'
                    : healthAccent && !isSelected && impactDepth === null
                      ? healthAccent
                      : palette.c2;

        ctx.save();
        if (data.dimmed) ctx.globalAlpha = 0.28;
        else if (data.contextMuted && !isSelected && !isHovered && !isHoverNeighbor) ctx.globalAlpha = 0.58;
        else if (healthDim && !isSelected && !isHovered && !isHoverNeighbor) ctx.globalAlpha = 0.62;
        if (nAlpha < 0.999) ctx.globalAlpha *= nAlpha;
        if (nScale < 0.999) {
          const cx = nx + nw / 2;
          const cy = ny + nh / 2;
          ctx.translate(cx, cy);
          ctx.scale(nScale, nScale);
          ctx.translate(-cx, -cy);
        }

        if (lod === 0) {
          drawRoundRectPath(ctx, nx, ny, nw, nh, 14);
          ctx.fillStyle = palette.bgTop;
          ctx.fill();
          ctx.strokeStyle =
            isSelected ||
            isHovered ||
            impactDepth !== null ||
            flowStep !== null ||
            secSev ||
            ruleSev ||
            isBugMagnet ||
            churnCount > 0 ||
            data.brokenByDeletion ||
            healthAccent
              ? borderColor
              : palette.rim;
          ctx.lineWidth = (isSelected || isHovered || (healthAccent && !healthDim) ? 2.6 : 1.4) * invLine;
          ctx.stroke();

          drawRoundRectPath(ctx, nx, ny, 20, nh, 10);
          ctx.fillStyle = accentRibbonColor;
          ctx.fill();

          if (data.isRoot) {
            const heroFontPx = Math.min(88, 16 * invZ);
            ctx.font = `700 ${heroFontPx}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(fitText(ctx, data.name || 'Repository', nw * 1.4), nx + nw / 2, ny - heroFontPx * 0.9);
          } else if (
            !data.dimmed &&
            (data.type === 'folder' || data.type === 'file' || isSelected || isHovered || impactDepth !== null)
          ) {
            landmarkPills.push({
              x: nx + nw / 2,
              y: ny - 8 * invZ,
              text: data.name || '',
              color: isSelected || impactDepth !== null ? borderColor : palette.c2,
            });
          }
          ctx.restore();
          continue;
        }

        // Flagship Elevated Repository Hero Root Card
        if (data.isRoot) {
          drawRoundRectPath(ctx, nx - 4, ny - 4, nw + 8, nh + 8, 20);
          ctx.strokeStyle = 'rgba(129, 140, 248, 0.22)';
          ctx.lineWidth = 8;
          ctx.stroke();

          drawRoundRectPath(ctx, nx, ny, nw, nh, 17);
          const heroGrad = ctx.createLinearGradient(nx, ny, nx + nw, ny + nh);
          heroGrad.addColorStop(0, '#1e245a');
          heroGrad.addColorStop(0.55, '#13193f');
          heroGrad.addColorStop(1, '#0b1029');
          ctx.fillStyle = heroGrad;
          ctx.fill();

          const heroBloom = ctx.createRadialGradient(nx + 44, ny + nh / 2, 6, nx + 44, ny + nh / 2, 130);
          heroBloom.addColorStop(0, 'rgba(253, 230, 138, 0.2)');
          heroBloom.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = heroBloom;
          ctx.fill();

          ctx.lineWidth = isSelected || isHovered ? 2.8 : 2;
          ctx.strokeStyle = isSelected ? '#fde68a' : palette.rim;
          ctx.stroke();

          const auroraBar = ctx.createLinearGradient(nx + 20, ny, nx + nw - 20, ny);
          auroraBar.addColorStop(0, 'rgba(96, 165, 250, 0)');
          auroraBar.addColorStop(0.25, '#8187ff');
          auroraBar.addColorStop(0.5, '#fde68a');
          auroraBar.addColorStop(0.75, '#5eead4');
          auroraBar.addColorStop(1, 'rgba(94, 234, 212, 0)');
          ctx.beginPath();
          ctx.moveTo(nx + 20, ny + 1.5);
          ctx.lineTo(nx + nw - 20, ny + 1.5);
          ctx.strokeStyle = auroraBar;
          ctx.lineWidth = 2.5;
          ctx.stroke();

          // Hero Emblem Icon
          drawRoundRectPath(ctx, nx + 18, ny + 21, 50, 50, 13);
          const heroIconGrad = ctx.createLinearGradient(nx + 18, ny + 21, nx + 68, ny + 71);
          heroIconGrad.addColorStop(0, '#6366f1');
          heroIconGrad.addColorStop(1, '#f59e0b');
          ctx.fillStyle = heroIconGrad;
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.4)';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          drawTypeGlyph(ctx, 'root', nx + 43, ny + 46);

          // Pill badge
          ctx.font = '700 10px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
          drawRoundRectPath(ctx, nx + 80, ny + 16, 108, 17, 5);
          ctx.fillStyle = 'rgba(253, 230, 138, 0.16)';
          ctx.fill();
          ctx.fillStyle = '#fde68a';
          ctx.textBaseline = 'middle';
          ctx.fillText('REPOSITORY ROOT', nx + 87, ny + 24.5);

          // Bigger Bold Hero Font
          const titleFontPx = Math.min(34, Math.max(21, 15.5 * invZ));
          ctx.font = `700 ${titleFontPx}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.fillStyle = '#ffffff';
          ctx.textBaseline = 'top';
          ctx.fillText(fitText(ctx, data.name || 'Repository', nw - 98), nx + 80, ny + 40);

          if (typeof data.filesCount === 'number') {
            const metaText = `${data.filesCount} files`;
            ctx.font = '600 10px ui-monospace, SFMono-Regular, monospace';
            const mw = ctx.measureText(metaText).width + 14;
            drawRoundRectPath(ctx, nx + nw - mw - 14, ny + 16, mw, 17, 5);
            ctx.fillStyle = 'rgba(129, 140, 248, 0.2)';
            ctx.fill();
            ctx.fillStyle = '#c7d2fe';
            ctx.textBaseline = 'middle';
            ctx.fillText(metaText, nx + nw - mw - 7, ny + 24.5);
          }

          ctx.fillStyle = '#070b1e';
          ctx.strokeStyle = '#fde68a';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(nx + nw / 2, ny + nh, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.restore();
          continue;
        }

        // Ambient glow halo around card
        drawRoundRectPath(ctx, nx, ny, nw, nh, 14);
        ctx.strokeStyle = auraColor;
        ctx.lineWidth = auraWidth;
        ctx.stroke();

        // Rich vertical jewel-toned card gradient + subtle radial corner backlight
        const cardGrad = ctx.createLinearGradient(nx, ny, nx, ny + nh);
        cardGrad.addColorStop(0, palette.bgTop);
        cardGrad.addColorStop(1, palette.bgBottom);
        drawRoundRectPath(ctx, nx, ny, nw, nh, 13);
        ctx.fillStyle = cardGrad;
        ctx.fill();

        const cornerGlow = ctx.createRadialGradient(nx + 34, ny + 32, 4, nx + 34, ny + 32, 84);
        cornerGlow.addColorStop(0, palette.pillBg);
        cornerGlow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = cornerGlow;
        ctx.fill();

        // Sharp outer rim
        ctx.lineWidth = borderW;
        ctx.strokeStyle = borderColor;
        ctx.stroke();

        // Top specular laser highlight gradient
        const topLaser = ctx.createLinearGradient(nx + 16, ny, nx + nw - 16, ny);
        topLaser.addColorStop(0, 'rgba(255,255,255,0)');
        topLaser.addColorStop(0.28, accentRibbonColor);
        topLaser.addColorStop(0.55, 'rgba(255,255,255,0.45)');
        topLaser.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.beginPath();
        ctx.moveTo(nx + 16, ny + 1);
        ctx.lineTo(nx + nw - 16, ny + 1);
        ctx.strokeStyle = topLaser;
        ctx.lineWidth = 1.4;
        ctx.stroke();

        // Left luminous type or health accent ribbon
        drawRoundRectPath(ctx, nx + 5, ny + 11, 3.8, nh - 22, 2);
        ctx.fillStyle = accentRibbonColor;
        ctx.fill();

        const collapsePill = getCollapsePillRect(nx, ny, nw, nh, data, zoom);

        if (lod === 1) {
          // Light/medium zoom: styled glow dot + crisp screen-readable typography
          ctx.beginPath();
          ctx.arc(nx + 21, ny + nh / 2, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = accentRibbonColor;
          ctx.fill();
          const fontPx = Math.min(26, Math.max(15, 11 * invZ));
          ctx.font = `600 ${fontPx}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
          ctx.fillStyle = '#f8fafc';
          ctx.textBaseline = 'middle';
          const textLimit = nw - 40 - (collapsePill ? collapsePill.w + 10 : 0);
          ctx.fillText(fitText(ctx, data.name || '', Math.max(40, textLimit)), nx + 33, ny + nh / 2);

          if (collapsePill) {
            drawCollapsePill(collapsePill, Boolean(data.isCollapsed), palette.c2, palette.pillBg);
          }

          ctx.fillStyle = '#080d22';
          ctx.strokeStyle = palette.c2;
          ctx.lineWidth = 1.6 * invLine;
          ctx.beginPath();
          ctx.arc(nx + nw / 2, ny, 3.2 * invLine, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(nx + nw / 2, ny + nh, 3.2 * invLine, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          continue;
        }

        // LOD 2: Flagship Jewel Glass Card with glowing icon medallion & degree badge
        drawRoundRectPath(ctx, nx + 14, ny + 12, 40, 40, 11);
        ctx.fillStyle = palette.glow;
        ctx.fill();

        drawRoundRectPath(ctx, nx + 16, ny + 14, 36, 36, 9);
        const iconGrad = ctx.createLinearGradient(nx + 16, ny + 14, nx + 52, ny + 50);
        iconGrad.addColorStop(0, palette.c1);
        iconGrad.addColorStop(1, palette.c2);
        ctx.fillStyle = iconGrad;
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.34)';
        ctx.lineWidth = 1;
        ctx.stroke();
        drawTypeGlyph(ctx, data.type, nx + 34, ny + 32);

        // Colored Type Pill Badge
        const typeText = (data.type || 'node').toUpperCase();
        ctx.font = '700 9px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
        const pillW = Math.min(72, ctx.measureText(typeText).width + 12);
        drawRoundRectPath(ctx, nx + 60, ny + 12, pillW, 15, 4);
        ctx.fillStyle = palette.pillBg;
        ctx.fill();
        ctx.fillStyle = palette.c2;
        ctx.textBaseline = 'middle';
        ctx.fillText(typeText, nx + 66, ny + 19.5);

        // Crisp Adaptive Name
        const nameFontPx = Math.min(18, Math.max(13.5, 11 * invZ));
        ctx.font = `600 ${nameFontPx}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'top';
        const lod2TextLimit = nw - 80 - (collapsePill ? collapsePill.w + 8 : 0);
        ctx.fillText(fitText(ctx, data.name || '', Math.max(48, lod2TextLimit)), nx + 60, ny + 32);

        if (collapsePill) {
          drawCollapsePill(collapsePill, Boolean(data.isCollapsed), palette.c2, palette.pillBg);
        }

        // Right corner chip: Impact Hop / Health PR / Ca·Ce connections / Live Pulse Dot
        const ca = typeof data.ca === 'number' ? data.ca : 0;
        const ce = typeof data.ce === 'number' ? data.ce : 0;
        if (impactDepth !== null) {
          const impactLabel = impactDepth === 1 ? 'DIRECT' : `STEP ${impactDepth}`;
          const pillBg = impactDepth === 1 ? 'rgba(244, 63, 94, 0.28)' : 'rgba(245, 158, 11, 0.26)';
          const pillFg = impactDepth === 1 ? '#fda4af' : '#fcd34d';
          const pillBorder = impactDepth === 1 ? 'rgba(251, 113, 133, 0.6)' : 'rgba(251, 191, 36, 0.55)';
          ctx.font = '700 9px ui-monospace, SFMono-Regular, monospace';
          const pillW = Math.max(44, ctx.measureText(impactLabel).width + 12);
          drawRoundRectPath(ctx, nx + nw - pillW - 8, ny + 10, pillW, 17, 5);
          ctx.fillStyle = pillBg;
          ctx.fill();
          ctx.strokeStyle = pillBorder;
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.fillStyle = pillFg;
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'center';
          ctx.fillText(impactLabel, nx + nw - pillW / 2 - 8, ny + 18.5);
          ctx.textAlign = 'left';
        } else if (flowStep !== null) {
          const flowLabel = `FLOW #${flowStep}`;
          ctx.font = '700 8.5px ui-monospace, SFMono-Regular, monospace';
          const fPillW = Math.max(48, ctx.measureText(flowLabel).width + 12);
          drawRoundRectPath(ctx, nx + nw - fPillW - 8, ny + 10, fPillW, 17, 5);
          ctx.fillStyle = 'rgba(6, 182, 212, 0.26)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(34, 211, 238, 0.65)';
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.fillStyle = '#67e8f9';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'center';
          ctx.fillText(flowLabel, nx + nw - fPillW / 2 - 8, ny + 18.5);
          ctx.textAlign = 'left';
        } else if (secSev) {
          const secLabel = `${secSev === 'critical' ? 'CRIT' : secSev === 'high' ? 'HIGH' : 'WARN'}${secCount > 1 ? ` · ${secCount}` : ''}`;
          ctx.font = '700 8.5px ui-monospace, SFMono-Regular, monospace';
          const sPillW = Math.max(44, ctx.measureText(secLabel).width + 12);
          drawRoundRectPath(ctx, nx + nw - sPillW - 8, ny + 10, sPillW, 17, 5);
          ctx.fillStyle =
            secSev === 'critical'
              ? 'rgba(244, 63, 94, 0.28)'
              : secSev === 'high'
                ? 'rgba(249, 115, 22, 0.28)'
                : 'rgba(234, 179, 8, 0.24)';
          ctx.fill();
          ctx.strokeStyle =
            secSev === 'critical'
              ? 'rgba(251, 113, 133, 0.7)'
              : secSev === 'high'
                ? 'rgba(251, 146, 60, 0.7)'
                : 'rgba(250, 204, 21, 0.65)';
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.fillStyle = secSev === 'critical' ? '#fda4af' : secSev === 'high' ? '#fdba74' : '#fde047';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'center';
          ctx.fillText(secLabel, nx + nw - sPillW / 2 - 8, ny + 18.5);
          ctx.textAlign = 'left';
        } else if (ruleSev) {
          const rLabel = `${ruleSev === 'error' ? 'RULE ERR' : 'RULE WARN'}${ruleCount > 1 ? ` · ${ruleCount}` : ''}`;
          ctx.font = '700 8.5px ui-monospace, SFMono-Regular, monospace';
          const rPillW = Math.max(54, ctx.measureText(rLabel).width + 12);
          drawRoundRectPath(ctx, nx + nw - rPillW - 8, ny + 10, rPillW, 17, 5);
          ctx.fillStyle = ruleSev === 'error' ? 'rgba(239, 68, 68, 0.30)' : 'rgba(245, 158, 11, 0.25)';
          ctx.fill();
          ctx.strokeStyle = ruleSev === 'error' ? 'rgba(248, 113, 113, 0.78)' : 'rgba(251, 191, 36, 0.68)';
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.fillStyle = ruleSev === 'error' ? '#fecaca' : '#fde68a';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'center';
          ctx.fillText(rLabel, nx + nw - rPillW / 2 - 8, ny + 18.5);
          ctx.textAlign = 'left';
        } else if (data.brokenByDeletion) {
          const brokenLabel = 'BROKEN REF';
          ctx.font = '700 8.5px ui-monospace, SFMono-Regular, monospace';
          const pillW = Math.max(58, ctx.measureText(brokenLabel).width + 12);
          drawRoundRectPath(ctx, nx + nw - pillW - 8, ny + 10, pillW, 17, 5);
          ctx.fillStyle = 'rgba(249, 115, 22, 0.28)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(251, 146, 60, 0.7)';
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.fillStyle = '#fdba74';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'center';
          ctx.fillText(brokenLabel, nx + nw - pillW / 2 - 8, ny + 18.5);
          ctx.textAlign = 'left';
        } else if (isBugMagnet || churnCount > 0) {
          const churnLabel = isBugMagnet ? `HOT · ${churnCount}` : `${churnCount} COMMITS`;
          ctx.font = '700 8.5px ui-monospace, SFMono-Regular, monospace';
          const cPillW = Math.max(50, ctx.measureText(churnLabel).width + 12);
          drawRoundRectPath(ctx, nx + nw - cPillW - 8, ny + 10, cPillW, 17, 5);
          ctx.fillStyle = isBugMagnet ? 'rgba(249, 115, 22, 0.30)' : 'rgba(245, 158, 11, 0.22)';
          ctx.fill();
          ctx.strokeStyle = isBugMagnet ? 'rgba(251, 146, 60, 0.75)' : 'rgba(251, 191, 36, 0.6)';
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.fillStyle = isBugMagnet ? '#fdba74' : '#fde68a';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'center';
          ctx.fillText(churnLabel, nx + nw - cPillW / 2 - 8, ny + 18.5);
          ctx.textAlign = 'left';
        } else if (data.showHealth && !data.isRoot) {
          const label =
            data.healthBadge ||
            (healthGrade === 'critical'
              ? `RISK ${Math.round(instability * 100)}%`
              : healthGrade === 'hotspot'
                ? 'CORE HUB'
                : healthGrade === 'healthy'
                  ? 'HEALTHY'
                  : 'STATIC');
          const bgFill =
            healthGrade === 'critical'
              ? 'rgba(244, 63, 94, 0.24)'
              : healthGrade === 'hotspot'
                ? 'rgba(245, 158, 11, 0.24)'
                : healthGrade === 'healthy'
                  ? 'rgba(16, 185, 129, 0.22)'
                  : 'rgba(100, 116, 139, 0.2)';
          const fgColor =
            healthGrade === 'critical'
              ? '#fda4af'
              : healthGrade === 'hotspot'
                ? '#fcd34d'
                : healthGrade === 'healthy'
                  ? '#6ee7b7'
                  : '#94a3b8';
          ctx.font = '700 9px ui-monospace, SFMono-Regular, monospace';
          const hw = Math.max(42, ctx.measureText(label).width + 12);
          drawRoundRectPath(ctx, nx + nw - hw - 8, ny + 10, hw, 17, 5);
          ctx.fillStyle = bgFill;
          ctx.fill();
          ctx.strokeStyle = healthAccent || fgColor;
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.fillStyle = fgColor;
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'center';
          ctx.fillText(label, nx + nw - hw / 2 - 8, ny + 18.5);
          ctx.textAlign = 'left';
        } else if (ca > 0 || ce > 0) {
          const degLabel = `${ca}·${ce}`;
          ctx.font = '600 9px ui-monospace, SFMono-Regular, monospace';
          const degW = Math.max(28, ctx.measureText(degLabel).width + 10);
          drawRoundRectPath(ctx, nx + nw - degW - 8, ny + 11, degW, 16, 5);
          ctx.fillStyle = 'rgba(255,255,255,0.06)';
          ctx.fill();
          ctx.fillStyle = '#94a3b8';
          ctx.textBaseline = 'middle';
          ctx.fillText(degLabel, nx + nw - degW - 3, ny + 19);
        } else {
          ctx.beginPath();
          ctx.arc(nx + nw - 13, ny + 16, 5, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(74, 222, 128, 0.22)';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(nx + nw - 13, ny + 16, 2.6, 0, Math.PI * 2);
          ctx.fillStyle = '#4ade80';
          ctx.fill();
        }

        // Top & bottom glowing circuit socket anchor rings
        ctx.fillStyle = '#070b1e';
        ctx.strokeStyle = palette.c2;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(nx + nw / 2, ny, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(nx + nw / 2, ny + nh, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.restore();
      }

      // Draw readable floating landmark pills on top in LOD 0 (overview zoom)
      if (lod === 0 && landmarkPills.length > 0) {
        const lmFontPx = Math.min(64, 11 * invZ);
        ctx.save();
        ctx.font = `600 ${lmFontPx}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const maxLandmarks = Math.min(landmarkPills.length, 45);
        for (let i = 0; i < maxLandmarks; i++) {
          const lm = landmarkPills[i];
          const label = lm.text.length > 22 ? `${lm.text.slice(0, 21)}…` : lm.text;
          const tw = ctx.measureText(label).width;
          const pw = tw + lmFontPx * 1.1;
          const ph = lmFontPx * 1.55;
          drawRoundRectPath(ctx, lm.x - pw / 2, lm.y - ph / 2, pw, ph, ph * 0.35);
          ctx.fillStyle = 'rgba(8, 13, 34, 0.9)';
          ctx.fill();
          ctx.lineWidth = Math.max(1, 1.1 * invZ);
          ctx.strokeStyle = lm.color;
          ctx.stroke();
          ctx.fillStyle = '#f1f5f9';
          ctx.fillText(label, lm.x, lm.y);
        }
        ctx.restore();
      }

      ctx.restore();
      drawMinimap(cam, vw, vh);
    };

    const tick = (now: number) => {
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

      drawScene(now);
      const anim = animRef.current;
      const animRunning = Boolean(anim && now < anim.highlightUntilMs);
      if (anim && now >= anim.highlightUntilMs) {
        animRef.current = null;
      }
      if (settling || animRunning || (hasActiveFlowRef.current && !document.hidden)) {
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
      hoveredEdgeIdRef.current = null;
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

    const hitTestEdge = (sx: number, sy: number): { edge: CanvasEdge; srcName: string; tgtName: string } | null => {
      const cam = camRef.current;
      const wx = (sx - cam.x) / cam.zoom;
      const wy = (sy - cam.y) / cam.zoom;
      const thresh = Math.max(11, 14 / cam.zoom);
      const map = nodeMapRef.current;
      let best: { edge: CanvasEdge; srcName: string; tgtName: string; score: number } | null = null;

      for (const e of edgesRef.current) {
        const sNode = map.get(e.source);
        const tNode = map.get(e.target);
        if (!sNode || !tNode) continue;
        const { sx: x1, sy: y1, tx: x2, ty: y2 } = getEdgeAnchors(sNode, tNode, e, DEFAULT_W, DEFAULT_H);
        const bowPad = e.type === 'containment' ? 0 : 195;
        const minEx = Math.min(x1, x2, e.route?.spineX ?? x1) - bowPad;
        const maxEx = Math.max(x1, x2, e.route?.spineX ?? x1) + bowPad;
        const minEy = Math.min(y1, y2, e.route?.parentBusY ?? y1, e.route?.rowBusY ?? y1) - bowPad;
        const maxEy = Math.max(y1, y2, e.route?.parentBusY ?? y1, e.route?.rowBusY ?? y1) + bowPad;
        if (wx < minEx - thresh || wx > maxEx + thresh || wy < minEy - thresh || wy > maxEy + thresh) {
          continue;
        }
        let minD = Infinity;
        if (e.type === 'containment') {
          let prev = sampleContainmentCurvePoint(x1, y1, x2, y2, 0, e.route);
          for (let step = 1; step <= 12; step++) {
            const cur = sampleContainmentCurvePoint(x1, y1, x2, y2, step / 12, e.route);
            const d = distToSegment(wx, wy, prev[0], prev[1], cur[0], cur[1]);
            if (d < minD) minD = d;
            prev = cur;
          }
        } else if (cam.zoom < 0.14 || Math.hypot(x2 - x1, y2 - y1) < 4) {
          minD = distToSegment(wx, wy, x1, y1, x2, y2);
        } else {
          const [c1x, c1y, c2x, c2y] = getOverlayBezierPoints(x1, y1, x2, y2);
          let prevX = x1;
          let prevY = y1;
          for (let step = 1; step <= 16; step++) {
            const [px, py] = evalCubicBezier(x1, y1, c1x, c1y, c2x, c2y, x2, y2, step / 16);
            const d = distToSegment(wx, wy, prevX, prevY, px, py);
            if (d < minD) minD = d;
            prevX = px;
            prevY = py;
          }
        }
        // Favor Call / Import overlay arcs cleanly when overlapping nearby containment tree lines
        const score = e.type === 'containment' ? minD : minD - thresh * 0.25;
        if (minD <= thresh && (!best || score < best.score)) {
          best = { edge: e, srcName: sNode.data.name, tgtName: tNode.data.name, score };
        }
      }
      return best ? { edge: best.edge, srcName: best.srcName, tgtName: best.tgtName } : null;
    };

    let draggingMode: 'none' | 'pan' | 'node' = 'none';
    let dragNode: CanvasNode | null = null;
    let dragStartPos = { x: 0, y: 0 };
    let dragMoved = false;
    let startClientX = 0;
    let startClientY = 0;
    let lastClientX = 0;
    let lastClientY = 0;

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (document.activeElement instanceof HTMLElement && document.activeElement !== canvas) {
        document.activeElement.blur();
      }
      canvas.setPointerCapture(e.pointerId);
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      startClientX = lastClientX = e.clientX;
      startClientY = lastClientY = e.clientY;
      dragMoved = false;

      const hit = hitTest(sx, sy);
      if (hit) {
        draggingMode = 'node';
        dragNode = hit;
        dragStartPos = { x: hit.position.x, y: hit.position.y };
        hit.position = { ...dragStartPos };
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
        camRef.current.x += dx;
        camRef.current.y += dy;
        targetCamRef.current.x = camRef.current.x;
        targetCamRef.current.y = camRef.current.y;
        setHoverTip(null);
        scheduleFrame();
        return;
      }

      if (draggingMode === 'node' && dragNode) {
        const totalDist = Math.hypot(e.clientX - startClientX, e.clientY - startClientY);
        if (totalDist > 5) {
          dragMoved = true;
          const z = camRef.current.zoom;
          dragNode.position = {
            x: dragStartPos.x + (e.clientX - startClientX) / z,
            y: dragStartPos.y + (e.clientY - startClientY) / z,
          };
          setHoverTip(null);
          scheduleFrame();
        }
        return;
      }

      // Hover detection when idle (update React tooltip only when hovered node or edge changes)
      const hit = hitTest(sx, sy);
      const nextNodeId = hit ? hit.id : null;
      const hitEdge = !hit ? hitTestEdge(sx, sy) : null;
      const nextEdgeId = hitEdge ? hitEdge.edge.id : null;

      if (hoveredIdRef.current !== nextNodeId || hoveredEdgeIdRef.current !== nextEdgeId) {
        hoveredIdRef.current = nextNodeId;
        hoveredEdgeIdRef.current = nextEdgeId;
        setCursorStyle(hit || hitEdge ? 'pointer' : 'grab');
        if (hit && camRef.current.zoom < 0.65) {
          const cardScreenX = hit.position.x * camRef.current.zoom + camRef.current.x;
          const cardScreenY = hit.position.y * camRef.current.zoom + camRef.current.y;
          setHoverTip({ kind: 'node', x: cardScreenX, y: cardScreenY, name: hit.data.name, type: hit.data.type });
        } else if (hitEdge) {
          setHoverTip({
            kind: 'edge',
            x: sx,
            y: sy,
            source: hitEdge.srcName,
            target: hitEdge.tgtName,
            rel: edgeRelationLabel(hitEdge.edge.type),
            color: hitEdge.edge.color,
          });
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
      const wasDragged = dragMoved;
      draggingMode = 'none';
      dragNode = null;
      dragMoved = false;

      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const totalDist = Math.hypot(e.clientX - startClientX, e.clientY - startClientY);
      if (mode === 'node' && targetNode) {
        if (!wasDragged && totalDist <= 5) {
          targetNode.position = { ...dragStartPos };
          const cam = camRef.current;
          const wx = (sx - cam.x) / cam.zoom;
          const wy = (sy - cam.y) / cam.zoom;
          const nw = targetNode.width ?? DEFAULT_W;
          const nh = targetNode.height ?? DEFAULT_H;
          const pill = getCollapsePillRect(
            targetNode.position.x,
            targetNode.position.y,
            nw,
            nh,
            targetNode.data,
            cam.zoom
          );
          if (
            pill &&
            onToggleCollapseRef.current &&
            wx >= pill.x - 6 &&
            wx <= pill.x + pill.w + 6 &&
            wy >= pill.y - 6 &&
            wy <= pill.y + pill.h + 6
          ) {
            onToggleCollapseRef.current(targetNode.id);
          } else {
            onNodeClickRef.current(targetNode.id);
          }
        } else {
          onPosChangeRef.current?.(targetNode.id, { ...targetNode.position });
        }
      } else if (mode === 'pan' && totalDist <= 5) {
        onPaneClickRef.current();
      }

      const hit = hitTest(sx, sy);
      setCursorStyle(hit ? 'pointer' : 'grab');
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
      if (draggingMode === 'node' && dragNode) {
        dragNode.position = { ...dragStartPos };
        scheduleFrame();
      }
      draggingMode = 'none';
      dragNode = null;
      dragMoved = false;
      setCursorStyle('grab');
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
    canvas.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('dblclick', onDoubleClick);

    return () => {
      cancelAnimationFrame(rafRef.current);
      ro.disconnect();
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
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

      {hoverTip && hoverTip.kind === 'node' && (
        <div
          className="pointer-events-none absolute z-20 px-2.5 py-1 rounded-md bg-slate-950/95 border border-white/15 text-xs text-slate-100 shadow-lg whitespace-nowrap"
          style={{ left: Math.min(hoverTip.x + 12, sizeRef.current.w - 220), top: Math.max(8, hoverTip.y - 30) }}
        >
          <span className="uppercase text-[10px] text-indigo-300 font-semibold mr-1.5">{hoverTip.type}</span>
          <span className="font-mono">{hoverTip.name}</span>
        </div>
      )}

      {hoverTip && hoverTip.kind === 'edge' && (
        <div
          className="pointer-events-none absolute z-20 px-3 py-1.5 rounded-lg bg-slate-950/95 border border-white/20 text-xs text-slate-100 shadow-xl whitespace-nowrap flex items-center gap-2"
          style={{ left: Math.min(hoverTip.x + 14, sizeRef.current.w - 320), top: Math.max(8, hoverTip.y - 34) }}
        >
          <span className="font-mono text-slate-200 max-w-[120px] truncate">{hoverTip.source}</span>
          <span
            className="px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide border"
            style={{ color: hoverTip.color, borderColor: hoverTip.color, backgroundColor: 'rgba(13,20,48,0.9)' }}
          >
            {hoverTip.rel} →
          </span>
          <span className="font-mono text-white max-w-[120px] truncate">{hoverTip.target}</span>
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
