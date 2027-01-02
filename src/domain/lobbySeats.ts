/**
 * 联机房间的席位与「电脑补位」规则（2027-01-02，v2.9.44）。
 *
 * 这一层只回答数字和人话，不碰 store、不碰网络、不碰界面：
 *
 *  - 一桌最多 {@link MAX_ONLINE_SEATS} 席（房主 + 至多 3 位客人 + 电脑）。
 *  - **真人优先**：第 1 席永远是房主，客人按进房先后坐第 2、3、4 席；
 *    电脑只占**靠后的空位**（真人坐满前面的席，电脑排在它们后面）。
 *  - 房主定的不是「电脑几台」，而是「这一桌打算坐几个人」＝目标总人数 `target`（2~4，null＝没设，按真人数算＝不加电脑）。
 *    电脑台数是派生的：`target - 真人数`，不会为负、不会超过 4 - 真人数。
 *    所以客人进来（真人数变多）电脑自动让位、客人离开电脑自动补回来，不会重复加、也不会超上限。
 *  - 至少要有 1 位客人（真人数 ≥ 2）才谈得上在联机里开局（一个客人都没有时请走「本地游戏」与电脑打）。
 *    真人数超过 4 席上限时 `overflow` 为 true——此时不能开局，界面要请多余的客人先离开。
 */
import type { AiSeatMode } from '../setup/runtimeSetup';

/** 联机开局的最低总人数（两人成局）。 */
export const MIN_ONLINE_SEATS = 2;
/** 一桌最多的席位（房主 + 3 位客人/电脑）。 */
export const MAX_ONLINE_SEATS = 4;
/** 一桌最多的客人数（除房主外的真人席位）。 */
export const MAX_ONLINE_GUESTS = MAX_ONLINE_SEATS - 1;

export type LobbySeatPlan = {
  /** 房间里的真人总数（房主 + 客人）。超过 4 时也照实给，配合 `overflow` 用。 */
  humans: number;
  /** 这一局实际会坐下的人数（真人 + 电脑），落在 2~4；只有房主一人时退回 1（不提供联机开局）。 */
  total: number;
  /** 电脑玩家数量（0 ~ 3）。 */
  ai: number;
  /** 真人超过 4 席上限：不能开局，界面要请多余的客人先离开。 */
  overflow: boolean;
  /** 这一桌现在具备联机开局的前提：至少一位客人、真人不超上限、总人数不超上限。 */
  canField: boolean;
};

export type LobbySeatAction = 'addAi' | 'removeAi' | 'fillAi';

/** 按「客人数 + 房主定的目标总人数」算出这一桌现在的真实席位表（纯函数）。 */
export function planLobbySeats(guestCount: number, target: number | null): LobbySeatPlan {
  const guests = Math.max(0, Math.floor(Number.isFinite(guestCount) ? guestCount : 0));
  const humans = 1 + guests;
  // 一个客人都没有：不在联机里开局，也不补电脑（想和电脑打请走本地游戏）。
  if (guests === 0) {
    return { humans, total: 1, ai: 0, overflow: false, canField: false };
  }
  const overflow = humans > MAX_ONLINE_SEATS;
  // 真人占位永远优先：总人数先被真人数托底（即使房主定的目标比真人数少，也不能把真人挤掉）。
  const floor = Math.min(humans, MAX_ONLINE_SEATS);
  const asked = typeof target === 'number' && Number.isFinite(target)
    ? Math.floor(target)
    : floor;
  const total = Math.min(MAX_ONLINE_SEATS, Math.max(MIN_ONLINE_SEATS, floor, asked));
  const ai = Math.max(0, total - floor);
  return { humans, total, ai, overflow, canField: !overflow };
}

/**
 * 房主点一下「加一台电脑 / 减一台电脑 / 补满 4 人」之后，新的目标总人数该是多少。
 * 返回 null＝这一下动不了（没有客人、真人数超上限、已经坐满、或者本来就没有电脑可减）。
 */
export function nextLobbyTarget(
  guestCount: number,
  target: number | null,
  action: LobbySeatAction,
): number | null {
  const plan = planLobbySeats(guestCount, target);
  if (!plan.canField) return null;
  if (action === 'fillAi') return plan.total < MAX_ONLINE_SEATS ? MAX_ONLINE_SEATS : null;
  if (action === 'addAi') return plan.total < MAX_ONLINE_SEATS ? plan.total + 1 : null;
  // removeAi：只有在真有电脑时才减，减完不少于真人数（也自然不少于 2）。
  if (plan.ai <= 0) return null;
  return Math.max(plan.humans, plan.total - 1);
}

/**
 * 把算好的席位表翻成 store 里那四个座位的 `seatModes`（开局那一刻写一次）：
 * 前 `humans` 席是真人（isAi=false），接着 `ai` 席是电脑（isAi=true，均衡档），其余空位保持人类（不使用）。
 * AI 永远排在真人之后——房主那台机器上的 `buildSeatMap` 按「非 AI 席」从前到后把真人绑进去，
 * 这个顺序保证了每位真人一定绑得到自己的席、电脑一席也不会抢真人的椅子。
 */
export function seatModesForPlan(plan: LobbySeatPlan): AiSeatMode[] {
  return Array.from({ length: MAX_ONLINE_SEATS }, (_, i) => ({
    isAi: i >= plan.humans && i < plan.total,
    tier: 'balanced' as const,
  }));
}
