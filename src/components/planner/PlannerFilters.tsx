import type { Platform } from '../../types';
import { PLATFORMS } from '../../types/platforms';
export default function PlannerFilters({platform,search,onPlatform,onSearch}: {platform: Platform|'all';search:string;onPlatform:(v:Platform|'all')=>void;onSearch:(v:string)=>void}) {
  return <div className="planner-toolbar planner-filters">
    <label>Платформа <select value={platform} onChange={e=>onPlatform(e.target.value as Platform|'all')}><option value="all">Все соцсети</option>{PLATFORMS.map(p=><option key={p}>{p}</option>)}</select></label>
    <label>Поиск <input type="search" placeholder="Тема или текст" value={search} onChange={e=>onSearch(e.target.value)}/></label>
  </div>;
}
