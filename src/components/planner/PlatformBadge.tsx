import { Instagram, Linkedin, Music2 } from 'lucide-react';
import type { Platform } from '../../types';

export default function PlatformBadge({platform}: {platform: Platform}) {
  const Icon = platform === 'Instagram' ? Instagram : platform === 'TikTok' ? Music2 : platform === 'LinkedIn' ? Linkedin : null;
  return <span className={`planner-platform platform-${platform.toLowerCase()}`}>
    {Icon ? <Icon size={15} aria-hidden="true" /> : <strong aria-hidden="true" className="vk-mark">ВК</strong>}{platform}
  </span>;
}
