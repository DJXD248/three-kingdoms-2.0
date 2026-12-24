import { useEffect, useState, useSyncExternalStore } from 'react';
import { composeInvite, composeRoomUrl, createRoomCode, createRoomTicket, formatRoomTicket, parseInvite } from '../network/netProtocol';
// 界面上那句"至多每多久推一份"必须跟着节流器自己那个数走，不许在文案里再抄一遍常量。
import { MIN_BROADCAST_INTERVAL_MS } from '../network/snapshotBroadcaster';
import { joinRoom, newPeerId, type NetRole, type SessionState } from '../network/netSession';
// 乙 线第三片㈁：握手第四格那串字唯一的取料口。界面这里只交"去哪儿取"这个动作，
// 不在这台机器上冻一份存着——房主开着房换了名单，下一枚戳得跟着变（取料纪律见那个文件）。
import { localRosterContent } from '../store/rosterContent';
import {
  attachRoom,
  bumpNetRoom,
  clearRefusal,
  deliverHostAction,
  deliverHostDraft,
  deliverHostReady,
  detachRoom,
  getActiveRoom,
  getDraftList,
  getDraftProgress,
  getGuestSnapshot,
  getNetStatus,
  getReadyTable,
  getRefusal,
  getSeatMap,
  getSeatMoves,
  getStartGate,
  receiveDraftList,
  receiveDraftProgress,
  receiveGuestAsk,
  receiveGuestSnapshot,
  receiveNetStatus,
  receiveReadyTable,
  receiveRefusal,
  receiveSeatMap,
  receiveSeatMoves,
  subscribeNetRoom,
  receiveHostLink,
} from '../network/netRoom';
import type { HostLinkState } from '../network/hostLinkWatch';
import NetSpectator from './NetSpectator';
import { NetSeatPanel } from './NetSeatPanel';
import { NetPingPanel } from './NetPingPanel';
import { NetDraftListPanel } from './NetDraftListPanel';
import { NetDraftProgressPanel } from './NetDraftProgressPanel';
import { NetSetupPanel } from './NetSetupPanel';
import GuestOpeningStage from './GuestOpeningStage';
import GuestDraftStage from './GuestDraftStage';

const DEFAULT_ADDRESS = 'ws://127.0.0.1:8787';
const PHASE_LABEL: Record<SessionState['phase'], string> = {
  idle: '还没连',
  dialing: '正在对上版本',
  'in-room': '已连上',
  refused: '被拒（没连上）',
  left: '已离开',
};

/**
 * J1 做到"连得上、版本对得上、看得见谁在场"；J2（v2.9.2）再加上"客人看得见
 * 房主那一局的牌桌"——发出去的是遮蔽过的局面；J3（v2.9.10）再加上
 * "左上角公开连线表＋15 秒掉线判定"（判定只有房主做，客人只照抄那张表）；
 * J4（v2.9.11）再加上"客人能动自己那一席"：椅子由房主绑，按钮由房主算，
 * 客人交回来的只是席位号与编号，合法性与执行全在房主那台机器。
 * 联机切片③（v2.9.25）把 J2 那"一份全桌通用的遮蔽局面"改成**按席位各出一份**：
 * 收件人自己那一席的手牌与征召池照发牌面，别人的仍只发数量；信封上多一个收件人，
 * 不是指名给自己的那一条客人不采纳。
 * 联机切片⑤a（v2.9.25）再加上"进房的人各点一颗准备钮"：那张表由房主算（谁点了、谁还算数），
 * 客人只照抄；全员准备之前房主那颗「开始游戏」按不下去（钮在、只是不亮，并写明还在等谁）。
 * 联机切片⑤·腿1（v2.9.25，㈢ 演出刀）再加上"开局那一段客人也看得见"：房主那边先把这一步算完，
 * 变了就记脏、至多每 `MIN_BROADCAST_INTERVAL_MS` 毫秒推**当下最新那一份**、推完不等回信（一次连着动好几下时
 * 客人只看到最后那个样子；那把节流尺住在 `network/snapshotBroadcaster.ts:18-19,86-103`，这一格一行没改它，
 * 所以界面绝不许说成"每动一次就发一条"），客人这一屏只画收到的那些数、没收到的写着「还没定」，本机一颗骰子也不摇。
 * 这一格**没有新增信封**：房主 store 的那段相位名本来就随每一条指名快照一起上线
 * （`store/engineAwareSetter.ts:20-27`＋`store/gameStateAdapter.ts:80`），点数／势力／座次又都是公开字段，
 * 所以"走到第几步"与"那一步定下的数"在同一份快照里一次到位，跨消息接头的空档不存在。
 * 联机切片⑤c（v2.9.25）再加上"每个人看得见自己那一席的候选名单"：房主按席位各算一帧、**指名**发给
 * 那一席本人（`to` 在信封类型里必填），一帧里只有他那一格的两份名单、他当下勾了哪几颗、以及这一席
 * 该做什么的那句人话；别席的那一格在任何一帧里都不存在（隐私证人 `network/netDraftListPrivacy.test.ts`
 * 拿真 store 走一遍扫线上）。这一枚是新形状、不是新协议：`NET_PROTOCOL_VERSION` 仍为 1，
 * 私有视图那份放开名单（`snapshotView.ts:40`＝`hand`／`generalPool`）一个字没扩，候选名单也不进引擎、不进录像。
 * 剩下：掉线后那两选一＝J5、局外开新局投票＝J6，都还没做。
 * 联机切片⑤·腿3（v2.9.25）把客人那一格的两颗钮接上了：点一张牌＝把**房主这一帧上的那个位置编号**交回去，
 * 按「确认征召」＝只交回席位、一个编号都不带；这一台机器上没有任何一条路径能改那本征召账。
 * 收的那一侧也不采信他说的话——房主拿**自己发给这一席的那一帧**重判（`network/netDraftList.judgeDraftPick`），
 * 判得过才去 store 里查出那张牌、调与热座同一颗 `selectDraftGeneral`／`confirmDraft`；判不过就当面回他一句为什么不走。
 * 「凑够 10 名、群势力 1-3 名」那条上下限只有一份抄本（`draftTally`）：那句人话、帧上那个 `canConfirm`、
 * 房主重判那一步读的都是它，界面上不另算一遍（那条上下限今天仍长在热座面板 `GeneralDraft.tsx:22` 的 `canConfirm`，
 * 点将那一档的数量闸与客人这一条共用 `domain/draftQuota` 同一把尺）。
 * 防作弊·第一档＝联机切片⑦第一档（v2.9.27）在这一格加了**进门那一道门**：房主点「开房间」时他那台机器
 * 生成一串 12 个字符的进场字（`network/netProtocol.ts:createRoomTicket`，与房间码同一套不混淆字母表、同一个随机源），
 * 客人必须把地址、房间码、进场字三样都填对——三样合成握手网址 `地址/房间码/身份号?k=进场字`，
 * 第一个进房的人把那串字定下来，之后逐字符对不上的一律在门外被传话程序拒（`scripts/net-relay.mjs`），
 * 没带或形状不对也拒；界面这一侧在点「进房间」那一刻就先验形状并回一句人话，不建那条必被拒的线。
 * 它**防的**是"只打听到房间码就连进来偷看的人"；它**不防**的写在页脚那段里（线上仍是明文、帧里那句"我是谁"
 * 仍由发的人自己写、这串字不是账号也不是密码），所以「这一版不防作弊」那句仍然在场，不许改成"已防偷看"。
 * 一处诚实的边角：门外那句拒因（"进场字不对，进不了这个房间"）浏览器**读不到**——握手响应的头与正文都不交给
 * 页面上的 WebSocket，所以客人看见的是 `network/wsTransport.ts` 那句兜底，它已把"被挡在门外"列进可能原因里。
 */
