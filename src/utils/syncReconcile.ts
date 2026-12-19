import type { AppData } from '../types';
import { needsSchedule, hasSchedule } from './planner';
import { isPlatformFormat } from '../types/platforms';
import { isCalendarDate,isClockTime } from './date';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const equal = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (isObject(a) && isObject(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every(k => equal(a[k], b[k]));
  }
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => equal(v,b[i]));
};
const ENTITY_COLLECTIONS = new Set(['posts','monthlyPlans','ideas','paintings','services','offers','campaigns','hookLibrary','storySequences','rubrics','seoCluster']);
export type ConflictChoice = 'local'|'remote';

/** Three-way merge. A board move modifies only status, never a concurrent MCP caption or image. */
export function reconcileSnapshots(base: AppData, local: AppData, remote: AppData, choice: ConflictChoice = 'remote') {
  const conflicts: string[] = [];
  const merge = (b: unknown, l: unknown, r: unknown, path: string): unknown => {
    if (path === 'mcpIdempotency') return r; // server-owned ledger
    if (equal(l,b)) return r;
    if (equal(r,b) || equal(l,r)) return l;
    if (path === 'lastUpdated') return r;
    if (ENTITY_COLLECTIONS.has(path) && [b,l,r].every(Array.isArray)) {
      const key = path === 'seoCluster' ? 'name' : 'id';
      const maps = [b,l,r].map(v => new Map((v as Obj[]).map(item => [String(item[key]),item])));
      const ids = new Set([...maps[2].keys(),...maps[1].keys(),...maps[0].keys()]);
      return [...ids].map(id => merge(maps[0].get(id),maps[1].get(id),maps[2].get(id),path + '/' + id)).filter(v => v !== undefined);
    }
    if (isObject(b) && isObject(l) && isObject(r)) {
      return Object.fromEntries([...new Set([...Object.keys(b),...Object.keys(l),...Object.keys(r)])]
        .map(k => [k, merge(b[k],l[k],r[k],path ? path + '/' + k : k)])
        .filter(([,value]) => value !== undefined));
    }
    conflicts.push(path);
    return choice === 'local' ? l : r;
  };
  let data = merge(base,local,remote,'') as AppData;
  // A field-wise merge can combine individually valid changes into an invalid
  // dependent pair (e.g. VK + Instagram format) or scheduled without a date.
  const source=choice==='local'?local:remote;
  const basePosts=new Map(base.posts.map(p=>[p.id,p]));
  const sourcePosts=new Map(source.posts.map(p=>[p.id,p]));
  data={...data,posts:data.posts.map(post=>{
    const selected=sourcePosts.get(post.id),before=basePosts.get(post.id);
    if(!selected||!before)return post;
    let next=post;
    if(!isPlatformFormat(post.platform,post.format)&&
      (post.platform!==before.platform||post.format!==before.format)&&isPlatformFormat(selected.platform,selected.format)){
      conflicts.push('posts/'+post.id+'/platform-format');
      next={...next,platform:selected.platform,format:selected.format};
    }
    const valid=(p:typeof post)=>(p.date===''||isCalendarDate(p.date))&&isClockTime(p.time)&&(!needsSchedule(p.status)||hasSchedule(p));
    if(!valid(post)&&(post.date!==before.date||post.time!==before.time||post.status!==before.status)&&valid(selected)){
      conflicts.push('posts/'+post.id+'/schedule');
      next={...next,date:selected.date,time:selected.time,status:selected.status};
    }
    return next;
  })};
  // Independently approved month previews must not create a second generated post for
  // a slot that became occupied on the server during the CAS race.
  const originalIds=new Set(base.posts.map(p=>p.id));
  const remoteIds=new Set(remote.posts.map(p=>p.id));
  const remoteSlots=new Set(remote.posts.filter(p=>p.date).map(p=>p.date+'|'+p.time));
  const generatedIds=new Set((local.monthlyPlans ?? []).filter(p=>!(base.monthlyPlans ?? []).some(b=>b.id===p.id)).flatMap(p=>p.postIds));
  const collisions=new Set(local.posts.filter(p=>generatedIds.has(p.id)&&!originalIds.has(p.id)&&!remoteIds.has(p.id)&&p.date&&remoteSlots.has(p.date+'|'+p.time)).map(p=>p.id));
  if(collisions.size){
    // A concurrent approval may include edited drafts. Never silently discard them.
    // Remote choice skips the occupied slots; local choice keeps their content as
    // unscheduled drafts, without overwriting any remote slot.
    conflicts.push(...[...collisions].map(id=>'monthlyPlans/occupiedSlot/'+id));
    if(choice==='local'){
      data={...data,posts:data.posts.map(p=>collisions.has(p.id)?{...p,date:'',status:needsSchedule(p.status)?'text-ready':p.status}:p)};
    }else{
      data={...data,posts:data.posts.filter(p=>!collisions.has(p.id)),monthlyPlans:(data.monthlyPlans ?? [])
        .map(p=>({...p,postIds:p.postIds.filter(id=>!collisions.has(id))})).filter(p=>p.postIds.length||(base.monthlyPlans ?? []).some(b=>b.id===p.id)||(remote.monthlyPlans ?? []).some(r=>r.id===p.id))};
    }
  }
  return {data, conflicts, skippedGeneratedSlots:collisions.size, occupiedSlots:collisions.size};
}
