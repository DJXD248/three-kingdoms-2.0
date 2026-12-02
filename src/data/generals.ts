// 三国杀界限突破·标准包武将 + 晋势力武将
// 将领体力上限3点及以下为文将，4点及以上为武将
// 武将默认近战攻击力2远程攻击力1，文将默认近战攻击力1远程攻击力2
// 多势力或可转换势力的将领均视为群势力
import { createGeneral } from './createGeneral';
import { SHEET_GENERALS } from './generalsConverted';

export type Faction = '魏' | '蜀' | '吴' | '群' | '晋';

/**
 * v2.8.5 content provenance (§H1/§H2): who authored a general.
 * Frozen at creation — resolve ONLY via sourceOf() in domain/generalProvenance.ts
 * (ledger cards carry no field; absence means 'official').
 */
export type GeneralSource = 'official' | 'DIY';

export const sourceLabels: Record<GeneralSource, string> = {
  official: '官方',
  DIY: '玩家自制',
};

export type SkillTag = '锁定技' | '限定技' | '登场技' | '遗计技' | '觉醒技';

export const allSkillTags: SkillTag[] = ['锁定技', '限定技', '登场技', '遗计技', '觉醒技'];

/**
 * 一枚技能可以同时挂几枚徽章（用户 2026-09-30 更正：闭月＝锁定技＋遗计技）。
 * 徽章语义（同一轮更正，逐字口径）：
 *  - 锁定技＝这枚技能**不能被无效、不能被改变**（不是"到点自动响"）；
 *  - 限定技＝一局之内的次数额度；登场技／遗计技＝上场响／被击杀时响；
 *  - 觉醒技＝达成条件的那一刻停下来问您一次（点头才结算），与限定技共用「一局一次」
 *    那本账（2.9.3 刀B 起结算侧真读它：编译器的 `awakening` 位→响应链问答队列）。
 * `forced`（强制发动）＝满足触发条件与代价后**直接响／直接适用效果**，不用玩家点头。
 * 徽章与 `forced`、与"数值变化／持续生效"三者**互不相关**，可任意组合。
 * 读取一律走 domain/skillTags.ts 的 tagsOf()，别处不要自己拼两个字段。
 */

export const skillTagColors: Record<SkillTag, string> = {
  '锁定技': '#ef4444',
  '限定技': '#f59e0b',
  '登场技': '#22c55e',
  '遗计技': '#8b5cf6',
  '觉醒技': '#ec4899',
};

// ── 技能触发时机系统 ──

export type SkillTriggerType =
  | 'onDeploy'           // 将领登场时
  | 'onOtherDeploy'      // 其他将领登场时
  | 'onTurnStart'        // 回合开始时
  | 'onTurnEnd'          // 回合结束时
  | 'onBecomingTarget'   // 成为目标时（v2.8.21 起：攻击／技能两档由 targetSubType 定）
  | 'onDamageTaken'      // 受到伤害后
  | 'onTargetConfirmed'  // 确定攻击目标时（攻击方视角）
  | 'onDamageDealt'      // 造成伤害后
  | 'onKill'             // 击杀将领时
  | 'onDeath'            // 自身被击杀时
  | 'onCardLost'         // 失去手牌时（v2.5.3：事件源首批=GIVE 发放派生）
  | 'onCardGained'       // 获得手牌时（v2.5.3：事件源首批=GIVE 发放派生）
  | 'modifyAttack'       // 攻击结算前修改伤害值
  | 'modifyDefense'      // 受击结算前修改受到的伤害值
  | 'onBaseTargetedAtk'  // 营地成为攻击目标时
  | 'onBaseTargetedSkill'// 营地成为技能目标时
  | 'onBaseDamaged'      // 营地受到伤害时
  | 'onOtherSkillActivated' // 其他将领技能发动时
  | 'activeSelf'         // 己方回合任意发动
  | 'activeOther'        // 其他玩家回合任意发动
  | 'passive'            // 在场即生效（不用发动，人在就算）
  | 'untilExpire';       // 直到X前生效

// 各触发时机的细分子选项
export type DeploySubType = 'selfDeploy' | 'allyDeploy' | 'enemyDeploy';
export type TurnSubType = 'selfTurn' | 'otherTurn';
export type DamageSubType = 'attackDamage' | 'skillDamage' | 'allDamage';
export type KillSubType = 'killAlly' | 'killEnemy';
/** v2.6.2 onCardLost/onCardGained 细分（事件源扩面刀）：把"失去牌"的
 *  位置（手牌/装备）与时点（是否最后一张手牌）谓词化——连营/枭姬的
 *  原文语义钥匙。anyLost/anyGained 为宽松默认（与扩面前行为一致）。 */
export type CardSubType = 'anyLost' | 'equipmentLost' | 'lastHandLost' | 'handLost' | 'anyGained';
/** v2.8.21 监听扩面刀·第一维「这事是谁引起的」：`onBecomingTarget` 原来只有一
 *  个写死的名字（成为**攻击**目标时），决斗那类"被技能点为目标"因此无法表达。
 *  用户口径（§H9 第九轮⑦）＝既有技能按**描述**定档，描述只有三种写法；缺省
 *  （旧写法/没选）＝`attackTarget`，与官方四条＋DIY 夹具那一条的描述逐字一致
 *  ⇒ 不扩响，两个锚池结构上不动。 */
export type TargetSubType = 'attackTarget' | 'skillTarget' | 'anyTarget';
/** v2.8.21 监听扩面刀·第二维「我听谁」：§H9 第七轮② 的"己方"＝**同一个玩家
 *  席位**（用户原话更正，不是同势力），"场上"＝第三方座位也算。
 *  缺省（undefined）＝`self`＝监听只认发生在自己身上的事，即扩面前的逐字行为。
 *  注意：手牌与回合这两类事件天生挂在**玩家**身上（将领不持牌），所以
 *  `onCardLost`／`onCardGained`／`onTurnStart` 三档里 `self` 与 `allySeat`
 *  是同一个意思，只有 `field` 真的扩面。
 * v2.9.13（按需池第一刀·甲档）补两档，用户口径逐字照抄（2026-10-18）：
 * 「其他角色＝自身以外」「敌方角色＝己方玩家外的所有玩家的角色」。这两档按
 * **席位＋将领实例两维联合**判（唯一实现＝`skills/skillEventMatch.ts`）：
 * `others`＝除"我这一员"以外（同席位别的将也算），`enemySeat`＝别的席位。
 * 档位措辞刻意只说「自身／席位」，不说「角色」：手牌、回合那三型的事件记在玩家
 * 身上（用户同日更正术语＝本作没有「角色摸牌」，摸上来的是玩家的手牌），把
 * "角色"写进那一格的生成句里＝界面替引擎说一句它不成立的话。 */
export type ListenerScope = 'self' | 'allySeat' | 'others' | 'enemySeat' | 'field';
export type ExpireCondition =
  | 'untilSelfTurnStart' | 'untilSelfTurnEnd'
  | 'untilOtherTurnStart' | 'untilOtherTurnEnd'
  | 'untilDeath' | 'untilLeaveField';

export interface SkillTriggerConfig {
  type: SkillTriggerType;
  deploySubType?: DeploySubType;         // onOtherDeploy 细分
  turnSubType?: TurnSubType;             // onTurnStart/onTurnEnd 细分
  damageSubType?: DamageSubType;         // onDamageTaken/onDamageDealt/onBaseDamaged 细分
  killSubType?: KillSubType;             // onKill 细分
  cardSubType?: CardSubType;             // onCardLost/onCardGained 细分（v2.6.2）
  targetSubType?: TargetSubType;         // onBecomingTarget 来源细分（v2.8.21，缺省＝攻击）
  listenerScope?: ListenerScope;         // 「我听谁」（v2.8.21，缺省＝只听自己＝扩面前行为）
  expireCondition?: ExpireCondition;     // untilExpire 细分
}

// 触发时机的中文名称映射
export const triggerTypeLabels: Record<SkillTriggerType, string> = {
  onDeploy: '将领登场时',
  onOtherDeploy: '其他将领登场时',
  onTurnStart: '回合开始时',
  onTurnEnd: '回合结束时',
  onBecomingTarget: '成为目标时',
  onDamageTaken: '受到伤害后',
  onTargetConfirmed: '确定攻击目标时',
  onDamageDealt: '造成伤害后',
  onKill: '击杀将领时',
  onDeath: '自身被击杀时',
  onCardLost: '失去手牌时',
  onCardGained: '获得手牌时',
  modifyAttack: '攻击结算前修改伤害值',
  modifyDefense: '受击结算前修改受到的伤害值',
  onBaseTargetedAtk: '营地成为攻击目标时',
  onBaseTargetedSkill: '营地成为技能目标时',
  onBaseDamaged: '营地受到伤害时',
  onOtherSkillActivated: '其他将领技能发动时',
  activeSelf: '己方回合任意发动',
  activeOther: '其他玩家回合任意发动',
  // v2.8 刀4（#25）改名：旧名「全局生效（在场时持续）」容易被读成"影响全场所有人"，
  // 而它管的恰恰只有站在场上的这一员将。旧写法在读入侧仍认（`LEGACY_TRIGGER_CELL_ALIASES`），
  // 写出侧只出现新名——与「成为攻击目标时」→「成为目标时」同一族规矩。
  passive: '在场即生效（不用发动，人在就算）',
  untilExpire: '直到X前生效',
};

export const allTriggerTypes: SkillTriggerType[] = Object.keys(triggerTypeLabels) as SkillTriggerType[];

