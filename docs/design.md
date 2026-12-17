# 设计文档：日程管理 DAG 图编辑器

> 本文档记录数据模型、布局算法、约束引擎与交互细节，面向维护者/贡献者。
> 项目简介、安装运行与使用说明见 [README](../README.md)。

基于 React Flow v12 的日程编排编辑器：以时间粒度（3h/天/周）分格排布节点，依赖关系形成 DAG，节点编辑自动维护时间一致性与拓扑约束。

---

## 1. 核心概念

### 1.1 数据模型

| 概念 | 说明 |
|---|---|
| **Task（日程节点）** | `{ id, content, type, deadline, status, intraLayerOrder? }`。deadline 是 ISO datetime（粒度的最精确锚点）。 |
| **DepEdge（依赖边）** | `{ id, source, target }`。**`source` = 前驱**，`target` = 后继。语义：后继依赖前驱完成。 |
| **GraphConfig** | `{ granularity, granularityLayoutMode, colorMode }`。 |

### 1.2 时间约束

约束为 **`ddl(前驱) ≤ ddl(后继)`**（允许相等，非严格 `<`）。

- 前驱节点 deadline 必须不晚于后继。
- 拖动节点改 deadline 时，若前移导致 `pred.deadline > newTime` → **拒绝并回弹**。
- 后移时后继 deadline 自动级联抬升到 `max(自身, 前驱deadline)`。

### 1.3 粒度（Granularity）

| 粒度 | 一格含义 | cell 索引计算 |
|---|---|---|
| `3h` | 一个 slot（上午/下午/晚上） | `dayDiff * 3 + slotIndex`；off-slot 小时向前 clamp 到下一个 slot |
| `day` | 一整天 | `dayDiff`（相对 origin 当天） |
| `week` | 一整周 | `weekDiff`（相对 origin 当周，周一为周首） |

每天 3 个 slot：`上午 09-12`、`下午 14-17`、`晚上 18-21`。间隙（0-9 / 12-14 / 17-18 / 21-24）向前 clamp 到下一个 slot 起始。

### 1.4 深度（Depth）

`computeDepths(tasks, edges)`：每个节点的深度 = **到汇点（无后继节点）的最长路径长度**（即最长后继路径）。叶子节点（无后继）depth=0，前驱节点 depth = max(后继 depth) + 1。

与「最长前驱路径」（根=0，后继递增）相反。这样让有共同后继的节点尽量同列，例如 `a→b→c, d→c`：c=0(叶子), b=1, d=1, a=2 → **b 和 d 同列**。

深度用于格内分列：同一 depth 的节点在同一列，X 排布按 depth 降序（depth 大=前驱方向在最左，depth 小=后继方向在最右），保持「前驱在左、后继在右」的视觉方向不变。

---

## 2. 目录结构

```
src/
  types/index.ts              # 类型定义 + LAYOUT_METRICS + 3h slot 配置
  store/
    graphStore.ts             # Zustand store：图数据 + 配置 + 历史（自写 batch）+ dangling 临时态
    persistence.ts            # File System Access（打开/保存对话框）+ IndexedDB 草稿自动恢复 + JSON 序列化校验
  time/
    granularity.ts            # 粒度定义、格切分、deadline↔cellIndex 互转、3h slot 映射
    granularity.test.ts       # 3h slot 映射回归（+12 测试）
  layout/
    depth.ts                  # 深度计算、前驱/后继邻接、入出度、闭包
    position.ts               # layoutGraph：格内按 depth 分列 + 同列纵向堆叠 + measureNodes + computeCellWidths + reflowSubtree
    coordConvert.ts           # flow X ↔ cell index ↔ deadline 互转
  constraints/
    dag.ts                    # 环检测（加边前校验）
    timeConsistency.ts        # cascadeSuccessors（多前驱汇聚重入）、validatePredecessorMove
    deleteReconnect.ts        # 删除边重组（单入单出直连 / 多入多出断开 + dangling 端点）
  coloring/
    modes.ts                  # 4 染色模式 + dependency 无焦点回落 complexity
  components/
    editor/EditorCanvas.tsx       # 主画布：ReactFlow 包装，装配 store+layout+交互+Shift 横滑+预览
    nodes/TaskNode.tsx            # 日程节点（handle 设 id，左 target 可拖出，右 source pointerEvents:none）
    nodes/NodeCreatePreview.tsx   # 拖出创建节点时的临时预览框（宽度跟随「如果放入当前粒度」）
    edges/DepEdge.tsx             # 有向依赖边（Bezier，透明粗线 hit area + selected 高亮）
    background/TimeAxis.tsx       # 时间轴参考线（竖线随 viewport 变换 + 文字固定顶部）
    panel/InfoPanel.tsx          # 选中节点信息面板（改 deadline 走约束引擎）
    panel/Toolbar.tsx            # 工具栏（粒度/排版/染色/删除模式/撤销重做/打开保存另存为/导出图片）
  utils/exportImage.ts          # 画布导出 PNG（html-to-image，边界=所有任务范围+时间轴+padding）
  interactions/index.ts       # useCreateInteractions / useDeleteInteractions / useAdjustInteractions（moveDeadlineWithCascade）
  interactions/groupMove.ts   # 多选拖动：统一时间位移 + 外部前驱/后继约束裁剪
  reactFlowInstance.ts        # reactFlow 实例 singleton ref（供 shortcuts.ts 读 getNodes/getEdges selected）
  clipboard/graphClipboard.ts # 节点组剪切板 payload 序列化/解析/相对时间换算（Ctrl+C/V）
  api/
    publicApi.ts              # JS API 对象 `editor`（CRUD + 查询 + 事件订阅）
    events.ts                 # 事件发射器（mitt）
  templates/groupTemplate.ts # 节点组模板（§12.3 接口预留，throw not implemented）
  shortcuts.ts               # 快捷键（Ctrl+Z/Y、Delete + batch）
  App.tsx
  main.tsx
  index.css
```

```
scripts/
  ensure-deps.mjs             # 依赖自检：缺失时自动 npm install（setup / predev / prebuild / pretest 调用）
```

---

## 3. 布局引擎

### 3.1 layoutGraph(tasks, edges, config) → LayoutResult

