// Canonical workflow shared by browser, import and MCP.
export const POST_STATUSES = ['idea', 'prompt-ready', 'text-ready', 'visual-ready', 'scheduled', 'published'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];
export const NEW_POST_STATUSES = POST_STATUSES.filter(status => status !== 'published');
export const isPostStatus = (value: unknown): value is PostStatus =>
  typeof value === 'string' && POST_STATUSES.includes(value as PostStatus);
export const needsSchedule = (status: unknown) => status === 'scheduled' || status === 'published';
