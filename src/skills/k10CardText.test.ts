/**
 * K-10（2.9.34·用户裁「档 D」）的证人：《甲一 7 枚》里**今天真能落的五枚**——
 * 卡面话逐字照用户自己的表、效果一格不填、欠的那几段原文点名。
 *
 * 这里钉四件事，每一件都是"别人来改就会当场变红"的那一档：
 * ① **逐字**：`description` 与料（`evidence/甲裁之后_老卡施工清单.xlsx` 的「权威文本」列）
 *    一字不差——不许润色、不许剥前缀、不许向引擎现状对齐；
 * ② **零结算**：五枚今天一条 runtime 都没有，且**连 `effects` 这个键都不许有**
 *    （有人把解析器读出的那块 `DISCARD` 塞回来，就是"卡上写着弃牌换效果、引擎只吞牌"）；
 * ③ **标注可复算**：`pendingSegments` 必须等于真解析器今天退回的那几段原文
 *    （已落成徽章的那一段除外）——解析器多认/少认一段，这条先红；
 * ④ **半径**：全库只有这五枚带标注；关平·龙吟（用户 2026-10-05 明裁保持现状）与
 *    左慈·新生（档 D 挂回甲二）**一个字节都没动**。
 */
import { describe, it, expect } from 'vitest';
import { allGenerals, type Skill } from '../data/generals';
import { hasSettleableContent } from '../data/skillTable';
import { tagsOf } from '../domain/skillTags';
import { skillPendingSentence } from '../domain/skillPendingWording';
import { parseSkillText } from './skillTextParse';

interface K10Row {
  id: string;
  name: string;
  /** 料里那一句，逐字。 */
  text: string;
  /** 今天已经落地、不算欠账的那几段（解析器原话：徽章不写在效果句里）。 */
  landed: readonly string[];
}

const K10_WRITTEN: readonly K10Row[] = [
  {
    id: 'qun_015',
    name: '明策',
    text: '回合限一次，你可以弃置1张牌，让己方一名角色对一名其他角色造成一次无视距离的近战伤害，受到伤害的角色（若未被击杀）在本回合结束时恢复体力至上限。',
    landed: [],
  },
  {
    id: 'wu_012',
    name: '缔盟',
    text: '弃1张手牌，使一名其他玩家的角色直到己方回合前无法攻击己方角色',
    landed: [],
  },
  {
    id: 'wu_008',
    name: '结姻',
    text: '弃两张手牌，使你和一名其他角色各自回复1点体力',
    landed: [],
  },
  {
    id: 'shu_012',
    name: '看破',
    text: '你可以弃置2张手牌，使一名角色技能发动失效',
    landed: [],
  },
  {
    id: 'wei_018',
    name: '奇策',
    text: '限定技，弃3张手牌，对一名目标造成2点伤害',
    landed: ['限定技'],
  },
];

/** 本刀明确**不动**的两枚：[将号, 技能名, 为什么]。 */
const K10_HELD: ReadonlyArray<readonly [string, string, string]> = [
  ['shu_018', '龙吟', '用户 2026-10-05 明裁「暂不改、保持现状」'],
  ['qun_014', '新生', '档 D：解析器读出一条带时机的半句，落它＝会响但只响一半'],
];

const key = (id: string, name: string) => `${id}|${name}`;

function cellOf(id: string, name: string): Skill | undefined {
  const general = allGenerals.find(g => g.id === id);
  const hits = (general?.skills ?? []).filter(s => s.name === name);
  return hits.length === 1 ? hits[0] : undefined;
}