```
1. measureNodes(tasks)         # 按字符宽 × 行数估算节点宽高
2. computeDepths(tasks, edges) # 拓扑排序 + DP 算每个节点深度（最长后继路径，叶子=0）
3. getOriginDate(deadlines)   # 取最早 deadline 当天作为 origin
4. buildGridCells(origin, g, count)  # 生成连续格（count = max(最大 cellIndex+1, 7)）
5. computeCellWidths(...)      # 内容宽 = 格内各 depth 列宽之和 + gap + padding + 边走线；等宽模式取「全图内容宽最大值」应用到所有格（不低于 200）
6. 格内分列布局：
   - 按格分桶：task → (cellIndex, depth)
   - 格内 barycenter 交叉最小化 + 锚点坐标分配（minimizeCrossingsInCell，见 §3.4）：返回每列节点的优化顺序 + 绝对 Y（barycenter 驱动，含 dummy 占位）
   - 格内按 depth 分列：depth 大（前驱方向）在最左列，depth 递减向右
   - 锚点列固定 + 其他列 barycenter 对齐（见 §3.4），无整体居中偏移
   - 节点 Y = baseY + barycenter Y（dummy 占 Y 空间但不渲染）
   - 节点在列内水平居中
```

### 3.2 格内分列示例（锚点 + barycenter 对齐）

`a→b, c→b`，abc ddl 相同（同格）：

```
┌─────┐  ┌─────┐
│  a  │  │     │
└─────┘  │  b  │   ← b 列单节点，barycenter desired Y = (a.y+c.y)/2，靠近前驱中点
┌─────┐  │     │
│  c  │  └─────┘
└─────┘
 depth1  depth0
```

a/c 在左列（depth 1，b 的前驱）纵向堆叠（锚点列，Y 从 0 累加固定），b 在右列（depth 0，叶子）barycenter desired Y = 前驱 Y 平均 = (a.y+c.y)/2，靠近前驱中点。

> depth = 最长后继路径长度：b=0（无后继），a/c=1（b 的前驱）。X 排布按 depth 降序（depth 大在左）。

### 3.3 reflowSubtree

局部重排 helper：计算 rootTaskId 的后继闭包作为受影响子集，返回全图 grid/depths，但 positions 只含受影响节点。当前 MVP 渲染层用全图 layoutGraph 保证正确性，reflowSubtree 供未来增量渲染接入。

### 3.4 格内 barycenter 交叉最小化（minimizeCrossingsInCell）

**Sugiyama 启发式 + 跨层边 dummy 节点 + 锚点列固定**，解决同列内边交叉与边经过其他节点 handle 的视觉冲突，同时防止 barycenter 迭代把所有节点 Y 拉平到顶部。

**问题场景**：a→b→c, d→c，d 与 a 同列（都是 c 的前驱，depth 相同）。若 d 在 a 上方，d→c 边经过 b 的右 handle，视觉上像 d→b 连边，且 d→c 与 b→c 重合。

**算法**：
1. **跨层边插 dummy**：边 source depth i, target depth j, |i-j|>1 时，在中间列插入 dummy 节点（Sugiyama 标准做法，让 barycenter 对跨层边有效）。dummy 高度 = nodeMinHeight/2，占位让 barycenter 可区分。
2. **初始排序**：真实节点按 deadline + intraLayerOrder，dummy 排末尾。
3. **选锚点列**：选最满列（节点最多，并列选 depth 最大）作锚点，锚点列 Y 从 0 累加固定（不参与 barycenter 调整）。锚点固定防止 barycenter 迭代把所有节点 Y 拉平到顶部。
4. **迭代 6 次**（锚点列跳过）：
   - top-down：每列按前驱（同格内）的平均 Y 位置（barycenter）排序
   - bottom-up：每列按后继（同格内）的平均 Y 位置排序
   - 算 desiredY（前驱 barycenter + 后继 barycenter 的平均，平衡前后驱对齐）
   - 坐标分配（assignCoordinatesAnchored）：锚点列直接用固定 Y，其他列按 desiredY 排序 + 重叠消除（从上到下 Y=max(desired, prevBottom+gap)，从下到上上移靠近 desired）
5. **barycenter** = 邻居 Y 平均值，让同列节点 Y 顺序与邻居 Y 顺序一致，减少交叉。
6. **返回 CellLayoutResult**：`{ columns: Map<depth, PositionedTask[]>, columnHeights: Map<depth, number> }`。PositionedTask 含绝对 Y（barycenter 驱动），columnHeights 含 dummy 占位的列总高度。

**锚点列固定的作用**：
- 防止 barycenter 迭代发散：无锚点时所有节点 Y 互相拉平，单链 a→b→c→d 全堆在 y=0（顶部）；有锚点时锚点列 Y 固定，其他列 desired 基于锚点 Y（非零），迭代收敛到锚点附近。
- 多分支汇聚（a→b→c, d→c, e→c, f→c）：锚点=b/d/e/f 列（4 节点），c desired=前驱平均=居中，d/e/f 分布在 c 周围（不全堆顶部），a desired=后继 b.y=a 靠近 b。
- 单链 a→b→c→d：每列单节点，锚点任选，其他列 desired 跟随锚点（全 0），全对齐（水平）。

**节点不等高**：用实际 Y 位置（非列索引）作为 barycenter 度量。

**只考虑同格内邻居**：跨格边的邻居视为无前驱/后继（barycenter 用节点自身 Y）。

**限制**：简化版未记录每次迭代交叉数保留最优（Sugiyama 标准做法），可能在复杂场景振荡到次优解。当前场景（a→b→c, d→c）两个振荡状态都让 d→c 避开 b，正确。未来可加交叉数记录优化。

---

## 4. 约束引擎

### 4.1 环检测（dag.ts）

`wouldCreateCycle(edges, newSource, newTarget)`：加边前 DFS 校验，禁止成环。被 `onConnect`、`onNodeClick`（删除重组）、`shortcuts.ts` 调用。

### 4.2 时间一致性（timeConsistency.ts）

**`cascadeSuccessors(taskId, newDeadline, tasks, edges)`**：

