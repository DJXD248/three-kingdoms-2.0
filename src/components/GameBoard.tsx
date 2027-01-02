import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import { useGameStore, FieldGeneral, Position, Player, type TurnEndAskCandidate } from '../store/gameStore';
import {
  getValidTargets, getMoveTargets, canFieldGeneralMove,
  hasFreeCampSlot, isInEnemyTerritory,
} from '../rules/battlefieldRules';
import { General, factionColors, skillTagColors, triggerTypeLabels } from '../data/generals';
import { skillTagMeanings, tagsOf } from '../domain/skillTags';
import { SkillPendingNotice } from './SkillPendingNotice';
import { GameCard } from '../data/cards';
import { getRuntimeCardId } from '../utils/runtimeIdentity';
import { getReactionAsk } from '../skills/reactionChain';
import { getGeneralCardVisual } from '../utils/generalCardVisual';
import { effectiveMaxHp } from '../core/statModifiers';
import { getAttackValue } from '../core/attackValue';
import { predictAttack, type AttackPrediction } from '../core/attackPreview';
import { clearLocalGameSnapshot, saveLocalGameSnapshot } from '../store/localGameSnapshot';
import Rules from './Rules';
import Settings from './Settings';
import { SC, StatPill, Bar, Btn, Modal } from './gameBoard/uiPrimitives';
import { placeSeats, resolveViewIndex } from './gameBoard/seatLayout';
import { getActiveRoom, getGuestAsk, getSeatMoves, subscribeNetRoom } from '../network/netRoom';
// 刀 1 拍 3 ㈁：HUD 那一行的两个数都只过 askClock 这一道；"现在"由那一枚秒表交出来。
import { remainingAskSec, waitingSeatsOf } from '../setup/askClock';
import { askClockNowMs } from '../setup/askClockNow';

type ViewMode = 'board'|'inspect'|'deploy'|'deployTarget'|'selectAttackCard'|'selectMoveCard'|'selectSupplyCards'|'selectArmorCards';

/**
 * 联机切片②：棋盘**朝向哪一席**可以从外面指。不传＝跟着"现在轮到谁"转＝本地热座与
 * 房主本机今天的画面，一字不差；客人那一屏由联机接线把自己那一席递进来（切片③才有人传）。
 * 动手的那一格（`cp`）不看这个，仍然只看 store 的 `currentPlayerIndex`。
 */
export type GameBoardProps = { viewSeat?: number | null; seatLocked?: boolean };
interface InspectTarget { type:'general'|'card'|'fieldGeneral'; general?:General; card?:GameCard; fieldGeneral?:FieldGeneral; playerId?:number; }
function isGen(c:General|GameCard):c is General{return 'skills' in c;}

const cardTypeOrder: Record<GameCard['type'], number> = { '粮草': 0, '材料': 1, '军备': 2 };

type SlotProps = { zone:'camp'|'front'; slot:number; areaOwner:Player; fg?:FieldGeneral };
type FgAtFn = (areaId: number, zone: 'camp' | 'front', slot: number) => FieldGeneral | undefined;
type TerritorySlot = (props: SlotProps) => ReactElement;

/** Bottom player: front row on top (closer to battlefield), camp row on bottom */
function TerritoryBottom({ p, fgAt, Slot }: { p: Player; fgAt: FgAtFn; Slot: TerritorySlot }) {
  return (<div className="flex flex-col items-center gap-1">
    <div className="flex gap-1">{[0,1,2].map(s=><Slot key={`f${s}`} zone="front" slot={s} areaOwner={p} fg={fgAt(p.id,'front',s)}/>)}</div>
    <div className="flex gap-1">{[0,1,2].map(s=><Slot key={`c${s}`} zone="camp" slot={s} areaOwner={p} fg={s===1?undefined:fgAt(p.id,'camp',s===0?0:2)}/>)}</div>
  </div>);
}

/** Top/opponent player: camp row on top (far from battlefield), front row on bottom (close to battlefield) */
function TerritoryTop({ p, fgAt, Slot }: { p: Player; fgAt: FgAtFn; Slot: TerritorySlot }) {
  return (<div className="flex flex-col items-center gap-1">
    <div className="flex gap-1">{[0,1,2].map(s=><Slot key={`c${s}`} zone="camp" slot={s} areaOwner={p} fg={s===1?undefined:fgAt(p.id,'camp',s===0?0:2)}/>)}</div>
    <div className="flex gap-1">{[0,1,2].map(s=><Slot key={`f${s}`} zone="front" slot={s} areaOwner={p} fg={fgAt(p.id,'front',s)}/>)}</div>
  </div>);
}

/** Side player: camp column outer side, front column inner side (close to battlefield) */
function TerritorySide({ p, side, fgAt, Slot }: { p: Player; side: 'left' | 'right'; fgAt: FgAtFn; Slot: TerritorySlot }) {
  return (<div className={`flex ${side==='left'?'flex-row':'flex-row-reverse'} items-center gap-1`}>
    <div className="flex flex-col gap-1">{[0,1,2].map(s=><Slot key={`c${s}`} zone="camp" slot={s} areaOwner={p} fg={s===1?undefined:fgAt(p.id,'camp',s===0?0:2)}/>)}</div>
    <div className="flex flex-col gap-1">{[0,1,2].map(s=><Slot key={`f${s}`} zone="front" slot={s} areaOwner={p} fg={fgAt(p.id,'front',s)}/>)}</div>
  </div>);
}

