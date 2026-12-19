import { useState } from 'react';
import { isSafeImageUrl } from '../../utils/mediaPolicy';
import { safePreview } from './PostCard';

const MAX_BYTES=180*1024;
const MAX_TOTAL=512*1024;
const TYPES=['image/png','image/jpeg','image/webp','image/gif'];
const inlineBytes=(url:string)=>url.startsWith('data:')?Math.ceil((url.split(',')[1]?.length||0)*.75):0;
export default function PostMediaEditor({images,otherImages,onChange}: {images:string[];otherImages:string[];onChange:(images:string[])=>void}) {
  const [url,setUrl]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const addUrl=()=>{
    const value=url.trim();
    if(!isSafeImageUrl(value)){setError('Укажите общедоступный HTTPS-адрес изображения.');return;}
    if(images.includes(value)){setError('Изображение уже прикреплено.');return;}
    if(images.length>=3){setError('Не более трёх изображений.');return;}
    onChange([...images,value]);setUrl('');setError('');
  };
  const addFile=async(file:File|undefined)=>{
    if(!file)return;
    setBusy(true);setError('');
    try {
      if(!TYPES.includes(file.type)||file.size>MAX_BYTES||images.length>=3)throw new Error('Выберите PNG, JPEG, WebP или GIF до 180 КиБ; максимум три изображения.');
      if([...otherImages,...images].reduce((n,s)=>n+inlineBytes(s),0)+file.size>MAX_TOTAL)throw new Error('Исчерпан лимит встроенных изображений аккаунта (512 КиБ). Используйте HTTPS-ссылку.');
      const bitmap=await createImageBitmap(file);bitmap.close(); // reject undecodable files
      const encoded=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('Не удалось прочитать файл'));reader.readAsDataURL(file);});
      if(!images.includes(encoded))onChange([...images,encoded]);
    } catch(e){setError(e instanceof Error?e.message:'Не удалось прикрепить изображение.');}
    finally {setBusy(false);}
  };
  return <div className="form-group">
    <label htmlFor="post-media-url">Изображения ({images.length}/3)</label>
    <div className="planner-image-list">{images.map((image,i)=><div className="planner-image-item" key={i}>
      {safePreview(image)&&<img alt={`Визуал ${i+1}`} src={image} referrerPolicy="no-referrer" />}
      <button type="button" disabled={busy} className="btn btn-small btn-secondary" onClick={()=>onChange(images.filter((_,index)=>index!==i))}>Удалить изображение {i+1}</button>
    </div>)}</div>
    <div className="planner-toolbar"><input id="post-media-url" type="url" value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://example.com/image.jpg" disabled={busy||images.length>=3}/><button type="button" className="btn btn-secondary" onClick={addUrl} disabled={busy||images.length>=3}>Добавить ссылку</button></div>
    <label htmlFor="post-media-file">Загрузить изображение</label><input id="post-media-file" type="file" accept={TYPES.join(',')} disabled={busy||images.length>=3} onChange={e=>{const file=e.target.files?.[0];e.target.value='';void addFile(file);}}/>
    <small>До трёх изображений. Встроенный файл — до 180 КиБ, общая квота 512 КиБ. Более крупные изображения добавляйте ссылкой.</small>
    {error&&<p role="alert">{error}</p>}
  </div>;
}