```
- 用优先队列（按当前 deadline 升序）+ 重入保证多前驱汇聚点抬升到位
- 节点只在 deadline 真正增大时才重入后继（newDl > currentDl）
- 天然幂等，多前驱汇聚反复抬升一次完成
- guard 防御性兜底（DAG 下有限步收敛）
```

**`validatePredecessorMove(taskId, newDeadline, ...)`**：前移校验。用 `>`（严格大于），即 `pred.deadline > newTime` 才违规 → **允许 ddl 相等**。返回 `{ valid, violatingPredecessors }`。

### 4.3 删除边重组（deleteReconnect.ts）

`computeDeleteReconnect(taskId, edges)`：

- 入度==1 && 出度==1 → 自动直连前驱→后继（`autoReconnected=true`）
- 否则 → 关联边全断开，返回 `danglingPredecessors` / `danglingSuccessors` 供 UI 高亮提示重连

---

## 5. 交互

### 5.1 创建交互

| 操作 | 入口 | 行为 |
|---|---|---|
| **点空白建根节点** | `onPaneClick` | 在点击 X 对应的格创建无前驱 Task，deadline = 格起始时间。删除模式下点空白清焦点不创建。 |
| **单击左 handle** | 左 handle `onClick` | 创建同 ddl 前驱节点，`addEdge(newId, parent)`（新→父）。约束 `ddl(前驱) ≤ ddl(后继)` 允许相等。创建后自动进入编辑。 |
| **左 handle 拖到空白** | `onConnectEnd`（拖到空白） | 创建前驱节点，`addEdge(newId, parent)`（新→父）。deadline 见下。 |
| **右 handle 拖到空白** | `onConnectEnd`（拖到空白） | 创建后继节点，`addEdge(parent, newId)`（父→新）。deadline 见下。 |
| **右 handle → 其他节点左 handle** | `onConnect` | 建依赖边 `addEdge(A, B)`（A=右 handle 节点=前驱，B=左 handle 节点=后继）。加边前环检测；加边后若 `ddl(A) > ddl(B)` 级联抬升 B 及其后继到 `ddl(A)`。 |
| **单击边** | `onEdgeClick` | 选中边（store `selectedEdgeId` 临时态，不入历史）。删除模式下单击边直接删除（不选中）。 |
| **点边插入中点** | `onEdgeDoubleClick` | 创建 m，deadline = source/target 中点，拆边为 source→m + m→target。 |
| **C 键（选中边时）** | `shortcuts.ts` | 与双击边等价，插入中点节点。 |
| **Delete（选中边时）** | `shortcuts.ts` | 删除选中边（优先于 focusId 节点删除）。 |
| **单击状态点** | 状态点 `onClick` | 循环切换状态：todo → doing → done → todo。状态切换触发级联（见 §状态级联）。 |

**左 handle 单击 vs 拖动**：左 handle 传自定义 `onClick`（`stopPropagation` 阻止 React Flow click-connect），覆盖 React Flow 默认 click-connect 逻辑。拖动建前驱/连边走 `onPointerDown` 路径（不受 onClick 覆盖影响）。区分：按下后移动超过阈值=拖动，按下不动松开=单击创建同 ddl 前驱。

**拖到空白建前驱/后继的 deadline 决策**（对称语义，约束 `ddl(前驱) ≤ ddl(后继)` 允许相等）：

| handle | 创建 | 拖到格 ddl vs 父ddl | deadline |
|---|---|---|---|
| 左（target） | 前驱（新→父） | 拖到格 ddl < 父ddl | 用拖到的格 ddl |
| 左（target） | 前驱（新→父） | 拖到格 ddl ≥ 父ddl | `getGranularityStart(父ddl)`（父同格起始，允许 ==） |
| 右（source） | 后继（父→新） | 拖到格 ddl > 父ddl | 用拖到的格 ddl |
| 右（source） | 后继（父→新） | 拖到格 ddl ≤ 父ddl | `getGranularityStart(父ddl)`（父同格起始，允许 ==） |

`onConnectStart` 记 `pendingConnection = { nodeId, handleType }`，重置 `connectedRef=false`；`onConnect` 成功连到 handle 时设 `connectedRef=true`。`onConnectEnd` 用 `connectedRef` 区分「连到节点（不创建）」与「拖到空白（创建前驱/后继）」。

**右 handle → 左 handle 建边**：`onConnect(conn)` 中 `conn.source`=右 handle 节点=A（前驱），`conn.target`=左 handle 节点=B（后继）。`state.batch` 包裹 `addEdge` + 级联抬升（若 `ddl(A) > ddl(B)` 调 `moveDeadlineWithCascade(B, ddl(A))`，内部 validate 通过因 A 是 B 前驱且 `ddl(A) ≤ newDeadline=ddl(A)`，cascade 抬升 B 及其后继）。`connectionRadius=60` 提供左 handle 吸附。

### 5.2 拖动调整

`onNodeDragStop`：

- **横拖改 deadline + 级联**：节点 X 跨格 → 计算新格 ddl → `moveDeadlineWithCascade`（validate + cascade + batch）。前驱违规则回弹（layout 自动恢复）。
- **纵拖同层重排**：在新 cell + 同 depth 内按松手 Y 重新分配 `intraLayerOrder`。跨层由 layout 自动回弹（深度由依赖推导，不可手动改）。
- **多选拖动**：选中的节点 ≥2 时改走整组平移逻辑（保留相对时间距离 + 外部前驱/后继约束裁剪），见 §5.8。

### 5.3 删除交互

- 删除模式开关（Toolbar 按钮 / Delete 快捷键 / D 键切换）。
- 删除节点：`computeDeleteReconnect` + batch 包裹 `removeTask + 多次 removeEdge/addEdge` = 单条历史。
- 多入多出断开时 `setDangling` 高亮端点（store `danglingNodeIds` 临时态，不入历史，下次交互清除）。
- 删除边：删除模式下点边直接 `removeEdge`；或选中边后按 Delete。
- 选中边：单击边选中（React Flow 内部 selected 态），DepEdge 根据 `selected` prop 渲染高亮（蓝色粗线）。
- **多选删除**：框选/Shift+点击多选节点+边后按 Delete，batch 包裹删除所有选中边 + 所有选中节点（含节点所连所有边，即使用户只框选节点未选边也级联删所连边）= 单条历史。删除后 `clearReactFlowSelection()` 清选中态（避免 survivor 残留）。

