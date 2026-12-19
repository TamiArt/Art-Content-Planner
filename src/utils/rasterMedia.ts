/** Bounded container validation shared by Worker and browser. No network or raster decoder. */
export const RASTER_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export type RasterMime = (typeof RASTER_MIME_TYPES)[number];
export const MAX_IMAGE_BYTES = 180 * 1024;
export const MAX_INLINE_BYTES = 512 * 1024;
export const MAX_MEDIA_COUNT = 3;
export const MAX_IMAGE_SIDE = 4096;
export const MAX_IMAGE_PIXELS = 8_388_608;
export const MAX_IMAGE_FRAMES = 60;
export const validDimensions = (w: number, h: number) =>
  Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 &&
  w <= MAX_IMAGE_SIDE && h <= MAX_IMAGE_SIDE && w * h <= MAX_IMAGE_PIXELS;

const invalid = (): never => { throw new Error('Invalid, truncated or oversized raster image.'); };
const pngCrcTable = Uint32Array.from({length:256}, (_, n) => {
  for(let bit=0;bit<8;bit++) n=(n&1)?(0xedb88320^(n>>>1)):(n>>>1);
  return n>>>0;
});
const crc32 = (bytes:Uint8Array, start:number,end:number) => {
  let crc=0xffffffff;
  for(let i=start;i<end;i++) crc=(crc>>>8)^pngCrcTable[(crc^bytes[i])&255];
  return (crc^0xffffffff)>>>0;
};

