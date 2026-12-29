/**
 * 2026-12-29 两端 2.9.41 复测（业主截图）回归证人。
 *
 * 现场故障：两人局里骰子把客机那一席排在前头，轮到客机征召时房主屏把客机席位的
 * 候选将领与已选名单整屏画了出来——卡片虽不让点，房主却因此直接得知客机本局能用的将领。
 * 根因＝房主自己还没轮到，手里没有本席快照，`GeneralDraft` 就照 store 当下那一席（＝客机的
 * 私有名单）画。这一刀补「自己还没轮到」那一段：只报进度，一张私有的牌也不上屏。
 * 本地热座（席位闸恒关）不受影响，另有用例钉住。
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Player } from '../store/gameStoreTypes';
import { useGameStore } from '../store/gameStore';
import GeneralDraft from './GeneralDraft';
import { OTHERS_DRAFT_HIDDEN_TEXT } from './draftWaiting';

afterEach(cleanup);

const card = (id: string, name: string, faction: '魏' | '蜀' | '群') => ({
  id, name, faction, type: '武将', hp: 4, meleeAtk: 2, rangedAtk: 1, skills: [],
});

const GUEST_MAIN = [card('g-m0', '客候选甲', '蜀'), card('g-m1', '客候选乙', '蜀'), card('g-m2', '客候选丙', '蜀')];
const GUEST_QUN = [card('g-q0', '客群候选甲', '群')];
const GUEST_SELECTED = [card('g-s0', '客已选甲', '蜀'), card('g-s1', '客已选乙', '蜀'), card('g-s2', '客已选丙', '蜀')];

const PLAYERS = [
  { id: 1, name: '玩家1', faction: '魏', seatOrder: 0, generalPool: [] },
  { id: 2, name: '玩家2', faction: '蜀', seatOrder: 1, generalPool: [] },
] as unknown as Player[];

const setState = (over: Record<string, unknown>) => {
  useGameStore.setState(over as Partial<ReturnType<typeof useGameStore.getState>>);
};

const seatBlockedAtGuest = () => {
  setState({
    phase: 'generalDraft', draftPlayerIndex: 1, players: PLAYERS,
    draftGenerals: GUEST_MAIN, draftQunGenerals: GUEST_QUN, selectedDraftGenerals: GUEST_SELECTED,
    selectDraftGeneral: vi.fn(), confirmDraft: vi.fn(),
  });
};

describe('房主屏：别人那一席先挑（自己还没轮到）⇒ 一张私有的牌也不上屏', () => {
  it('候选区、已选栏、势力拆分全部不画，只留进度与那句「不公开」', () => {
    seatBlockedAtGuest();
    render(<GeneralDraft seatLocked />);

    // 遮蔽那一屏在，那句话逐字在场。
    expect(screen.getByTestId('others-draft-hidden')).toBeTruthy();
    expect(screen.getByText(OTHERS_DRAFT_HIDDEN_TEXT)).toBeTruthy();

    // 客机席位的候选牌名与已选将名，一个都不许出现。
    const text = (document.body.textContent ?? '').replace(/\s+/g, '');
    for (const name of ['客候选甲', '客候选乙', '客候选丙', '客群候选甲', '客已选甲', '客已选乙', '客已选丙']) {
      expect(text).not.toContain(name);
    }
    // 势力拆分那两格说的是对方的名单构成 ⇒ 同样不画。
    expect(text).not.toContain('蜀:');
    expect(text).not.toContain('群:');

    // 进度照报（与全桌广播的征召进度表同一口径：第几席、名字、已选几名）。
    expect(text).toContain('玩家2');
    expect(text).toContain('已选3/10');
    expect(text).toContain('第2席');

    // 底部那颗钮仍是「这一席是别人的」那句老话，不冒充等待句，也不给确认句。
    expect(screen.getByRole('button', { name: '这一席是别人的，等他在自己电脑上选' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '正在等待其他玩家完成征召' })).toBeNull();
    expect(screen.queryByRole('button', { name: /确认征召/ })).toBeNull();
  });

  it('本地热座（席位闸恒关）同一局面照常画牌——遮蔽只对联机「别人在挑」生效', () => {
    seatBlockedAtGuest();
    render(<GeneralDraft />);

    expect(screen.queryByTestId('others-draft-hidden')).toBeNull();
    expect((document.body.textContent ?? '')).toContain('客候选甲');
    expect((document.body.textContent ?? '')).toContain('客已选甲');
  });
});
