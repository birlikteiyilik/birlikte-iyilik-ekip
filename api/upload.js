'use strict';
const cfg=require('../server/config.cjs');
const {authenticate,json,error,fail}=require('../server/http.cjs');
const {getWorkspace}=require('../server/service.cjs');
const SIZE='Dosya boyutu yükleme kaydıyla eşleşmiyor.';
// PUT /api/upload?path=boards/{boardId}/{nodeId}/{fileId} with the raw file as the body.
// The browser first reserves the file (POST /boards/{id}/files/prepare). The body must match
// that reservation exactly: same uploader, editor access, Content-Type and byte count. The
// bytes are written once (no overwrite), then the record becomes ready in the same request.
module.exports=async function upload(req,res) {
  try {
    if(req.method!=='PUT'){res.setHeader('Allow','PUT');fail(405,'PUT gerekli.');}
    const length=req.headers['content-length'],declared=length===undefined?null:Number(length);
    if(declared!==null&&(!/^\d{1,12}$/.test(length)||!Number.isSafeInteger(declared)))fail(400,'Geçersiz içerik uzunluğu.');
    if(declared>cfg.fileLimit)fail(413,'Dosya 1 bayt ile 10 MB arasında olmalı.');
    const auth=await authenticate(req),service=getWorkspace(),u=await service.user({auth});
    const path=new URL(req.url,'https://local.invalid').searchParams.get('path')||'';
    const {boardId,nodeId,id}=service.storage.locate(path),b=await service.getBoard(u,boardId,'editor',false);
    const file=await service.storage.pending(path,u,b);
    if(String(req.headers['content-encoding']||'identity').trim().toLowerCase()!=='identity')fail(415,'Dosya sıkıştırılmadan gönderilmeli.');
    if(String(req.headers['content-type']||'').trim().toLowerCase()!==file.type)fail(422,'Dosya türü yükleme kaydıyla eşleşmiyor.');
    if(declared!==null&&declared!==file.size)fail(422,SIZE);
    try {
      await service.storage.blob.put(path,req,{access:'private',contentType:file.type,addRandomSuffix:false,allowOverwrite:false,maximumSizeInBytes:cfg.fileLimit,expectedSize:file.size});
    } catch(e) {
      if(e.code==='BLOB_EXISTS')fail(409,'Bu dosya zaten yüklenmiş.');
      if(e.code==='BLOB_TOO_LARGE')fail(413,'Dosya 1 bayt ile 10 MB arasında olmalı.');
      if(e.code==='BLOB_SIZE_MISMATCH')fail(422,SIZE);
      throw e;
    }
    json(res,200,await service.storage.finish({u,b,body:{path,id,nodeId}}));
  } catch(e) {
    // A rejected body is not read to the end; close the connection instead of draining it.
    if(!req.complete&&!res.headersSent)res.setHeader('Connection','close');
    if(!res.headersSent)error(res,e);else res.destroy();
  }
};
