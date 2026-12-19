import { DEFAULT_SETTINGS, type AppData, type Post } from '../src/types';
import { commitMonthlyPlan } from '../src/utils/planner';
import { isSafeImageUrl } from '../src/utils/mediaPolicy';
import { POST_STATUSES, NEW_POST_STATUSES, isPostStatus, needsSchedule } from '../src/types/postStatus';
import { httpsImageList, isRecordId, validateAccountMedia, validatePostCore, type RecordObject } from '../src/utils/recordPolicy';
import { decodeRaster, MAX_MEDIA_COUNT, RASTER_MIME_TYPES } from '../src/utils/rasterMedia';
import { requestIdentity, replayRequest, rememberRequest, compactIdempotency } from './mcp-idempotency';
import { convertIdeaToPost } from '../src/utils/ideaConversion';
import { isCalendarDate as isDate, isClockTime as isTime } from '../src/utils/date';
import { PLATFORMS, FORMATS, formatsFor, isPlatform, isPlatformFormat } from '../src/types/platforms';
import { authenticateOAuthAccessToken } from './oauth';
import { validateToolInput } from './mcp-schema';

type McpStatement = {
  bind(...values: unknown[]): McpStatement;
  first<T>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
  all<T>(): Promise<{ results: T[] }>;
};

type McpDatabase = { prepare(query: string): McpStatement };
type McpEnv = {
  DB: McpDatabase;
  APP_ORIGIN: string;
  MCP_ALLOWED_ORIGINS?: string;
};

type McpTokenRow = {
  id: string;
  user_id: number;
  label: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

type SnapshotRow = { payload: string; revision: number };

const MCP_PROTOCOL_VERSION = '2025-11-25';
const MAX_MCP_BODY = 1_000_000;
const textEncoder = new TextEncoder();

const readBoundedBody = async (request: Request): Promise<string> => {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > MAX_MCP_BODY) {
      await reader.cancel();
      throw new Error('MCP payload too large.');
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
};

const response = (body: unknown, status = 200, protocolVersion = MCP_PROTOCOL_VERSION): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'MCP-Protocol-Version': protocolVersion },
  });

const rpcError = (id: unknown, code: number, message: string) => ({
  jsonrpc: '2.0', id: id ?? null, error: { code, message },
});

const sha256 = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

const makeSecret = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
};

export async function createMcpToken(db: McpDatabase, userId: number, label: string) {
  const id = crypto.randomUUID();
  const secret = `acp_mcp_${makeSecret()}`;
  const tokenHash = await sha256(secret);
  const createdAt = new Date().toISOString();
  await db.prepare(
    'INSERT INTO mcp_tokens(id, user_id, token_hash, label, created_at) VALUES (?, ?, ?, ?, ?)',
  ).bind(id, userId, tokenHash, label, createdAt).run();
  return { id, label, token: secret, createdAt };
}

export async function listMcpTokens(db: McpDatabase, userId: number) {
  return db.prepare(
    'SELECT id, label, created_at, last_used_at, revoked_at FROM mcp_tokens WHERE user_id = ? ORDER BY created_at DESC',
  ).bind(userId).all<McpTokenRow>();
}

export async function revokeMcpToken(db: McpDatabase, userId: number, id: string) {
  const result = await db.prepare(
    'UPDATE mcp_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
  ).bind(new Date().toISOString(), id, userId).run();
  return (result.meta?.changes ?? 0) > 0;
}

const idempotencyField = { type: 'string', minLength: 8, maxLength: 128, description: 'Stable caller-generated key. The same key and arguments replay without applying a second write; use a new key for a new operation.' } as const;
const postFields = {
  topic: { type: 'string', minLength: 1, maxLength: 300 },
  idea: { type: 'string', maxLength: 10000 },
  caption: { type: 'string', maxLength: 20000 },
  visual_scenario: { type: 'string', maxLength: 10000 },
  date: { type: 'string', description: 'YYYY-MM-DD; omit to create an unscheduled draft' },
  time: { type: 'string', description: 'HH:mm; defaults to 12:00' },
  platform: { type: 'string', enum: PLATFORMS },
  format: { type: 'string', enum: FORMATS },
  status: { type: 'string', enum: NEW_POST_STATUSES },
  hashtags: { type: 'array', items: { type: 'string' }, maxItems: 5 },
  media_urls: { type: 'array', items: { type: 'string', format: 'uri' }, maxItems: 3, description: 'Public HTTPS image URLs' },
  cta: { type: 'string', maxLength: 2000 },
} as const;
const expectedRevisionField = {type:'integer',minimum:1,description:'Optional revision from a read; reject stale changes.'} as const;
const recordIdField = {type:'string',minLength:1,maxLength:256} as const;
const pageFields = {limit:{type:'integer',minimum:1,maximum:100},offset:{type:'integer',minimum:0,maximum:100000}} as const;
const ideaFields = {
  title:{type:'string',minLength:1,maxLength:300},description:{type:'string',maxLength:10000},
  tags:{type:'array',items:{type:'string'},maxItems:30},images:{type:'array',items:{type:'string',format:'uri'},maxItems:3},
  planned_date:{type:'string'},planned_time:{type:'string'},platform:{type:'string',enum:PLATFORMS},
  format:{type:'string',enum:FORMATS},
} as const;
const writeTools = new Set(['create_post', 'create_monthly_plan', 'update_post', 'create_idea', 'upload_image','update_idea','convert_idea_to_post']);