// 子选项标签
export const deploySubLabels: Record<DeploySubType, string> = {
  selfDeploy: '自身登场', allyDeploy: '己方其他将领登场', enemyDeploy: '其他玩家将领登场',
};
export const turnSubLabels: Record<TurnSubType, string> = {
  selfTurn: '己方回合', otherTurn: '其他玩家回合',
};
export const damageSubLabels: Record<DamageSubType, string> = {
  attackDamage: '攻击伤害', skillDamage: '技能伤害', allDamage: '所有伤害类型',
};
export const killSubLabels: Record<KillSubType, string> = {
  killAlly: '击杀己方将领', killEnemy: '击杀其他玩家将领',
};
export const cardSubLabels: Record<CardSubType, string> = {
  anyLost: '失去任意牌', equipmentLost: '失去军备牌', lastHandLost: '失去最后一张手牌',
  handLost: '失去手牌', anyGained: '获得任意牌',
};
export const targetSubLabels: Record<TargetSubType, string> = {
  attackTarget: '成为攻击目标', skillTarget: '成为技能目标', anyTarget: '成为目标（两种都算）',
};
export const listenerScopeLabels: Record<ListenerScope, string> = {
  self: '只听自己', allySeat: '听己方（同一席位）', others: '听除自身以外',
  enemySeat: '听敌方（其他席位）', field: '听场上（所有玩家）',
};
/**
 * v2.9.13（按需池第一刀·甲档）：同一批档位的**第二种写法**＝用户在卡面描述里
 * 会写的那个定语（他的原话：「其他角色＝自身以外、己方角色＝包括自身的己方玩家
 * 的角色、敌方角色＝己方玩家外的所有玩家的角色」）。
 * 它只服务两处：①「登场时」这一格的反解（`skillTextParse` 拿 `deployTimingWithIntent`
 * 现拼用户那种写法，全仓不许有人手抄拼好的整串），②编辑器里那句"你的说法对应哪一档"的提示。
 * 与上面那张下拉/Excel 用词表**同键同序**（都是 `Record<ListenerScope, string>`，
 * 少一档 TS 就报错），所以"一处词两份写法"这一条仍然是闭合的：新增档位只需
 * 在这两张表各加一行，别处一律现取。
 */
export const listenerScopeIntentWords: Record<ListenerScope, string> = {
  self: '自身', allySeat: '己方角色', others: '其他角色', enemySeat: '敌方角色',
  field: '场上所有角色',
};

/** 「将领登场时」把主语换成用户写的那个定语（唯一拼法，反解与提示同读它）。 */
export function deployTimingWithIntent(scope: ListenerScope): string {
  return triggerTypeLabels.onDeploy.replace(/^将领/, listenerScopeIntentWords[scope]);
}
export const expireLabels: Record<ExpireCondition, string> = {
  untilSelfTurnStart: '到下个己方回合开始前', untilSelfTurnEnd: '到下个己方回合结束前',
  untilOtherTurnStart: '到下个其他玩家回合开始前', untilOtherTurnEnd: '到下个其他玩家回合结束前',
  untilDeath: '直到将领被击杀前', untilLeaveField: '直到将领离开场上前',
};

// 哪些触发类型需要哪些细分选项
export function getTriggerSubOptions(type: SkillTriggerType): 'deploy' | 'turn' | 'damage' | 'target' | 'kill' | 'card' | 'expire' | null {
  switch (type) {
    case 'onOtherDeploy': return 'deploy';
    case 'onTurnStart': case 'onTurnEnd': return 'turn';
    case 'onDamageTaken': case 'onDamageDealt': case 'onBaseDamaged': return 'damage';
    case 'onBecomingTarget': return 'target';
    case 'onKill': return 'kill';
    case 'onCardLost': case 'onCardGained': return 'card';
    case 'untilExpire': return 'expire';
    default: return null;
  }
}

/**
 * v2.8.21「我听谁」适用面（§H9 第七轮②/③：受击、受伤、失去/获得牌、登场、
 * 回合开始这些都是"发生在某个人身上的事"，所以监听者可以听自己／听同席位／听全场）。
 * 刻意不放进 `getTriggerSubOptions`：那一函数一型只发一档，而这一维与
 * `damageSubType` 之类**并存**（「受到伤害后」既可以挑"哪种伤害"也可以挑"听谁"），
 * 所以它是第二条轴、由录入面与 Excel 各占一列／一格独立往返。
 * `onOtherDeploy` 不在此列：它的细分本来就是"己方他人登场／他人登场"，
 * 再叠一维会互相矛盾；`onTurnEnd` 根本没有自动发动路径（2.3.1 单路径纪律）。
 * v2.9.13（按需池甲档）扩到五档（补 others／enemySeat）；v2.9.19 营地两格刀把
 * 「营地成为攻击目标时」／「营地成为技能目标时」也接进同一根轴（用户裁决原文＝
 * 「选B跟「我听谁」那五档做成同一根轴」）——"打的是哪家营地"从此**没有第二套定语**，
 * 判据折法写在 `skills/skillEventMatch.ts`（营地不挂在将领身上，故那五档在这一身
 * 与手牌／回合那一族同样会折叠）。
 * `onBaseDamaged` 仍**不认**这一栏：它的名号里已经写死了"这一席的营地"（自家那一格
 * 掉血），再叠一维等于让界面说一句引擎不听的话。
 */
export function supportsListenerScope(type: SkillTriggerType): boolean {
  switch (type) {
    case 'onDeploy': case 'onTurnStart': case 'onBecomingTarget':
    case 'onDamageTaken': case 'onDamageDealt': case 'onKill': case 'onDeath':
    case 'onCardLost': case 'onCardGained':
    case 'onBaseTargetedAtk': case 'onBaseTargetedSkill':
    case 'onTargetConfirmed':
      return true;
    default: return false;
  }
}

/** 技能内的单个效果 */
/**
 * 发动门槛（条件谓词）——v2.8.3 起是**数据层词汇**（编辑器与 Excel 都能录入），
 * 编译模型层 re-export 同一份（skills/dataTypes.ts），求值单点在
 * skills/skillConditions.ts。条件不是事件也不是状态：它只回答"这一刻该不该响"，
 * 产零事件、写零状态、不吃随机。
 */
export type SkillConditionMetric =
  /** 主体座的手牌张数（本作只有玩家持有手牌，将领不持牌） */
  | 'HAND_COUNT'
  /** 主体在场将领的当前血量 */
  | 'GENERAL_HP'
  /** 主体在场将领的护甲点数 */
  | 'ARMOR_POINTS'
  /** 主体座在场将领数 */
  | 'FIELD_GENERAL_COUNT'
  /** 全局牌堆剩余张数（无主体） */
  | 'DECK_COUNT'
  /** 触发事件已记录的数值 data.value ?? data.count（无主体） */
  | 'EVENT_VALUE'
  /**
   * 2.9.3 刀C「单骑」的第一格：这一声击杀是**近战**打死的吗（1＝是，0＝否；无主体）。
   * 读的是击杀那一声里当场记下的近战/远程（`core/attackBlow.ts` 落笔），绝不事后推断。
   * **缺这一格＝读不出＝失败即闭**：技能伤害那一刀（含决斗，`chainedConsequences` 派生的
   * 那条 DEATH）压根没有近战/远程这个属性，体力归零之死同理⇒「近战击杀」在它们身上
   * 结构上永远不成立，不靠任何一处再判断一次"这算不算近战"。
   */
  | 'KILL_BY_MELEE'
  /**
   * 2.9.3 刀C「单骑」的第二格：倒下那一员将**那一刻**踩在哪片区域（1＝战场，0＝营地或
   * 前线；无主体）。同样只读当场记下的，不读事后状态——死者此刻已经离场，事后再也问不到。
   */
  | 'VICTIM_IN_BATTLE_AREA'
  /**
   * 2.9.3 刀C「单骑」的第三格：技能拥有者**自己那片区域＋战场**这两片里，同席位还站着
   * 几员**别的**将（不含本体；无主体）。原文那句「没有其他己方角色」＝这一格 =0。
   * 数的是**此刻**的在场状态⇒死者已经离场、不占位置；"己方"按席位口径
   * （§H9 第七轮②），不是按势力。
   */
  | 'ALLY_NEAR_OR_BATTLE_COUNT';

export type SkillConditionOperator = 'LT' | 'LTE' | 'EQ' | 'GTE' | 'GT';

/** 主体轴：SELF=技能拥有者（缺省）；TARGET/ATTACKER 从触发事件解析，解析不出=失败即闭。 */
export type SkillConditionSubject = 'SELF' | 'TARGET' | 'ATTACKER';

export interface SkillCondition {
  metric: SkillConditionMetric;
  /** 缺省 SELF；DECK_COUNT/EVENT_VALUE 忽略主体。 */
  subject?: SkillConditionSubject;
  op: SkillConditionOperator;
  /** 与常量比较。 */
  value?: number;
  /** 与另一枚已记录事实比较（"比多少"语义）；与 value 同时给时以此为准。 */
  compareTo?: { metric: SkillConditionMetric; subject?: SkillConditionSubject };
}

