import { useState } from 'react';
import type { Post, PostStatus } from '../../types';
import { useAppContext } from '../../context/AppContext';
import { POST_STATUSES, needsSchedule, hasSchedule, sortPosts } from '../../utils/planner';
import { statusLabels } from '../../utils/contentLabels';
import PostCard, {isPostDrag, POST_DRAG_TYPE} from './PostCard';
import ScheduleForm from './ScheduleForm';

export default function KanbanBoard({posts}: {posts: Post[]}) {
  const {data, updatePost} = useAppContext();
  const [target,setTarget] = useState<PostStatus|null>(null);
  const [schedule,setSchedule] = useState<{id:string; status:PostStatus}|null>(null);
  const [announcement,setAnnouncement] = useState('');
  const move = (id:string,status:PostStatus) => {
    const post=data.posts.find(p=>p.id===id);
    if (!post || post.status===status) return;
    if (needsSchedule(status) && !hasSchedule(post)) { setSchedule({id,status}); return; }
    updatePost(id,{status});
    setAnnouncement(`${post.topic}: ${statusLabels[status]}`);
  };
  const pending = schedule && data.posts.find(p=>p.id===schedule.id);
  return <>
    <p className="planner-hint">Перетащите карточку в другую колонку или выберите статус в её меню.</p>
    <div aria-live="polite" className="planner-announcement">{announcement}</div>
    {schedule && pending && <section className="card planner-schedule-panel" aria-label="Назначение расписания">
      <h3>{pending.topic} — {statusLabels[schedule.status]}</h3>
      <ScheduleForm key={pending.id} post={pending} status={schedule.status}
        onSave={patch=>{updatePost(pending.id,patch);setSchedule(null);setAnnouncement(`${pending.topic}: ${statusLabels[schedule.status]}`);}}
        onCancel={()=>setSchedule(null)}/>
    </section>}
    <div className="planner-board-scroll" tabIndex={0} aria-label="Колонки Канбан">
      <div className="planner-board">
        {POST_STATUSES.map(status=>{
          const cards=sortPosts(posts.filter(p=>p.status===status));
          return <section key={status} aria-label={statusLabels[status]} data-status={status}
            className={`planner-column ${target===status?'drop-target':''}`}
            onDragOver={e=>{if(isPostDrag(e)){e.preventDefault();e.dataTransfer.dropEffect='move';setTarget(status);}}}
            onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setTarget(null);}}
            onDrop={e=>{if(!isPostDrag(e))return;e.preventDefault();setTarget(null);move(e.dataTransfer.getData(POST_DRAG_TYPE),status);}}>
            <header className={`planner-column-title status-${status}`}><h2>{statusLabels[status]}</h2><span>{cards.length}</span></header>
            <div className="planner-column-cards">
            {cards.map(post=><PostCard key={post.id} post={post}>
              <label className="planner-move-label">Статус
                <select aria-label={`Статус: ${post.topic}`} value={post.status} onChange={e=>move(post.id,e.target.value as PostStatus)}>
                  {POST_STATUSES.map(s=><option key={s} value={s}>{statusLabels[s]}</option>)}
                </select>
              </label>
            </PostCard>)}
            {!cards.length && <p className="planner-column-empty">Нет карточек</p>}
            </div>
          </section>;
        })}
      </div>
    </div>
  </>;
}
