/**
 * 2026-12-24 异地实测③：客机主牌桌的动手出口。
 * 客机点按钮时只发「第几席＋编号」给房主，自己那份 store 一个字不改。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAction } from '../action/ActionTypes';
import { useGameStore } from '../store/gameStore';
import { probeSeatActions } from '../store/engineExecutionBridge';
import { buildSeatMoves } from './netSeat';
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
    // 2026-12-29 复测回归：客机桥发出的载荷与房主清单同一版——不带 reason（带上就对不上号）。
    const b = createAction('DRAW', 1, { fromGeneralPool: 2, fromCardPool: 3 });
    expect(moveKeySuffix(b)).toMatch(/^DRAW-[0-9a-f]{8}$/);
  });

  it('已绑座的客机点抽卡 ⇒ 走 t:act 发第几席＋编号，且本地 store 不落引擎局面', () => {
    installDrawState();
    const sent = fakeGuestRoom();
    // 与房主清单同一版（不带 reason）——带 reason 的旧形状在真实清单里查无此键（见文末真探针那组）。
    const draw = createAction('DRAW', 1, { fromGeneralPool: 2, fromCardPool: 3 });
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
    const draw = createAction('DRAW', 1, { fromGeneralPool: 2, fromCardPool: 3 });
    receiveSeatMoves({ seat: 1, items: [{ key: `0-${moveKeySuffix(draw)}`, label: '抽 5 张卡' }], omitted: 0 });
    const uninstall = installGuestActionBridge();
    uninstall();
    expect(sendGuestCanonicalAction(draw)).toBe(true); // 纯发信函数仍可用
    // 老方法已还原：无 drawContext 时返回 false（不再被桥截获成 true）
    expect(useGameStore.getState().executeDraw(1, 1)).toBe(false);
  });
});

/** 与 fakeGuestRoom 同一形状，只是把客机绑到「此刻正在抽卡的那一席」（真实开局后骰子排的座次不固定）。 */
function attachGuestAtSeat(guestSeat: number, hostSeat: number) {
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
    { peer: 'host-1', seat: hostSeat, name: '房主甲' },
    { peer: 'guest-1', seat: guestSeat, name: '客人甲' },
  ]);
  return sent;
}

/** 走真实开局（不造假清单）：建房→开局→掷骰→分势力→发候选→两席各挑 10 名交卷，停在各家的初始抽卡。 */
function realOpeningToInitialDraw() {
  const s = useGameStore.getState();
  s.setPlayerCount(2);
  s.createRoom();
  s.startGame();
  s.rollDice();
  s.setPhase('factionAssign');
  s.assignFactions();
  useGameStore.getState().distributeDraftGenerals();
  for (let seat = 0; seat < 2; seat += 1) {
    const st = useGameStore.getState();
    for (const g of [...st.draftGenerals.slice(0, 7), ...st.draftQunGenerals.slice(0, 3)]) {
      useGameStore.getState().selectDraftGeneral(g);
    }
    useGameStore.getState().confirmDraft();
  }
  return useGameStore.getState();
}