### 5.4 框选与多选

**框选**：拖空白（`selectionOnDrag=true` + `selectionKeyCode=null`），左键拖即框选。`selectionMode={SelectionMode.Partial}`（部分在框内即选中），让框选更易选中节点+边。

**多选点击**：`multiSelectionKeyCode={['Shift', 'Meta', 'Control']}`，Shift/Ctrl/Cmd+点击节点/边加入多选。

**Shift+框选追加**：React Flow 内置 `commitUserSelectionRect` 用 `getSelectionChanges` 完全替换选中集（deselect 框外 + select 框内），不支持追加。自定义实现：
- `onSelectionStart` 记录框选开始前的已选节点/边集（`selectionStartSelectedNodeIds`/`selectionStartSelectedEdgeIds` ref）
- `onNodesChange`/`onEdgesChange` 里 Shift 按下（`shiftHeldRef` 由 window keydown/keyup 监听）时，对「框选开始前已选」节点/边的 deselect changes 过滤丢弃（保留追加），其他 deselect（框内→框外，框移开）正常应用
- Shift+单选节点/边走 React Flow `multiSelectionActive` 追加分支，只产生 select changes，不受影响

**点空白先取消选择，无选择才创建**：`onPaneClick` 检查 React Flow 内部是否有 selected 节点/边（`getNodes().some(selected)`/`getEdges().some(selected)`），有则只清 focusId return（React Flow 随后 `resetSelectedElements` deselect），无则创建新节点。删除节点后选中已清空，点空白直接创建（不需额外点一次）。

**选中视觉**：节点 TaskNode 接收 `selected` prop，加 `.task-node--selected` class（红框高亮，与原 focus 样式相同）。边 DepEdge 根据 `selected` prop 渲染蓝色粗线。`isFocus` 仅作逻辑焦点（InfoPanel 对应节点），不做视觉高亮（`.task-node--focus` 视觉清空）。

**框选松手后的选中范围提示框已隐藏**：CSS `.react-flow__nodesselection { display: none }`，统一为被选中节点/边的高亮。

### 5.6 边交互视觉反馈

- **鼠标指针变化**：DepEdge 渲染透明粗线（strokeWidth=16）作为 hit area 扩大可点击范围，`cursor: pointer`；普通态细灰线，选中态蓝色粗线。
- **选中高亮**：`selected` prop 为 true 时 stroke=#1890ff, strokeWidth=3。

### 5.5 视图交互（设计工具模式 / Figma 风格）

| 操作 | 触发 |
|---|---|
| **平移** | 滚轮 / Space+拖 / 右键拖 |
| **横向滚动** | Shift+滚轮 |
| **缩放** | Ctrl/Cmd+滚轮（无修饰键滚轮=平移） |
| **框选** | 拖空白（左键拖即框选，Partial 模式，节点+边部分在框内即选中） |
| **多选点击** | Shift/Ctrl/Cmd+点击节点/边 |
| **多选** | Ctrl/Cmd+点击 |
| **双击缩放** | 已禁用（`zoomOnDoubleClick={false}`） |

React Flow 配置：
```tsx
panOnScroll            // 滚轮平移
panOnDrag={[2]}        // 右键拖平移（左键拖框选）
zoomOnScroll={false}   // 滚轮不平移时也不缩放
zoomActivationKeyCode={['Meta','Control']}  // Ctrl/Cmd+滚轮缩放
selectionOnDrag        // 拖空白框选
selectionKeyCode={null}  // 无需 Shift 即框选
panActivationKeyCode="Space"  // Space+拖临时平移
zoomOnDoubleClick={false}
```

Shift+滚轮横向滑动用自定义 wheel 监听（`wrapperRef` + `addEventListener('wheel', handler, { passive: false })`，Shift 时 `preventDefault + stopPropagation`，读当前 viewport 改 x 后 `setViewport`）。

### 5.6 视图快捷键

| 快捷键 | 行为 |
|---|---|
| `Shift+1` | 适应全部（`fitView`） |
| `Shift+2` | 适应选中（focusId 节点，无选中则适应全部） |
| `Ctrl/Cmd+0` | 重置 100% 缩放（保留当前平移） |

视图快捷键在 EditorCanvas 的 useEffect 内监听（需 `useReactFlow` 实例，必须在 ReactFlowProvider 内）。

### 5.7 右键限制说明

右键触发 `contextmenu` 事件（非 keydown），只能做「右键单击 = 某操作」（用 `addEventListener('contextmenu', ...)` + preventDefault），**不能**做「右键+其他键」修饰键组合（右键不是修饰键，`metaKey/ctrlKey/shiftKey/altKey` 不含右键状态）。要实现「按住右键+操作」需手动监听 mousedown 记录右键状态，工程量大且与浏览器右键拖动选择冲突。

### 5.8 多选整体拖动（interactions/groupMove.ts）

单节点拖动仍走原逻辑（`moveDeadlineWithCascade` + 纵向 `intraLayerOrder` 重排，见 §5.2）；选中 ≥2 个节点拖动时走 `computeGroupShift`：

- **统一位移**：被拖动节点（anchor）的目标 deadline = 松手位置流坐标对应的格起始时间；请求位移 `requested = 目标 - 原 deadline`。所有选中节点（含 anchor）共享同一 `delta`，从而保持节点间相对时间距离与内部拓扑不变。
- **外部前驱下界**：对每个选中节点 V 的每个未选中前驱 P，约束 `ddl(V)+delta ≥ ddl(P)` → `delta ≥ ddl(P)-ddl(V)`，取所有约束的最大值作为下界。
- **外部后继上界**：对每个选中节点 V 的每个未选中后继 S，约束 `ddl(V)+delta ≤ ddl(S)` → `delta ≤ ddl(S)-ddl(V)`，取最小值作为上界。
- **越界裁剪**：`delta = clamp(requested, 下界, 上界)`；松手后节点回落到约束区间边界（如最晚节点恰好等于外部后继 deadline）。选中节点之间的内部边不参与约束。
- **应用**：`batch` 内对每个选中节点调用 `store.moveDeadline`（不触发级联，因为上界已保证外部后继不被违反），整次拖动为单条历史。多选拖动只改 deadline，不重排 `intraLayerOrder`。