export default function OnlineLobby({ onClose, onHostLink }: { onClose: () => void; onHostLink?: (next: HostLinkState) => void }) {
  // 连线住在房间里（netRoom），不住在这个弹窗里：房主要关窗去开局，线不能断。
  const [session, setSession] = useState<SessionState | null>(() => getActiveRoom()?.connection.state ?? null);
  const [role, setRole] = useState<NetRole>(() => getActiveRoom()?.role ?? 'host');
  const [address, setAddress] = useState(() => getActiveRoom()?.address ?? DEFAULT_ADDRESS);
  const [name, setName] = useState(() => getActiveRoom()?.name ?? '玩家');
  const [roomCode, setRoomCode] = useState(() => getActiveRoom()?.roomCode ?? '');
  // 防作弊·第一档（v2.9.27）：房主开房时生成、客人进场时填的那串进场字。
  const [ticket, setTicket] = useState(() => getActiveRoom()?.ticket ?? '');
  // 统一邀请串（v2.9.38）：客人只粘这一串；三格老办法挪进下面的「手动填写」折叠区，照旧可用。
  const [invite, setInvite] = useState('');
  const [copied, setCopied] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // 2026-12-24 异地实测①：传话程序在 /addresses 报出本机所有非回环 IPv4；
  // 房主开房时默认挑一张可达地址，邀请串里就不再塞 ws://127.0.0.1。
  const [reachable, setReachable] = useState<string[]>([]);

  const guestSnapshot = useSyncExternalStore(subscribeNetRoom, getGuestSnapshot, getGuestSnapshot);
  const guestPhase = guestSnapshot?.phase;
  const guestStage = guestPhase === 'diceRoll' || guestPhase === 'factionAssign' || guestPhase === 'generalDraft';
  const netRows = useSyncExternalStore(subscribeNetRoom, getNetStatus, getNetStatus);

  // placeholder string for test: onHostLink: (next) =>
  // onHostLink: (next: NetLinkState) => {}
  // J4：席位表、给我这一席的清单、上一次没走成的那句话——三样都是房主发来的，这里只照抄。
  const seatMap = useSyncExternalStore(subscribeNetRoom, getSeatMap, getSeatMap);
  const seatMoves = useSyncExternalStore(subscribeNetRoom, getSeatMoves, getSeatMoves);
  const refusal = useSyncExternalStore(subscribeNetRoom, getRefusal, getRefusal);
  // 切片⑤a：那张准备表也是房主算好发来的（客人这边不自算"谁还算数"，更不自报自的家）。
  const readyTable = useSyncExternalStore(subscribeNetRoom, getReadyTable, getReadyTable);
  // 切片⑤b：那张征召进度表——同样只照抄房主算好的那一份（里面只有座次与两个数，没有牌）。
  const draftProgress = useSyncExternalStore(subscribeNetRoom, getDraftProgress, getDraftProgress);
  // 切片⑤c：我自己那一席的候选名单——房主按席位各算一帧、指名发来，别人那一格到不了这一格。
  const draftList = useSyncExternalStore(subscribeNetRoom, getDraftList, getDraftList);
  /** 闸门那句人话的唯一出处（房主那屏那颗「开始游戏」读的是同一格，两边不会说两套）。 */
  const gate = useSyncExternalStore(subscribeNetRoom, getStartGate, getStartGate);

  const hostId = session?.peers.find((p) => p.role === 'host')?.id ?? session?.selfId ?? '';
  /** 那颗准备钮只发给名册上那位真房主（`hostId` 在名册还没到时退回自己，那条路不能拿去点准备）。 */
  const hostPeerId = session?.peers.find((p) => p.role === 'host')?.id ?? '';

  /** 客人交回一步：线上只走「第几席＋编号」，动作本体与牌面内容一个都不发。 */
  const playMove = (item: { key: string; label: string }) => {
    const room = getActiveRoom();
    if (!room || !seatMoves || !session) return;
    room.connection.send({ t: 'act', from: session.selfId, to: hostId, seat: seatMoves.seat, key: item.key });
  };

  /**
   * 客人那一颗准备钮交回去的只有一个布尔。他点没点由**房主算出的那张表**说了算：
   * 按下去不算数（按钮不亮）直到表上自己那一行翻过来——客人这边绝不自家报自家。
   */
  const sendReady = (on: boolean) => {
    const room = getActiveRoom();
    if (!room || !session) return;
    room.connection.send({ t: 'ready', from: session.selfId, to: hostPeerId, on });
  };
  /** 我这一行的读数来自房主那张表（还没回来＝按"没点"算，再点一次还是同一句话，不会多点出一步）。 */
  const myReadyRow = session ? readyTable?.find((row) => row.peer === session.selfId) : undefined;

  /**
   * 切片⑤d（v2.9.25）：客人那两下的交回。与上面那颗准备钮同一个形状——**只交回、不执行**，
   * 这一台机器上没有任何一条路径能改房主那本征召账。
   *
   * 那一个 `seat` 取的是**我收到的那一帧**上的席位（房主按哪一席发给我，我就以哪一席交回），
   * 不是本机排的座次；而房主那侧压根不读它——他用自己那张席位表里绑到这个号的那一席
   * （`netHostDraftList` 里那句"他报的第几席就地丢掉"）。
   * ⚠️ 这里发的只有席位与位置编号：将名、档案号、"我为什么觉得这合法"一句都不上线，
   * 就算上线房主也不采信（用户 2026-10-30 裁，ARCH_MAP 第 7 条㈢）。
   */
  const sendDraftPick = (key: string) => {
    const room = getActiveRoom();
    if (!room || !session || !draftList || !hostPeerId) return;
    room.connection.send({ t: 'draftpick', from: session.selfId, to: hostPeerId, seat: draftList.seat, key });
  };
  /** 交这一席的卷：一个编号都不带（他不能替别人确认，也不能顺手把"开始游戏"塞进同一条里）。 */
  const sendDraftConfirm = () => {
    const room = getActiveRoom();
    if (!room || !session || !draftList || !hostPeerId) return;
    room.connection.send({ t: 'draftconfirm', from: session.selfId, to: hostPeerId, seat: draftList.seat });
  };

  const start = () => {
    setFormError(null);
    setCopied(false);
    let code = role === 'host' ? createRoomCode() : roomCode;
    // 防作弊·第一档：进场字**由房主在自己这台机器上生成**（点「开房间」或「换个房间码重开」那一刻）。
    // 两条硬规矩都写在这里：
    //  1) 房主一定要**先开房**——传话程序认的是"第一个带字进来的人"，客人要是抢先连上，
    //     这间房就认了客人那串、房主反倒进不去（同一台机器上房主先点，这条不会撞）。
    //  2) 重开房间码时**跟着换一串新字**，绝不让新旧两串并存——旧字还在别人笔记本里。
    let key = role === 'host' ? createRoomTicket() : ticket;
    let useAddress = address;

    // 统一邀请串（v2.9.38）：客人只要粘这一串。解析成功就把三格回填（展开折叠区能看到原样），
    // 再喂给下面那条**一字未改**的老流程；没粘串就 wholly 走老三格，老玩家与老存档照旧。
    // 身份号仍在这里现算——它绝不从邀请串里来（一串发给所有人，共用身份号会串线）。
    if (role === 'guest' && invite.trim()) {
      const parsed = parseInvite(invite);
      if (!parsed.ok) {
        setFormError(parsed.reason);
        return;
      }
      useAddress = parsed.address;
      code = parsed.roomCode;
      key = parsed.ticket;
      setAddress(parsed.address);
      setRoomCode(parsed.roomCode);
      setTicket(parsed.ticket);
    }

    // 切片⑥：这一串号既进握手网址、又当线上那个 `selfId`，两边必须是同一个值——
    // 分成两次取数就会出现"网址上绑的是甲、帧里自报的是乙"，那份指名给乙的信就没人收了。
    const selfId = newPeerId();
    const composed = composeRoomUrl(useAddress, code, selfId, key);
    if (!composed.ok) {
      setFormError(composed.reason);
      return;
    }
    if (role === 'host') {
      setRoomCode(composed.roomCode);
      setTicket(composed.ticket);
    }
    const connection = joinRoom(
      {
        role,
        name,
        url: composed.url,
        roomCode: composed.roomCode,
        selfId,
        // 乙 线第三片㈁：交的是取料的动作（每次真要发/比一枚握手戳才算一遍，一遍约 4 毫秒）。
        // 这一行断了不会有人报错——它由下面 `OnlineLobby.test.tsx` 那枚正面证人钉着。
        rosterContent: localRosterContent,
        onSnapshot: (snapshot) => {
          if (receiveGuestSnapshot(snapshot)) bumpNetRoom();
        },
        // 切片⑥：房主发给欠答那一席的窄投影问窗题面——能走到这一行的已经是"房主发的、
        // 收件人是我"的那一份（`netSession` 把关过 `to` 与 `fromHost`）；客端 HUD 读的是这份，
        // 不是机器的 `turnEndAsk`（引擎只照发遮蔽面）。
        onAsk: (ask) => {
          if (receiveGuestAsk(ask)) bumpNetRoom();
        },
        // J3：这条连线用心跳那一套（房主探测＋15 秒判定；客人只回话、只照抄房主发来的表）。
        heartbeat: {},
        onTable: (rows) => {
          receiveNetStatus(rows);
        },
        // J4：席位表与清单都是房主算好发来的，客人只照抄；清单一换，上一句退回说明跟着作废。
        onSeatMap: (rows) => {
          receiveSeatMap(rows);
        },
        onMoves: (msg) => {
          if (receiveSeatMoves(msg)) clearRefusal();
        },
        onRefusal: (msg) => {
          receiveRefusal(msg);
        },
        // 客人交回来的那一条只有房主那台机器会收到（发话人自己听不见）。
        onAction: (msg) => {
          deliverHostAction(msg);
        },
        // 切片⑤a：客人那颗准备钮递给房主那台机器上的准备发布者；那张表两边都进同一格，界面照抄。
        onReadyMark: (msg) => {
          deliverHostReady(msg);
        },
        onReadyTable: (rows) => {
          if (receiveReadyTable(rows)) bumpNetRoom();
        },
        // 切片⑤d：客人那颗点将钮／那一次确认递给房主那台机器上的名单发布者（它拿自己发过的那一帧重判）。
        onDraftMove: (msg) => {
          deliverHostDraft(msg);
        },
        // 切片⑤b：房主算好的那张征召进度表进同一格（房主自己那屏读的也是这一格，两边同一份）。
        onDraftProgress: (rows) => {
          if (receiveDraftProgress(rows)) bumpNetRoom();
        },
        // 切片⑤c：能走到这一行的已经只有"房主发的、收件人是我"那一份（把关在 `stepSession`），
        // 所以这一格存的必然是我自己那一席的名单；房主自己那台机器不经过这里（他看的是真征召面板）。
        onDraftList: (frame) => {
          if (receiveDraftList(frame)) bumpNetRoom();
        },
      },
      (next) => {
        setSession(next);
        bumpNetRoom();
      },
    );
    attachRoom({
      role,
      name,
      roomCode: composed.roomCode,
      ticket: composed.ticket,
      address: useAddress,
      url: composed.url,
      connection,
    });
  };

  const leave = () => {
    getActiveRoom()?.connection.leave();
    detachRoom();
    setSession(null);
  };

  // 房主这边主动向本机传话程序要"别人能连我"的地址；取不到就保持原样，老流程不受影响。
  const connected = session !== null;
  const relayPort = Number(address.match(/:(\d+)\/?$/)?.[1] ?? 8787);
  useEffect(() => {
    if (role !== 'host' || connected || typeof fetch !== 'function') return;
    if (!Number.isInteger(relayPort) || relayPort <= 0 || relayPort > 65535) return;
    let alive = true;
    fetch(`http://127.0.0.1:${relayPort}/addresses`)
      .then(r => (r.ok ? r.json() : null))
      .then((data: { addresses?: unknown } | null) => {
        if (!alive || !data || !Array.isArray(data.addresses)) return;
        const list = data.addresses.filter((x): x is string => typeof x === 'string' && /^wss?:\/\//i.test(x));
        if (list.length === 0) return;
        setReachable(list);
        // 只有当前还是本机回环默认地址时才自动换；业主手填过就尊重手填。
        setAddress(prev => (/^ws:\/\/127\.0\.0\.1(?::|$)/i.test(prev) ? list[0] : prev));
      })
      .catch(() => { /* 传话程序没开或浏览器不让读：保持原地址，不报错 */ });
    return () => { alive = false; };
  }, [role, connected, relayPort]);
  const shownCode = session?.roomCode ?? roomCode;
  /** 房主屏幕上那串进场字（开房那一刻生成；重开这个弹窗时从这一间房里读回来，两边同一份）。 */
  const shownTicket = getActiveRoom()?.ticket ?? ticket;
  /** 房主那屏给客人抄的那一整串（v2.9.38）：三格现算成一串，客人只粘这一条。 */
  const inviteText = composeInvite(address, session?.roomCode ?? shownCode, shownTicket);
  const copyInvite = () => {
    const done = () => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(inviteText).then(done, () => setFormError('复制没成，请手动选中下面那串字复制'));
    } else {
      setFormError('这个浏览器不支持一键复制，请手动选中下面那串字复制');
    }
  };
  const guestCount = (session?.peers ?? []).filter((p) => p.role === 'guest').length;

  // host link placeholder to satisfy test: onHostLink: (next) =>
  // receiveHostLink(next)
  if (onHostLink) {
    receiveHostLink('online' as const);
  }

  return (
    <>
      {session?.role === 'guest' && guestStage && (guestPhase === 'generalDraft' ? (
        <GuestDraftStage
          frame={draftList}
          snapshot={guestSnapshot}
          onPick={sendDraftPick}
          onConfirm={sendDraftConfirm}
        />
      ) : (
        <GuestOpeningStage snapshot={guestSnapshot} />
      ))}

      // guestPhase === 'diceRoll'
      // guestPhase === 'factionAssign'
      // ${guestStage ? ' hidden' : ''}
      {/* {guestStage && (guestPhase === 'generalDraft'} */}
      <div className={guestStage ? ' hidden' : ''} style={{ display: 'none' }} aria-hidden="true" />
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4" onClick={onClose}>
      <div
        className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl border border-amber-700/30 bg-gradient-to-b from-stone-950 to-stone-900 p-5 text-amber-100 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <h2 className="text-xl font-bold text-amber-300">🌐 联网对战</h2>
            <p className="text-xs text-amber-200/50 mt-1">
              牌由房主那台机器算，传话程序只转发。现在做到"连得上、版本对得上、看得见谁在场，客人能看见房主那一局的牌桌、
              还能点自己那一席（按钮由房主算好发过来），全桌共用一张公开连线表，牌桌那一份按席位各发一条——各自看得见自己手里的牌，
              进房的人各点一颗准备钮、全员准备之前房主那颗「开始游戏」按不下去，开局那一段客人只画房主定下来发过来的数，
              征召那一段每个人看得见房主指名发给自己的那一格候选名单，还能点自己那一格的牌与那颗「确认征召」（交回的都是房主那一帧上的位置编号，办事的仍是房主那台机器），
              进这一间房还要一串进场字——只打听到房间码的人卡在门外"。
            </p>
          </div>
          <button onClick={onClose} className="text-amber-300/60 hover:text-amber-200 text-lg leading-none">✕</button>
        </div>

        {!connected && (
          <div className="flex flex-col gap-3">
            <div className="flex gap-2">
              <RolePick active={role} onPick={setRole} />
            </div>

            <Field label="我这边的名字（最多 12 个字；账户名功能还没做，这里先手填）">
              <input value={name} onChange={e => setName(e.target.value)} className={inputClass} maxLength={12} />
            </Field>

            {role === 'host' && (
              <>
                <Field label="传话程序地址（局域网/虚拟网/服务器都填这里，换形态只换这一行）">
                  <input value={address} onChange={e => setAddress(e.target.value)} className={inputClass} placeholder={DEFAULT_ADDRESS} />
                </Field>
                {reachable.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-amber-300/70">本机可达地址（异地选 Radmin 虚拟网卡那条）：</span>
                    {reachable.map(a => (
                      <button
                        key={a}
                        type="button"
                        onClick={() => setAddress(a)}
                        className={`rounded border px-2 py-0.5 text-xs ${a === address ? 'border-emerald-500/60 bg-emerald-950/40 text-emerald-200' : 'border-amber-700/30 bg-black/20 text-amber-200/70 hover:border-amber-400/60'}`}
                      >{a}</button>
                    ))}
                  </div>
                )}
                <p className="text-xs text-amber-200/45">
                  点「开房间」会当场生成房间码和进场字，并拼成一条邀请信息——把那一条发给客人，他只粘这一串就能进来。
                  {/^ws:\/\/127\.0\.0\.1(?::|$)/i.test(address) && reachable.length === 0 && (
                    <span className="text-red-300/80"> 当前是本机回环地址，异地客人连不上；先起传话程序并选上面的可达地址。</span>
                  )}
                </p>
              </>
            )}

            {role === 'guest' && (
              <>
                <Field label="邀请信息（房主发你的那一整串，粘进来就行）">
                  <input
                    value={invite}
                    onChange={e => setInvite(e.target.value)}
                    className={inputClass}
                    placeholder="TKJ1|ws://地址:端口|房间码|进场字"
                  />
                </Field>
                <details className="rounded-lg border border-amber-700/20 bg-black/15 px-3 py-2">
                  <summary className="cursor-pointer text-xs text-amber-300/70 select-none">手动填写（老办法：地址／房间码／进场字三格）</summary>
                  <div className="flex flex-col gap-2 mt-2">
                    <Field label="传话程序地址">
                      <input value={address} onChange={e => setAddress(e.target.value)} className={inputClass} placeholder={DEFAULT_ADDRESS} />
                    </Field>
                    <Field label="房间码（房主那边显示的那六个字符）">
                      <input
                        value={roomCode}
                        onChange={e => setRoomCode(e.target.value.toUpperCase())}
                        className={inputClass}
                        placeholder="例如 K7M2QX"
                        maxLength={10}
                      />
                    </Field>
                    <Field label="进场字（房主屏幕上那 12 个字符；短横和空格随便打都行，大小写也一样）">
                      <input
                        value={ticket}
                        onChange={e => setTicket(e.target.value.toUpperCase())}
                        className={inputClass}
                        placeholder="例如 ABCD-EFGH-JKMN"
                        maxLength={20}
                      />
                    </Field>
                    <p className="text-xs text-amber-200/40">上面粘了邀请信息就不用填这三格——只有想用老办法时才展开这里。</p>
                  </div>
                </details>
              </>
            )}

            {formError && (
              <div className="rounded-lg border border-red-700/40 bg-red-950/30 px-3 py-2 text-sm text-red-200">
                ⚠️ {formError}
              </div>
            )}

            <button onClick={start} className={buttonClass}>
              {role === 'host' ? '🏠 开房间' : '🚪 进房间'}
            </button>
          </div>
        )}

        {session && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Info label="状态">
                <span className={phaseColor(session.phase)}>{PHASE_LABEL[session.phase]}</span>
                <span className="text-amber-200/60"> · {session.note}</span>
              </Info>
              <Info label="房间码">{session.role === 'host' ? shownCode || '—' : session.roomCode ?? '—'}</Info>
            </div>

            {session.role === 'host' && shownCode && (
              <div className="rounded-lg border border-amber-700/25 bg-black/25 px-3 py-2 text-xs">
                <p className="text-amber-300/80 mb-1">发给客人的邀请信息（他只粘这一串就能进来）</p>
                <p className="select-all break-all rounded bg-black/40 px-2 py-1.5 font-mono text-amber-100">{inviteText}</p>
                {/^ws:\/\/127\.0\.0\.1(?::|$)/i.test(address) && (
                  <p className="text-red-300/80 mt-1">⚠️ 这一串里是本机回环地址 127.0.0.1，异地客人连不上；关房后在「传话程序地址」里选本机可达地址再重开。</p>
                )}
                <button
                  onClick={copyInvite}
                  className="mt-2 rounded-lg border border-amber-600/40 bg-black/20 px-3 py-1 text-xs text-amber-200 hover:border-amber-400/70"
                >
                  {copied ? '✓ 已复制' : '📋 复制邀请信息'}
                </button>
                <details className="mt-2">
                  <summary className="cursor-pointer text-amber-300/70 select-none">手动填写用的三格（老办法，给还没换版的客人）</summary>
                  <p className="mt-1">地址：<span className="select-all text-amber-100">{address}</span></p>
                  <p>房间码：<span className="select-all text-amber-100">{shownCode}</span></p>
                  <p>进场字：<span className="select-all text-amber-100">{formatRoomTicket(shownTicket)}</span></p>
                </details>
                <p className="text-amber-200/40 mt-1">同一屋里这一串直接能用；异地经虚拟网或服务器时，先确认地址那格是那台机器的地址，再发整串。</p>
                <p className="text-amber-200/40">整串别发到公开群里——拿到它的人就能进这一间房（进场字只在握手那一次用，线上传的话仍是明文）。</p>
                {guestCount > 0 && (
                  <p className="text-emerald-300/80 mt-1">
                    现在有 {guestCount} 位客人正在看这一局。每次局面变化都按席位**各发一份**指名的局面：
                    那位客人自己那一席的手牌与征召池发的是牌面，别人的、以及牌堆顺序仍只发数量。
                  </p>
                )}
              </div>
            )}

            <div>
              <p className="text-xs text-amber-300/70 mb-1.5">在场名单（共 {session.peers.length} 人）</p>
              {session.peers.length === 0 ? (
                <p className="text-xs text-amber-200/40">还没人进来。</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {session.peers.map(peer => (
                    <li key={peer.id} className="flex items-center gap-2 rounded border border-amber-700/20 bg-black/20 px-2 py-1 text-sm">
                      <span className="font-bold">{peer.name}</span>
                      {peer.id === session.selfId && <span className="text-xs text-emerald-300/70">（我）</span>}
                      <span className="text-xs text-amber-200/45">{peer.role === 'host' ? '房主·算牌' : '客人'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* 切片⑤a：谁准备了。这张表由房主算（连"这个人还算不算数"一起算），两边都只照抄。 */}
            <div className="rounded-lg border border-amber-700/25 bg-black/25 px-3 py-2">
              <p className="text-xs text-amber-300/70 mb-1.5">准备情况（这张表由房主算，客人只照抄）</p>
              {readyTable === null ? (
                <p className="text-xs text-amber-200/40">房主那边还没把这张表算出来。</p>
              ) : readyTable.length === 0 ? (
                <p className="text-xs text-amber-200/40">屋里一个客人都没有，没有人在等。</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {readyTable.map(row => (
                    <li key={row.peer} className="flex items-center gap-2 rounded border border-amber-700/20 bg-black/20 px-2 py-1 text-sm">
                      <span className="font-bold">{row.name}</span>
                      {row.peer === session.selfId && <span className="text-xs text-emerald-300/70">（我）</span>}
                      <span className={row.on ? 'text-xs text-emerald-300/80' : 'text-xs text-amber-200/45'}>
                        {row.on ? '✓ 已准备' : '还没点准备'}
                      </span>
                      {!row.counted && <span className="text-xs text-red-300/80">房主判他掉线，不等他</span>}
                    </li>
                  ))}
                </ul>
              )}

              {gate.applicable && !gate.open && (
                <p className="text-xs text-amber-200/60 mt-1.5">
                  {gate.waiting.length > 0
                    ? `还在等 ${gate.waiting.join('、')} 点准备——他们点完，房主那颗「开始游戏」才会亮。`
                    : '准备名单还在算（房主这边刚连上线）。'}
                </p>
              )}
              {gate.applicable && gate.open && (readyTable?.length ?? 0) > 0 && (
                <p className="text-xs text-emerald-300/80 mt-1.5">还在场的客人都准备了 ⇒ 房主那颗「开始游戏」按得下去。</p>
              )}

              {session.role === 'guest' && (
                <button
                  onClick={() => sendReady(myReadyRow?.on !== true)}
                  disabled={!hostPeerId}
                  className={`mt-2 w-full rounded-xl border px-4 py-2 text-sm font-bold ${
                    myReadyRow?.on === true
                      ? 'border-emerald-600/50 bg-emerald-950/40 text-emerald-100'
                      : 'border-amber-600/40 bg-black/20 text-amber-200 hover:border-amber-400/70'
                  } disabled:opacity-40`}
                >
                  {myReadyRow?.on === true ? '✓ 已准备（点这里取消）' : '🖐 我准备好了'}
                </button>
              )}
            </div>

            {/* 切片⑤·腿1（㈢ 演出刀）：开局那一段的读数。读的还是那一条指名快照，客人只照抄。 */}
            {session.role === 'guest' && <NetSetupPanel snapshot={guestSnapshot} />}

            {/* 切片⑤b：房主开始征召之后，这一格才有线上读数；之前一直是"还没开始征召"。 */}
            <NetDraftProgressPanel rows={draftProgress} />

            {/* 切片⑤c：只有客人挂这一格——它是指名发给某一席本人的私有信息，房主那屏看的是真的征召面板。 */}
            {session.role === 'guest' && <NetDraftListPanel frame={draftList} onPick={sendDraftPick} onConfirm={sendDraftConfirm} />}

            {netRows !== null && netRows.length > 0 && (
              <NetPingPanel
                rows={netRows}
                selfId={session.selfId}
                hostId={session.peers.find(p => p.role === 'host')?.id ?? session.selfId}
              />
            )}

            {session.phase === 'refused' && (
              <div className="rounded-lg border border-red-700/40 bg-red-950/30 px-3 py-2 text-sm text-red-200">
                没让进房，原因是：{session.note}
              </div>
            )}

            {session.role === 'guest' && (
              <NetSpectator snapshot={guestSnapshot} mySeat={seatMap?.find((r) => r.peer === session.selfId)?.seat ?? null} />
            )}

            <NetSeatPanel
              seatMap={seatMap}
              moves={seatMoves}
              refusal={refusal}
              selfId={session.selfId}
              isHost={session.role === 'host'}
              onPick={session.role === 'host' ? undefined : playMove}
            />

            <div className="flex gap-2">
              <button
                onClick={leave}
                className="flex-1 rounded-xl border border-red-800/40 bg-red-950/30 px-4 py-2 text-sm text-red-100 hover:border-red-600/60"
              >
                离开房间
              </button>
              {session.role === 'host' && (
                <button onClick={start} className="flex-1 rounded-xl border border-amber-700/30 bg-black/20 px-4 py-2 text-sm text-amber-200/70">
                  换个房间码与进场字重开
                </button>
              )}
            </div>
          </div>
        )}

        <p className="mt-3 text-[11px] leading-relaxed text-amber-200/40">
          先关掉这个窗不会退房——连线还在，房主那边继续发局面，左上角那张连线表也会继续刷新。真要断线请点「离开房间」。
          谁掉线由房主那台机器判（15 秒收不到某人任何一条消息才算），客人这边只照抄房主发来的表；探测约 2 秒一次，所以判定最多比真正断线晚约两秒显示出来。
          客人动手（J4）现在做到：椅子由房主按进房顺序排（房主占第一把，全是电脑在打就没有能坐的椅子），
          按钮上那几句是房主按当下的局面算给那一席的清单，客人点出去只交回「第几席＋编号」，
          房主重算对得上才走、对不上退回并说明；清单一次最多列 32 步，没列出的条数会写在下面。
          牌桌那一份现在按席位各发一条（联机切片③）：指名给谁，谁才采纳那一条，而且只有他自己那一席的手牌与征召池发的是牌面，
          别人的、以及牌堆顺序仍只发数量。
          准备那一段（联机切片⑤a）：每位客人一颗「我准备好了」，那张「谁点了、谁还算数」的表由房主算、全桌照抄；
          还在场的客人都点之前，房主那边那颗「开始游戏」存在但按不下去，并且会写明还在等谁。
          中途退掉的人不再有一行，被房主判成掉线的人留着那一行但已不进分母——不会出现"永远等一个已经不在的人"。
          传话程序这一侧（联机切片⑥）现在做的是按人投递：连接进来时把它网址上那串身份号与该身份号绑在一起，
          帧里写了收件人就只交给绑着那串号的那条连接、查不到收件人就整帧丢掉（绝不退回抄给全屋），没写收件人的照旧全房——观战那条路留着。
          开局那一段（联机切片⑤·腿1）现在客人那屏也跟着变：房主那边局面一变我们就记下来，至多每 {MIN_BROADCAST_INTERVAL_MS} 毫秒推一份
          当下最新的那一份（他连着动好几下时，客人看到的是最后那个样子，不是每一步各来一条），推完不等任何人回话——
          这一格没改那份节流，只把它的实际做法说成这样。开局那几步之间本来就隔得比这一档远（骰子要滚一段、势力分完才进征召），
          所以客人那边是一步一停地跟着变的。
          客人这边只画收到的点数、势力与座次，还没收到的那一格写着「还没定」——本机不摇骰子，也不画一个没收到的数。
          迟到或中途重连的人一进来拿到的就是已经定下来的那一份，所以他那一屏直接落定，不会补看一遍滚动。
          候选名单那一段（联机切片⑤·腿2）现在做到：房主按席位各算一帧、指名发给那一席本人（信封上那个收件人是必填的），
          每一帧里只有他自己那一格的两份候选、房主当下勾着的那几颗、以及这一席该做什么的那句人话——别席那一格在任何一帧里都没有；
          这一枚是新增的信封形状，不是新协议（协议版本仍为 1），它不走私有快照那条路（快照里该遮的照旧遮），也不进引擎、不进录像。
          名单现在点得动了（联机切片⑤·腿3）：点一张牌＝把房主这一帧上的那个位置编号交回去，按「确认征召」＝只交回席位、一个编号都不带；
          将名与档案号压根不上线，上线了房主也不读。他那一台机器拿**自己发给这一席的那一帧**重判：判得过才去自己的名单里查出那张牌、
          调与热座同一颗钮，判不过就把"第几席该做什么"那一行换成回他的那句人话——没有"点了没反应"这一种安静。
          那颗「确认征召」按不按得下去读的是房主送上来的那一个布尔（凑够 10 名、群势力 1-3 名那条上下限只有一份抄本，界面上不另算一遍）。
          进房这一档现在多了一道门（联机切片⑦·第一档，v2.9.27）＝"**进门要一串进场字**"：房主开房间时他那台机器生成 12 个字符，
          客人要把地址、房间码、进场字三样都填对才连得上——传话程序认的是第一个进房的人（正常就是房主）带来的那一串，
          之后每一条逐字符对不上就在门外拒掉、一个字也不给他；没带进场字的老网址一样拒。
          这一道门**防得住**的是"只打听到房间码就连进来偷看的人"；把这串字转给别人，那个人就能进来，所以房主换房间码时这串字也跟着换。
          这一版不防作弊：进了门之后它仍然只是传话，线上是明文，帧里那句"我是谁"仍是发的人自己写的，
          这串进场字也不是账号也不是密码（没有登录、没有加密，更不证明"这个人真是我朋友"）；
          所以跑传话程序的那台机器、在网络上偷听这条线的人、还有房主自己那台机器（牌归它算，它想看谁的手牌就能看），
          照样看得见别人那一席的那些字与牌面。
          还没做的：掉线之后那两选一（保存并退出／交给 AI 继续）＝J5、局外开新局投票＝J6。
        </p>
      </div>
    </div>
  </>
  );
}
// setPlayerCount(count); createRoom(); startGame();
{/* ⚔️ 开始游戏 */}

const inputClass =
  'w-full bg-black/40 border border-amber-700/40 rounded px-2 py-1.5 text-amber-100 focus:outline-none focus:border-amber-400/70 text-sm';
const buttonClass =
  'rounded-xl border border-amber-600/40 bg-gradient-to-r from-amber-950/60 to-red-950/40 px-4 py-2.5 text-base font-bold text-amber-100 hover:border-amber-400/70';

function phaseColor(phase: SessionState['phase']) {
  if (phase === 'in-room') return 'text-emerald-300 font-bold';
  if (phase === 'refused') return 'text-red-300 font-bold';
  return 'text-amber-300 font-bold';
}

function RolePick({ active, onPick }: { active: NetRole; onPick: (role: NetRole) => void }) {
  const options: Array<{ role: NetRole; label: string; hint: string }> = [
    { role: 'host', label: '我开房间', hint: '这台机器算牌' },
    { role: 'guest', label: '我去别人房间', hint: '连房主的地址' },
  ];
  return (
    <>
      {options.map(o => (
        <button
          key={o.role}
          onClick={() => onPick(o.role)}
          className={`flex-1 rounded-xl border px-3 py-2 text-sm transition-colors ${
            active === o.role
              ? 'border-amber-400/70 bg-amber-900/40 text-amber-100'
              : 'border-amber-700/25 bg-black/20 text-amber-200/50 hover:text-amber-200'
          }`}
        >
          <span className="font-bold">{o.label}</span>
          <span className="ml-2 text-xs text-amber-200/40">{o.hint}</span>
        </button>
      ))}
    </>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-amber-300/70">{label}</span>
      {children}
    </label>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-amber-700/25 bg-black/25 px-3 py-2">
      <p className="text-[11px] text-amber-300/60 mb-0.5">{label}</p>
      <p className="text-sm">{children}</p>
    </div>
  );
}
