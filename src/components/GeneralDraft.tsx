import { useEffect, useState } from 'react';
import { useGameStore } from '../store/gameStore';
import { factionColors, General } from '../data/generals';
import { identitiesOf, identityOf, lockKeyOf, QUN_FACTION } from '../domain/identity';
import { draftQuotaBlockFor } from '../domain/draftQuota';
import { isOthersPickingBeforeMine, isWaitingForOthers, OTHERS_DRAFT_HIDDEN_TEXT, WAITING_FOR_OTHERS_TEXT } from './draftWaiting';

export default function GeneralDraft({ seatLocked = false }: { seatLocked?: boolean } = {}) {
  const players = useGameStore(s => s.players);
  const draftGenerals = useGameStore(s => s.draftGenerals);
  const draftQunGenerals = useGameStore(s => s.draftQunGenerals);
  const selectedDraftGenerals = useGameStore(s => s.selectedDraftGenerals);
  const draftPlayerIndex = useGameStore(s => s.draftPlayerIndex);
  const selectDraftGeneral = useGameStore(s => s.selectDraftGeneral);
  const confirmDraft = useGameStore(s => s.confirmDraft);

  const currentPlayer = players[draftPlayerIndex];

  // 联机里本席交卷之后 `draftPlayerIndex` 会挪到别席，store 里的候选／已选／席位名当场换成下一席的，
  // 整屏因此突变 —— 2026-11-13 用户逐字要求「征召页面不要变化，只要下方的征召按钮换成一句
  // 『正在等待其他玩家完成征召』」。只在轮到自己这一席时记一份视图快照；被席位闸挡住时照这份快照画回去。
  // **本地热座 `seatLocked` 恒 false** ⇒ 每次重绘都刷新缓存、且永不进入等待态，行为与这一刀之前逐字一致。
  // 这里只是"记住自己刚才看见的那一屏"，不改 store、不改结算、不替别席算任何东西。
  const [lastOwn, setLastOwn] = useState<{
    main: typeof draftGenerals;
    qun: typeof draftQunGenerals;
    selected: typeof selectedDraftGenerals;
    player: NonNullable<typeof currentPlayer>;
    index: number;
  } | null>(null);
  // 记忆「自己这一席的视图快照」必须在 effect 里写，不能在渲染阶段写 ref
  // （react-hooks/refs 规则禁止在 render 期读写 ref）。本地热座 seatLocked 恒 false，
  // 永不进入等待态，行为与改造前逐字一致；联机被席位闸挡住时照这份快照画回去。
  useEffect(() => {
    if (!seatLocked && currentPlayer) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 缓存本席快照必须在 effect 内写（render 期写 ref 会被 react-hooks/refs 禁止）；此处 setState 仅当 store 变化才触发，不会级联
      setLastOwn({
        main: draftGenerals,
        qun: draftQunGenerals,
        selected: selectedDraftGenerals,
        player: currentPlayer,
        index: draftPlayerIndex,
      });
    }
  }, [seatLocked, currentPlayer, draftGenerals, draftQunGenerals, selectedDraftGenerals, draftPlayerIndex]);
  if (!currentPlayer) return null;

  // K-18：本地 AI 征召不用「等待其他玩家」那套快照（那是联机交卷专用），直接锁住选将即可。
  const aiSeat = currentPlayer?.isAi === true;
  const waiting = isWaitingForOthers(lastOwn !== null, seatLocked) && !aiSeat;
  // 等待态把席位闸在"画不画"这一层收起来：卡片、已选栏、进度圆点都照自己那一席的原样画，
  // 但点选与交卷一律不发车（这一席的卷已经交了，再点只会换来房主一句拒话）。
  const locked = seatLocked && !waiting;
  // 2026-12-29 两端 2.9.41 复测：客机那一席先挑、自己还没轮到过 ⇒ 手里没有本席快照，
  // 此时 store 里的候选与已选是**别人私有的名单**，一张牌也不许上屏（只报进度，判据见 draftWaiting）。
  const othersPicking = isOthersPickingBeforeMine(lastOwn !== null, seatLocked, aiSeat);
  const shown = waiting && lastOwn
    ? lastOwn
    : {
        main: draftGenerals,
        qun: draftQunGenerals,
        selected: selectedDraftGenerals,
        player: currentPlayer,
        index: draftPlayerIndex,
      };
  const { main, qun, selected, player, index } = shown;

  const qunCount = selected.filter(g => g.faction === '群').length;
  const mainCount = selected.filter(g => g.faction !== '群').length;
  const totalCount = selected.length;

  const canConfirm = totalCount === 10 && qunCount >= 1 && qunCount <= 3;
  const canPress = canConfirm && !locked && !waiting;

  // v2.8.0 identity lock, defensive display layer: distribution already
  // excludes locked cards, so a same-key or 主↔群 same-identity pair on one
  // seat surface can only come from a legacy save. Show it, block selection
  // of it — never silently rewrite (契约表 格12).
  const lockConflicts = (() => {
    const keyCount = new Map<string, number>();
    for (const g of [...main, ...qun]) {
      const k = lockKeyOf(g);
      if (k !== null) keyCount.set(k, (keyCount.get(k) ?? 0) + 1);
    }
    const mainIdentities = identitiesOf(main);
    return (g: General): boolean => {
      const k = lockKeyOf(g);
      if (k !== null && (keyCount.get(k) ?? 0) > 1) return true;
      if (g.faction === QUN_FACTION) {
        const id = identityOf(g);
        if (id !== null && mainIdentities.has(id)) return true;
      }
      return false;
    };
  })();
  const conflictCount = [...main, ...qun].filter(g => lockConflicts(g)).length;

  const isSelectable = (g: General) => {
    if (locked) return false;
    const isSelected = selected.some(sg => sg.id === g.id);
    if (isSelected) return true; // always allow deselecting
    if (lockConflicts(g)) return false;
    // 数量那一档与联机客人那条路共用同一把尺（`domain/draftQuota`）：分支逐字未改，只是叫出了一个名字。
    // 身份锁那一半留在上面那行——它要读数据层的 identity 机器，联机那一层不 import 数据层（已知差异，登记在册）。
    return draftQuotaBlockFor({ total: 10, totalCount, qunCount, mainCount }, g.faction === '群') === null;
  };

  return (
    <div className="min-h-screen text-white flex flex-col" style={{
      background: 'linear-gradient(135deg, #1a0a0a 0%, #2d1b0e 30%, #1a1a2e 70%, #0d0d1a 100%)',
    }}>
      {/* Header */}
      <div className="text-center py-5 border-b border-amber-800/30 bg-black/20 flex-shrink-0">
        <h1 className="text-2xl font-black text-amber-200 tracking-wider mb-1">⚔️ 将领征召</h1>
        <div className="flex items-center justify-center gap-3">
          <span className="text-sm text-amber-400/60">征召将领：</span>
          <span className="text-sm font-bold" style={{ color: factionColors[player.faction!] }}>
            {player.name}
          </span>
          <span className="text-sm px-2 py-0.5 rounded-full font-bold"
            style={{ backgroundColor: factionColors[player.faction!] + '25', color: factionColors[player.faction!] }}>
            {player.faction}
          </span>
        </div>

        {/* Progress */}
        <div className="flex items-center justify-center gap-1.5 mt-3">
          {players.map((p, i) => (
            <div key={p.id} className={`flex items-center gap-1`}>
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold border ${
                i < index ? 'border-green-500 bg-green-900/30 text-green-400' :
                i === index ? 'border-amber-500 bg-amber-900/30 text-amber-300' :
                'border-gray-700 bg-black/30 text-gray-600'
              }`}>
                {i < index ? '✓' : i + 1}
              </div>
              {i < players.length - 1 && <div className="w-4 h-px bg-gray-700" />}
            </div>
          ))}
        </div>
      </div>

      {/* Selection status bar */}
      <div className="px-6 py-2.5 bg-black/30 border-b border-amber-800/20 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-4">
          <span className="text-amber-400/80 text-sm">
            已选 <strong className="text-amber-200">{totalCount}</strong>/10
          </span>
          {/* 别人那一席先挑时只报总进度：势力拆分与「至少 1 名群将」那句提示说的是对方的名单构成，不画。 */}
          {!othersPicking && (
            <>
              <span className="text-sm" style={{ color: factionColors[player.faction!] }}>
                {player.faction}: <strong>{mainCount}</strong>
              </span>
              <span className="text-sm" style={{ color: factionColors['群'] }}>
                群: <strong>{qunCount}</strong>/1-3
              </span>
            </>
          )}
        </div>
        <div className="flex items-center gap-1 text-[10px] text-amber-500/50">
          {!othersPicking && conflictCount > 0 && <span className="text-red-400">⚠ {conflictCount}张卡与同座其他卡身份冲突（旧档共存，仅提示不改写）</span>}
          {!othersPicking && totalCount < 10 && qunCount === 0 && <span>⚠ 至少选择1名群势力将领</span>}
          {!othersPicking && qunCount > 3 && <span className="text-red-400">⚠ 群势力最多3名</span>}
        </div>
      </div>

      {/* Draft cards area */}
      <div className="flex-1 overflow-auto px-6 py-4">
        {othersPicking ? (
          /* 这一刻挑将的那一席坐在别的电脑上：候选与已选都是那一席私有的，这里只写进度那一句。 */
          <div className="flex flex-col items-center justify-center text-center px-6 py-16 animate-fadeIn" data-testid="others-draft-hidden">
            <div className="text-5xl mb-4">🂠</div>
            <p className="text-xl font-black text-amber-200 mb-2">{OTHERS_DRAFT_HIDDEN_TEXT}</p>
            <p className="text-sm text-amber-400/70 mb-1">
              第 {Number(player.id)} 席 {player.name} 正在自己的电脑上挑将（已选 {totalCount}/10）。
            </p>
            <p className="text-xs text-amber-500/50">能选哪些将领、已经挑了谁，都不上这一屏；这一席挑完才轮到下一席。</p>
          </div>
        ) : (
          <>
        {/* Main faction */}
        <h3 className="text-sm font-bold mb-3 flex items-center gap-2">
          <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: factionColors[player.faction!] }} />
          <span style={{ color: factionColors[player.faction!] }}>{player.faction}</span>
          <span className="text-amber-500/40">势力将领 ({main.length})</span>
        </h3>
        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-7 gap-2 mb-6">
          {main.map(g => (
            <DraftCard
              key={g.id}
              general={g}
              isSelected={selected.some(sg => sg.id === g.id)}
              isSelectable={isSelectable(g)}
              conflict={lockConflicts(g)}
              onSelect={() => !waiting && selectDraftGeneral(g)}
            />
          ))}
        </div>

        {/* Qun faction */}
        <h3 className="text-sm font-bold mb-3 flex items-center gap-2">
          <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: factionColors['群'] }} />
          <span style={{ color: factionColors['群'] }}>群</span>
          <span className="text-amber-500/40">势力将领 ({qun.length})</span>
        </h3>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 mb-4">
          {qun.map(g => (
            <DraftCard
              key={g.id}
              general={g}
              isSelected={selected.some(sg => sg.id === g.id)}
              isSelectable={isSelectable(g)}
              conflict={lockConflicts(g)}
              onSelect={() => !waiting && selectDraftGeneral(g)}
            />
          ))}
        </div>
          </>
        )}
      </div>

      {/* Bottom panel - selected generals + confirm */}
      <div className="border-t border-amber-800/30 bg-black/40 px-6 py-3 flex-shrink-0">
        <div className="flex items-center gap-2 mb-2.5 overflow-x-auto">
          {othersPicking ? (
            /* 已选栏逐个写着将名 ⇒ 别人那一席先挑时同样不画，只留一句。 */
            <span className="text-amber-500/60 text-xs">🂠 {OTHERS_DRAFT_HIDDEN_TEXT}——这一屏只报进度</span>
          ) : (
            <>
          <span className="text-amber-400/60 text-xs font-bold flex-shrink-0">已选:</span>
          {selected.length === 0 && (
            <span className="text-amber-500/30 text-xs">点击将领卡片进行选择</span>
          )}
          {selected.map(g => (
            <button
              key={g.id}
              onClick={() => !locked && !waiting && selectDraftGeneral(g)}
              disabled={locked}
              className="flex-shrink-0 px-2 py-1 rounded-lg text-xs font-bold border transition-all hover:scale-105 hover:brightness-125"
              style={{
                borderColor: factionColors[g.faction] + '50',
                backgroundColor: factionColors[g.faction] + '15',
                color: factionColors[g.faction],
              }}
            >
              {g.name} ✕
            </button>
          ))}
            </>
          )}
        </div>
        <button
          onClick={() => !waiting && confirmDraft()}
          disabled={!canPress}
          className={`w-full py-3 rounded-xl font-black text-base transition-all ${
            canPress
              ? 'bg-gradient-to-r from-amber-600 to-red-700 text-white hover:from-amber-500 hover:to-red-600 shadow-lg shadow-amber-900/30 active:scale-95'
              : 'bg-gray-800/60 text-gray-600 cursor-not-allowed border border-gray-700/20'
          }`}
        >
          {waiting ? WAITING_FOR_OTHERS_TEXT : locked ? (player.isAi ? '🤖 AI 正在自动征召，请稍候' : '这一席是别人的，等他在自己电脑上选') : canConfirm ? '✓ 确认征召' : `选择10名将领（群势力1-3名，当前${qunCount}名）`}
        </button>
      </div>
    </div>
  );
}

export function DraftCard({
  general,
  isSelected,
  isSelectable,
  conflict = false,
  onSelect,
}: {
  general: General;
  isSelected: boolean;
  isSelectable: boolean;
  conflict?: boolean;
  onSelect: () => void;
}) {
  const pColor = factionColors[general.faction];

  return (
    <button
      onClick={isSelectable ? onSelect : undefined}
      title={conflict ? '身份锁：与同座其他候选将领身份冲突，不可选（仅提示，不自动改写）' : undefined}
      className={`relative rounded-xl border-2 p-2.5 transition-all duration-200 text-left ${
        isSelected
          ? 'scale-[1.03] shadow-lg'
          : isSelectable
            ? 'hover:scale-[1.03] hover:shadow-md'
            : 'opacity-30 cursor-not-allowed grayscale'
      }`}
      style={{
        borderColor: isSelected ? pColor : pColor + '25',
        background: isSelected
          ? `linear-gradient(180deg, ${pColor}25 0%, ${pColor}08 100%)`
          : `linear-gradient(180deg, ${pColor}08 0%, rgba(0,0,0,0.4) 100%)`,
        boxShadow: isSelected ? `0 4px 15px ${pColor}20` : 'none',
      }}
    >
      {isSelected && (
        <div className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black text-white shadow-md"
          style={{ backgroundColor: pColor }}>
          ✓
        </div>
      )}
      {conflict && !isSelected && (
        <div className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black text-white shadow-md bg-red-600">
          ⚠
        </div>
      )}
      <div className="text-center">
        <div className="text-2xl mb-0.5">{general.type === '武将' ? '⚔️' : '📜'}</div>
        <h3 className="text-sm font-black text-amber-100 leading-tight">{general.name}</h3>
        <div className="flex justify-center gap-1.5 text-[10px] text-amber-300/60 mt-1">
          <span>❤️{general.hp}</span>
          <span>⚔️{general.meleeAtk}</span>
          <span>🏹{general.rangedAtk}</span>
        </div>
        <div className="flex flex-wrap justify-center gap-0.5 mt-1.5">
          {general.skills.map((s, i) => (
            <span key={i} className="text-[8px] px-1 py-0.5 rounded bg-black/40 text-amber-400/70 border border-amber-800/10">
              {s.name}
            </span>
          ))}
        </div>
      </div>
    </button>
  );
}