export interface SkillEffect {
  id: string;                    // 效果唯一ID (如 "e1", "e2")
  label?: string;                // 效果简短标注 (如 "效果一", "伤害触发")
  description?: string;          // 效果描述
  trigger?: SkillTriggerConfig;  // 该效果的触发时机
  /**
   * 发动门槛（v2.8.3 录入面）：挂在**单条效果**上，全部成立才发动（AND）。
   * 缺省=没有门槛。求值唯一实现=skills/skillConditions.ts（失败即闭：判不出
   * 来当作不满足）。文本录入/回显=skills/skillGateText.ts。
   */
  conditions?: SkillCondition[];
  /**
   * 结构化运行时载荷（可选）。只有带此载荷的效果才会被技能编译器
   * 接入唯一运行时（skills/skillCompiler → SkillTriggerBridge → GameEngine）。
   * 内置武将仅保留描述文本，不带载荷即不参与结算——不会凭空产生玩法。
   */
  runtime?: SkillRuntimeEffect;
}

/**
 * v2.8 刀4（#25）「改一个数字」的两样东西：改**哪个数**、按**哪种形态**改。
 *
 * 这一档钥匙是**注册表**（ARCH_MAP §F 可改量注册表），不是形容词：录入面只放**真的接了
 * 读数点**的那六把（近战攻击力／远程攻击力／体力上限／受到的伤害＝2.8 刀5／**造成的伤害＝
 * 2.9.4 刀**，读数点＝`core/damageDealt.ts`，位置在受方那一格**之前**＝用户当面裁的
 * 「扣护甲前算」；射程＝v2.9.0 射程刀，读数点=`core/attackReach.ts` 那一处唯一够得着判据）。
 * 其余钥匙（当前体力、行动次数……）在注册表里有名有坐标，但录入面此刻选不到——
 * 选了就是"看起来能响其实不响"，那是本项目明令禁止的第三种谎。
 */
export type StatModifierKeyType = 'MELEE_ATK' | 'RANGED_ATK' | 'MAX_HP' | 'DAMAGE_TAKEN' | 'DAMAGE_DEALT' | 'RANGE';
/** 增减＝在基础值上累加（可负数）；固定＝把这一个数摁成该值。固定优先于增减。 */
export type StatModifyModeType = 'delta' | 'set';

export const statModifierKeyLabels: Record<StatModifierKeyType, string> = {
  MELEE_ATK: '近战攻击力',
  RANGED_ATK: '远程攻击力',
  MAX_HP: '体力上限',
  DAMAGE_TAKEN: '受到的伤害',
  DAMAGE_DEALT: '造成的伤害',
  RANGE: '射程',
};

/**
 * 「造成的伤害」这一把钥匙独有的**生效场合**（2.9.4 刀）。判据与为什么它是封闭枚举
 * 而不是门槛，全文写在 `core/statModifiers.ts::DamageDealtOccasion` 那一段——一句话版：
 * 「在场即生效」的账只在登场那一刻落一次、全库没有中途重算的发射器，所以"决斗时／
 * 近战打有护甲的目标时"这种时刻只能由那一笔账自己带着，由读数点当场对表。
 * 真值集合由 `damageDealt.test.ts` 的钉子钉成与核心那一份同集合。
 */
export type DamageDealtOccasionType = 'duel' | 'meleeVsArmored';

export const statModifyModeLabels: Record<StatModifyModeType, string> = {
  delta: '增加或减少（可填负数）',
  set: '固定为（覆盖卡面值）',
};

/**
 * 一笔"改数"账的有效周期。
 *
 * 词表里**只有这四＋一那一档**：`untilDeath`／`untilLeaveField` 与用户裁决第 2 条那条
 * 总闸（离场打断一切）同义——写出来与不写是同一个意思，所以不给它们位置，免得
 * 卡上写"直到被击杀前"、引擎按"在场期间"记，两处各一种读法。
 * `thisDamage`＝2.8 刀5 的一次性账（「用掉就销」）：它不属于任何回合边界，只被消费它的
 * 那一刀销掉，所以**不在 `ExpireCondition` 那张触发细分表里**（那里是"受到伤害后→本次伤害"
 * 这种门槛用词，与改数周期是两回事，混进去会变成同一个词两种读法）。
 */
export type StatModifierDurationType =
  | Exclude<ExpireCondition, 'untilDeath' | 'untilLeaveField'>
  | 'thisDamage';
export const statModifierDurationLabels: Record<StatModifierDurationType, string> = {
  untilSelfTurnStart: expireLabels.untilSelfTurnStart,
  untilSelfTurnEnd: expireLabels.untilSelfTurnEnd,
  untilOtherTurnStart: expireLabels.untilOtherTurnStart,
  untilOtherTurnEnd: expireLabels.untilOtherTurnEnd,
  thisDamage: '一次性（用掉就销）',
};
/** 周期那一格的大白话缺省值（＝不填＝这笔账在"人在场"期间一直有效）。 */
export const STAT_DURATION_DEFAULT_LABEL = '在场期间一直有效（离场即结束）';

/** 效果的结构化运行时载荷：类型 + 数值 + 目标角色 */
export interface SkillRuntimeEffect {
  type: 'DRAW_CARD' | 'DAMAGE' | 'HEAL' | 'GAIN_ARMOR' | 'DISCARD' | 'GIVE' | 'EQUIP_STRIP' | 'REVEAL' | 'DECK_PLACE' | 'DUEL' | 'MODIFY_STAT' | 'GAIN_SKILL';
  value?: number;
  target?: 'SELF' | 'ATTACKER' | 'TARGET';
  /** 仅 DECK_PLACE 使用：手牌移到牌堆顶还是底（默认 BOTTOM） */
  dest?: 'TOP' | 'BOTTOM';
  /** 仅 MODIFY_STAT：改哪一个数字（缺省＝没填＝编译器点名跳过，绝不猜） */
  stat?: StatModifierKeyType;
  /** 仅 MODIFY_STAT：增减还是固定（缺省同上） */
  modifyMode?: StatModifyModeType;
  /**
   * 仅 MODIFY_STAT：这笔账的有效周期。缺省（不填）＝**在场期间一直有效**，
   * 离场即当场结束（用户裁决第 2 条：离场打断一切，与周期写法无关）。
   * `untilDeath` 与不填同义，所以不在这里重复列。
   */
  duration?: StatModifierDurationType;
  /**
   * 仅 MODIFY_STAT 且钥匙＝「造成的伤害」：这一笔账在哪个时刻算数（缺省＝任何时候都算）。
   * ⚠️ **这一格今天不在编辑器词表里、也不在 Excel 列里**——它只由仓库内的固定内容写得出来
   * （怒斩那张：「你进行决斗计算或近战攻击有护甲的角色时伤害+1」）。编辑器还没有这一栏，
   * 玩家此刻能填出来的「造成的伤害」一律是"不分场合"的那一笔。挂到别的钥匙上＝没人读它，
   * 编译器点名跳过（`MODIFY_STAT_OCCASION_UNSUPPORTED`），绝不让它悄悄落成"记录而未消费"。
   */
  occasion?: DamageDealtOccasionType;
  /**
   * 仅 GAIN_SKILL（2.9.3 刀A＝#25 之后的新原语「获得技能」）：**技能名**，不是将名、
   * 不是技能 id。名字是唯一入口，因为用户原文就是这么写的（「获得技能「怒斩」」）。
   * 解析点只有一个：编译器经 `skills/skillNameIndex.ts` 查技能表，查不到／同名两份
   * ⇒ 点名跳过（`GAIN_SKILL_INCOMPLETE`／`GAIN_SKILL_UNKNOWN_NAME`／
   * `GAIN_SKILL_AMBIGUOUS_NAME`），绝不猜成"大概是他家那一个"。
   */
  skillName?: string;
}

/**
 * effectMode:
 *   'all'    — 所有效果独立生效（各自按触发时机生效）
 *   'choice' — 同一触发时刻只能选择其一执行
 */
export type SkillEffectMode = 'all' | 'choice' | 'chain';

export const effectModeLabels: Record<SkillEffectMode, string> = {
  all: '全部生效（各效果独立触发）',
  choice: '选择其一（同时触发时选择一项）',
  chain: '链式若-则（前一成功才执行下一项）',
};

export interface Skill {
  name: string;
  description?: string;
  /**
   * K-10（2.9.34·用户裁「档 D」）：「卡面话逐字照表，引擎今天只做得出一部分」时，
   * **没做的那几段原文**摆在这一格里——卡面话一格不润色，欠的那几段另起一处点名。
   *
   * 三条纪律（与 `description` 同一条判据的两个面，不是第二套口径）：
   *  · **逐字**：每一段都必须是同一枚技能 `description` 的原文子串（不许改写、不许补全）；
   *  · **可复算**：整格必须等于 `skills/skillTextParse.ts` 的 `parseSkillText(description).issues`
   *    逐段原文（已落成徽章的那几段除外）——解析器多认一段、少认一段，证人当场变红；
   *  · **只官方卡带**：它是"这枚官方卡还欠账"的账，不是玩家自制内容的字段；编辑面的
   *    技能副本不搬运这一格（副本的话由玩家自己管）。
   * 展示话术只有一份＝`components/SkillPendingNotice.tsx`（对局卡面／演练场／图鉴三处共用）。
   */
  pendingSegments?: string[];
  /** v2.8.19：徽章可多枚并存，读写一律走 domain/skillTags.ts 的 tagsOf()。 */
  tags?: SkillTag[];
  /** 旧形态（单枚）：仍然读得到，任何写出面不再产生它。 */
  tag?: SkillTag;
  trigger?: SkillTriggerConfig;       // 单效果技能的触发时机（向后兼容）
  effects?: SkillEffect[];            // 多效果列表
  effectMode?: SkillEffectMode;       // 多效果模式
  /**
   * 整组门槛（v2.8.11 刀2）：挂在**技能**上，一条门槛判整组；与效果级
   * `SkillEffect.conditions`（逐项门槛）是两级——**先判整组、再判逐项**
   * （用户 2026-09-29 口径③）。整组不过⇒这一刻整技能不响；整组过而某些
   * 逐项不过⇒那些逐项在抉择窗里置灰可见（口径①：技能信息完全公开）。
   * 求值同 skills/skillConditions.ts 单点纯函数，缺省=没有整组门槛。
   */
  conditions?: SkillCondition[];
  forced?: boolean;                   // 强制发动：满足触发条件后自动发动，需满足代价才发动，否则不发动
  /**
   * 限次刀·「每回合限 N 次」（用户 2026-10-28 五条裁决）。正整数；**没有这一格＝不写＝不限制**
   * （今天名册里一条都没有⇒既有内容逐字不变）。三句话：
   *  · 一格窗＝一名玩家的回合（裁决①），能不能在别人的回合发动仍由触发时机与「我听谁」说了算；
   *  · 归零＝换窗，不删账（裁决②），落地形状见 `core/GameState.ts::turnWindow`；
   *  · 按**技能**计不按编译定义计，与「一局一次」那本账同一把键（`<将领实例>:<技能名>`）。
   * 读法：汉字与阿拉伯数字都认（`parseCountNumber` 那一份），读不出就逐段退回、绝不兜底成 1。
   * 唯一消费点＝`skills/skillQuota.ts`（判定＋记账），编译器只做透传与形状闸。
   */
  turnLimit?: number;
}