export default function GameBoard({ viewSeat = null, seatLocked = false }: GameBoardProps = {}){
  const players=useGameStore(s=>s.players);
  const cpi=useGameStore(s=>s.currentPlayerIndex);
  const round=useGameStore(s=>s.currentRound);
  const cardDeck=useGameStore(s=>s.cardDeck);
  const discardPile=useGameStore(s=>s.discardPile);
  const endTurn=useGameStore(s=>s.endTurn);
  const surrender=useGameStore(s=>s.surrender);
  const deployGeneral=useGameStore(s=>s.deployGeneral);
  const moveGeneral=useGameStore(s=>s.moveGeneral);
  const attackTarget=useGameStore(s=>s.attackTarget);
  const supplyGeneral=useGameStore(s=>s.supplyGeneral);
  const armGeneral=useGameStore(s=>s.armGeneral);
  const defeatEvent=useGameStore(s=>s.defeatEvent);
  const clearDefeatEvent=useGameStore(s=>s.clearDefeatEvent);
  const getGeneralWithEdits=useGameStore(s=>s.getGeneralWithEdits);
  const skillActivations=useGameStore(s=>s.skillActivations);
  const clearSkillActivation=useGameStore(s=>s.clearSkillActivation);
  const resetGame=useGameStore(s=>s.resetGame);
  const reactionWindow=useGameStore(s=>s.reactionWindow);
  const passReaction=useGameStore(s=>s.passReaction);
  const turnEndAsk=useGameStore(s=>s.turnEndAsk);
  // 刀 2（窄投影）：客端的问窗题面不在机器的 `turnEndAsk` 里（引擎只照发遮蔽面），客人
  // 读的是房主按席投下来的窄投影——欠答那一席拿走题面/候选/可否/原因，别席收到的是
  // 还差谁没答；窗口没挂＝`null`（画面空出来，不加一句没影的话）。
  const guestAsk=useSyncExternalStore(subscribeNetRoom, getGuestAsk, getGuestAsk);
  const guestMoves=useSyncExternalStore(subscribeNetRoom, getSeatMoves, getSeatMoves);
  const statusPhase=useGameStore(s=>s.phase);
  const statusDrawContext=useGameStore(s=>s.drawContext);
  const statusTurnPhase=useGameStore(s=>s.turnPhase);
  const netRoom=useSyncExternalStore(subscribeNetRoom, getActiveRoom, getActiveRoom);
  /** 联机里这一席不归我这台机器坐时：仍可检视场上卡牌（只读），但一切操作入口照旧锁住。本地 AI 席闸不受影响。 */
  const inspectLocked=seatLocked && netRoom!==null;
  /** 窗口那一份题面（窄投影）：窗口没挂＝`null`，本地角标钉死在一条控制流上才敢用。 */
  const guestTurnEndAsk=guestAsk?.turnEndAsk ?? null;
  /** 问窗的答案走的是席位号＋编号：从房主算给你这一席的清单里挑出对应的那一格（动作者留在
   *  房主那台机器的清单上，线上只跑编号与这句话）——挑不到＝这一把编号还没排进清单，等下一份再寻。 */
  const sendAskMove=(label: string): void => {
    if (seatLocked) return;
    const item = guestMoves?.items.find(i => i.label === label) ?? null;
    if (!item) return;
    const room = getActiveRoom();
    if (!room || room.connection.state.role !== 'guest') return;
    const hostId = room.connection.state.peers.find(p => p.role === 'host')?.id;
    if (!hostId) return;
    room.connection.send({ t: 'act', from: room.connection.state.selfId, to: hostId, seat: guestMoves!.seat, key: item.key });
  };
  // 刀 1 拍 3 ㈁（2026-11-06）：问窗那把表的锚——容器层唯一的一格时钟读数，由
  // `AskClockDirector` 那一枚秒表写。画面这里只做两件事：把剩余秒数交给 `remainingAskSec`
  // 算（不自己减、也不读 `Date.now()`），以及把"还差谁没答"交给 `waitingSeatsOf` 算。
  // 读不到锚（热座／测试台／没开窗）⇒整块不渲染，不显示 0 秒也不显示"∞"。
  const askDeadline=useGameStore(s=>s.askDeadline);
  /** 还剩几秒＝`askClock.remainingAskSec` 现算的那一个数；两个进料都不是界面自己的：
   *  `nowMs` 读导演那一枚秒表**采样到的那**一刻（界面一处都不碰 `Date.now()`），
   *  到点那一格读根上那唯一的锚。锚为 `null` ⇒ `null` ⇒ 下面三扇 HUD 整块秒数不渲染。 */
  const askSecsLeft=askDeadline===null?null:remainingAskSec(askClockNowMs(),askDeadline.deadlineAtMs);
  /** 「还差谁没答」＝`askClock.waitingSeatsOf` 算的（参加者减去已答，跟着参加者原序）。
   *  这两串在容器窗里存的是**席位号＝`Player.id`**（不是数组下标），所以名字从既有 `players` 里按 id 认。 */
  const askWaitingNames=reactionWindow===null
    ? []
    : waitingSeatsOf(reactionWindow.participants,reactionWindow.passed)
        .map(seat=>players.find(player=>player.id===seat)?.name??`玩家${seat}`);
  const activateTurnEndSkill=useGameStore(s=>s.activateTurnEndSkill);
  const skipTurnEndAsk=useGameStore(s=>s.skipTurnEndAsk);
  const pendingChoice=useGameStore(s=>s.engineState.pendingChoice);
  const chooseOption=useGameStore(s=>s.chooseOption);
  const engineState=useGameStore(s=>s.engineState);
  const activateReactionSkill=useGameStore(s=>s.activateReactionSkill);
  const skipReactionAsk=useGameStore(s=>s.skipReaction);
  // v2.8.22 响应链执法刀：HUD 与校验器/合法动作表/store/AI 共用同一个派生点。
  // engineState 只在落新事实时换引用 ⇒ 每个动作重算一次，而非每帧。
  const reactionAsk=useMemo(()=>getReactionAsk(engineState),[engineState]);
  // 乙 线末片第二刀·拍 3 ㈂（2026-11-06）＝场地那三态高亮**只读容器层现成的那份候选账**：
  // `turnEndAsk.candidates` 是 `gameStore.endTurn`（:757）拿 `engineSteps.ts:291 visibleTurnEndAskItems`
  // 的分档结果算好、逐格带着 `activatable`／`disabledReason` 交下来的。界面这里一个判据都没写：
  // 不扫 `fieldGenerals`、不重算时机、不自造原因句子。
  // 黄框只在"完整"档出，靠的是**智能档那份清单里根本没有不可发动的条目**（同一个分档处滤掉的），
  // 不是界面自己又看了一次档位——所以 `settings.skillPromptMode` 在这一段里一个字都没出现。
  const askCandidates=turnEndAsk?.candidates ?? [];
  /** 这一枚场上将领在候选账里的那一格（没有＝不相关）；按运行时卡号认，与 `listTurnEndAskItems` 同一个键。 */
  const askItemOf=(general:General)=>askCandidates.find(candidate=>candidate.generalId===(getRuntimeCardId(general)??''))??null;
  /** 三态点法：蓝与黄都进详情（面板里那几格的内容由同一份候选账决定）；问窗开着时的"不相关"不进详情。
   *  窗没开＝今日原样，点谁都走既有的 `clickFg`（它自带索敌中先打的那一支）。 */
  const askSlotClick=(fg:FieldGeneral,ask:TurnEndAskCandidate|null)=>{
    if(ask||askCandidates.length===0) clickFg(fg);
  };
  // v2.8 刀4（#25）：账本可能改过体力上限与攻击力，界面这几个数字一律**现算**，绝不
  // 直接读卡面打印值——"结算已按新数字、界面仍显示旧数字"就是用户裁决第 1 条要防的
  // 那种分叉。用的还是结算侧那同一个函数（core/statModifiers / core/attackValue），
  // 不是界面自己再算一套。空账本时读数＝打印值，今日所有对局的显示逐字不变。
  const ledgerTargetOf=(fg:FieldGeneral)=>({playerId:Number(fg.ownerId),generalId:String(getRuntimeCardId(fg.general) ?? '')});
  const maxHpOf=(fg?:FieldGeneral|null)=>fg?effectiveMaxHp(engineState.statModifiers,ledgerTargetOf(fg),fg):0;
  const atkOf=(fg:FieldGeneral|undefined,ranged:boolean)=>fg?getAttackValue(fg,ranged,{ledger:engineState.statModifiers,target:ledgerTargetOf(fg)}):0;


  const [vm,setVm]=useState<ViewMode>('board');
  const [ins,setIns]=useState<InspectTarget|null>(null);
  const [depGen,setDepGen]=useState<General|null>(null);
  const [depCards,setDepCards]=useState<(General|GameCard)[]>([]);
  const [surConf,setSurConf]=useState(false);
  const [showGeneralPool,setShowGeneralPool]=useState(false);
  const [showDeck,setShowDeck]=useState(false);
  const [showDiscard,setShowDiscard]=useState(false);
  const [showGrave,setShowGrave]=useState(false);
  const [showPauseMenu,setShowPauseMenu]=useState(false);
  const [snapshotMessage,setSnapshotMessage]=useState('');
  const [showAbandonConfirm,setShowAbandonConfirm]=useState(false);
  const [showInGameRules,setShowInGameRules]=useState(false);
  const [showInGameSettings,setShowInGameSettings]=useState(false);
  const [hovIdx,setHovIdx]=useState<number|null>(null);
  const [depNotice,setDepNotice]=useState<string|null>(null);
  const [atkGen,setAtkGen]=useState<FieldGeneral|null>(null);
  const [atkRanged,setAtkRanged]=useState(false);
  const [atkCard,setAtkCard]=useState<General|GameCard|null>(null);
  const [movGen,setMovGen]=useState<FieldGeneral|null>(null);
  const [movTgt,setMovTgt]=useState<Position|null>(null);
  const [moveOptions,setMoveOptions]=useState<Position[]>([]);
  const [supGen,setSupGen]=useState<FieldGeneral|null>(null);
  const [supCards,setSupCards]=useState<(General|GameCard)[]>([]);
  const [armGen,setArmGen]=useState<FieldGeneral|null>(null);
  const [armCards,setArmCards]=useState<GameCard[]>([]);
  const [hitBaseIds,setHitBaseIds]=useState<number[]>([]);
  const [hitGeneralIds,setHitGeneralIds]=useState<string[]>([]);
  const [healGeneralIds,setHealGeneralIds]=useState<string[]>([]);
  const [screenShaking,setScreenShaking]=useState(false);
  const prevBaseHpRef=useRef<Record<number, number> | null>(null);
  const prevGeneralHpRef=useRef<Record<string, number>>({});
  const boardViewportRef=useRef<HTMLDivElement | null>(null);
  const boardContentRef=useRef<HTMLDivElement | null>(null);
  const [boardScale,setBoardScale]=useState(1);
  // v2.8.34 attack preview: hovered target prediction during attack targeting.
  const [atkPreviewKey,setAtkPreviewKey]=useState<string|null>(null);
  const [_atkPrevMap,_setAtkPrevMap]=useState<Record<string,AttackPrediction>>({});
  // Preview helpers — available once atkCard/atGen are declared above.
  const _atkPreview=(atkCard&&atkGen)?_atkPrevMap:null as Record<string,AttackPrediction>|null;
  const _previewFor=(tid:string)=>(_atkPreview&&(tid in _atkPreview))?_atkPreview[tid]:null;
  const _onTargetHover=(tid:string,fu?:FieldGeneral,isBaseTarget?:boolean)=>{
    if(!atkCard||!atkGen){_setAtkPrevMap({});setAtkPreviewKey(null);return;}
    let pred:AttackPrediction|undefined;
    if(isBaseTarget){
      const dmg=getAttackValue(atkGen,atkRanged,{ledger:engineState.statModifiers,target:ledgerTargetOf(atkGen)});
      pred={baseDamage:dmg,takenDamage:dmg,hpLost:dmg,armorLost:0,newHp:0,newArmor:0,isBase:true as const};
    }else if(fu){
      const dmg=getAttackValue(atkGen,atkRanged,{ledger:engineState.statModifiers,target:ledgerTargetOf(atkGen)});
      pred=predictAttack(dmg,fu.currentHp,fu.currentArmor,engineState.statModifiers,Number(fu.ownerId),String(getRuntimeCardId(fu.general)),maxHpOf(fu),ledgerTargetOf(atkGen),atkRanged);
    }
    if(pred){_setAtkPrevMap(p=>({...p,[tid]:pred!}));setAtkPreviewKey(tid);}else{setAtkPreviewKey(null);}
  };
  const _clearPreview=()=>{const tid=atkPreviewKey;if(tid){_setAtkPrevMap(p=>{const n={...p};delete n[tid];return n;});setAtkPreviewKey(null);}};

  // 回合边界守卫（纯展示层）：移动选格横幅浮起时"结束回合"仍可点，旧的
  // 高亮/横幅会漏进下一回合（HANDOFF §12-0 P5 残留）。采用 React 官方的
  // 渲染期 state 调整模式，回合键一变即清移动选择，不经 effect。
  const turnKey=`${round}:${cpi}`;
  const [adjTurnKey,setAdjTurnKey]=useState(turnKey);
  if(adjTurnKey!==turnKey){
    setAdjTurnKey(turnKey);
    setMovGen(null);setMovTgt(null);setMoveOptions([]);
  }

  const cp=players[cpi] ?? players.find(p => p.isAlive !== false) ?? players[0];
  // 左上角那行「玩家X的回合：正在抽卡／正在行动／正在结束回合」——只读 store 现成的阶段读数。
  const statusPlayerId=statusPhase==='drawing'&&statusDrawContext?statusDrawContext.playerId:cp?.id;
  const statusPlayer=players.find(p=>p.id===statusPlayerId)??cp;
  const statusStage=statusPhase==='drawing'||statusTurnPhase==='draw'
    ?'正在抽卡'
    :(turnEndAsk||guestTurnEndAsk||statusTurnPhase==='end'?'正在结束回合':'正在行动');
  const turnStatusText=`${statusPlayer?.name??''}的回合：${statusStage}`;

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (showInGameRules || showInGameSettings) return;
      event.preventDefault();
      setShowPauseMenu(open => !open);
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [showInGameRules, showInGameSettings]);

  const validTgts=useMemo(()=>atkGen?getValidTargets(atkGen,players,atkRanged,engineState.statModifiers):[],[atkGen,players,atkRanged,engineState.statModifiers]);

  const deckPreview = useMemo(() => {
    if (!showDeck || seatLocked) return [] as GameCard[];
    return [...cardDeck].sort((a, b) => {
      const orderDiff = cardTypeOrder[a.type] - cardTypeOrder[b.type];
      return orderDiff !== 0 ? orderDiff : a.name.localeCompare(b.name, 'zh-CN');
    });
  }, [showDeck, cardDeck, seatLocked]);

  const deckTypeCounts = useMemo(() => ({
    粮草: cardDeck.filter(c => c.type === '粮草').length,
    材料: cardDeck.filter(c => c.type === '材料').length,
    军备: cardDeck.filter(c => c.type === '军备').length,
  }), [cardDeck]);

  const generalPoolPreview = useMemo(() => {
    if (!cp) return [] as General[];
    if (!showGeneralPool || seatLocked) return [] as General[];
    return [...cp.generalPool].sort((a, b) => {
      if (a.type !== b.type) return a.type === '武将' ? -1 : 1;
      if (a.faction !== b.faction) return a.faction.localeCompare(b.faction, 'zh-CN');
      return a.name.localeCompare(b.name, 'zh-CN');
    });
  }, [showGeneralPool, cp, seatLocked]);

  const generalPoolCounts = useMemo(() => {
    if (!cp) return { 武将: 0, 文将: 0, 魏: 0, 蜀: 0, 吴: 0, 群: 0, 晋: 0 };
    return ({
      武将: cp.generalPool.filter(g => g.type === '武将').length,
      文将: cp.generalPool.filter(g => g.type === '文将').length,
      魏: cp.generalPool.filter(g => g.faction === '魏').length,
      蜀: cp.generalPool.filter(g => g.faction === '蜀').length,
      吴: cp.generalPool.filter(g => g.faction === '吴').length,
      群: cp.generalPool.filter(g => g.faction === '群').length,
      晋: cp.generalPool.filter(g => g.faction === '晋').length,
    });
  }, [cp]);

  useEffect(() => {
    const viewport = boardViewportRef.current;
    const content = boardContentRef.current;
    if (!viewport || !content) return;
    const measure = () => {
      const availableWidth = Math.max(1, viewport.clientWidth - 12);
      const availableHeight = Math.max(1, viewport.clientHeight - 12);
      const naturalWidth = Math.max(1, content.offsetWidth);
      const naturalHeight = Math.max(1, content.offsetHeight);
      const next = Math.max(0.52, Math.min(1, availableWidth / naturalWidth, availableHeight / naturalHeight));
      setBoardScale(prev => Math.abs(prev-next)<0.01 ? prev : next);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(viewport);
    ro?.observe(content);
    window.addEventListener('resize', measure);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, [players.length]);

  useEffect(()=>{
    const currentBaseMap: Record<number, number> = Object.fromEntries(players.map(p=>[p.id,p.baseHp]));
    const currentGeneralMap: Record<string, number> = Object.fromEntries(
      players.flatMap(p=>p.fieldGenerals.map(fg=>[getRuntimeCardId(fg.general), fg.currentHp] as const))
    );

    if(prevBaseHpRef.current===null){
      prevBaseHpRef.current=currentBaseMap;
      prevGeneralHpRef.current=currentGeneralMap;
      return;
    }

    const damagedBaseIds = players
      .filter(p => (prevBaseHpRef.current?.[p.id] ?? p.baseHp) > p.baseHp)
      .map(p => p.id);

    const damagedGeneralIds = Object.entries(currentGeneralMap)
      .filter(([id, hp]) => (prevGeneralHpRef.current[id] ?? hp) > hp)
      .map(([id]) => id);

    const healedGeneralIds = Object.entries(currentGeneralMap)
      .filter(([id, hp]) => (prevGeneralHpRef.current[id] ?? hp) < hp)
      .map(([id]) => id);

    const timers:number[]=[];
    if(damagedBaseIds.length>0 || damagedGeneralIds.length>0){
      if(damagedBaseIds.length>0) setHitBaseIds(damagedBaseIds);
      if(damagedGeneralIds.length>0) setHitGeneralIds(damagedGeneralIds);
      setScreenShaking(true);
      timers.push(window.setTimeout(()=>setHitBaseIds([]), 900));
      timers.push(window.setTimeout(()=>setHitGeneralIds([]), 900));
      timers.push(window.setTimeout(()=>setScreenShaking(false), 500));
    }
    if(healedGeneralIds.length>0){
      setHealGeneralIds(healedGeneralIds);
      timers.push(window.setTimeout(()=>setHealGeneralIds([]), 900));
    }

    prevBaseHpRef.current=currentBaseMap;
    prevGeneralHpRef.current=currentGeneralMap;
    // Do not return a dependency-change cleanup here. React re-renders this effect
    // whenever any player state changes; cancelling the flash timers on every
    // ordinary action left the hit class stuck on the board. The timers are
    // intentionally allowed to finish on their own.
  },[players]);

  // Auto-dismiss the "X势力击破" overlay after a short dramatic pause
  useEffect(()=>{
    if(!defeatEvent) return;
    const t=window.setTimeout(()=>clearDefeatEvent(), 2200);
    return ()=>window.clearTimeout(t);
  },[defeatEvent,clearDefeatEvent]);

  // Auto-dismiss skill activations
  useEffect(()=>{
    if(skillActivations.length===0)return;
    const timers=skillActivations.map(a=>window.setTimeout(()=>clearSkillActivation(a.id),3000));
    return()=>{timers.forEach(t=>window.clearTimeout(t));};
  },[skillActivations,clearSkillActivation]);

  if(!cp) return null;

  const activeIndex=Math.max(0,players.findIndex(p=>p.id===cp.id));
  // 视角轴与动手轴分家：`activeIndex` 管"谁在动手"（手牌、征召名单、登场合法性、高亮），
  // `viewIndex` 只管"哪一席画在下面"。本地没人传 viewSeat ⇒ 两者恒等 ⇒ 画面一字不差。
  const viewIndex=resolveViewIndex(players, activeIndex, viewSeat);

  // ── find generals at positions ──
  const allFg=players.flatMap(p=>p.fieldGenerals);
  const fgAt=(areaId:number,zone:'camp'|'front',slot:number)=>allFg.find(fg=>fg.position.zone===zone&&fg.position.areaOwnerId===areaId&&fg.position.slot===slot);
  const battleFg=(slot:number)=>allFg.find(fg=>fg.position.zone==='battle'&&fg.position.slot===slot);
  const ownerOf=(fg:FieldGeneral)=>players.find(p=>p.id===fg.ownerId);

  // ── actions ──
  const startDeploy=(g:General)=>{setDepGen(g);setDepCards([]);setVm('deploy');};
  const toggleDep=(c:General|GameCard)=>{
    const key=getRuntimeCardId(c);if(depCards.some(x=>getRuntimeCardId(x)===key)){setDepCards(p=>p.filter(x=>getRuntimeCardId(x)!==key));return;}
    if(depGen&&depCards.length<depGen.hp)setDepCards(p=>[...p,c]);
  };
  const confirmDep=()=>{if(depCards.length>0)setVm('deployTarget');};
  const doDeploy=(slot:number)=>{
    if(!depGen||depCards.length===0)return;
    const success=deployGeneral(depGen,slot,depCards);
    if(!success){
      setDepNotice('登场失败：请重新选择');
      setTimeout(()=>setDepNotice(null),1500);
      return;
    }
    setDepNotice(depGen.name);setTimeout(()=>setDepNotice(null),1200);
    setDepGen(null);setDepCards([]);setVm('board');
  };
  const cancelDep=()=>{setDepGen(null);setDepCards([]);setVm('board');};

  const startAtk=(fg:FieldGeneral,ranged:boolean)=>{
    if(cp.hand.length===0)return;
    setAtkGen(fg);setAtkRanged(ranged);setAtkCard(null);setIns(null);setVm('selectAttackCard');
  };
  const resetAtk=()=>{setAtkGen(null);setAtkRanged(false);setAtkCard(null);_setAtkPrevMap({});setAtkPreviewKey(null);setVm('board');};
  const pickAtkCard=(c:General|GameCard)=>{setAtkCard(c);setVm('board');};
  const doAtk=(tid:string)=>{if(atkGen&&atkCard){attackTarget(getRuntimeCardId(atkGen.general),tid,atkRanged,atkCard);resetAtk();}};

  const startMove=(fg:FieldGeneral)=>{
    const tgts=getMoveTargets(fg,players);if(tgts.length===0)return;
    const isSch=fg.general.type==='文将';
    if(isSch&&cp.hand.length===0)return;
    setMovGen(fg);
    setIns(null);

    // Only movement that starts in the battle zone requires an explicit
    // destination selection. Camp/front movement keeps the original
    // one-path convenience: the only legal destination is resolved directly.
    if(fg.position.zone!=='battle' && tgts.length===1){
      const target=tgts[0];
      setMoveOptions([]);
      setMovTgt(target);
      if(isSch){
        setVm('selectMoveCard');
        return;
      }
      moveGeneral(getRuntimeCardId(fg.general),target);
      setMovGen(null);setMovTgt(null);setVm('board');
      return;
    }

    // Battle-zone movement always asks the player to choose a destination,
    // even when there is only one legal direction. This prevents accidental
    // movement into the wrong player's front line and keeps cancellation clear.
    setMoveOptions(tgts);
    setMovTgt(null);
    setVm('board');
  };
  const chooseMoveTarget=(target:Position)=>{
    if(!movGen)return;
    const isSch=movGen.general.type==='文将';
    setMovTgt(target);
    setMoveOptions([]);
    if(isSch){setVm('selectMoveCard');return;}
    moveGeneral(getRuntimeCardId(movGen.general),target);
    setMovGen(null);setMovTgt(null);setVm('board');
  };
  const pickMoveCard=(c:General|GameCard)=>{if(movGen&&movTgt){moveGeneral(getRuntimeCardId(movGen.general),movTgt,c);setMovGen(null);setMovTgt(null);setMoveOptions([]);setIns(null);setVm('board');}};
  const cancelMov=()=>{setMovGen(null);setMovTgt(null);setMoveOptions([]);setVm('board');};

  const startSup=(fg:FieldGeneral)=>{if(cp.hand.length===0)return;setSupGen(fg);setSupCards([]);setIns(null);setVm('selectSupplyCards');};
  const toggleSup=(c:General|GameCard)=>{
    if(!supGen)return;
    const inE=isInEnemyTerritory(supGen);const extra=inE?1:0;
    const mx=maxHpOf(supGen)-supGen.currentHp+extra; // max cards = heal amount + extra cost
    if(supCards.some(x=>getRuntimeCardId(x)===getRuntimeCardId(c))){setSupCards(p=>p.filter(x=>getRuntimeCardId(x)!==getRuntimeCardId(c)));return;}
    if(supCards.length<mx)setSupCards(p=>[...p,c]);
  };
  const confirmSup=()=>{if(supGen&&supCards.length>0){supplyGeneral(getRuntimeCardId(supGen.general),supCards);setSupGen(null);setSupCards([]);setVm('board');}};
  const cancelSup=()=>{setSupGen(null);setSupCards([]);setVm('board');};

  // Armor actions
  const startArm=(fg:FieldGeneral)=>{const armorInHand=cp.hand.filter(c=>!isGen(c)&&(c as GameCard).type==='军备') as GameCard[];if(armorInHand.length===0)return;setArmGen(fg);setArmCards([]);setIns(null);setVm('selectArmorCards');};
  const toggleArm=(c:GameCard)=>{if(!armGen)return;const mx=maxHpOf(armGen)-armGen.currentArmor;if(armCards.some(x=>getRuntimeCardId(x)===getRuntimeCardId(c))){setArmCards(p=>p.filter(x=>getRuntimeCardId(x)!==getRuntimeCardId(c)));return;}if(armCards.length<mx)setArmCards(p=>[...p,c]);};
  const confirmArm=()=>{if(armGen&&armCards.length>0){const ok=armGeneral(getRuntimeCardId(armGen.general),armCards);if(ok){setArmGen(null);setArmCards([]);setVm('board');}}};
  const cancelArm=()=>{setArmGen(null);setArmCards([]);setVm('board');};

  const clickFg=(fg:FieldGeneral)=>{
    if(inspectLocked){setIns({type:'fieldGeneral',fieldGeneral:fg,playerId:fg.ownerId});setVm('inspect');return;}
    if(atkCard&&atkGen&&validTgts.some(t=>t.id===getRuntimeCardId(fg.general))&&getRuntimeCardId(fg.general)!==getRuntimeCardId(atkGen.general)){doAtk(getRuntimeCardId(fg.general));return;}
    setIns({type:'fieldGeneral',fieldGeneral:fg,playerId:fg.ownerId});setVm('inspect');
  };
  const clickBase=(pid:number)=>{
    if(!atkCard||!atkGen)return;
    if(validTgts.some(t=>t.id===`base_${pid}`)&&pid!==cp.id)doAtk(`base_${pid}`);
  };

  // ── layout ──
  // 摆放的规则在 `gameBoard/seatLayout.ts`（逐格对照拆轴前那段 `arrange()` 的证人在那里）。
  // 下面那一席跟着**视角**走，其余一切都还跟着**动手的那一席**走。
  const arr=placeSeats(players, viewIndex);
  const bot=arr.find(x=>x.pos==='bottom')!.player;
  const top=arr.find(x=>x.pos==='top')?.player;
  const lft=arr.find(x=>x.pos==='left')?.player;
  const rgt=arr.find(x=>x.pos==='right')?.player;

  // ── slot rendering ──
  const Slot=({zone,slot,areaOwner,fg}:{zone:'camp'|'front';slot:number;areaOwner:Player;fg?:FieldGeneral})=>{
    const bc=factionColors[areaOwner.faction!]||'#666';
    const isBase=zone==='camp'&&slot===1;
    const atkFg=!!(atkCard&&fg&&validTgts.some(t=>t.id===getRuntimeCardId(fg.general)));
    const atkBase=!!(atkCard&&isBase&&validTgts.some(t=>t.id===`base_${areaOwner.id}`));
    const moveTarget=!!moveOptions.find(t=>t.zone===zone&&t.areaOwnerId===areaOwner.id&&t.slot===slot);
    const canDep=vm==='deployTarget'&&areaOwner.id===cp.id&&zone==='camp'&&slot!==1&&!fg;
    // 问窗那三态：蓝＝清单里且可发动（复用既有的青框那一串、闪），黄＝清单里但不可发动
    // （琥珀框、**不闪**），不相关＝既不进蓝也不进黄。原因文字一律读 `disabledReason` 原文。
    const ask=fg?askItemOf(fg.general):null;
    const askBlue=!!ask?.activatable;
    const askYellow=!!ask&&!ask.activatable;

    if(isBase){
      const fl=Math.min(5,areaOwner.baseHp);
      const baseHit = hitBaseIds.includes(areaOwner.id);
      return(<button type="button" onClick={()=>atkBase&&clickBase(areaOwner.id)} onMouseEnter={()=>_onTargetHover(`base_${areaOwner.id}`,undefined,true)} onMouseLeave={_clearPreview}
        className={`relative flex h-[88px] w-[72px] flex-col items-center justify-center rounded-lg border-2 transition-all ${atkBase?'animate-pulse ring-2 ring-red-500':''} ${baseHit?'animate-base-hit animate-pulse-glow ring-2 ring-red-400':''}`}
        style={{borderColor:atkBase?'#ef4444':baseHit?'#f87171':bc,background:`linear-gradient(180deg,${bc}30 0%,${bc}10 100%)`}}>
        <div className="absolute -top-3 left-0 right-0 flex justify-center gap-0.5">{[0,1,2,3,4].map(i=><span key={i} className="text-[8px]" style={{opacity:i<fl?1:0.15}}>🚩</span>)}</div>
        <div className="text-xl">🏯</div>
        <p className="text-[10px] font-black" style={{color:bc}}>营地</p>
        <p className={`text-xs font-black ${baseHit?'text-red-300 animate-number-pop':'text-red-400'}`}>❤️{areaOwner.baseHp}</p>
      </button>);
    }

    const fgColor=fg?factionColors[ownerOf(fg)?.faction||areaOwner.faction!]:bc;
    const generalHit=!!(fg&&hitGeneralIds.includes(getRuntimeCardId(fg.general)));
    const generalHeal=!!(fg&&healGeneralIds.includes(getRuntimeCardId(fg.general)));
    const generalVisual = fg ? getGeneralCardVisual(
      fg.general,
      areaOwner.faction,
      generalHit || generalHeal ? 'rgba(0,0,0,0.46)' : 'rgba(0,0,0,0.40)'
    ) : null;
    return(<button type="button"
      onClick={()=>{
        if(inspectLocked){if(fg)clickFg(fg);return;}
        if(fg)askSlotClick(fg,ask);else if(canDep)doDeploy(slot===0?0:2);else if(moveTarget)chooseMoveTarget({zone,slot,areaOwnerId:areaOwner.id});
      }}
      onMouseEnter={()=>fg&&_onTargetHover(getRuntimeCardId(fg.general),fg)}
      onMouseLeave={_clearPreview}
      className={`relative flex h-[88px] w-[72px] items-center justify-center rounded-lg border-2 transition-all ${(fg||canDep||moveTarget)?'cursor-pointer hover:brightness-125':'cursor-default'} ${atkFg?'animate-pulse ring-2 ring-red-500':''} ${moveTarget?'animate-pulse ring-2 ring-cyan-400':''} ${askBlue?'animate-pulse ring-2 ring-cyan-400':''} ${askYellow?'ring-2 ring-amber-400':''} ${generalHit?'animate-base-hit':''}`}
      style={{
        ...(generalVisual ?? {}),
        ...(inspectLocked&&fg?{pointerEvents:'auto' as const}:{}),
        borderColor: moveTarget ? '#22d3ee' : atkFg ? '#ef4444' : fg ? (generalVisual?.borderColor ?? fgColor) : canDep ? '#22c55e' : `${bc}55`,
        ...(fg ? {} : { background: canDep ? 'rgba(34,197,94,0.12)' : moveTarget ? 'rgba(34,211,238,0.12)' : 'rgba(0,0,0,0.28)' }),
      }}>
      {fg?(<div className="px-0.5 text-center"><div className="text-xl">{fg.general.type==='武将'?'⚔️':'📜'}</div><p className="truncate text-[9px] font-black leading-tight text-amber-200">{fg.general.name}{fg.isArming&&<span className="text-[7px] text-blue-300"> 整备</span>}</p>{fg.currentArmor>0&&<p className="text-[8px] text-blue-300">🛡️{fg.currentArmor}</p>}<p className={`text-[9px] ${generalHit?'text-red-300 animate-number-pop':generalHeal?'text-green-300 animate-number-pop-heal':'text-red-400'}`}>❤️{fg.currentHp}/{maxHpOf(fg)}</p></div>):(<span className="text-[9px] text-amber-700/30">{moveTarget?'可前进':zone==='camp'?'营地区域':'前线'}</span>)}
    </button>);
  };

  const BSlot=({slot}:{slot:number})=>{
    const fg=battleFg(slot);
    const atkOk=!!(atkCard&&fg&&validTgts.some(t=>t.id===getRuntimeCardId(fg.general)));
    const generalHit=!!(fg&&hitGeneralIds.includes(getRuntimeCardId(fg.general)));
    const generalHeal=!!(fg&&healGeneralIds.includes(getRuntimeCardId(fg.general)));
    const moveTarget=!!moveOptions.find(t=>t.zone==='battle'&&t.areaOwnerId===null&&t.slot===slot);
    // 战场那一行也走同一份候选账：问窗开着时该亮的枚不因它挪到战场就不亮。
    const ask=fg?askItemOf(fg.general):null;
    const askBlue=!!ask?.activatable;
    const askYellow=!!ask&&!ask.activatable;
    const o=fg?ownerOf(fg):null;const c=o?.faction?factionColors[o.faction]:'#444';
    const generalVisual = fg ? getGeneralCardVisual(
      fg.general,
      o?.faction,
      generalHit || generalHeal ? 'rgba(0,0,0,0.46)' : 'rgba(0,0,0,0.40)'
    ) : null;
    return(<button type="button" onClick={()=>{if(inspectLocked){if(fg)clickFg(fg);return;}if(fg)askSlotClick(fg,ask);else if(moveTarget)chooseMoveTarget({zone:'battle',slot,areaOwnerId:null});}} onMouseEnter={()=>fg&&_onTargetHover(getRuntimeCardId(fg.general),fg)} onMouseLeave={_clearPreview}
      className={`flex h-[88px] w-[72px] items-center justify-center rounded-lg border-2 transition-all ${fg||moveTarget?'cursor-pointer hover:brightness-125':'cursor-default'} ${atkOk?'animate-pulse ring-2 ring-red-500':''} ${moveTarget?'animate-pulse ring-2 ring-cyan-400':''} ${askBlue?'animate-pulse ring-2 ring-cyan-400':''} ${askYellow?'ring-2 ring-amber-400':''} ${generalHit?'animate-base-hit':''}`}
      style={{
        ...(generalVisual ?? {}),
        ...(inspectLocked&&fg?{pointerEvents:'auto' as const}:{}),
        borderColor: moveTarget ? '#22d3ee' : atkOk ? '#ef4444' : fg ? (generalVisual?.borderColor ?? c) : '#333',
        ...(fg ? {} : { background: moveTarget ? 'rgba(34,211,238,0.12)' : 'rgba(0,0,0,0.4)' }),
      }}>
      {fg?(<div className="text-center"><div className="text-xl">{fg.general.type==='武将'?'⚔️':'📜'}</div><p className="text-[9px] font-black leading-tight text-amber-200">{fg.general.name}{fg.isArming&&<span className="text-[7px] text-blue-300"> 整备</span>}</p>{fg.currentArmor>0&&<p className="text-[8px] text-blue-300">🛡️{fg.currentArmor}</p>}<p className={`text-[9px] ${generalHit?'text-red-300 animate-number-pop':generalHeal?'text-green-300 animate-number-pop-heal':'text-red-400'}`}>❤️{fg.currentHp}/{maxHpOf(fg)}</p></div>):(<span className={`text-[9px] ${moveTarget?'text-cyan-300':'text-amber-700/20'}`}>{moveTarget?'可前进':'战场'}</span>)}
    </button>);
  };

  const canUse=(c:General|GameCard)=>!(vm==='deploy'&&depGen&&c.id===depGen.id);

  const saveGameSnapshot = () => {
    try {
      const state = useGameStore.getState();
      const saved = saveLocalGameSnapshot(state.createSerializedSnapshot(state.roomName));
      setSnapshotMessage(saved ? '对局已保存' : '保存失败，请稍后再试');
      return saved;
    } catch (error) {
      console.error('[Recovery] Local snapshot save failed', error);
      setSnapshotMessage('保存失败，请稍后再试');
      return false;
    }
  };

  const saveAndExit = () => {
    // 保存失败时绝不退局——否则"保存并退出"会变成无痕丢档。
    if (saveGameSnapshot()) window.setTimeout(() => resetGame(), 250);
  };

  const abandonAndExit = () => {
    setShowAbandonConfirm(false);
    clearLocalGameSnapshot();
    resetGame();
  };

  const restartGame = () => {
    const playerCount = players.length;
    clearLocalGameSnapshot();
    resetGame();
    const store = useGameStore.getState();
    store.setPlayerCount(playerCount);
    store.createRoom();
  };

  return(
    <div className={`relative flex h-screen flex-col overflow-hidden text-white ${screenShaking?'animate-screenShake':''}`} style={{background:'radial-gradient(ellipse at center,#1a1a2e 0%,#0d0d1a 60%,#000 100%)'}}>
      <button
        onClick={()=>{setShowPauseMenu(true);setSnapshotMessage('');}}
        className="fixed left-3 top-1/2 z-50 -translate-y-1/2 rounded-lg border border-purple-400/70 bg-purple-950/95 px-4 py-3 text-sm font-black text-purple-100 shadow-lg shadow-purple-950/50 hover:bg-purple-800"
      >
        ⏸️ 菜单
      </button>
      {/* top bar */}
      <div style={{pointerEvents: seatLocked ? 'none' : undefined}} className="z-20 flex flex-shrink-0 items-center justify-between border-b border-amber-800/20 bg-black/60 px-2 sm:px-4 py-1 sm:py-1.5">
        <div className="flex items-center gap-2 sm:gap-4"><span className="text-xs sm:text-sm font-bold text-amber-400">第{round}轮</span><span data-role="turn-status" className="text-xs sm:text-sm font-bold text-amber-100">{turnStatusText}</span></div>
        <div className="flex items-center gap-1 sm:gap-2 flex-wrap">
          <button onClick={()=>setShowGeneralPool(true)} className="rounded border border-emerald-800/30 bg-emerald-900/30 px-2.5 py-1 text-xs text-emerald-300">👤将领池({cp.generalPool.length})</button>
          <button onClick={()=>setShowDeck(true)} className="rounded border border-blue-800/30 bg-blue-900/30 px-2.5 py-1 text-xs text-blue-300">🎴抽牌堆({cardDeck.length})</button>
          <button onClick={()=>setShowDiscard(true)} className="rounded border border-amber-800/30 bg-amber-900/30 px-2.5 py-1 text-xs text-amber-300">📋弃牌堆({discardPile.length})</button>
          <button onClick={()=>setShowGrave(true)} className="rounded border border-red-800/30 bg-red-900/30 px-2.5 py-1 text-xs text-red-300">💀墓地({players.reduce((s,p)=>s+p.graveyard.length,0)})</button>
        </div>
      </div>
      {/* player bar */}
      <div style={{pointerEvents: seatLocked ? 'none' : undefined}} className="flex flex-shrink-0 items-center justify-center gap-3 bg-black/30 px-4 py-1">
        {players.map(p=>{const a=p.id===cp.id;const c=factionColors[p.faction!];return(
          <div key={p.id} className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${a?'border-amber-500/60 bg-amber-900/20':!p.isAlive?'border-gray-800/30 opacity-30':'border-gray-700/20'}`}>
            <div className="h-2 w-2 rounded-full" style={{backgroundColor:c}}/><span className="text-[11px] font-bold" style={{color:c}}>{p.isAi?'🤖':''}{p.name}</span><span className="text-[10px] text-red-400/80">🏯{p.baseHp}</span><span className="text-[10px] text-amber-300/50">🃏{p.hand.length}</span></div>);})}
      </div>
      {/* board */}
      <div ref={boardViewportRef} style={{pointerEvents: seatLocked ? 'none' : undefined}} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-2">
        <div ref={boardContentRef} className="flex flex-col items-center gap-2 board-scale" style={{transform:`scale(${boardScale})`,transformOrigin:'center center',willChange:'transform'}}>
          {top&&<div className="flex flex-col items-center"><span className="mb-1 text-[10px] font-bold" style={{color:factionColors[top.faction!]}}>{top.name}({top.faction})</span><TerritoryTop p={top} fgAt={fgAt} Slot={Slot}/></div>}
          <div className="flex items-center gap-4">
            {lft&&<div className="flex flex-col items-center"><span className="mb-1 text-[10px] font-bold" style={{color:factionColors[lft.faction!]}}>{lft.name}</span><TerritorySide p={lft} side="left" fgAt={fgAt} Slot={Slot}/></div>}
            <div className="relative mx-2">
              <div className="absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] font-bold tracking-[0.2em] text-amber-600/50">⚔ 战 场 ⚔</div>
              <div className="rounded-xl border border-amber-800/20 bg-black/20 p-3"><div className="flex gap-1">{Array.from({length:players.length},(_,i)=><BSlot key={i} slot={i}/>)}</div></div>
            </div>
            {rgt&&<div className="flex flex-col items-center"><span className="mb-1 text-[10px] font-bold" style={{color:factionColors[rgt.faction!]}}>{rgt.name}</span><TerritorySide p={rgt} side="right" fgAt={fgAt} Slot={Slot}/></div>}
          </div>
          {/* 这一句原来是混的：前半跟着**视角**（`bot`），后半「你的回合／AI 出手中」说的却是
              **动手轴**。拆轴前两者恒等所以听不出来；现在后半跟着 `cp` 取，并且只在"下面这一格
              正是动手那一席"时才说出口——客人盯着自己的营地时，绝不会被一句「你的回合」骗。
              本地热座（`bot`＝`cp`）渲染出的字符与拆轴前逐字相同，没新增任何一句玩家看得见的词。 */}
          <div className="flex flex-col items-center"><TerritoryBottom p={bot} fgAt={fgAt} Slot={Slot}/><span className="mt-1 text-[10px] font-bold" style={{color:factionColors[bot.faction!]}}>{bot.name}({bot.faction}){bot.id===cp.id&&<>{' — '}{cp.isAi?'AI 出手中…':'你的回合'}</>}</span></div>
        </div>
        {/* Skill activation notifications */}
        {skillActivations.length>0&&<div className="pointer-events-none absolute left-3 top-12 z-40 flex flex-col gap-2 max-w-xs">{skillActivations.map(a=>(
          <div key={a.id} className="rounded-lg border-2 bg-black/90 px-4 py-2.5 animate-slideUp" style={{borderColor:a.color+'80',boxShadow:`0 0 16px ${a.color}30`}}>
            <div className="flex items-center gap-2 mb-1"><span className="text-base">⚡</span><span className="text-sm font-black" style={{color:a.color}}>{a.generalName}</span><span className="text-[10px] px-1.5 py-0.5 rounded-full font-bold border" style={{color:a.color,borderColor:a.color+'50',backgroundColor:a.color+'15'}}>【{a.skillName}】</span></div>
            <p className="text-xs text-amber-200/80">{a.message}</p>
          </div>
        ))}</div>}
        {/* 2.2.25 §12-9c: reaction-window HUD — entry mechanism only, mirrors the resident container.
            While a turn-end ask owns this window (2.3.1), the dedicated ask HUD below replaces it.
            2.8.22：响应链问句活着时这里也让位——冻结世界里只有欠答那一席能动手。 */}
        {reactionWindow&&!(turnEndAsk&&reactionWindow.id===turnEndAsk.windowId)&&!reactionAsk&&<div className="absolute left-1/2 top-12 z-40 -translate-x-1/2">
          <div className="rounded-xl border-2 border-sky-500 bg-black/90 px-6 py-3 text-center animate-fadeIn" style={{boxShadow:'0 0 24px rgba(14,165,233,0.35)'}}>
            <p className="text-sm font-black text-sky-300">⏳ 反应窗口开启 · 等待通过</p>
            <p className="mt-0.5 text-[10px] text-sky-200/60">{reactionWindow.id}</p>
            <div className="mt-2 flex items-center justify-center gap-2">
              {reactionWindow.participants.map(pid=>{
                const name=players.find(p=>p.id===pid)?.name ?? `玩家${pid}`;
                const done=reactionWindow.passed.includes(pid);
                return done
                  ? <span key={pid} className="rounded-full border border-emerald-500/50 px-2 py-0.5 text-xs text-emerald-300">✓ {name}</span>
                  : <Btn key={pid} onClick={()=>passReaction(pid)}>🫱 {name} 通过</Btn>;
              })}
            </div>
          </div>
        </div>}
        {/* 2.6.3 choice HUD: the frozen world — while an offer is live only
            the debtor's pick dispatches (validator gate), so this HUD owns
            the screen. Options are the bridge's pre-translated branches. */}
        {pendingChoice&&<div className="absolute left-1/2 top-12 z-40 -translate-x-1/2">
          <div className="rounded-xl border-2 border-violet-500 bg-black/90 px-6 py-3 text-center animate-fadeIn" style={{boxShadow:'0 0 24px rgba(139,92,246,0.35)'}}>
            <p className="text-sm font-black text-violet-300">🔀 抉择 · {players.find(p=>p.id===pendingChoice.playerId)?.name ?? `玩家${pendingChoice.playerId}`}，请选择其一</p>
            <p className="mt-0.5 text-[10px] text-violet-200/60">{pendingChoice.key}</p>
            {/* 刀 1 追加㈠（业主 2026-11-06 原话＝"那种窗也要算 30 秒，时间到了默认选第一项"）：
                这一扇也进倒计时。读数仍只有导演那一个数；到点选的是下面**排第一而且此刻没被
                置灰**的那一项（置灰＝不过逐项门槛，见 `askClock.choiceAtDeadlineHit`）。 */}
            {askSecsLeft!==null&&<p className="mt-1 text-xs font-black tabular-nums text-violet-200">⏳ {askSecsLeft} 秒</p>}
            <div className="mt-2 flex flex-col gap-1.5">
              {pendingChoice.options.map((o,i)=>{
                // 刀2 (v2.8.11)：不过逐项门槛的分支照旧列出、置灰、写明原因
                // （用户口径①：技能信息本来就应该对玩家完全公开，不藏）。
                const locked=o.enabled===false;
                const reason=locked&&o.gateText?`不满足发动门槛：${o.gateText}`:o.label;
                return <button key={i} disabled={locked} onClick={()=>{if(!locked)chooseOption(i);}} title={reason}
                  className={`rounded-lg border px-3 py-1.5 text-left text-xs font-bold ${locked?'cursor-not-allowed border-amber-800/40 bg-violet-950/40 text-violet-100/30 grayscale':'border-violet-600/60 bg-violet-900/50 text-violet-100 hover:bg-violet-800/60'}`}>
                  {locked?'✕':'◈'} 选项{i+1}：{o.label}
                  {locked&&o.gateText&&<span className="ml-1 text-[10px] font-normal text-amber-300/70">（不满足：{o.gateText}）</span>}
                </button>;
              })}
            </div>
          </div>
        </div>}
        {/* 2.8.22 响应链问窗（§H9 第九/十轮）：可响应节点已从自动结算链搬出来
            开格排队，先开先问、一席一席绕座次。v2.9.16 询问制刀把这一扇窗的覆盖面
            从"受击／受伤两型"扩到**除「在场即生效」与「强制发动」以外的每一型**，
            所以问句里的时机名取自这一格自己的触发时机（词源＝triggerTypeLabels），
            组件不再自己猜那两声。人和 AI 读同一个派生点，只是 AI
            由自己的策略立刻作答。问句活着＝冻结世界：只有欠答那一席动手，且只有
            「发动某枚」与「跳过」两种动作（校验器门）。跳过是恒常出口（§12-61）。 */}
        {reactionAsk&&!pendingChoice&&<div className="absolute left-1/2 top-12 z-40 -translate-x-1/2">
          <div className="rounded-xl border-2 border-rose-500 bg-black/90 px-6 py-3 text-center animate-fadeIn" style={{boxShadow:'0 0 24px rgba(244,63,94,0.35)'}}>
            <p className="text-sm font-black text-rose-300">🔔 响应询问 · {players.find(p=>p.id===reactionAsk.playerId)?.name ?? `玩家${reactionAsk.playerId}`}（{reactionAsk.generalName}），{triggerTypeLabels[reactionAsk.trigger]}是否发动技能？</p>
            <p className="mt-0.5 text-[10px] text-rose-200/60">{reactionAsk.nodeKey}</p>
            {askSecsLeft!==null&&<p className="mt-1 text-xs font-black tabular-nums text-rose-200">⏳ {askSecsLeft} 秒</p>}
            <div className="mt-2 flex flex-col gap-1.5">
              {reactionAsk.options.map(o=>(
                <button key={o.skillId} onClick={()=>activateReactionSkill(o.skillId,reactionAsk.generalId)} title={o.label} className="rounded-lg border border-rose-600/60 bg-rose-900/50 px-3 py-1.5 text-left text-xs font-bold text-rose-100 hover:bg-rose-800/60">⚡ {reactionAsk.generalName}【{o.skillName}】<span className="mt-0.5 block text-[10px] font-normal text-rose-200/60">{o.label}</span></button>
              ))}
            </div>
            <div className="mt-2"><Btn onClick={skipReactionAsk}>🚫 跳过</Btn></div>
            <p className="mt-1 text-[10px] text-rose-200/40">跳过＝这一格一个也不发动，继续问下一席</p>
            {askWaitingNames.length>0&&<p className="mt-1 text-[10px] font-bold text-rose-200/70">还差谁没答：{askWaitingNames.join('、')}</p>}
          </div>
        </div>}
        {/* 2.3.1 turn-end ask HUD: real END_TURN is deferred until each candidate is
            activated (canonical ACTIVATE_SKILL) or the player declines. The window
            itself is container observation; the decisions inside it are recorded
            facts. Hidden while a choice debt is live (the frozen world above).
            2.8.17 (#42)：唯一出口＝「都不发动」（旧「跳过并结束回合」按用户裁决合并
            进这一个按钮）；完整模式把不满足门槛的技能照旧列出、置灰、写明原因。 */}
        {turnEndAsk&&!pendingChoice&&!reactionAsk&&<div className="absolute left-1/2 top-12 z-40 -translate-x-1/2">
          <div className="rounded-xl border-2 border-amber-500 bg-black/90 px-6 py-3 text-center animate-fadeIn" style={{boxShadow:'0 0 24px rgba(245,158,11,0.35)'}}>
            <p className="text-sm font-black text-amber-300">🌙 回合结束询问 · 是否发动将领技能？</p>
            <p className="mt-0.5 text-[10px] text-amber-200/60">{turnEndAsk.windowId}</p>
            {askSecsLeft!==null&&<p className="mt-1 text-xs font-black tabular-nums text-amber-200">⏳ {askSecsLeft} 秒</p>}
            <p className="mt-1 text-[10px] font-bold text-amber-200/70">就等你一席：{players.find(player=>player.id===turnEndAsk.playerId)?.name??`玩家${turnEndAsk.playerId}`}</p>
            {!turnEndAsk.candidates.some(c=>c.activatable)&&<p className="mt-1 text-[10px] text-amber-200/60">本回合这些技能都不可发动</p>}
            <div className="mt-2 flex flex-col gap-1.5">
              {turnEndAsk.candidates.map(c=>c.activatable
                ? <button key={c.skillId} onClick={()=>activateTurnEndSkill(c.skillId,c.generalId)} title={c.description} className="rounded-lg border border-amber-600/60 bg-amber-900/50 px-3 py-1.5 text-left text-xs font-bold text-amber-100 hover:bg-amber-800/60">⚡ {c.generalName}【{c.skillName}】<span className="mt-0.5 block text-[10px] font-normal text-amber-200/60">{c.description}</span></button>
                : <div key={c.skillId} title={c.disabledReason ?? c.description} className="cursor-not-allowed rounded-lg border border-amber-800/40 bg-amber-950/40 px-3 py-1.5 text-left text-xs font-bold text-amber-100/30 grayscale">✕ {c.generalName}【{c.skillName}】{c.disabledReason&&<span className="ml-1 text-[10px] font-normal text-amber-300/70">（{c.disabledReason}）</span>}</div>)}
            </div>
            <div className="mt-2"><Btn onClick={skipTurnEndAsk}>🚫 都不发动</Btn></div>
            <p className="mt-1 text-[10px] text-amber-200/40">都不发动＝一个也不发动，直接结束本回合</p>
          </div>
        </div>}
        {/* 刀 2（窄投影）：容器层的窗眼住在房主那台机器上，客人读的是房主按席投下来的窄
           * 投影——欠答那一席拿走题面/候选/可否/原因，别席收到的那一帧只有 "还差谁没答"；
           * 没挂窗（`null`）＝HUD 不出一格，连一句空话都不占。 */}
        {!turnEndAsk && guestAsk !== null && !pendingChoice && !reactionAsk && <div className="absolute left-1/2 top-12 z-40 -translate-x-1/2">
          <div className="rounded-xl border-2 border-amber-500 bg-black/90 px-6 py-3 text-center animate-fadeIn" style={{boxShadow:'0 0 24px rgba(245,158,11,0.35)'}}>
            {guestTurnEndAsk ? (
              <>
                <p className="text-sm font-black text-amber-300">🌙 回合结束询问 · 是否发动将领技能？</p>
                <p className="mt-0.5 text-[10px] text-amber-200/60">{guestTurnEndAsk.windowId}</p>
                <p className="mt-1 text-[10px] font-bold text-amber-200/70">就等你一席：{players.find(p=>p.id===guestTurnEndAsk.playerId)?.name??`玩家${guestTurnEndAsk.playerId}`}</p>
                {!guestTurnEndAsk.candidates.some(c=>c.activatable)&&<p className="mt-1 text-[10px] text-amber-200/60">本回合这些技能都不可发动</p>}
                <div className="mt-2 flex flex-col gap-1.5">
                  {guestTurnEndAsk.candidates.map(c=>c.activatable
                    ? <button key={c.skillId} onClick={()=>sendAskMove(`⚡${c.generalName}【${c.skillName}】`)} title={c.description} className="rounded-lg border border-amber-600/60 bg-amber-900/50 px-3 py-1.5 text-left text-xs font-bold text-amber-100 hover:bg-amber-800/60">⚡ {c.generalName}【{c.skillName}】<span className="mt-0.5 block text-[10px] font-normal text-amber-200/60">{c.description}</span></button>
                    : <div key={c.skillId} title={c.disabledReason ?? c.description} className="cursor-not-allowed rounded-lg border border-amber-800/40 bg-amber-950/40 px-3 py-1.5 text-left text-xs font-bold text-amber-100/30 grayscale">✕ {c.generalName}【{c.skillName}】{c.disabledReason&&<span className="ml-1 text-[10px] font-normal text-amber-300/70">（{c.disabledReason}）</span>}</div>)}
                </div>
                <div className="mt-2"><Btn onClick={sendAskMove.bind(null, '⏭️结束回合')}>🚫 都不发动</Btn></div>
                <p className="mt-1 text-[10px] text-amber-200/40">都不发动＝一个也不发动，直接结束本回合</p>
              </>
            ) : guestAsk.waitingSeats.length > 0 ? (
              <p className="mt-1 text-[10px] font-bold text-amber-200/70">还差谁没答：{guestAsk.waitingSeats.map(id => players.find(p => p.id === id)?.name ?? `玩家${id}`).join('、')}</p>
            ) : null}
          </div>
        </div>}
        {depNotice&&<div className="pointer-events-none absolute left-1/2 top-1/2 z-40 -translate-x-1/2 -translate-y-1/2"><div className="rounded-xl border-2 border-amber-500 bg-black/90 px-8 py-4 text-center animate-fadeIn"><p className="text-xl font-black text-amber-400">⚔️ 将领登场</p><p className="text-lg text-amber-200">{depNotice}</p></div></div>}
        {defeatEvent&&<div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center animate-fadeIn">
          <div className="absolute inset-0 bg-black/70 animate-screenShake"/>
          <div className="relative flex flex-col items-center gap-4 animate-base-hit">
            <div className="text-7xl animate-pulse-glow">💥🏯💥</div>
            <div className="rounded-2xl border-2 px-10 py-5 text-center" style={{borderColor:defeatEvent.faction?factionColors[defeatEvent.faction]:'#ef4444',background:'rgba(0,0,0,0.85)',boxShadow:`0 0 40px ${defeatEvent.faction?factionColors[defeatEvent.faction]:'#ef4444'}`}}>
              <p className="mb-1 text-sm tracking-[0.4em] text-red-300">营地击破</p>
              <p className="text-4xl font-black" style={{color:defeatEvent.faction?factionColors[defeatEvent.faction]:'#fca5a5'}}>{defeatEvent.faction?`${defeatEvent.faction}势力击破`:'势力击破'}</p>
              <p className="mt-2 text-sm text-amber-200/70">{defeatEvent.name}</p>
            </div>
          </div>
        </div>}
        {atkCard&&atkGen&&<div className="absolute left-1/2 top-2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-red-500 bg-red-900/90 px-5 py-2 animate-fadeIn"><span className="text-sm font-bold text-red-200">⚔️{atkRanged?'远程':'近战'}攻击 - 点击高亮目标</span><button onClick={resetAtk} className="rounded bg-gray-700 px-3 py-1 text-xs text-white">取消</button></div>}
        {/* v2.8.34 attack preview tooltip；配色按用户裁决第 5 条那一句改（v2.9.7）：
            「指向哪个目标就提前显示对方的体力/护甲变化（体力变化用黄色，护甲变化用蓝色）」。
            数字本身一个都没动——只把颜色与词按那一句对齐：HP→体力（黄）、N甲/无甲→护甲 −N／
            护甲不变（蓝）。伤害那一格没被这一句圈到，照旧红。 */}
        {atkCard&&atkGen&&atkPreviewKey&&(_previewFor(atkPreviewKey))&&(()=>{
          const p=_previewFor(atkPreviewKey)!;const pred=p.isBase!==true&&p.newHp>=0;
          return(<div className="pointer-events-none absolute left-1/2 top-[44px] z-30 -translate-x-1/2">
            <div className={`rounded-lg border px-2.5 py-1 text-xs font-bold shadow-lg ${pred?(p.hpLost>0?'border-red-500/70 bg-black/85 text-red-200':'border-blue-500/70 bg-black/85 text-blue-200'):'border-yellow-500/70 bg-black/85 text-yellow-200'}`} style={{whiteSpace:'nowrap'}}>
              {pred?(<>
                <span className="text-red-300">{p.baseDamage}伤</span>
                <span className="mx-0.5 text-amber-100/50">|</span>
                <span className="text-blue-300">{p.armorLost>0?`护甲 -${p.armorLost}`:'护甲不变'}</span>
                <span className="mx-0.5 text-amber-100/50">|</span>
                <span className="text-yellow-300">体力 {p.newHp}/{p.maxHp}</span>
              </>):null}
              {!pred&&<span>营地 -{p.baseDamage}</span>}
            </div>
          </div>);
        })()}
        {(vm==='board'||vm==='inspect')&&!atkCard&&<div className="absolute right-3 top-1/2 z-10 flex -translate-y-1/2 flex-col gap-2">
          <button onClick={endTurn} className="rounded-lg border border-red-700/50 bg-red-900/60 px-3 py-2.5 text-xs font-bold text-red-200">⏭️结束回合</button>
          <button onClick={()=>setSurConf(true)} className="rounded-lg border border-gray-700/40 bg-gray-900/60 px-3 py-2 text-xs font-bold text-gray-400">🏳️投降</button>
        </div>}
      </div>
      {/* overlays */}
      {vm==='deploy'&&<Bar><span className="text-sm text-amber-200">登场：<b className="text-amber-100">{depGen?.name}</b> <span className="text-amber-400/60">(消耗{depCards.length}/{depGen?.hp}张)</span></span><Btn ok={depCards.length>0} onClick={confirmDep}>确认位置</Btn><Btn onClick={cancelDep} red>取消</Btn></Bar>}
      {vm==='deployTarget'&&<div className="pointer-events-none absolute left-1/2 top-1/2 z-40 -translate-x-1/2 -translate-y-1/2"><div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-green-500/50 bg-black/90 px-5 py-2.5 shadow-xl"><span className="text-sm font-bold text-green-300 animate-pulse">📍请选择你的营地区域空格放置将领</span><Btn onClick={cancelDep} red>取消</Btn></div></div>}
      {vm==='selectAttackCard'&&<Bar><span className="text-sm font-bold text-red-300">选择一张手牌作为攻击消耗</span><Btn onClick={resetAtk}>取消</Btn></Bar>}
      {moveOptions.length>0&&movGen&&<Bar><span className="text-sm font-bold text-cyan-300">请选择一个高亮可进入区域</span><Btn onClick={cancelMov}>取消</Btn></Bar>}
      {vm==='selectMoveCard'&&<Bar><span className="text-sm font-bold text-blue-300">选择一张手牌作为移动消耗</span><Btn onClick={cancelMov}>取消</Btn></Bar>}
      {vm==='selectSupplyCards'&&supGen&&(()=>{
        const inE=isInEnemyTerritory(supGen);const extra=inE?1:0;
        const maxH=maxHpOf(supGen)-supGen.currentHp;
        const actualHeal=Math.max(0,supCards.length-extra);
        return <Bar><span className="text-sm text-green-300">选择补给手牌(已选{supCards.length}张{inE?`，含额外消耗1张`:``}，实际补给{Math.min(actualHeal,maxH)}点，最多{maxH}点)</span><Btn ok={supCards.length>extra} onClick={confirmSup}>确认补给</Btn><Btn onClick={cancelSup}>取消</Btn></Bar>;
      })()}
      {vm==='selectArmorCards'&&armGen&&(()=>{
        const maxAdd=maxHpOf(armGen)-armGen.currentArmor;
        return <Bar><span className="text-sm text-sky-300">选择军备牌叠甲(已选{armCards.length}张，最多{maxAdd}张，叠甲后进入整备状态)</span><Btn ok={armCards.length>0} onClick={confirmArm}>确认叠甲</Btn><Btn onClick={cancelArm}>取消</Btn></Bar>;
      })()}
      {/* hand */}
      <div className="z-20 flex-shrink-0 border-t border-amber-800/20 bg-black/70 px-2 sm:px-4 py-1 sm:py-1.5 hand-scale">
        <div className="mb-1 flex items-center gap-2"><span className="text-xs font-bold text-amber-400">🃏手牌({cp.hand.length})</span>
          {vm==='deploy'&&<span className="text-[11px] text-green-400">— 选择登场消耗</span>}
          {vm==='selectAttackCard'&&<span className="text-[11px] text-red-400">— 选择攻击消耗</span>}
          {vm==='selectMoveCard'&&<span className="text-[11px] text-blue-400">— 选择移动消耗</span>}
          {vm==='selectSupplyCards'&&<span className="text-[11px] text-green-400">— 选择补给用牌</span>}
          {vm==='selectArmorCards'&&<span className="text-[11px] text-sky-400">— 选择军备牌叠甲</span>}
        </div>
        <div className="flex min-h-[82px] items-end gap-1 overflow-x-auto pb-1" style={{pointerEvents: seatLocked ? 'none' : undefined}}>
          {seatLocked ? cp.hand.map((_,i)=>(
            <div key={`hidden-${i}`} className="relative flex h-[76px] w-[56px] flex-shrink-0 flex-col items-center justify-center rounded-lg border-2 border-amber-900/25 bg-gradient-to-br from-amber-950/50 to-black/70 text-amber-700/40">
              <span className="text-lg">🂠</span>
              <span className="text-[8px]">不公开</span>
            </div>
          )) : cp.hand.map((card,i)=>{
            const sd=vm==='deploy'&&depCards.some(x=>getRuntimeCardId(x)===getRuntimeCardId(card));
            const ss=vm==='selectSupplyCards'&&supCards.some(x=>getRuntimeCardId(x)===getRuntimeCardId(card));
            const sa=vm==='selectArmorCards'&&armCards.some(x=>getRuntimeCardId(x)===getRuntimeCardId(card));
            const dd=vm==='deploy'&&depGen&&getRuntimeCardId(depGen)===getRuntimeCardId(card);
            const h=hovIdx===i;
            const isArmorSelectable=vm==='selectArmorCards'&&!isGen(card)&&(card as GameCard).type==='军备';
            const generalVisual = isGen(card) ? getGeneralCardVisual(card, cp.faction, sd||ss||sa ? 'rgba(20,50,20,0.42)' : dd ? 'rgba(70,45,10,0.42)' : h ? 'rgba(0,0,0,0.60)' : 'rgba(0,0,0,0.40)') : null;
            const stateBorder = sd||ss||sa ? '#4ade80' : dd||h ? '#fbbf24' : null;
            return(<div key={`${getRuntimeCardId(card)}-${i}`} className={`relative w-[56px] flex-shrink-0 rounded-lg border-2 cursor-pointer transition-all duration-200 ${sd||ss||sa?'border-green-400 bg-green-900/40 -translate-y-3':dd?'border-amber-400 bg-amber-900/40 -translate-y-3':h?'z-30 -translate-y-4 scale-110 border-amber-400/60 bg-black/60 shadow-xl':'border-amber-800/25 bg-black/40 hover:-translate-y-1'} ${vm==='selectArmorCards'&&!isArmorSelectable&&!sa?'opacity-30':''}`}
              style={{height:h?'88px':'76px', ...(generalVisual ?? {}), ...(stateBorder ? {borderColor:stateBorder} : {})}} onMouseEnter={()=>setHovIdx(i)} onMouseLeave={()=>setHovIdx(null)}
              onClick={()=>{
                if(vm==='deploy'&&!dd&&canUse(card))toggleDep(card);
                else if(vm==='selectAttackCard')pickAtkCard(card);
                else if(vm==='selectMoveCard')pickMoveCard(card);
                else if(vm==='selectSupplyCards')toggleSup(card);
                else if(vm==='selectArmorCards'&&isArmorSelectable)toggleArm(card as GameCard);
                else if(isGen(card)){setIns({type:'general',general:card});setVm('inspect');}
                else{setIns({type:'card',card});setVm('inspect');}
              }}>
              <div className="p-1 text-center">{isGen(card)?(<><div className="mb-0.5 inline-block rounded px-1 text-[8px] font-bold" style={{backgroundColor:`${factionColors[card.faction]}40`,color:factionColors[card.faction]}}>{card.faction}</div><div className="text-base">{card.type==='武将'?'⚔️':'📜'}</div><p className="truncate text-[8px] font-bold leading-tight text-amber-200">{card.name}</p>{h&&<div className="text-[7px] text-amber-400/70">❤️{card.hp}</div>}</>):(<><div className="mt-1 text-base">{card.type==='粮草'?'🌾':card.type==='材料'?'⛏️':'🛡️'}</div><p className="truncate text-[8px] font-bold leading-tight text-amber-200">{card.name}</p><p className="text-[7px] text-amber-500/50">{card.type}</p></>)}</div>
              {(sd||ss||sa)&&<div className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-green-500 text-[8px] font-black text-white">✓</div>}
            </div>);
          })}
          {cp.hand.length===0&&<div className="flex h-[76px] w-full items-center justify-center text-sm text-amber-700/40">手牌为空</div>}
        </div>
      </div>
      {/* inspect modal */}
      {vm==='inspect'&&ins&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm" onClick={()=>{setVm('board');setIns(null);}}>
        <div className="mx-4 w-full max-w-md rounded-2xl border border-amber-600/40 bg-gradient-to-b from-gray-900 via-gray-900 to-black p-6 shadow-2xl" onClick={e=>e.stopPropagation()}>
          {(ins.type==='general'||ins.type==='fieldGeneral')?(()=>{
            const g=ins.general||ins.fieldGeneral?.general;if(!g)return null;
            const fg=ins.fieldGeneral; const own=fg?(inspectLocked?false:fg.ownerId===cp.id):false;
            const isSch=g.type==='文将'; const isWar=g.type==='武将';
            const moveOk=fg?canFieldGeneralMove(fg,players):false;
            const meleeN=fg?getValidTargets(fg,players,false,engineState.statModifiers).length:0;
            const rangeN=fg?getValidTargets(fg,players,true,engineState.statModifiers).length:0;
            let canMov=false,canAtk=false;
            if(fg&&own){
              // isArming blocks move and attack
              if(fg.isArming){canMov=false;canAtk=false;}
              else if(isWar){canMov=!fg.hasMoved&&moveOk;canAtk=!fg.hasAttacked&&cp.hand.length>0;}
              else if(fg.justDeployed){const acted=fg.hasMoved||fg.hasAttacked;canMov=!acted&&moveOk&&cp.hand.length>0;canAtk=!acted&&cp.hand.length>0;}
              else{canMov=!fg.hasMoved&&moveOk&&cp.hand.length>0;canAtk=!fg.hasAttacked&&cp.hand.length>0;}
            }
            // Supply: extra cost if in enemy territory
            const inEnemy=fg?isInEnemyTerritory(fg):false;
            const supExtraCost=inEnemy?1:0;
            const supNeedCards=fg?(1+supExtraCost):1;
            const canSup=!!(fg&&own&&!fg.hasSupplied&&fg.currentHp<maxHpOf(fg)&&cp.hand.length>=supNeedCards);
            // Armor: need armor cards in hand, armor < 现上限
            const armorInHand=cp.hand.filter(c=>!isGen(c)&&(c as GameCard).type==='军备').length;
            const canArm=!!(fg&&own&&!fg.isArming&&fg.currentArmor<maxHpOf(fg)&&armorInHand>0);
            // Deploy: check camp has free slot
            const campFree=hasFreeCampSlot(cp.id,players);
            const canDeploy=!fg&&ins.type==='general'&&campFree&&cp.hand.length>1&&!inspectLocked;
            // 拍 3 ㈂：详情面板里那一格读的仍是**同一份候选账**（按运行时卡号取该将领那几枚），
            // 蓝＝给了发动的钮（走 store 既有的 `activateTurnEndSkill`＝canonical ACTIVATE_SKILL），
            // 黄＝把 `disabledReason` 原文写在脸上。**不许**拿悬停 `title=` 当交付（在册判据 §12-112：
            // 放行可以、不显示不行），也**不许**在这儿再写一份"为什么不能发动"的句子。
            const askForThis=fg?askCandidates.filter(candidate=>candidate.generalId===getRuntimeCardId(g)):[];
            // Disabled-reason tooltips (display layer only, mirrors the predicates above)
            let movReason='';if(fg&&own&&!canMov){if(fg.isArming)movReason='整备中：本回合无法移动';else if(fg.hasMoved)movReason='本回合已移动过';else if(isSch&&fg.justDeployed&&fg.hasAttacked)movReason='文将登场回合只能移动或攻击其一，已攻击';else if(!moveOk)movReason='当前没有可移动的位置';else if(isSch&&cp.hand.length===0)movReason='前进消耗1张手牌：当前无手牌';}
            let atkReason='';if(fg&&own&&!canAtk){if(fg.isArming)atkReason='整备中：本回合无法攻击';else if(fg.hasAttacked)atkReason='本回合已攻击过';else if(isSch&&fg.justDeployed&&fg.hasMoved)atkReason='文将登场回合只能移动或攻击其一，已移动';else if(cp.hand.length===0)atkReason='攻击消耗1张手牌：当前无手牌';}
            const meleeReason=atkReason||(meleeN===0?'近战范围内没有可攻击的敌军':'');
            const rangeReason=atkReason||(rangeN===0?'远程射程内没有可攻击的敌军':'');
            let supReason='';if(fg&&own&&!canSup){if(fg.hasSupplied)supReason='本回合已补给过';else if(fg.currentHp>=maxHpOf(fg))supReason='体力已满，无需补给';else if(cp.hand.length<supNeedCards)supReason=`补给消耗${supNeedCards}张手牌：手牌不足${inEnemy?'（敌方区域额外+1）':''}`;}
            let armReason='';if(fg&&own&&!canArm){if(fg.isArming)armReason='已在整备中，无法再次叠甲';else if(fg.currentArmor>=maxHpOf(fg))armReason='护甲已达体力上限';else if(armorInHand===0)armReason='手牌中没有军备卡';}
            return(<>
              <div className="mb-3 flex items-center gap-2"><div className="h-3 w-3 rounded-full" style={{backgroundColor:factionColors[g.faction]}}/><span className="rounded px-2 py-0.5 text-sm font-bold" style={{backgroundColor:`${factionColors[g.faction]}25`,color:factionColors[g.faction]}}>{g.faction}</span><span className="text-sm text-amber-400/70">{g.type}</span>{fg&&fg.isArming&&<span className="text-xs px-1.5 py-0.5 rounded bg-blue-900/40 text-blue-300 border border-blue-700/30">整备中</span>}{fg&&<span className="ml-auto text-xs text-green-400/60">场上</span>}</div>
              <h2 className="mb-4 text-3xl font-black text-amber-100">{g.name}</h2>
              <div className="mb-4 grid grid-cols-5 gap-2">
                <SC l="❤️体力" v={fg?`${fg.currentHp}/${maxHpOf(fg)}`:`${g.hp}`} c="text-red-400"/>
                <SC l="🛡️护甲" v={fg?`${fg.currentArmor}/${maxHpOf(fg)}`:'0'} c="text-blue-300" tip="每 2 点护甲抵消 1 点伤害；单数护甲挡不下这一刀，会原样留在身上"/>
                <SC l="⚔️近战" v={`${fg?atkOf(fg,false):g.meleeAtk}`} c="text-orange-300"/>
                <SC l="🏹远程" v={`${fg?atkOf(fg,true):g.rangedAtk}`} c="text-cyan-300"/>
                <SC l="🛡️基础" v={`${fg?.armor??g.armor}`} c="text-gray-400"/>
              </div>
              {fg&&own&&fg.isArming&&<p className="mb-2 text-center text-xs text-blue-400/70">🛡️ 整备状态：本回合无法移动和攻击</p>}
              {fg&&own&&isSch&&fg.justDeployed&&!fg.isArming&&<p className="mb-2 text-center text-xs text-amber-500/60">📜文将登场回合只能移动或攻击其一</p>}
              {fg&&own&&inEnemy&&<p className="mb-2 text-center text-xs text-yellow-500/60">⚠️ 敌方区域：补给多烧 1 张手牌，这张只算代价、不算回复（交 3 张只回 2 点）</p>}
              <div className="mb-4"><h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-amber-400/80">技能</h3><div className="flex flex-wrap gap-1.5">{getGeneralWithEdits(g).skills.map((s,i)=><div key={i} className="rounded-lg border border-amber-700/20 bg-amber-900/30 px-2.5 py-1 text-xs font-medium text-amber-200"><span className="font-bold">{s.name}</span>{tagsOf(s).map(t=><span key={t} className="ml-1 text-[9px] px-1 py-0.5 rounded-full font-bold border" style={{color:skillTagColors[t],borderColor:skillTagColors[t]+'50',backgroundColor:skillTagColors[t]+'15'}} title={skillTagMeanings[t]}>{t}</span>)}{s.description&&<span className="text-amber-300/50 text-[10px] ml-1">— {s.description}</span>}{s.pendingSegments?.length?<SkillPendingNotice skill={s}/>:null}</div>)}</div></div>
              {!inspectLocked&&askForThis.length>0&&<div className="mb-4 rounded-lg border border-amber-700/40 bg-black/40 p-2">
                <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-amber-400/80">🌙 回合结束</h3>
                <div className="flex flex-col gap-1.5">{askForThis.map(candidate=>candidate.activatable
                  ? <button key={candidate.skillId} type="button" onClick={()=>{if(activateTurnEndSkill(candidate.skillId,candidate.generalId)){setIns(null);setVm('board');}}} className="rounded-lg border border-amber-600/60 bg-amber-900/50 px-3 py-1.5 text-left text-xs font-bold text-amber-100 hover:bg-amber-800/60">⚡ 发动【{candidate.skillName}】</button>
                  : <div key={candidate.skillId} className="cursor-not-allowed rounded-lg border border-amber-800/40 bg-amber-950/40 px-3 py-1.5 text-left text-xs font-bold text-amber-100/30 grayscale">✕ 【{candidate.skillName}】<span className="ml-1 text-[10px] font-normal text-amber-300/70">{candidate.disabledReason}</span></div>)}</div>
              </div>}
              {fg&&own&&<div className="flex flex-wrap gap-2 border-t border-amber-800/20 pt-3">
                <button onClick={()=>canMov&&startMove(fg)} disabled={!canMov} title={movReason} className={`flex-1 rounded-lg py-2 text-sm font-bold ${canMov?'bg-blue-700/80 text-white hover:bg-blue-600':'cursor-not-allowed bg-slate-800 text-slate-500'}`}>🚶前进{isSch?' (-1牌)':''}</button>
                <button onClick={()=>canAtk&&meleeN>0&&startAtk(fg,false)} disabled={!canAtk||meleeN===0} title={canAtk?meleeReason:(atkReason||meleeReason)} className={`flex-1 rounded-lg py-2 text-sm font-bold ${canAtk&&meleeN>0?'bg-red-700/80 text-white hover:bg-red-600':'cursor-not-allowed bg-slate-800 text-slate-500'}`}>⚔️近战(-1牌)</button>
                <button onClick={()=>canAtk&&rangeN>0&&startAtk(fg,true)} disabled={!canAtk||rangeN===0} title={canAtk?rangeReason:(atkReason||rangeReason)} className={`flex-1 rounded-lg py-2 text-sm font-bold ${canAtk&&rangeN>0?'bg-purple-700/80 text-white hover:bg-purple-600':'cursor-not-allowed bg-slate-800 text-slate-500'}`}>🏹远程(-1牌)</button>
                <button onClick={()=>canSup&&startSup(fg)} disabled={!canSup} title={supReason} className={`flex-1 rounded-lg py-2 text-sm font-bold ${canSup?'bg-green-700/80 text-white hover:bg-green-600':'cursor-not-allowed bg-slate-800 text-slate-500'}`}>💊补给{inEnemy?' (额外-1)':''}</button>
                <button onClick={()=>canArm&&startArm(fg)} disabled={!canArm} title={armReason} className={`flex-1 rounded-lg py-2 text-sm font-bold ${canArm?'bg-sky-700/80 text-white hover:bg-sky-600':'cursor-not-allowed bg-slate-800 text-slate-500'}`}>🛡️叠甲</button>
              </div>}
              {canDeploy&&<button onClick={()=>{setIns(null);startDeploy(g);}} className="mt-3 w-full rounded-xl bg-gradient-to-r from-amber-600 to-red-700 py-2.5 text-lg font-bold text-white">⚔️登场将领</button>}
              {!fg&&ins.type==='general'&&!campFree&&<p className="mt-3 text-center text-xs text-red-400/60">营地区域已满，无法登场</p>}
            </>);
          })():ins.card?(<><div className="mb-3 text-center text-4xl">{ins.card.type==='粮草'?'🌾':ins.card.type==='材料'?'⛏️':'🛡️'}</div><div className="mb-1 text-center"><span className="rounded-full bg-amber-800/30 px-3 py-1 text-sm font-bold text-amber-300">{ins.card.type}</span></div><h2 className="mt-3 mb-3 text-center text-2xl font-black text-amber-200">{ins.card.name}</h2><p className="text-center text-sm text-amber-100/60">{ins.card.description}</p></>):null}
          <button onClick={()=>{setVm('board');setIns(null);}} className="mt-4 w-full rounded-xl border border-gray-700/30 bg-gray-800/80 py-2.5 font-bold text-amber-200/80">关闭</button>
        </div>
      </div>}
      {/* surrender */}
      {surConf&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm"><div className="mx-4 w-full max-w-sm rounded-2xl border border-red-600/40 bg-gradient-to-b from-gray-900 to-black p-8 text-center shadow-2xl">
        <div className="mb-4 text-5xl">🏳️</div><h2 className="mb-3 text-2xl font-black text-red-300">确认投降？</h2><p className="mb-8 text-sm text-amber-100/50">投降后立即结束当前回合</p>
        <div className="flex gap-3"><button onClick={()=>{surrender(cp.id);setSurConf(false);}} className="flex-1 rounded-xl bg-red-700 py-3 font-bold text-white">确认投降</button><button onClick={()=>setSurConf(false)} className="flex-1 rounded-xl bg-gray-700 py-3 font-bold text-white">取消</button></div>
      </div></div>}
      {showPauseMenu&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm">
        <div className="mx-4 w-full max-w-sm rounded-2xl border border-purple-600/40 bg-gradient-to-b from-gray-900 to-black p-8 text-center shadow-2xl">
          <div className="mb-3 text-5xl">⏸️</div>
          <h2 className="mb-6 text-2xl font-black text-purple-200">对局菜单</h2>
          <div className="flex flex-col gap-3">
            <button onClick={saveGameSnapshot} className="rounded-xl bg-amber-700 py-3 font-bold text-white hover:bg-amber-600">保存对局</button>
            <button onClick={saveAndExit} className="rounded-xl bg-amber-800 py-3 font-bold text-white hover:bg-amber-700">保存对局并退出</button>
            <button onClick={()=>setShowAbandonConfirm(true)} className="rounded-xl bg-red-800 py-3 font-bold text-white hover:bg-red-700">放弃对局并退出</button>
            <button onClick={restartGame} className="rounded-xl bg-orange-800 py-3 font-bold text-white hover:bg-orange-700">重开对局</button>
            <button onClick={()=>{setShowInGameRules(true);setShowPauseMenu(false);}} className="rounded-xl bg-slate-700 py-3 font-bold text-white hover:bg-slate-600">游戏规则</button>
            <button onClick={()=>{setShowInGameSettings(true);setShowPauseMenu(false);}} className="rounded-xl bg-slate-700 py-3 font-bold text-white hover:bg-slate-600">游戏设置</button>
            <button onClick={()=>setShowPauseMenu(false)} className="rounded-xl bg-gray-700 py-3 font-bold text-white hover:bg-gray-600">返回对局</button>
            {snapshotMessage&&<p className="text-sm text-amber-300">{snapshotMessage}</p>}
          </div>
        </div>
      </div>}
      {showAbandonConfirm&&<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 backdrop-blur-sm">
        <div className="mx-4 w-full max-w-sm rounded-2xl border border-red-600/50 bg-gradient-to-b from-gray-900 to-black p-8 text-center shadow-2xl">
          <div className="mb-3 text-5xl">⚠️</div>
          <h2 className="mb-3 text-2xl font-black text-red-300">放弃当前对局？</h2>
          <p className="mb-6 text-sm text-amber-100/60">未保存的进度将会丢失，确定要退出吗？</p>
          <div className="flex gap-3">
            <button onClick={abandonAndExit} className="flex-1 rounded-xl bg-red-700 py-3 font-bold text-white">确定退出</button>
            <button onClick={()=>setShowAbandonConfirm(false)} className="flex-1 rounded-xl bg-gray-700 py-3 font-bold text-white">取消</button>
          </div>
        </div>
      </div>}
      {showInGameRules&&<div className="fixed inset-0 z-[55] overflow-y-auto bg-black/90"><Rules onBack={()=>setShowInGameRules(false)} /></div>}
      {showInGameSettings&&<div className="fixed inset-0 z-[55] overflow-y-auto bg-black/90"><Settings onBack={()=>setShowInGameSettings(false)} hideDeveloper /></div>}
      {/* pool / deck / discard / graveyard modals */}
      {showGeneralPool&&<Modal title={`👤将领池(${cp.generalPool.length})`} onClose={()=>setShowGeneralPool(false)}>
        <div className="mb-4 space-y-3">
          <div className="rounded-xl border border-emerald-800/20 bg-emerald-900/10 p-3">
            <p className="mb-2 text-xs text-emerald-300/80">类型统计</p>
            <div className="flex flex-wrap gap-2">
              <StatPill label="武将" value={generalPoolCounts.武将} tone="emerald" />
              <StatPill label="文将" value={generalPoolCounts.文将} tone="emerald" />
            </div>
          </div>
          <div className="rounded-xl border border-emerald-800/20 bg-emerald-900/10 p-3">
            <p className="mb-2 text-xs text-emerald-300/80">势力统计</p>
            <div className="flex flex-wrap gap-2">
              <StatPill label="魏" value={generalPoolCounts.魏} tone="blue" />
              <StatPill label="蜀" value={generalPoolCounts.蜀} tone="red" />
              <StatPill label="吴" value={generalPoolCounts.吴} tone="green" />
              <StatPill label="群" value={generalPoolCounts.群} tone="yellow" />
              <StatPill label="晋" value={generalPoolCounts.晋} tone="purple" />
            </div>
          </div>
        </div>
        {generalPoolPreview.length===0?<p className="py-10 text-center text-emerald-500/40">将领池为空</p>:<div className="grid grid-cols-4 gap-2">{generalPoolPreview.map((g,i)=><div key={`${g.id}-${i}`} className="rounded-lg border border-emerald-800/15 bg-black/40 p-2 text-center text-xs"><div className="text-base">{g.type==='武将'?'⚔️':'📜'}</div><p className="text-[10px] font-bold text-emerald-200">{g.name}</p><p className="text-[9px] mt-1" style={{color:factionColors[g.faction]}}>{g.faction} · {g.type}</p></div>)}</div>}
      </Modal>}
      {showDeck&&<Modal title={`🎴抽牌堆(${cardDeck.length})`} onClose={()=>setShowDeck(false)}>
        <div className="mb-4 rounded-xl border border-blue-800/20 bg-blue-900/10 p-3">
          <p className="mb-2 text-xs text-blue-300/80">类型剩余</p>
          <div className="flex flex-wrap gap-2">
            <StatPill label="粮草" value={deckTypeCounts.粮草} tone="green" />
            <StatPill label="材料" value={deckTypeCounts.材料} tone="blue" />
            <StatPill label="军备" value={deckTypeCounts.军备} tone="red" />
          </div>
        </div>
        {deckPreview.length===0?<p className="py-10 text-center text-blue-500/40">抽牌堆为空</p>:<div className="grid grid-cols-4 gap-2">{deckPreview.map((c,i)=><div key={`${c.id}-${i}`} className="rounded-lg border border-blue-800/15 bg-black/40 p-2 text-center text-xs"><div className="text-base">{c.type==='粮草'?'🌾':c.type==='材料'?'⛏️':'🛡️'}</div><p className="text-[10px] text-blue-200">{c.name}</p><p className="text-[9px] mt-1 text-blue-300/70">{c.type}</p></div>)}</div>}
      </Modal>}
      {showDiscard&&<Modal title={`📋弃牌堆(${discardPile.length})`} onClose={()=>setShowDiscard(false)}>{discardPile.length===0?<p className="py-10 text-center text-amber-500/40">弃牌堆为空</p>:<div className="grid grid-cols-4 gap-2">{discardPile.map((c,i)=><div key={`${c.id}-${i}`} className="rounded-lg border border-amber-800/15 bg-black/40 p-2 text-center text-xs"><div className="text-base">{c.type==='粮草'?'🌾':c.type==='材料'?'⛏️':'🛡️'}</div><p className="text-[10px] text-amber-200">{c.name}</p></div>)}</div>}</Modal>}
      {showGrave&&<Modal title="💀墓地" onClose={()=>setShowGrave(false)}>{players.every(p=>p.graveyard.length===0)?<p className="py-10 text-center text-red-500/40">墓地为空</p>:players.filter(p=>p.graveyard.length>0).map(p=><div key={p.id} className="mb-4"><h3 className="mb-2 text-sm font-bold" style={{color:factionColors[p.faction!]}}>{p.name}</h3><div className="grid grid-cols-4 gap-2">{p.graveyard.map((g,i)=><div key={`${g.id}-${i}`} className="rounded-lg border border-red-800/15 bg-black/40 p-2 text-center text-xs"><div className="text-base">{g.type==='武将'?'⚔️':'📜'}</div><p className="text-[10px] font-bold text-amber-200">{g.name}</p></div>)}</div></div>)}</Modal>}
    </div>
  );
}
