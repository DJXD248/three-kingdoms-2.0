/**
 * 2.9.44 联机流程五条修复的界面证人（2027-01-01 业主实测反馈）：
 *
 *  ① 所有客人都点完准备 ⇒ 房主在联机房间界面里直接看到「⚔️ 开始游戏」，点了就建好名册、
 *     全员同步进掷骰（不再要房主关窗去点「本地游戏」）；关掉联机房间窗＝离开房间。
 *  ② 客人那台机器没有「开始游戏」按钮（见 LobbyStartGate.test.tsx 与这里 OnlineLobby 的一条）。
 *  ③ 别人抽卡时不再跳到抽卡等待画面：留在牌桌（GameBoard）上，左上角写着
 *     「玩家X的回合：正在抽卡／正在行动／正在结束回合」，场上将领能点开只读检视。
 *  ④ 对局结束后房主「解散房间」不会把客人一帧快照拽回主菜单（客人自己留在结算画面做决定）。
 *  ⑤ 对局结束界面新增「🔄 再来一局」，原来的「回到主菜单」改为「解散房间」（房主）／「离开房间」（客人）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import App from '../App';
import OnlineLobby from './OnlineLobby';
import GameOverScreen from './GameOverScreen';
import { useGameStore, type Player } from '../store/gameStore';
import type { General } from '../data/generals';
import type { EngineState } from '../core/GameState';
import type { NetPeer } from '../network/netProtocol';
import {
  attachRoom, closeOnlineLobby, detachRoom, getActiveRoom, getLobbySeatTarget, getOnlineLobbyOpen,
  openOnlineLobby, receiveHostLeft, receiveLobbySeatTarget, receiveReadyTable, receiveSeatMap,
  setHostRematchSink, setLobbySeatTarget, type ActiveRoom,
} from '../network/netRoom';

const HOST: NetPeer = { id: 'host-1', name: '房主甲', role: 'host' };
const GUEST: NetPeer = { id: 'guest-1', name: '客人甲', role: 'guest' };

function room(role: 'host' | 'guest', peers: NetPeer[]) {
  const leave = vi.fn();
  const send = vi.fn(() => true);
  const connection = {
    state: {
      role, selfId: role === 'host' ? HOST.id : GUEST.id,
      name: role === 'host' ? HOST.name : GUEST.name,
      roomCode: 'ROOMAA', phase: 'in-room', note: '', peers,
    },
    leave,
    send,
  };
  const active: ActiveRoom = {
    role, name: '甲', roomCode: 'ROOMAA', ticket: 'TK4TK4TK4TK4',
    address: 'ws://x', url: 'ws://x/ROOMAA', connection: connection as never,
  };
  return { active, connection, leave, send };
}

function seatPlayer(id: number, name: string, poolSize = 0): Player {
  return {
    id, name, faction: '蜀', seatOrder: id, diceRoll: 10 + id,
    generalPool: Array.from({ length: poolSize }, () => ({}) as General),
    hand: [], fieldGenerals: [], graveyard: [],
    baseHp: 6, baseMaxHp: 6, isAlive: true, isSpectating: false, avatarGeneral: null,
    isAi: false,
  } as Player;
}

afterEach(() => {
  cleanup();
  setHostRematchSink(null);
  detachRoom();
  closeOnlineLobby();
  useGameStore.getState().resetGame();
});

describe('① 房主在联机房间界面里直接开局', () => {
  it('所有客人都点完准备 ⇒ 出现「⚔️ 开始游戏」，点了就建好名册（客人+房主）、进掷骰、收起联机房间界面', () => {
    const r = room('host', [HOST, GUEST]);
    attachRoom(r.active);
    receiveReadyTable([{ peer: GUEST.id, name: GUEST.name, on: true, counted: true }]);
    act(() => {
      useGameStore.setState({ phase: 'menu', playerCount: 2 });
      openOnlineLobby();
    });
    render(<OnlineLobby onClose={() => {}} />);

    const start = screen.getByRole('button', { name: /开始游戏/ });
    expect(start).toBeTruthy();

    fireEvent.click(start);
    const s = useGameStore.getState();
    expect(s.phase).toBe('diceRoll');
    expect(s.players).toHaveLength(2);
    // 两位真人对坐：不是电脑也不是空位。
    expect(s.players.every((p) => p.isAi === false)).toBe(true);
    expect(getOnlineLobbyOpen()).toBe(false);
  });

  it('还有客人没准备 ⇒ 看不到「开始游戏」按钮，只看到"所有客人都点完准备，这里才会出现「开始游戏」"', () => {
    const r = room('host', [HOST, GUEST]);
    attachRoom(r.active);
    receiveReadyTable([{ peer: GUEST.id, name: GUEST.name, on: false, counted: true }]);
    act(() => { useGameStore.setState({ phase: 'menu' }); });
    render(<OnlineLobby onClose={() => {}} />);

    expect(screen.queryByRole('button', { name: /开始游戏/ })).toBeNull();
    expect(document.body.textContent ?? '').toContain('所有客人都点完准备，这里才会出现「开始游戏」');
  });

  it('客人那台机器的大厅里不出现「开始游戏」——只有房主能点', () => {
    const r = room('guest', [HOST, GUEST]);
    attachRoom(r.active);
    act(() => { useGameStore.setState({ phase: 'menu' }); });
    render(<OnlineLobby onClose={() => {}} />);
    expect(screen.queryByRole('button', { name: /开始游戏/ })).toBeNull();
  });

  it('屋里一个客人都没有：不出现「开始游戏」——只提示先等客人进来（想和电脑打请回主菜单点「本地游戏」）', () => {
    const r = room('host', [HOST]);
    attachRoom(r.active);
    receiveReadyTable([]);
    act(() => {
      useGameStore.setState({ phase: 'menu', playerCount: 2 });
      openOnlineLobby();
    });
    render(<OnlineLobby onClose={() => {}} />);

    expect(screen.queryByRole('button', { name: /开始游戏/ })).toBeNull();
    const body = document.body.textContent ?? '';
    expect(body).toContain('还没有客人进来');
    expect(body).toContain('本地游戏');
    expect(useGameStore.getState().phase).toBe('menu');
  });
});

describe('联机大厅：电脑补位（2027-01-02，真人在前、电脑在后、最多 4 席）', () => {
  const body = () => document.body.textContent ?? '';
  const btn = (re: RegExp) => screen.getByRole('button', { name: re }) as HTMLButtonElement;

  it('房主点「加一台电脑」：2 人 → 3 人 → 4 人，同时广播 lobbyai；坐满 4 席后按钮变灰，再点不重复加', () => {
    const r = room('host', [HOST, GUEST]);
    attachRoom(r.active);
    receiveReadyTable([{ peer: GUEST.id, name: GUEST.name, on: true, counted: true }]);
    act(() => { useGameStore.setState({ phase: 'menu', playerCount: 2 }); openOnlineLobby(); });
    render(<OnlineLobby onClose={() => {}} />);

    expect(body()).toContain('本局 2 人 ＝ 真人 2 位 + 电脑 0 台');
    fireEvent.click(btn(/加一台电脑/));
    expect(getLobbySeatTarget()).toBe(3);
    expect(r.send).toHaveBeenLastCalledWith({ t: 'lobbyai', from: HOST.id, target: 3 });
    expect(body()).toContain('本局 3 人 ＝ 真人 2 位 + 电脑 1 台');

    fireEvent.click(btn(/加一台电脑/));
    expect(getLobbySeatTarget()).toBe(4);
    expect(r.send).toHaveBeenLastCalledWith({ t: 'lobbyai', from: HOST.id, target: 4 });
    expect(body()).toContain('本局 4 人 ＝ 真人 2 位 + 电脑 2 台');

    // 坐满 4 席 ⇒ 加电脑/补满都变灰；再点也不动（不会超上限、不会重复加）。
    expect(btn(/加一台电脑/).disabled).toBe(true);
    expect(btn(/补满 4 人/).disabled).toBe(true);
    fireEvent.click(btn(/加一台电脑/));
    expect(getLobbySeatTarget()).toBe(4);
    expect(btn(/减一台电脑/).disabled).toBe(false);
  });

  it('房主点「减一台电脑」/「补满 4 人」：减到 0 台后减不动；补满一步到 4 人', () => {
    attachRoom(room('host', [HOST, GUEST]).active);
    act(() => { useGameStore.setState({ phase: 'menu' }); setLobbySeatTarget(4); openOnlineLobby(); });
    render(<OnlineLobby onClose={() => {}} />);

    fireEvent.click(btn(/减一台电脑/));
    expect(getLobbySeatTarget()).toBe(3);
    fireEvent.click(btn(/减一台电脑/));
    expect(getLobbySeatTarget()).toBe(2);
    expect(body()).toContain('本局 2 人 ＝ 真人 2 位 + 电脑 0 台');
    expect(btn(/减一台电脑/).disabled).toBe(true);
    fireEvent.click(btn(/减一台电脑/));
    expect(getLobbySeatTarget()).toBe(2);

    fireEvent.click(btn(/补满 4 人/));
    expect(getLobbySeatTarget()).toBe(4);
  });

  it('开局时把席位写进名册：2 位真人 + 2 台电脑 ⇒ 4 人局，电脑排在最后两席、进掷骰', () => {
    attachRoom(room('host', [HOST, GUEST]).active);
    receiveReadyTable([{ peer: GUEST.id, name: GUEST.name, on: true, counted: true }]);
    act(() => {
      useGameStore.setState({ phase: 'menu', playerCount: 2 });
      setLobbySeatTarget(4);
      openOnlineLobby();
    });
    render(<OnlineLobby onClose={() => {}} />);

    fireEvent.click(btn(/开始游戏/));
    const s = useGameStore.getState();
    expect(s.phase).toBe('diceRoll');
    expect(s.players).toHaveLength(4);
    expect(s.players.map((p) => p.isAi)).toEqual([false, false, true, true]);
    expect(s.players.map((p) => p.name)).toEqual(['玩家1', '玩家2', 'AI·均衡', 'AI·均衡']);
    expect(getOnlineLobbyOpen()).toBe(false);
  });

  it('真人多了电脑自动让位：3 位真人 + 目标 4 人 ⇒ 只留 1 台电脑；4 位真人 ⇒ 0 台，加电脑变灰', () => {
    const G2: NetPeer = { id: 'guest-2', name: '客人乙', role: 'guest' };
    const G3: NetPeer = { id: 'guest-3', name: '客人丙', role: 'guest' };

    attachRoom(room('host', [HOST, GUEST, G2]).active);
    act(() => { useGameStore.setState({ phase: 'menu' }); setLobbySeatTarget(4); });
    render(<OnlineLobby onClose={() => {}} />);
    expect(body()).toContain('本局 4 人 ＝ 真人 3 位 + 电脑 1 台');
    expect(body()).toContain('第4席 🤖 电脑1（均衡）');
    cleanup();

    attachRoom(room('host', [HOST, GUEST, G2, G3]).active);
    act(() => { useGameStore.setState({ phase: 'menu' }); setLobbySeatTarget(4); });
    render(<OnlineLobby onClose={() => {}} />);
    expect(body()).toContain('本局 4 人 ＝ 真人 4 位 + 电脑 0 台');
    expect(btn(/加一台电脑/).disabled).toBe(true);
  });

  it('客人那台机器只读：看得到房主定的电脑台数，但没有加/减按钮，点不了', () => {
    attachRoom(room('guest', [HOST, GUEST]).active);
    act(() => { useGameStore.setState({ phase: 'menu' }); receiveLobbySeatTarget(4); });
    render(<OnlineLobby onClose={() => {}} />);

    expect(body()).toContain('房主定的席位：本局 4 人 ＝ 真人 2 位 + 电脑 2 台');
    expect(screen.queryByRole('button', { name: /加一台电脑/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /减一台电脑/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /补满/ })).toBeNull();
  });

  it('房间一位客人都没有：不显示加电脑（也就补不了电脑，想和电脑打请走本地游戏）', () => {
    attachRoom(room('host', [HOST]).active);
    act(() => { useGameStore.setState({ phase: 'menu' }); });
    render(<OnlineLobby onClose={() => {}} />);
    expect(screen.queryByRole('button', { name: /加一台电脑/ })).toBeNull();
    expect(body()).toContain('还没有客人进来');
  });

  it('真人超过 4 席（房主 + 4 位客人）：不给开局、不给加电脑，并明说坐不下', () => {
    const G2: NetPeer = { id: 'guest-2', name: '客人乙', role: 'guest' };
    const G3: NetPeer = { id: 'guest-3', name: '客人丙', role: 'guest' };
    const G4: NetPeer = { id: 'guest-4', name: '客人丁', role: 'guest' };
    attachRoom(room('host', [HOST, GUEST, G2, G3, G4]).active);
    receiveReadyTable([GUEST, G2, G3, G4].map((g) => ({ peer: g.id, name: g.name, on: true, counted: true })));
    act(() => { useGameStore.setState({ phase: 'menu' }); openOnlineLobby(); });
    render(<OnlineLobby onClose={() => {}} />);

    expect(screen.queryByRole('button', { name: /开始游戏/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /加一台电脑/ })).toBeNull();
    expect(body()).toContain('这桌最多 4 席');
  });

  it('开局之后（不在大厅）席位按钮锁定：不能再加减电脑', () => {
    attachRoom(room('host', [HOST, GUEST]).active);
    act(() => { useGameStore.setState({ phase: 'playing' }); setLobbySeatTarget(3); });
    render(<OnlineLobby onClose={() => {}} />);
    expect(btn(/加一台电脑/).disabled).toBe(true);
    expect(btn(/减一台电脑/).disabled).toBe(true);
    expect(body()).toContain('这一局已经开始或不在大厅里，电脑席位现在不能改');
  });
});

describe('③ 别人抽卡时留在牌桌：左上角写「玩家X的回合：正在抽卡」', () => {
  const FG = {
    id: 'guanyu', name: '关羽', faction: '蜀', type: '武将',
    hp: 4, meleeAtk: 2, rangedAtk: 1, armor: 0, skills: [],
  } as unknown as General;

  function installDrawingTable() {
    const p1 = seatPlayer(1, '房主甲');
    const p2 = seatPlayer(2, '客人甲');
    p1.fieldGenerals = [{
      ownerId: 1,
      position: { zone: 'camp', areaOwnerId: 1, slot: 0 },
      general: FG, currentHp: 3, currentArmor: 0, isArming: false,
      hasMoved: false, hasAttacked: false, hasSupplied: false, justDeployed: false,
    } as never];
    const players = [p1, p2];
    const engineState = {
      version: 1, phase: 'drawing', timelinePhase: 'DRAW',
      players, currentPlayerId: 1,
      turn: 3, round: 2, deck: [], discardPile: [], drawState: null,
      rngState: { s: 4242 }, metadata: { roomId: 'DRAWON1' },
    } as unknown as EngineState;
    act(() => {
      useGameStore.setState({
        isTestMode: true,
        phase: 'drawing', turnPhase: 'draw', playerCount: 2,
        engineState, players, currentPlayerIndex: 0, currentRound: 2,
        turnEndAsk: null, reactionWindow: null, pendingTurnTransition: null,
        drawContext: { playerId: 1, reason: 'turn', turn: 3, counts: {}, drawn: {}, subtitle: '', total: 2 } as never,
        revealedDrawCards: [],
      } as Partial<ReturnType<typeof useGameStore.getState>>);
    });
  }

  it('客机（第 2 席）看房主（第 1 席）抽卡：画的是牌桌，左上角「房主甲的回合：正在抽卡」，不是抽卡等待屏', () => {
    installDrawingTable();
    const r = room('guest', [HOST, GUEST]);
    attachRoom(r.active);
    receiveSeatMap([
      { peer: HOST.id, seat: 1, name: HOST.name },
      { peer: GUEST.id, seat: 2, name: GUEST.name },
    ]);
    render(<App />);

    const body = document.body.textContent ?? '';
    expect(body).toContain('房主甲的回合：正在抽卡');
    expect(body).toContain('第2轮');
    // 不再跳去抽卡等待画面（那两句话都不在了）。
    expect(body).not.toContain('正在决定抽卡');
    expect(body).not.toContain('这一席不是我这台机器在坐');
  });

  it('轮到别人行动／结束回合时，同一行状态跟着变：正在行动 → 正在结束回合', () => {
    installDrawingTable();
    const r = room('guest', [HOST, GUEST]);
    attachRoom(r.active);
    receiveSeatMap([
      { peer: HOST.id, seat: 1, name: HOST.name },
      { peer: GUEST.id, seat: 2, name: GUEST.name },
    ]);
    act(() => {
      useGameStore.setState({ phase: 'playing', turnPhase: 'main', drawContext: null } as never);
    });
    render(<App />);
    expect(document.body.textContent ?? '').toContain('房主甲的回合：正在行动');
    act(() => {
      useGameStore.setState({ turnEndAsk: { windowId: 'TW-1', playerId: 1, candidates: [] } } as never);
    });
    expect(document.body.textContent ?? '').toContain('房主甲的回合：正在结束回合');
  });

  it('联机轮到电脑玩家：顶部横幅说「轮到电脑玩家…自动行动」，不再说"请等他在自己电脑上点"', () => {
    installDrawingTable();
    act(() => {
      const s = useGameStore.getState();
      const players = s.players.map((p, i) => (i === 1 ? { ...p, isAi: true, name: 'AI·均衡' } : p));
      const engineState = { ...s.engineState, phase: 'turn', timelinePhase: 'ACTION', currentPlayerId: 2, players } as unknown as typeof s.engineState;
      useGameStore.setState({ phase: 'playing', turnPhase: 'main', players, engineState, currentPlayerIndex: 1, drawContext: null } as never);
    });
    const r = room('host', [HOST, GUEST]);
    attachRoom(r.active);
    receiveSeatMap([
      { peer: HOST.id, seat: 1, name: HOST.name },
      { peer: GUEST.id, seat: 2, name: GUEST.name },
    ]);
    render(<App />);

    const body = document.body.textContent ?? '';
    expect(body).toContain('轮到电脑玩家「AI·均衡」');
    expect(body).toContain('自动行动');
    expect(body).not.toContain('请等他在自己电脑上点');
  });

  it('联机时场上将领点得开只读详情：有「关闭」，没有任何操作按钮，关了还能继续看', () => {
    installDrawingTable();
    const r = room('guest', [HOST, GUEST]);
    attachRoom(r.active);
    receiveSeatMap([
      { peer: HOST.id, seat: 1, name: HOST.name },
      { peer: GUEST.id, seat: 2, name: GUEST.name },
    ]);
    render(<App />);

    const card = screen.getAllByRole('button').find((b) => (b.textContent ?? '').includes('关羽'));
    expect(card).toBeTruthy();
    fireEvent.click(card!);

    const text = document.body.textContent ?? '';
    expect(text).toContain('关羽');
    expect(text).toContain('关闭');
    expect(screen.queryByRole('button', { name: /前进/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /近战/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /叠甲/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(document.body.textContent ?? '').toContain('房主甲的回合：正在抽卡');
  });
});

describe('④⑤ 对局结束界面：再来一局／解散房间，主菜单不被硬拽', () => {
  function installGameOver() {
    const players = [seatPlayer(1, '房主甲'), seatPlayer(2, '客人甲')];
    act(() => {
      useGameStore.setState({
        isTestMode: true,
        phase: 'gameOver', players, playerCount: 2,
        winnerId: 1, gameOverBanner: '蜀势力击破', defeatEvent: null,
      } as Partial<ReturnType<typeof useGameStore.getState>>);
    });
  }

  it('房主：按钮是「🔄 再来一局」与「解散房间」，没有「返回主菜单」；点解散房间会道别并退房、回主菜单', () => {
    const r = room('host', [HOST, GUEST]);
    attachRoom(r.active);
    installGameOver();
    render(<GameOverScreen />);

    expect(screen.getByRole('button', { name: /再来一局/ })).toBeTruthy();
    const dissolve = screen.getByRole('button', { name: '解散房间' });
    expect(screen.queryByRole('button', { name: '返回主菜单' })).toBeNull();

    fireEvent.click(dissolve);
    expect(r.leave).toHaveBeenCalledTimes(1);
    expect(getActiveRoom()).toBeNull();
    expect(useGameStore.getState().phase).toBe('menu');
  });

  it('客人：按钮是「🔄 再来一局」与「离开房间」；点再来一局只向房主发一条 rematchask，不自己清屏', () => {
    const r = room('guest', [HOST, GUEST]);
    attachRoom(r.active);
    installGameOver();
    render(<GameOverScreen />);

    expect(screen.queryByRole('button', { name: '解散房间' })).toBeNull();
    expect(screen.getByRole('button', { name: '离开房间' })).toBeTruthy();
    const rematch = screen.getByRole('button', { name: /再来一局/ });

    fireEvent.click(rematch);
    expect(r.send).toHaveBeenCalledWith({ t: 'rematchask', from: GUEST.id, to: HOST.id });
    // 客人这一下不清屏，仍留在结算画面上等房主。
    expect(useGameStore.getState().phase).toBe('gameOver');
    expect((rematch as HTMLButtonElement).disabled).toBe(true);
  });

  it('房主点「再来一局」：把请求交给接线的收尾那一段（清准备、发 rematch、亮联机房间）', () => {
    const r = room('host', [HOST, GUEST]);
    attachRoom(r.active);
    installGameOver();
    const sink = vi.fn();
    setHostRematchSink(sink);
    render(<GameOverScreen />);

    fireEvent.click(screen.getByRole('button', { name: /再来一局/ }));
    expect(sink).toHaveBeenCalledTimes(1);
  });

  it('房主解散房间后客人这边只多一句"房主已经解散了房间"，不替客人回主菜单（phase 仍是 gameOver）', () => {
    const r = room('guest', [HOST, GUEST]);
    attachRoom(r.active);
    installGameOver();
    act(() => { receiveHostLeft(); });
    render(<GameOverScreen />);

    const body = document.body.textContent ?? '';
    expect(body).toContain('房主已经解散了房间');
    expect(useGameStore.getState().phase).toBe('gameOver');
    // 客人自己点「返回主菜单」才走：同时退房。
    fireEvent.click(screen.getByRole('button', { name: '返回主菜单' }));
    expect(getActiveRoom()).toBeNull();
    expect(useGameStore.getState().phase).toBe('menu');
  });
});
