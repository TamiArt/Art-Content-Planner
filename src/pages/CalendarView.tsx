import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChevronLeft, ChevronRight, Plus, LayoutDashboard, Sparkles } from 'lucide-react';
import { useAppContext } from '../context/AppContext';
import type { Platform } from '../types';
import { addCalendarDays, isCalendarDate, parseCalendarDate, weekStart } from '../utils/date';
import { shiftPeriod, sortPosts } from '../utils/planner';
import CalendarGrid from '../components/planner/CalendarGrid';
import PostCard from '../components/planner/PostCard';
import ScheduleForm from '../components/planner/ScheduleForm';
import PlannerFilters from '../components/planner/PlannerFilters';

export default function CalendarView() {
  const {data,updatePost}=useAppContext();
  const [params]=useSearchParams();
  const [anchor,setAnchor]=useState(()=>parseCalendarDate(params.get('date')||'')||new Date());
  const [view,setView]=useState<'month'|'week'|'list'>('month');
  const [platform,setPlatform]=useState<Platform|'all'>('all');
  const [search,setSearch]=useState('');
  const [scheduleId,setScheduleId]=useState<string|null>(null);
  const posts=useMemo(()=>sortPosts(data.posts.filter(p=>(platform==='all'||p.platform===platform) && [p.topic,p.aiResponse,p.idea].some(s=>s?.toLowerCase().includes(search.trim().toLowerCase())))),[data.posts,platform,search]);
  const unscheduled=posts.filter(p=>!isCalendarDate(p.date));
  const title=view==='week'? `${weekStart(anchor).toLocaleDateString('ru-RU')} — ${addCalendarDays(weekStart(anchor),6).toLocaleDateString('ru-RU')}`:anchor.toLocaleDateString('ru-RU',{month:'long',year:'numeric'});
  const card=(p:typeof posts[number])=><PostCard key={p.id} post={p}>
    {scheduleId===p.id?<ScheduleForm post={p} onSave={patch=>{updatePost(p.id,patch);setScheduleId(null);}} onCancel={()=>setScheduleId(null)}/>:<button className="btn btn-secondary btn-small" onClick={()=>setScheduleId(p.id)}>Дата и время</button>}
  </PostCard>;
  return <section className="planner-page">
    <header className="page-header"><h1>Календарь публикаций</h1><div className="planner-toolbar">
      <Link to="/dashboard" className="btn btn-secondary"><LayoutDashboard size={18}/>Канбан</Link><Link to="/generate" className="btn btn-secondary"><Sparkles size={18}/>План на месяц</Link><Link to="/posts/new" className="btn btn-primary"><Plus size={18}/>Публикация</Link>
    </div></header>
    <div className="planner-toolbar planner-calendar-controls">
      <div className="planner-toolbar" role="group" aria-label="Режим календаря">
        {(['month','week','list'] as const).map(v=><button key={v} aria-pressed={view===v} className={`btn ${view===v?'btn-primary':'btn-secondary'}`} onClick={()=>setView(v)}>{{month:'Месяц',week:'Неделя',list:'Список'}[v]}</button>)}
      </div>
      {view!=='list'&&<div className="planner-toolbar planner-period"><button className="btn btn-secondary" aria-label="Предыдущий период" onClick={()=>setAnchor(shiftPeriod(anchor,view,-1))}><ChevronLeft size={18}/></button>
        <h2>{title}</h2><button className="btn btn-secondary" aria-label="Следующий период" onClick={()=>setAnchor(shiftPeriod(anchor,view,1))}><ChevronRight size={18}/></button><button className="btn btn-secondary" onClick={()=>setAnchor(new Date())}>Сегодня</button></div>}
    </div>
    <PlannerFilters platform={platform} search={search} onPlatform={setPlatform} onSearch={setSearch}/>
    {view==='list'?<div className="planner-post-list">{posts.map(card)}{!posts.length&&<p>Нет публикаций</p>}</div>:<>
      <CalendarGrid posts={posts} anchor={anchor} mode={view} onUpdate={updatePost}/>
      <section className="planner-unscheduled"><h2>Без даты · {unscheduled.length}</h2><p className="planner-hint">Перетащите черновик на день календаря или назначьте дату и время.</p><div className="planner-post-list">{unscheduled.map(card)}{!unscheduled.length&&<p>Нет черновиков без даты</p>}</div></section>
    </>}
  </section>;
}
