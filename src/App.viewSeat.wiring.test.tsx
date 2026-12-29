/**
 * 视角轴接线到底接通了没有——这一份钉的是**真屏幕**（v2.9.25 联机切片⑤）。
 *
 * `GameBoard.viewAxis.test.tsx` 证的是「把 `viewSeat` 交给牌桌，牌桌就只搬下面那一格」；
 * `netRoom.test.ts` 证的是「我这台机器坐第几席」那一句读得对。中间那一节——**没人把它俩连起来**——
 * 正好是本地/联机最容易接错的地方：接线一旦漏掉，牌桌永远收不到视角，客人那屏还是跟着
 * 轮到谁翻转，而两头的测试全都还是绿的。所以这里从 `App` 挂一次，走完整那条路。
 *
 * 三张场景按用户 2026-10-30 的三条读法各一枚：
 *  1. 联机、我这台机器绑在第 1 席、动手的是第 2 席 ⇒ 下面那一格是我的营地，动手轴一位不动；
 *  2. 本地（没开联机房）⇒ 逐字还是今天那帧画面（第 1 条：形状不许变）；
 *  3. 连了房但席位表里还没绑到我 ⇒ 不擅自翻转，照旧是那帧本地画面。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import App from './App';
import { useGameStore, type Player } from './store/gameStore';
import type { General } from './data/generals';
import type { EngineState } from './core/GameState';
import type { NetPeer } from './network/netProtocol';
import { attachRoom, detachRoom, receiveDraftList, receiveGuestSnapshot, receiveSeatMap } from './network/netRoom';

function seatPlayer(id: number, name: string, poolSize: number): Player {
  return {
    id, name, faction: '蜀', seatOrder: id, diceRoll: 10 + id,
    generalPool: Array.from({ length: poolSize }, () => ({}) as General),
    hand: [], fieldGenerals: [], graveyard: [],
    baseHp: 6, baseMaxHp: 6, isAlive: true, isSpectating: false, avatarGeneral: null,
    isAi: false,
  } as Player;
}

/** 两把椅子的牌桌，此刻**轮到第 2 席**；第 1 席将领池 2 张、第 2 席 0 张＝动手轴的读数。 */
function installTwoSeatTable() {
  const players = [seatPlayer(1, '房主甲', 2), seatPlayer(2, '客人甲', 0)];
  const engineState = {
    version: 1,
    phase: 'playing',
    timelinePhase: 'ACTION',
    players,
    currentPlayerId: 2,
    turn: 3,
    round: 2,
    deck: [],
    discardPile: [],
    drawState: null,
    rngState: { s: 4242 },
    metadata: { roomId: 'APPVIEWS1' },
  } as unknown as EngineState;
  act(() => {
    useGameStore.setState({
      // AI 司机在这份局面里没有椅子可坐（两席都是人），关掉它是为了这条定时器绝不
      // 在挂载期间替谁走一步——这一刀要看的是画面，不是谁动了。
      isTestMode: true,
      phase: 'playing',
      turnPhase: 'main',
      playerCount: 2,
      engineState,
      players,
      currentPlayerIndex: 1,
      currentRound: engineState.round,
      turnEndAsk: null,
      reactionWindow: null,
      pendingTurnTransition: null,
      drawContext: null,
      revealedDrawCards: [],
    } as Partial<ReturnType<typeof useGameStore.getState>>);
  });
}

function attachGuestRoom(selfId: string) {
  // K-19：桩里的空数组必须标 NetPeer[]，裸 [] 会被推成 never[]，随后
  // installGuestOpening 给 peers 赋值就是两例 TS2322（CI #456 两 test 岗现场红）。
  const connection = {
    state: { role: 'guest', selfId, name: '客人', roomCode: 'APPVIEWS', phase: 'in-room', note: '', peers: [] as NetPeer[] },
    leave: vi.fn(),
    send: vi.fn(() => true),
  };
  attachRoom({
    role: 'guest', name: '客人', roomCode: 'APPVIEWS', ticket: 'TK4TK4TK4TK4',
    address: 'ws://x', url: 'ws://x/APPVIEWS', connection: connection as never,
  });
  return connection;
}

