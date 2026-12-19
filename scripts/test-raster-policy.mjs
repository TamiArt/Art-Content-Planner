import assert from 'node:assert/strict';
import { build } from 'esbuild';
const bundled=await build({stdin:{contents:`export * from './src/utils/rasterMedia';export * from './src/utils/recordPolicy';`,resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
const m=await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].contents).toString('base64'));
const fixtures={
  "image/png": "iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAFElEQVR4nGNU6LjHwMDAxMDAgKAAHIgBjJbAoP4AAAAASUVORK5CYII=",
  "image/jpeg": "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAADAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwClRRRX2x8Wf//Z",
  "image/gif": "R0lGODdhAgADAIEAACCI3gAAAAAAAAAAACwAAAAAAgADAAAIBgABCBwYEAA7",
  "image/webp": "UklGRjoAAABXRUJQVlA4IC4AAAAQAgCdASoCAAMAAUAmJaACdLoB+AH4AAPIAP7lCv/6s+mhF/ev/+sqvkqP2zAA"
};
for(const [mime,encoded] of Object.entries(fixtures)){
  assert.equal(m.decodeRaster(mime,encoded).bytes,Buffer.from(encoded,'base64').length);
  assert.throws(()=>m.decodeRaster(mime,Buffer.from(encoded,'base64').subarray(0,-1).toString('base64')));
}
const png=Buffer.from(fixtures['image/png'],'base64');
const crc32=bytes=>{let c=0xffffffff;for(const byte of bytes){c^=byte;for(let bit=0;bit<8;bit++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
const chunk=(type,data)=>{const kind=Buffer.from(type);const length=Buffer.alloc(4);length.writeUInt32BE(data.length);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([kind,data])));return Buffer.concat([length,kind,data,crc]);};
const pngWithText=length=>Buffer.concat([png.subarray(0,-12),chunk('tEXt',Buffer.concat([Buffer.from('Comment\0'),Buffer.alloc(length,65)])),png.subarray(-12)]).toString('base64');
const big='data:image/png;base64,'+pngWithText(176*1024);
assert.doesNotThrow(()=>m.validateInlineImage(big));
assert.throws(()=>m.validateInlineImage('data:image/png;base64,'+pngWithText(181*1024)));
const previous={posts:[{id:'a',mediaUrls:[big]},{id:'b',mediaUrls:[big]}],ideas:[]};
assert.throws(()=>m.validateAccountMedia({...previous,ideas:[{id:'c',images:[big]}]},previous),/512 KiB/);
assert.doesNotThrow(()=>m.validateAccountMedia({posts:[{id:'a',mediaUrls:[]}],ideas:[]},previous));
const malformed=Buffer.from(png);malformed[20]^=1;assert.throws(()=>m.decodeRaster('image/png',malformed.toString('base64')));
const badDimensions=Buffer.from(png.subarray(16,29));badDimensions.writeUInt32BE(5000,0);
const oversized=Buffer.concat([png.subarray(0,8),chunk('IHDR',badDimensions),png.subarray(33)]);
assert.throws(()=>m.decodeRaster('image/png',oversized.toString('base64')));
assert.throws(()=>m.decodeRaster('image/svg+xml',fixtures['image/png']));
assert.throws(()=>m.validateMediaChange(['https://127.0.0.1/image.png'],[]));
assert.throws(()=>m.validateMediaChange(['https://cdn.example/image.png','https://cdn.example/image.png'],[]));
assert.doesNotThrow(()=>m.validateMediaChange(['data:image/png;base64,legacy'],['data:image/png;base64,legacy']));
console.log('Shared raster validation: four real formats, truncation/CRC, dimensions, oversized image, quota, unsafe references and legacy preservation PASS');
