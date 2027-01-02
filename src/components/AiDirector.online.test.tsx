/**
 * 联机里的电脑玩家：库房只有房主那台机器代它走（算牌权威），客人机绝不再跑一遍 AI 司机——
 * 否则同一台电脑会在两台机器上各动一次，客人本机那份镜像局面就被改了。
 * 这里盯住 AiDirector 的那一道界线：客人身份不跑、房主/本地照常跑。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { ActiveRoom } from '../network/netRoom';
import type { NetPeer } from '../network/netProtocol';

const { runAiStep, resetAiControllers } = vi.hoisted(() => ({
  runAiStep: vi.fn(() => true),
  resetAiControllers: vi.fn(),
}));
vi.mock('../ai/aiTurnDriver', () => ({ runAiStep, resetAiControllers }));

import AiDirector from './AiDirector';
import { attachRoom, detachRoom } from '../network/netRoom';
import { useGameStore } from '../store/gameStore';

const HOST: NetPeer = { id: 'host-1', name: '房主甲', role: 'host' };
const GUEST: NetPeer = { id: 'guest-1', name: '客人甲', role: 'guest' };

function room(role: 'host' | 'guest', peers: NetPeer[]): ActiveRoom {
  const connection = {
    state: {
      role,
      selfId: role === 'host' ? HOST.id : GUEST.id,
      name: role === 'host' ? HOST.name : GUEST.name,
      roomCode: 'ROOMAA',
      phase: 'in-room',
      note: '',
      peers,
    },
    leave: vi.fn(),
    send: vi.fn(() => true),
  };
  return {
    role, name: '甲', roomCode: 'ROOMAA', ticket: 'TK4TK4TK4TK4',
    address: 'ws://x', url: 'ws://x/ROOMAA', connection: connection as never,
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  detachRoom();
  runAiStep.mockClear();
  resetAiControllers.mockClear();
  useGameStore.setState({ isTestMode: false, phase: 'menu' });
});

describe('AiDirector：联机里的电脑玩家只由房主那台机器代走', () => {
  it('客人机不跑 AI 司机——哪怕当前局面轮到的是电脑席', () => {
    vi.useFakeTimers();
    attachRoom(room('guest', [HOST, GUEST]));
    useGameStore.setState({ isTestMode: false, phase: 'playing' });
    render(<AiDirector />);
    act(() => { vi.advanceTimersByTime(2100); });
    expect(runAiStep).not.toHaveBeenCalled();
  });

  it('房主机照常跑：轮到电脑席时由这台算牌权威替它行动', () => {
    vi.useFakeTimers();
    attachRoom(room('host', [HOST, GUEST]));
    useGameStore.setState({ isTestMode: false, phase: 'playing' });
    render(<AiDirector />);
    act(() => { vi.advanceTimersByTime(1500); });
    expect(runAiStep.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('没开联机房的本地人机局照旧跑', () => {
    vi.useFakeTimers();
    useGameStore.setState({ isTestMode: false, phase: 'playing' });
    render(<AiDirector />);
    act(() => { vi.advanceTimersByTime(800); });
    expect(runAiStep).toHaveBeenCalled();
  });
});
