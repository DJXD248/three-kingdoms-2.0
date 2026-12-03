# 临时交接说明（给下一个 AI 会话）

**最近校正**：2026-12-03
**仓库根目录**：`g:\THREE_KINGDOMS\Qoder\2.0`
**分支**：master（同步状态请现场跑 `git status --short --branch`）
**校正时基线**：`a131078`（K-08 忙机复测销账；这是时点戳，不代替现场读 Git）

> 本页保留旧会话的排查过程，不是第二份现状账。当前开放任务以 `PROJECT_LIVING_CRITERIA.md` 的「挂账状态地图」和 `PROJECT_TASK_BOARD.md` 为准。

---

## 一、文档地图（读这些就够接上）

| 文件 | 角色 | 能不能手改 |
|---|---|---|
| `PROJECT_TASK_BOARD.md` | **挂账现状唯一手改面**——一格一行，登记"什么事、卡在谁手里、去哪读、下一步做什么"。账本的"挂账状态地图"是它的投影。 | ✅ 只许改这一份来登记挂账/销账 |
| `PROJECT_LIVING_CRITERIA.md` | **账本**——冻结的判据原文索引＋挂账状态地图（投影）＋五闸读数。生成器产物，**不许手改**。 | ❌ 必须经 `node scripts/make-living-criteria.mjs` 重投影 |
| `PROJECT_HANDOFF.md` | **交接文档**——项目全貌、路线、冻结规则、验证纪律、§12 判据原文（冻结线内不删字不改编号）。2000+ 行大文档。 | 小心改，§12 冻结线内不许动原文 |
| `PROJECT_ARCH_MAP.md` | **架构地图**——联机契约、触发时机施工序、D/F/G 各节的路线与建议书。 | 小心改 |
| `PROJECT_HISTORY_AI.md` | AI 会话的动作历史（做了什么、改了什么）。 | 一般只读 |
| `PROJECT_HISTORY_HUMAN.md` | 用户的历史指令和裁决。 | 只读 |
| `PLAYER_GLOSSARY.md` | 游戏术语表（技能徽章、强制发动等定义）。 | 小心改 |
| `scripts/livingCriteriaTasks.mjs` | 任务板语法与校验逻辑的**唯一实现**——生成器和守卫都调这一份。 | 改语法才动它 |

---

## 二、当前开放挂账清单

**状态解读**：`等业主` / `待两台机器` → 我动不了；`挂起` → 业主说过暂不做；`待复量` / `待收口` / `待开工` → 可动手。当前开放 **9 格**，可自行开工 **0 格**。

### 等业主（3 格）

- K-09：祸首乙档两格口径未裁。
- K-11：甲三 7 格同名两句话，等业主逐格给句子。
- K-15：官方卡强制发动表格，等业主本人填写。

### 待两台机器（3 格）

K-06（Radmin 互 ping 实测）、K-04（联机 J5 掉线二选一）、K-05（联机 J6 投票开新局）。真机线顺序建议为 K-06 → K-04 → K-05。

### 挂起（3 格）

K-03（modifyAttack／modifyDefense 接线）、K-14（无效技能机制）、K-16（react-refresh 警告）。

> **已销账但挂账行留着**：K-00、K-01、K-02、K-07、K-08、K-10、K-12、K-13、K-17。读任务板时**必须同时看有没有销账行**，不能只看挂账行就判断"活跃"。

---

## 三、K-17 详细状态（已完成并销账）

挂账原文：「甲一 7 枚（老卡转档分档·卡面话与真效果一起换）具体是哪 7 张卡，至今没有任何跟踪文件登记」

