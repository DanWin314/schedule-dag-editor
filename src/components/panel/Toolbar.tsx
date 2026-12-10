import { useState } from 'react';
import { useGraphStore } from '../../store/graphStore';
import { getReactFlowInstance } from '../../reactFlowInstance';
import { exportCanvasImage } from '../../utils/exportImage';
import type { GranularityKind, ColorMode } from '../../types';

const GRANULARITIES: GranularityKind[] = ['3h', 'day', 'week'];
const COLOR_MODES: { value: ColorMode; label: string }[] = [
  { value: 'progress', label: '推进' },
  { value: 'dependency', label: '依赖' },
  { value: 'type', label: '类型' },
  { value: 'complexity', label: '复杂度' },
];

export function Toolbar() {
  const config = useGraphStore((s) => s.config);
  const deleteMode = useGraphStore((s) => s.deleteMode);
  const setGranularity = useGraphStore((s) => s.setGranularity);
  const setColorMode = useGraphStore((s) => s.setColorMode);
  const toggleDeleteMode = useGraphStore((s) => s.toggleDeleteMode);
  const setGranularityLayoutMode = useGraphStore((s) => s.setGranularityLayoutMode);
  const undo = useGraphStore((s) => s.undo);
  const redo = useGraphStore((s) => s.redo);
  const canUndo = useGraphStore((s) => s.past.length > 0);
  const canRedo = useGraphStore((s) => s.future.length > 0);
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    if (exporting) return;
    const rf = getReactFlowInstance();
    if (!rf) return;
    const st = useGraphStore.getState();
    if (st.tasks.length === 0) return;
    setExporting(true);
    try {
      await exportCanvasImage(rf, st.tasks, st.edges, st.config);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="toolbar">
      <div className="toolbar__group">
        <span className="toolbar__label">粒度</span>
        {GRANULARITIES.map((g) => (
          <button
            key={g}
            className={`btn ${config.granularity === g ? 'btn--active' : ''}`}
            onClick={() => setGranularity(g)}
          >
            {g === '3h' ? '3h' : g === 'day' ? '天' : '周'}
          </button>
        ))}
      </div>

      <div className="toolbar__group">
        <span className="toolbar__label">排版</span>
        <button
          className={`btn ${config.granularityLayoutMode === 'equal' ? 'btn--active' : ''}`}
          onClick={() => setGranularityLayoutMode('equal')}
        >
          等宽
        </button>
        <button
          className={`btn ${config.granularityLayoutMode === 'fitContent' ? 'btn--active' : ''}`}
          onClick={() => setGranularityLayoutMode('fitContent')}
        >
          内容匹配
        </button>
      </div>

      <div className="toolbar__group">
        <span className="toolbar__label">染色</span>
        {COLOR_MODES.map((m) => (
          <button
            key={m.value}
            className={`btn ${config.colorMode === m.value ? 'btn--active' : ''}`}
            onClick={() => setColorMode(m.value)}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="toolbar__group">
        <button
          className={`btn ${deleteMode ? 'btn--danger btn--active' : ''}`}
          onClick={toggleDeleteMode}
        >
          删除模式
        </button>
      </div>

      <div className="toolbar__group">
        <button className="btn" onClick={undo} disabled={!canUndo}>
          撤销
        </button>
        <button className="btn" onClick={redo} disabled={!canRedo}>
          重做
        </button>
      </div>

      <div className="toolbar__group">
        <button
          className="btn"
          onClick={handleExport}
          disabled={exporting}
          title="导出整个画布为 PNG 图片（边界 = 所有任务的最早/最晚范围）"
        >
          {exporting ? '导出中…' : '导出图片'}
        </button>
      </div>
    </div>
  );
}
