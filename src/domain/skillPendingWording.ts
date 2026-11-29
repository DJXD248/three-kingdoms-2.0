/**
 * K-10（2.9.34·用户裁「档 D」）卡面那一行的**唯一话术落点**。
 *
 * 场景：一枚技能的 `description` 是照用户自己的表逐字印上去的，而引擎今天只做得出一部分
 * （欠的那几段记在同一枚技能的 `Skill.pendingSegments` 里）。这一行把欠的那几段当场摆出来
 * ——**不许留白让玩家以为整句都生效**。
 *
 * 三处卡面共用这一句（对局将领详情 `components/GameBoard.tsx`／演练场
 * `components/TestArena.tsx`／图鉴 `components/Codex.tsx`），所以措辞只写在这里；
 * 改词要同时登记 `PLAYER_GLOSSARY.md` 第四节并重跑 `npm run glossary-xlsx`
 * （那个 md 是唯一事实源，xlsx 只是它的投影）。
 */
export function skillPendingSentence(segments: readonly string[]): string {
  return `另有 ${segments.length} 段引擎今天还做不到：${segments.join('；')}`;
}