describe('K-10 · 档 D：五枚卡面话逐字落地 + 欠账点名（2.9.34）', () => {
  it('名单本身：五枚落字、两枚不动，键都在名册上且互不重叠', () => {
    expect(K10_WRITTEN).toHaveLength(5);
    expect(K10_HELD).toHaveLength(2);
    const writtenKeys = K10_WRITTEN.map(r => key(r.id, r.name));
    expect(new Set(writtenKeys).size).toBe(5);
    for (const r of K10_WRITTEN) expect(cellOf(r.id, r.name), `${r.name} 定位不到`).toBeDefined();
    for (const [id, name] of K10_HELD) expect(cellOf(id, name), `${name} 定位不到`).toBeDefined();
    expect(writtenKeys.filter(k => K10_HELD.some(([id, name]) => key(id, name) === k))).toEqual([]);
  });

  it('逐字：五枚 description 与料一字不差（含「回合限一次，你可以」与全部标点）', () => {
    const bad = K10_WRITTEN
      .filter(r => cellOf(r.id, r.name)?.description !== r.text)
      .map(r => key(r.id, r.name));
    expect(bad, '这些格的话与料不相等（被润色／剥前缀／向引擎现状对齐了）：' + bad.join(',')).toEqual([]);
  });

  it('零结算：五枚连 effects 这个键都没有＝今天不落半个效果（含解析器读出的那块弃牌）', () => {
    const withEffects = K10_WRITTEN
      .filter(r => 'effects' in (cellOf(r.id, r.name) ?? {}))
      .map(r => key(r.id, r.name));
    expect(withEffects, '这些格长出了 effects⇒本刀改到玩法了：' + withEffects.join(',')).toEqual([]);
    const settleable = K10_WRITTEN
      .filter(r => hasSettleableContent(cellOf(r.id, r.name)))
      .map(r => key(r.id, r.name));
    expect(settleable, '这些格进了技能表⇒玩家会以为它会响：' + settleable.join(',')).toEqual([]);
  });

  it('标注可复算：pendingSegments＝真解析器今天退回的那几段原文（徽章那一段除外）', () => {
    for (const r of K10_WRITTEN) {
      const skill = cellOf(r.id, r.name)!;
      const expected = parseSkillText(r.text).issues
        .map(issue => issue.raw)
        .filter(raw => !r.landed.includes(raw));
      expect(skill.pendingSegments, `${r.name} 的欠账与解析器读数分叉了`).toEqual(expected);
      expect(expected.length, `${r.name} 今天竟然一段都没退回⇒回来重审这一刀的档位`).toBeGreaterThan(0);
    }
  });

  it('标注逐字：每一段都是同一枚 description 的原文子串（不许改写／补全／拼接）', () => {
    for (const r of K10_WRITTEN) {
      const skill = cellOf(r.id, r.name)!;
      for (const segment of skill.pendingSegments ?? []) {
        expect(r.text.includes(segment), `${r.name} 的标注「${segment}」不是卡面话的原文子串`).toBe(true);
      }
    }
  });

  it('徽章那一档：奇策已挂「限定技」（解析器原话＝徽章不写在效果句里），其余四枚不带徽章', () => {
    expect(tagsOf(cellOf('wei_018', '奇策')!)).toEqual(['限定技']);
    for (const r of K10_WRITTEN.filter(x => x.id !== 'wei_018')) {
      expect(tagsOf(cellOf(r.id, r.name)!), `${r.name} 不该凭空长出徽章`).toEqual([]);
    }
  });

  it('今天的诚实前提被钉住：解析器读出的那 1 块是代价（DISCARD）且没有触发时机；引擎已立“支付代价”判据（纯 DISCARD 不再 NO_TRIGGER），5 张卡仍零 runtime（不填 effects），等触发时机补齐后再落主效果', () => {
    // 反向证人：把“为什么不落那块代价”的证据钉在测试里。
    // 一旦解析器开始给这块 DISCARD 补上触发时机（block.trigger 有值），且引擎把
    // 「支付代价（弃X使Y）」的主效果也落下来，这条就该重审“能不能把效果也一起落”。
    // 纯 DISCARD 代价已被编译器判据认可（不再 NO_TRIGGER），不再放进「还没写」的 notices；
    // 欠账点名由 pendingSegments 负责，不重复在这里。
    for (const r of K10_WRITTEN) {
      const draft = parseSkillText(r.text);
      expect(draft.effects.length, `${r.name} 今天一块都读不进了⇒口径变了`).toBe(1);
      const block = draft.effects[0];
      expect(block.runtime?.type, `${r.name} 读进的不再是弃牌代价了`).toBe('DISCARD');
      expect(block.trigger, `${r.name} 读进的这块忽然带上了触发时机⇒「弃X使Y」形态可能已建成`).toBeUndefined();
      expect(draft.notices.some(n => n.reason.includes('还没写'))).toBe(false);
    }
  });

  it('半径：全库只有这五枚带 pendingSegments（官方卡欠账，不往别处漂）', () => {
    const carriers = allGenerals
      .flatMap(g => (g.skills ?? []).map(s => ({ g, s })))
      .filter(({ s }) => (s.pendingSegments ?? []).length > 0)
      .map(({ g, s }) => key(g.id, String(s.name)))
      .sort();
    expect(carriers).toEqual(K10_WRITTEN.map(r => key(r.id, r.name)).sort());
  });

  it('不动的那两枚：关平·龙吟照旧会响、左慈·新生照旧只有名字', () => {
    const longyin = cellOf('shu_018', '龙吟')!;
    expect(longyin.description).toBe('战吼先声：成为攻击目标时，获得1点护甲。');
    expect(hasSettleableContent(longyin)).toBe(true);
    expect(longyin.pendingSegments).toBeUndefined();

    const xinsheng = cellOf('qun_014', '新生')!;
    expect(Object.keys(xinsheng)).toEqual(['name']);
    expect(xinsheng.pendingSegments).toBeUndefined();
  });

  it('卡面那一行只有一份话术：数得清几段、逐段摆原文', () => {
    expect(skillPendingSentence(['甲段', '乙段'])).toBe('另有 2 段引擎今天还做不到：甲段；乙段');
    expect(skillPendingSentence(['只一段'])).toBe('另有 1 段引擎今天还做不到：只一段');
  });
});