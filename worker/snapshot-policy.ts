import { assertUniqueRecords, isRecord, isRecordId, validateAccountMedia, validatePostCore, validateIdeaCore, type RecordObject } from '../src/utils/recordPolicy';
import { compactIdempotency } from './mcp-idempotency';

export function prepareWebSnapshot(incoming:RecordObject,previous:RecordObject={}) {
  const next={...incoming};
  // The ledger belongs to this account on the server. Imports/reset/old clients must never
  // erase or forge it, and a CAS failure protects against concurrent MCP changes.
  delete next.mcpIdempotency;
  if(Object.hasOwn(previous,'mcpIdempotency'))next.mcpIdempotency=compactIdempotency(previous.mcpIdempotency);
  const posts=assertUniqueRecords(next.posts,'posts');
  assertUniqueRecords(next.ideas,'ideas');
  const oldPosts=new Map((Array.isArray(previous.posts)?previous.posts:[]).filter(isRecord).map(p=>[p.id,p]));
  posts.forEach(post=>validatePostCore(post,oldPosts.get(post.id)));
  // Tombstones and stable references prevent a stale or imported record from resurrecting.
  const oldDeleted=isRecord(previous.__syncDeleted)?previous.__syncDeleted:{};
  const localDeleted=isRecord(next.__syncDeleted)?next.__syncDeleted:{};
  const deleted:RecordObject={};
  const arrays=['posts','ideas','paintings','services','offers'];
  for(const key of arrays){
    const ids=new Set([...(Array.isArray(oldDeleted[key])?oldDeleted[key]:[]),...(Array.isArray(localDeleted[key])?localDeleted[key]:[])].filter(isRecordId));
    if(ids.size)deleted[key]=[...ids];
    if(Array.isArray(next[key]))next[key]=(next[key] as RecordObject[]).filter(p=>!ids.has(p.id as string));
  }
  if(Object.keys(deleted).length)next.__syncDeleted=deleted;
  else delete next.__syncDeleted;
  const liveIds=new Set((next.posts as RecordObject[]).map(p=>p.id));
  if(next.monthlyPlans!==undefined){
    const plans=assertUniqueRecords(next.monthlyPlans,'monthlyPlans');
    next.monthlyPlans=plans.map(plan=>{
      if(!Array.isArray(plan.postIds)||!plan.postIds.every(isRecordId))throw new Error('Monthly plan must contain post IDs.');
      return {...plan,postIds:[...new Set(plan.postIds)].filter(id=>liveIds.has(id))};
    });
  }
  if(Array.isArray(next.campaigns))next.campaigns=next.campaigns.map(campaign=>
    isRecord(campaign)&&Array.isArray(campaign.postIds)?{...campaign,postIds:[...new Set(campaign.postIds)].filter(id=>liveIds.has(id))}:campaign);
  // Keep an old convertedToPostId even if the target was deliberately removed:
  // converting the same idea must not resurrect a deleted publication.
  const oldIdeas=new Map((Array.isArray(previous.ideas)?previous.ideas:[]).filter(isRecord).map(p=>[p.id,p]));
  next.ideas=(next.ideas as RecordObject[]).map(idea=>{
    const old=oldIdeas.get(idea.id);
    if(old?.convertedToPostId&&idea.convertedToPostId!==old.convertedToPostId)throw new Error('An existing idea-to-post link cannot be changed.');
    if(idea.convertedToPostId!==undefined&&!isRecordId(idea.convertedToPostId))throw new Error('Invalid idea-to-post link.');
    validateIdeaCore(idea,old);
    return idea;
  });
  validateAccountMedia(next,previous);
  return next;
}