const toolDefinitions = [
  { name: 'upload_image', description: 'Upload a small raster image directly to a post or idea. Accepts base64 PNG, JPEG, WebP or GIF; SVG and files over 180 KiB are rejected. Image bytes are stored in the account snapshot as a data URL.', inputSchema: { type: 'object', required: ['target_type', 'target_id', 'mime_type', 'image_base64'], properties: { target_type: { type: 'string', enum: ['post', 'idea'] }, target_id: recordIdField, mime_type: { type: 'string', enum: RASTER_MIME_TYPES }, image_base64: { type: 'string', minLength: 16, maxLength: 245760 }, idempotency_key:idempotencyField }, additionalProperties: false } },
  { name: 'list_paintings', description: 'List paintings from the connected account portfolio.', inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 100 } }, additionalProperties: false } },
  { name: 'list_services', description: 'List artist services configured in the planner.', inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 100 } }, additionalProperties: false } },
  { name: 'list_campaigns', description: 'List content campaigns; optionally filter by status.', inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['draft', 'active', 'completed'] }, limit: { type: 'integer', minimum: 1, maximum: 100 } }, additionalProperties: false } },
  {
    name: 'get_profile',
    description: 'Return the stable identity of the Art Content Planner account authenticated for this MCP connection.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    outputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', minLength: 1, description: 'Stable opaque account identifier, unchanged across token refresh and reconnection.' },
        email: { type: 'string', description: 'Email address associated with the connected planner account.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    _meta: { 'openai/profile': true },
  },
  {
    name: 'get_planner_overview',
    description: 'Get counts of posts, ideas, paintings, services and campaigns in the connected Art Content Planner account.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_posts',
    description: 'List posts. Optional filters: status, platform, date_from, date_to, limit. Includes scheduled calendar entries.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: POST_STATUSES }, platform: { type: 'string', enum: PLATFORMS },
        date_from: { type: 'string', description: 'Inclusive YYYY-MM-DD' },
        date_to: { type: 'string', description: 'Inclusive YYYY-MM-DD' },
        ...pageFields, query:{type:'string',maxLength:300},
      },
      additionalProperties: false,
    },
  },
  {name:'get_post',description:'Get one canonical publication by its stable ID, including caption, images, schedule, status and snapshot revision.',inputSchema:{type:'object',required:['post_id'],properties:{post_id:recordIdField},additionalProperties:false}},
  {name:'list_monthly_plans',description:'Read monthly plans and their canonical post IDs. Filter by month; use offset and limit to paginate.',inputSchema:{type:'object',properties:{month:{type:'string'},...pageFields},additionalProperties:false}},
  {
    name: 'create_post',
    description: 'Create a post draft or scheduled calendar entry. Identical requests without a key are deduplicated; specify a new key to intentionally create another post.',
    inputSchema: {
      type: 'object',
      required: ['topic'],
      properties: { ...postFields, idempotency_key: idempotencyField },
      additionalProperties: false,
    },
  },
  {
    name: 'create_monthly_plan',
    description: 'After user approval, save up to 100 dated posts as a single monthly plan. Occupied date/time slots are skipped, never overwritten. Returns canonical post IDs; retry with the same idempotency key.',
    inputSchema: { type: 'object', required: ['month', 'posts', 'idempotency_key'], additionalProperties: false,
      properties: {
        month: { type: 'string', description: 'YYYY-MM' },
        idempotency_key: idempotencyField,
        posts: { type: 'array', minItems: 1, maxItems: 100, items: {
          type: 'object', required: ['topic', 'date', 'time'], properties: postFields, additionalProperties: false,
        } },
      },
    },
  },
  {
    name: 'update_post',
    description: 'Update an existing post by ID. Only supplied fields are changed.',
    inputSchema: {
      type: 'object',
      required: ['post_id', 'updates'],
      properties: {
        post_id: recordIdField, idempotency_key:idempotencyField, expected_revision:expectedRevisionField,
        updates: {
          type: 'object',
          properties: {
            topic: { type: 'string', maxLength: 300 }, idea: { type: 'string', maxLength: 10000 },
            caption: { type: 'string', maxLength: 20000 }, visual_scenario: { type: 'string', maxLength: 10000 },
            date: { type: 'string', description: 'YYYY-MM-DD; empty string clears the date for a draft' }, time: { type: 'string' },
            status: { type: 'string', enum: POST_STATUSES },
            platform: { type: 'string', enum: PLATFORMS },
            format: { type: 'string', enum: FORMATS }, cta: { type: 'string', maxLength: 2000 },
            hashtags: { type: 'array', items: { type: 'string' }, maxItems: 5 },
            media_urls: { type: 'array', items: { type: 'string', format: 'uri' }, maxItems: 3 },
          },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
  },
  {name:'list_ideas',description:'List ideas by search text, platform or conversion state; paginate with offset and limit.',
    inputSchema:{type:'object',properties:{...pageFields,query:{type:'string',maxLength:300},platform:{type:'string',enum:PLATFORMS},converted:{type:'boolean'}},additionalProperties:false}},
  {name:'get_idea',description:'Read one idea by stable ID and current revision.',inputSchema:{type:'object',required:['idea_id'],properties:{idea_id:recordIdField},additionalProperties:false}},
  {name:'create_idea',description:'Save a new idea. Identical requests without a key are deduplicated; specify a new key for an intentionally separate idea.',
    inputSchema:{type:'object',required:['title'],properties:{...ideaFields,idempotency_key:idempotencyField},additionalProperties:false}},
  {name:'update_idea',description:'Update an existing idea by ID. Only supplied fields change; never creates a second record.',
    inputSchema:{type:'object',required:['idea_id','updates'],properties:{idea_id:recordIdField,idempotency_key:idempotencyField,expected_revision:expectedRevisionField,updates:{type:'object',properties:ideaFields,additionalProperties:false}},additionalProperties:false}},
  {name:'convert_idea_to_post',description:'Convert an idea to one linked canonical publication, or open/schedule its existing publication. Repeated calls cannot create another post.',
    inputSchema:{type:'object',required:['idea_id','intent'],properties:{idea_id:recordIdField,intent:{type:'string',enum:['draft','scheduled']},date:{type:'string'},time:{type:'string'},idempotency_key:idempotencyField,expected_revision:expectedRevisionField},additionalProperties:false}},

] as const;

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const readLimit = (value: unknown): number => {
  if (value === undefined) return 50;
  if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 100) throw new Error('limit must be an integer from 1 to 100.');
  return Number(value);
};

const checkExpectedRevision=(args:RecordObject,revision:number)=>{
  if(args.expected_revision!==undefined&&(!Number.isSafeInteger(args.expected_revision)||Number(args.expected_revision)<1||args.expected_revision!==revision))
    throw new Error('REVISION_CONFLICT: refresh the record before editing.');
};
const page=(args:RecordObject,rows:RecordObject[])=>{
  const limit=readLimit(args.limit),offset=args.offset??0;
  if(!Number.isSafeInteger(offset)||Number(offset)<0||Number(offset)>100000)throw new Error('offset must be an integer from 0 to 100000.');
  return rows.slice(Number(offset),Number(offset)+limit);
};
const matchesQuery=(args:RecordObject,fields:unknown[])=>{
  if(args.query===undefined)return true;
  if(typeof args.query!=='string'||args.query.length>300)throw new Error('query must be text up to 300 characters.');
  const query=args.query.trim().toLocaleLowerCase();
  return fields.some(value=>typeof value==='string'&&value.toLocaleLowerCase().includes(query));
};
const applyIdeaFields=(idea:RecordObject,fields:RecordObject,editing:boolean)=>{
  const map:Record<string,string>={title:'title',description:'description',tags:'tags',images:'images',planned_date:'plannedDate',planned_time:'plannedTime',platform:'platform',format:'format'};
  for(const [key,value] of Object.entries(fields)){
    if(!editing&&key==='idempotency_key')continue;
    if(!Object.hasOwn(map,key))throw new Error('Unsupported idea field: '+key);
    if(key==='title'&&(typeof value!=='string'||!value.trim()||value.length>300))throw new Error('Invalid title.');
    if(key==='description'&&(typeof value!=='string'||value.length>10000))throw new Error('Invalid description.');
    if(key==='tags'&&(!Array.isArray(value)||value.length>30||value.some(tag=>typeof tag!=='string'||tag.length>100)))throw new Error('Invalid tags.');
    if(key==='images'&&(!Array.isArray(value)||value.length>MAX_MEDIA_COUNT||new Set(value).size!==value.length||!value.every(v=>isSafeImageUrl(v)||(Array.isArray(idea.images)&&idea.images.includes(v)))))throw new Error('Use up to three unique HTTPS links or existing uploaded images.');
    if(key==='planned_date'&&value!==''&&!isDate(value))throw new Error('Invalid planned date.');
    if(key==='planned_time'&&value!==''&&!isTime(value))throw new Error('Invalid planned time.');
    if(key==='platform'&&!isPlatform(value))throw new Error('Unsupported platform.');
    if(key==='format'&&!FORMATS.includes(value as typeof FORMATS[number]))throw new Error('Unsupported format.');
    idea[map[key]]=key==='title'?String(value).trim():value;
  }
  if(!idea.title)throw new Error('title is required.');
  if(!editing||fields.platform!==undefined||fields.format!==undefined){
    const platform=isPlatform(idea.platform)?idea.platform:'Instagram';
    if(fields.format===undefined&&!isPlatformFormat(platform,idea.format))idea.format=formatsFor(platform)[0];
    if(!isPlatformFormat(platform,idea.format))throw new Error('Unsupported format for platform.');
    idea.platform=platform;
  }
};

const toolResult = (value: unknown) => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
  structuredContent: isObject(value) ? value : { result: value },
});