### 5.9 复制粘贴节点组（clipboard/graphClipboard.ts + shortcuts.ts）

通过浏览器原生 `copy` / `paste` 事件（window 监听）读写系统剪切板，而不是 keydown 拦截：

- **复制**（Ctrl/Cmd+C）：取 React Flow 选中节点（无选中时回落 `focusId` 单节点），`serializeSelection` 生成 payload，写入 `text/plain` 和自定义 MIME `application/x-schedule-dag-editor-nodes`。只复制选中节点及其内部边；完成时间转为相对最早节点的 `deadlineOffsetMs`（不携带绝对时间）。
- **payload 格式**（`version:1`）：
  ```json
  {
    "kind": "schedule-dag-editor:nodes",
    "version": 1,
    "nodes": [{ "content": "…", "type": "…", "status": "todo", "deadlineOffsetMs": 0, "intraLayerOrder": 0 }],
    "edges": [{ "source": 0, "target": 1 }]
  }
  ```
  `edges` 的下标指向 `nodes`；`intraLayerOrder` 可选。
- **解析校验**：`parseClipboardPayload` 校验 `kind`/`version`、节点字段与 status 枚举、偏移非负且有限、边下标合法且无自环，并用 `hasCycle` 拒绝成环数据；非法数据直接忽略（不阻塞原生粘贴）。
- **粘贴**（Ctrl/Cmd+V）：锚点 = 鼠标最后位置所在时间格（`flowXToCellIndex` → `cellIndexToDeadline`；鼠标不在画布内时取画布中心）。`computePasteDeadlines` 以锚点为最早节点 deadline，逐节点加偏移得到新 deadline；`batch` 内创建新节点（新 id）并按 payload 重建内部边，整次粘贴为单条历史；粘贴后选中新节点并把 focus 设到第一个新节点，导入前若在编辑态会退出编辑。
- **唯一根特例粘贴**：`findUniqueRootIndex` 按内部边计算每个节点出度，找出唯一出度为 0 的根（依赖链末端）；当恰好只有一个根且画布恰好只选中一个节点时走特例：`planSingleRootPaste` 以选中节点的 deadline 作为根的 deadline（`ddl(前驱) ≤ ddl(后继)` 允许相等），反推整组最早节点锚点 = `目标 deadline − 根的 deadlineOffsetMs`，其余节点按相对偏移前推；粘贴后额外添加 `根(新) → 选中节点` 的边（加边前做环检测）。该分支忽略鼠标位置。剪切板存在多个根或画布选中节点数 ≠ 1 时走普通粘贴。
- **输入框保护**：`INPUT`/`TEXTAREA`/`contentEditable` 上的 copy/paste 直接放行给浏览器原生文本复制粘贴。`shortcuts.ts` 的 keydown 处理对 Ctrl/Cmd/Alt 组合键直接 return，避免 Ctrl+C 误触发单键 `C`（插入中点节点）或 Ctrl+D 误触发删除模式。

---

## 6. 视觉层

### 6.1 TaskNode

- 矩形，CSS `min-width/height` + 内容撑开自适应。
- 显示：内容文本 + 类型标签 + 状态指示点 + deadline（按当前粒度截断显示）。
- 染色：根据 `coloring/` 计算结果动态 className。
- 选中高亮（`.task-node--selected` 红框）、删除模式高亮（`.task-node--delete-mode` 虚线边框）、dangling 高亮（`dangling-highlight` 脉冲动画）。`isFocus` 仅作逻辑焦点（InfoPanel 对应），不做视觉高亮。
- **内联编辑**：`editingNodeId` 临时态（不入历史）控制，isEditing 时渲染 `<textarea class="task-node__editor">` 替换内容区，自动聚焦全选。Enter 提交（Shift+Enter 换行）、Esc 取消、blur 提交。keydown/mousedown `stopPropagation` 避免触发画布快捷键和 React Flow 选中/拖动。创建节点后自动进入编辑，双击节点进入编辑。
- **Handle 设 id**：target=`id="t"` position=Left（蓝色，可拖出建前驱、可作为连接目标），source=`id="s"` position=Right（绿色，可拖出建后继、可作为连接源）。
  - 给 handle 设 id 让 React Flow v12 Loose 模式下 `getHandle` 用 `handles.find(id===handleId)` 精确匹配用户按下的 handle，避免 fallback 到 `handles[0]`（source 数组第一个）导致「按左 handle 临时连线从右出」的 bug。
  - 左右 handle 都可拖出：左 handle 拖空白建前驱，右 handle 拖空白建后继，右 handle → 其他节点左 handle 建依赖边。
  - `connectionRadius=60` 提供左 handle 连接吸附。

### 6.2 TimeAxis（参考线风格）

拆为两层 SVG：

- **竖线层**：`useViewport()` 订阅 viewport transform，SVG 应用 `transform: translate(x,y) scale(zoom); transformOrigin: 0 0`，与节点/边同步平移缩放。竖线 X 覆盖整个可见画布（cellWidths 用完后用最后一个 cell 宽度继续向右扩展，startIdx=0 时向左扩展），Y 范围 `visTop-200` 到 `visBottom+200` 撑满视口（无限长感）。`.time-axis-line` 细实线。
- **文字层**：不应用 viewport transform。文字 X 用屏幕坐标 `x + flowX*zoom` 计算（随横向平移），Y 固定 `gridTop-12`（不随纵向移动），不随 zoom 缩放。扩展区用 `getCellLabel(date, granularity)` 实时生成 label。
- 接受 `granularity` prop，切换粒度时重渲染。
- 放在 `<ReactFlow>` 内部（children），与 `<Background>` 同级，确保在 ReactFlowProvider 上下文内能访问 store。
- 竖线/文字额外写了 SVG presentation attribute（`stroke="#e8e8e8"`、`fill="#8c8c8c"`、`fontSize`）作为 html-to-image 截图 fallback：克隆 DOM 时 `:root` CSS 变量可能丢失，attribute 优先级低于 class，正常渲染不受影响。

### 6.3 NodeCreatePreview（拖出创建预览）