**发现的问题**：挂账里写的下一步是"只读跑一遍 `.ai-battle/make-plan-xlsx.mjs`"，但这个脚本**在仓库里根本不存在**。当时三层核实过：
1. `scripts/` 目录 → 只有 `make-glossary-xlsx.mjs`、`make-living-criteria.mjs`、`make-converted-generals.mjs`
2. `.ai-battle/` 目录 → 967 个文件全是日志/body/json，没有 mjs 脚本
3. 当时 Glob 在仓库范围内搜 `*.xlsx` → 零结果；**2026-12-03 复核定界**：权威表在工作区外层、仓库外的 `G:\THREE_KINGDOMS\evidence\甲裁之后_老卡施工清单.xlsx`，旧搜索范围漏掉了它，不能把这条旧读数当成“今天全盘仍不存在”。

**根因**：写 K-17 挂账的那个会话**没验证过这个文件是不是存在**，相信了一个口头引用。

**最终解法**：改用现成权威表格 `G:\THREE_KINGDOMS\evidence\甲裁之后_老卡施工清单.xlsx` 页签「甲一 7 枚·立刻能做」，逐行抄录 7 枚，未加推测。它在当前 Git 仓库外，不需要、也不应为了改交接文档把它复制入库。

**销账登记的 7 枚**：`shu_018` 关平·龙吟、`qun_015` 陈宫·明策、`wu_012` 鲁肃·缔盟、`wu_008` 孙尚香·结姻、`shu_012` 卧龙诸葛亮·看破、`wei_018` 荀攸·奇策、`qun_014` 左慈·新生。

**跟踪文档**：`PROJECT_SKILL_CHANGE_TRACKING.md`（仓库根目录，不是 `docs/SKILL_CHANGE_TRACKING.md`）。

**销账凭据**：`PROJECT_TASK_BOARD.md` 的 `⧗销账 K-17` 行。K-17 只解决"哪 7 枚"的名单登记；K-10 已另按业主裁定的「档 D」完成并销账，两格不要混为一谈。

**硬约束**：不许猜 7 张卡的名字，必须从判据原文逐卡核对。

---

## 四、快速启动命令

```powershell
# 跑任务板守卫（会现场重跑并逐字节比对账本；这是 vitest 用例）
npx vitest run scripts/livingCriteriaGuard.test.mjs

# 重投影账本（改任务板或任何登记文档后跑这个）
node scripts/make-living-criteria.mjs

# 五闸
npm run check          # 类型检查
npm run lint           # ESLint
npm run test:coverage  # 全量测试 + 覆盖率门禁（验收用这条）
npm run build          # 构建产物
npm run ai-battle      # AI 演练

# 日常快测：不是验收闸，且排除了 livingCriteriaGuard
npm run test:fast

# 只跑用例、不含 coverage；验收时不要用它替代 test:coverage
npm run test
```

> Node 24 下直接 `node scripts/livingCriteriaGuard.test.mjs` 会在 Vitest runner 初始化时崩溃；守卫必须经 `npx vitest run` 执行，或随 `test:coverage` 整趟运行。

---

## 五、必须记住的纪律

1. **改任务板 → 跑生成器 → 跑守卫**，三次动作一气呵成。不跑生成器直接看账本，你看到的是旧投影。
2. **闸门跑的时候仓库一个字都不许动**——HANDOFF §12-195⑰ 记过一次实抓。
3. **销账行必须顶格、独立成行、只含 `凭据` 字段**；挂账原文逐字不动。
4. **销账凭据必须有可核验的落点**（commit hash / 文件路径 / 原文锚），不许只写"已办"。
5. **锚是逐字命中的**——改了被指的那句话，账本当场出不来。
6. **`K-` 编号前缀是硬约束**——纯数字会让地图行冒充 §12 判据行。
7. **登记文档也在投影输入面里**——任何文件入库都会改变统计，提交前必须重投影并跑守卫。
8. **版本号现场读 `package.json`**——文档里的版本与同步状态都是时点戳，不代替 `git status`。

## 六、当前接手建议

- 功能线：先请业主裁 K-11，边界比 K-09 新增 runtime 更小。
- 真机线：按 K-06 → K-04 → K-05 推进。
- 不要重新开工已销账的 K-02/K-07/K-08/K-10/K-12/K-13/K-17；它们的挂账行只是历史记录。
