/**
 * 客机镜像席抽卡显示（2026-12-29 两端 2.9.41 复测随刀）的证人。
 *
 * 现场故障的另一半：编号修对之后客机不再自己抽（这一步交房主执行、下一份快照才把牌送回来），
 * 于是「这一抽亮出来的那几张」不能再去读本机的 `revealedDrawCards`（快照每落地一次就把它清空）。
 * 这一格钉住三件事：
 *  - 纯函数：手牌尾部认牌（与房主 `engineSteps.executeCanonicalDraw` 的 `afterHand.slice(beforeHand)` 同一办法）；
 *  - 真屏幕：牌没同步回来时写「正在等」，不写「抽取了 0 张卡」，也不给确认钮；
 *  - 牌到 ⇒ 认尾部、亮确认。
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useGameStore } from '../store/gameStore';
import UnifiedDraw from './UnifiedDraw';
import { mirroredDrawnCards, MIRRORED_DRAW_PENDING_TEXT, MIRRORED_DRAW_TIMEOUT_TEXT } from './mirroredDraw';

afterEach(cleanup);

const gen = (id: string, name: string) => ({ id, instanceId: id, name, type: '武将', faction: '蜀', hp: 4, skills: [] } as never);
const res = (id: string, name: string) => ({ id, instanceId: id, name, type: '粮草' } as never);

describe('mirroredDrawnCards：从手牌尾部认这一抽', () => {
  it('记起点之后手牌长出来的尾部就是这一抽（抽到的牌一律接在手牌末尾）', () => {
    const hand = [gen('a', '将甲'), res('b', '饭团'), gen('c', '将乙'), res('d', '草料'), gen('e', '将丙')];
    expect(mirroredDrawnCards(hand, 2).map(x => (x as { name: string }).name)).toEqual(['将乙', '草料', '将丙']);
  });

  it('牌还没到（没长）或没记起点 ⇒ 空，界面据此写「正在等」而不是「抽取了 0 张卡」', () => {
    expect(mirroredDrawnCards([gen('a', '将甲')], 1)).toEqual([]);
    expect(mirroredDrawnCards([gen('a', '将甲')], null)).toEqual([]);
  });
});

describe('UnifiedDraw 镜像席（mirrored）', () => {
  const setDrawState = (hand: unknown[], extra: Record<string, unknown> = {}) => {
    useGameStore.setState({
      phase: 'drawing',
      drawContext: { playerId: 1, reason: 'initial', totalCards: 5, baseLossPending: false, subtitle: '初始手牌' },
      revealedDrawCards: [],
      cardDeck: [],
      currentRound: 1,
      initialDrawPlayerIndex: 0,
      players: [{
        id: 1, name: '客', faction: '蜀', hand, seatOrder: 0,
        generalPool: [gen('p1', '池将甲'), gen('p2', '池将乙')],
      }],
      ...extra,
    } as never);
  };

  it('点抽取后牌未同步 ⇒ 写「正在等」；牌到 ⇒ 认手牌尾部并亮确认钮', async () => {
    const executeDraw = vi.fn(() => true);
    const confirmDraw = vi.fn();
    setDrawState([gen('a', '将甲'), res('b', '饭团')], { executeDraw, confirmDraw });
    render(<UnifiedDraw mirrored />);

    fireEvent.click(screen.getByRole('button', { name: /抽取 5 张卡牌/ }));
    // 400ms 翻牌动画走完、编号已交给房主（本机没抽）⇒ 手牌还没长 ⇒ 只写「正在等」。
    await waitFor(() => expect(screen.getByText(MIRRORED_DRAW_PENDING_TEXT)).toBeTruthy(), { timeout: 3000 });
    expect(executeDraw).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/抽取了/)).toBeNull();
    expect(screen.queryByRole('button', { name: '✓ 确认' })).toBeNull();

    // 下一份快照把手牌从 2 张补长到 7 张（房主抽的 5 张接在末尾）⇒ 尾部 5 张就是这一抽。
    act(() => {
      setDrawState([
        gen('a', '将甲'), res('b', '饭团'),
        gen('c', '将乙'), res('d', '草料'), gen('e', '将丙'), res('f', '粮车'), gen('g', '将丁'),
      ]);
    });
    await waitFor(() => expect(screen.getByText('将丁')).toBeTruthy());
    expect(screen.queryByText(MIRRORED_DRAW_PENDING_TEXT)).toBeNull();
    expect(screen.getByText(/抽取了 5 张卡/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '✓ 确认' })).toBeTruthy();
  });

  it('源码钉子：等不到房主那一步的超时退路与那两句人话都接在屏上', () => {
    // 超时那一支（10 秒等房主）不整屏重放（用真实计时器等 10 秒太慢），
    // 按仓库「读源码断言法」钉住它挂在 UnifiedDraw 上、常量单点在 mirroredDraw 里。
    const src = readFileSync(join(process.cwd(), 'src', 'components', 'UnifiedDraw.tsx'), 'utf8');
    expect(src).toContain('MIRRORED_DRAW_TIMEOUT_TEXT');
    expect(src).toContain('MIRRORED_DRAW_PENDING_MS');
    expect(src).toContain('mirroredDrawnCards(');
    expect(MIRRORED_DRAW_TIMEOUT_TEXT).toContain('请再点一次');
  });
});
