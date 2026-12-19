// One registry for browser forms, persisted snapshots and MCP schemas.
export const PLATFORM_FORMATS = {
  Instagram: ['Instagram Post', 'Instagram Carousel', 'Instagram Reels', 'Instagram Stories', 'Instagram Highlights'],
  TikTok: ['TikTok Video', 'TikTok Slideshow'],
  VK: ['VK Post', 'VK Clip', 'VK Stories'],
  LinkedIn: ['LinkedIn Post', 'LinkedIn Carousel', 'LinkedIn Video'],
} as const;
export type Platform = keyof typeof PLATFORM_FORMATS;
export type Format = (typeof PLATFORM_FORMATS)[Platform][number];
export const PLATFORMS = Object.keys(PLATFORM_FORMATS) as Platform[];
export const FORMATS: Format[] = Object.values(PLATFORM_FORMATS).flat();
export const isPlatform = (value: unknown): value is Platform =>
  typeof value === 'string' && PLATFORMS.includes(value as Platform);
export const formatsFor = (platform: Platform): readonly Format[] => PLATFORM_FORMATS[platform];
export const isPlatformFormat = (platform: Platform, format: unknown): format is Format =>
  typeof format === 'string' && formatsFor(platform).includes(format as Format);
