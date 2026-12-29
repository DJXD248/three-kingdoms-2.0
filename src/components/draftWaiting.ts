/**
 * 联机征召「本席已交卷、正在等别席挑完」这一段的共用口径（2026-11-13 用户口令逐字）。
 *
 * 用户原话＝「征召页面不要变化，只要下方的征召按钮换成一句『正在等待其他玩家完成征召』」。
 * 房主屏（`GeneralDraft`）与客人屏（`GuestDraftStage`）都用这一句、这一把判据，
 * 免得一边写着"在等别人"、另一边还写着"已经完成了"或"这一席是别人的"。
 *
 * 这一层不读 store、不读线上帧、不 import React：只放常量与一个纯判据，两端各自缓存画面。
 */

export const WAITING_FOR_OTHERS_TEXT = '正在等待其他玩家完成征召';

/**
 * 纯判据：**自己这一席此前有过一份属于自己的名单**（`hasOwnList`）
 * 且**现在被"不是我这一席"挡住**（`blocked`）⇒ 正在等别人挑完。
 *
 * 为什么需要 `hasOwnList`：房主发来的"还没轮到你这一席"与"你这一席已经完成了"
 * 在帧上长得一模一样（都是空名单＋一句人话），唯一能把两者分开的，
 * 就是这一席此前有没有真的收到过名单。从没轮到过自己时不许冒充"已完成在等别人"，
 * 那一屏仍照房主原话写"还没轮到你这一席"。
 *
 * `blocked` 的两端取法不同，含义相同：
 *  - 客人屏＝收到空名单帧（房主不再给这一席发候选）；
 *  - 房主屏＝席位闸判出"现在挑将的那一席不是我这台"（`seatLocked`）。
 */
export function isWaitingForOthers(hasOwnList: boolean, blocked: boolean): boolean {
  return hasOwnList && blocked;
}

/**
 * 纯判据：**别人那一席正在挑**（`blocked`）而**我自己这一席还从没轮到过**（`!hasOwnList`）
 * ⇒ 这一屏没有「自己那一屏」可画，也**绝不能去画 store 当下那一席的候选与已选**——那是别人私有的名单。
 *
 * 2026-12-29 两端 2.9.41 复测（业主截图）：两人局里骰子把客人排在前头时，房主自己还没轮到，
 * `GeneralDraft` 手里没有本席快照，就照 store 当下那一席（＝客人的候选名单与已选将领）整屏画了出来；
 * 卡片虽不让点，房主却因此直接得知客人这一局能用的将领。
 * 此前「不是我这一席在挑」只有两种画法：`isWaitingForOthers`（自己交过卷之后，照本席快照画）
 * 与「照 store 当下那一席画」。这一格补的是**自己还没轮到**那一段，把它从后一种里摘出来。
 *
 * AI 席不在此列（K-18）：本地 AI 征召由这台机器自己跑，照旧锁住选将即可。
 */
export function isOthersPickingBeforeMine(hasOwnList: boolean, blocked: boolean, aiSeat: boolean): boolean {
  return blocked && !hasOwnList && !aiSeat;
}

/**
 * 那一屏替候选卡片区写的那一句：只有进度（与全桌广播的征召进度表同一句「正在征召（已选 n/10）」），
 * 没有一张牌名。口径与 2026-10-30 那条裁决同一把尺：别席的候选牌与已选将名不进别人的屏幕。
 */
export const OTHERS_DRAFT_HIDDEN_TEXT = '这一席的候选将领不公开';
