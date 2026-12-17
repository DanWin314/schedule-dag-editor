# 日程 DAG 编辑器

一个用依赖关系组织日程的 Web 编辑器：把待办拆成节点，用有向边表达「谁必须在谁之前完成」，画布按时间粒度分格排布，拖动节点即调整截止时间并自动维护前后置约束。

纯前端项目，无后端依赖。数据为纯内存状态，通过工具栏「导出 JSON / 导入 JSON」按钮以文件形式导入导出（JSON 文件可存入本地仓库用 git 管理，跨设备同步、分享、清缓存均不丢失）。

## 界面预览

![界面截图](docs/screenshot.png)

## 特性

- **时间轴画布**：支持 `3h` / `天` / `周` 三种粒度。`3h` 一天分上午、下午、晚上三格，跨时段间隙自动向前吸附。
- **DAG 依赖**：加边前做环检测，保证依赖图始终无环；节点按依赖深度分列，前驱在左、后继在右。
- **时间约束自动维护**：约束为 `ddl(前驱) ≤ ddl(后继)`（允许相等）。前移节点若违反前置约束会回弹，后移则自动级联抬升所有后继。
- **拖拽即编辑**：拖动节点横移修改截止时间、纵向拖动调整同格顺序；从节点左右 handle 拖出可创建前驱/后继；双击边（或选中边后按 `C`）可在中间插入节点。
- **多选整体拖动**：选中多个节点后拖动任一节点，整组按同一时间位移平移，保留节点间的相对时间距离与拓扑；位移超出外部前驱/后继约束时自动回落到约束边界。
- **复制粘贴节点组**：`Ctrl/Cmd + C` 把选中节点（拓扑 + 相对完成时间）写入系统剪切板，`Ctrl/Cmd + V` 在鼠标所在时间格粘贴出对应节点组（生成新 id，保留相对时间与内部依赖）。**特殊粘贴**：若剪切板节点组只有一个根（内部出度为 0），且画布只选中了一个节点，粘贴时会把该根作为选中节点的前驱（根恰好落在选中节点的完成时间，整组按相对偏移前推）。
- **布局与视觉**：格内多列场景用 barycenter（Sugiyama 风格，含跨层 dummy 节点与锚点列）减少连线交叉；支持等宽/内容匹配两种格宽模式。
- **4 种染色模式**：按推进状态、依赖链、自定义类型、依赖复杂度给节点着色。
- **编辑体验**：双击内联编辑、状态点单击切换、删除模式（单入单出自动重连）、框选/多选删除、撤销重做。
- **导出图片**：工具栏「导出图片」按钮，一键将整个画布导出为 PNG（边界 = 所有任务的最早/最晚范围，含时间轴与节点连线，保留当前选中态高亮）。
- **导入/导出 JSON**：工具栏「导出 JSON / 导入 JSON」按钮，图数据以文件形式导入导出（`{$schema, version, tasks, edges, config}`，导入时校验，可存本地仓库 git 管理）。
- **视图操作**：Figma 风格操作——滚轮平移、`Ctrl/Cmd + 滚轮`缩放、左键拖框选、`Shift + 滚轮`横向滚动。
- **对外 JS API**：浏览器控制台通过 `window.editor` 增删改查节点/边并订阅事件，方便脚本化。

## 快速开始

环境要求：Node.js 18+。

```bash
git clone https://github.com/DanWin314/schedule-dag-editor.git
cd schedule-dag-editor
npm run setup     # 检查并安装依赖（首次运行 / 拉取更新后执行）
npm run dev
```

打开终端提示的地址（默认 http://localhost:5173）。

> **依赖自动检查**：`npm run setup` 会读取 `package.json`，对比 `node_modules` 中已安装的包，缺什么就执行 `npm install` 补齐；`npm run dev/build/test/typecheck` 前也会自动执行同样的检查。因此拉取包含新依赖的远端更新后，直接运行对应命令即可，无需先手动安装。
>
> **数据提示**：编辑器为纯内存状态（不写 localStorage），刷新页面会丢失未导出的内容，请用工具栏「导出 JSON」及时备份。

### 常用脚本

| 命令 | 说明 |
| --- | --- |
| `npm run setup` | 检查依赖是否齐全，缺失时自动 `npm install` |
| `npm run dev` | 启动开发服务器（Vite，支持 HMR） |
| `npm run build` | 类型检查 + 生产构建，产物在 `dist/` |
| `npm run preview` | 本地预览构建产物 |
| `npm run typecheck` | 仅做 TypeScript 类型检查 |
| `npm test` | 运行单元测试（Vitest，117 个） |
| `npm run test:watch` | 测试 watch 模式 |

## 使用说明

