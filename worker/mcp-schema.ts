/** Strict runtime validation for the small JSON-schema subset used by our tools. */
type Schema = {
  type?: string;
  enum?: readonly unknown[];
  minLength?: number; maxLength?: number;
  minimum?: number; maximum?: number;
  minItems?: number; maxItems?: number;
  items?: Schema;
  properties?: Record<string,Schema>;
  required?: readonly string[];
  additionalProperties?: boolean;
};
export function validateToolInput(value:unknown,schema:Schema,path='arguments'):void{
  const fail=()=>{throw new Error(`Invalid ${path}: does not match the tool schema.`);};
  if(schema.enum&&!schema.enum.includes(value))fail();
  if(schema.type==='string'){
    if(typeof value!=='string')return fail();
    if(value.length<(schema.minLength??0)||value.length>(schema.maxLength??Infinity))fail();
  }else if(schema.type==='integer'){
    if(typeof value!=='number'||!Number.isSafeInteger(value)||value<(schema.minimum??-Infinity)||value>(schema.maximum??Infinity))fail();
  }else if(schema.type==='boolean'){
    if(typeof value!=='boolean')fail();
  }else if(schema.type==='array'){
    if(!Array.isArray(value))return fail();
    if(value.length<(schema.minItems??0)||value.length>(schema.maxItems??Infinity))fail();
    if(schema.items)value.forEach((item,index)=>validateToolInput(item,schema.items!,path+'['+index+']'));
  }else if(schema.type==='object'){
    if(!value||typeof value!=='object'||Array.isArray(value))return fail();
    const record=value as Record<string,unknown>;
    for(const key of schema.required??[])if(!Object.hasOwn(record,key))throw new Error(`Missing ${path}.${key}.`);
    for(const [key,item] of Object.entries(record)){
      if(!Object.hasOwn(schema.properties??{},key)){if(schema.additionalProperties===false)throw new Error(`Unsupported ${path}.${key}.`);}
      else validateToolInput(item,schema.properties![key],path+'.'+key);
    }
  }
}
