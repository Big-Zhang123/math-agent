import { KB, type KBEntry } from './data/kb';

// 学制：小学 6 年 + 初中 3 年；入学 2020-09 → 2026-09 升入初一
export const DEFAULT_ENROLL_YEAR = 2020;
export const PRIMARY_YEARS = 6; // 小学 6 年
export const FIRST_DAY_MONTH = 9; // 9 月入学 / 升年级

export interface GradeInfo {
  grade: 1 | 2 | 3;      // 初一/初二/初三
  term: 1 | 2;           // 上/下学期
  book: string;          // 七上/七下/…
  label: string;         // 初一上
  enrollYear: number;
}

export function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getGradeInfo(now: Date, enrollYear = DEFAULT_ENROLL_YEAR): GradeInfo {
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  // 学年从 9 月开始；1-8 月属于上一学年
  const academicYear = m >= FIRST_DAY_MONTH ? y : y - 1;
  const term: 1 | 2 = m >= FIRST_DAY_MONTH ? 1 : 2;
  // 小学 6 年读完才升初一：2020 入学 → 2026-09 初一开始
  const yearsIn = academicYear - enrollYear - PRIMARY_YEARS;
  const grade = Math.max(1, Math.min(3, yearsIn + 1)) as 1 | 2 | 3;
  const gradeCn = grade === 1 ? '初一' : grade === 2 ? '初二' : '初三';
  const bookNum = (grade - 1) * 2 + (term === 1 ? 1 : 2);
  const books = ['七上', '七下', '八上', '八下', '九上', '九下'];
  const book = books[bookNum - 1] ?? '九下';
  return { grade, term, book, label: `${gradeCn}${term === 1 ? '上' : '下'}`, enrollYear };
}

// 不同入学年份的同学：把"2020 级节奏表"的日期整体平移
export function shiftDate(dateStr: string, enrollYear: number): string {
  const diff = enrollYear - DEFAULT_ENROLL_YEAR;
  if (!diff) return dateStr;
  const d = new Date(dateStr + 'T00:00:00');
  d.setFullYear(d.getFullYear() + diff);
  return toDateStr(d);
}

export function learnedDate(entry: KBEntry, enrollYear = DEFAULT_ENROLL_YEAR): string {
  return shiftDate(entry.learnedFrom, enrollYear);
}

export function isAvailable(entry: KBEntry, today: string, enrollYear = DEFAULT_ENROLL_YEAR): boolean {
  if (!entry.verified || !entry.enabled) return false;
  return learnedDate(entry, enrollYear) <= today;
}

export function allowedKnowledge(today: string, enrollYear = DEFAULT_ENROLL_YEAR): KBEntry[] {
  return KB.filter(e => isAvailable(e, today, enrollYear));
}

export function knowledgeName(id: string): string {
  return KB.find(k => k.id === id)?.name ?? id;
}
