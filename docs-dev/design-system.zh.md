# 设计体系

[English](design-system.md) | 简体中文

本页是 PiS 视觉语言的实现参考。[`styles.css`](../frontend/src/styles.css) 是数值的唯一来源；本页说明如何使用和扩展它，避免规范漂移。

先阅读[UX 与视觉方向](ux.zh.md)了解布局与交互意图。

## 分层

1. **原始层**：色板块定义 `--canvas`、`--surface`、`--fg`、`--brand` 等基础值。只有色板可以定义这些值。
2. **语义层**：组件使用 `bg-surface`、`text-subtle`、`border-control`、`bg-brand-soft` 等名称。shadcn 兼容别名（`background`、`foreground`、`primary`、`popover`、`muted`、`destructive` 等）映射到同一组值。
3. **工具层**：字体、圆角、阴影、容器和动效以 Tailwind token 暴露（`text-body`、`rounded-lg`、`shadow-dialog`、`max-w-chat`）。

组件里不要使用裸十六进制、`text-[13px]` 或 `bg-black/30`。缺少数值时新增 token，不要新增任意类。

## 色板

外观由模式（系统、浅色、深色）和色板两个维度组成。每套色板都通过 `light-dark()` 分别适配明暗；模式由 `.dark` 类和 `color-scheme` 控制。

| 色板 | 画布 | 表面 | 品牌 | 品牌文字 |
|---|---|---|---|---|
| 暖砂（默认） | `#f7f6f3` / `#141413` | `#fbfaf8` / `#1b1a18` | `#b45309` / `#e88a4b` | `#94400a` / `#f2a973` |
| 石墨 | `#f6f7f8` / `#101315` | `#fbfcfd` / `#171b1e` | `#2f6fbf` / `#6aa9ef` | `#1b5399` / `#9cc9f7` |
| 潮青 | `#f5f7f6` / `#0f1413` | `#fafcfb` / `#161c1a` | `#0f6f6a` / `#4fb8b0` | `#0a514d` / `#8bd6cf` |
| 纸墨 | `#f7f7f7` / `#111111` | `#fcfcfc` / `#181818` | `#2a2a2a` / `#f0f0f0` | `#1a1a1a` / `#ffffff` |
| 蔷薇 | `#faf5f7` / `#151012` | `#fdfbfc` / `#1c1517` | `#b43a68` / `#ef8fb4` | `#8a2550` / `#f5b2cc` |
| 橄榄 | `#f8f8f2` / `#12140e` | `#fcfcf7` / `#191b13` | `#5e701d` / `#b3c865` | `#465712` / `#cddc92` |
| 梅紫 | `#f8f6fa` / `#131016` | `#fcfbfd` / `#1a151e` | `#7a3aa8` / `#c18bea` | `#5d2788` / `#dab3f5` |
| 森林 | `#f5f8f5` / `#0e140f` | `#fafcfa` / `#141b15` | `#286a3c` / `#65b87d` | `#1b5230` / `#99d8aa` |

规则：

- 主操作使用 `primary`（浅色近黑，深色近白），不使用品牌色。
- 品牌色表示身份、活动状态和焦点环。`brand-ink` 是可用于文字的品牌色。
- 成功、警告、危险色在各色板之间共用。
- 终端在所有色板中保持深色，由 `--term-bg`、`--term-fg`、`--term-selection` 控制。

### 新增或修改色板

1. 在 `styles.css` 中新增 `[data-palette="id"]` 块，包含全部 token：canvas、surface 1–3、fg、subtle、faint、border、border-strong、control、brand、brand-ink、brand-soft、brand-fg、success、warning、danger。
2. 校验对比度：正文和 11–12 px 标签 4.5:1；图标和控件边界 3:1。明暗两种模式都要检查。
3. 把 id 加入 `internal/settings/settings.go` 的 `settings.Palette` 和 `Valid()`，以及 `frontend/src/lib/types.ts` 的 `PALETTES`/`Palette`。不要改 `frontend/src/mygo.ts`，它是生成文件，色板 id 保持 `string`。
4. 在命令面板操作、`RepositorySettings` 和 `frontend/src/lib/i18n-zh.ts` 增加色板项与中文名，并更新 mock 设置。
5. 在 `frontend/src/components/settings/AppearanceSection.tsx` 的 `PALETTES` 中增加预览项；卡片通过 `data-palette` 渲染该色板自己的 token。
6. 运行 `bun run check:web`、`go test ./internal/settings/`；schema 变化时补迁移测试。

