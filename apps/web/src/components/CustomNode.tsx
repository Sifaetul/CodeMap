import React, { memo } from 'react';
import { Handle, Position } from 'reactflow';
import { Box, Code2, Folder, FileCode2, Layers } from 'lucide-react';

const CustomNode = ({ data, selected }: any) => {
  const isFolder = data.type === 'folder';
  const isFile = data.type === 'file';
  const isModule = data.type === 'module';
  const isClass = data.type === 'class';

  let gradient = 'from-[#8a74e8] to-[#b49cf5]';
  let shadow = 'shadow-[0_0_15px_rgba(180,156,245,0.35)]';
  let Icon = Code2;

  if (isFolder) {
    gradient = 'from-[#c9a85a] to-[#f3dfa2]';
    shadow = 'shadow-[0_0_15px_rgba(243,223,162,0.35)]';
    Icon = Folder;
  } else if (isFile) {
    gradient = 'from-[#2fa89a] to-[#5fd4c4]';
    shadow = 'shadow-[0_0_15px_rgba(95,212,196,0.35)]';
    Icon = FileCode2;
  } else if (isModule) {
    gradient = 'from-[#5a5ee8] to-[#8187ff]';
    shadow = 'shadow-[0_0_15px_rgba(129,135,255,0.35)]';
    Icon = Layers;
  } else if (isClass) {
    gradient = 'from-[#3f8fd6] to-[#7cc4f5]';
    shadow = 'shadow-[0_0_15px_rgba(124,196,245,0.35)]';
    Icon = Box;
  }

  const impactDepth = typeof data.impactDepth === 'number' ? data.impactDepth : null;
  const isDimmed = Boolean(data.dimmed);
  const instability = typeof data.instability === 'number' ? data.instability : 0;
  const pagerank = typeof data.pagerank === 'number' ? data.pagerank : 0;

  let ringClass = selected ? `ring-2 ring-[#a8adff] ${shadow}` : 'hover:border-white/25';
  if (impactDepth === 1) {
    ringClass = 'ring-2 ring-rose-500 shadow-[0_0_20px_rgba(244,63,94,0.55)]';
  } else if (impactDepth !== null && impactDepth >= 2) {
    ringClass = 'ring-2 ring-amber-400 shadow-[0_0_16px_rgba(251,191,36,0.4)]';
  } else if (data.showHealth && !isFolder && !isFile) {
    if (instability >= 0.7) {
      ringClass = 'ring-1 ring-rose-400/70 shadow-[0_0_12px_rgba(251,113,133,0.28)]';
    } else if (pagerank >= 0.5) {
      ringClass = 'ring-1 ring-amber-300/70 shadow-[0_0_12px_rgba(252,211,77,0.25)]';
    }
  }

  return (
    <div
      className={`relative px-4 py-3 rounded-xl bg-[#0d1430] border border-white/10 ${ringClass} ${
        isDimmed ? 'opacity-30' : 'opacity-100'
      } w-[220px] h-[64px]`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="custom-node-detail w-3 h-3 bg-gray-800 border-2 border-gray-400 rounded-full"
      />

      <div className="flex items-center gap-3">
        <div className={`p-2 rounded-lg bg-gradient-to-br ${gradient} text-white border border-white/15`}>
          <Icon size={16} />
        </div>
        <div className="flex flex-col">
          <span className="custom-node-detail text-[10px] uppercase font-bold tracking-wider text-slate-400">
            {data.type}
          </span>
          <span className="text-sm font-semibold text-slate-100 truncate w-[140px]" title={data.name}>
            {data.name}
          </span>
        </div>
      </div>

      <div className="custom-node-detail absolute top-2 right-2 flex items-center space-x-1">
        {impactDepth !== null ? (
          <span
            className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
              impactDepth === 1 ? 'bg-rose-500/20 text-rose-300' : 'bg-amber-500/20 text-amber-300'
            }`}
          >
            {impactDepth === 1 ? 'DIRECT' : `STEP ${impactDepth}`}
          </span>
        ) : data.showHealth && !isFolder && !isFile ? (
          <span
            className="px-1.5 py-0.5 rounded bg-white/5 text-[9px] font-mono text-slate-300"
            title={`PageRank: ${pagerank} | Instability: ${instability}`}
          >
            PR {Math.round(pagerank * 100)}
          </span>
        ) : (
          !isFolder && !isFile && !isModule && <div className="w-1.5 h-1.5 rounded-full bg-green-400"></div>
        )}
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        className="custom-node-detail w-3 h-3 bg-gray-800 border-2 border-gray-400 rounded-full"
      />
    </div>
  );
};

export default memo(CustomNode, (prev, next) => (
  prev.selected === next.selected &&
  prev.data?.name === next.data?.name &&
  prev.data?.type === next.data?.type &&
  prev.data?.dimmed === next.data?.dimmed &&
  prev.data?.showHealth === next.data?.showHealth &&
  prev.data?.impactDepth === next.data?.impactDepth &&
  prev.data?.instability === next.data?.instability &&
  prev.data?.pagerank === next.data?.pagerank
));