/**
 * 限次刀·「这一格填的到底是不是一个每回合限几次的数」——**全库唯一判据**（就放在
 * `Skill.turnLimit` 这格旁边，四个问它的人共用一支）：编译器（形状闸，非法⇒整条技能
 * 点名跳过）、卡面念话侧（不合法就一个字也不念）、反解侧（读出的数先过这道闸才敢挂进
 * 积木）、Excel 录入侧。写两份迟早分叉＝"卡上印着限次、结算没人管"那一族事故的源头。
 * 用户 2026-10-28 裁决③「读不出数字就逐段退回问玩家」的"读不出"就是这一句说不成立。
 */
export function isValidTurnLimit(turnLimit: unknown): turnLimit is number {
  return typeof turnLimit === 'number' && Number.isInteger(turnLimit) && turnLimit > 0;
}

export interface General {
  id: string;
  name: string;
  faction: Faction;
  hp: number;
  type: '武将' | '文将';
  meleeAtk: number;
  rangedAtk: number;
  armor: number;
  skills: Skill[];
  /** v2.8.0 identity-lock: registry key of this general's 身份.
   *  undefined ⇒ falls back to own name; '' (explicit blank) ⇒ no identity.
   *  Resolve ONLY via identityOf() in domain/identity.ts.
   *  EDITABLE content field (§H1, user ruling 2026-09-28): a mis-picked or
   *  missing identity must stay fixable. Renaming a general that carries no
   *  explicit identity silently moves its lock key — authored records are
   *  therefore created with the identity written down (generalProvenance). */
  identity?: string;
  /** v2.8.5 provenance (§H1): frozen at creation together with `id`. */
  source?: GeneralSource;
}

/**
 * 造卡函数**不在这里**：v2.9.28 读法㈁（318 将真进名册）起，名册里多了一批由
 * `scripts/make-converted-generals.mjs` 从转换表生成的卡，那张生成文件也要用同一支
 * `createGeneral`——两边都从 `./createGeneral` 取，避免「体力 4 点及以上＝武将」这套
 * 换算长第二份。
 */

/**
 * 2.4.1 batch one (v2.4.0 §G tier-1, Wei+Shu+Qun): built-in skills carrying
 * their first real runtime payloads. Semantics are this project's first
 * definition (approximations registered in PROJECT_ARCH_MAP §G); a skill
 * without such a payload stays descriptive and never fires.
 */
const SK_JIANXIONG: Skill = {
  name: '奸雄',
  description: '受到伤害后，摸一张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDamageTaken', damageSubType: 'allDamage' },
    runtime: { type: 'DRAW_CARD', value: 1, target: 'SELF' },
  }],
};
const SK_GANGLIE: Skill = {
  name: '刚烈',
  description: '受到攻击伤害后，对伤害来源造成1点技能伤害。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDamageTaken', damageSubType: 'attackDamage' },
    runtime: { type: 'DAMAGE', value: 1, target: 'ATTACKER' },
  }],
};
const SK_TUNTIAN_WEI: Skill = {
  name: '屯田',
  description: '回合结束时，可摸两张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onTurnEnd', turnSubType: 'selfTurn' },
    runtime: { type: 'DRAW_CARD', value: 2, target: 'SELF' },
  }],
};
const SK_QIANGXI: Skill = {
  name: '强袭',
  description: '造成攻击伤害后，拆掉目标的一张军备卡（放进弃牌堆，他的护甲值相应减少）。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDamageDealt', damageSubType: 'attackDamage' },
    runtime: { type: 'EQUIP_STRIP', value: 1, target: 'TARGET' },
  }],
};
const SK_LIANYING: Skill = {
  name: '连营',
  description: '失去最后一张手牌后，摸一张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onCardLost', cardSubType: 'lastHandLost' },
    runtime: { type: 'DRAW_CARD', value: 1, target: 'SELF' },
  }],
};
const SK_XIAOJI: Skill = {
  name: '枭姬',
  description: '失去一张军备牌后，摸两张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onCardLost', cardSubType: 'equipmentLost' },
    runtime: { type: 'DRAW_CARD', value: 2, target: 'SELF' },
  }],
};
const SK_KUANGGU: Skill = {
  name: '狂骨',
  description: '造成攻击伤害后，回复1点体力。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDamageDealt', damageSubType: 'attackDamage' },
    runtime: { type: 'HEAL', value: 1, target: 'SELF' },
  }],
};
const SK_LONGYIN: Skill = {
  name: '龙吟',
  description: '战吼先声：成为攻击目标时，获得1点护甲。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onBecomingTarget' },
    runtime: { type: 'GAIN_ARMOR', value: 1, target: 'SELF' },
  }],
};
/**
 * ── K-10（2.9.34·用户裁「档 D」）：卡面话与引擎的诚实分家 ──
 *
 * 下面五枚（明策／缔盟／结姻／看破／奇策）是「甲一 7 枚」里**今天真能落的那一半**：
 * 话照用户自己的表（`evidence/甲裁之后_老卡施工清单.xlsx` 页签「甲一 7 枚·立刻能做」，
 * 「权威文本」列）逐字印上；效果一格不填；欠的那几段用 `pendingSegments` 原文点名，
 * 由 `components/SkillPendingNotice.tsx` 摆在卡面上（三处卡面共用一句话术）。
 * **为什么不是"把能读的那 1 块也落下来"**（这一句是现场量出来的，不是推断）：
 * 2.9.34 拿真解析器重读这 5 句，读进的那一块一律是**代价**（`DISCARD` 弃 1/2/3 张手牌），
 * 而且**没有触发时机**；其余整句全进 `issues`（退回）。「弃 X 使 Y」这个写法引擎今天
 * 没有自然触发时机；编译器判据已立住“支付代价（弃X使Y）”（`judgeSkillEffect` 对纯
 * DISCARD 代价不再点名 `NO_TRIGGER`），但主效果段没有触发时机，也就没有结算入口。
 * 把这块现在落下来的唯一后果是账本里多出一条"谁给它补上触发时机，它就会替玩家扔牌、
 * 什么也不发生"的雷。⇒ 宁可不落（零 runtime）。5 枚卡因此连 `effects` 键都没有，
 * 待触发时机补齐后再落主效果。
 *
 * **另外两枚为什么不在这批里**：
 *  · 关平·龙吟＝用户 2026-10-05 明裁「暂不改、保持现状」（`PROJECT_HISTORY_AI.md` §12-107⑥），
 *    且它今天那一条 `onBecomingTarget → GAIN_ARMOR` 是 4 处测试的证人（护甲队尾语义／
 *    内置内容批次名单），要换就得连证人一起换＝另一刀；
 *  · 左慈·新生＝解析器把「死亡时，回复1点体力」读成一条**带时机的真效果**，而同一句里
 *    另有 4 段退回（限定技徽章／撤退一名区域／若…则失去「化身」／获得场上别人的技能）——
 *    落它的后果是"会响、但只响一半"，比空壳更容易骗人，按档 D 的口径先挂回甲二。
 */
