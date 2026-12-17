'use strict';
// A private one-slot request mailbox per authenticated account. No browser
// callable/Cloud Run ingress needed. Only Admin SDK writes outcomes.
module.exports = function createJobWorker({db,auth,handlers,timestamp,now=()=>Date.now()}) {
 const allowedRoles=['super_admin','staff_admin','field_staff','client_owner','client_viewer'];
 function fail(code,message){const e=new Error(message);e.code=code;throw e;}
 const safeCodes=['invalid-argument','permission-denied','unauthenticated','not-found','failed-precondition','resource-exhausted','data-loss','deadline-exceeded'];
 const maxBytes=850000;
 async function process(ref,uid,requestId) {
  const claim=await db.runTransaction(async tx=>{
    const s=await tx.get(ref),d=s.data();
    if(!s.exists||d.requestId!==requestId||d.status!=='queued')return null;
    const at=d.requestedAt?.toMillis();
    if(!Number.isFinite(at)||at+180000<now())return null;
    tx.update(ref,{status:'running',expireAt:new Date(now()+600000)});
    return d;
  });
  if(!claim)return false;
  let result,scopeClientId=null,scopePropertyId=null;
  try {
    if(typeof claim.payload!=='string'||Buffer.byteLength(claim.payload)>maxBytes)fail('invalid-argument','Invalid request size.');
    const data=JSON.parse(claim.payload);
    if(!data||typeof data!=='object'||Array.isArray(data))fail('invalid-argument','Invalid request.');
    const user=await auth.getUser(uid),profile=await db.collection('users').doc(uid).get();
    const token=user.customClaims||{};
    if(user.disabled||!profile.exists||profile.data().active!==true||!allowedRoles.includes(token.role)||profile.data().role!==token.role)fail('permission-denied','Account access is inactive.');
    if(['client_owner','client_viewer'].includes(token.role)){
      if(claim.kind==='download'){
        const doc=await db.collection('documents').doc(String(data.documentId||'')).get();
        if(!doc.exists)fail('permission-denied','Document unavailable.');
        scopeClientId=doc.data().clientId;scopePropertyId=doc.data().propertyId||null;
      }else if(claim.kind==='activity'&&data.propertyId){
        const prop=await db.collection('properties').doc(String(data.propertyId)).get();
        if(!prop.exists)fail('permission-denied','Property unavailable.');
        scopeClientId=prop.data().clientId;scopePropertyId=prop.id;
      }
    }
    if(!Object.hasOwn(handlers,claim.kind))fail('invalid-argument','Unsupported request.');
    const value=await handlers[claim.kind](data,{auth:{uid,token},portalJob:true,requestId});
    const response=JSON.stringify(value);
    if(!response||Buffer.byteLength(response)>maxBytes)fail('resource-exhausted','Response too large. Contact SHC.');
    result={status:'done',response,scopeClientId,scopePropertyId};
  } catch(e) {
    const code=safeCodes.includes(e.code)?e.code:'internal';
    result={status:'failed',errorCode:code,errorMessage:code==='internal'?'SHC could not process this request. Please retry or contact SHC.':String(e.message).slice(0,400)};
    if(code==='internal')console.error('Portal job failed',claim.kind,e.code||e.name);
  }
  await db.runTransaction(async tx=>{
    const s=await tx.get(ref);
    if(s.exists&&s.data().requestId===requestId&&s.data().status==='running'){
      // Replace the input, including photo bytes. No duplicate of the submission.
      tx.set(ref,{requestId,kind:claim.kind,requestedAt:claim.requestedAt,finishedAt:timestamp(),expireAt:new Date(now()+600000),...result});
    }
  });
  return true;
 }
 return {process};
};
