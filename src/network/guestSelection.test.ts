/**
 * 选择旁路（K-21①，v2.9.43）单元证人。
 *
 * 钉两句话：
 *  1. 清单编号对消耗牌**失明**——换哪几张、什么顺序、部署放几张，都查得到同一条；
 *  2. 位置代入只发生在房主侧（`applyGuestSelection`），代不进去就退回，绝不静默按骨架消耗。
 */
import { describe, expect, it } from 'vitest';
import { createAction } from '../action/ActionTypes';
import type { EngineState } from '../core/GameState';
import { actionKeyHash, applyGuestSelection, selectionViewOf } from './netSeat';

const card = (id: string) => ({ id, name: `牌${id}`, type: '材料' });
const stateWithHand = (hand: unknown[]): EngineState =>
  ({
    version: 1,
    phase: 'playing',
    players: [{ id: 2, name: '客', hand, generalPool: [], fieldGenerals: [] }],
  }) as unknown as EngineState;

describe('编号失明：消耗牌换哪几张、怎么排序、部署放几张，清单编号都不变', () => {
  it('部署：换一张／调顺序／减一张 ⇒ 同一个哈希（旧版这三下全都查无此键＝静默无效）', () => {
    const base = { general: { id: 'g1', name: '甲', faction: '魏', hp: 3 }, slot: 2 };
    const a = createAction('DEPLOY_GENERAL', 2, { ...base, consumeCards: [card('c1'), card('c2')] });
    const b = createAction('DEPLOY_GENERAL', 2, { ...base, consumeCards: [card('c9'), card('c1')] });
    const c = createAction('DEPLOY_GENERAL', 2, { ...base, consumeCards: [card('c1')] });
    expect(actionKeyHash(b)).toBe(actionKeyHash(a));
    expect(actionKeyHash(c)).toBe(actionKeyHash(a));
  });

  it('补给与叠甲：换牌同键；张数不同也同键（张数客人自选，引擎侧自行截断）', () => {
    const a = createAction('SUPPLY', 2, { generalId: 'g1', consumeCards: [card('c1')] });
    const b = createAction('SUPPLY', 2, { generalId: 'g1', consumeCards: [card('c2'), card('c3')] });
    expect(actionKeyHash(b)).toBe(actionKeyHash(a));
    const x = createAction('EQUIP_ARMOR', 2, { generalId: 'g1', armorCards: [card('a1')] });
    const y = createAction('EQUIP_ARMOR', 2, { generalId: 'g1', armorCards: [card('a9'), card('a2')] });
    expect(actionKeyHash(y)).toBe(actionKeyHash(x));
  });

  it('攻击／前进：换消耗牌同键；「带不带消耗」仍参与编号（武将前进≠文将前进）', () => {
    const a = createAction('ATTACK', 2, { attackerId: 'g1', targetId: 'g2', ranged: false, consumeCard: card('c1') });
    const b = createAction('ATTACK', 2, { attackerId: 'g1', targetId: 'g2', ranged: false, consumeCard: card('c8') });
    expect(actionKeyHash(b)).toBe(actionKeyHash(a));
    const noCost = createAction('MOVE_GENERAL', 2, { generalId: 'g1', target: { zone: 'battle', slot: 0, areaOwnerId: null } });
    const withCost = createAction('MOVE_GENERAL', 2, { generalId: 'g1', target: { zone: 'battle', slot: 0, areaOwnerId: null }, consumeCard: card('c1') });
    expect(actionKeyHash(noCost)).not.toBe(actionKeyHash(withCost));
  });

  it('失明不扩散：几何没失明——换槽位／换目标编号照旧要变（旧点击照样失效）', () => {
    const a = createAction('DEPLOY_GENERAL', 2, { general: { id: 'g1', name: '甲', faction: '魏', hp: 3 }, slot: 0, consumeCards: [card('c1')] });
    const b = createAction('DEPLOY_GENERAL', 2, { general: { id: 'g1', name: '甲', faction: '魏', hp: 3 }, slot: 2, consumeCards: [card('c1')] });
    expect(actionKeyHash(b)).not.toBe(actionKeyHash(a));
  });

  it('selectionViewOf：无载荷动作给 null 摘要（与旧尺逐字同值）', () => {
    expect(selectionViewOf(createAction('END_TURN', 2))).toBeNull();
  });
});

describe('applyGuestSelection：位置代进房主自己那份骨架', () => {
  it('部署多张：按位置取**房主手牌**里的牌代入，骨架原值被整组替换', () => {
    const hand = [card('c0'), card('c1'), card('c2'), card('c3')];
    const skeleton = createAction('DEPLOY_GENERAL', 2, { general: { id: 'g1' }, slot: 2, consumeCards: [card('c0'), card('c1')] });
    const out = applyGuestSelection(skeleton, [3, 1], stateWithHand(hand));
    expect(out).not.toBeNull();
    expect((out!.payload as Record<string, unknown>).consumeCards).toEqual([card('c3'), card('c1')]);
    expect((out!.payload as Record<string, unknown>).slot).toBe(2);
  });

  it('单张消耗（攻击）取第一个位置；补给多张按位置顺序整组代入', () => {
    const hand = [card('c0'), card('c1'), card('c2')];
    const st = stateWithHand(hand);
    const atk = applyGuestSelection(
      createAction('ATTACK', 2, { attackerId: 'g1', targetId: 'g2', ranged: true, consumeCard: card('c0') }),
      [2],
      st,
    );
    expect((atk!.payload as Record<string, unknown>).consumeCard).toEqual(card('c2'));
    const sup = applyGuestSelection(
      createAction('SUPPLY', 2, { generalId: 'g1', consumeCards: [card('c0')] }),
      [1, 2],
      st,
    );
    expect((sup!.payload as Record<string, unknown>).consumeCards).toEqual([card('c1'), card('c2')]);
  });

  it('位置越界／空数组／不是数组 ⇒ null（调用方退回，绝不静默按骨架消耗客人没选的牌）', () => {
    const st = stateWithHand([card('c0')]);
    const skeleton = createAction('DEPLOY_GENERAL', 2, { general: { id: 'g1' }, slot: 0, consumeCards: [card('c0')] });
    expect(applyGuestSelection(skeleton, [5], st)).toBeNull();
    expect(applyGuestSelection(skeleton, [], st)).toBeNull();
    expect(applyGuestSelection(skeleton, 'x', st)).toBeNull();
    expect(applyGuestSelection(skeleton, [0, 1.5], st)).toBeNull();
  });

  it('没带 sel（undefined）⇒ 骨架原样；非消耗动作带了 sel 也不理', () => {
    const hand = [card('c0')];
    const skeleton = createAction('DEPLOY_GENERAL', 2, { general: { id: 'g1' }, slot: 0, consumeCards: [card('c0')] });
    expect(applyGuestSelection(skeleton, undefined, stateWithHand(hand))).toBe(skeleton);
    const end = createAction('END_TURN', 2);
    expect(applyGuestSelection(end, [0], stateWithHand(hand))).toBe(end);
  });
});