拖动连接期间（`useConnection().inProgress`），根据鼠标位置算出松手会落入的 cell，在该 cell 内显示蓝色虚线预览框 + "新节点"文字，预览框上端显示该 cell 的 label（固定画布顶部，不随纵向 viewport 移动）。

**预览框宽度跟随「如果这个节点放入当前粒度」的对应宽度**：

- 预览节点作为父的前驱，`newDepth = parentDepth + 1`
- 该 cell 内按 depth 统计节点最大宽度（从 tasks + computeDepths + measureNodes），预览节点按 placeholder "新节点" 估算后并入 `newDepth` 列
- 列宽与 `layoutGraph` 同一函数计算（`computeColumnWidths`）：**fitContent** = 该列内容宽度；**equal** = 内容宽度 + 均分的剩余空间（格宽为全图统一值）
- 预览框宽度 = placeholder 宽度（`nodeMinWidth`，120）
- 预览框 X = cellX + padding + Σ(depth 更大的列宽 + gap) + 列内居中偏移

**精确度限制**：fitContent 模式下 cell 总宽会因新增列而变化，但预览只重算该 cell 内的列结构，不重算全局 cellWidths——用「假设其他 cell 宽度不变，本 cell 新增一列」的近似。这对视觉预览足够，松手创建节点后 layoutGraph 会重算全局精确宽度。

### 6.4 DepEdge

React Flow 自带 Bezier 路由，箭头 `MarkerType.ArrowClosed`。

### 6.5 导出 PNG（utils/exportImage.ts）

`exportCanvasImage(reactFlow, tasks, edges, config)`：

1. 用 `layoutGraph` + `measureNodes` 算出所有节点的 flow 坐标 bounding box（X 由最早/最晚 deadline 的节点决定，Y 上界包含时间轴顶部，四周留 40px padding）。
2. 取 `.react-flow` 容器，临时把宽高改成 bounding box 尺寸，并 `setViewport({ x: -boundX, y: -boundY, zoom: 1 })`，让截取区域左上角对齐容器原点。
3. 改容器尺寸会触发 ResizeObserver → `TimeAxis` 的 `useStore` 宽高更新，从而渲染出完整范围的竖线与标签；等两次 `requestAnimationFrame` 确保渲染完成。
4. `toCanvas(container, { backgroundColor: '#ffffff', pixelRatio: 2, filter })` 截图，过滤 `.react-flow__controls` / attribution 节点，再 `toBlob` 触发下载。
5. `finally` 恢复容器尺寸与 viewport，并等一帧让 React Flow 重新计算。

**为什么不用 html-to-image 的 width/height 选项**：该选项只改克隆节点的尺寸，不影响原 DOM 的 `useStore`，TimeAxis 仍只渲染原可见范围，导致截图内容缺失；必须改原容器尺寸触发重渲染。

**限制**：无任务时返回 false；截图只含画布（不含工具栏/信息面板）；白底；导出期间容器尺寸短暂变化，界面可能闪一下。

---

## 7. 染色引擎

`computeColors(tasks, edges, mode, focusId) → { classes, effectiveMode }`：

| 模式 | 行为 |
|---|---|
| `progress` | 按 status 映射 done/doing/todo 色 |
| `dependency` | focus 的前驱闭包标红，其余灰；**focus 为 null 时回落 complexity** |
| `type` | 按 type 哈希到固定 8 色板 |
| `complexity` | 按入度数量 5 档渐变（complexity-0~4） |

---

## 8. Store 与历史

### 8.1 状态

```ts
{
  tasks, edges, config,        // 图数据（入历史）
  focusId, deleteMode,         // UI 态（不入历史）
  danglingNodeIds,             // 临时 UI 态（不入历史，下次交互清除）
  editingNodeId,               // 临时 UI 态（不入历史）
  past: Snapshot[],            // 历史栈（最多 100）
  future: Snapshot[],
}
```

**选中态不入 store**：节点/边的 selected 由 React Flow 内部管理（controlled 模式 + `applyNodeChanges`/`applyEdgeChanges` 写入 local state），Delete/C 键通过 singleton ref 的 `getReactFlowInstance().getNodes()/getEdges()` 读 selected。store 只存图数据 + focusId（逻辑焦点，供 InfoPanel/Delete 单节点分支使用）。

### 8.2 Batch 机制（懒记录）

不用 zundo，自写历史栈：

```ts
batch(fn):
  if 已在 batch 中 → 直接执行 fn（嵌套不重复记录）
  else:
    batching = true, batchDirty = false
    执行 fn
    finally: batching = false, batchDirty = false, persist

recordHistory():
  if batching:
    if batchDirty → return（已记录过，不重复）
    snapshot 入 past，清 future，batchDirty = true
  else:
    snapshot 入 past，清 future
```

**关键特性**：
- 第一次 mutation 才 snapshot 入栈（懒记录），空 batch 不污染历史。
- 嵌套 batch 内层直接执行不重复记录。
- 删除节点等组合操作（`removeTask + 多次 removeEdge/addEdge`）用 batch 包裹为单条历史。
- `setFocus` / `toggleDeleteMode` / `setDangling` / `clearDangling` 不调 `recordHistory`（UI 态不入历史）。

### 8.3 状态级联（setTaskStatus）

节点状态切换时按依赖关系级联传播，用 batch 包裹合并为单条历史（`Ctrl/Cmd+Z` 一次撤销）：

| 转换 | 级联动作 |
| --- | --- |
| 任意 → `done` | 前驱闭包（所有上游）标为 `done`（跳过已是 done 的，避免无意义改动） |
| `done` → `todo`/`doing` | 后继闭包（所有下游）标为 `todo`（跳过已是 todo 的） |
| `todo` → `doing` / `doing` → `todo` | 不级联（「进行中」不代表前提完成，开始做不强制标前驱） |

- 闭包用 `getPredecessorClosure` / `getSuccessorClosure`（递归，DAG 无环安全）。
- 相同状态不触发级联、不入历史。
- 「进行中」不级联：`todo`→`doing` 不强制标前驱（开始做不代表前提完成）；只有切到 `done`（真正完成）才级联前驱。
- 入口统一：状态点单击（`onCycleStatus`）、InfoPanel 状态按钮、`editor.setTaskStatus` 都走 `store.setTaskStatus`，自动获得级联能力。
- 测试见 `graphStore.test.ts`（todo→done 前驱闭包、todo→doing 不级联、done→todo 后继闭包、done→doing 后继闭包、doing→done 标前驱、相同状态不入历史、undo 一次恢复）。

