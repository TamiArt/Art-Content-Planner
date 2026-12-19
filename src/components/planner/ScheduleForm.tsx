import { useState } from 'react';
import type { Post, PostStatus } from '../../types';
import { formatDateLocal } from '../../utils/date';
import { schedulePatch } from '../../utils/planner';

export default function ScheduleForm({post, status, onSave, onCancel}: {post: Post; status?: PostStatus; onSave: (patch: Partial<Post>) => void; onCancel: () => void}) {
  const [date,setDate] = useState(post.date || formatDateLocal(new Date()));
  const [time,setTime] = useState(post.time || '12:00');
  const patch = schedulePatch(post,date,time,status);
  return <form className="planner-schedule" onSubmit={e=>{e.preventDefault(); if(patch) onSave(patch);}}>
    <label>Дата<input type="date" required value={date} onChange={e=>setDate(e.target.value)}/></label>
    <label>Время<input type="time" required value={time} onChange={e=>setTime(e.target.value)}/></label>
    <div className="planner-toolbar"><button className="btn btn-primary btn-small" disabled={!patch}>Сохранить</button><button type="button" className="btn btn-secondary btn-small" onClick={onCancel}>Отмена</button></div>
  </form>;
}
