/**
 * 2026-11-11 同网真机反馈的界面证人：客人屏上开局那两段必须与热座同一版式，
 * 且只画房主发来的读数（没收到写「?」，不画本机编出来的数），整屏没有按钮。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { EngineState } from '../core/GameState';
import GuestOpeningStage from './GuestOpeningStage';

const view = (state: Record<string, unknown>): EngineState => state as unknown as EngineState;

const twoSeats = (phase: string, extra: Record<string, unknown>) => view({
  phase,
  players: [
    { id: 1, name: '房主乙', ...extra },
    { id: 2, name: '客人甲', ...extra },
  ],
});

describe('客人屏上的开局全屏画面', () => {
  it('掷骰那一段：标题、副标题与热座逐字一致，点数画的是收到的那个', () => {
    render(<GuestOpeningStage snapshot={view({
      phase: 'diceRoll',
      players: [
        { id: 1, name: '房主乙', diceRoll: 11, seatOrder: 0, faction: '' },
        { id: 2, name: '客人甲', diceRoll: 4, seatOrder: 1, faction: '' },
      ],
    })} />);
    expect(screen.getByText('🎲 投掷骰子')).toBeTruthy();
    expect(screen.getByText('12面骰子决定座次')).toBeTruthy();
    expect(screen.getByText('房主乙')).toBeTruthy();
    expect(screen.getByText('客人甲')).toBeTruthy();
    expect(screen.getByText('11')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('🏅 座次: 1')).toBeTruthy();
    cleanup();
  });

  it('点数还没收到时画「?」，不画本机编出来的数', () => {
    render(<GuestOpeningStage snapshot={twoSeats('diceRoll', { diceRoll: 0, seatOrder: 0, faction: '' })} />);
    expect(screen.getAllByText('?').length).toBeGreaterThan(0);
    expect(screen.queryByText('掷出 0 点')).toBeNull();
    cleanup();
  });

  it('分势力那一段：标题、副标题与热座逐字一致，势力画的是收到的那个', () => {
    render(<GuestOpeningStage snapshot={view({
      phase: 'factionAssign',
      players: [
        { id: 1, name: '房主乙', diceRoll: 11, seatOrder: 0, faction: '魏' },
        { id: 2, name: '客人甲', diceRoll: 4, seatOrder: 1, faction: '蜀' },
      ],
    })} />);
    expect(screen.getByText('🎌 势力分配')).toBeTruthy();
    expect(screen.getByText('随机分配玩家主势力')).toBeTruthy();
    expect(screen.getByText('魏')).toBeTruthy();
    expect(screen.getByText('蜀')).toBeTruthy();
    expect(screen.getByText('座次 1')).toBeTruthy();
    cleanup();
  });

  it('整屏没有任何按钮：骰子与势力都由房主那台机器定', () => {
    render(<GuestOpeningStage snapshot={view({ phase: 'diceRoll', players: [] })} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/这一屏只读/)).toBeTruthy();
    cleanup();
  });
});

/**
 * 接线证人：客人那屏必须真的切到这块全屏画面，否则界面组件写得再像，
 * 客人还是一直停在能自己摇骰子的本地画面上（2026-11-11／2026-12-29 两次真机卡点）。
 *
 * 2026-12-29 起这三段住在 App 最外层，不再挂在主菜单里的大厅弹窗上——
 * 房主一开局主菜单卸载，弹窗会跟着没，客人就必须仍有这三屏。
 */
describe('客人全屏开局画面的接线（住 App 最外层，不随主菜单卸载）', () => {
  const src = readFileSync(join(process.cwd(), 'src', 'App.tsx'), 'utf8');
  const lobby = readFileSync(join(process.cwd(), 'src', 'components', 'OnlineLobby.tsx'), 'utf8');

  it('掷骰／分势力／征召三段都由客人专用画面接管，本地可点骰子不再挂给客人', () => {
    expect(src).toContain("case 'diceRoll':");
    expect(src).toContain("case 'factionAssign':");
    expect(src).toContain("case 'generalDraft':");
    expect(src).toContain("content = isGuest ? <GuestOpeningStage snapshot={guestSnapshot} /> : <DiceRoll />;");
    expect(src).toContain("content = isGuest ? <GuestOpeningStage snapshot={guestSnapshot} /> : <FactionAssign />;");
    expect(src).toContain('<GuestDraftStage');
    expect(src).toContain("const isGuest = activeRoom?.role === 'guest';");
  });

  it('大厅弹窗不再持有这三屏（否则主菜单一卸载，客人就掉回本地画面）', () => {
    expect(lobby).not.toContain('<GuestOpeningStage');
    expect(lobby).not.toContain('<GuestDraftStage');
  });
});