### 8.4 持久化

`persistence.ts`：File System Access API（原生打开/保存对话框）+ IndexedDB 草稿自动恢复。

**打开/保存/另存为**（File System Access 优先，Firefox/Safari fallback）：
- `openFileWithPicker()`：`showOpenFilePicker` 原生对话框，返回 `{ state, handle }`（handle 为 `FileSystemFileHandle`）；不支持时返回 null，Toolbar fallback 到隐藏 input。
- `saveFileAsWithPicker(state, suggestedName)`：`showSaveFilePicker` 原生保存对话框，返回新 handle 并写入；不支持时返回 null，Toolbar fallback 到 `exportStateToFile` 下载。
- `writeStateToHandle(handle, state)`：`handle.createWritable()` 写回现有文件（「保存」写回当前打开的文件）。
- `verifyPermission(handle, mode)`：`queryPermission`/`requestPermission` 校验读写权限（刷新后 handle 仍在但权限需重新确认，requestPermission 需用户手势，「保存」按钮点击即手势）。
- `exportStateToFile(state, filename?)` / `importStateFromFile(file)`：fallback 下载/解析（隐藏 input）。
- `serializeState` / `parseState`：JSON 序列化/解析（`{$schema, version, tasks, edges, config}`），`validateState` 校验 id/content/type/deadline/status、edges.source/target 存在性。

**草稿自动恢复**（IndexedDB，防退出未保存丢失）：
- `putDraft(state, fileHandle?)`：每次改动 debounce 500ms 写入（含原文件 handle，恢复后可继续「保存」写回）。
- `getDraft()`：启动时读草稿，返回 `{ state, fileHandle?, timestamp }`。
- `clearDraft()`：「保存」成功后清空（已存到文件不再需草稿）。
- store 字段 `currentFileHandle` + `dirty`：`persist()` 每次改动设 `dirty=true` + debounce 写草稿；`markSaved(handle)` 设 handle + 清 dirty + clearDraft；`loadDraft()` 启动恢复（dirty=true 因草稿未保存）。
- App `beforeunload`：`dirty` 时弹浏览器提示（IndexedDB 草稿已自动保存，提示是额外防误关）。

**文件格式**（version=1）：`{$schema:"schedule-dag-editor", version:1, tasks, edges, config}`。

**使用场景**：JSON 文件存本地仓库用 git 管理；草稿是防丢失（崩溃/误关），文件是正式归档；跨设备同步靠 git，不依赖浏览器存储。

---

## 9. 快捷键

| 快捷键 | 行为 |
|---|---|
| `Ctrl/Cmd+Z` | undo |
| `Ctrl/Cmd+Y` 或 `Ctrl/Cmd+Shift+Z` | redo |
| `Ctrl/Cmd+C` | 复制选中节点组（拓扑 + 相对完成时间）到剪切板；无选中时复制 focusId 单节点（window copy 事件） |
| `Ctrl/Cmd+V` | 粘贴剪切板节点组到鼠标所在时间格（鼠标不在画布内取画布中心；window paste 事件） |
| `Delete` / `Backspace` | 删除：多选（节点+边，batch 级联删节点所连所有边）> 单选边 > 单节点（走 focusId + computeDeleteReconnect 边重组）。删除后 `clearReactFlowSelection()` 清选中态。 |
| `D` | 切换删除模式（工具栏按钮保留） |
| `C`（选中边时） | 插入中点节点（与双击边等价） |
| `Shift+1` | 适应全部（fitView） |
| `Shift+2` | 适应选中节点（无选中则适应全部） |
| `Ctrl/Cmd+0` | 重置 100% 缩放 |
| `双击节点` | 进入内联编辑 |
| `Enter`（编辑中） | 提交编辑 |
| `Esc`（编辑中） | 取消编辑 |
| `Esc`（非编辑） | 退出焦点 |

快捷键在 `INPUT`/`TEXTAREA`/`contentEditable` 上不触发（copy/paste 事件同样跳过输入框）。编辑中文本框的 keydown `stopPropagation`，避免触发画布快捷键。keydown 处理中 Ctrl/Cmd/Alt 组合键在 undo/redo 判断之后直接 return，交还给浏览器（Ctrl+C/V 的 copy/paste 事件等），避免误触单键 `C`/`D`。

视图快捷键（Shift+1/2、Ctrl+0）在 EditorCanvas 的 useEffect 内监听（需 useReactFlow 实例），其他快捷键在 shortcuts.ts（全局 window keydown）。

---

## 10. 对外 JS API

`window.editor`（`api/publicApi.ts`）：

```ts
editor.addTask(partial?) / updateTask / removeTask / setStatus / moveDeadline
editor.addEdge(source, target) / removeEdge(id)
editor.getTaskById / getPredecessors / getSuccessors / getByGranularityCell / getByDepth / getDependencyClosure
editor.getGranularity / setGranularity
editor.getAllTasks / getAllEdges
editor.on(event, cb) / off(event, cb)  // task:add/remove/update, edge:add/remove, status:change, deadline:change, focus:change
```

事件通过 mitt 发射，store 订阅 diff 自动 emit 对应事件。

---

## 11. 测试

- `src/time/granularity.test.ts`：3h slot 映射（12 测试）
- `src/layout/position.test.ts`：layout 单链/分叉/汇聚/多前驱跨格/同格内 depth 分列/barycenter 交叉最小化（Sugiyama + dummy）/equal 与 fitContent 格宽一致性（29 测试）
- `src/constraints/index.test.ts`：环检测、级联传播多跳、多前驱汇聚点抬升、前移违规、ddl 相等允许（15 测试）
- `src/store/graphStore.test.ts`：batch 原子历史、嵌套 batch（10 测试）
- `src/interactions/index.test.ts`：moveDeadlineWithCascade（3 测试）
- `src/interactions/groupMove.test.ts`：多选整体拖动（相对距离保持、外部前驱/后继边界裁剪、按节点分别计算约束，8 测试）
- `src/clipboard/graphClipboard.test.ts`：节点组序列化/解析/校验（含成环拒绝）/粘贴相对时间/唯一根识别/唯一根前驱粘贴定位（20 测试）
- `src/api/publicApi.test.ts`：JS API CRUD + 查询（9 测试）
- `src/coloring/modes.test.ts`：4 种染色模式（7 测试）
- `src/types/index.test.ts`：类型常量与默认值（4 测试）

