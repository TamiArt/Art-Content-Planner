import { isPlatform, isPlatformFormat } from '../types/platforms';
import { isPostStatus, needsSchedule } from '../types/postStatus';
import { isCalendarDate, isClockTime } from './date';
import { isSafeImageUrl } from './mediaPolicy';
import { inlineImageBytes, MAX_INLINE_BYTES, MAX_MEDIA_COUNT, validateInlineImage } from './rasterMedia';

export type RecordObject = Record<string, unknown>;
export const isRecord = (value:unknown):value is RecordObject =>
  !!value && typeof value==='object' && !Array.isArray(value);
export const isRecordId = (value:unknown):value is string =>
  typeof value==='string' && value.trim().length>0 && value.length<=256;
export const assertUniqueRecords = (value:unknown, label:string): RecordObject[] => {
  if(!Array.isArray(value))throw new Error(`${label} must be an array.`);
  const ids=new Set<string>();
  for(const record of value){
    if(!isRecord(record)||!isRecordId(record.id)||ids.has(record.id))throw new Error(`${label} requires unique, non-empty IDs.`);
    ids.add(record.id);
  }
  return value;
};
const same = (a:unknown,b:unknown) => JSON.stringify(a)===JSON.stringify(b);
const fieldsChanged=(next:RecordObject,previous:RecordObject|undefined,fields:string[]) =>
  !previous||fields.some(key=>!same(next[key],previous[key]));

/** Only new/changed legacy fields are checked; never delete or rewrite existing data silently. */
export function validatePostCore(next:RecordObject,previous?:RecordObject){
  if(fieldsChanged(next,previous,['platform','format'])&&
    (!isPlatform(next.platform)||!isPlatformFormat(next.platform,next.format)))throw new Error('Unsupported platform/format combination.');
  if(fieldsChanged(next,previous,['status','date','time'])){
    if(!isPostStatus(next.status)||(next.date!==''&&!isCalendarDate(next.date))||!isClockTime(next.time)||
      (needsSchedule(next.status)&&!isCalendarDate(next.date)))throw new Error('Invalid publication status, date or time.');
  }
}
export function validateIdeaCore(next:RecordObject,previous?:RecordObject){
  if(fieldsChanged(next,previous,['platform','format'])){
    if(next.platform!==undefined&&!isPlatform(next.platform))throw new Error('Unsupported idea platform.');
    if(next.format!==undefined&&(!isPlatform(next.platform)||!isPlatformFormat(next.platform,next.format)))throw new Error('Unsupported idea format.');
  }
  if(fieldsChanged(next,previous,['plannedDate','plannedTime'])){
    if(next.plannedDate!==undefined&&next.plannedDate!==''&&!isCalendarDate(next.plannedDate))throw new Error('Invalid idea date.');
    if(next.plannedTime!==undefined&&next.plannedTime!==''&&!isClockTime(next.plannedTime))throw new Error('Invalid idea time.');
  }
}
export const httpsImageList = (value:unknown):value is string[] =>
  Array.isArray(value)&&value.length<=MAX_MEDIA_COUNT&&new Set(value).size===value.length&&value.every(isSafeImageUrl);
const strings=(value:unknown):string[]=>Array.isArray(value)?value.filter((v):v is string=>typeof v==='string'):[];
export const accountInlineBytes=(data:RecordObject):number=>
  ['posts','ideas'].reduce((total,key)=> total+(Array.isArray(data[key])?(data[key] as RecordObject[]).reduce((sum,row)=>
    sum+(isRecord(row)?strings(row[key==='posts'?'mediaUrls':'images']).reduce((n,url)=>n+inlineImageBytes(url),0):0),0):0),0);

/** Preserve existing legacy refs, but new references must be safe, bounded, and unique. */
export function validateMediaChange(next:unknown,previous:unknown){
  if(same(next,previous))return;
  if(next===undefined)return;
  if(!Array.isArray(next)||next.some(v=>typeof v!=='string'))throw new Error('Image references must be strings.');
  const old=strings(previous);
  const additions=next.filter(url=>!old.includes(url));
  if(additions.length&&(next.length>MAX_MEDIA_COUNT||new Set(next).size!==next.length))throw new Error('At most three unique images per record.');
  if(next.length>Math.max(old.length,MAX_MEDIA_COUNT)||next.some(url=>next.filter(v=>v===url).length>Math.max(1,old.filter(v=>v===url).length)))throw new Error('Too many or repeated image references.');
  for(const url of additions){if(!isSafeImageUrl(url))validateInlineImage(url);}
}
export function validateAccountMedia(next:RecordObject,previous:RecordObject={}){
  for(const [collection,field] of [['posts','mediaUrls'],['ideas','images']] as const){
    const old=new Map((Array.isArray(previous[collection])?previous[collection] as RecordObject[]:[]).filter(isRecord).map(r=>[r.id,r[field]]));
    for(const row of (Array.isArray(next[collection])?next[collection] as RecordObject[]:[])){
      if(isRecord(row))validateMediaChange(row[field],old.get(row.id));
    }
  }
  const total=accountInlineBytes(next);
  if(total>MAX_INLINE_BYTES&&total>accountInlineBytes(previous))throw new Error('The account inline-image storage limit of 512 KiB has been reached.');
}
