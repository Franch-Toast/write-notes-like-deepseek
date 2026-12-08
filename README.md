# write-notes-like-deepseek

> **像 DeepSeek 团队一样维护项目。** 把他们在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 里用的那套方法，装进你的仓库。

[![Agent Skills](https://img.shields.io/badge/Agent%20Skills-Standard-blue)](https://agentskills.io)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-success)](https://czm15053.github.io/write-notes-like-deepseek-demo/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

AI 每天都能帮你交十几个 PR，但每个新会话都是一张白纸，看不见仓库里已经立过的规矩。DeepSeek 团队用写在仓库里的笔记解决这件事；本项目把这套方法做成 Skill，装上就能按同样的方式维护你的项目。

```bash
node /path/to/write-notes-like-deepseek/scripts/install-project.mjs --target /path/to/project
```

📺 先看效果：[在线演示看板](https://czm15053.github.io/write-notes-like-deepseek-demo/)（内置 1,267 篇来自 DeepSeek Harness 的真实决策笔记，可脱机浏览）

---

## 当 AI 每天帮你交十几个 PR，代码库会怎样失控

<p align="center">
  <img src="assets/01-decay.png" alt="三个失控现象：新 AI 看不见当初为什么这样定；为赶进度打穿模块边界；被否过的老路被一遍遍重提" width="100%" />
</p>

代码越写越快，结构烂得也越来越快——这是 AI 密集编码时代的新问题：

1. **新来的 AI 看不见当初为什么这样定。** 每个新会话都是一张白纸，只看得见眼前的代码。一段写得很别扭的代码，往往是当年为了避免死锁、为了兼容某个约束故意为之；AI 不知道，就会自作聪明地「优化」掉它。
2. **为赶一个局部需求，打穿全局结构。** AI 极其擅长单点突破，但没有全局视野：跨层直接调用、绕过老协议、引入互相冲突的依赖，一天一个坑。
3. **被否过的老路被一遍遍重新提出。** 三个月前已经证明会内存溢出的方案，新会话又兴致勃勃地提了一遍——因为没人把「这条路试过了，不行」写下来。

根源只有一句话：**代码只能表达「系统现在怎么跑」，表达不了「为什么必须这样跑、以及放弃了什么」。**

靠提示词提醒 AI「请注意架构」是没有用的。DeepSeek Harness 团队在自己的代码库里验证过：**coding agent 遵守「被强制的门」的可靠性，远高于遵守散文式约定**——而且干活的劳动力已经是 AI，「做门禁太麻烦」这个理由本身就不成立。

所以规矩必须写成 AI 绕不开的形式：和代码**同仓库**（必然读到）、**同一次改动**（必然同步）、**机械校验**（必然遵守）、旧决定**封存带封印**（篡改了会报警）。

### 装上它之后：AI 从「代码推土机」变回「懂规矩的搭档」

<p align="center">
  <img src="assets/hero.png" alt="左边：AI 每天十几个 PR 冲刷下代码库失控；右边：同样的代码库配上决策笔记后井然有序" width="100%" />
  <br>
  <em>左边没有笔记：每天十几个 PR 把仓库冲乱。右边有笔记：同样的代码库按规矩改。</em>
</p>

**没有它时：**

> **你**：「给插件加个实时进度通知。」
> **AI**：「已完成：在宿主内核新增 `getProgress()` 方法，所有插件可直接调用 ✅」
>
> 三个月后：四个插件绕开消息通道直连内核，微内核成了乱炖——而当初那个「多此一举」的消息通道约定，已经没人记得为什么。

**装上它后：**

> **你**：「给插件加个实时进度通知。」
> **AI**：「这涉及跨插件通信。仓库笔记里立着规矩：所有跨插件通信必须走消息通道，哪怕多一层序列化开销。我已在 `proposed/` 按这个约束起草了方案，对比了两条备选，请你过目后再施工。」

一句台词的差别：动手之前，先看见当初为什么这样定。

---

## 它是怎么转起来的：三步闭环

<p align="center">
  <img src="assets/02-loop.png" alt="三步闭环：动手前写方案稿；代码和笔记一起交；老方案被取代就标明被谁取代并归档封存" width="100%" />
</p>

1. **动手前，先写方案稿**（放进 `proposed/`）：要解决什么问题、考虑过哪几条路——每条被放弃的路，先写它**最强的理由**，再解释为什么不用。想清楚后施工（有评审就走评审，一个人写就自己拍板）。
2. **代码和笔记一起交**：落地后方案稿转为 `implemented/`，只许用现在时写「已经发生的事」（门禁只拒提案标题）。
3. **老方案被取代时，干净归档**：新笔记接管并承继旧理由；能删则删，否则物理移入 `archived/` 并只插一行 `Archived:`——是源码级的归档，不是改个状态字段。互链写在新笔记里。

   封存是机械的，不靠自觉：

   - 每篇归档笔记记入 `manifest.json` 的 SHA-256 封印，此后**只增不改**——谁动了归档里的一个字，校验当场报警；
   - **死链不过夜**：归档那一刻，脚本列出所有还链着旧笔记的引用清单，逐条修完才算完；
   - 旧笔记从此不参与日常校验，但也永远不会丢——新会话再想走回头路，会先撞见归档快照和新笔记里的互链。

---

## 什么样的决定值得记

<p align="center">
  <img src="assets/03-scenarios.png" alt="判定只有一条：非平凡改动必须留笔记。命中行为、架构、跨文件契约、流程工具链、测试策略、落盘网络配置格式任一项就写；写的时候想清楚守住哪个方向" width="100%" />
</p>

**判定对齐 DSH：非平凡改动必须留笔记。** 改了**行为**、**架构**、**跨文件契约**、**流程与工具链**、**测试策略**，或**落盘 / 网络 / 配置格式**——命中任何一项就写；其他维护者日后可能重访的决定，也一样。纯机械性的局部改动（改样式、格式化、打标、不改行为的依赖补丁、常规 CRUD）直接交代码，不用记。

**写的时候，想清楚这笔决定守住哪个方向：**

- **往前看：给系统立新规。** 新的跨模块通信契约、状态流转规则、访问边界、运行时不变量——比如「所有跨插件通信必须走消息通道」「会话日志一旦写入就不可变」。不写下来，后来的 AI 各写一套、随意击穿模块。事故复盘后补的锁粒度、连接池规矩也属于这类，是最硬的新规。
- **往回看：为看不见的约束做过的妥协。** 为了零依赖开箱即用，坚决不引入外部常驻进程；为了崩溃可恢复，宁可放弃内存缓存。当年放弃的往往是更主流、更直觉的解法——不写下来，后来的人只看见「慢」和「土」，把被否掉的路重走一遍。
- **做减法：收窄暴露面、废弃旧东西。** 删代码、砍 API、下线旧流程——退出条件和迁移边界光看代码看不出来。不写下来，没人敢删第二刀；或者删过了头，把还在用的东西一起砍掉。

**不用记的**：改样式、格式化、打个版本号、不改行为的依赖补丁和常规 CRUD——直接提交代码，别给自己加戏。过度留痕和完全不记，是同一个错误的两种样子。

<p align="center">
  <img src="assets/05-when.png" alt="拿不准是不是非平凡时的补刀问句：光看代码和单测，后来的人推导得出为什么这样定吗？推导得出多半是平凡改动别记，推导不出就是非平凡" width="100%" />
</p>

### 规矩不能只靠自觉

> 对 AI 来说，写在散文里的规矩，等于没有规矩。

DeepSeek Harness 团队在自家代码库里立过这条元规矩：**agent 遵守被强制的门，远胜于遵守散文式约定**。所以这套系统里，几乎每条纪律都有机械牙齿：

- 笔记必须有备选方案、implemented 不许留提案标题 → 校验脚本非零退出，红给你看；
- 目录和类别不许自造 → 树校验直接拦下「第七种分类」；
- 老决定封存 → SHA-256 封印只增不改，篡改当场报警。

Prompt 只负责提醒，脚本负责咬合。你不需要相信 AI 的自觉，只需要相信非零退出码。

---

## 一篇笔记长什么样

摘自 DeepSeek Harness 现行笔记（有删节）：`.agents/notes/implemented/process/2026-07-26-dependencies-over-hand-rolling.md`

```markdown
# Agent Note: 优先选用持续维护的依赖，而非手写实现

Status: implemented

## Problem

仓库没写依赖政策，agent 从「外部依赖很少」推断出「不要加依赖」，比任何人实际决定过的都严。手写的 SSE 解析器、协议分帧器、重试循环，每一份都要自己测、自己审，却吃不到生态已经修过的边界情况。

## Decision

引入维护良好的外部依赖（或引擎下限已提供的 Node 内置）来替换手写实现，是正当的简化。门槛：净删除我们维护的代码；包要健康；语义要契合；不重开已定案的 seam。

## Alternatives considered

- **维持隐性的「不加新依赖」文化** — 最省事，但它从来不是一项有记录的决策；代价是手写协议和解析代码重复实现久经实战的库，评审还得重推一遍生态已修过的边界。
- **一份获批包的硬性白名单** — 看起来可控。但仓库还在预发布、依赖集合很小；按 PR 设证据门槛再加评审，不必再养一份白名单。
- **每个新依赖都像 Cordis 一样以源码收录** — 能打补丁、能锁死上游。但 vendor 只适用于必须打补丁或锁定的包；推广到所有依赖，等于把本要卸下的维护负担再背回来。

## Consequences

- **收益**：巡查简化时，「用包 Y 替换手写的 X」算正规产出。
- **代价**：依赖清单会增长，供应链接触面随之扩大；扫描和更新节奏另有提案管。
```

三个要点：**被放弃的方案先写最强理由再否决**（防止后人翻案）；**收益和代价都写**（没有代价的决定是挑选过的）；**只写已经发生的事**——`## Decision` 用现在时；门禁只拒提案标题，不扫正文用词。

<p align="center">
  <img src="assets/04-anatomy.png" alt="DSH 现行笔记解剖：先写对方最强理由再否决，收益代价并列" width="100%" />
</p>

---

## 目录就是状态，没有总索引

路径格式严格遵循：`{走到哪一步}/{哪一类}/yyyy-mm-dd-主题.md`

```
.agents/notes/
├── proposed/       # 动手前：方案稿，写清背景、备选与验收标准
├── implemented/    # 已落地：只写现在时事实，随代码一起改
├── rejected/       # 被否决：写明原因防重犯，没价值就删
└── archived/       # 已封存：完成使命的旧决定，永久只读，改了会报警
```

笔记分六种，不许自造类别（校验脚本会拦）：

<p align="center">
  <img src="assets/06-classes.png" alt="六种笔记类型：新能力、修缺陷、只删不增的简化、结构决策、流程工具、测试策略" width="100%" />
</p>

- `feature`：用户看得见的新能力和产品选择。
- `bug-fix`：缺陷修复，或事故复盘补上的架构缺口。
- `simplification`：**只删不增**——清理废弃逻辑、收敛暴露面；行为不变的普通重构归这里。
- `architecture`：源码怎么组织、模块边界、包依赖。
- `process`：围着代码转的工具链、校验、发布流程。
- `testing`：测试基建、分层与验收策略。

<p align="center">
  <img src="assets/07-no-index.png" alt="为什么不要总索引：多分支并行时全局 INDEX.md 每改必冲突；文件夹位置本身就是状态" width="100%" />
</p>

**为什么没有一个总的 INDEX.md？** 因为多分支、多人同时开发时，总索引是最抢手的冲突源——每篇笔记的改动都要碰它。文件夹位置本身就是状态：想看待审方案看 `proposed/`，想看踩坑记录看 `rejected/`，配合全文搜索足够。（一个人写代码、不开分支？这条无所谓，放着就行。）

### 个人写、团队写，差别只在加多少流程

<p align="center">
  <img src="assets/08-spectrum.png" alt="落地光谱：笔记目录结构人人相同；一个人直接开写，加 git 就多一条提交纪律，团队再加评审和 CI 校验" width="100%" />
</p>

**所有人的笔记目录长一个样**：`proposed / implemented / rejected / archived × 六种分类`，与 DSH 对齐的硬结构，不分个人还是团队。差别只在往上叠加多少流程：

| 你的处境 | 在相同底座上加什么 |
|---|---|
| **一个人写** | 不加。目录结构照标准建，装上 Skill 就开写；不用 git 也照常跑。 |
| **一个人 + git** | 加一条纪律：代码和笔记**同一次提交**，不让笔记掉队。 |
| **团队开发** | 加评审、PR 模板提一句「重要改动必带一篇笔记」、CI 接上 `verify-notes` 三条校验（见下节）。 |

---

## 本地校验：零依赖，`npx` 直接跑

> 以下命令在宿主项目根目录运行，默认检查 `.agents/notes/`。若 Skill 安装在其他位置，请替换命令里的 Skill 路径。

### 三项校验脚本

三项硬校验可以分别运行，便于定位哪类笔记约束未通过。以下命令都从宿主项目根目录执行。

1. `verify-agent-note-tree.ts` 检查生命周期和分类目录、文件深度和命名、根目录文件约束，以及活跃笔记之间的相对链接。
2. `verify-agent-note-format.ts` 检查笔记标题、状态行、正文必需章节和状态与目录的一致性。
3. `verify-archived-agent-notes.ts` 检查归档格式、SHA-256 封印、manifest 完整性，以及封印相对于 Git 基线的只增不改约束。

需要定位具体失败项时，可逐项运行：

```bash
npx tsx .agents/skills/write-notes-like-deepseek/scripts/verify-agent-note-tree.ts
npx tsx .agents/skills/write-notes-like-deepseek/scripts/verify-agent-note-format.ts
npx tsx .agents/skills/write-notes-like-deepseek/scripts/verify-archived-agent-notes.ts
```

日常校验可以用统一入口依次执行以上三项硬校验，并附带一个只报告、不阻断的代码锚点检查。锚点属于可选的源码注释惯例，流程和测试类决定也未必对应某个代码入口，所以扫描结果不要求每篇笔记都补锚点。CI 用 `--skip-anchors` 跳过这项维护提示，只运行三项硬校验：

```bash
# 三项硬校验 + 非阻断的代码锚点报告
npx tsx .agents/skills/write-notes-like-deepseek/scripts/verify-notes.ts

# CI 中运行三项硬校验，不扫描代码锚点
npx tsx .agents/skills/write-notes-like-deepseek/scripts/verify-notes.ts --skip-anchors
```

`check-note-anchors.ts` 可单独运行。它会报告源码里指向不存在笔记的锚点、缺少笔记路径的锚点，以及没有代码锚点指向的已落地笔记。它是供维护者复核的提示报告，不代替前三项硬校验：

```bash
npx tsx .agents/skills/write-notes-like-deepseek/scripts/check-note-anchors.ts
```

### 归档已被取代的笔记

当新决定完全取代一篇已有的 `implemented` 笔记时，使用归档脚本移动旧笔记并写入封印。`--superseded-by` 会在新笔记中补上关联，不会改写已归档的旧笔记：

```bash
npx tsx .agents/skills/write-notes-like-deepseek/scripts/archive-agent-note.ts .agents/notes/implemented/<类别>/<旧笔记文件名>.md \
  --superseded-by .agents/notes/implemented/<类别>/<新笔记文件名>.md
```

配进 `package.json`：

```json
{
  "scripts": {
    "verify-notes": "npx tsx .agents/skills/write-notes-like-deepseek/scripts/verify-notes.ts",
    "archive-note": "npx tsx .agents/skills/write-notes-like-deepseek/scripts/archive-agent-note.ts"
  }
}
```

GitHub Actions 可使用 Skill 的工作流模板，项目安装器会默认安装。CI 运行统一入口时加 `--skip-anchors`，只检查目录、格式和归档封印。 [工作流模板](skills/write-notes-like-deepseek/templates/verify-notes.yml)

### 一键接入 Codex 和 Claude Code

从本仓库的 Git checkout 运行安装器。目标项目需要 Git 工作树、Node.js 20+ 和目录软链接支持。校验命令通过 `npx tsx` 运行。

```bash
# 先预览，再接入。--target 也接受项目的子目录。
node /path/to/write-notes-like-deepseek/scripts/install-project.mjs --target . --dry-run
node /path/to/write-notes-like-deepseek/scripts/install-project.mjs --target .

# 校验当前项目的笔记
npx tsx .agents/skills/write-notes-like-deepseek/scripts/verify-notes.ts
```

安装器将 Skill 固定为 `.agents/vendor/write-notes-like-deepseek` 下的 Git 子模块。首次安装默认采用安装器 checkout 的 `HEAD`，该提交必须能从上游获取。可通过 `--source <Git URL>` 使用镜像，通过 `--ref <完整 commit SHA>` 指定首次安装的版本。重复运行会复用项目已锁定的版本并补齐缺项。

- Codex 和 Claude Code 通过相对链接共用 Skill。安装器会明确提示 `AGENTS.md` 和 `CLAUDE.md` 中哪些内容已配置，哪些接入规则会追加，并保留原文。
- `.agents/notes/` 下的四个生命周期和六类笔记目录会一次建齐。空目录只存在于本地，干净检出后可再次运行安装器创建它们。
- 默认创建 `.github/workflows/verify-notes.yml`。工作流会初始化 Skill 子模块，并使用 PR 基线或 push 前的提交检查归档封印。已有同名文件会保留并提示。使用 `--no-github-actions` 可跳过生成。
- 如果安装路径或未来的笔记文件被 Git 忽略，安装器会输出匹配的规则。调整后重新运行即可。

安装器暂存 `.gitmodules` 和子模块记录。用 `git status` 检查生成的规则、链接、校验入口和可选工作流，把它们一起提交。队友可用 `git clone --recurse-submodules`，也可以在普通检出后运行：

```bash
git submodule update --init -- .agents/vendor/write-notes-like-deepseek
```

如果已有项目锁定在早期 Skill 提交，本地继续使用该版本列出的校验命令。更新子模块到包含 `verify-notes.ts` 的提交后，即可使用统一入口。只安装 Skill 文件仍可使用 `npx skills add czm15053/write-notes-like-deepseek`。

**日常使用就一句话**——像平时一样提需求，改动大的时候点名让它先立笔记：

```text
把鉴权模块从 Session 重构成 JWT，改动比较大，
动手前先按 write-notes-like-deepseek 立一篇 Note。
```

AI 会自动在 `proposed/` 输出结构化提案（背景、备选及各自的最强理由、验收标准），等你确认后施工；代码落地时，笔记随同转为 `implemented/`。

---

## 辅助工具：决策看板

从项目内运行 `build-board.ts`，打开终端显示的本机地址即可查看当前仓库的 `.agents/notes/`。浏览器每四秒检查一次更新，切回窗口时也会刷新。也可以生成轻量 `board.html`，打开后手动授权一个笔记目录，或打包包含数据的单文件用于离线演示。 [在线演示](https://czm15053.github.io/write-notes-like-deepseek-demo/)

```bash
BOARD=.agents/skills/write-notes-like-deepseek/scripts/build-board.ts
npx tsx "$BOARD"                                # 当前仓库，自动刷新
npx tsx "$BOARD" --project /path/to/other-repo   # 另一个仓库
npx tsx "$BOARD" --notes /path/to/notes          # 指定笔记目录
npx tsx "$BOARD" --init board.html "项目决策看板"
npx tsx "$BOARD" --bundle .agents/notes demo.html "项目决策看板"
```

真实界面（来自内嵌 DeepSeek Harness 1,267 篇真实笔记的[在线演示](https://czm15053.github.io/write-notes-like-deepseek-demo/)）：

<p align="center">
  <img src="assets/board-baseline.png" alt="看板真实界面：四组 KPI 总览与「系统承重墙」——按交叉引用权重萃取的最关键决策" width="100%" />
</p>

点开任意一篇笔记，阅读原文、被放弃方案的最强理由与血缘链路：

<p align="center">
  <img src="assets/board-note.png" alt="笔记阅读视图：反向锚点注释一键复制、编号小节、被引用次数与血缘依赖" width="100%" />
</p>

「避坑智库」汇总了全库被放弃的方案——每一条都先写它最强的理由，再写为什么不用：

<p align="center">
  <img src="assets/board-pitfalls.png" alt="避坑智库：每条被放弃的方案都带权衡依据，底部标注最终被采纳的决策" width="100%" />
</p>

按月份与分类切片，回看全部笔记铺开的演进轨迹：

<p align="center">
  <img src="assets/board-timeline.png" alt="演进时间线：月份与分类双维切片，2026-06 至 2026-09 共 1,196 条记录" width="100%" />
</p>

---

## 仓库导览

- [`SKILL.md`](skills/write-notes-like-deepseek/SKILL.md)：装给 AI 的主契约——先判「要不要写」，再谈怎么写。
- [`templates/`](skills/write-notes-like-deepseek/templates/)：`proposed` / `implemented` / `rejected` 三份填空模板。
- [`references/when-to-write.md`](skills/write-notes-like-deepseek/references/when-to-write.md)：什么时候写、什么时候原地改、什么时候归档。
- [`references/archiving.md`](skills/write-notes-like-deepseek/references/archiving.md)：封存规矩——被取代的老决定怎么干净归档。
- [`references/quality-gate.md`](skills/write-notes-like-deepseek/references/quality-gate.md)：写完笔记后的语义自检清单。
- [`references/verification.md`](skills/write-notes-like-deepseek/references/verification.md)：每个校验脚本在查什么、为什么。



## 友情链接

- [LinuxDo](https://linux.do) — 真诚、友善、团结、专业，你的品质开源与技术社区

## 许可证

[MIT](LICENSE)

## 仓库维护与安装内容

可安装内容集中在 `skills/write-notes-like-deepseek/`，包含 `SKILL.md`、`references/`、`templates/`、`scripts/` 和看板模板 `assets/agent-notes-board.html`。根目录的 README 配图、CI、导入示例笔记和配图导出脚本用于维护本仓库。

原安装命令 `npx skills add czm15053/write-notes-like-deepseek` 保持不变，无需指定 `--skill`。安装器负责发现子目录中的 Skill 并放入所选 Agent 的安装位置。

维护本仓库时，在仓库根目录执行 `npm run verify-notes`、`npm run build-board`、`npm run init-board` 或 `npm run bundle-board`。`board.html` 和 `demo.html` 均为生成产物。

运行 `npm run test-skill-install` 可在临时宿主项目中验证安装边界、Codex / Claude Code 安装路径、笔记校验、归档和看板生成。该检查使用固定版本 `skills@1.7.1`，覆盖默认链接和 `--copy` 两种安装方式，且不指定 `--skill`；需要联网获取 CLI 与 tsx，CI 使用 Node.js 24。

运行 `npm run test-project-install` 可验证项目安装器的预览、已有配置保留、重复接入和干净检出后的子模块初始化。