const SK_MINGCE: Skill = {
  name: '明策',
  description: '回合限一次，你可以弃置1张牌，让己方一名角色对一名其他角色造成一次无视距离的近战伤害，受到伤害的角色（若未被击杀）在本回合结束时恢复体力至上限。',
  pendingSegments: [
    '让己方一名角色对一名其他角色造成一次无视距离的近战伤害',
    '受到伤害的角色（若未被击杀）在本回合结束时恢复体力至上限',
  ],
};
const SK_DIMENG: Skill = {
  name: '缔盟',
  description: '弃1张手牌，使一名其他玩家的角色直到己方回合前无法攻击己方角色',
  pendingSegments: ['使一名其他玩家的角色直到己方回合前无法攻击己方角色'],
};
const SK_JIEYIN: Skill = {
  name: '结姻',
  description: '弃两张手牌，使你和一名其他角色各自回复1点体力',
  pendingSegments: ['使你和一名其他角色各自回复1点体力'],
};
const SK_KANPO: Skill = {
  name: '看破',
  description: '你可以弃置2张手牌，使一名角色技能发动失效',
  pendingSegments: ['使一名角色技能发动失效'],
};
const SK_QICE: Skill = {
  name: '奇策',
  description: '限定技，弃3张手牌，对一名目标造成2点伤害',
  // 徽章那一半今天就能落（解析器原话：限定技是徽章，不写在效果句里，请勾在徽章那一格），
  // 所以它不算"欠账的一段"；真正欠的只有后面那半句。
  tags: ['限定技'],
  pendingSegments: ['对一名目标造成2点伤害'],
};
const SK_FULI: Skill = {
  name: '伏枥',
  description: '回合结束时，可摸一张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onTurnEnd', turnSubType: 'selfTurn' },
    runtime: { type: 'DRAW_CARD', value: 1, target: 'SELF' },
  }],
};
const SK_LIEREN: Skill = {
  name: '烈刃',
  description: '造成攻击伤害后，摸一张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDamageDealt', damageSubType: 'attackDamage' },
    runtime: { type: 'DRAW_CARD', value: 1, target: 'SELF' },
  }],
};
const SK_ROULIN: Skill = {
  name: '肉林',
  description: '酒肉养伤：受到技能伤害后，回复1点体力。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDamageTaken', damageSubType: 'skillDamage' },
    runtime: { type: 'HEAL', value: 1, target: 'SELF' },
  }],
};
const SK_BENGHUAI: Skill = {
  name: '崩坏',
  description: '成为攻击目标时惊惶失据：弃置自己的一张军备卡。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onBecomingTarget' },
    runtime: { type: 'EQUIP_STRIP', value: 1, target: 'SELF' },
  }],
};
const SK_MENGJIN: Skill = {
  name: '猛进',
  description: '被瞄准时迎头痛击：成为攻击目标时，对攻击者造成1点技能伤害。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onBecomingTarget' },
    runtime: { type: 'DAMAGE', value: 1, target: 'ATTACKER' },
  }],
};

/**
 * 2.4.2 batch two (v2.4.0 §G tier-1, Wu+Jin): 21 of 24 entries landed with
 * runtime payloads; 苦肉 is the first built-in with TWO independently-
 * triggered effects (e1 self-damage + e2 draw — the SELF damage path is
 * empirically accepted by the engine). The three onDeploy skills
 * (英慧/拓略/奋勇) were demoted to descriptive tier-4 at the honest-degrade
 * red line: the activation probe proved GENERAL_DEPLOYED can never hit the
 * skill registry — skills are registered from on-field generals BEFORE a
 * dispatch, so the deploying general's own onDeploy listener doesn't exist
 * yet when the event fires (registration-order gap, HANDOFF §12-26).
 * v2.5.1 WIRED that gap (TransitionCore resyncSkills: post-settlement
 * re-register + replay of the deploy step); v2.5.2 PROMOTED these three
 * after the four-acceptance gate (recompile + dedicated hotseat E2E +
 * replay rebuild byte-equality + existing timing contracts unregressed).
 * Semantics remain this project's first definition (approximations
 * registered in PROJECT_ARCH_MAP §G).
 */
const SK_KUROU: Skill = {
  name: '苦肉',
  description: '自伤诈降：回合开始时，对自己造成1点技能伤害，然后摸两张牌。',
  effects: [
    {
      id: 'e1',
      trigger: { type: 'onTurnStart', turnSubType: 'selfTurn' },
      runtime: { type: 'DAMAGE', value: 1, target: 'SELF' },
    },
    {
      id: 'e2',
      trigger: { type: 'onTurnStart', turnSubType: 'selfTurn' },
      runtime: { type: 'DRAW_CARD', value: 2, target: 'SELF' },
    },
  ],
};
const SK_YINGZI: Skill = {
  name: '英姿',
  description: '回合结束时，可摸两张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onTurnEnd', turnSubType: 'selfTurn' },
    runtime: { type: 'DRAW_CARD', value: 2, target: 'SELF' },
  }],
};
const SK_JIANG_ANG: Skill = {
  name: '激昂',
  description: '战意蓄势：成为攻击目标时，摸一张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onBecomingTarget' },
    runtime: { type: 'DRAW_CARD', value: 1, target: 'SELF' },
  }],
};
const SK_ZHUIYI: Skill = {
  name: '追忆',
  description: '遗泽追念：被击杀时，摸一张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDeath' },
    runtime: { type: 'DRAW_CARD', value: 1, target: 'SELF' },
  }],
};
const SK_FENXUN: Skill = {
  name: '奋迅',
  description: '冲锋陷阵：回合开始时，获得1点护甲。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onTurnStart', turnSubType: 'selfTurn' },
    runtime: { type: 'GAIN_ARMOR', value: 1, target: 'SELF' },
  }],
};
const SK_BUYI: Skill = {
  name: '补益',
  description: '伤病自养：受到攻击伤害后，回复1点体力。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDamageTaken', damageSubType: 'attackDamage' },
    runtime: { type: 'HEAL', value: 1, target: 'SELF' },
  }],
};
const SK_SIDI: Skill = {
  name: '司敌',
  description: '识破术法：受到技能伤害后，摸一张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDamageTaken', damageSubType: 'skillDamage' },
    runtime: { type: 'DRAW_CARD', value: 1, target: 'SELF' },
  }],
};
const SK_WEIWO: Skill = {
  name: '帷幄',
  description: '运筹帷幄：回合开始时，获得1点护甲。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onTurnStart', turnSubType: 'selfTurn' },
    runtime: { type: 'GAIN_ARMOR', value: 1, target: 'SELF' },
  }],
};
const SK_HUIYAN: Skill = {
  name: '慧眼',
  description: '鉴人于微：造成攻击伤害后，摸一张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDamageDealt', damageSubType: 'attackDamage' },
    runtime: { type: 'DRAW_CARD', value: 1, target: 'SELF' },
  }],
};
const SK_TUNTIAN_JIN: Skill = {
  name: '屯田',
  description: '回合结束时，可摸两张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onTurnEnd', turnSubType: 'selfTurn' },
    runtime: { type: 'DRAW_CARD', value: 2, target: 'SELF' },
  }],
};
const SK_YINGHUI: Skill = {
  name: '英慧',
  description: '识鉴英才：登场时，摸两张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDeploy' },
    runtime: { type: 'DRAW_CARD', value: 2, target: 'SELF' },
  }],
};
const SK_SONGWEI: Skill = {
  name: '颂威',
  description: '母仪劝勉：回合结束时，可摸一张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onTurnEnd', turnSubType: 'selfTurn' },
    runtime: { type: 'DRAW_CARD', value: 1, target: 'SELF' },
  }],
};
const SK_TUOLUE: Skill = {
  name: '拓略',
  description: '开疆立垒：登场时，获得2点护甲。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDeploy' },
    runtime: { type: 'GAIN_ARMOR', value: 2, target: 'SELF' },
  }],
};
const SK_POZHU: Skill = {
  name: '破竹',
  description: '势如破竹：击杀后，摸两张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onKill' },
    runtime: { type: 'DRAW_CARD', value: 2, target: 'SELF' },
  }],
};
const SK_QINGDE: Skill = {
  name: '清德',
  description: '德信怀人：回合开始时，回复1点体力。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onTurnStart', turnSubType: 'selfTurn' },
    runtime: { type: 'HEAL', value: 1, target: 'SELF' },
  }],
};
const SK_KENHUANG: Skill = {
  name: '垦荒',
  description: '积谷边备：回合结束时，可获得1点护甲。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onTurnEnd', turnSubType: 'selfTurn' },
    runtime: { type: 'GAIN_ARMOR', value: 1, target: 'SELF' },
  }],
};
const SK_FENWEI: Skill = {
  name: '奋威',
  description: '威震追亡：造成攻击伤害后，对受击目标追加1点技能伤害。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDamageDealt', damageSubType: 'attackDamage' },
    runtime: { type: 'DAMAGE', value: 1, target: 'TARGET' },
  }],
};
const SK_LINZHEN: Skill = {
  name: '临阵',
  description: '身先士卒：受到攻击伤害后，获得1点护甲。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDamageTaken', damageSubType: 'attackDamage' },
    runtime: { type: 'GAIN_ARMOR', value: 1, target: 'SELF' },
  }],
};
/** v2.9.3 改名刀：原名「单骑」＝我（内容时代施工方）给晋国自建将配的初定义名，
 *  用户 2026-10-08 裁「三国杀所有武将中，晋国势力的文鸯都没有单骑这个技能，所以这个
 *  不算是我的官方……你可以把这个晋文鸯的单骑改另一个技能名」⇒ 只换名字，
 *  描述语义与效果载荷一字未动。旧名腾出来给他的觉醒技（魏关羽「单骑」）。 */
const SK_TONGMING: Skill = {
  name: '同命',
  description: '挑枪同命：被击杀时，对击杀者造成1点技能伤害。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDeath' },
    runtime: { type: 'DAMAGE', value: 1, target: 'ATTACKER' },
  }],
};
const SK_FENGYONG: Skill = {
  name: '奋勇',
  description: '敢战先登：登场时，摸一张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDeploy' },
    runtime: { type: 'DRAW_CARD', value: 1, target: 'SELF' },
  }],
};
const SK_LUSHA: Skill = {
  name: '戮杀',
  description: '酷烈自养：击杀后，回复1点体力。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onKill' },
    runtime: { type: 'HEAL', value: 1, target: 'SELF' },
  }],
};
const SK_BINGTUN: Skill = {
  name: '并吞',
  description: '混一六合：击杀后，获得2点护甲。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onKill' },
    runtime: { type: 'GAIN_ARMOR', value: 2, target: 'SELF' },
  }],
};
const SK_FENGSHANG: Skill = {
  name: '封赏',
  description: '开国行赏：回合开始时，摸一张牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onTurnStart', turnSubType: 'selfTurn' },
    runtime: { type: 'DRAW_CARD', value: 1, target: 'SELF' },
  }],
};
const SK_SIJIE: Skill = {
  name: '死节',
  description: '殉城烈怒：被击杀时，对击杀者造成2点技能伤害。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDeath' },
    runtime: { type: 'DAMAGE', value: 2, target: 'ATTACKER' },
  }],
};

