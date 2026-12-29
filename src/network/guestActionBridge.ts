/**
 * 客机动手的唯一出口（2026-12-24 异地实测③）。
 *
 * 在此之前，客机主牌桌的十四个入口全都直接改客机自己的 store，房主那台机器根本收不到；
 * 而房主那台机器的按钮又没按席位锁，于是变成「房主替两个席位点、客机只看着自己那局」。
 *
 * 这一层做的是把客机界面那十四个入口**翻回 canonical 动作**，按房主发来的席位清单
 * （`getSeatMoves`）查到编号，再走既有的 `t:'act'` 通道交给房主验合法性并执行。
 * 客机这边一条牌都不自己改；下一份指名快照回来，画面就和房主逐字一致。
 *
 * 判据：只在「我是客人 + 已绑到某一席 + 房主发过清单」时才截获；本地热座、房主那台机器、
 * 没绑座的纯观战一律原样走老路，行为零改动。
 */
import { createAction, type ActionType, type GameAction } from '../action/ActionTypes';
import type { GameCard } from '../data/cards';
import type { General } from '../data/generals';
import { getReactionAsk } from '../skills/reactionChain';
import { useGameStore } from '../store/gameStore';
import type { GameState } from '../store/gameStoreTypes';
import type { Position } from '../store/gameStoreTypes';
import { getActiveRoom, getMyNetSeat, getSeatMoves } from './netRoom';
import { canonicalPayload, fnv1a } from './netSeat';

/** 编号的后半截：与清单里 `${index}-${type}-${hash}` 对照，不需要知道自己在第几条。 */
export function moveKeySuffix(action: GameAction): string {
  return `${action.type}-${fnv1a(canonicalPayload(action.payload ?? null))}`;
}

export function sendGuestCanonicalAction(action: GameAction): boolean {
  const room = getActiveRoom();
  if (!room || room.role !== 'guest') return false;
  const seat = getMyNetSeat();
  if (seat === null) return false;
  const moves = getSeatMoves();
  if (!moves || moves.seat !== seat) return false;
  const suffix = moveKeySuffix(action);
  const key = moves.items.find(item => item.key.endsWith(`-${suffix}`))?.key;
  if (!key) return false;
  const hostId = room.connection.state.peers.find(p => p.role === 'host')?.id;
  if (!hostId) return false;
  return room.connection.send({
    t: 'act',
    from: room.connection.state.selfId,
    to: hostId,
    seat,
    key,
  });
}

function action(type: ActionType, seat: number, payload?: unknown): GameAction {
  return createAction(type, seat, payload);
}

/**
 * ⚠️ 载荷形状必须与房主开清单的那套枚举（`rules/legalActions.ts` 的 `getLegalActions`）**逐字一致**。
 * 清单编号是「动作类型＋载荷」的摘要（`netSeat.canonicalPayload`），多一个字段、少一个字段都对不上号：
 * 对不上 ⇒ 这一步既不上线也不在本地执行，客机那颗按钮就像没点过一样。
 *
 * 2026-12-29 两端 2.9.41 复测（业主原话「客机端会不断被要求重复抽卡：抽卡完成后又重新进入抽卡界面，
 * 循环往复」）：这里原先照抄了**本机**发动作的写法（`engineSteps` 的 `executeCanonicalDraw`／`confirmDrawStep`
 * 都带一个 `reason`），而房主清单里的抽卡三步是 `getLegalActions` 那一版——
 * `DRAW` 只有 `fromGeneralPool`／`fromCardPool` 两个数、`CONFIRM_DRAW` 与 `RESOLVE_BASE_LOSS` 不带载荷。
 * 于是客机每一次「抽取」都在清单里找不到自己的编号，`executeDraw` 返回 false，画面退回抽卡前那一屏。
 * 这一层只认清单那一版；两边是否仍一致由 `guestActionBridge.test.ts` 拿**真实探针**算出的清单钉着。
 */
function drawSplit(s: GameState): { maxFromPool: number; total: number } | null {
  const draw = s.engineState.drawState;
  if (!draw) return null;
  const player = s.engineState.players.find(p => p.id === draw.playerId);
  const total = Math.max(0, Math.floor(draw.totalCards));
  const maxFromPool = Math.min(total, Array.isArray(player?.generalPool) ? player!.generalPool.length : 0);
  return { maxFromPool, total };
}

