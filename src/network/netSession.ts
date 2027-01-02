import {
  checkPeerName,
  encodeEnvelope,
  ourVersionStamp,
  parseEnvelope,
  versionMismatch,
  ROSTER_CONTENT_UNREPORTED,
  type NetEnvelope,
  type NetDraftListFrame,
  type NetDraftProgressRow,
  type NetLinkRow,
  type NetMoveItem,
  type NetPeer,
  type NetReadyRow,
  type NetSeatRow,
  type VersionStamp,
} from './netProtocol';
import type { IncomingReady } from './netReady';
import type { IncomingDraft } from './netDraftList';
import {
  DISCONNECT_SILENCE_MS,
  HEARTBEAT_PROBE_INTERVAL_MS,
  dueProbes,
  emptyHeartbeat,
  linkRows,
  markSeen,
  noteProbeSent,
  recordPong,
  sameRows,
  syncTracks,
  type HeartbeatModel,
} from './netHeartbeat';
import { hostLinkOf, isHostAliveSignal, HOST_WATCH_TICK_MS, type HostLinkState } from './hostLinkWatch';
import { openNetLink, type NetLink, type SocketFactory } from './wsTransport';
import { randomPeerId } from './netRandom';
import type { NarrowQuestionFace } from './askFace';

export type NetRole = 'host' | 'guest';
/** 界面措辞与这几个状态一一对应，别多写一层含义。 */
export type SessionPhase = 'idle' | 'dialing' | 'in-room' | 'refused' | 'left';

export type SessionState = {
  role: NetRole;
  selfId: string;
  name: string;
  roomCode: string | null;
  phase: SessionPhase;
  /** 一句人读的当前情况或拒因，界面原文显示。 */
  note: string;
  peers: NetPeer[];
};

export type WireEvent =
  | { type: 'open' }
  | { type: 'text'; text: string }
  | { type: 'close'; why: string };

/** stepSession 的产出：要发出去的信封，加上刚收到的房主局面快照／房主连线表。 */
export type StepResult = {
  state: SessionState;
  sends: NetEnvelope[];
  snapshot?: Record<string, unknown>;
  /** J3：房主发来的那张连线表（客人只照抄，判定权在房主）。 */
  table?: NetLinkRow[];
  /**
   * J3：这一趟解析成功的那条来信是谁发的。心跳那一头要按它刷新"最后一次收到他的消息"
   * 那一刻——契约的判据原文是**15 秒未收到该人任何消息**，不是"未回心跳"，
   * 所以快照、名册、回话、任何一条都算数。
   */
  saw?: { from: string; kind: NetEnvelope['t']; at?: number };
  /**
   * J4（客人侧）：房主宣布的席位表。客人照抄，自己不在这里绑座——绑定只有房主能算，
   * 客人算出来的那份会让两边读着不同的座次动手。
   */
  seatMap?: NetSeatRow[];
  /** J4（客人侧）：房主当场算给**我这一席**的那张清单。指名发给别人的不收。 */
  moves?: { seat: number; items: NetMoveItem[]; omitted: number };
  /** J4（客人侧）：房主没让走那一步，附的那句话。 */
  refusal?: { key: string; reason: string };
  /** J4（房主侧）：某位客人交回来的一步。这里只搬运，合法性由接线那头当场重算再判。 */
  action?: { peer: string; seat: number; key: string };
  /**
   * 切片⑤a（房主侧）：某位客人交回的那一颗准备钮。与上面那条同一手法——这里只搬运，
   * "谁还算数、闸门开不开"由接线那头的 `startHostReady` 当场重算再判（它还得看名册与连线表）。
   */
  ready?: IncomingReady;
  /** 切片⑤a（客人侧）：房主算好的那张准备表。客人照抄，自己不在这里判谁还算数。 */
  readyTable?: NetReadyRow[];
  /**
   * 切片⑤b（客人侧）：房主算好的那张征召进度表——只有第几席、走到哪一步、几名/该几名，
   * **一张牌也不在这张表里**（用户 2026-10-30 裁：「和热座一样」不延伸到别人那几格的私有信息）。
   */
  draftProgress?: NetDraftProgressRow[];
  /**
   * 切片⑤c（客人侧）：房主算给**我这一席**的那一格候选名单（＋我勾了哪几颗＋这一席该做什么的那句人话）。
   * 指名发给别人的那一帧在这里丢掉——用户 2026-10-30 那句「每个玩家只能看到自己的候选将领和已选将领，
   * 而不是能看到全部」在客人端就落成这一句：不是我的那一格，一个字也不采纳。
   */
  draftList?: NetDraftListFrame;
  /**
   * 切片⑤d（房主侧）：某一位客人交回来的那一颗点将钮／那一次确认。与 `action`／`ready` 同一手法——
   * 这里只搬运，"这一颗合不合法、要不要退一句"由接线那头拿**房主自己发过的那一帧**当场重判
   * （`netHostDraftList.handleIncoming`）。信封里那个他自报的席位号在这一格就已经不进来了。
   */
  draft?: IncomingDraft;
  /**
   * 切片⑥（房主侧）：房主算给**欠答那一席**的那一份问窗题面（窄投影：题面/候选/可否/原因
   * ＋那一份"还差谁没答"），指名发给那个席位本人。到了这条信还带着两个门在：
   * 收信者必须管《收信人！》（`to === state.selfId`）且信道必须正（`fromHost`），
   * 另一格来源不采纳。
   */
  ask?: NarrowQuestionFace;
  /**
   * 对局结束后的「再来一局」（客人侧）：房主发来 `rematch` ⇒ 这一台机器跟着清掉上一局、
   * 回到联机房间界面等房主重新开局。只认名册上那位房主发来的那一份。
   */
  rematch?: true;
  /** 对局结束后的「再来一局」（房主侧）：某位客人发来 `rematchask`，请房主开新一局。 */
  rematchAsk?: { peer: string };
  /**
   * 联机大厅的「电脑补位」（客人侧）：房主发来 `lobbyai` 的目标总人数（2~4；0＝清掉设置＝不加电脑）。
   * 只认名册上那位房主发来的；电脑几台由双方用同一条规则从「真人数 + 目标」算出来，这里只搬这一个数。
   */
  lobbyAi?: number;
  /**
   * 客人侧：房主本人发来 `bye`（＝房主解散了房间）。这一格只报事实，不替客人退回主菜单——
   * 客人还留在结算画面，自己决定什么时候离开（对局结束后主菜单不能被一帧快照硬拽回去）。
   */
  hostLeft?: true;
};

