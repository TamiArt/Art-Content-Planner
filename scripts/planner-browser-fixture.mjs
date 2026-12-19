// Real bundled application and Worker, only synthetic accounts and in-memory SQLite.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
const { default: worker }=await import('../worker/dist/index.js');
const sql=new DatabaseSync(':memory:');
for(const name of ['0001_initial.sql','0002_mcp_tokens.sql','0003_mcp_oauth.sql']) sql.exec(await readFile(new URL('../worker/migrations/'+name,import.meta.url),'utf8'));
const DB={prepare(query){let values=[];return {bind(...args){values=args;return this;},async first(){return sql.prepare(query).get(...values)??null;},async run(){return {meta:{changes:Number(sql.prepare(query).run(...values).changes)}};},async all(){return {results:sql.prepare(query).all(...values)};}};}};
let origin;
const dist=resolve('dist');
const server=createServer(async(req,res)=>{
  try{
    const pathname=new URL(req.url,origin).pathname;
    if(pathname.startsWith('/api/')||pathname==='/mcp'||pathname.startsWith('/oauth/')||pathname.startsWith('/.well-known/')){
      const chunks=[];for await (const chunk of req) chunks.push(chunk);
      const response=await worker.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers,...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})}),{DB,APP_ORIGIN:origin,APP_ENV:'test',AUTH_SECRET:'synthetic-planner-browser-secret'});
      res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;
    }
    const candidate=resolve(dist,'.'+pathname);
    if(candidate!==dist&&!candidate.startsWith(dist+sep)){res.writeHead(404);res.end();return;}
    const file=extname(candidate)?candidate:resolve(dist,'index.html');
    const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
    try{const bytes=await readFile(file);res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream'});res.end(bytes);}catch{res.writeHead(404);res.end();}
  }catch(error){console.error('Synthetic fixture error:',error.message);res.writeHead(500);res.end();}
});
server.listen(0,'127.0.0.1',()=>{origin='http://127.0.0.1:'+server.address().port;console.log(JSON.stringify({origin}));});
const stop=()=>{server.close();sql.close();process.exit(0);};
process.once('SIGTERM',stop);process.once('SIGINT',stop);
