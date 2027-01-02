/**
 * 联机「电脑补位」规则（src/domain/lobbySeats.ts）的证人：
 * 上限、真人优先、电脑让位/补回、不可重复添加、无客人时不补电脑。
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_ONLINE_SEATS,
  nextLobbyTarget,
  planLobbySeats,
  seatModesForPlan,
} from './lobbySeats';

describe('联机席位与电脑补位：数字怎么算', () => {
  it('一个客人都没有：不补电脑、不给联机开局（1 人局不成立）', () => {
    const plan = planLobbySeats(0, null);
    expect(plan).toEqual({ humans: 1, total: 1, ai: 0, overflow: false, canField: false });
    // 就算目标写着 4，没客人也不补电脑。
    expect(planLobbySeats(0, 4)).toEqual({ humans: 1, total: 1, ai: 0, overflow: false, canField: false });
    expect(nextLobbyTarget(0, null, 'addAi')).toBeNull();
  });

  it('房主 + 1 位客人、没定目标：两位真人，零台电脑', () => {
    const plan = planLobbySeats(1, null);
    expect(plan).toEqual({ humans: 2, total: 2, ai: 0, overflow: false, canField: true });
  });

  it('房主 + 1 位客人、目标 3 人：一台电脑补在最后；目标 4 人：两台电脑', () => {
    expect(planLobbySeats(1, 3)).toMatchObject({ humans: 2, total: 3, ai: 1, canField: true });
    expect(planLobbySeats(1, 4)).toMatchObject({ humans: 2, total: 4, ai: 2, canField: true });
  });

  it('目标写得再大也封顶在 4 席：不会人数超上限', () => {
    expect(planLobbySeats(1, 99)).toMatchObject({ humans: 2, total: MAX_ONLINE_SEATS, ai: 2 });
    expect(planLobbySeats(2, 4)).toMatchObject({ humans: 3, total: 4, ai: 1 });
  });

  it('真人优先：2 位客人进来（3 位真人）⇒ 原先 4 人局里两台电脑只留一台；3 位客人 ⇒ 电脑全让位', () => {
    expect(planLobbySeats(2, 4)).toMatchObject({ humans: 3, total: 4, ai: 1 });
    expect(planLobbySeats(3, 4)).toMatchObject({ humans: 4, total: 4, ai: 0 });
  });

  it('目标定得比真人数还少（后来的客人把目标追平/反超）：真人不被挤掉，总人数按真人数算', () => {
    expect(planLobbySeats(2, 2)).toMatchObject({ humans: 3, total: 3, ai: 0, canField: true });
    // 目标 2 人、4 位客人（5 位真人）：超出 4 席上限，不能开局。
    expect(planLobbySeats(4, 2)).toMatchObject({ humans: 5, overflow: true, canField: false });
  });

  it('客人离开（真人变少）：目标不动，电脑自动补回空位', () => {
    // 4 位真人（3 客）时 4 人局；走掉两位客人（剩 1 客）⇒ 又回到 2 真人 + 2 电脑（目标仍是 4）。
    expect(planLobbySeats(1, 4)).toMatchObject({ humans: 2, total: 4, ai: 2 });
  });
});

describe('房主点加/减/补满：得到的新目标，以及动不了的时候', () => {
  it('加一台电脑：2 人 → 3 人 → 4 人；坐满 4 人再点返回 null（不会重复加、不会超上限）', () => {
    const t1 = nextLobbyTarget(1, null, 'addAi');
    expect(t1).toBe(3);
    const t2 = nextLobbyTarget(1, t1, 'addAi');
    expect(t2).toBe(4);
    expect(nextLobbyTarget(1, t2, 'addAi')).toBeNull();
  });

  it('减一台电脑：4 人 → 3 人 → 2 人；没有电脑时返回 null', () => {
    expect(nextLobbyTarget(1, 4, 'removeAi')).toBe(3);
    expect(nextLobbyTarget(1, 3, 'removeAi')).toBe(2);
    expect(nextLobbyTarget(1, 2, 'removeAi')).toBeNull();
    expect(nextLobbyTarget(1, null, 'removeAi')).toBeNull();
  });

  it('减电脑不会把真人挤掉：3 位真人（2 客）+ 1 台电脑，减一次 ⇒ 只剩 3 位真人', () => {
    expect(nextLobbyTarget(2, 4, 'removeAi')).toBe(3);
    expect(planLobbySeats(2, 3)).toMatchObject({ humans: 3, total: 3, ai: 0 });
  });

  it('补满 4 人：一步到 4；已经 4 人时返回 null', () => {
    expect(nextLobbyTarget(1, null, 'fillAi')).toBe(4);
    expect(nextLobbyTarget(1, 4, 'fillAi')).toBeNull();
    expect(nextLobbyTarget(2, null, 'fillAi')).toBe(4);
  });

  it('一个客人都没有时三种操作都动不了', () => {
    expect(nextLobbyTarget(0, null, 'addAi')).toBeNull();
    expect(nextLobbyTarget(0, null, 'fillAi')).toBeNull();
  });

  it('真人数超 4 席上限时三种操作都动不了', () => {
    expect(nextLobbyTarget(4, 4, 'addAi')).toBeNull();
    expect(nextLobbyTarget(4, 4, 'removeAi')).toBeNull();
  });
});

describe('席位模式：电脑永远排在真人后面（保证每位真人绑得到自己的席）', () => {
  it('2 位真人 + 2 台电脑 ⇒ 前两席人类、后两席 AI', () => {
    expect(seatModesForPlan(planLobbySeats(1, 4)).map(m => m.isAi)).toEqual([false, false, true, true]);
  });

  it('2 位真人、不要电脑 ⇒ 全是人类（但开局人数只有 2）', () => {
    expect(seatModesForPlan(planLobbySeats(1, null)).map(m => m.isAi)).toEqual([false, false, false, false]);
  });

  it('4 位真人 ⇒ 全是人类，没有 AI 席', () => {
    expect(seatModesForPlan(planLobbySeats(3, 4)).map(m => m.isAi)).toEqual([false, false, false, false]);
  });

  it('电脑档位固定为均衡', () => {
    expect(seatModesForPlan(planLobbySeats(1, 3)).every(m => m.tier === 'balanced')).toBe(true);
  });
});