/**
 * 2.5.0 batch three (v2.4.0 §G tier-2 via the DISCARD primitive): the first
 * built-in skills that discard cards. Semantics are this project's first
 * definition — approximations and the two honest deferrals (据守/制衡/贞烈
 * stay descriptive; reasons in PROJECT_ARCH_MAP §G batch-three notes).
 * DISCARD value=0 is the whole-hand sentinel (data-layer only — Excel and
 * the editor accept ≥1).
 */
const SK_FANKUI: Skill = {
  name: '反馈',
  description: '受到伤害后，伤害来源弃置一张手牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDamageTaken', damageSubType: 'allDamage' },
    runtime: { type: 'DISCARD', value: 1, target: 'ATTACKER' },
  }],
};
const SK_DUANCHANG: Skill = {
  name: '断肠',
  description: '被击杀时，击杀者弃置全部手牌。',
  effects: [{
    id: 'e1',
    trigger: { type: 'onDeath' },
    runtime: { type: 'DISCARD', value: 0, target: 'ATTACKER' },
  }],
};

/**
 * 2.9.6 内容刀（魏关羽入册）：官方卡面上第一次同时出现「在场即生效＋改数」与
 * 「觉醒技＋门槛＋获得技能」这两族形状。三条文本一条都不是我写的：
 *
 * **武圣**逐字取自用户自己的参考文件 `G:\THREE_KINGDOMS\将领数据_参考.xlsx`
 * sheet「1」第 5 行那张**已在册**的蜀关羽卡——技能标签＝锁定技、发动模式＝持续生效、
 * 效果＝数值变化·将领自身，描述原文「你的初始远程攻击力+1」（同格"实际效果"那栏他
 * 写的是「初始远程攻击力为2」＝卡面远程 1 加完之后的读数，不是我另起的一种口径）。
 * 归属口径同样出自用户（2026-10-14 逐字）：「魏关羽卡上的『武圣』和蜀关羽卡上的
 * 『武圣』是同一个效果，所以我没有另外写上，参考文件里我有写蜀关羽的技能」⇒ 两家
 * 共用**同一个 `Skill` 常量**。这不是整齐癖：「获得技能」按名字查技能表，同名而内容
 * 不同＝`ambiguous`⇒点名跳过，而"改初始数值"这一类今天只有 `passive` 一种形态
 * （§H9 第十八轮那条判据）。
 * ⚠️ 一并把话说在前头：蜀关羽卡上那枚 `['武圣']` 过去是**只挂名、无描述无载荷**的
 * 旧写法⇒永不响；换上这一枚之后它**真的会响**（该将远程攻击力 1→2）。这是玩家看得见
 * 的行为变化，登记与汇报都要点名，不许当成"补了段文字"混过去。
 */
const SK_WUSHENG: Skill = {
  name: '武圣',
  description: '你的初始远程攻击力+1',
  tags: ['锁定技'],
  trigger: { type: 'passive' },
  effects: [{
    id: 'e1',
    trigger: { type: 'passive' },
    runtime: { type: 'MODIFY_STAT', stat: 'RANGED_ATK', modifyMode: 'delta', value: 1, target: 'SELF' },
  }],
};

/**
 * 单骑那三格门槛＝卡面那句条件的结构化形状（近战／死者踩在战场／身边与战场没有别的
 * 己方）。三枚量只读**击杀那一声当场记下**的键（`core/attackBlow.ts` 落笔），缺键＝
 * 读不出＝失败即闭：技能伤害那一刀、上限压到 0 之死压根没有"近战/远程"这个属性⇒
 * 「近战击杀」在它们身上结构上不成立，不靠任何一处再判断一次。求值单点
 * `skills/skillConditions.ts`，证人＝`awakeningSkill.test.ts` 刀C 那一档。
 */
const SOLO_RIDER_GATES: SkillCondition[] = [
  { metric: 'KILL_BY_MELEE', op: 'EQ', value: 1 },
  { metric: 'VICTIM_IN_BATTLE_AREA', op: 'EQ', value: 1 },
  { metric: 'ALLY_NEAR_OR_BATTLE_COUNT', op: 'EQ', value: 0 },
];

/**
 * **单骑**原文逐字出自用户（2026-10-08 01:42，已入 HANDOFF §12-117①）：
 * 「单骑：觉醒技，你近战击杀战场区域的角色后，若所在区域及战场区域内没有其他己方角色，
 * 可以失去1点体力上限并获得技能「怒斩」（你进行决斗计算或近战攻击有护甲的角色时伤害+1）」。
 * 描述这一格只抄前半句——后半那句是**怒斩自己的**卡面文字（落在
 * `data/skillTable.ts` 那份自建清单里，v2.9.7 起这张表就是「获得技能」唯一认的名单），
 * 而「单骑」「觉醒技」两个词已分别由 `name` 与徽章承载，
 * 抄进来会变成同一件事说两遍。原文里那个「可以」留着：觉醒技＝非强制发动
 * （用户 2026-10-04），达成那一刻停下来问一次，摇头不扣额度。
 *
 * 两笔效果走 `chain`（「失去…**并**获得…」＝前一环没成就不落下一环），三格门槛挂在
 * **技能级**⇒编译器把整组门槛继承进那一条链定义（`skillCompiler.ts` 链式那一支）——
 * 这一槽才是"这一刻到底问不问"的判据，落在效果上＝写着门槛却没人读（§12-55）。
 * 失去体力上限那一笔的"当前体力跟着削"是白送的：`statModifierEvents.ts::clampToMaxHp`，
 * 用户 2026-10-08 已裁这一格（体力跟上限一起削到 3）。
 */
const SK_DANQI: Skill = {
  name: '单骑',
  description: '你近战击杀战场区域的角色后，若所在区域及战场区域内没有其他己方角色，可以失去1点体力上限并获得技能「怒斩」',
  tags: ['觉醒技'],
  effectMode: 'chain',
  conditions: SOLO_RIDER_GATES,
  effects: [
    {
      id: 'e1',
      trigger: { type: 'onKill' },
      runtime: { type: 'MODIFY_STAT', stat: 'MAX_HP', modifyMode: 'delta', value: -1, target: 'SELF' },
    },
    {
      id: 'e2',
      trigger: { type: 'onKill' },
      runtime: { type: 'GAIN_SKILL', skillName: '怒斩', target: 'SELF' },
    },
  ],
};

// 魏势力 - 界限突破标准包
const weiGenerals: General[] = [
  createGeneral('wei_001', '曹操', '魏', 4, [SK_JIANXIONG, '护驾']),
  createGeneral('wei_002', '司马懿', '魏', 3, [SK_FANKUI, { name: '鬼才', description: '限定技，使一名玩家下回合开始无法进行摸牌' }]),
  createGeneral('wei_003', '夏侯惇', '魏', 4, [SK_GANGLIE]),
  createGeneral('wei_004', '张辽', '魏', 4, [{ name: '突袭', description: '攻击时摸对方玩家1张手牌（如为武将牌则弃之），攻击造成的伤害可随意分配给同一区域的任意名角色' }]),
  createGeneral('wei_005', '许褚', '魏', 4, [{ name: '裸衣', description: '回合限1次，增加1点近战攻击力，受到的伤害+1。获得：锁定技：你不能获得护甲。' }]),
  createGeneral('wei_006', '郭嘉', '魏', 3, [{ name: '天妒', description: '如有判定牌进入弃牌堆，你可以流失1点体力选择使己方玩家获得之' }, { name: '遗计', description: '死亡时，使己方一名角色回复2点体力，一名其他角色失去2点体力' }]),
  createGeneral('wei_007', '甄姬', '魏', 3, ['倾国', { name: '洛神', description: '当你被攻击时候，可以弃置1张手牌使伤害-1，或弃置2张手牌回避此伤害' }]),
  createGeneral('wei_008', '夏侯渊', '魏', 4, [{ name: '神速', description: '回合各限1次，1、你可以放弃攻击，额外进行一次移动或向后撤退1格区域。2、远程伤害+1，回合结束时体力值流失至2点，体力值低于或等于2点则不流失。' }]),
  createGeneral('wei_009', '张郃', '魏', 4, ['巧变']),
  createGeneral('wei_010', '徐晃', '魏', 4, [{ name: '断粮', description: '除友方外，所有角色在非营地区域补给回复量-1' }]),
  createGeneral('wei_011', '曹仁', '魏', 4, [{ name: '据守', description: '回合结束时，若你体力值为场上角色最低之一，回复1体力' }]),
  createGeneral('wei_012', '典韦', '魏', 4, [SK_QIANGXI]),
  createGeneral('wei_013', '荀彧', '魏', 3, [{ name: '驱虎', description: '限定技，使一名其他角色对其攻击范围内一名你指定其他角色发动一次攻击' }, { name: '节命', description: '锁定技，己方玩家的每回合摸牌量+1，你受到的伤害+1' }]),
  createGeneral('wei_014', '曹丕', '魏', 3, [{ name: '行殇', description: '锁定技，其他角色死亡时，死亡补偿的卡牌由己方玩家获得' }, { name: '放逐', description: '限定技，选择1名角色，使其移出场外（调离），直到你死亡或离开场上后，从其玩家营地区域回到场上。' }]),
  createGeneral('wei_015', '邓艾', '魏', 4, [SK_TUNTIAN_WEI, { name: '凿险', description: '限定技，你可以对一名其他角色造成1点伤害，若其在营地区域则造成3点伤害' }]),
  createGeneral('wei_016', '钟会', '魏', 4, [{ name: '权计', description: '受到伤害后，你移出场外（调离）直到己方下个回合开始，对伤害来源造成1点伤害' }, { name: '自立', description: '锁定技，当你加入场上（回归）时，对同一区域内的其他角色造成1点伤害' }]),
  createGeneral('wei_017', '王异', '魏', 3, [{ name: '贞烈', description: '锁定技，当你成为其他角色技能或攻击目标时，你可以弃置1张手牌并失去1点体力令其无效' }, { name: '秘计', description: '死亡时，使己方一名角色近战攻击力+1' }]),
  createGeneral('wei_018', '荀攸', '魏', 3, [SK_QICE, { name: '智愚', description: '己方角色受到攻击伤害后，若己方玩家没有手牌则摸1张牌' }]),
  createGeneral('wei_019', '李典', '魏', 4, ['恂恂', { name: '忘隙', description: '限定技，使你和一名其他角色还原' }]),
  createGeneral('wei_020', '满宠', '魏', 3, [{ name: '峻刑', description: '放置时，对所有受伤角色造成1点伤害' }, { name: '御策', description: '你受到已受伤的角色攻击后，回复1点体力' }]),
  createGeneral('wei_021', '张春华', '魏', 3, [{ name: '绝情', description: '锁定技，你的远程伤害-1，你的攻击不造成伤害，改为目标流失与攻击力相同的体力' }, { name: '伤逝', description: '死亡时，使1名其他角色流失1点体力' }]),
  // v2.9.6 内容刀＝用户 2026-10-08 认定的官方将（原文「关羽 魏势力 体力4 近战2远程1
  // 技能①武圣 技能②单骑」；逐字在 HANDOFF §12-117①）。`hp=4` ⇒ `createGeneral` 走
  // 武将默认值＝近战 2 远程 1，与他给的那两个数一字不差，所以这里不另写攻击力。
  // 与 `shu_002` 同名不同势力＝身份锁的键是 (身份, 势力) 两格（`domain/identity.ts`），
  // 两家各锁各的；将领名册里这种跨势力同名早有先例（司马懿 魏/晋、邓艾、钟会、张春华）。
  createGeneral('wei_022', '关羽', '魏', 4, [SK_WUSHENG, SK_DANQI]),
];

