import { useGraphStore } from '../../store/graphStore';
import { useAdjustInteractions } from '../../interactions';
import type { TaskStatus } from '../../types';

export function InfoPanel() {
  const focusId = useGraphStore((s) => s.focusId);
  const tasks = useGraphStore((s) => s.tasks);
  const updateTask = useGraphStore((s) => s.updateTask);
  const setTaskStatus = useGraphStore((s) => s.setTaskStatus);
  const removeTask = useGraphStore((s) => s.removeTask);
  const { moveDeadlineWithCascade } = useAdjustInteractions();

  const task = tasks.find((t) => t.id === focusId);

  if (!task) {
    return (
      <div className="info-panel info-panel--empty">
        <p className="info-panel__hint">点击节点查看/编辑信息</p>
        <p className="info-panel__hint">从节点右侧拖出可创建子节点</p>
        <p className="info-panel__hint">点击边可在中间插入节点</p>
      </div>
    );
  }

  const statuses: { value: TaskStatus; label: string }[] = [
    { value: 'todo', label: '待办' },
    { value: 'doing', label: '进行中' },
    { value: 'done', label: '已完成' },
  ];

  return (
    <div className="info-panel">
      <div className="info-panel__field">
        <label className="info-panel__label">日程内容</label>
        <textarea
          className="info-panel__textarea"
          value={task.content}
          onChange={(e) => updateTask(task.id, { content: e.target.value })}
          rows={3}
        />
      </div>

      <div className="info-panel__field">
        <label className="info-panel__label">日程类型</label>
        <input
          className="info-panel__input"
          value={task.type}
          onChange={(e) => updateTask(task.id, { type: e.target.value })}
        />
      </div>

      <div className="info-panel__field">
        <label className="info-panel__label">截止时间</label>
        <input
          className="info-panel__input"
          type="datetime-local"
          value={toLocalInput(task.deadline)}
          onChange={(e) => {
            const newDeadline = fromLocalInput(e.target.value);
            // deadline 改动走约束引擎：前驱违规拒绝 + 后继级联后移（需求 §3.4-2）
            const result = moveDeadlineWithCascade(task.id, newDeadline);
            if (!result.ok) {
              // 约束失败：store 未变更，受控输入自动回弹到原 deadline
              window.alert(result.reason ?? '时间约束校验失败');
            }
          }}
        />
      </div>

      <div className="info-panel__field">
        <label className="info-panel__label">状态</label>
        <div className="info-panel__status-group">
          {statuses.map((s) => (
            <button
              key={s.value}
              className={`btn btn--sm ${task.status === s.value ? 'btn--active' : ''}`}
              onClick={() => setTaskStatus(task.id, s.value)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div className="info-panel__field">
        <button
          className="btn btn--danger btn--block"
          onClick={() => removeTask(task.id)}
        >
          删除节点
        </button>
      </div>
    </div>
  );
}

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInput(local: string): string {
  if (!local) return new Date().toISOString();
  const d = new Date(local);
  return d.toISOString();
}