## 字体

| Token | 字号 | 行高 | 用途 |
|---|---|---|---|
| `text-nano` | 10 px | 1.4 | 仅用于紧凑的上下文百分比徽标 |
| `text-micro` | 11 px | 1.45 | 大写标签、元数据、计数、键帽 |
| `text-label` | 12 px | 1.45 | 按钮、表单标签、紧凑列表 |
| `text-body` | 13.5 px | 1.7 | Markdown、输入框、会话正文 |
| `text-body-lg` | 14 px | 1.6 | 对话框标题、消息容器 |
| `text-title` | 16 px | 1.35 | 页面或卡片标题 |
| `text-heading` | 20 px | 1.25 | 区块标题 |
| `text-display` | 30 px | 1.15 | 空状态主标题 |

桌面端正文有意低于网页 16 px 基线。不要再缩小：10 px 是下限，且只用于紧凑的上下文百分比徽标；其他标签使用 11 px 或更大，并仍需 4.5:1 对比度。代码字号使用 `--code-font-size`，由设置中的代码字号控制。Markdown 表格使用 `text-label`。

`App.tsx` 在启动加载和重新加载后，根据设置写入 `--font-sans`、`--font-mono`、`--text-body` 和 `--text-body-lg`。字体 id 通过 `frontend/src/lib/fonts.ts` 解析。未知 id 回退到系统字体。文字字号可选 12 到 18 px，默认 13.5 px。

`cn` 从 `frontend/src/lib/cn-tables.ts` 识别这些自定义字号；修改 `--text-*` token 后运行 `bun run cn:build`，字号与文字颜色类才能继续正确合并。

## 间距、圆角、阴影、动效

- 间距遵循 Tailwind 的 4 px 体系。常用节奏：2、6、8、12、16、24。容器内边距至少为 8 px（`p-2`）；不要在内容周围使用小于 8 px 的内边距。
- 圆角：`xs` 4、`sm` 6、`md` 8、`lg` 10、`xl` 12、`2xl` 16。控件用 `md`；卡片和对话框用 `lg`/`xl`。
- 阴影只有 `shadow-popover`、`shadow-dialog`、`shadow-float`。浮层从中选择，不用其他阴影。
- 只有一个遮罩 `--scrim`，由 `DialogOverlay` 和窄窗浮层使用。
- 动效：快速 120 ms、基础 160 ms、慢速 200 ms，ease-out。遵守 `prefers-reduced-motion`。除流式光标和 `pulse-soft` 状态点外，不做持续动画。

## 组件

| 组件 | 位置 | 说明 |
|---|---|---|
| `Button` | `components/ui/button.tsx` | 变体有 primary、secondary、outline、ghost、destructive 和 quiet。尺寸有 xs、sm、md、lg、icon、icon-xs、icon-sm 和 icon-lg。 |
| `DialogSurface` / `DialogHeader` / `DialogFooter` | `components/ui/dialog-shell.tsx` | 宽度为 440（sm）、600（md）、720（lg）和 900 px（xl）。所有对话框使用同一表面、标题栏、关闭按钮、正文间距和底部间距。 |
| `DialogOverlay` | `components/ui/dialog-shell.tsx` | 唯一的遮罩实现。 |
| `Field`、`TextInput`、`Textarea` | `components/ui/field.tsx` | 通过 `htmlFor` 关联标签，控件边界 3:1，品牌色焦点。 |
| `Select` | `components/ui/select.tsx` | Base UI 单选下拉。不要使用原生 `<select>`。 |
| `Combobox` | `components/ui/combobox.tsx` | Base UI 可搜索单选下拉。弹窗支持侧栏。 |
| `Checkbox` | `components/ui/checkbox.tsx` | Base UI 复选框。用 `CheckboxField` 让复选框和标签显示在同一行。不要使用原生复选框。 |
| `Tooltip` | `components/ui/tooltip.tsx` | Base UI 工具提示，共用延迟和弹窗表面。不要使用原生 `title=`。 |
| `Popover` | `components/ui/popover.tsx` | Base UI 浮层，用于可交互面板；从触发器定位，共用弹窗表面。 |
| `InfoTip` | `components/ui/info-tip.tsx` | 带共享工具提示的信息图标按钮。放在分区标题旁解释任务和场景。 |
| `SwitchField` | `components/ui/switch.tsx` | 布尔设置使用的 Base UI 开关行。标签和说明在左侧，开关在右侧。 |
| `SettingCard` | `components/ui/setting-card.tsx` | 单项设置卡片。标签和说明在左，一个控件在右。窄窗口下换行。 |
| `FormSection` | `components/ui/form-section.tsx` | 分区标题，可带信息工具提示、说明、操作和分隔线。 |
| `SectionLabel` | `components/ui/section-label.tsx` | 11 px 大写分组标签。设置 `group` 后增加分类强调条和更强对比度。 |
| `Kbd` | `components/ui/kbd.tsx` | 统一边框和尺寸的键帽。 |
| `StatusPill` | `components/ui/status-pill.tsx` | 色调：neutral、ready、brand、success、warning、danger、faint。 |
| `Message`、`Bubble`、`Marker`、`Trace` | `components/ui/` | 会话记录原语。 |
| `Toast` | `components/ui/toast.tsx` | 使用 popover 表面和 popover 阴影。 |