export function newPeerId(): string {
  return randomPeerId();
}

export function initialSessionState(
  role: NetRole,
  selfId: string,
  name: string,
  roomCode: string | null,
): SessionState {
  return {
    role,
    selfId,
    name,
    roomCode,
    phase: 'idle',
    note: role === 'host' ? '等别人输房间码进来' : '还没连',
    peers: role === 'host' ? [{ id: selfId, name, role: 'host' }] : [],
  };
}

/**
 * 这一台机器**此刻真在用的那份名单**按效力算出来的一串字（握手第四格 `content`）怎么交进来：
 * 走 `stepSession` 的第三个入参，而且交的是**取料的动作**、不是取好的值。
 * 三个理由，按重要性排：
 *  ① 现取才对得上这句话要防的事——房主开着房间中途装了一份内容包／关掉了几个将，
 *     下一枚握手戳就该跟着变；连线建好那一刻冻一份存着＝把名单换了还照旧报旧字。
 *  ② 它只在**真要发/比那一枚戳**的时候才算一次。实测一份 335 张的名单算一遍指纹要
 *     4 毫秒（`--games` 那种量级），而 `stepSession` 每条来信都要跑一趟——把它放进
 *     `SessionState` 里"每个事件现算"会把 4 毫秒摊到每一条消息上，那是白交的钱。
 *  ③ 不进 `SessionState`＝那份字不落进界面照抄的那格，也就不会被顺手显示出去。
 * ⚠️ 它是**分叉预警**（两边名单不同 ⇒ 开局会各发各的牌 ⇒ 禁止开始），不是防人偷看那一档；
 *    老调用方／老测试不给＝那句"没报出名册"，两边都是这一句时握手仍放行（这一格由
 *    `OnlineLobby.test.tsx` 那枚正面证人钉着，见 ARCH_MAP §12 那条判据）。
 */
export type RosterContentReader = () => string;

export const unreportedRosterContent: RosterContentReader = () => ROSTER_CONTENT_UNREPORTED;

/**
 * 纯 reducer：谁在门口、谁进了房、谁被拒，全在这里算，界面只负责显示。
 * 房主是唯一的名册来源（客人不发 `t:'roster'` 那份"屋里坐着哪些人"的名单），这样名单不会两边各说一套。
 * ⚠️ 别把这句读成"名册那串字也只有房主报"：握手第四格 `content`（本机名单按效力的指纹）**两边都报**，
 *    乙 线第三片㈁ 起它是比对的一格——同词不同义，这条属于本表反复登记的"名字不能当身份证"那一族。
 */
