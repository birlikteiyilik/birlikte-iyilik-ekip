'use strict';
// Private file storage on the local disk. It keeps the small part of the Vercel Blob
// contract the application uses ({put,get,head,del}) and the same pathnames, so the
// `data.path` values already stored in PostgreSQL need no rewrite.
//
// Layout under DOSYA_KOKU:
//   <pathname>            file bytes (0640)
//   <pathname>.meta.json  sidecar {contentType,size,uploadedAt,sha256}
//   .<name>.<uuid>.yukleniyor / .meta.yukleniyor  temporary files of an unfinished write
// Valid pathnames never start a segment with a dot, so temporary files cannot collide
// with stored ones and are never returned.
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {Readable}=require('node:stream');

// The only pathname shapes the application writes. Anything else is refused, which also
// makes `..`, absolute paths, empty segments and hidden names impossible.
const PATTERNS=[
  /^boards\/[A-Za-z0-9_:-]{1,100}\/[A-Za-z0-9_:-]{1,100}\/[A-Za-z0-9_:-]{1,100}$/,
  /^avatars\/[A-Za-z0-9_:-]{1,100}\/[a-f0-9]{24}$/,
  /^backups\/\d{4}-\d{2}-\d{2}\/[a-f0-9]{64}\.json\.gz$/
];
const META='.meta.json';
const TEMP='.yukleniyor';
const CONTENT_TYPE=/^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;
const DEFAULT_LIMIT=128*1024*1024;
const READ=fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0);

const storageError=(code,message,extra={})=>Object.assign(new Error(message),{code,...extra});
const notFound=pathname=>storageError('BLOB_NOT_FOUND','Stored file not found.',{name:'BlobNotFoundError',pathname});

function validPathname(pathname){return typeof pathname==='string'&&PATTERNS.some(p=>p.test(pathname));}
function checkPathname(pathname){
  if(!validPathname(pathname))throw storageError('BLOB_INVALID_PATH','Invalid storage pathname.');
  return pathname;
}
function checkMeta(value){
  const ok=value&&typeof value==='object'&&typeof value.contentType==='string'&&CONTENT_TYPE.test(value.contentType)&&
    Number.isSafeInteger(value.size)&&value.size>=0&&typeof value.sha256==='string'&&/^[a-f0-9]{64}$/.test(value.sha256)&&
    typeof value.uploadedAt==='string'&&!Number.isNaN(Date.parse(value.uploadedAt));
  if(!ok)throw storageError('BLOB_CORRUPT','Stored file metadata is invalid.');
  return {contentType:value.contentType,size:value.size,uploadedAt:value.uploadedAt,sha256:value.sha256};
}
async function* chunks(body){
  if(typeof body==='string'){yield Buffer.from(body);return;}
  if(body instanceof Uint8Array){yield body;return;}
  if(body instanceof ArrayBuffer){yield new Uint8Array(body);return;}
  if(!body||typeof body[Symbol.asyncIterator]!=='function')throw storageError('BLOB_INVALID_BODY','Unsupported body.');
  // Stopping early (size limit) must not destroy an HTTP request stream: the caller still
  // has to send its error response on the same socket.
  const source=body instanceof Readable?body.iterator({destroyOnReturn:false}):body;
  for await(const chunk of source)yield typeof chunk==='string'?Buffer.from(chunk):chunk;
}
async function syncDirectory(dir){
  let handle;
  try{handle=await fsp.open(dir,fs.constants.O_RDONLY);await handle.sync();}
  catch(e){if(!['EISDIR','EINVAL','EPERM','EBADF'].includes(e.code))throw e;}
  finally{await handle?.close().catch(()=>{});}
}

