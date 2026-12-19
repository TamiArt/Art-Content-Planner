import type { AppData, MonthlyPlan, Post, PostStatus } from '../types';
import { addCalendarDays, formatDateLocal, isCalendarDate, isClockTime, weekStart } from './date';

export const POST_STATUSES: readonly PostStatus[] = ['idea', 'prompt-ready', 'text-ready', 'visual-ready', 'scheduled', 'published'];
export const needsSchedule = (status: PostStatus) => status === 'scheduled' || status === 'published';
export const hasSchedule = (post: Pick<Post,'date'|'time'>) => isCalendarDate(post.date) && isClockTime(post.time);
export const postScheduleLabel = (post: Pick<Post,'date'|'time'>) => isCalendarDate(post.date)
  ? `${post.date.split('-').reverse().join('.')} · ${isClockTime(post.time) ? post.time : 'Без времени'}`
  : 'Без даты';
export const sortPosts = (posts: readonly Post[]) => [...posts].sort((a,b) =>
  Number(isCalendarDate(b.date)) - Number(isCalendarDate(a.date)) ||
  (a.date + ' ' + a.time).localeCompare(b.date + ' ' + b.time) || a.id.localeCompare(b.id));

export const calendarDays = (anchor: Date, mode: 'month' | 'week') => {
  const first = mode === 'month' ? new Date(anchor.getFullYear(), anchor.getMonth(), 1) : anchor;
  const start = weekStart(first);
  return Array.from({length: mode === 'month' ? 42 : 7}, (_, i) => {
    const date = addCalendarDays(start, i);
    return { date, key: formatDateLocal(date), currentMonth: date.getMonth() === anchor.getMonth() };
  });
};
export const shiftPeriod = (anchor: Date, mode: 'month'|'week', step: number) =>
  mode === 'week' ? addCalendarDays(anchor, 7 * step) : new Date(anchor.getFullYear(), anchor.getMonth() + step, 1);

/** Approval is additive and idempotent. Preview records never enter the shared snapshot before approval. */
export const commitMonthlyPlan = (data: AppData, plan: MonthlyPlan, preview: Post[]): AppData => {
  if (data.monthlyPlans.some(p => p.id === plan.id)) return data;
  const existingIds = new Set(data.posts.map(p => p.id));
  // Fill unoccupied slots only. Existing scheduled content, including MCP content, is never overwritten.
  const slots = new Set(data.posts.filter(p => isCalendarDate(p.date)).map(p => `${p.date}|${p.time}`));
  const additions = preview.filter(p => {
    const slot = `${p.date}|${p.time}`;
    if (existingIds.has(p.id) || slots.has(slot) || !hasSchedule(p) || !p.date.startsWith(plan.month + '-')) return false;
    existingIds.add(p.id); slots.add(slot); return true;
  });
  if (!additions.length) return data;
  return { ...data, posts: [...data.posts, ...additions], monthlyPlans: [...data.monthlyPlans, {...plan, postIds: additions.map(p => p.id)}] };
};

/** Date and time are stored on the publication itself, independently of preparation status. */
export const schedulePatch = (post: Post, date: string, time: string, status = post.status): Partial<Post> | null => {
  if ((date && !isCalendarDate(date)) || !isClockTime(time) || (needsSchedule(status) && !date)) return null;
  return {date, time, status};
};
