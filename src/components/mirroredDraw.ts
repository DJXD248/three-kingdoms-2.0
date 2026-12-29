/**
 * 客机镜像席（联机客人）抽卡后「这一抽亮出来的那几张」怎么认（2026-12-29 两端 2.9.41 复测随刀）。
 *
 * 本机抽卡由 store 的 `executeDraw` 当场把新牌写进 `revealedDrawCards`；客机那一臂不自己抽——
 * 这一步交给房主执行，下一份快照才把手牌补长，而快照每落地一次都会把 `revealedDrawCards` 清回空。
 * 所以客机改从**自己手牌的尾部**认：记下点「抽取」那一刻手牌有几张，快照把手牌补长之后多出来的尾部
 * 就是这一抽（与房主 `engineSteps.executeCanonicalDraw` 认 `revealed` 是同一个办法：`afterHand.slice(beforeHand)`；
 * 抽到的牌一律接在手牌末尾，见 `core/eventProcessors/drawEvents` 的 `applyDrawEvent`）。
 *
 * 这一层不读 store、不读线上帧、不 import React：只放一个纯函数与三句人话。
 */

/**
 * 手牌还没被快照补长 ⇒ 房主那一步还没落到这台机器上，返回空。
 * 界面据此写「正在等同步」，而不是照着空的那一栏写「抽取了 0 张卡」。
 */
export function mirroredDrawnCards<T>(hand: readonly T[], handSizeBeforeDraw: number | null): T[] {
  if (handSizeBeforeDraw === null || hand.length <= handSizeBeforeDraw) return [];
  return hand.slice(handSizeBeforeDraw);
}

export const MIRRORED_DRAW_PENDING_TEXT = '已交给房主执行，正在等抽到的牌同步回来…';

/**
 * 等房主那一步落地的上限。超过就退回抽卡前那一屏并说明原因，让人能再点一次——
 * 联机这一步要过一趟网络，停在一句没有出口的「正在等」上比退回去更糟。
 */
export const MIRRORED_DRAW_PENDING_MS = 10_000;

export const MIRRORED_DRAW_TIMEOUT_TEXT = '房主那边没有回应这次抽取，请再点一次「抽取」。';