// 蜀势力 - 界限突破标准包
const shuGenerals: General[] = [
  createGeneral('shu_001', '刘备', '蜀', 4, [{ name: '仁德', description: '回合限1次，你可以将自己的体力值任意分配给其他角色' }, '激将']),
  // 「武圣」这一格 v2.9.6 起交的是**同一个常量**（原来是只挂名的旧写法）。
  // 用户口径逐字：魏蜀两张卡上的武圣「是同一个效果，所以我没有另外写上」⇒
  // 语义仍取参考文件里这张蜀关羽卡，文本一格未改；变的是它从此真的会响。
  createGeneral('shu_002', '关羽', '蜀', 4, [SK_WUSHENG]),
  createGeneral('shu_003', '张飞', '蜀', 4, [{ name: '咆哮', description: '回合限1次，你攻击击杀其他角色后，本回合可以额外进行一次攻击' }]),
  createGeneral('shu_004', '诸葛亮', '蜀', 3, [{ name: '观星', description: '回合限2次，可以观看一名其他玩家的手牌' }, '空城']),
  createGeneral('shu_005', '赵云', '蜀', 4, ['龙胆', { name: '涯角', description: '你成为攻击目标时，可以弃2张手牌回避此伤害。若以此法弃置的手牌：花色相同，则你回复1点体力；花色不同，则你对进攻角色造成1点伤害。' }]),
  createGeneral('shu_006', '马超', '蜀', 4, [{ name: '马术', description: '你每回合可以额外进行一次移动' }, { name: '铁骑', description: '你近战攻击的角色本回合非锁定技失效' }]),
  createGeneral('shu_007', '黄月英', '蜀', 3, [{ name: '集智', description: '放置时，己方玩家抽1张武将牌' }, { name: '奇才', description: '回合限1次，你可以弃置1张武将牌，摸1张牌' }]),
  createGeneral('shu_008', '黄忠', '蜀', 4, [{ name: '烈弓', description: '锁定技，生命上限为1，近战伤害-1，远程伤害+2' }]),
  createGeneral('shu_009', '魏延', '蜀', 4, [SK_KUANGGU]),
  createGeneral('shu_010', '姜维', '蜀', 4, [{ name: '挑衅', description: '回合限1次，令一名其他攻击范围内的角色对你进行攻击，若你存活，则回复1点体力，并对其造成1点伤害' }, { name: '志继', description: '回合结束若己方玩家没有手牌，则获得“观星”和锁定技：回合结束时，己方玩家丢弃所有手牌。' }]),
  createGeneral('shu_011', '刘禅', '蜀', 3, [{ name: '享乐', description: '受到伤害时候，同区域相邻的目标也会受到1点伤害' }, { name: '放权', description: '回合限1次，放弃移动和攻击，使一名其他角色的技能释放限制次数+1' }]),
  createGeneral('shu_012', '卧龙诸葛亮', '蜀', 3, ['八阵', { name: '火计', description: '限定技，对一名受伤角色造成2点伤害' }, SK_KANPO]),
  createGeneral('shu_013', '庞统', '蜀', 3, [{ name: '连环', description: '回合限1次，选择一名角色，使其直到下个己方玩家回合前被压制' }, { name: '涅槃', description: '限定技，当你被击杀时，体力值回复到3点，获得1、锁定技，受到的远程伤害+1；2、从“看破”、“八卦”、“火计”选择一名技能获得。' }]),
  createGeneral('shu_014', '徐庶', '蜀', 3, [{ name: '举荐', description: '限定技：你可以失去X点体力，令己方玩家从武将池上方翻开（2xX）张牌，选择其中x张加入手卡' }, { name: '无言', description: '锁定技：你因技能受到的伤害或回复量变为0' }]),
  createGeneral('shu_015', '马谡', '蜀', 3, [{ name: '心战', description: '回合限1次，若有一名其他玩家控制三名及以上角色，可以弃置1张手牌，使其中一名角色失去1点体力' }, { name: '挥泪', description: '锁定技：死亡时，击杀你的目标失去所有护甲' }]),
  createGeneral('shu_016', '关兴张苞', '蜀', 4, ['父魂']),
  createGeneral('shu_017', '刘封', '蜀', 4, [{ name: '陷嗣', description: '回合结束，若你回合内没有进行过攻击，流失1点体力，同一区域内的其他角色进行攻击后，你可以对其攻击目标也进行一次攻击。' }]),
  createGeneral('shu_018', '关平', '蜀', 4, [SK_LONGYIN]),
  createGeneral('shu_019', '廖化', '蜀', 4, ['当先', SK_FULI]),
  createGeneral('shu_020', '马良', '蜀', 3, [{ name: '自书', description: '锁定技，你获得的护甲会在回合结束失去' }, '白眉']),
  createGeneral('shu_021', '祝融', '蜀', 4, [{ name: '巨象', description: '若本回合没有进行移动，则回合结束前近战攻击力+1' }, SK_LIEREN]),
  createGeneral('shu_022', '孟获', '蜀', 4, [{ name: '祸首', description: '登场时，可以对任意一个区域内的所有目标造成1点伤害' }, { name: '再起', description: '你进行补给后，所在同一区域的其他角色回复你补给回复量的一半（向下取整）' }]),
];