function createDiskStorage({root}) {
  function base(){
    const value=typeof root==='function'?root():root;
    if(typeof value!=='string'||!path.isAbsolute(value))throw storageError('BLOB_ROOT_MISSING','DOSYA_KOKU must be an absolute path.',{status:503});
    return path.resolve(value);
  }
  function locate(pathname){
    checkPathname(pathname);
    const dir=base(),file=path.resolve(dir,...pathname.split('/'));
    // Defence in depth: the pattern check already excludes every way out of the root.
    if(!file.startsWith(dir+path.sep))throw storageError('BLOB_INVALID_PATH','Invalid storage pathname.');
    return {file,meta:file+META};
  }
  async function readMeta(file){
    let handle;
    try{handle=await fsp.open(file,READ);}
    catch(e){if(e.code==='ENOENT'||e.code==='ENOTDIR')return null;throw e;}
    try{
      const raw=await handle.readFile({encoding:'utf8'});
      let value;try{value=JSON.parse(raw);}catch{throw storageError('BLOB_CORRUPT','Stored file metadata is invalid.');}
      return checkMeta(value);
    }finally{await handle.close();}
  }
  async function head(pathname){
    const {file,meta}=locate(pathname),value=await readMeta(meta);
    if(!value)throw notFound(pathname);
    let stat;
    try{stat=await fsp.lstat(file);}catch(e){if(e.code==='ENOENT')throw notFound(pathname);throw e;}
    if(!stat.isFile()||stat.size!==value.size)throw storageError('BLOB_CORRUPT','Stored file does not match its metadata.');
    return {pathname,...value};
  }
  async function get(pathname){
    const {file,meta}=locate(pathname),value=await readMeta(meta);
    if(!value)return null;
    let handle;
    try{handle=await fsp.open(file,READ);}catch(e){if(e.code==='ENOENT')return null;throw e;}
    try{
      const stat=await handle.stat();
      if(!stat.isFile()||stat.size!==value.size)throw storageError('BLOB_CORRUPT','Stored file does not match its metadata.');
    }catch(e){await handle.close();throw e;}
    const stream=handle.createReadStream({autoClose:true});
    return {statusCode:200,stream:Readable.toWeb(stream),pathname,...value};
  }
  // options: contentType (required), allowOverwrite (default false, as in Vercel Blob),
  // maximumSizeInBytes, expectedSize, expectedSha256, uploadedAt (ISO, for migrations).
  async function put(pathname,body,options={}){
    const {file,meta}=locate(pathname);
    const contentType=options.contentType;
    if(typeof contentType!=='string'||!CONTENT_TYPE.test(contentType))throw storageError('BLOB_INVALID_TYPE','Invalid content type.');
    const limit=options.maximumSizeInBytes??DEFAULT_LIMIT,expected=options.expectedSize;
    if(!Number.isSafeInteger(limit)||limit<0)throw storageError('BLOB_INVALID_LIMIT','Invalid size limit.');
    if(expected!==undefined&&(!Number.isSafeInteger(expected)||expected<0))throw storageError('BLOB_INVALID_LIMIT','Invalid expected size.');
    if(options.expectedSha256!==undefined&&!/^[a-f0-9]{64}$/.test(options.expectedSha256))throw storageError('BLOB_INVALID_CHECKSUM','Invalid checksum.');
    const uploadedAt=options.uploadedAt===undefined?new Date().toISOString():new Date(options.uploadedAt).toISOString();
    const dir=path.dirname(file),token=randomUUID(),name=path.basename(file);
    const tempData=path.join(dir,`.${name}.${token}${TEMP}`),tempMeta=path.join(dir,`.${name}.${token}.meta${TEMP}`);
    await fsp.mkdir(dir,{recursive:true,mode:0o750});
    let handle,linked=false;
    try{
      handle=await fsp.open(tempData,'wx',0o640);
      const hash=createHash('sha256');let size=0;
      for await(const chunk of chunks(body)){
        size+=chunk.length;
        if(size>limit)throw storageError('BLOB_TOO_LARGE','File exceeds the size limit.');
        if(expected!==undefined&&size>expected)throw storageError('BLOB_SIZE_MISMATCH','File size does not match.');
        hash.update(chunk);await handle.write(chunk);
      }
      if(expected!==undefined&&size!==expected)throw storageError('BLOB_SIZE_MISMATCH','File size does not match.');
      const sha256=hash.digest('hex');
      if(options.expectedSha256!==undefined&&sha256!==options.expectedSha256)throw storageError('BLOB_CHECKSUM_MISMATCH','File checksum does not match.');
      await handle.sync();await handle.close();handle=undefined;
      const record={contentType,size,uploadedAt,sha256};
      await fsp.writeFile(tempMeta,JSON.stringify(record)+'\n',{flag:'wx',mode:0o640,flush:true});
      if(options.allowOverwrite)await fsp.rename(tempData,file);
      else {
        // link() fails with EEXIST instead of replacing: an atomic "create only if absent".
        try{await fsp.link(tempData,file);linked=true;}
        catch(e){if(e.code==='EEXIST')throw storageError('BLOB_EXISTS','A file already exists at this pathname.');throw e;}
        await fsp.unlink(tempData);
      }
      await fsp.rename(tempMeta,meta);
      await syncDirectory(dir);
      return {pathname,...record};
    }catch(e){
      await handle?.close().catch(()=>{});
      await fsp.rm(tempData,{force:true}).catch(()=>{});
      await fsp.rm(tempMeta,{force:true}).catch(()=>{});
      // A file linked without its sidecar is not readable; remove it so a retry can succeed.
      if(linked)await fsp.rm(file,{force:true}).catch(()=>{});
      throw e;
    }
  }
  async function del(target){
    for(const pathname of Array.isArray(target)?target:[target]){
      const {file,meta}=locate(pathname);
      await fsp.rm(file,{force:true});
      await fsp.rm(meta,{force:true});
    }
  }
  // Removes temporary files left by a write that was interrupted (crash, power loss).
  async function sweepTemporary({olderThanMs=3600000}={}){
    const dir=base(),cutoff=Date.now()-olderThanMs;let removed=0;
    async function walk(current){
      let entries;
      try{entries=await fsp.readdir(current,{withFileTypes:true});}catch(e){if(e.code==='ENOENT')return;throw e;}
      for(const entry of entries){
        const full=path.join(current,entry.name);
        if(entry.isDirectory())await walk(full);
        else if(entry.isFile()&&entry.name.startsWith('.')&&entry.name.endsWith(TEMP)){
          const stat=await fsp.lstat(full).catch(()=>null);
          if(stat&&stat.mtimeMs<cutoff){await fsp.rm(full,{force:true});removed++;}
        }
      }
    }
    await walk(dir);
    return removed;
  }
  return {put,get,head,del,sweepTemporary,locate:pathname=>locate(pathname).file};
}

let shared;
function getDiskStorage(){
  // DOSYA_KOKU is read on each call, so a missing value fails the request (503), not the process start.
  if(!shared)shared=createDiskStorage({root:()=>process.env.DOSYA_KOKU});
  return shared;
}
module.exports={createDiskStorage,getDiskStorage,validPathname,PATTERNS,META_SUFFIX:META};
