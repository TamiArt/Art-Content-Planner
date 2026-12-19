import { useState } from 'react';
import { Link } from 'react-router';
import type { Post } from '../../types';
import { calendarDays, sortPosts, schedulePatch } from '../../utils/planner';
import { displayDate, isClockTime } from '../../utils/date';
import PostCard, { isPostDrag, POST_DRAG_TYPE } from './PostCard';

export default function CalendarGrid({posts, anchor, mode, onUpdate}: {posts:Post[];anchor:Date;mode:'month'|'week';onUpdate:(id:string, patch:Partial<Post>)=>void}) {
  const [target,setTarget]=useState('');
  const [notice,setNotice]=useState('');
  const byDate=new Map<string,Post[]>();
  for (const post of sortPosts(posts)){const group=byDate.get(post.date)||[];group.push(post);byDate.set(post.date,group);}
  return <><div aria-live="polite" className="planner-announcement">{notice}</div>
    <div className="planner-calendar-scroll" tabIndex={0} aria-label={mode==='month'?'Календарь на месяц':'Календарь на неделю'}>
      <div className={`planner-calendar mode-${mode}`}>
        {['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(day=><div className="planner-weekday" key={day}>{day}</div>)}
        {calendarDays(anchor,mode).map(day=><section className={`planner-day ${!day.currentMonth&&mode==='month'?'outside':''} ${target===day.key?'drop-target':''}`} key={day.key} data-date={day.key}
          onDragOver={e=>{if(isPostDrag(e)){e.preventDefault();e.dataTransfer.dropEffect='move';setTarget(day.key);}}}
          onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setTarget('');}}
          onDrop={e=>{if(!isPostDrag(e))return;e.preventDefault();setTarget('');const p=posts.find(p=>p.id===e.dataTransfer.getData(POST_DRAG_TYPE));if(!p)return;
            const patch=schedulePatch(p,day.key,isClockTime(p.time)?p.time:'12:00');if(patch){onUpdate(p.id,patch);setNotice(`${p.topic}: ${displayDate(day.key)}`);}}}>
          <div className="planner-day-title"><span>{day.date.getDate()}</span><Link to={`/posts/new?date=${day.key}`} title="Новая публикация" aria-label={`Создать публикацию ${day.key}`}>+</Link></div>
          {(byDate.get(day.key)||[]).map(post=><PostCard key={post.id} post={post} compact={mode==='month'}/>)}
        </section>)}
      </div>
    </div></>;
}
