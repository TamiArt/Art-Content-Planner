import { useState } from 'react';
import { isSafeImageUrl } from '../../utils/mediaPolicy';
import { RASTER_MIME_TYPES, MAX_IMAGE_BYTES, MAX_INLINE_BYTES, MAX_MEDIA_COUNT, inlineImageBytes, validateInlineImage, validDimensions } from '../../utils/rasterMedia';
import { safePreview } from './PostCard';

export default function PostMediaEditor({images,otherImages,onChange,idPrefix='post',onBusyChange}: {images:string[];otherImages:string[];onChange:(images:string[])=>void;idPrefix?:string;onBusyChange?:(busy:boolean)=>void}) {
  const [url,setUrl]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const addUrl=()=>{
    const value=url.trim();
    if(!isSafeImageUrl(value)){setError('Укажите общедоступный HTTPS-адрес изображения.');return;}
    if(images.includes(value)){setError('Изображение уже прикреплено.');return;}
    if(images.length>=MAX_MEDIA_COUNT){setError('Не более трёх изображений.');return;}
    onChange([...images,value]);setUrl('');setError('');
  };
  const addFile=async(file:File|undefined)=>{
    if(!file)return;
    setBusy(true);onBusyChange?.(true);setError('');
    try {
      if(!RASTER_MIME_TYPES.includes(file.type as typeof RASTER_MIME_TYPES[number])||file.size>MAX_IMAGE_BYTES||images.length>=MAX_MEDIA_COUNT)throw new Error('Выберите PNG, JPEG, WebP или GIF до 180 КиБ; максимум три изображения.');
      const encoded=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('Не удалось прочитать файл'));reader.readAsDataURL(file);});
      validateInlineImage(encoded);
      if(images.includes(encoded)){setError('Изображение уже прикреплено.');return;}
      if([...otherImages,...images].reduce((n,s)=>n+inlineImageBytes(s),0)+file.size>MAX_INLINE_BYTES)throw new Error('Исчерпан лимит встроенных изображений аккаунта (512 КиБ). Используйте HTTPS-ссылку.');
      const bitmap=await createImageBitmap(file);const valid=validDimensions(bitmap.width,bitmap.height);bitmap.close();
      if(!valid)throw new Error('Размер изображения превышает допустимые 4096 px / 8 Мп.');
      onChange([...images,encoded]);
    } catch(e){setError(e instanceof Error?e.message:'Не удалось прикрепить изображение.');}
    finally {setBusy(false);onBusyChange?.(false);}
  };
  return <div className="form-group">
    <label htmlFor={idPrefix+"-media-url"}>Изображения ({images.length}/{MAX_MEDIA_COUNT})</label>
    <div className="planner-image-list">{images.map((image,i)=><div className="planner-image-item" key={i}>
      {safePreview(image)&&<img alt={`Визуал ${i+1}`} src={image} referrerPolicy="no-referrer" />}
      <button type="button" disabled={busy} className="btn btn-small btn-secondary" onClick={()=>onChange(images.filter((_,index)=>index!==i))}>Удалить изображение {i+1}</button>
    </div>)}</div>
    <div className="planner-toolbar"><input id={idPrefix+"-media-url"} type="url" value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://example.com/image.jpg" disabled={busy||images.length>=MAX_MEDIA_COUNT}/><button type="button" className="btn btn-secondary" onClick={addUrl} disabled={busy||images.length>=MAX_MEDIA_COUNT}>Добавить ссылку</button></div>
    <label htmlFor={idPrefix+"-media-file"}>Загрузить изображение</label><input id={idPrefix+"-media-file"} type="file" accept={RASTER_MIME_TYPES.join(',')} disabled={busy||images.length>=MAX_MEDIA_COUNT} onChange={e=>{const file=e.target.files?.[0];e.target.value='';void addFile(file);}}/>
    <small>До трёх изображений. Встроенный файл — до 180 КиБ, общая квота 512 КиБ. До 4096 px по стороне, 8 Мп; анимированные PNG/WebP не поддерживаются. Более крупные изображения добавляйте ссылкой.</small>
    {error&&<p role="alert">{error}</p>}
  </div>;
}