function validateContainer(bytes:Uint8Array,mime:RasterMime) {
  const size=bytes.length;
  const view=new DataView(bytes.buffer,bytes.byteOffset,size);
  const u16=(i:number,little=false)=>view.getUint16(i,little);
  const u32=(i:number,little=false)=>view.getUint32(i,little);
  const text=(i:number,n:number)=>String.fromCharCode(...bytes.subarray(i,i+n));
  const fits=(i:number,n:number)=>i>=0&&n>=0&&i+n<=size;
  const dims=(w:number,h:number)=>{if(!validDimensions(w,h))invalid();};
  if(mime==='image/png'){
    if(size<45||bytes[0]!==137||text(1,3)!=='PNG'||u32(4)!==0x0d0a1a0a)invalid();
    let at=8,seenData=false,ended=false;
    while(fits(at,12)){
      const n=u32(at), kind=text(at+4,4);
      if(!fits(at,12+n)||crc32(bytes,at+4,at+8+n)!==u32(at+8+n))invalid();
      if(at===8){if(kind!=='IHDR'||n!==13)invalid();dims(u32(at+8),u32(at+12));}
      else if(kind==='IHDR')invalid();
      if(kind==='acTL'||kind==='fcTL'||kind==='fdAT')invalid(); // APNG explicitly unsupported
      if(kind==='IDAT'&&n>0)seenData=true;
      at+=12+n;
      if(kind==='IEND'){if(n!==0||at!==size||!seenData)invalid();ended=true;break;}
    }
    if(!ended)invalid();
  }else if(mime==='image/jpeg'){
    if(size<16||u16(0)!==0xffd8)invalid();
    let at=2,seenFrame=false,seenScan=false,ended=false;
    while(at<size){
      if(bytes[at++]!==255)invalid();
      while(at<size&&bytes[at]===255)at++;
      const marker=bytes[at++];
      if(marker===217){ended=true;break;}
      if(marker===0||marker===216||marker===1||(marker>=208&&marker<=215)||!fits(at,2))invalid();
      const n=u16(at);if(n<2||!fits(at,n))invalid();
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)){
        if(n<8)invalid();dims(u16(at+5),u16(at+3));seenFrame=true;
      }
      at+=n;
      if(marker===218){
        if(!seenFrame||n<6)invalid();seenScan=true;
        while(at<size){
          if(bytes[at]!==255){at++;continue;}
          const start=at++;
          while(at<size&&bytes[at]===255)at++;
          if(bytes[at]===0||(bytes[at]>=208&&bytes[at]<=215)){at++;continue;}
          at=start;break;
        }
      }
    }
    if(!ended||at!==size||!seenFrame||!seenScan)invalid();
  }else if(mime==='image/gif'){
    if(size<14||!['GIF87a','GIF89a'].includes(text(0,6)))invalid();
    const w=u16(6,true),h=u16(8,true);dims(w,h);
    let at=13,frames=0,ended=false,pixels=0;
    if(bytes[10]&128)at+=3*(2**((bytes[10]&7)+1));
    const subblocks=()=>{while(at<size){const n=bytes[at++];if(n===0)return;if(!fits(at,n))invalid();at+=n;}invalid();};
    while(at<size){
      const marker=bytes[at++];
      if(marker===0x3b){ended=true;break;}
      if(marker===0x21){if(!fits(at,1))invalid();at++;subblocks();continue;}
      if(marker!==0x2c||!fits(at,9))invalid();
      const x=u16(at,true),y=u16(at+2,true),fw=u16(at+4,true),fh=u16(at+6,true);dims(fw,fh);
      if(x+fw>w||y+fh>h||++frames>MAX_IMAGE_FRAMES||(pixels+=fw*fh)>MAX_IMAGE_PIXELS*4)invalid();
      const packed=bytes[at+8];at+=9;
      if(packed&128)at+=3*(2**((packed&7)+1));
      if(!fits(at,1)||bytes[at]<2||bytes[at]>8)invalid();
      at++;subblocks();
    }
    if(!ended||at!==size||frames===0)invalid();
  }else{
    if(size<20||text(0,4)!=='RIFF'||u32(4,true)+8!==size||text(8,4)!=='WEBP')invalid();
    let at=12,seenImage=false;
    const u24=(i:number)=>bytes[i]+bytes[i+1]*256+bytes[i+2]*65536;
    while(fits(at,8)){
      const kind=text(at,4),n=u32(at+4,true),p=at+8;
      if(!fits(p,n+(n&1)))invalid();
      if(kind==='ANIM'||kind==='ANMF')invalid(); // animated WebP explicitly unsupported
      if(kind==='VP8X'){if(n!==10||(bytes[p]&2))invalid();dims(u24(p+4)+1,u24(p+7)+1);}
      if(kind==='VP8 '){if(n<10||bytes[p]&1||text(p+3,3)!=='\x9d\x01\x2a')invalid();dims(u16(p+6,true)&0x3fff,u16(p+8,true)&0x3fff);seenImage=true;}
      if(kind==='VP8L'){if(n<5||bytes[p]!==0x2f)invalid();const bits=u32(p+1,true);dims((bits&0x3fff)+1,((bits>>>14)&0x3fff)+1);seenImage=true;}
      at=p+n+(n&1);
    }
    if(at!==size||!seenImage)invalid();
  }
}

export function decodeRaster(mime:unknown,encoded:unknown) {
  if(typeof mime!=='string'||!RASTER_MIME_TYPES.includes(mime as RasterMime))throw new Error('Only PNG, JPEG, WebP and GIF are accepted.');
  if(typeof encoded!=='string'||encoded.length<16||encoded.length>MAX_IMAGE_BYTES*4/3||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))throw new Error('Invalid Base64 or image exceeds 180 KiB.');
  const binary=atob(encoded);
  if(binary.length>MAX_IMAGE_BYTES||btoa(binary)!==encoded)throw new Error('Image must use canonical Base64 and fit 180 KiB.');
  try{validateContainer(Uint8Array.from(binary,c=>c.charCodeAt(0)),mime as RasterMime);}
  catch{invalid();}
  return {url:`data:${mime};base64,${encoded}`,bytes:binary.length};
}
export function validateInlineImage(url:string){
  const match=/^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/.exec(url);
  if(!match)throw new Error('Unsupported inline image.');
  return decodeRaster(match[1],match[2]);
}
export const inlineImageBytes=(url:unknown):number=>{
  if(typeof url!=='string'||!url.startsWith('data:'))return 0;
  const encoded=url.slice(url.indexOf(',')+1);
  return Math.max(0,Math.floor(encoded.length*3/4)-(encoded.endsWith('==')?2:encoded.endsWith('=')?1:0));
};
