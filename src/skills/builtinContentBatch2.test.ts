/**
 * 2.4.2 batch two — built-in tier-1 skills (Wu+Jin).
 *
 * 2026-12-11 晋势力对齐三国杀 OL：原挂在这批晋将身上的 tier-1 技能
 * （司敌/帷幄/慧眼/颂威/清德/垦荒/奋威/临阵/同命/戮杀/并吞/封赏/死节）
 * 经核对为挂错人或官方查无，已清除并换成 OL 官方技能名（空壳）。
 * 本文件随之收敛：只保留仍然成立的技能编译验证——吴将六枚、晋邓艾屯田、
 * 晋杜预破竹，以及跨批次仍入局的定义；被删技能的专测与期望 id 一并移除。
 */
import { describe, it, expect } from 'vitest';
import { allGenerals, type General } from '../data/generals';
import { compileGeneralSkills, type SkillSkip } from './skillCompiler';
import { listTurnEndSkillCandidates } from './turnEndSkills';
import { createInitialEngineState, type EngineState } from '../core/GameState';

/** 仍然带真效果、留在编译入局的 batch-two 技能（吴将 + 晋邓艾屯田 + 晋杜预破竹）。 */
const BATCH2: Array<{ owner: string; name: string }> = [
  { owner: 'wu_004', name: '苦肉' },
  { owner: 'wu_005', name: '英姿' },
  { owner: 'wu_016', name: '激昂' },
  { owner: 'wu_018', name: '追忆' },
  { owner: 'wu_020', name: '奋迅' },
  { owner: 'wu_021', name: '补益' },
  { owner: 'jin_007', name: '屯田' },
  { owner: 'jin_009', name: '破竹' },
];

/** Expected compile ids for the whole library after all batches landed. */
const ALL_IDS = [
  // batch one (v2.4.1)
  'wei_001:奸雄:e1', 'wei_003:刚烈:e1', 'wei_015:屯田:e1',
  'shu_009:狂骨:e1', 'shu_018:龙吟:e1', 'shu_019:伏枥:e1',
  'shu_021:烈刃:e1', 'qun_004:肉林:e1', 'qun_010:猛进:e1',
  // batch two (v2.4.2) — 苦肉 carries e1 (self-damage) + e2 (draw);
  // 晋邓艾's 屯田 coexists with 魏邓艾's (batch one) by ownerKey
  'wu_004:苦肉:e1', 'wu_004:苦肉:e2',
  ...BATCH2.filter(b => !(b.owner === 'wu_004' && b.name === '苦肉'))
    .map(b => `${b.owner}:${b.name}:e1`),
  // batch three (v2.5.0) — the first DISCARD-primitive skills
  'wei_002:反馈:e1', 'qun_012:断肠:e1',
  // batch four (v2.6.0) — EQUIP_STRIP-primitive skills
  'wei_012:强袭:e1', 'qun_004:崩坏:e1',
  // batch five (v2.6.2) — onCardLost-filtered skills
  'wu_007:连营:e1', 'wu_008:枭姬:e1',
  // v2.9.6 内容刀：武圣（蜀关羽/魏关羽各一张卡）＋单骑（改上限→获得技能）
  'shu_002:武圣:e1', 'wei_022:武圣:e1', 'wei_022:单骑:chain',
];

function compileAllGenerals() {
  const definitions: Array<ReturnType<typeof compileGeneralSkills>['definitions'][number] & { owner: string }> = [];
  const skipped: Array<SkillSkip & { owner: string }> = [];
  for (const g of allGenerals) {
    const result = compileGeneralSkills(g);
    definitions.push(...result.definitions.map(d => ({ ...d, owner: g.id })));
    skipped.push(...result.skipped.map(s => ({ ...s, owner: g.id })));
  }
  return { definitions, skipped };
}