| 操作 | 方式 |
| --- | --- |
| 新建根节点 | 点击画布空白处 |
| 新建前驱（同截止时间） | 单击节点左侧蓝色 handle |
| 新建前驱/后继 | 从左/右 handle 拖到空白处 |
| 建立依赖边 | 右 handle 拖到另一个节点的左 handle |
| 修改截止时间 | 横向拖动节点，或在右侧信息面板中修改 |
| 同格重排 | 纵向拖动节点 |
| 多选整体拖动 | 选中多个节点后拖动任一节点：整组按同一时间位移平移（保留相对时间距离与拓扑）；若最早节点会早于其外部前驱、或最晚节点会晚于其后继，松手回落到约束边界 |
| 编辑内容 | 双击节点（`Enter` 提交、`Shift+Enter` 换行、`Esc` 取消） |
| 切换状态 | 单击节点底部状态点（待办 → 进行中 → 已完成）。状态切换触发级联：待办→进行中/已完成时前驱闭包（所有上游）自动标为已完成；已完成→待办/进行中时后继闭包（所有下游）自动标为待办。级联与主节点合并为单条历史，`Ctrl/Cmd+Z` 一次撤销 |
| 边插入节点 | 双击边，或选中边后按 `C` |
| 删除 | 选中后按 `Delete`；`D` 切换删除模式，点击节点/边直接删除 |
| 导出图片 | 工具栏「导出图片」按钮，导出整个画布为 PNG（边界 = 所有任务的最早/最晚范围，含时间轴） |
| 导出 JSON | 工具栏「导出 JSON」按钮，导出图数据为 JSON 文件（`{$schema, version, tasks, edges, config}`，可存本地仓库） |
| 导入 JSON | 工具栏「导入 JSON」按钮，从 JSON 文件导入（替换当前内容，会校验 tasks/edges/config 完整性，校验失败提示错误） |
| 复制节点组 | 选中单/多节点后按 `Ctrl/Cmd + C`（无选中时复制当前焦点节点）；只复制内部依赖与相对完成时间 |
| 粘贴节点组 | 按 `Ctrl/Cmd + V`，粘贴到鼠标所在时间格（鼠标不在画布内时用画布中心）；生成新节点并自动选中。若剪切板只有一个根（出度为 0）且只选中了一个节点：根作为该节点的前驱（根 deadline = 选中节点 deadline，整组按相对时间前推） |

### 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl/Cmd + Z` | 撤销 |
| `Ctrl/Cmd + Y` / `Ctrl/Cmd + Shift + Z` | 重做 |
| `Ctrl/Cmd + C` | 复制选中的单个/多个节点（拓扑 + 相对完成时间） |
| `Ctrl/Cmd + V` | 粘贴剪贴板中的节点组（锚点到鼠标所在时间格） |
| `Delete` / `Backspace` | 删除选中（多选 > 单选边 > 单节点） |
| `D` | 切换删除模式 |
| `C` | 选中边时插入中间节点 |
| `Shift + 1` | 适应全部 |
| `Shift + 2` | 适应选中节点 |
| `Ctrl/Cmd + 0` | 重置为 100% 缩放 |
| `Ctrl/Cmd + 滚轮` | 缩放 |
| `Shift + 滚轮` | 横向滚动 |
| `Space + 拖` / 右键拖 | 平移画布 |

## 技术栈

- **React 18** + **TypeScript 5**
- **Vite 5** 构建，**Vitest** 单元测试
- **@xyflow/react 12**（React Flow）画布与交互
- **Zustand 5** 状态管理（历史栈为自实现 batch 机制）
- **html-to-image** 将画布导出为 PNG
- **date-fns 4** 时间计算，**mitt** 事件发射

## 项目结构

```
src/
├── api/            # window.editor 对外 API 与事件发射
├── clipboard/      # 节点组剪切板：序列化 / 解析 / 相对时间换算
├── coloring/       # 4 种节点染色模式
├── components/     # 画布、节点、边、时间轴、信息面板、工具栏
├── constraints/    # 环检测、时间一致性级联、删除重连
├── interactions/   # 创建 / 删除 / 调整截止时间等交互逻辑（含多选整体拖动）
├── layout/         # 深度计算、格内布局、坐标与时间格互转
├── store/          # Zustand store（图数据 + 历史）与 JSON 导入导出
├── templates/      # 节点组模板（接口预留）
├── time/           # 粒度定义、格切分、deadline ↔ cell 映射
├── types/          # 数据模型与布局常量
├── utils/          # 导出图片等工具
├── shortcuts.ts    # 全局快捷键
└── App.tsx

scripts/
└── ensure-deps.mjs # 依赖自检：缺失时自动 npm install
```

详细的数据模型、布局算法与设计取舍见 [docs/design.md](docs/design.md)。

## 对外 API

页面加载后可在控制台直接操作：

```js
const a = editor.addTask({ content: '写周报', deadline: '2026-12-11T18:00:00' });
const b = editor.addTask({ content: '提交周报', deadline: '2026-12-11T20:00:00' });
editor.addEdge(a, b);                     // a 是前驱，b 是后继
editor.setStatus(a, 'doing');
editor.getByGranularityCell(0);           // 第 0 个时间格内的节点 id
editor.on('task:add', ({ task }) => console.log(task));
```

完整接口（CRUD、查询、粒度切换、事件订阅）见 [docs/design.md](docs/design.md) 第 10 节。

## 测试

```bash
npm test
```

覆盖粒度换算、布局（含等宽/内容匹配格宽）、约束级联、多选拖动位移裁剪、剪切板节点组与特殊粘贴、历史栈、交互与 JS API，共 117 个用例。

## Roadmap

- [ ] 节点组模板（`src/templates/groupTemplate.ts` 接口已预留）
- [ ] 基于 `reflowSubtree` 的增量布局（当前为全图重算）

## License

本项目暂未添加开源许可证。
