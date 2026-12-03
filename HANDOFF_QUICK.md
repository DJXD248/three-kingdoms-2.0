# 快速交接（给新 AI 会话）

**最近校正**：2026-12-03
**仓库根目录**：`G:\THREE_KINGDOMS\Qoder\2.0`
**技术栈**：TypeScript + React + Vite + Vitest + npm（锁文件 `package-lock.json`）
**分支**：master

---

## 一、一句话

三国杀卡牌游戏引擎 + 编辑器的前端工程。当前开放 **9 格**，全部处于等业主、待两台机器或挂起状态；没有可立即自行开工的格子。

---

## 二、文档怎么读

**第一读点仍是账本，不是本页；本页只是快速导航。**

| 顺序 | 文件 | 作用 |
|------|------|------|
| 1 | `PROJECT_LIVING_CRITERIA.md` | **接手第一读**。先看「挂账状态地图」，再按编号回 `PROJECT_HANDOFF.md` §12 读判据原文。生成器产物，禁止手改。 |
| 2 | `PROJECT_HANDOFF.md` | 现行规则、当前状态、架构、风险与验证纪律。§12 是冻结的判据存档，冻结线内不删改。 |
| 3 | `PROJECT_TASK_BOARD.md` | **挂账现状唯一手改面**。所有挂账/销账登记在这里；改完必须重投影账本。 |

按需再读：
- `PROJECT_RELEASE_PIPELINE.md`：提交、推送、CI 与回填的权威流程。
- `PROJECT_ARCH_MAP.md`：模块职责、联机契约与架构地图。
- `PROJECT_HISTORY_AI.md` / `PROJECT_HISTORY_HUMAN.md`：演化原因与历史裁决。
- `PLAYER_GLOSSARY.md`：玩家词汇与待裁口径。
- `HANDOFF_TEMP.md`：旧会话的详细排查记录；状态以账本和任务板为准。

---

## 三、当前开放 9 格——没有可自行开工项

> 任务板纪律：**挂账行不删，只在下面加销账行**。读的时候必须同时看有没有销账行！

### ⏳ 等业主（3 格）

- **K-09**：祸首乙档两格口径未裁。
- **K-11**：甲三 7 格同名两句话（闭月／恂恂／当先／龙胆／倾国／空城／巧变），等业主逐格给句子。
- **K-15**：官方卡强制发动表格，等业主本人填写。

### 🖥️ 待两台机器（3 格）

- **K-06**：两台异地机器经 Radmin 互 ping 的开工前实测。
- **K-04**：联机 J5 掉线二选一；前置是先完成 K-06。
- **K-05**：联机 J6 局外投票开新局。

### 🔕 挂起（3 格）

K-03（modifyAttack／modifyDefense 接线）、K-14（无效技能机制）、K-16（react-refresh 警告）

**下一步建议**：功能线先请业主裁 K-11；真机线按 K-06 → K-04 → K-05 推进。未裁口径、未备齐两台机器时，不要自行把挂起项改成开工。

## 四、已销账——不要再按旧挂账行重复开工

已销账 **9 格**：K-00、K-01、K-02、K-07、K-08、K-10、K-12、K-13、K-17。

近期与内容线最相关的三格：
- **K-17 已完成**：甲一 7 枚名单已登记到 `PROJECT_SKILL_CHANGE_TRACKING.md`，来源是工作区外层（仓库外）的 `G:\THREE_KINGDOMS\evidence\甲裁之后_老卡施工清单.xlsx` 页签「甲一 7 枚·立刻能做」，不是那个从未存在的 `.ai-battle/make-plan-xlsx.mjs`。
- **K-10 已按「档 D」完成并销账**：5 枚落卡面话与 `pendingSegments`，关平·龙吟、左慈·新生保持零字节；没有任何一枚新增 `effects[].runtime`。后续判据提升见 `a5b623f`。
- **K-08 已完成忙机复测并销账**：`src/components/SkillEditor.badges.test.tsx` 空闲机两趟 10/10 全绿，零撞 20 秒上限。

K-17 登记的 7 枚：`shu_018` 关平·龙吟、`qun_015` 陈宫·明策、`wu_012` 鲁肃·缔盟、`wu_008` 孙尚香·结姻、`shu_012` 卧龙诸葛亮·看破、`wei_018` 荀攸·奇策、`qun_014` 左慈·新生。

---

## 五、快速启动命令

```powershell
# 跑任务板守卫（现场重跑生成器 + 逐字节比对账本；这是 vitest 用例，不能用 node 直接跑）
npx vitest run scripts/livingCriteriaGuard.test.mjs

# 重投影账本（改任务板或任何登记文档后都要跑）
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

> `npm run test` 与 `npm run test:coverage` 是两件事：前者只是 `vitest run`，后者才包含覆盖率阈值。正常验收只跑 `test:coverage`，不必把同一套件重复跑两遍。

---

## 六、必须记住的纪律

1. **改任务板 → 跑生成器 → 跑守卫**，三次一气呵成；账本是产物，绝不手改
2. **闸门跑的时候仓库一个字都不许动**——HANDOFF §12-195⑰ 记过一次实抓
3. **销账行必须顶格、独立成行、只含 `凭据` 字段**；挂账原文逐字不动
4. **销账凭据必须有可核验的落点**（commit hash / 文件路径 / 原文锚），不许只写"已办"
5. **锚是逐字命中的**——改了被指的那句话，账本当场出不来
6. **`K-` 编号前缀是硬约束**——纯数字会让地图行冒充 §12 判据行
7. **登记文档也在投影输入面里**——任何文件入库都会改变统计，提交前必须重投影并跑守卫
8. **§12 冻结线内不许动原文**——PROJECT_HANDOFF.md §12 的判据原文不删改
9. **版本号现场读 `package.json`**——文档里的版本与同步状态都是时点戳，不代替 `git status`

---

## 七、Git 状态与推送

```powershell
git status --short --branch
git log -1 --oneline
```

推送按 `PROJECT_RELEASE_PIPELINE.md` 的降级链执行；使用本地代理时只用一次性参数，不写进仓库级或全局配置：

```powershell
git -c http.proxy=http://127.0.0.1:10808 push origin master
git config --local --get http.proxy
git config --global --get http.proxy
```

推完后两条配置查询都应无输出（exit 1＝查无此键）。
