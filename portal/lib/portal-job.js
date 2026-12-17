(function(){
'use strict';
let chain=Promise.resolve();
// Only an authenticated Firestore listener sees the addressed response. Serialize
// requests in this tab, and use transactions to prevent multi-tab overwrites.
async function request(kind,data) {
 const user=window.shcFirebaseAuth.currentUser;
 if(!user)throw Error('Sign in again to continue.');
 const ref=window.shcDb.collection('portalJobs').doc(user.uid);
 const id=crypto.randomUUID(),payload=JSON.stringify(data);
 if(new TextEncoder().encode(payload).length>850000)throw Error('Request is too large. Reduce photo size.');
 const at=firebase.firestore.FieldValue.serverTimestamp();
 // Rules atomically permit only a new, consumed, or stale slot.
 try{await ref.set({requestId:id,kind,status:'queued',payload,requestedAt:at,expireAt:firebase.firestore.Timestamp.fromMillis(Date.now()+600000)});}
 catch(e){throw Error('Could not start request. Another request may be processing, or your access has changed.');}
 return new Promise((resolve,reject)=>{
   let unsubscribe=()=>{},timer,settled=false;
   const stop=()=>{settled=true;clearTimeout(timer);unsubscribe();};
   timer=setTimeout(()=>{if(!settled){stop();reject(Error('Request is taking longer than expected. Check its status before resubmitting.'));}},125000);
   unsubscribe=ref.onSnapshot({includeMetadataChanges:true},async snap=>{
     if(settled||snap.metadata.fromCache||snap.metadata.hasPendingWrites)return;
     const d=snap.data();
     if(!d||d.requestId!==id){stop();reject(Error('This request was superseded. Refresh and check its status.'));return;}
     if(!['done','failed'].includes(d.status))return;
     stop();
     let value,error;
     try {if(d.status==='failed')throw Error(d.errorMessage||'Request failed.');value=JSON.parse(d.response);}catch(e){error=e;}
     try {
       await window.shcDb.runTransaction(async tx=>{
         const s=await tx.get(ref);
         if(s.exists&&s.data().requestId===id&&['done','failed'].includes(s.data().status))
           tx.set(ref,{requestId:id,kind,status:'consumed',requestedAt:d.requestedAt,finishedAt:d.finishedAt,expireAt:d.expireAt});
       });
     }catch(e){console.warn('Could not clear transient portal response.');}
     if(error)reject(error);else resolve(value);
   },err=>{if(!settled){stop();reject(Error('Could not connect to SHC: '+err.message));}});
 });
}
window.shcPortalRequest=(kind,data)=>{
 const next=chain.then(()=>request(kind,data));chain=next.catch(()=>{});return next;
};
})();
