import { useRef, useState } from 'react';
import { useGraphStore } from '../../store/graphStore';
import { getReactFlowInstance } from '../../reactFlowInstance';
import { exportCanvasImage } from '../../utils/exportImage';
import {
  exportStateToFile,
  importStateFromFile,
  openFileWithPicker,
  saveFileAsWithPicker,
  writeStateToHandle,
  verifyPermission,
  supportsFileSystemAccess,
} from '../../store/persistence';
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
  const [importError, setImportError] = useState<string | null>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const dirty = useGraphStore((s) => s.dirty);
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  // 打开：File System Access 原生对话框优先，fallback 隐藏 input
  const handleOpen = async () => {
    if (fileBusy) return;
    setFileBusy(true);
    setImportError(null);
    try {
      // File System Access 模式
      const result = await openFileWithPicker();
      if (result) {
        useGraphStore.getState().importState(result.state);
        useGraphStore.getState().markSaved(result.handle);
        // importState 设 dirty=true + handle=null，markSaved 后 dirty=false + handle=result.handle
        // 但 importState 在 markSaved 前已设 handle=null，markSaved(result.handle) 覆盖正确
        return;
      }
      // fallback：不支持 File System Access，用隐藏 input
      if (!supportsFileSystemAccess()) {
        fileInputRef.current?.click();
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
      setTimeout(() => setImportError(null), 3000);
    } finally {
      setFileBusy(false);
    }
  };

  // 保存：有 handle 且权限在 → 写回原文件；否则走另存为
  const handleSave = async () => {
    if (fileBusy) return;
    const st = useGraphStore.getState();
    if (st.tasks.length === 0) return;
    setFileBusy(true);
    setImportError(null);
    try {
      const handle = st.currentFileHandle;
      if (handle && (await verifyPermission(handle, 'readwrite'))) {
        await writeStateToHandle(handle, st.exportState());
        useGraphStore.getState().markSaved(handle);
        return;
      }
      // 无 handle 或权限丢失 → 另存为
      await handleSaveAs();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
      setTimeout(() => setImportError(null), 3000);
    } finally {
      setFileBusy(false);
    }
  };

  // 另存为：File System Access 原生保存对话框优先，fallback 下载
  const handleSaveAs = async () => {
    if (fileBusy) return;
    const st = useGraphStore.getState();
    if (st.tasks.length === 0) return;
    setFileBusy(true);
    setImportError(null);
    try {
      const handle = await saveFileAsWithPicker(st.exportState(), 'schedule.json');
      if (handle) {
        useGraphStore.getState().markSaved(handle);
      } else {
        // fallback：不支持 File System Access 或用户取消另存为对话框，走下载
        // 用户取消时（handle=null）也走下载？不：取消应不操作。
        // 但 fallback（不支持）时 handle 也为 null，需区分。
        if (!supportsFileSystemAccess()) {
          exportStateToFile(st.exportState(), 'schedule.json');
          useGraphStore.getState().markSaved(null);
        }
        // 支持但用户取消：handle=null，不操作（保持原 dirty 状态）
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
      setTimeout(() => setImportError(null), 3000);
    } finally {
      setFileBusy(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // 允许重复选同一文件
    if (!file) return;
    try {
      const state = await importStateFromFile(file);
      useGraphStore.getState().importState(state);
      // fallback 模式无 handle，dirty=true（importState 已设）
      setImportError(null);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
      setTimeout(() => setImportError(null), 3000);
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
          onClick={handleOpen}
          disabled={fileBusy}
          title="打开 JSON 文件（Chrome/Edge 支持原生文件对话框，其他浏览器用文件选择器）"
        >
          打开
        </button>
        <button
          className="btn"
          onClick={handleSave}
          disabled={fileBusy || !dirty}
          title="保存到当前文件（首次保存或权限丢失时走另存为）"
        >
          保存{dirty ? ' *' : ''}
        </button>
        <button
          className="btn"
          onClick={handleSaveAs}
          disabled={fileBusy}
          title="另存为新文件（Chrome/Edge 原生保存对话框，其他浏览器下载文件）"
        >
          另存为
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          style={{ display: 'none' }}
          onChange={handleImportFile}
        />
        {importError && (
          <span
            className="toolbar__error"
            title={importError}
            onClick={() => setImportError(null)}
          >
            导入失败
          </span>
        )}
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