export function stepSession(
  state: SessionState,
  event: WireEvent,
  readRosterContent: RosterContentReader = unreportedRosterContent,
): StepResult {
  const ourStamp = (): VersionStamp => ourVersionStamp(readRosterContent());
  if (event.type === 'close') {
    return { state: { ...state, phase: 'left', note: event.why }, sends: [] };
  }

  if (event.type === 'open') {
    if (state.role === 'host') {
      return { state: { ...state, phase: 'in-room', note: '房间开着，等客人输房间码进来' }, sends: [] };
    }
    return {
      state: { ...state, phase: 'dialing', note: '连上了，正报版本' },
      sends: [{ t: 'hello', from: state.selfId, name: state.name, v: ourStamp() }],
    };
  }

  const envelope = parseEnvelope(event.text);
  if (!envelope) return { state: { ...state, note: '收到看不懂的消息，已忽略（不猜内容）' }, sends: [] };
  const saw =
    envelope.t === 'ping' || envelope.t === 'pong'
      ? { from: envelope.from, kind: envelope.t, at: envelope.at }
      : { from: envelope.from, kind: envelope.t };

  if (state.role === 'host') return { ...hostStep(state, envelope, ourStamp), saw };

  if (envelope.t === 'welcome') {
    if (envelope.to !== state.selfId) return { state, sends: [], saw };
    const mismatch = versionMismatch(envelope.v, ourStamp());
    if (mismatch) return { state: { ...state, phase: 'refused', note: mismatch }, sends: [], saw };
    return {
      state: { ...state, phase: 'in-room', note: `已连上房主「${envelope.name}」` },
      sends: [],
      saw,
    };
  }
  if (envelope.t === 'refuse') {
    if (envelope.to !== state.selfId) return { state, sends: [], saw };
    return { state: { ...state, phase: 'refused', note: envelope.reason }, sends: [], saw };
  }
  if (envelope.t === 'roster') {
    return { state: { ...state, peers: envelope.peers }, sends: [], saw };
  }
  if (envelope.t === 'ping') {
    // 探测是指名发给某个人的（传话线也会把这条递给房间里其他人）⇒ 只对得上自己名字的回复，
    // 别人的探测绝不代答。回话只做一件事：把房主那个时刻**原样抄回去**——
    // 客人自己不算耗时、更不判掉线（契约：判定只有房主能做）。
    if (envelope.to !== state.selfId) return { state, sends: [], saw };
    return {
      state,
      sends: [{ t: 'pong', from: state.selfId, to: envelope.from, at: envelope.at }],
      saw,
    };
  }
  if (envelope.t === 'netstatus') {
    // 连线表同样只认房主发来的那一份（把关判据与下面 snapshot 那一条同形）。
    const fromHost = state.peers.some((p) => p.id === envelope.from && p.role === 'host');
    if (!fromHost) {
      return { state: { ...state, note: '收到不是房主发来的连线表，已忽略' }, sends: [], saw };
    }
    return { state, sends: [], table: envelope.rows, saw };
  }
  if (envelope.t === 'snapshot') {
    // "牌由房主那台机器算"在客人端落成一句可执行的判据：只认名册里那位房主发来的
    // 局面。别人（包括另一个客人）发来的一律不采纳，也不报错——房间里的传话线
    // 本来就收得到所有人的消息。
    const fromHost = state.peers.some((p) => p.id === envelope.from && p.role === 'host');
    if (!fromHost) {
      return { state: { ...state, note: '收到不是房主发来的局面，已忽略' }, sends: [], saw };
    }
    // 切片③（v2.9.25）：按席位各出的那一份是指名发给某一席的（传话线也会把它递给屋里
    // 其他人）⇒ 不是指名给我的那份就丢掉，绝不拿别人的私有视图画自己这一席。
    // 没带 `to` 的是全桌通用的观战那份 ⇒ 照旧采纳。
    if (envelope.to !== undefined && envelope.to !== state.selfId) return { state, sends: [], saw };
    // 切片⑥（窄投影）：同一次来的那份里多挂的顶层小键 `ask`——题面/候选/可否/原因，
    // 不对名就不采纳（`fromHost` 与 `to` 两扇门它只钻已开的那一扇）；
    // 剩下的拍进 `StepResult.snapshot`，给别人照旧运作。
    const payload = envelope.state as Record<string, unknown> | undefined;
    const ask = payload?.ask as NarrowQuestionFace | undefined;
    // `ask` 那格不住在引擎局面里：它被抽走，落进 `netRoom` 的那一格 `guestAsk`；
    // 客人的镜像局面（通过 `restoreEngineState` 落到 store）过的是去掉了同一小格的原始快照，
    // 别让通信口的副产物混进引擎状态。
    const body = ask === undefined
      ? payload
      : (() => { const next = { ...payload }; delete next.ask; return next; })() as Record<string, unknown>;
    return { state, sends: [], snapshot: body, ask, saw };
  }
  // ── J4：客人这边收到三样，全部只认房主那一份 ──
  if (envelope.t === 'seatmap') {
    const fromHost = state.peers.some((p) => p.id === envelope.from && p.role === 'host');
    if (!fromHost) {
      return { state: { ...state, note: '收到不是房主发来的席位表，已忽略' }, sends: [], saw };
    }
    return { state, sends: [], seatMap: envelope.seats, saw };
  }
  if (envelope.t === 'moves') {
    const fromHost = state.peers.some((p) => p.id === envelope.from && p.role === 'host');
    // 清单是指名发给某一席的（传话线也会把它递给房间里其他人）⇒ 不是给我的那份就丢掉，
    // 绝不拿别人的清单去点别人的座。
    if (!fromHost || envelope.to !== state.selfId) return { state, sends: [], saw };
    return { state, sends: [], moves: { seat: envelope.seat, items: envelope.items, omitted: envelope.omitted }, saw };
  }
  if (envelope.t === 'actno') {
    const fromHost = state.peers.some((p) => p.id === envelope.from && p.role === 'host');
    if (!fromHost || envelope.to !== state.selfId) return { state, sends: [], saw };
    return { state, sends: [], refusal: { key: envelope.key, reason: envelope.reason }, saw };
  }
  // ── 切片⑤a：准备表同样只认房主那一份。客人不自算"谁还算数"──
  if (envelope.t === 'readytable') {
    const fromHost = state.peers.some((p) => p.id === envelope.from && p.role === 'host');
    if (!fromHost) {
      return { state: { ...state, note: '收到不是房主发来的准备表，已忽略' }, sends: [], saw };
    }
    return { state, sends: [], readyTable: envelope.rows, saw };
  }
  // ── 切片⑤b：征召进度表同样只认房主那一份。客人不自算"谁征召到哪儿了"──
  if (envelope.t === 'draftprogress') {
    const fromHost = state.peers.some((p) => p.id === envelope.from && p.role === 'host');
    if (!fromHost) {
      return { state: { ...state, note: '收到不是房主发来的征召进度表，已忽略' }, sends: [], saw };
    }
    return { state, sends: [], draftProgress: envelope.rows, saw };
  }
  // ── 切片⑤c：那一格候选名单是指名发的（传话线按 `to` 只投那一条，但客人这边照样自己把关一遍）──
  if (envelope.t === 'draftlist') {
    const fromHost = state.peers.some((p) => p.id === envelope.from && p.role === 'host');
    if (!fromHost) {
      // 有人冒充房主往房间里发候选名单 ⇒ 说一句（与 seatmap／readytable／draftprogress 同一判据：
      // 让人对着不动的界面猜"是不是我这侧出了问题"是最坏的一种安静）。
      return { state: { ...state, note: '收到不是房主发来的候选名单，已忽略' }, sends: [], saw };
    }
    // 指名给别人的那一格：安静丢掉（`moves`／`actno` 同一条判据——不是我的那一份，一个字也不采纳）。
    if (envelope.to !== state.selfId) return { state, sends: [], saw };
    return {
      state,
      sends: [],
      draftList: {
        seat: envelope.seat, total: envelope.total, instruction: envelope.instruction,
        main: envelope.main, qun: envelope.qun, picked: envelope.picked, canConfirm: envelope.canConfirm,
      },
      saw,
    };
  }
  // ── 对局结束后的两条：房主自己不来（`bye`）、或房主发起「再来一局」──
  if (envelope.t === 'bye') {
    const fromHost = state.peers.some((p) => p.id === envelope.from && p.role === 'host');
    if (fromHost) return { state: { ...state, phase: 'left', note: '房主已解散房间' }, sends: [], saw, hostLeft: true };
    return { state, sends: [], saw };
  }
  if (envelope.t === 'rematch') {
    const fromHost = state.peers.some((p) => p.id === envelope.from && p.role === 'host');
    if (!fromHost) return { state, sends: [], saw };
    return { state, sends: [], rematch: true, saw };
  }
  // 联机大厅的电脑补位：只有房主能定目标人数，客人只照抄这一个数（不是房主发的就丢）。
  if (envelope.t === 'lobbyai') {
    const fromHost = state.peers.some((p) => p.id === envelope.from && p.role === 'host');
    if (!fromHost) return { state, sends: [], saw };
    return { state, sends: [], lobbyAi: envelope.target, saw };
  }
  return { state, sends: [], saw };
}

