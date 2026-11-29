import type { Skill } from '../data/generals';
import { skillPendingSentence } from '../domain/skillPendingWording';

/**
 * 卡面上那一行"还有几段没做"（K-10·档 D）。
 *
 * 数据面：`Skill.pendingSegments`（官方卡才有，逐段是 `description` 的原文子串）；
 * 话术面：`domain/skillPendingWording.ts` 一处；这里只管怎么摆。
 * 没有欠账（或不是这类卡）时**一个字符都不渲染**——不许因为"字段存在"就多出一行。
 */
export function SkillPendingNotice({ skill, className = '' }: { skill: Skill; className?: string }) {
  const segments = skill.pendingSegments ?? [];
  if (segments.length === 0) return null;
  return (
    <span className={`block text-[10px] leading-tight text-red-300/80 ${className}`.trim()}>
      ⚠️ {skillPendingSentence(segments)}
    </span>
  );
}