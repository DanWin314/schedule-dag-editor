import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import { Handle, Position } from '@xyflow/react';
import type { Task } from '../../types';

export interface TaskNodeData extends Record<string, unknown> {
  task: Task;
  colorClasses: string[];
  displayDeadline: string;
  isFocus: boolean;
  deleteMode: boolean;
  isDangling?: boolean;
  isEditing?: boolean;
  onCommitEdit?: (content: string) => void;
  onCancelEdit?: () => void;
  /** 单击左 handle 创建同 ddl 前驱 */
  onCreatePredecessor?: () => void;
  /** 单击状态点循环切换状态 todo → doing → done → todo */
  onCycleStatus?: () => void;
}

export const TaskNode = memo(function TaskNode({ data, selected }: { data: TaskNodeData; selected?: boolean }) {
  const {
    task,
    colorClasses,
    displayDeadline,
    deleteMode,
    isDangling,
    isEditing,
    onCommitEdit,
    onCancelEdit,
    onCreatePredecessor,
    onCycleStatus,
  } = data;
  const classNames = [
    'task-node',
    ...colorClasses,
    // 视觉高亮只用 selected（框选/单选/Shift 多选统一），isFocus 仅作逻辑焦点（InfoPanel 对应），不做视觉
    selected ? 'task-node--selected' : '',
    deleteMode ? 'task-node--delete-mode' : '',
    isDangling ? 'dangling-highlight' : '',
    isEditing ? 'task-node--editing' : '',
  ].filter(Boolean).join(' ');

  const statusColor =
    task.status === 'done' ? 'var(--color-done)'
    : task.status === 'doing' ? 'var(--color-doing)'
    : 'var(--color-todo)';

  return (
    <div className={classNames}>
      <Handle
        type="target"
        position={Position.Left}
        id="t"
        style={{ background: '#1890ff', width: 10, height: 10 }}
        // 单击左 handle 创建同 ddl 前驱（覆盖 React Flow 的 click-connect 逻辑）。
        // 拖动建前驱/连边走 onPointerDown 路径，不受 onClick 覆盖影响。
        onClick={(e) => {
          e.stopPropagation();
          onCreatePredecessor?.();
        }}
      />
      <Handle
        type="source"
        position={Position.Right}
        id="s"
        style={{ background: '#52c41a', width: 10, height: 10 }}
      />
      {isEditing ? (
        <InlineEditor
          initial={task.content}
          onCommit={(v) => onCommitEdit?.(v)}
          onCancel={() => onCancelEdit?.()}
        />
      ) : (
        <div className="task-node__content">{task.content || '（空日程）'}</div>
      )}
      <div className="task-node__meta">
        <span
          className="task-node__status-dot"
          style={{ background: statusColor, cursor: 'pointer' }}
          title="单击切换状态"
          onClick={(e) => {
            e.stopPropagation();
            onCycleStatus?.();
          }}
        />
        {task.type && task.type !== 'default' && (
          <span className="task-node__type-badge">{task.type}</span>
        )}
        <span className="task-node__deadline">{displayDeadline}</span>
      </div>
    </div>
  );
});

/**
 * 节点内联编辑器（覆盖式）：
 * - textarea 绝对定位覆盖在 .task-node__content 位置上，节点容器尺寸完全不变（避免布局跳变）
 * - 宽高由父容器（content 占位区）决定，textarea width/height: 100% 填充
 * - 挂载即聚焦并选中全部文本；用 useLayoutEffect + rAF 确保在 React Flow 完成节点挂载后聚焦
 * - Enter 提交（含 Shift+Enter 换行）、Esc 取消、blur 提交
 * - 停止 keydown/mousedown 冒泡，避免触发画布快捷键和 React Flow 选中/拖动
 */
function InlineEditor({
  initial,
  onCommit,
  onCancel,
}: {
  initial: string;
  onCommit: (v: string) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // committed 标志防止 blur 与 Enter 同时触发两次提交
  const committedRef = useRef(false);

  // 用 useLayoutEffect + requestAnimationFrame 确保聚焦发生在 React Flow 节点挂载之后。
  // 仅 useEffect 在 React Flow 内有时机问题（节点 transform 应用与 focus 同帧导致焦点丢失）。
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const raf = requestAnimationFrame(() => {
      el.focus({ preventScroll: true });
      el.select();
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  // 兜底：rAF 后若仍失焦（极端时序），再尝试一次
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement === el) return;
    const t = setTimeout(() => {
      if (document.activeElement !== el) {
        el.focus({ preventScroll: true });
        el.select();
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const commit = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    const v = ref.current?.value ?? '';
    onCommit(v);
  };

  return (
    <textarea
      ref={ref}
      className="task-node__editor"
      defaultValue={initial}
      rows={1}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          committedRef.current = true;
          onCancel();
        }
      }}
      onBlur={commit}
    />
  );
}