function hostStep(
  state: SessionState,
  envelope: NetEnvelope,
  ourStamp: () => VersionStamp,
): StepResult {
  if (envelope.t === 'hello') {
    const known = state.peers.some((p) => p.id === envelope.from);
    if (known) return { state, sends: [] };

    const nameCheck = checkPeerName(envelope.name);
    if (!nameCheck.ok) {
      return { state, sends: [{ t: 'refuse', from: state.selfId, to: envelope.from, reason: nameCheck.reason }] };
    }
    // 同一趟只取一次料：比的是这一枚、回给对面那枚也是这一枚。取两趟就可能出现
    // "按甲的字判了放行、按乙的字发了回执"——那种回执本身就成了新的一处分叉源。
    const ours = ourStamp();
    const mismatch = versionMismatch(envelope.v, ours);
    if (mismatch) {
      return { state, sends: [{ t: 'refuse', from: state.selfId, to: envelope.from, reason: mismatch }] };
    }

    const peers = [...state.peers, { id: envelope.from, name: nameCheck.name, role: 'guest' as const }];
    return {
      state: { ...state, peers, note: `${nameCheck.name} 进房了` },
      sends: [
        { t: 'welcome', from: state.selfId, to: envelope.from, name: state.name, v: ours },
        { t: 'roster', from: state.selfId, peers },
      ],
    };
  }

  if (envelope.t === 'bye') {
    if (!state.peers.some((p) => p.id === envelope.from)) return { state, sends: [] };
    const peers = state.peers.filter((p) => p.id !== envelope.from);
    return { state: { ...state, peers, note: '有人离开了房间' }, sends: [{ t: 'roster', from: state.selfId, peers }] };
  }

  // J4：客人交回来的一步。房主这边只做两句把关——这条是指名发给我的、发信人确实在名册里
  // 是位客人——**合法性一个字也不在这里判**（那是接线那头拿房主当下的局面当场重算的事，
  // 见 components/NetRoomBridge）。客人字节里那句"我认为这是合法的"不作数。
  if (envelope.t === 'act') {
    if (envelope.to !== state.selfId) return { state, sends: [] };
    if (!state.peers.some((p) => p.id === envelope.from && p.role === 'guest')) return { state, sends: [] };
    // 选择旁路（K-21①）：`sel` 原样随行——它只是「手牌第几张」的位置表达式，
    // 合法性一个字不在这里判（见 components/NetRoomBridge 与 netSeat.applyGuestSelection）。
    return {
      state,
      sends: [],
      action: { peer: envelope.from, seat: envelope.seat, key: envelope.key, ...(envelope.sel ? { sel: envelope.sel } : {}) },
    };
  }

  // 切片⑤a：客人那一颗准备钮。把关的两句与上面一模一样（这条是发给我的、发信人确实是名册上的
  // 一位客人），交回来的就是一个布尔——**他不能替别人点**。至于这个人还算不算数（掉线？退了？），
  // 那是 `startHostReady` 拿着名册与连线表当场算的事，不在这里。
  if (envelope.t === 'ready') {
    if (envelope.to !== state.selfId) return { state, sends: [] };
    if (!state.peers.some((p) => p.id === envelope.from && p.role === 'guest')) return { state, sends: [] };
    return { state, sends: [], ready: { peer: envelope.from, on: envelope.on } };
  }

  // 切片⑤d：客人那一颗点将钮／那一次确认。把关的两句还是那两句（发给我的、发信人是名册上的客人），
  // 交回来的也只有"第几张"这一个编号——**他自己报的第几席在这里就地丢掉**，
  // 房主往后用的是自己那张席位表里的绑定席位（判据见 `netDraftList.judgeDraftPick`，用法见 `netHostDraftList.handleIncoming`）。
  if (envelope.t === 'draftpick') {
    if (envelope.to !== state.selfId) return { state, sends: [] };
    if (!state.peers.some((p) => p.id === envelope.from && p.role === 'guest')) return { state, sends: [] };
    return { state, sends: [], draft: { kind: 'pick', peer: envelope.from, key: envelope.key } };
  }
  if (envelope.t === 'draftconfirm') {
    if (envelope.to !== state.selfId) return { state, sends: [] };
    if (!state.peers.some((p) => p.id === envelope.from && p.role === 'guest')) return { state, sends: [] };
    return { state, sends: [], draft: { kind: 'confirm', peer: envelope.from } };
  }

  // 对局结束后客人那一侧的「再来一局」请求：只认名册上的客人、只认指名发给房主的这一条。
  if (envelope.t === 'rematchask') {
    if (envelope.to !== state.selfId) return { state, sends: [] };
    if (!state.peers.some((p) => p.id === envelope.from && p.role === 'guest')) return { state, sends: [] };
    return { state, sends: [], rematchAsk: { peer: envelope.from } };
  }

  // 客人之间互发的消息、以及发给别人的 welcome/refuse/roster，房主一概不当名册用。
  return { state, sends: [] };
}