/** 营地行按 DOM 顺序（先上后下）：最后一个就是画在正下方那一格。 */
function seatRows(container: HTMLElement): string[] {
  return [...container.querySelectorAll('span')]
    .map(s => (s.textContent ?? '').trim())
    .filter(t => /^(房主甲|客人甲)\(蜀/.test(t));
}
const poolButton = (container: HTMLElement) =>
  [...container.querySelectorAll('button')].map(b => (b.textContent ?? '').trim())
    .filter(t => t.startsWith('👤将领池(')).at(-1) ?? '';

afterEach(() => {
  cleanup();
  detachRoom();
});

describe('App 把视角轴接到牌桌上（切片⑤）', () => {
  it('联机、我绑在第 1 席：下面那一格换成我的营地，动手轴的读数一位不动', () => {
    installTwoSeatTable();
    attachGuestRoom('guest-1');
    // 把 selfId 绑在第 1 席（动手的是第 2 席）⇒ 两轴分开，这才看得出接线有没有接上。
    receiveSeatMap([
      { peer: 'host-1', seat: 2, name: '房主' },
      { peer: 'guest-1', seat: 1, name: '客人' },
    ]);
    const { container } = render(<App />);
    // 视角轴：第 1 席（房主甲）画在正下方，动手那一席被顶到上面。
    expect(seatRows(container)).toEqual(['客人甲(蜀)', '房主甲(蜀)']);
    // 动手轴：仍跟着第 2 席——这一条就是「两根轴不是一起搬走的」的屏幕级硬证。
    expect(poolButton(container)).toBe('👤将领池(0)');
  });

  it('本地游戏（没开联机房）：逐字还是今天那帧——下面就是动手那一格，那句「你的回合」在', () => {
    installTwoSeatTable();
    const { container } = render(<App />);
    expect(seatRows(container)).toEqual(['房主甲(蜀)', '客人甲(蜀) — 你的回合']);
    expect(poolButton(container)).toBe('👤将领池(0)');
  });

  it('连了房、席位表里还没绑到我：不擅自翻转，照旧是那帧本地画面', () => {
    installTwoSeatTable();
    attachGuestRoom('guest-9');
    receiveSeatMap([
      { peer: 'host-1', seat: 1, name: '房主' },
      { peer: 'guest-1', seat: 2, name: '客人' },
    ]);
    const { container } = render(<App />);
    expect(seatRows(container)).toEqual(['房主甲(蜀)', '客人甲(蜀) — 你的回合']);
  });
});

describe('联机席位闸：不是我这席的按钮不许点，手牌也不公开（2026-12-24 异地实测③④）', () => {
  it('房主屏在客人回合：全桌按钮锁住，客人手牌只显示「不公开」不露牌名', () => {
    const players = [seatPlayer(1, '房主甲', 2), seatPlayer(2, '客人甲', 0)];
    players[1].hand = [{ id: 'secret-1', name: '暗牌一号', type: '粮草' } as never];
    const engineState = {
      version: 1, phase: 'playing', timelinePhase: 'ACTION', players, currentPlayerId: 2,
      turn: 3, round: 2, deck: [], discardPile: [], drawState: null,
      rngState: { s: 4242 }, metadata: { roomId: 'APPLOCK' },
    } as unknown as EngineState;
    act(() => {
      useGameStore.setState({
        isTestMode: true, phase: 'playing', turnPhase: 'main', playerCount: 2,
        engineState, players, currentPlayerIndex: 1, currentRound: 2,
        turnEndAsk: null, reactionWindow: null, pendingTurnTransition: null,
        drawContext: null, revealedDrawCards: [],
      } as Partial<ReturnType<typeof useGameStore.getState>>);
    });
    const connection = {
      state: { role: 'host', selfId: 'host-1', name: '房主甲', roomCode: 'APPLOCK', phase: 'in-room', note: '', peers: [] },
      leave: vi.fn(),
      send: vi.fn(() => true),
    };
    attachRoom({
      role: 'host', name: '房主甲', roomCode: 'APPLOCK', ticket: 'TK4TK4TK4TK4',
      address: 'ws://x', url: 'ws://x/APPLOCK', connection: connection as never,
    });
    receiveSeatMap([
      { peer: 'host-1', seat: 1, name: '房主甲' },
      { peer: 'guest-1', seat: 2, name: '客人甲' },
    ]);
    const { container } = render(<App />);
    expect((document.body.textContent ?? '')).toContain('现在轮到别人那一席');
    expect((document.body.textContent ?? '')).toContain('不公开');
    expect((document.body.textContent ?? '')).not.toContain('暗牌一号');
    const locked = [...container.querySelectorAll('[style*="pointer-events: none"]')];
    expect(locked.length).toBeGreaterThanOrEqual(3);
  });
});

/** K-18 本地人机局：轮到第 2 席，它可以是 AI，也可以是真人（热座对照）。 */
function installLocalTable(aiSeat: boolean) {
  const players = [seatPlayer(1, '玩家甲', 2), seatPlayer(2, 'AI 乙', 0)];
  players[1].isAi = aiSeat;
  players[1].hand = [{ id: 'secret-1', name: '暗牌一号', type: '粮草' } as never];
  const engineState = {
    version: 1, phase: 'playing', timelinePhase: 'ACTION', players, currentPlayerId: 2,
    turn: 3, round: 2, deck: [], discardPile: [], drawState: null,
    rngState: { s: 4242 }, metadata: { roomId: 'APPAI18' },
  } as unknown as EngineState;
  act(() => {
    useGameStore.setState({
      isTestMode: true, phase: 'playing', turnPhase: 'main', playerCount: 2,
      engineState, players, currentPlayerIndex: 1, currentRound: 2,
      turnEndAsk: null, reactionWindow: null, pendingTurnTransition: null,
      drawContext: null, revealedDrawCards: [],
    } as Partial<ReturnType<typeof useGameStore.getState>>);
  });
}

describe('本地 AI 席闸（K-18：AI 手牌不公开、不能替 AI 行动）', () => {
  it('AI 回合：牌桌只给「不公开」牌背，交互区锁住，横幅是 AI 专属说法', () => {
    installLocalTable(true);
    const { container } = render(<App />);
    const body = document.body.textContent ?? '';
    expect(body).toContain('🤖 AI 正在自己出牌');
    expect(body).toContain('不公开');
    expect(body).not.toContain('暗牌一号');
    // 不能串味成联机那句「等他在自己电脑上点」。
    expect(body).not.toContain('现在轮到别人那一席');
    expect([...container.querySelectorAll('[style*="pointer-events: none"]')].length).toBeGreaterThanOrEqual(3);
  });

  it('真人热座对照：同一局面换成真人，手牌照常公开、四区不锁', () => {
    installLocalTable(false);
    const { container } = render(<App />);
    const body = document.body.textContent ?? '';
    expect(body).toContain('暗牌一号');
    expect(body).not.toContain('不公开');
    expect(body).not.toContain('AI 正在自己出牌');
    expect([...container.querySelectorAll('[style*="pointer-events: none"]')]).toHaveLength(0);
  });

  it('抽卡阶段轮到 AI：只显示「正在决定抽卡」，抽卡按钮与联机提示都不出现', () => {
    installLocalTable(true);
    act(() => {
      useGameStore.setState({
        phase: 'drawing',
        drawContext: {
          reason: 'turnStart', playerId: 2, totalCards: 3, phaseAfter: 'playing',
          subtitle: '回合开始抽卡',
        },
      } as Partial<ReturnType<typeof useGameStore.getState>>);
    });
    render(<App />);
    const body = document.body.textContent ?? '';
    expect(body).toContain('AI 正在自己出牌');
    expect(body).toContain('正在决定抽卡');
    expect(body).not.toContain('这一席不是我这台机器在坐');
    expect(body).not.toContain('抽取 3 张卡牌');
  });

  it('征召阶段轮到 AI：选将与确认全部锁住，不说「等待其他玩家」', () => {
    installLocalTable(true);
    act(() => {
      useGameStore.setState({
        phase: 'generalDraft', draftPlayerIndex: 1,
        draftGenerals: [{ id: 'g-1', name: '将甲', faction: '魏', type: '武将', hp: 4, meleeAtk: 2, rangedAtk: 1, skills: [] }] as never,
        draftQunGenerals: [], selectedDraftGenerals: [],
      } as Partial<ReturnType<typeof useGameStore.getState>>);
    });
    render(<App />);
    const body = document.body.textContent ?? '';
    expect(body).toContain('AI 正在自动征召');
    expect(body).not.toContain('正在等待其他玩家完成征召');
    expect(body).not.toContain('这一席是别人的，等他在自己电脑上选');
    const candidate = [...document.querySelectorAll('button')].find(b => b.querySelector('h3')?.textContent === '将甲');
    expect(candidate?.className).toContain('cursor-not-allowed');
  });
});

/**
 * 2026-12-29 两台异地真机实测：客人先被要求重摇一次骰子、主机征召完之后客机
 * 停在「征召将领：玩家1 蜀 / 这一席是别人的，等他在自己电脑上选」不能征召。
 *
 * 根因：客人的开局／征召专用画面原本挂在主菜单里的大厅弹窗上，房主一开局客机
 * 离开主菜单、弹窗连带卸载，客人掉回本地那套可自己点骰子的热座画面（既会自己
 * 另摇一次，又没有房主指名发来的候选名单）。这里从 `App` 挂真屏幕钉住三件事：
 * ① 掷骰段只读房主发来的点数，没有本地「投掷骰子」按钮；
 * ② 征召段画的是房主指名发来的候选卡，不是空的「这一席是别人的」；
 * ③ 点一张／确认只把位置编号交回房主，跟弹窗开不开无关。
 */
describe('客人开局／征召画面住 App 最外层（2026-12-29 联机实测回归）', () => {
  function installGuestOpening(phase: 'diceRoll' | 'generalDraft') {
    const connection = attachGuestRoom('guest-2');
    connection.state.peers = [
      { id: 'host-1', name: '房主', role: 'host' },
      { id: 'guest-2', name: '客人', role: 'guest' },
    ];
    receiveSeatMap([
      { peer: 'host-1', seat: 1, name: '房主' },
      { peer: 'guest-2', seat: 2, name: '客人' },
    ]);
    const snapshot = {
      version: 1,
      phase,
      timelinePhase: 'MENU',
      players: [
        { id: 1, name: '玩家1', faction: '蜀', seatOrder: 0, diceRoll: 11, hand: [], generalPool: [], fieldGenerals: [], graveyard: [], statuses: [], isAi: false },
        { id: 2, name: '玩家2', faction: '魏', seatOrder: 1, diceRoll: 4, hand: [], generalPool: [], fieldGenerals: [], graveyard: [], statuses: [], isAi: false },
      ],
      currentPlayerId: 1,
      turn: 0,
      round: 0,
      deck: [],
      discardPile: [],
      drawState: null,
      rngState: { s: 1 },
      metadata: {},
    } as unknown as EngineState;
    act(() => {
      useGameStore.getState().restoreEngineState(snapshot);
      receiveGuestSnapshot(snapshot);
    });
    return { connection, snapshot };
  }

  it('掷骰段：只画房主发来的点数，本地那颗「🎲 投掷骰子」按钮根本不出现', () => {
    const { connection, snapshot } = installGuestOpening('diceRoll');
    render(<App />);
    const body = document.body.textContent ?? '';
    expect(body).toContain('🎲 投掷骰子');
    expect(body).toContain('11');
    expect(body).toContain('4');
    expect(body).toContain('这一屏只读');
    const rollButton = [...document.querySelectorAll('button')]
      .find(b => (b.textContent ?? '').includes('投掷骰子'));
    expect(rollButton).toBeUndefined();
    expect(connection.send).not.toHaveBeenCalled();
    expect(useGameStore.getState().engineState.players.map(p => p.diceRoll)).toEqual(
      snapshot.players.map(p => p.diceRoll),
    );
  });

  it('征召段：画房主指名发来的候选卡，点一颗只把位置编号交回房主', () => {
    const { connection } = installGuestOpening('generalDraft');
    act(() => {
      receiveDraftList({
        seat: 2, total: 10,
        instruction: '选择10名将领（群势力1-3名，当前0名）',
        main: [{ key: 'm0', name: '张飞', faction: '蜀', type: '武将', hp: 4, meleeAtk: 3, rangedAtk: 1, skills: [] }],
        qun: [{ key: 'q0', name: '吕布', faction: '群', type: '武将', hp: 5, meleeAtk: 4, rangedAtk: 2, skills: [] }],
        picked: [], canConfirm: false,
      });
      // 与截图同一形状：客机 store 里征召池空、draftPlayerIndex 还指着房主那席。
      useGameStore.setState({ draftPlayerIndex: 0, draftGenerals: [], draftQunGenerals: [], selectedDraftGenerals: [] });
    });
    render(<App />);
    const body = document.body.textContent ?? '';
    expect(body).toContain('张飞');
    expect(body).toContain('吕布');
    expect(body).not.toContain('这一席是别人的，等他在自己电脑上选');
    const card = [...document.querySelectorAll('button')]
      .find(b => b.querySelector('h3')?.textContent === '张飞');
    expect(card).toBeDefined();
    act(() => { card!.click(); });
    expect(connection.send).toHaveBeenCalledWith({
      t: 'draftpick', from: 'guest-2', to: 'host-1', seat: 2, key: 'm0',
    });
  });

  it('征召段：房主说凑够了，客机按「✓ 确认征召」能把这一席的卷交回去', () => {
    const { connection } = installGuestOpening('generalDraft');
    act(() => {
      receiveDraftList({
        seat: 2, total: 10,
        instruction: '名单凑够了 10 名（群势力 2 名）·按下「确认征召」就交这一席的卷',
        main: [], qun: [], picked: [], canConfirm: true,
      });
    });
    render(<App />);
    const confirm = [...document.querySelectorAll('button')]
      .find(b => (b.textContent ?? '').includes('✓ 确认征召'));
    expect(confirm).toBeDefined();
    act(() => { confirm!.click(); });
    expect(connection.send).toHaveBeenCalledWith({
      t: 'draftconfirm', from: 'guest-2', to: 'host-1', seat: 2,
    });
  });
});