不要使用原生浏览器 UI：`title=` 工具提示、原生 `<select>`、原生复选框，或 `window.confirm`/`alert`/`prompt`。改用 `components/ui/` 中的 Base UI 封装。

工具卡、diff、审批坞、扩展状态栏、更改面板和输入框等产品专用表面使用同一套 token，但保留自己的布局。

## 无障碍规则

- 正文和标签在实际背景上达到 4.5:1，包括带色调的状态胶囊和活动行。
- 大字、图标和控件边界达到 3:1。
- 不只用颜色表达状态；圆点和底色必须配文字。
- 每个控件都有可访问名称。输入框使用 `htmlFor` 或 `aria-label`。
- 单选按钮暴露 `aria-pressed`。布尔设置使用带可访问标签的 `SwitchField`。
- 全局焦点：2 px `--focus-ring` 外框，偏移 2 px。不要移除。
- 不要在可获得焦点的元素上写 `outline-none`。在 Tailwind v4 里它设置 `--tw-outline-style: none`，而 `focus-visible:outline-2` 不会撤销它——它只设宽度。外框会静默消失。请用 `focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--focus-ring)]`，不要 `outline-none`。
- 外框位于 `outline-offset` 留出的间隙里，接触的是控件背后的表面（canvas、surface、surface-2），不是控件自身填充色。`--focus-ring` 在所有色板和模式下对它们都 ≥3:1；比较对象是该表面，不是控件填充色。
- 优先使用带文字的控件；纯图标按钮必须有 `aria-label` 和共享工具提示。
- 仅悬停显示的操作行同时使用 `focus-visible:opacity-100` 和 `group-focus-within:opacity-100`，因此键盘聚焦时也显示操作。
- `<img>` 元素设置 `width` 和 `height` 属性以及 CSS 最大尺寸。保留的宽高比防止布局跳动。

## 响应式行为

- 900 px 以下：侧栏变为带遮罩的固定浮层。选择项目、会话或设置后自动关闭。
- 1100 px 以下：右侧面板变为带遮罩的固定 sheet。
- 对话框宽度是 `w-[calc(100%-48px)]`，高度是 `max-h-[calc(100%-64px)]`，高窗口下封顶 760 px。
- 设置对话框设置自身高度 `h-[min(760px,calc(100dvh_-_64px))]`，因为固定高度可让分区列表不移动。`dvh` 跟随可见视口，浏览器栏不会裁掉底部。
- 写成普通 `calc()` 类。`min()` 里再套 `calc()` 会在编译后的 CSS 里丢掉运算（`min(760px, 100% - 64px)`），这是非法值，整条声明会被丢弃。在任意值类里用下划线：`max-h-[min(760px,calc(100%_-_64px))]`。

## 验证

- `bun run check:web`：格式、lint、类型检查。
- `go test ./internal/settings/ ./internal/app/`：色板持久化与迁移。
- 视觉检查：每套色板的明暗模式、11 px 标签、焦点环、窄窗浮层。见[测试](testing.zh.md)。

## 相关

- [UX 与视觉方向](ux.zh.md)
- [功能实现](features.zh.md)
- [测试](testing.zh.md)
