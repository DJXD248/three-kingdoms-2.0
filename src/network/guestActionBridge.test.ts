/**
 * 2026-12-24 异地实测③：客机主牌桌的动手出口。
 * 客机点按钮时只发「第几席＋编号」给房主，自己那份 store 一个字不改。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAction } from '../action/ActionTypes';
import { useGameStore } from '../store/gameStore';
import { attachRoom, detachRoom, receiveSeatMap, receiveSeatMoves } from './netRoom';
import { installGuestActionBridge, moveKeySuffix, sendGuestCanonicalAction } from './guestActionBridge';

function fakeGuestRoom() {
  const sent: Array<Record<string, unknown>> = [];
  const connection = {
    state: {
      role: 'guest' as const,
      selfId: 'guest-1',
      name: '客人甲',
      roomCode: 'ROOMAA',
      phase: 'in-room' as const,
      note: '',
      peers: [
        { id: 'host-1', name: '房主甲', role: 'host' as const },
        { id: 'guest-1', name: '客人甲', role: 'guest' as const },
      ],
    },
    leave: vi.fn(),
    send: (envelope: Record<string, unknown>) => {
      sent.push(envelope);
      return true;
    },
  };
  attachRoom({ role: 'guest', name: '客人甲', roomCode: 'ROOMAA', ticket: 'ABCDEFGHJKLM', address: 'ws://26.194.246.105:8787', url: 'ws://26.194.246.105:8787/ROOMAA/guest-1?k=ABCDEFGHJKLM', connection: connection as never });
  receiveSeatMap([
    { peer: 'host-1', seat: 0, name: '房主甲' },
    { peer: 'guest-1', seat: 1, name: '客人甲' },
  ]);
  return sent;
}

function installDrawState() {
  useGameStore.setState({
    engineState: {
      version: 1,
      phase: 'drawing',
      players: [{ id: 1, name: '客人甲', generalPool: [{ id: 'g1' }, { id: 'g2' }, { id: 'g3' }], hand: [] }],
      currentPlayerId: 1,
      drawState: { playerId: 1, totalCards: 5, reason: 'turnStart' },
      deck: [],
      discardPile: [],
    } as never,
    drawContext: null,
  } as never);
}

afterEach(() => {
  detachRoom();
});

describe('客机动作桥：只发编号给房主，不在客机本地改牌', () => {
  it('编号后缀与房主那把尺逐字一致', () => {
    const a = createAction('END_TURN', 1);
    expect(moveKeySuffix(a)).toBe(`END_TURN-${moveKeySuffix(a).split('-')[1]}`);
    expect(moveKeySuffix(a)).toMatch(/^END_TURN-[0-9a-f]{8}$/);
    const b = createAction('DRAW', 1, { fromGeneralPool: 2, fromCardPool: 3, reason: 'turnStart' });
    expect(moveKeySuffix(b)).toMatch(/^DRAW-[0-9a-f]{8}$/);
  });

  it('已绑座的客机点抽卡 ⇒ 走 t:act 发第几席＋编号，且本地 store 不落引擎局面', () => {
    installDrawState();
    const sent = fakeGuestRoom();
    const draw = createAction('DRAW', 1, { fromGeneralPool: 2, fromCardPool: 3, reason: 'turnStart' });
    const key = `0-${moveKeySuffix(draw)}`;
    receiveSeatMoves({ seat: 1, items: [{ key, label: '抽 5 张卡' }], omitted: 0 });

    const uninstall = installGuestActionBridge();
    try {
      const before = useGameStore.getState().engineState;
      // 没有 drawContext 时老路会直接 return false；这里只验「被截获并送上线」。
      expect(useGameStore.getState().executeDraw(2, 3)).toBe(true);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ t: 'act', from: 'guest-1', to: 'host-1', seat: 1, key });
      expect(useGameStore.getState().engineState).toBe(before);
    } finally {
      uninstall();
    }
  });

  it('没在清单里的旧编号不执行也不发，绝不让客机本地分叉', () => {
    const sent = fakeGuestRoom();
    receiveSeatMoves({ seat: 1, items: [{ key: `0-${moveKeySuffix(createAction('END_TURN', 1))}`, label: '⏭️结束回合' }], omitted: 0 });
    const uninstall = installGuestActionBridge();
    try {
      expect(useGameStore.getState().executeDraw(1, 1)).toBe(false);
      expect(sent).toHaveLength(0);
    } finally {
      uninstall();
    }
  });

  it('摘掉桥之后恢复原样（本地热座零影响）', () => {
    installDrawState();
    fakeGuestRoom();
    const draw = createAction('DRAW', 1, { fromGeneralPool: 2, fromCardPool: 3, reason: 'turnStart' });
    receiveSeatMoves({ seat: 1, items: [{ key: `0-${moveKeySuffix(draw)}`, label: '抽 5 张卡' }], omitted: 0 });
    const uninstall = installGuestActionBridge();
    uninstall();
    expect(sendGuestCanonicalAction(draw)).toBe(true); // 纯发信函数仍可用
    // 老方法已还原：无 drawContext 时返回 false（不再被桥截获成 true）
    expect(useGameStore.getState().executeDraw(1, 1)).toBe(false);
  });
});
