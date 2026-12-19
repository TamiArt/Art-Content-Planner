import type { AppData, ContentGoal, FunnelStage, Idea, Post } from '../types';
import { formatsFor, isPlatform, isPlatformFormat } from '../types/platforms';
import { formatDateLocal, isCalendarDate, isClockTime } from './date';
import { validateAccountMedia, type RecordObject } from './recordPolicy';

export type IdeaPostIntent = 'draft'|'scheduled';
const funnelByGoal:Record<ContentGoal,FunnelStage>={reach:'attraction',engagement:'retention',trust:'trust',lead:'conversion',sale:'conversion'};
const metricByGoal:Record<ContentGoal,string>={reach:'views',engagement:'engagementRate',trust:'saves',lead:'leadConversionRate',sale:'sales'};
export const ideaPostId=(idea:Idea)=>idea.convertedToPostId||'idea-post:'+idea.id;

export function convertIdeaToPost(data:AppData,ideaId:string,intent:IdeaPostIntent,date?:string,time?:string){
  const idea=data.ideas.find(item=>item.id===ideaId);
  if(!idea)throw new Error('Идея не найдена.');
  const id=ideaPostId(idea);
  const existing=data.posts.find(post=>post.id===id);
  if(!existing&&idea.convertedToPostId)throw new Error('Связанный пост удалён. Создайте новую идею, чтобы подготовить новую публикацию.');
  const goal=idea.goal||'reach';
  const platform=isPlatform(idea.platform)?idea.platform:'Instagram';
  const tags=idea.tags.slice(0,5);
  const scheduledDate=date||(existing?.date||idea.plannedDate||'');
  const scheduledTime=time??existing?.time??idea.plannedTime??'09:00';
  const finalDate=intent==='scheduled'&&!scheduledDate?formatDateLocal(new Date()):scheduledDate;
  if((finalDate&&!isCalendarDate(finalDate))||!isClockTime(scheduledTime))throw new Error('Укажите корректную дату и время.');
  let post:Post=existing??{
    id,date:finalDate,time:scheduledTime,platform,format:isPlatformFormat(platform,idea.format)?idea.format:formatsFor(platform)[0],
    goal,funnelStage:funnelByGoal[goal],mainMetric:metricByGoal[goal],topic:idea.title,idea:idea.description||idea.title,
    hookVariants:[],visualScenario:'',textStructure:'',cta:'',seoKeys:tags,lsiKeys:[],
    hashtags:tags.map(tag=>tag.startsWith('#')?tag:'#'+tag.replace(/\s+/g,'')),
    status:'idea',notes:`Создано из идеи: ${idea.title}`,mediaUrls:idea.images??[],
  };
  if(intent==='scheduled'){
    if(post.status==='published'&&(post.date!==finalDate||post.time!==scheduledTime))throw new Error('Опубликованный материал нельзя перенести через конвертацию идеи; откройте его редактор.');
    if(post.status!=='published')post={...post,date:finalDate,time:scheduledTime,status:'scheduled'};
  }
  if(existing&&idea.convertedToPostId===id&&JSON.stringify(post)===JSON.stringify(existing))return {data,post,created:false};
  const next={...data,posts:existing?data.posts.map(item=>item.id===id?post:item):[...data.posts,post],
    ideas:data.ideas.map(item=>item.id===ideaId?{...item,convertedToPostId:id}:item)};
  validateAccountMedia(next as unknown as RecordObject,data as unknown as RecordObject);
  return {data:next,post,created:!existing};
}