/** 把客机那十四个入口临时包起来；返回还原函数，断线/卸载即摘掉。 */
export function installGuestActionBridge(): () => void {
  const store = useGameStore;
  const original = store.getState();
  const patch: Partial<GameState> = {};

  const wrap = <K extends keyof GameState>(name: K, make: (...args: any[]) => GameAction | null, returnsBoolean: boolean) => {
    const fn = (original[name] as (...args: any[]) => any).bind(original);
    (patch as Record<string, unknown>)[name as string] = (...args: any[]) => {
      const room = getActiveRoom();
      if (!room || room.role !== 'guest') return fn(...args);
      const seat = getMyNetSeat();
      if (seat === null) return fn(...args);
      const act = make(...args);
      if (!act) return returnsBoolean ? false : undefined;
      if (sendGuestCanonicalAction(act)) return returnsBoolean ? true : undefined;
      // 已绑座却没在清单里找到这一步：绝不在客机本地改牌（那会与房主分叉），静默等下一份清单。
      return returnsBoolean ? false : undefined;
    };
  };

  wrap('executeDraw', (fromPool: number) => {
    const split = drawSplit(store.getState());
    if (!split) return null;
    const requestedGeneral = Math.min(Math.max(0, Math.floor(fromPool)), split.maxFromPool);
    // 与清单同一版：只有两个数，不带 reason。
    return action('DRAW', getMyNetSeat() ?? 0, {
      fromGeneralPool: requestedGeneral,
      fromCardPool: split.total - requestedGeneral,
    });
  }, true);
  // 与清单同一版：这两步不带载荷。
  wrap('confirmDraw', () => action('CONFIRM_DRAW', getMyNetSeat() ?? 0), false);
  wrap('resolvePendingDrawLoss', () => action('RESOLVE_BASE_LOSS', getMyNetSeat() ?? 0), false);
  wrap('deployGeneral', (general: General, slot: number, consumeCards: (General | GameCard)[]) =>
    action('DEPLOY_GENERAL', getMyNetSeat() ?? 0, { general, slot, consumeCards }), true);
  wrap('moveGeneral', (generalId: string, target: Position, consumeCard?: General | GameCard) =>
    action('MOVE_GENERAL', getMyNetSeat() ?? 0, { generalId, target, consumeCard }), false);
  wrap('attackTarget', (attackerId: string, targetId: string, ranged: boolean, consumeCard?: General | GameCard) =>
    action('ATTACK', getMyNetSeat() ?? 0, { attackerId, targetId, ranged, consumeCard: consumeCard ?? null }), false);
  wrap('supplyGeneral', (generalId: string, cards: (General | GameCard)[]) =>
    action('SUPPLY', getMyNetSeat() ?? 0, { generalId, consumeCards: cards }), false);
  wrap('armGeneral', (generalId: string, armorCards: GameCard[]) =>
    action('EQUIP_ARMOR', getMyNetSeat() ?? 0, { generalId, armorCards }), true);
  wrap('activateTurnEndSkill', (skillId: string, generalId: string) =>
    action('ACTIVATE_SKILL', getMyNetSeat() ?? 0, { skillId, generalId }), true);
  wrap('activateReactionSkill', (skillId: string, generalId: string) =>
    action('ACTIVATE_SKILL', getMyNetSeat() ?? 0, { skillId, generalId }), true);
  wrap('skipReaction', () => action('SKIP_REACTION', getMyNetSeat() ?? 0, {
    nodeKey: getReactionAsk(store.getState().engineState)?.nodeKey,
  }), true);
  wrap('chooseOption', (optionIndex: number) => action('CHOOSE_OPTION', getMyNetSeat() ?? 0, {
    choiceKey: store.getState().engineState.pendingChoice?.key,
    optionIndex,
  }), true);
  wrap('endTurn', () => action('END_TURN', getMyNetSeat() ?? 0), false);
  wrap('surrender', () => action('SURRENDER', getMyNetSeat() ?? 0), false);

  store.setState(patch);
  return () => {
    const restore: Record<string, unknown> = {};
    for (const name of Object.keys(patch)) restore[name] = (original as unknown as Record<string, unknown>)[name];
    store.setState(restore as Partial<GameState>);
  };
}