const readSnapshot = async (db: McpDatabase, userId: number) => {
  const row = await db.prepare('SELECT payload, revision FROM user_data WHERE user_id = ?')
    .bind(userId).first<SnapshotRow>();
  if (!row) throw new Error('Planner data is not initialized for this account.');
  const data = JSON.parse(row.payload) as Record<string, unknown>;
  if (!Array.isArray(data.posts) || !Array.isArray(data.ideas)) throw new Error('Planner snapshot has an unsupported format.');
  return { row, data };
};

const saveSnapshot = async (db: McpDatabase, userId: number, row: SnapshotRow, data: Record<string, unknown>) => {
  const updatedAt = new Date().toISOString();
  data.lastUpdated = updatedAt;
  validateAccountMedia(data,JSON.parse(row.payload));
  if(Object.hasOwn(data,'mcpIdempotency'))data.mcpIdempotency=compactIdempotency(data.mcpIdempotency);
  const payload = JSON.stringify(data);
  if (payload.length > 5_000_000) throw new Error('Planner data exceeds the allowed size.');
  const result = await db.prepare(
    'UPDATE user_data SET payload = ?, revision = ?, updated_at = ? WHERE user_id = ? AND revision = ?',
  ).bind(payload, row.revision + 1, updatedAt, userId, row.revision).run();
  if ((result.meta?.changes ?? 0) !== 1) throw new Error('REVISION_CONFLICT: Planner data changed on another device. Retry after refreshing.');
  return { revision: row.revision + 1, updatedAt };
};