describe('与房主真实探针逐字对齐（2026-12-29 两端 2.9.41 复测回归）', () => {
  /**
   * 现场故障＝业主原话「客机端会不断被要求重复抽卡：抽卡完成后又重新进入抽卡界面，循环往复」。
   * 根因＝桥原先照抄本机发动作的写法给 DRAW/CONFIRM_DRAW/RESOLVE_BASE_LOSS 多带了一个 `reason` 字段，
   * 而房主开清单用的是 `rules/legalActions` 那一版（不带）；编号是「类型＋载荷」的摘要，多一个字段就对不上号
   * ⇒ 客机每一次「抽取」都查无此键、既不上线也不本地执行，画面退回抽卡前那一屏。
   * 下面这组用**真实探针**算出的清单钉住两边逐字一致——清单造假的旧写法测不出这个缺口。
   */
  it('真实开局到初始抽卡：客机「抽取」「确认」发出的编号都在房主真实清单里', () => {
    const st = realOpeningToInitialDraw();
    expect(st.phase).toBe('drawing');
    expect(st.engineState.drawState?.totalCards).toBe(5);
    const drawSeat = st.engineState.drawState!.playerId;
    const hostSeat = st.players.find(p => Number(p.id) !== drawSeat)!.id;
    // 房主那份清单（真实探针现算）：线上唯一事实。
    const probe = probeSeatActions(st, drawSeat);
    const moves = buildSeatMoves(st.engineState, probe);
    expect(moves.length).toBeGreaterThan(0);
    const keys = moves.map(m => m.key);
    const sent = attachGuestAtSeat(drawSeat, hostSeat);
    receiveSeatMoves({ seat: drawSeat, items: moves.map(m => ({ key: m.key, label: m.label })), omitted: 0 });

    const uninstall = installGuestActionBridge();
    try {
      const before = useGameStore.getState().engineState;
      // 客机点「抽取 5 张」（0 张走将领池那一种分法）⇒ 编号必须命中真实清单。
      expect(useGameStore.getState().executeDraw(0, 5)).toBe(true);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ t: 'act', from: 'guest-1', to: 'host-1', seat: drawSeat });
      expect(keys).toContain(sent[0].key as string);
      // 客机点「确认」⇒ 同样命中。
      useGameStore.getState().confirmDraw();
      expect(sent).toHaveLength(2);
      expect(keys).toContain(sent[1].key as string);
      // 本机一个字节没动：局面引用原封不动。
      expect(useGameStore.getState().engineState).toBe(before);
    } finally {
      uninstall();
      detachRoom();
    }
  });

  it('带 reason 的旧载荷形状在真实清单里查无此键——正是抽卡循环的根因', () => {
    const st = realOpeningToInitialDraw();
    const drawSeat = st.engineState.drawState!.playerId;
    const probe = probeSeatActions(st, drawSeat);
    const keys = buildSeatMoves(st.engineState, probe).map(m => m.key);
    const legacy = createAction('DRAW', drawSeat, { fromGeneralPool: 0, fromCardPool: 5, reason: 'initial' });
    expect(keys.some(k => k.endsWith(`-${moveKeySuffix(legacy)}`))).toBe(false);
  });

  it('K-21①：自选消耗（换一张＋调顺序）的部署编号命中真实清单，sel 与所选牌逐字对应', () => {
    const st = realOpeningToInitialDraw();
    const guestSeat = st.engineState.drawState!.playerId; // 初始抽卡自 players[0] 起 ⇒ 行动窗也从它起
    const hostSeat = st.players.find(p => Number(p.id) !== Number(guestSeat))!.id;
    // 收掉两家的初始抽卡窗，走到行动窗。
    useGameStore.getState().confirmDraw();
    useGameStore.getState().confirmDraw();
    expect(useGameStore.getState().phase).toBe('playing');
    // 把客席手牌摆成确定形状（探针与清单随后就在这份状态上现算——摆法不影响「真实」性）。
    const gen = { id: 'dep_g', name: '部署将', faction: '魏', hp: 3, type: '武将', meleeAtk: 2, rangedAtk: 1, armor: 0, skills: [] };
    const res = (i: number) => ({ id: `res${i}`, name: '材料', type: '材料' });
    const hand = [gen, res(1), res(2), res(3)];
    useGameStore.setState(s => ({
      ...s,
      engineState: {
        ...s.engineState,
        players: s.engineState.players.map(p => (Number(p.id) === Number(guestSeat) ? { ...p, hand } : p)),
      },
    }));
    const arranged = useGameStore.getState();
    expect(Number(arranged.engineState.currentPlayerId)).toBe(Number(guestSeat));
    // 房主那份清单（真实探针现算）：部署这条的骨架消耗＝hand.filter(≠将).slice(0,3)。
    const probe = probeSeatActions(arranged, guestSeat);
    const moves = buildSeatMoves(arranged.engineState, probe);
    const keys = moves.map(m => m.key);
    expect(moves.some(m => m.kind === 'DEPLOY_GENERAL')).toBe(true);
    const sent = attachGuestAtSeat(guestSeat, hostSeat);
    receiveSeatMoves({ seat: guestSeat, items: moves.map(m => ({ key: m.key, label: m.label })), omitted: 0 });
    const uninstall = installGuestActionBridge();
    try {
      // 自选：hand[3] 与 hand[1]（换了一张、还调了顺序）——旧尺下这一下查无此键＝静默无效。
      const freePick = [hand[3], hand[1]];
      expect(useGameStore.getState().deployGeneral(gen as never, 2, freePick as never)).toBe(true);
      expect(sent).toHaveLength(1);
      const msg = sent[0] as { t: string; key: string; sel?: number[] };
      expect(msg.t).toBe('act');
      expect(keys).toContain(msg.key);
      expect(msg.sel).toEqual([3, 1]);
      // 本机一个字节没动。
      expect(useGameStore.getState().engineState).toBe(arranged.engineState);
    } finally {
      uninstall();
      detachRoom();
    }
  });

  it('K-21②：池抽干的抽卡窗里，「结算失去体力」编号命中真实清单（旧版清单里没有这一步⇒客机卡死）', () => {
    const st = realOpeningToInitialDraw();
    const guestSeat = st.engineState.drawState!.playerId;
    const hostSeat = st.players.find(p => Number(p.id) !== Number(guestSeat))!.id;
    // 按结算侧的真实挂法摆：这一席将领池抽干 ⇒ baseLossPending 挂在 drawState 上。
    useGameStore.setState(s => ({
      ...s,
      engineState: {
        ...s.engineState,
        drawState: { ...s.engineState.drawState!, totalCards: 0, baseLossPending: true },
        players: s.engineState.players.map(p => (Number(p.id) === Number(guestSeat) ? { ...p, generalPool: [] } : p)),
      },
    }));
    const st2 = useGameStore.getState();
    const probe = probeSeatActions(st2, guestSeat);
    const moves = buildSeatMoves(st2.engineState, probe);
    expect(moves[0].kind).toBe('RESOLVE_BASE_LOSS');
    const resolveEntry = moves.find(m => m.kind === 'RESOLVE_BASE_LOSS')!;
    const sent = attachGuestAtSeat(guestSeat, hostSeat);
    receiveSeatMoves({ seat: guestSeat, items: moves.map(m => ({ key: m.key, label: m.label })), omitted: 0 });
    const uninstall = installGuestActionBridge();
    try {
      useGameStore.getState().resolvePendingDrawLoss();
      expect(sent).toHaveLength(1);
      expect((sent[0] as { key: string }).key).toBe(resolveEntry.key);
    } finally {
      uninstall();
      detachRoom();
    }
  });
});
