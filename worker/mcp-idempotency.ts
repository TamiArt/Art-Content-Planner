import { isRecord, type RecordObject } from '../src/utils/recordPolicy';

const MAX_KEYS=10_000;
const encoder=new TextEncoder();
const hash=async(value:string)=>{
  const bytes=await crypto.subtle.digest('SHA-256',encoder.encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
};
const stableJson=(value:unknown):string=>{
  if(Array.isArray(value))return '['+value.map(stableJson).join(',')+']';
  if(isRecord(value))return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stableJson(value[k])).join(',')+'}';
  return JSON.stringify(value);
};
export async function requestIdentity(tool:string,args:RecordObject,automatic=false){
  const explicit=args.idempotency_key;
  if(explicit!==undefined&&(typeof explicit!=='string'||!/^[A-Za-z0-9._:-]{8,128}$/.test(explicit)))throw new Error('idempotency_key must be 8-128 characters using letters, numbers, dot, underscore, colon or hyphen.');
  if(explicit===undefined&&!automatic)return null;
  const {idempotency_key:_ignored,...payload}=args;
  const fingerprint=await hash(stableJson(payload));
  return {key:tool+':'+(explicit??'@auto:'+fingerprint),fingerprint};
}
type Identity=NonNullable<Awaited<ReturnType<typeof requestIdentity>>>;

/** Convert results written by the old Worker to references; never retain copies of records. */
const compactResult=(result:RecordObject):RecordObject=>{
  if(isRecord(result.post)&&typeof result.post.id==='string'){
    const {post,...rest}=result;return {...rest,post_id:post.id};
  }
  if(isRecord(result.idea)&&typeof result.idea.id==='string'){
    const {idea,...rest}=result;return {...rest,idea_id:idea.id};
  }
  return result;
};
export function compactIdempotency(store:unknown):RecordObject{
  if(!isRecord(store))return {};
  return Object.fromEntries(Object.entries(store).map(([key,entry])=>[key,
    isRecord(entry)&&isRecord(entry.result)?{...entry,result:compactResult(entry.result)}:entry]));
}
export function replayRequest(data:RecordObject,identity:Identity|null,revision:number):RecordObject|null {
  if(!identity)return null;
  const store=isRecord(data.mcpIdempotency)?data.mcpIdempotency:{};
  if(!Object.hasOwn(store,identity.key))return null;
  const entry=store[identity.key];
  if(!isRecord(entry)||entry.fingerprint!==identity.fingerprint)throw new Error('IDEMPOTENCY_KEY_REUSED: this key was already used with different arguments.');
  if(!isRecord(entry.result))throw new Error('IDEMPOTENCY_RESULT_UNAVAILABLE: original result cannot be replayed.');
  const result=compactResult(entry.result);
  const output:RecordObject={...result,revision,replayed:true};
  for(const [field,collection,singular] of [['post_id','posts','post'],['idea_id','ideas','idea']] as const){
    if(typeof result[field]!='string')continue;
    const record=(Array.isArray(data[collection])?data[collection]:[]).find((item:unknown)=>isRecord(item)&&item.id===result[field]);
    if(!record)throw new Error('IDEMPOTENCY_TARGET_REMOVED: original record no longer exists; no new record was created.');
    output[singular]=record;
  }
  return output;
}
export function rememberRequest(data:RecordObject,identity:Identity|null,result:RecordObject){
  if(!identity)return;
  const store=compactIdempotency(data.mcpIdempotency);
  if(!Object.hasOwn(store,identity.key)&&Object.keys(store).length>=MAX_KEYS)throw new Error('IDEMPOTENCY_CAPACITY: request history is full; no write was made.');
  store[identity.key]={fingerprint:identity.fingerprint,result:compactResult(result)};
  data.mcpIdempotency=store;
}