const buildPost = (args: Record<string, unknown>): Post => {
  const topic = typeof args.topic === 'string' ? args.topic.trim() : '';
  if (!topic || topic.length > 300) throw new Error('topic is required and must be at most 300 characters.');
  if (args.date !== undefined && args.date!=='' && !isDate(args.date)) throw new Error('date must use a real calendar date in YYYY-MM-DD format.');
  if (args.time !== undefined && !isTime(args.time)) throw new Error('time must use HH:mm.');
  if (args.platform !== undefined && !isPlatform(args.platform)) throw new Error('Unsupported platform.');
  for (const [key, max] of [['idea', 10000], ['caption', 20000], ['visual_scenario', 10000], ['cta', 2000]] as const) if (args[key] !== undefined && (typeof args[key] !== 'string' || args[key].length > max)) throw new Error(`${key} must be text within the allowed length.`);
  const platform = isPlatform(args.platform) ? args.platform : 'Instagram';
  const format = args.format ?? formatsFor(platform)[0];
  if (!isPlatformFormat(platform, format)) throw new Error('Unsupported format for platform.');
  if (args.status === 'scheduled' && !args.date) throw new Error('A scheduled post requires a date.');
  if (args.status !== undefined && (typeof args.status !== 'string' || !isPostStatus(args.status) || args.status==='published')) throw new Error('Unsupported post status.');
  if (args.hashtags !== undefined && (!Array.isArray(args.hashtags) || args.hashtags.length > 5 || args.hashtags.some((tag) => typeof tag !== 'string' || tag.length > 100))) throw new Error('hashtags must contain up to five text values.');
  if (args.media_urls !== undefined && !httpsImageList(args.media_urls)) throw new Error('media_urls must contain up to three public HTTPS image URLs.');
  const id = crypto.randomUUID();
  return {
    id, date: isDate(args.date) ? args.date : '', time: isTime(args.time) ? args.time : '12:00',
    platform, format,
    goal: 'engagement', funnelStage: 'trust', mainMetric: 'saves',
    topic, idea: String(args.idea ?? ''), hookVariants: [], visualScenario: String(args.visual_scenario ?? ''),
    textStructure: '', cta: String(args.cta ?? ''), seoKeys: [], lsiKeys: [],
    hashtags: Array.isArray(args.hashtags) ? args.hashtags.slice(0, 5) : [],
    mediaUrls: Array.isArray(args.media_urls) ? args.media_urls : [],
    aiResponse: String(args.caption ?? ''), status: (args.status ?? (args.date ? 'scheduled' : 'text-ready')) as Post['status'],
  };
};

