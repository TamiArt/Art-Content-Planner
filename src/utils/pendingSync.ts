import type { AppData } from '../types';
import type { SyncDeleted } from './syncTombstones';

// Pending changes are scoped to one authenticated account, never imported into another.
export interface PendingSync {
  base: AppData;
  local: AppData;
  deleted: SyncDeleted;
}
const key = (id:number)=>`art-content-planner-pending:${id}`;
export function readPendingSync(id:number): PendingSync|null {
  try {
    const raw=localStorage.getItem(key(id));
    if(!raw)return null;
    const value=JSON.parse(raw) as PendingSync;
    return value.base && Array.isArray(value.base.posts) && value.local && Array.isArray(value.local.posts) && value.deleted ? value : null;
  } catch {return null;}
}
export function writePendingSync(id:number,value:PendingSync) {
  try {localStorage.setItem(key(id),JSON.stringify(value));return true;} catch {return false;}
}
export function clearPendingSync(id:number) {
  try {localStorage.removeItem(key(id));} catch { /* best effort */ }
}