export type RoomConnection = {
  state: SessionState;
  leave: () => void;
  /** 房主往房间里推一条信封（J2 的局面快照走这里）。线没开着就返回 false、
   *  不排队也不重试——快照是"现在是什么样"，攒着旧的一起发反而更错。 */
  send: (envelope: NetEnvelope) => boolean;
};

/**
 * J3 心跳接线的注入项。时刻与定时器都从外面进来（与 `snapshotBroadcaster` 同一手法），
 * 这样"15 秒"那条判据能被假钟当场钉住，而不是让测试真等 15 秒。
 */
export type HeartbeatDeps = {
  /** 只有房主这一个钟：往返耗时＝房主发出探测的时刻与收到回话的时刻之差，**绝不两边对表**。 */
  now?: () => number;
  schedule?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  cancel?: (handle: ReturnType<typeof setTimeout>) => void;
  probeIntervalMs?: number;
  thresholdMs?: number;
};

/** 把传话线与 reducer 接起来；界面只管订阅 state。 */
export function joinRoom(
  args: {
    role: NetRole;
    name: string;
    url: string;
    roomCode: string;
    selfId?: string;
    /**
     * 乙 线第三片㈁：这一台机器此刻真在用的那份名单按效力的那串字（握手第四格）。
     * ⚠️ 这一格是**每一次要发/比握手戳时现取**的，不在连线建好那一刻冻一份存着：
     *    房主开着房装了个自制内容包、或关掉了一个将，那份"效力"当场就变了——冻着的戳会把旧的当新的报出去，
     *    这一格的全部用处就没了。取料口＝`src/store/rosterContent.ts`（唯一那一个）。
     * 不给＝送那句"没报出名册"（老调用方与老测试不必跟着改，与 `heartbeat` 同一手法），
     * 对面报了真值而本机没报 ⇒ 当场拒；生产那条路由 `OnlineLobby.tsx` 交上 `localRosterContent`，
     * 那条接线有没有断由 `OnlineLobby.test.tsx` 那枚正面证人钉着（不是靠这句注释）。
     */
    rosterContent?: RosterContentReader;
    socketFactory?: SocketFactory;
    /** 客人端：每收到一份房主发来的局面快照回调一次（内容已由协议层认出是对象）。 */
    onSnapshot?: (snapshot: Record<string, unknown>) => void;
    /**
     * 切片⑥（客人侧）：房主算给**欠答那一席**的那一份问窗题面（窄投影：题面/候选/可否/原因
     * ＋"还差谁没答"）是一座一帧：只认订明给我的（`to === state.selfId`）且信道正确（来自房主），
     * 别人的帧、或者是别的来源的帧都不喂这一格。不喂了 `ask`＝`undefined`，界面对照静默。
     */
    onAsk?: (ask: NarrowQuestionFace) => void;
    /**
     * J3：给了这一格＝这条连线用心跳那一套（房主探测并按 15 秒判掉线；客人只回话与照抄表）。
     * 不给＝完全不发探测，J1/J2 的老调用方与老测试不必跟着改。
     */
    heartbeat?: HeartbeatDeps;
    /** 连线表变了回调一次：房主那边是自己算出来的，客人那边是房主发来的那一份。 */
    onTable?: (rows: NetLinkRow[]) => void;
    /**
     * J4（房主侧）：某位客人交回来的一步。到这里为止线上传的只有"席位＋编号"，
     * 接线那头拿房主当下的局面**当场重算**这张清单，对得上才走，对不上退回并说明。
     * `sel`＝选择旁路（K-21①）：消耗牌在动作者自己手牌里的位置，原样搬运、不判合法性。
     */
    onAction?: (msg: { peer: string; seat: number; key: string; sel?: number[] }) => void;
    /** J4（客人侧）：房主宣布的席位表（我坐哪一席、别人坐哪一席）。 */
    onSeatMap?: (rows: NetSeatRow[]) => void;
    /** J4（客人侧）：房主算给**我这一席**的那张清单（含"还有几条没列出来"那个数）。 */
    onMoves?: (msg: { seat: number; items: NetMoveItem[]; omitted: number }) => void;
    /** J4（客人侧）：房主退回那一步时附的那句话。 */
    onRefusal?: (msg: { key: string; reason: string }) => void;
    /**
     * 切片⑤a（房主侧）：某位客人交回的那一颗准备钮（只有一个布尔）。
     * 与 `onAction` 同一手法：这里只搬运，闸门那笔账由接线那头的 `startHostReady` 当场重算。
     */
    onReadyMark?: (msg: IncomingReady) => void;
    /**
     * 切片⑤d（房主侧）：某位客人交回来的那一颗点将钮／那一次确认。
     * 与 `onAction`／`onReadyMark` 同一手法：这里只搬运，判据与执行都在接线那头
     * （`netHostDraftList.handleIncoming`——它拿的是房主自己发过的那一帧，不是这位客人说的话）。
     */
    onDraftMove?: (msg: IncomingDraft) => void;
    /**
     * 切片⑤a：那张准备表。房主那边是自己算出来的（抄一格给自己那屏），客人那边是房主发来的那一份
     * ——两边都只住 `netRoom` 那一格，界面照抄，与席位表一个纪律。
     */
    onReadyTable?: (rows: NetReadyRow[]) => void;
    /**
     * 切片⑤b（客人侧）：房主算好的那张征召进度表（全桌广播，不指名）。
     * 与准备表同一格纪律：客人只照抄进 `netRoom`，自己不在这里算进度。
     */
    onDraftProgress?: (rows: NetDraftProgressRow[]) => void;
    /**
     * 切片⑤c（客人侧）：房主算给**我这一席**的那一格候选名单。与 ⑤b 那张进度表各存一格：
     * 这一格是发给一个人的私有信息，那张表是全桌的进度，界面读的那一格换了内容不代表另一格也该重画。
     */
    onDraftList?: (frame: NetDraftListFrame) => void;
    /**
     * 客人这根线与房主失联／恢复（2026-11-11）。只在状态翻转时回调一次。
     * 这不是「客人判定谁掉了」：判定权仍在房主那一格，这里只报自己这根线还收不收得到话。
     * 不提供这一格 ⇒ 不启动自查定时器，老调用方与老测试零影响。
     */
    onHostLink?: (state: HostLinkState) => void;
    /**
     * 对局结束后房主发起的「再来一局」（客人侧）：只有名册上那位房主发来 `rematch` 才会回调。
     * 收不收、清不清上一局由接线那一头决定（这里只报"房主开了新一局"）。
     */
    onRematch?: () => void;
    /** 对局结束后客人请房主开新一局（房主侧）：只认名册上那位客人发来的 `rematchask`。 */
    onRematchAsk?: (msg: { peer: string }) => void;
    /** 客人侧：房主本人发来 `bye`（解散房间）。只报事实，不替客人换屏。 */
    onHostLeft?: () => void;
    /**
     * 联机大厅的电脑补位（客人侧）：只有名册上那位房主发来 `lobbyai` 才会回调，
     * 交回的只是目标总人数（2~4；0＝清掉设置）。客人只照抄这一个数，电脑台数界面自己按同一条规则算。
     */
    onLobbyAi?: (target: number) => void;
  },
  onChange: (state: SessionState) => void,
): RoomConnection {
  const selfId = args.selfId ?? newPeerId();
  /** 交进来的是**取料的动作**，每次真要发/比一枚握手戳时才算一遍（理由与量到的 4 毫秒见 `RosterContentReader` 那段）。 */
  const readRosterContent = args.rosterContent ?? unreportedRosterContent;
  let state = initialSessionState(args.role, selfId, args.name, args.roomCode);
  const publish = () => onChange(state);
  publish();

  const hb = args.heartbeat;
  const hbNow = hb?.now ?? (() => Date.now());
  const hbSchedule = hb?.schedule ?? ((fn, ms) => setTimeout(fn, ms));
  const hbCancel = hb?.cancel ?? ((handle) => clearTimeout(handle));
  const probeIntervalMs = hb?.probeIntervalMs ?? HEARTBEAT_PROBE_INTERVAL_MS;
  const thresholdMs = hb?.thresholdMs ?? DISCONNECT_SILENCE_MS;

  let model: HeartbeatModel = emptyHeartbeat();
  let lastRows: NetLinkRow[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  let link: NetLink | null = null;

  // 客人这根线的失联自查：房主关浏览器后没人再算连线表、也没人再发探测，
  // 客人必须自己看得见「这根线已经静了」。时刻与定时器沿用同一组注入项（测试可喂假钟）。
  let lastHostAt = hbNow();
  let hostLink: HostLinkState = 'online';
  let hostWatchTimer: ReturnType<typeof setTimeout> | null = null;
  const setHostLink = (next: HostLinkState) => {
    if (hostLink === next) return;
    hostLink = next;
    args.onHostLink?.(next);
  };
  const stopHostWatch = () => {
    if (hostWatchTimer !== null) { hbCancel(hostWatchTimer); hostWatchTimer = null; }
  };
  const armHostWatch = () => {
    if (state.role !== 'guest' || !args.onHostLink) return;
    hostWatchTimer = hbSchedule(() => {
      hostWatchTimer = null;
      setHostLink(hostLinkOf(lastHostAt, hbNow(), thresholdMs));
      armHostWatch();
    }, HOST_WATCH_TICK_MS);
  };

  /** 算表→比一下→才广播。客人那边不发（判定权不在它手里），只把表交给界面。 */
  const publishTable = () => {
    const rows = linkRows(model, hbNow(), thresholdMs);
    if (sameRows(rows, lastRows)) return;
    lastRows = rows;
    if (state.role === 'host') link?.send(encodeEnvelope({ t: 'netstatus', from: selfId, rows }));
    args.onTable?.(rows);
  };

  /** 按名册建账→到点的探测发出去→推表。有任何来信也走这一趟，判定因此最多晚一个间隔露相。 */
  const heartbeatTick = () => {
    if (!hb || state.role !== 'host') return;
    const at = hbNow();
    model = syncTracks(model, state.peers, at);
    for (const id of dueProbes(model, at, probeIntervalMs)) {
      const sentAt = hbNow();
      model = noteProbeSent(model, id, sentAt);
      link?.send(encodeEnvelope({ t: 'ping', from: selfId, to: id, at: sentAt }));
    }
    publishTable();
  };

  const armNextTick = () => {
    if (!hb || state.role !== 'host') return;
    timer = hbSchedule(() => {
      timer = null;
      heartbeatTick();
      armNextTick();
    }, probeIntervalMs);
  };

  const stopHeartbeat = () => {
    if (timer !== null) {
      hbCancel(timer);
      timer = null;
    }
  };

  const apply = (event: WireEvent) => {
    const next = stepSession(state, event, readRosterContent);
    state = next.state;
    for (const envelope of next.sends) link?.send(encodeEnvelope(envelope));
    // 客人这根线：凡是房主发来的信都算「他还活着」（名册没到时放宽为任意来信）。
    if (state.role === 'guest' && next.saw) {
      const hostId = state.peers.find(p => p.role === 'host')?.id ?? null;
      if (isHostAliveSignal(next.saw.from, selfId, hostId)) {
        lastHostAt = hbNow();
        setHostLink('online');
      }
    }
    if (event.type === 'close') {
      stopHeartbeat();
      stopHostWatch();
      if (state.role === 'guest') setHostLink('lost');
    }
    // 房主侧的记账：来信任意一条都刷新那个人的时钟（判据原文＝15 秒未收到该人**任何**消息）。
    // 这一步也顺带证明"那台机器还活着"——客人动手比心跳更硬，掉线判定因此只会更早露相。
    if (hb && state.role === 'host' && next.saw) {
      const at = hbNow();
      model = next.saw.kind === 'pong' && next.saw.at !== undefined
        ? recordPong(model, next.saw.from, next.saw.at, at)
        : markSeen(model, next.saw.from, at);
    }
    heartbeatTick();
    publish();
    if (next.snapshot) args.onSnapshot?.(next.snapshot);
    // 切片⑥：窄投影问窗题面——能走到这一行的已经是"房主发的、收件人是我"的那一份。
    if (next.ask) args.onAsk?.(next.ask);
    if (next.table) args.onTable?.(next.table);
    // J4：席位表与清单都是房主算好发出来的，客人这边照抄进注册表；动手那一步交给接线重算。
    if (next.seatMap) args.onSeatMap?.(next.seatMap);
    if (next.moves) args.onMoves?.(next.moves);
    if (next.refusal) args.onRefusal?.(next.refusal);
    if (next.action) args.onAction?.(next.action);
    // 切片⑤a：客人那颗钮递给房主那台机器上的准备发布者（只有房主那台机器会收到那一条）；
    // 准备表两边都递进同一格——房主那份是自己算的，客人那份是房主发来的。
    if (next.ready) args.onReadyMark?.(next.ready);
    if (next.readyTable) args.onReadyTable?.(next.readyTable);
    // 切片⑤d：客人那颗点将钮／那一次确认递给房主那台机器上的名单发布者（与 `action`／`ready` 同一根线）。
    if (next.draft) args.onDraftMove?.(next.draft);
    // 切片⑤b：那张进度表只有客人会收到（发的人正是房主自己）。
    if (next.draftProgress) args.onDraftProgress?.(next.draftProgress);
    // 切片⑤c：那一格候选名单同理——而且能走到这一行的，已经是"房主发的、收件人是我"的那一份。
    if (next.draftList) args.onDraftList?.(next.draftList);
    // 对局结束后的「再来一局」：客人收到房主的 rematch、房主收到客人的 rematchask；
    // 房主解散房间（bye）只报事实——客人留在结算画面自己决定何时走，绝不被硬拽回主菜单。
    if (next.rematch) args.onRematch?.();
    if (next.rematchAsk) args.onRematchAsk?.(next.rematchAsk);
    if (next.hostLeft) args.onHostLeft?.();
    // 联机大厅的电脑补位：0 是合法值（清掉设置＝不加电脑），所以判的是 undefined 而不是 truthy。
    if (next.lobbyAi !== undefined) args.onLobbyAi?.(next.lobbyAi);
  };

  link = openNetLink(args.url, {
    onOpen: () => apply({ type: 'open' }),
    onText: (text) => apply({ type: 'text', text }),
    onClose: (why) => apply({ type: 'close', why }),
  }, args.socketFactory);
  if (hb && state.role === 'host') {
    heartbeatTick();
    armNextTick();
  }
  armHostWatch();

  return {
    get state() {
      return state;
    },
    send: (envelope) => link?.send(encodeEnvelope(envelope)) ?? false,
    leave: () => {
      stopHeartbeat();
      stopHostWatch();
      link?.send(encodeEnvelope({ t: 'bye', from: selfId }));
      link?.close();
      state = { ...state, phase: 'left', note: '已离开房间' };
      publish();
    },
  };
}