describe('2.4.2 批量二 · 编译形态（§G 施工图逐字核对）', () => {
  const { definitions, skipped } = compileAllGenerals();

  it('编译入局：全库共 27 条 runtime 定义（晋势力对齐 OL 后由 43 收敛）', () => {
    expect(definitions).toHaveLength(27);
    expect(definitions.map(d => d.id).sort()).toEqual([...ALL_IDS].sort());
    // 630＝598（上一刀：128＋472−2）＋32（2026-12-11 晋势力对齐 OL 后新补的官方
    // 空壳技能名，只带卡面文字、没有结算载荷⇒一枚不响、全部记成诚实跳过）。
    // 被清的 16 枚晋将技能原本是 definitions（真效果），清掉后不再入局、也不计跳过。
    expect(skipped).toHaveLength(630);
    expect(skipped.every(s => s.reason === 'NO_RUNTIME_PAYLOAD')).toBe(true);
  });

  it('装配哨兵：仍在局的 batch2 技能全部零 NO_RUNTIME_PAYLOAD', () => {
    const batchKeys = new Set(BATCH2.map(b => `${b.owner}|${b.name}`));
    expect(skipped.filter(s => batchKeys.has(`${s.owner}|${s.skillName}`))).toEqual([]);
  });

  it('每条都有面向玩家的中文描述（询问窗/简报可读）', () => {
    for (const d of definitions) {
      expect(d.description.length).toBeGreaterThan(0);
    }
  });

  it('载荷逐字对表：触发/子滤/效果与 §G 拟载一致', () => {
    const byId = new Map(definitions.map(d => [d.id, d]));
    // 哨兵①数据面：苦肉双效果各自成义
    expect(byId.get('wu_004:苦肉:e1')).toMatchObject({
      trigger: 'onTurnStart', turnSubType: 'selfTurn', effectId: 'e1',
      effects: [{ type: 'DAMAGE', value: 1, target: 'SELF' }],
    });
    expect(byId.get('wu_004:苦肉:e2')).toMatchObject({
      trigger: 'onTurnStart', turnSubType: 'selfTurn', effectId: 'e2',
      effects: [{ type: 'DRAW_CARD', value: 2, target: 'SELF' }],
    });
    expect(byId.get('wu_005:英姿:e1')).toMatchObject({
      trigger: 'onTurnEnd', turnSubType: 'selfTurn',
      effects: [{ type: 'DRAW_CARD', value: 2, target: 'SELF' }],
    });
    expect(byId.get('wu_016:激昂:e1')).toMatchObject({
      trigger: 'onBecomingTarget',
      effects: [{ type: 'DRAW_CARD', value: 1, target: 'SELF' }],
    });
    expect(byId.get('wu_018:追忆:e1')).toMatchObject({
      trigger: 'onDeath',
      effects: [{ type: 'DRAW_CARD', value: 1, target: 'SELF' }],
    });
    expect(byId.get('wu_020:奋迅:e1')).toMatchObject({
      trigger: 'onTurnStart', turnSubType: 'selfTurn',
      effects: [{ type: 'GAIN_ARMOR', value: 1, target: 'SELF' }],
    });
    expect(byId.get('wu_021:补益:e1')).toMatchObject({
      trigger: 'onDamageTaken', damageTypeFilter: 'attack',
      effects: [{ type: 'HEAL', value: 1, target: 'SELF' }],
    });
    // 跨势力重名"屯田"以独立定义并存
    expect(byId.get('jin_007:屯田:e1')).toMatchObject({
      trigger: 'onTurnEnd', turnSubType: 'selfTurn',
      effects: [{ type: 'DRAW_CARD', value: 2, target: 'SELF' }],
    });
    expect(byId.get('jin_009:破竹:e1')).toMatchObject({
      trigger: 'onKill',
      effects: [{ type: 'DRAW_CARD', value: 2, target: 'SELF' }],
    });
    // v2.6.2 批量五：onCardLost 谓词滤条
    expect(byId.get('wu_007:连营:e1')).toMatchObject({
      trigger: 'onCardLost', cardFilter: 'lastHand',
      effects: [{ type: 'DRAW_CARD', value: 1, target: 'SELF' }],
    });
    expect(byId.get('wu_008:枭姬:e1')).toMatchObject({
      trigger: 'onCardLost', cardFilter: 'equipment',
      effects: [{ type: 'DRAW_CARD', value: 2, target: 'SELF' }],
    });
  });

  it('同名"屯田"双实例（魏邓艾/晋邓艾）在同一个将集合里 id 无碰撞', () => {
    const ids = new Set<string>();
    for (const g of allGenerals) {
      for (const d of compileGeneralSkills(g).definitions) {
        expect(ids.has(d.id)).toBe(false);
        ids.add(d.id);
      }
    }
    expect(ids.size).toBe(27); // 全库定义数（无碰撞）
  });
});

describe('2.4.2 决策型批量二 · 询问窗候选直达 (真实模板)', () => {
  function stateWithField(playerId: number, generals: General[]): EngineState {
    const state = createInitialEngineState();
    state.players = [
      {
        id: playerId, name: 'P' + playerId,
        fieldGenerals: generals.map(g => ({ general: g, ownerId: playerId })),
      },
      { id: playerId === 1 ? 2 : 1, name: 'P-other', fieldGenerals: [] },
    ] as EngineState['players'];
    state.currentPlayerId = playerId;
    return state;
  }

  it('周瑜/晋邓艾同场时，回合结束询问窗各得真实候选（英姿抽2/屯田抽2）', () => {
    const clone = (srcId: string, newId: string): General => {
      const copy = JSON.parse(JSON.stringify(allGenerals.find(g => g.id === srcId)!)) as General;
      copy.id = newId;
      return copy;
    };
    const candidates = listTurnEndSkillCandidates(
      stateWithField(1, [
        clone('wu_005', 'g_zhou'), clone('jin_007', 'g_deng2'),
      ]), 1,
    );
    expect(candidates).toHaveLength(2);
    const bySkill = new Map(candidates.map(c => [c.definition.name, c]));
    expect(bySkill.get('英姿')?.definition).toMatchObject({
      id: 'g_zhou:英姿:e1', effects: [{ type: 'DRAW_CARD', value: 2, target: 'SELF' }],
    });
    expect(bySkill.get('屯田')?.definition).toMatchObject({
      id: 'g_deng2:屯田:e1', effects: [{ type: 'DRAW_CARD', value: 2, target: 'SELF' }],
    });
  });
});
