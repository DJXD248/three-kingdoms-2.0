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

function drawPayload(state: GameState): Record<string, unknown> | undefined {
  const draw = state.engineState.drawState;
  if (!draw) return undefined;
  const player = state.engineState.players.find(p => p.id === draw.playerId);
  const total = Math.max(0, Math.floor(draw.totalCards));
  const maxFromPool = Math.min(total, Array.isArray(player?.generalPool) ? player!.generalPool.length : 0);
  return { fromGeneralPool: maxFromPool, reason: draw.reason };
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
    const s = store.getState();
    const p = drawPayload(s);
    if (!p) return null;
    const total = Math.max(0, Math.floor(s.engineState.drawState?.totalCards ?? 0));
    const requestedGeneral = Math.min(Math.max(0, Math.floor(fromPool)), Number(p.fromGeneralPool) || 0);
    return action('DRAW', getMyNetSeat() ?? 0, {
      fromGeneralPool: requestedGeneral,
      fromCardPool: total - requestedGeneral,
      reason: p.reason,
    });
  }, true);
  wrap('confirmDraw', () => action('CONFIRM_DRAW', getMyNetSeat() ?? 0, { reason: store.getState().drawContext?.reason }), false);
  wrap('resolvePendingDrawLoss', () => action('RESOLVE_BASE_LOSS', getMyNetSeat() ?? 0, { reason: store.getState().drawContext?.reason }), false);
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
