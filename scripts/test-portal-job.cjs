const assert=require('node:assert/strict'),fs=require('node:fs');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {getDoc,setDoc,doc,serverTimestamp,Timestamp,updateDoc,collection,getDocs}=require('firebase/firestore');
const admin=require('firebase-admin');
const createWorker=require('../functions/portal-job');
(async()=>{
 assert(process.env.FIRESTORE_EMULATOR_HOST,'emulator required');
 const projectId='demo-shc-portal-job';
 const env=await initializeTestEnvironment({projectId,firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
 const app=admin.initializeApp({projectId},'job-test');
 const db=app.firestore();
 try{
 await env.clearFirestore();
 const users={u:{active:true,role:'client_owner',clientIds:['c1']},v:{active:true,role:'client_owner',clientIds:['c2']},s:{active:true,role:'staff_admin'}};
 for(const [id,v] of Object.entries(users))await db.doc('users/'+id).set(v);
 await db.doc('clients/c1').set({status:'active'});await db.doc('clients/c2').set({status:'active'});
 await db.doc('properties/p1').set({clientId:'c1',status:'active'});
 const u=env.authenticatedContext('u',{role:'client_owner',clientIds:['c1']}).firestore(),v=env.authenticatedContext('v',{role:'client_owner',clientIds:['c2']}).firestore();
 const uref=doc(u,'portalJobs/u'),vref=doc(v,'portalJobs/v'),adminRef=db.doc('portalJobs/u');
 const job=(id,kind='activity',payload={propertyId:'p1'})=>({requestId:id,kind,payload:JSON.stringify(payload),status:'queued',requestedAt:serverTimestamp(),expireAt:Timestamp.fromMillis(Date.now()+600000)});
 const id='12345678-aaaa-bbbb-cccc-123456789abc',id2='12345678-aaaa-bbbb-cccc-123456789abd';
 let called=0;
 const worker=createWorker({db,auth:{getUser:async uid=>({disabled:false,customClaims:users[uid]})},handlers:{activity:async(data,ctx)=>{called++;assert.equal(ctx.auth.uid,'u');return {ok:true,private:'synthetic response'};}},timestamp:()=>admin.firestore.FieldValue.serverTimestamp()});
 await assertFails(getDoc(doc(v,'portalJobs/u'))); await assertFails(getDocs(collection(u,'portalJobs')));
 await assertFails(setDoc(uref,{...job(id),status:'done',response:'forged'}));
 await assertFails(setDoc(uref,job(id,'publish')));
 await assertSucceeds(setDoc(uref,job(id)));
 await assertFails(setDoc(uref,job(id2)));await assertFails(updateDoc(uref,{status:'done'}));
 const results=await Promise.all([worker.process(adminRef,'u',id),worker.process(adminRef,'u',id)]);
 assert.equal(results.filter(Boolean).length,1);assert.equal(called,1);
 const d=(await assertSucceeds(getDoc(uref))).data();assert.equal(d.status,'done');assert.equal(JSON.parse(d.response).private,'synthetic response');assert(!('payload' in d));
 await assertFails(getDoc(doc(v,'portalJobs/u')));
 // Changing client/property status revokes access to even a just-produced response.
 await db.doc('clients/c1').update({status:'inactive'});await assertFails(getDoc(uref));
 await db.doc('clients/c1').update({status:'active'});
 await assertSucceeds(setDoc(uref,{requestId:id,kind:d.kind,status:'consumed',requestedAt:d.requestedAt,finishedAt:d.finishedAt,expireAt:d.expireAt}));
 await assertSucceeds(setDoc(uref,job(id2)));
 await db.doc('users/u').update({active:false});
 await worker.process(adminRef,'u',id2);
 assert.equal((await adminRef.get()).data().status,'failed');assert.equal(called,1);
 await assertFails(getDoc(uref));await assertFails(setDoc(uref,job(id)));
 await assertFails(setDoc(vref,job(id,'publish')));
 console.log('PASS mailbox isolation, request validation, competing requests, exactly-once claim, no forged outcomes, revocation, transient cleanup');
 }finally{await env.cleanup();await app.delete()}
})().catch(e=>{console.error(e);process.exitCode=1});