const runTool = async (db: McpDatabase, userId: number, name: string, args: Record<string, unknown>) => {
  if (name === 'upload_image') {
    const targetType=args.target_type;
    if((targetType!=='post'&&targetType!=='idea')||!isRecordId(args.target_id))throw new Error('A valid target_type and target_id are required.');
    const image=decodeRaster(args.mime_type,args.image_base64);
    const {row,data}=await readSnapshot(db,userId);
    const identity=await requestIdentity(name,args);
    const replay=replayRequest(data,identity,row.revision);
    const collection=targetType==='post'?'posts':'ideas';
    const target=(data[collection] as RecordObject[]).find(r=>r.id===args.target_id);
    if(!target)throw new Error('Target not found in this account.');
    const field=targetType==='post'?'mediaUrls':'images';
    const current=Array.isArray(target[field])?target[field] as string[]:[];
    const duplicate=current.includes(image.url);
    if(replay)return {...replay,uploaded:false,duplicate,removed:!duplicate};
    if(!duplicate&&current.length>=MAX_MEDIA_COUNT)throw new Error('A record can contain at most three images.');
    const result={uploaded:!duplicate,duplicate,target_type:targetType,target_id:args.target_id,mime_type:args.mime_type,size_bytes:image.bytes};
    if(duplicate&&!identity)return {...result,revision:row.revision};
    if(!duplicate)target[field]=[...current,image.url];
    rememberRequest(data,identity,result);
    return {...result,...await saveSnapshot(db,userId,row,data)};
  }
  if (name === 'get_profile') {
    const user = await db.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first<{ email: string }>();
    return {
      id: `acp_profile_${await sha256(String(userId))}`,
      ...(user?.email ? { email: user.email } : {}),
    };
  }

  if (name === 'get_planner_overview') {
    const { data } = await readSnapshot(db, userId);
    const count = (key: string) => Array.isArray(data[key]) ? (data[key] as unknown[]).length : 0;
    return {
      posts: count('posts'), ideas: count('ideas'), paintings: count('paintings'),
      services: count('services'), offers: count('offers'), campaigns: count('campaigns'),
      lastUpdated: data.lastUpdated ?? null,
    };
  }

  if (name === 'list_posts') {
    if (args.date_from !== undefined && !isDate(args.date_from)) throw new Error('date_from must use YYYY-MM-DD.');
    if (args.date_to !== undefined && !isDate(args.date_to)) throw new Error('date_to must use YYYY-MM-DD.');
    if (args.platform !== undefined && !isPlatform(args.platform)) throw new Error('Unsupported platform.');
    if(args.status!==undefined&&!isPostStatus(args.status))throw new Error('Unsupported status.');
    if(args.date_from&&args.date_to&&String(args.date_from)>String(args.date_to))throw new Error('Invalid date range.');
    if(args.query!==undefined)matchesQuery(args,[]);
    const { data } = await readSnapshot(db, userId);
    const posts = (data.posts as Record<string, unknown>[])
      .filter(post=>matchesQuery(args,[post.topic,post.idea,post.aiResponse]))
      .filter((post) => !args.status || post.status === args.status)
      .filter((post) => !args.platform || post.platform === args.platform)
      .filter((post) => !args.date_from || (isDate(post.date) && post.date >= String(args.date_from)))
      .filter((post) => !args.date_to || (isDate(post.date) && post.date <= String(args.date_to)))
      .sort((a, b) => `${a.date ?? ''} ${a.time ?? ''}`.localeCompare(`${b.date ?? ''} ${b.time ?? ''}`)||String(a.id).localeCompare(String(b.id)));
    return page(args,posts);
  }

  if (name === 'list_paintings' || name === 'list_services' || name === 'list_campaigns') {
    const limit = readLimit(args.limit);
    const { data } = await readSnapshot(db, userId);
    const key = name === 'list_paintings' ? 'paintings' : name === 'list_services' ? 'services' : 'campaigns';
    const rows = Array.isArray(data[key]) ? data[key] as Record<string, unknown>[] : [];
    return (name === 'list_campaigns' && args.status ? rows.filter((item) => item.status === args.status) : rows).slice(0, limit);
  }

  if(name==='get_post'||name==='get_idea'){
    const post=name==='get_post',id=args[post?'post_id':'idea_id'];
    if(!isRecordId(id))throw new Error('A valid ID is required.');
    const {row,data}=await readSnapshot(db,userId);
    const item=(data[post?'posts':'ideas'] as RecordObject[]).find(record=>record.id===id);
    if(!item)throw new Error('Record not found in this account.');
    return {[post?'post':'idea']:item,revision:row.revision};
  }
  if(name==='list_monthly_plans'){
    if(args.month!==undefined&&(typeof args.month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(args.month)))throw new Error('month must use YYYY-MM.');
    const {data}=await readSnapshot(db,userId);
    const plans=(Array.isArray(data.monthlyPlans)?data.monthlyPlans as RecordObject[]:[]).filter(p=>args.month===undefined||p.month===args.month)
      .sort((a,b)=>String(a.month).localeCompare(String(b.month))||String(a.id).localeCompare(String(b.id)));
    return page(args,plans);
  }
  if(name==='list_ideas'){
    if(args.platform!==undefined&&!isPlatform(args.platform))throw new Error('Unsupported platform.');
    if(args.converted!==undefined&&typeof args.converted!=='boolean')throw new Error('converted must be boolean.');
    if(args.query!==undefined)matchesQuery(args,[]);
    const {data}=await readSnapshot(db,userId);
    return page(args,(data.ideas as RecordObject[]).filter(i=>matchesQuery(args,[i.title,i.description,...(Array.isArray(i.tags)?i.tags:[])]))
      .filter(i=>args.platform===undefined||i.platform===args.platform)
      .filter(i=>args.converted===undefined||Boolean(i.convertedToPostId)===args.converted));
  }

  if (name === 'create_post') {
    const post = buildPost(args);
    const { row, data } = await readSnapshot(db, userId);
    const identity=await requestIdentity(name,args,true);
    const previous=replayRequest(data,identity,row.revision);
    if(previous)return previous;
    (data.posts as unknown[]).push(post);
    const result = { post };
    rememberRequest(data,identity,result);
    const saved = await saveSnapshot(db, userId, row, data);
    return { ...result, ...saved };
  }

  if (name === 'create_monthly_plan') {
    const month = args.month;
    const identity = await requestIdentity(name,args);
    if (!identity || typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('A valid YYYY-MM month and idempotency_key are required.');
    if (!Array.isArray(args.posts) || args.posts.length < 1 || args.posts.length > 100) throw new Error('posts must contain one to 100 entries.');
    const preview = args.posts.map((entry: unknown) => {
      if (!isObject(entry) || !isDate(entry.date) || !entry.date.startsWith(month + '-') || !isTime(entry.time)) throw new Error('Each post requires a valid date in the selected month and time.');
      if (Object.keys(entry).some(field => !Object.hasOwn(postFields, field))) throw new Error('Unsupported post field.');
      if (entry.media_urls !== undefined && (!Array.isArray(entry.media_urls) || !entry.media_urls.every(isSafeImageUrl))) throw new Error('Use public HTTPS image URLs (upload raster files separately).');
      return buildPost(entry);
    });
    const { row, data } = await readSnapshot(db, userId);
    const previous = replayRequest(data,identity,row.revision);
    if(previous)return previous;
    const snapshot = { ...data, monthlyPlans: Array.isArray(data.monthlyPlans) ? data.monthlyPlans : [] } as unknown as AppData;
    const plan = { id: crypto.randomUUID(), month, createdAt: new Date().toISOString(),
      settings: snapshot.settings?.generator ?? DEFAULT_SETTINGS.generator, postIds: [] };
    const next = commitMonthlyPlan(snapshot, plan, preview);
    const savedPlan = next.monthlyPlans.find(p => p.id === plan.id);
    const postIds = savedPlan?.postIds ?? [];
    const result = { month, plan_id: savedPlan?.id ?? null, post_ids: postIds, created: postIds.length, skipped: preview.length - postIds.length };
    Object.assign(data, { posts: next.posts, monthlyPlans: next.monthlyPlans });
    rememberRequest(data,identity,result);
    return { ...result, ...await saveSnapshot(db, userId, row, data) };
  }

  if (name === 'update_post') {
    const postId = isRecordId(args.post_id) ? args.post_id : '';
    if (!postId || !isObject(args.updates) || Object.keys(args.updates).length === 0) throw new Error('post_id and a non-empty updates object are required.');
    const updates = args.updates;
    const { row, data } = await readSnapshot(db, userId);
    const identity=await requestIdentity(name,args);
    const replay=replayRequest(data,identity,row.revision);if(replay)return replay;
    checkExpectedRevision(args,row.revision);
    const posts = data.posts as Record<string, unknown>[];
    const post = posts.find((item) => item.id === postId);
    if (!post) throw new Error('Post not found.');
    const original={...post};
    const fieldMap: Record<string, string> = {
      topic: 'topic', idea: 'idea', caption: 'aiResponse', visual_scenario: 'visualScenario',
      date: 'date', time: 'time', status: 'status', platform: 'platform',
      format: 'format', cta: 'cta', hashtags: 'hashtags', media_urls: 'mediaUrls',
    };
    for (const [key, value] of Object.entries(updates)) {
      const field = fieldMap[key];
      if (!Object.hasOwn(fieldMap,key)) throw new Error(`Unsupported update field: ${key}`);
      if (key === 'date' && value !== '' && !isDate(value)) throw new Error('date must use a real calendar date in YYYY-MM-DD format.');
      if (key === 'time' && !isTime(value)) throw new Error('time must use HH:mm.');
      if (key === 'topic' && (typeof value !== 'string' || !value.trim() || value.length > 300)) throw new Error('topic must be a non-empty string of at most 300 characters.');
      if (['idea', 'caption', 'visual_scenario', 'cta'].includes(key) && (typeof value !== 'string' || value.length > (key==='caption'?20000:key==='cta'?2000:10000))) throw new Error(`${key} must be text within the allowed length.`);
      if (key === 'hashtags' && (!Array.isArray(value) || value.length > 5 || value.some((tag) => typeof tag !== 'string' || tag.length > 100))) throw new Error('hashtags must contain up to five text values.');
      if (key === 'media_urls' && (!Array.isArray(value)||value.length>MAX_MEDIA_COUNT||new Set(value).size!==value.length||!value.every(v=>isSafeImageUrl(v)||(Array.isArray(post.mediaUrls)&&post.mediaUrls.includes(v))))) throw new Error('media_urls must contain up to three public HTTPS image URLs.');
      if (key === 'status' && !isPostStatus(value)) throw new Error('Unsupported post status.');
      if (key === 'platform' && !isPlatform(value)) throw new Error('Unsupported platform.');
      if (key === 'format' && !FORMATS.includes(value as typeof FORMATS[number])) throw new Error('Unsupported post format.');
      post[field] = value;
    }
    if (updates.platform !== undefined || updates.format !== undefined) {
      if (!isPlatform(post.platform)) throw new Error('Unsupported platform.');
      if (updates.format === undefined && !isPlatformFormat(post.platform, post.format)) post.format = formatsFor(post.platform)[0];
      if (!isPlatformFormat(post.platform, post.format)) throw new Error('Unsupported format for platform.');
    }
    if (updates.status === undefined && updates.date !== undefined) {
      if (updates.date === '' && post.status === 'scheduled') post.status = 'text-ready';
      // Date/time and preparation status are independent. Explicit status schedules a draft.
    }
    if ((updates.status!==undefined||updates.date!==undefined||updates.time!==undefined)&&needsSchedule(post.status) && (!isDate(post.date) || !isTime(post.time))) {
      throw new Error('Scheduled and published posts require a valid date and time.');
    }
    validatePostCore(post,original);
    if(JSON.stringify(post)===JSON.stringify(original)&&!identity)return {post,revision:row.revision};
    rememberRequest(data,identity,{post});
    const saved = await saveSnapshot(db, userId, row, data);
    return { post, ...saved };
  }

  if (name==='create_idea'||name==='update_idea'){
    const {row,data}=await readSnapshot(db,userId);
    const identity=await requestIdentity(name,args,name==='create_idea');
    const replay=replayRequest(data,identity,row.revision);if(replay)return replay;
    checkExpectedRevision(args,row.revision);
    const ideas=data.ideas as RecordObject[];
    const editing=name==='update_idea';
    const idea=editing?ideas.find(item=>item.id===args.idea_id):{id:crypto.randomUUID(),createdAt:new Date().toISOString(),title:'',description:'',tags:[]};
    if(!idea)throw new Error('Idea not found.');
    const fields=editing?args.updates:args;
    if(!isObject(fields)||!Object.keys(fields).length)throw new Error('Idea fields are required.');
    const original={...idea};
    applyIdeaFields(idea,fields,editing);
    if(!editing)ideas.unshift(idea);
    if(editing&&JSON.stringify(idea)===JSON.stringify(original)&&!identity)return {idea,revision:row.revision};
    rememberRequest(data,identity,{idea});
    return {idea,...await saveSnapshot(db,userId,row,data)};
  }
  if(name==='convert_idea_to_post'){
    if(!isRecordId(args.idea_id)||(args.intent!=='draft'&&args.intent!=='scheduled')||
      (args.date!==undefined&&!isDate(args.date))||(args.time!==undefined&&!isTime(args.time)))throw new Error('Invalid idea conversion arguments.');
    const {row,data}=await readSnapshot(db,userId);
    const identity=await requestIdentity(name,args);
    const replay=replayRequest(data,identity,row.revision);if(replay)return replay;
    checkExpectedRevision(args,row.revision);
    const converted=convertIdeaToPost(data as unknown as AppData,args.idea_id,args.intent,args.date as string|undefined,args.time as string|undefined);
    const result={post:converted.post,created:converted.created};
    if(converted.data===(data as unknown as AppData)&&!identity)return {...result,revision:row.revision};
    Object.assign(data,converted.data);
    rememberRequest(data,identity,result);
    return {...result,...await saveSnapshot(db,userId,row,data)};
  }

  throw new Error(`Unknown tool: ${name}`);
};

export async function handleMcpRequest(request: Request, env: McpEnv): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST', 'Cache-Control': 'no-store' } });
  }
  if (!/^application\/json(?:\s*;|\s*$)/i.test(request.headers.get('Content-Type') ?? '')) {
    return response({ error: 'Content-Type must be application/json' }, 415);
  }

  const origin = request.headers.get('Origin');
  if (origin) {
    const allowed = new Set([env.APP_ORIGIN, ...(env.MCP_ALLOWED_ORIGINS ?? '').split(',').map((item) => item.trim()).filter(Boolean)]);
    if (!allowed.has(origin)) return response({ error: 'Origin not allowed' }, 403);
  }

  const authorization = request.headers.get('Authorization') ?? '';
  const token = /^Bearer\s+/i.test(authorization) ? authorization.replace(/^Bearer\s+/i, '').trim() : '';
  const resource = new URL(request.url).origin + '/mcp';
  const oauthIdentity = token.startsWith('acp_at_') ? await authenticateOAuthAccessToken(env.DB, token, resource) : null;
  let userId: number;
  let oauthScopes: string[] | null = null;
  if (oauthIdentity) {
    userId = oauthIdentity.userId;
    oauthScopes = oauthIdentity.scopes;
    const tokenHash = await sha256(token);
    const now = new Date();
    const nowIso = now.toISOString();
    const windowStart = new Date(now.getTime() - 60_000).toISOString();
    const rateUpdate = await env.DB.prepare(`
      UPDATE oauth_access_tokens
      SET rate_window_count = CASE WHEN rate_window_started_at IS NULL OR rate_window_started_at <= ? THEN 1 ELSE rate_window_count + 1 END,
          rate_window_started_at = CASE WHEN rate_window_started_at IS NULL OR rate_window_started_at <= ? THEN ? ELSE rate_window_started_at END
      WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?
        AND (rate_window_started_at IS NULL OR rate_window_started_at <= ? OR rate_window_count < 60)
    `).bind(windowStart, windowStart, nowIso, tokenHash, now.getTime(), windowStart).run();
    if ((rateUpdate.meta?.changes ?? 0) !== 1) return response({ error: 'Rate limit exceeded. Retry in one minute.' }, 429);
  } else {
    const resourceMetadata = new URL(request.url).origin + '/.well-known/oauth-protected-resource/mcp';
    const unauthorized = () => new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'WWW-Authenticate': `Bearer resource_metadata="${resourceMetadata}"` },
    });
    if (token.length !== 51 || !token.startsWith('acp_mcp_')) return unauthorized();
    const tokenHash = await sha256(token);
    const credential = await env.DB.prepare(
      'SELECT id, user_id FROM mcp_tokens WHERE token_hash = ? AND revoked_at IS NULL',
    ).bind(tokenHash).first<{ id: string; user_id: number }>();
    if (!credential) return unauthorized();
    userId = credential.user_id;
    const now = new Date();
    const nowIso = now.toISOString();
    const windowStart = new Date(now.getTime() - 60_000).toISOString();
    const rateUpdate = await env.DB.prepare(`
      UPDATE mcp_tokens
      SET last_used_at = ?,
          rate_window_count = CASE WHEN rate_window_started_at IS NULL OR rate_window_started_at <= ? THEN 1 ELSE rate_window_count + 1 END,
          rate_window_started_at = CASE WHEN rate_window_started_at IS NULL OR rate_window_started_at <= ? THEN ? ELSE rate_window_started_at END
      WHERE id = ? AND revoked_at IS NULL
        AND (rate_window_started_at IS NULL OR rate_window_started_at <= ? OR rate_window_count < 60)
    `).bind(nowIso, windowStart, windowStart, nowIso, credential.id, windowStart).run();
    if ((rateUpdate.meta?.changes ?? 0) !== 1) return response({ error: 'Rate limit exceeded. Retry in one minute.' }, 429);
  }

  const accept = (request.headers.get('Accept') ?? '').toLowerCase();
  const acceptedTypes = accept.split(',').map((item) => item.split(';')[0].trim());
  if (!acceptedTypes.includes('application/json') || !acceptedTypes.includes('text/event-stream')) {
    return response({ error: 'Accept must include both application/json and text/event-stream' }, 406);
  }
  const contentLength = Number(request.headers.get('Content-Length') ?? 0);
  if (contentLength > MAX_MCP_BODY) return response({ error: 'Payload too large' }, 413);
  let raw: string;
  try { raw = await readBoundedBody(request); }
  catch (error) {
    if (error instanceof Error && error.message === 'MCP payload too large.') return response({ error: 'Payload too large' }, 413);
    return response(rpcError(null, -32700, 'Parse error'), 400);
  }
  let message: unknown;
  try { message = JSON.parse(raw); } catch { return response(rpcError(null, -32700, 'Parse error'), 400); }
  if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return response(rpcError(isObject(message) ? message.id : null, -32600, 'Invalid Request'), 400);
  }

  const id = message.id;
  const hasId = Object.prototype.hasOwnProperty.call(message, 'id');
  const supportedVersions = ['2025-11-25', '2025-06-18', '2025-03-26'];
  if (message.method !== 'initialize') {
    const requestVersion = request.headers.get('MCP-Protocol-Version');
    if (!requestVersion || !supportedVersions.includes(requestVersion)) {
      return response({ error: 'Missing or unsupported MCP-Protocol-Version header' }, 400);
    }
  }
  if (!hasId) {
    if (message.method === 'notifications/initialized' || message.method === 'notifications/cancelled') {
      return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
    }
    return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  }

  try {
    if (message.method === 'initialize') {
      const params = isObject(message.params) ? message.params : {};
      const requestedVersion = params.protocolVersion;
      const supported = supportedVersions;
      const negotiatedVersion = supported.includes(String(requestedVersion)) ? String(requestedVersion) : MCP_PROTOCOL_VERSION;
      return response({
        jsonrpc: '2.0', id,
        result: {
          protocolVersion: negotiatedVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'art-content-planner', title: 'Art Content Planner', version: '1.1.0' },
          instructions: 'Manage the authenticated user’s Art Content Planner content. Writes update the existing account snapshot. Use get_post/get_idea before editing existing records. Provide a stable idempotency key for writes and expected_revision for edits; get fresh data before changing fields.',
        },
      }, 200, negotiatedVersion);
    }
    if (message.method === 'ping') return response({ jsonrpc: '2.0', id, result: {} });
    if (message.method === 'tools/list') {
      return response({ jsonrpc: '2.0', id, result: { tools: toolDefinitions.map((tool) => ({ ...tool, annotations:{readOnlyHint:!writeTools.has(tool.name),destructiveHint:['update_post','update_idea'].includes(tool.name),idempotentHint:!['update_post','update_idea','convert_idea_to_post'].includes(tool.name),openWorldHint:false}, _meta: { ...(('_meta' in tool && tool._meta) ? tool._meta : {}), securitySchemes: [{ type: 'oauth2', scopes: [writeTools.has(tool.name) ? 'planner:write' : 'planner:read'] }] } })) } });
    }
    if (message.method === 'tools/call') {
      const params = isObject(message.params) ? message.params : {};
      const name = String(params.name ?? '');
      const args = params.arguments===undefined?{}:params.arguments;
      const definition=toolDefinitions.find(tool=>tool.name===name);
      if (!definition) {
        return response(rpcError(id, -32602, 'Unknown tool.'));
      }
      const requiredScope = writeTools.has(name) ? 'planner:write' : 'planner:read';
      if (oauthScopes && !oauthScopes.includes(requiredScope)) {
        const resourceMetadata = new URL(request.url).origin + '/.well-known/oauth-protected-resource/mcp';
        return response({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `Missing required scope: ${requiredScope}` }], _meta: { 'mcp/www_authenticate': [`Bearer resource_metadata="${resourceMetadata}", error="insufficient_scope", error_description="Reauthorize with ${requiredScope}"`] } } });
      }
      validateToolInput(args,definition.inputSchema);
      if(!isObject(args))throw new Error('Invalid arguments.');
      const result = await runTool(env.DB, userId, name, args);
      return response({ jsonrpc: '2.0', id, result: toolResult(result) });
    }
    return response(rpcError(id, -32601, `Method not found: ${message.method}`));
  } catch (error) {
    const messageText = error instanceof Error ? error.message : 'Tool execution failed.';
    return response({
      jsonrpc: '2.0', id,
      result: { isError: true, content: [{ type: 'text', text: messageText }] },
    });
  }
}
