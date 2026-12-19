import { useState } from 'react';
import { Link } from 'react-router';
import { Plus, CalendarDays } from 'lucide-react';
import KanbanBoard from '../components/planner/KanbanBoard';
import PlannerFilters from '../components/planner/PlannerFilters';
import type { Platform } from '../types';
import { useAppContext } from '../context/AppContext';

export default function KanbanDashboard() {
  const {data}=useAppContext();
  const [platform,setPlatform]=useState<Platform|'all'>('all');
  const [search,setSearch]=useState('');
  const posts=data.posts.filter(p=>(platform==='all'||p.platform===platform) && [p.topic,p.aiResponse,p.idea].some(s=>s?.toLowerCase().includes(search.trim().toLowerCase())));
  return <section className="planner-page">
    <header className="page-header"><div><h1>Dashboard</h1><p>Подготовка публикаций</p></div>
      <div className="planner-toolbar"><Link to="/calendar" className="btn btn-secondary"><CalendarDays size={18}/>Календарь</Link><Link to="/posts/new" className="btn btn-primary"><Plus size={18}/>Новая публикация</Link></div>
    </header>
    <PlannerFilters platform={platform} search={search} onPlatform={setPlatform} onSearch={setSearch}/>
    <KanbanBoard posts={posts}/>
  </section>;
}
