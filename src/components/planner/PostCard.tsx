import type { DragEvent, ReactNode } from 'react';
import { Link } from 'react-router';
import { ImageOff } from 'lucide-react';
import type { Post } from '../../types';
import { statusLabels } from '../../utils/contentLabels';
import { postScheduleLabel } from '../../utils/planner';
import { isSafeImageUrl } from '../../utils/mediaPolicy';
import PlatformBadge from './PlatformBadge';

export const POST_DRAG_TYPE = 'application/x-art-planner-post';
export function startPostDrag(event: DragEvent, id: string) {
  event.dataTransfer.setData(POST_DRAG_TYPE,id);
  event.dataTransfer.effectAllowed='move';
}
export const isPostDrag = (event: DragEvent) => event.dataTransfer.types.includes(POST_DRAG_TYPE);
export const safePreview = (url: string) => /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url) || isSafeImageUrl(url);

export default function PostCard({post, children, compact = false}: {post: Post; children?: ReactNode; compact?: boolean}) {
  const image = post.mediaUrls?.find(safePreview);
  return <article className={`planner-post-card ${compact ? 'compact' : ''}`} data-post-id={post.id}
    draggable onDragStart={e => startPostDrag(e,post.id)}>
    <Link to={`/posts/${post.id}`} className="planner-post-link">
      {image && <img src={image} alt={post.altText || 'Визуал публикации'} loading="lazy" referrerPolicy="no-referrer" draggable={false} />}
      <div className="planner-card-meta"><PlatformBadge platform={post.platform} /><span>{postScheduleLabel(post)}</span></div>
      <h3>{post.topic || 'Без названия'}</h3>
      <p className="planner-card-format">{post.format}</p>
      {(post.aiResponse || post.idea) && <p className="planner-card-text">{post.aiResponse || post.idea}</p>}
      <div className="planner-card-meta"><span className={`planner-status status-${post.status}`}>{statusLabels[post.status]}</span>
        <span title={image ? 'Изображения прикреплены' : 'Нет изображения'}>{image ? `${post.mediaUrls?.length ?? 0} фото` : <ImageOff size={15} aria-label="Нет изображения"/>}</span>
      </div>
    </Link>
    {children && <div className="planner-card-actions">{children}</div>}
  </article>;
}