// 吴势力 - 界限突破标准包
const wuGenerals: General[] = [
  createGeneral('wu_001', '孙权', '吴', 4, [{ name: '制衡', description: '回合限1次，可以弃置任意己方玩家手牌和己方角色上的护甲，从卡牌池/武将池摸共计等量的牌' }, '救援']),
  createGeneral('wu_002', '甘宁', '吴', 4, [{ name: '奇袭', description: '回合限1次，可以弃置1手牌，弃对方1手牌或场上任一其他角色的2点护甲' }]),
  createGeneral('wu_003', '吕蒙', '吴', 4, [{ name: '克己', description: '回合结束时，如你没有进行过攻击，可以撤退一名区域。' }]),
  createGeneral('wu_004', '黄盖', '吴', 4, [SK_KUROU, { name: '诈降', description: '你流失体力后，可以选择一名其他角色流失1点体力' }]),
  createGeneral('wu_005', '周瑜', '吴', 3, [SK_YINGZI, { name: '反间', description: '限定技，使全场任意名角色流失1点体力' }]),
  createGeneral('wu_006', '大乔', '吴', 3, [{ name: '国色', description: '当你所在区域存在其他角色时，你无法被选择为攻击目标' }, { name: '流离', description: '你死亡时，可以使一名其他角色也承受本次伤害' }]),
  createGeneral('wu_007', '陆逊', '吴', 3, [{ name: '谦逊', description: '锁定技，同一区域内存在其他角色，则你受到的伤害-1' }, SK_LIANYING]),
  createGeneral('wu_008', '孙尚香', '吴', 3, [SK_JIEYIN, SK_XIAOJI]),
  createGeneral('wu_009', '小乔', '吴', 3, [{ name: '天香', description: '当你受到伤害或流失体力时，可以使一名其他角色回复1点体力' }, { name: '红颜', description: '锁定技，回合结束，你流失1点体力' }]),
  createGeneral('wu_010', '太史慈', '吴', 4, [{ name: '天义', description: '回合限1次，己方角色受到伤害后，你可以对伤害来源进行1次攻击' }]),
  createGeneral('wu_011', '周泰', '吴', 4, [{ name: '不屈', description: '锁定技，你受到伤害-1，其他角色无法攻击其同一区域的其他角色' }, { name: '奋激', description: '死亡时，使一名己方角色撤退一名区域。' }]),
  createGeneral('wu_012', '鲁肃', '吴', 3, [{ name: '好施', description: '放置时，己方玩家抽2张牌，如有装备牌则将使用其中装备牌为一名其他玩家叠甲' }, SK_DIMENG]),
  createGeneral('wu_013', '张昭张纮', '吴', 3, ['直谏', '固政']),
  createGeneral('wu_014', '凌统', '吴', 4, [{ name: '旋风', description: '回合限1次，当你叠甲或失去护甲时，其对近战区域的任意名角色造成1点伤害' }]),
  createGeneral('wu_015', '徐盛', '吴', 4, [{ name: '破军', description: '你近战攻击体力值大于等于你的角色后，其撤退一名区域' }]),
  createGeneral('wu_016', '孙策', '吴', 4, [SK_JIANG_ANG, { name: '魂姿', description: '体力值为1时，弃置1张手牌，回复1点体力，获得技能「英魂」「英姿」' }]),
  createGeneral('wu_017', '吕范', '吴', 3, ['调度', '典财']),
  createGeneral('wu_018', '步练师', '吴', 3, ['安恤', SK_ZHUIYI]),
  createGeneral('wu_019', '诸葛恪', '吴', 3, ['傲才', '名君']),
  createGeneral('wu_020', '丁奉', '吴', 4, [{ name: '短兵', description: '可以选择将近战攻击力修改为1伤害，近战攻击时候对同一区域内另一名角色也造成伤害' }, SK_FENXUN]),
  createGeneral('wu_021', '吴国太', '吴', 3, [{ name: '甘露', description: '其他角色回合前，你可以弃1张手牌，使一名角色暂时获得己方场上一名角色的所有护甲直到该本回合结束。' }, SK_BUYI]),
];

// 群势力 - 仅保留原本势力即为"群"的将领
const qunGenerals: General[] = [
  createGeneral('qun_001', '华佗', '群', 3, [{ name: '急救', description: '其他角色被攻击前，你可以使用2张手牌在攻击开始前给该角色补给1点体力' }, '青囊']),
  createGeneral('qun_002', '吕布', '群', 5, [{ name: '无双', description: '近战伤害+1' }]),
  createGeneral('qun_003', '貂蝉', '群', 3, [{ name: '离间', description: '回合限1次，弃2手牌使两名其他相邻的角色进行「决斗」，由你选择发起者。' }, '闭月']),
  createGeneral('qun_004', '董卓', '群', 8, [{ name: '酒池', description: '①移动后本回合所有攻击力-1。②补给回复量+1' }, SK_ROULIN, SK_BENGHUAI]),
  createGeneral('qun_005', '袁绍', '群', 4, [{ name: '乱击', description: '你可以弃置2相同花色（武将牌视为无花色）的手牌，对你近战和远程区域所有目标造成1点伤害' }]),
  createGeneral('qun_006', '颜良文丑', '群', 4, ['双雄']),
  createGeneral('qun_007', '张角', '群', 3, ['雷公', { name: '鬼道', description: '锁定技，所有玩家的手牌视为黑色' }]),
  createGeneral('qun_008', '于吉', '群', 3, [{ name: '蛊惑', description: '回合限1次，你可以选择一张手牌，令任意名其他玩家猜测手牌类型，如其猜错，你使其一名角色流失1点体力，如其猜对，你流失1点体力' }]),
  createGeneral('qun_009', '公孙瓒', '群', 4, [{ name: '义从', description: '你移动时，可使同一区域一名角色与你一起移动' }]),
  createGeneral('qun_010', '庞德', '群', 4, [{ name: '马术', description: '你每回合可以额外进行一次移动' }, SK_MENGJIN]),
  createGeneral('qun_011', '袁术', '群', 4, [{ name: '妄尊', description: '锁定技：死亡时，对己方营地造成一点伤害' }, { name: '同疾', description: '当你被补给，同一区域其他角色也均回复1点体力，当你受到伤害，同一区域其他角色均受到1点伤害' }]),
  createGeneral('qun_012', '蔡文姬', '群', 3, [{ name: '悲歌', description: '回合限一次，己方角色被攻击后，你可以弃1张手牌，若为黑色，你与伤害来源角色一起流失1点体力，若为红色，你流失1点体力，己方该角色回复1点体力' }, SK_DUANCHANG]),
  createGeneral('qun_013', '贾诩', '群', 3, [{ name: '帷幕', description: '你受到的技能伤害-1，己方回合无法被选择为攻击目标' }, { name: '乱武', description: '限定技，本使所有玩家场上所有角色按顺序马上发动一次攻击，若没有进行攻击，则流失1点体力' }, { name: '完杀', description: '限定技，使一名其他角色无法被补给' }]),
  createGeneral('qun_014', '左慈', '群', 3, [{ name: '化身', description: '你受到同一势力的攻击伤害-1，回合限一次，你近战攻击或被近战攻击后，转变自己势力与该角色相同' }, '新生']),
  createGeneral('qun_015', '陈宫', '群', 3, [SK_MINGCE, { name: '智迟', description: '锁定技，你的所有攻击力-2，你在己方回合外受到伤害后，直到己方下个回合前受到的所有伤害为0。' }]),
  createGeneral('qun_016', '高顺', '群', 4, [{ name: '陷阵', description: '若你所在区域没有其他角色，你的近战攻击无视防具且伤害+1' }, { name: '禁酒', description: '锁定技，你不能被补给。' }]),
];

// 晋势力
const jinGenerals: General[] = [
  createGeneral('jin_001', '司马懿', '晋', 3, ['巧变', '大权']),
  createGeneral('jin_002', '司马师', '晋', 3, ['鹰视', '夺嫡']),
  createGeneral('jin_003', '司马昭', '晋', 4, ['赵染', SK_SIDI]),
  createGeneral('jin_004', '贾充', '晋', 3, [SK_WEIWO, '矫诏']),
  createGeneral('jin_005', '张春华', '晋', 3, [SK_HUIYAN, '秘置']),
  createGeneral('jin_006', '钟会', '晋', 4, [{ name: '权计', description: '受到伤害后，你移出场外（调离）直到己方下个回合开始，对伤害来源造成1点伤害' }, { name: '自立', description: '锁定技，当你加入场上（回归）时，对同一区域内的其他角色造成1点伤害' }]),
  createGeneral('jin_007', '邓艾', '晋', 4, [SK_TUNTIAN_JIN, { name: '凿险', description: '限定技，你可以对一名其他角色造成1点伤害，若其在营地区域则造成3点伤害' }]),
  createGeneral('jin_008', '王元姬', '晋', 3, [SK_YINGHUI, SK_SONGWEI]),
  createGeneral('jin_009', '杜预', '晋', 4, [SK_TUOLUE, SK_POZHU]),
  createGeneral('jin_010', '羊祜', '晋', 3, [SK_QINGDE, SK_KENHUANG]),
  createGeneral('jin_011', '乐綝', '晋', 4, [SK_FENWEI, SK_LINZHEN]),
  createGeneral('jin_012', '文鸯', '晋', 4, [SK_TONGMING, SK_FENGYONG]),
  createGeneral('jin_013', '贾南风', '晋', 3, ['乱政', SK_LUSHA]),
  createGeneral('jin_014', '司马炎', '晋', 4, [SK_BINGTUN, SK_FENGSHANG]),
  createGeneral('jin_015', '诸葛诞', '晋', 4, ['举兵', SK_SIJIE]),
];

export const allGenerals: General[] = [
  ...weiGenerals,
  ...shuGenerals,
  ...wuGenerals,
  ...qunGenerals,
  ...jinGenerals,
  // v2.9.28 读法㈁：转换表里官方名册还没有的那一批将，**排在最后追加**。
  // 位置是有意的：名册前面那 96 张的次序一个字不许动，全库靠"第一张满足条件的卡"
  // 定位样本的测试才不会随这批内容一起漂。
  ...SHEET_GENERALS,
];

/** Canonical faction order — shared by the AI battle seat picker and reports. */
export const allFactions: Faction[] = ['魏', '蜀', '吴', '群', '晋'];

export const factionColors: Record<Faction, string> = {
  '魏': '#2563eb', // 蓝色
  '蜀': '#dc2626', // 红色
  '吴': '#16a34a', // 绿色
  '群': '#eab308', // 黄色
  '晋': '#9333ea', // 紫色
};

export const factionBgColors: Record<Faction, string> = {
  '魏': '#1e40af',
  '蜀': '#991b1b',
  '吴': '#166534',
  '群': '#a16207',
  '晋': '#6b21a8',
};

export const factionLightColors: Record<Faction, string> = {
  '魏': '#dbeafe',
  '蜀': '#fee2e2',
  '吴': '#dcfce7',
  '群': '#fef9c3',
  '晋': '#f3e8ff',
};

export function getGeneralsByFaction(faction: Faction): General[] {
  return allGenerals.filter(g => g.faction === faction);
}