```
npm test          # vitest run
npm run typecheck # tsc --noEmit（noUnusedLocals/Parameters 严格）
npm run build     # tsc -b && vite build
```

当前 117 测试全绿。

---

## 12. 关键设计决策

### 12.1 拖出建前驱（非后继）

需求 §5.2.b 规定拖出建前驱（新→父，新节点是父的前驱，ddl 更早），而非后继。左右 handle 行为一致（都建前驱）。`interactions/index.ts` 中原 `createChildFromNode`（后继语义）已删除。

### 12.2 约束 ≤ 允许 ddl 相等

约束为 `ddl(前驱) ≤ ddl(后继)`，允许前驱后继 ddl 相同。同格同 ddl 节点按 depth 分列（不重叠）。

### 12.3 3h 一格 = 一 slot

一格 = 一个 slot（上午/下午/晚上），不是整天。跨 slot 间隙向前 clamp 到下一个 slot。

### 12.4 格内按 depth 分列（非分行）+ 锚点列固定坐标分配

同格内有依赖关系的节点按 depth 分列：depth 大（前驱方向）在最左列，depth 递减向右。同列多节点纵向堆叠。选最满列作锚点（Y 从 0 累加固定），其他列按 barycenter desired Y（邻居 Y 平均）分配坐标，消除重叠。多分支汇聚时汇聚节点 barycenter 居中于分支节点，分支节点分布在汇聚节点周围（不全堆顶部）；单链全对齐（水平）。详见 §3.4。

### 12.5 handle 设 id 修复临时连线起点

React Flow v12 Loose 模式下 `getHandle` 合并所有 handle 到 `[...source, ...target]`，handleId 为 null 时 fallback 到 `handles[0]`（source 数组第一个 = 右 source handle）。给 handle 设 id 后 `getHandle` 用 `find(id===handleId)` 精确匹配用户按下的 handle，避免「按左 handle 临时连线从右出」。

### 12.6 时间轴参考线两层分离

竖线层随 viewport 完全变换（与节点同步），文字层固定画布顶部（只随横向平移、不随纵向移动、不随 zoom 缩放）。解决「时间轴不跟随拖动」与「文字随缩放变小不可读」两个问题。

### 12.7 取消 grid 上下限（外推）

`flowXToCellIndex` 和 `cellIndexToDeadline` 不再 clamp 到 `[0, cells.length-1]`：
- `flowXToCellIndex`：x < gridLeft 时用第一个 cell 宽度外推返回负索引；x >= totalWidth 时用最后一个 cell 宽度外推返回 >= length 的索引。
- `cellIndexToDeadline`：索引 >= length 时从最后一个 cell 用 `advanceCellStart` 向右推进；索引 < 0 时从 origin 用 `earlierCellDeadline` 向左回退。
- `GridGeometry` 加 `granularity` 字段供外推使用。

效果：点击/拖动到 grid 范围外（左侧更早、右侧更晚）也能定位到对应粒度格，创建节点不再回落到边界。下一帧 `layoutGraph` 会以新的 min deadline 为 origin 重建 grid，自然扩展。

### 12.8 格内 barycenter 交叉最小化 + 锚点列固定（Sugiyama + dummy）

同列内多节点纵向堆叠时，用 barycenter 启发式优化顺序，减少边交叉与边经过其他节点 handle 的视觉冲突。跨层边插 dummy 节点让 barycenter 对跨层边有效。选最满列作锚点（Y 固定）防止 barycenter 迭代把所有节点 Y 拉平到顶部。返回真实节点 + 绝对 Y（barycenter 驱动，含 dummy 占位），layoutGraph 直接用 Y 设 position，dummy 占 Y 空间但不渲染。详见 §3.4。

### 12.9 React Flow controlled 模式 + applyNodeChanges 维护选中态

React Flow v12 controlled 模式下，`nodes`/`edges` prop 的 `selected` 字段是 source of truth，React Flow 内部 selected 由 prop 驱动。框选/Shift+点击/单选产生的 select changes 必须通过 `onNodesChange`/`onEdgesChange` 用 `applyNodeChanges`/`applyEdgeChanges` 应用回 local state，否则 React Flow 内部 state 与 prop 不一致 → 反复产生 sync changes 振荡。

**架构**：
- `rfNodes`/`rfEdges` 为 local state（不再 store 派生）
- `onNodesChange`/`onEdgesChange` 调 `applyNodeChanges`/`applyEdgeChanges` 维护 local state
- store 变化时 sync effect 把 `derivedNodes`/`derivedEdges` 同步到 local state，**保留 selected 字段**（避免重置选中态）
- store 不存 `selectedNodeIds`/`selectedEdgeIds`/`selectedEdgeId`，Delete/C 键通过 singleton ref 的 `getReactFlowInstance().getNodes()/getEdges()` 读 selected

**为什么不在 store 维护 selected**：controlled 模式下 `rfNodes.selected` 从 store 派生，反过来 `onNodesChange` 又写 store，会导致 prop 与内部 state 不一致 → React Flow 产生批量 sync changes 与用户操作 changes 混淆 → 振荡循环。

### 12.10 Shift+框选追加（onSelectionStart + 拦截 deselect）

React Flow 内置框选不支持「追加」模式。自定义实现：`onSelectionStart` 记录框选开始前的已选节点/边集，`onNodesChange`/`onEdgesChange` 里 Shift 按下时只过滤「框选开始前已选」的 deselect（保留追加），其他 deselect（框内→框外，框移开）正常应用。详见 §5.4。

---

## 13. 待实现 / 接口预留

- **节点组模板**（`templates/groupTemplate.ts`）：`expandTemplate` throw not implemented。
- **reflowSubtree 增量渲染**：当前 MVP 用全图 layoutGraph，reflowSubtree 供未来接入。
