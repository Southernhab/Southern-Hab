const assert=require('node:assert/strict');
const admin=require('firebase-admin');
const {HttpsError}=require('firebase-functions').https;
const service=require('../functions/activity');
const {initializeTestEnvironment,assertFails}=require('@firebase/rules-unit-testing');
const {doc,getDoc,setDoc}=require('firebase/firestore');
const fs=require('node:fs');
(async()=>{
assert(process.env.FIRESTORE_EMULATOR_HOST,'Refusing to run outside emulator');
const projectId='demo-shc-activity';
admin.initializeApp({projectId});const db=admin.firestore();
const env=await initializeTestEnvironment({projectId,firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
try{
 await env.clearFirestore();
 const user={auth:{uid:'test-owner',token:{role:'client_owner',clientIds:['client']}}}, staff={auth:{uid:'test-staff',token:{role:'staff_admin'}}};
 for(const [path,data] of Object.entries({'clients/client':{status:'active'},'properties/property':{clientId:'client',status:'active',name:'Test property'},'clientUsers/member':{clientId:'client',userId:'test-owner',active:true,accessLevel:'client_owner'},'arcgisMaps/layer':{clientId:'client',propertyId:'property',clientVisible:true,active:true,title:'Test area'}}))await db.doc(path).set(data);
 let alert=0;const {run}=service({db,HttpsError,timestamp:()=>admin.firestore.FieldValue.serverTimestamp(),notify:async()=>{alert++;}});
 const values={type:'Food plot planting',date:'2025-12-01',acres:1,landownerExpenseCents:101,details:'Synthetic emulator only',layerId:'layer'};
 const input={action:'submit',propertyId:'property',id:'report',values};
 await run(input,user);assert.equal(alert,1);
 const client=env.authenticatedContext('test-owner',{role:'client_owner',clientIds:['client']}).firestore();
 const adminClient=env.authenticatedContext('test-staff',{role:'staff_admin'}).firestore();
 for(const sdk of [client,adminClient]){
   await assertFails(getDoc(doc(sdk,'landownerActivities/report')));
   await assertFails(setDoc(doc(sdk,'landownerActivities/report'),{status:'approved'}));
   await assertFails(setDoc(doc(sdk,'landownerActivities/report/history/1'),{values:{}}));
   await assertFails(setDoc(doc(sdk,'approvedLandownerActivities/report'),{}));
 }
 await run({action:'review',propertyId:'property',id:'report',version:1,decision:'approve',values:{...values,acres:2}},staff);
 const approved=await db.doc('approvedLandownerActivities/report').get();assert.equal(approved.data().values.acres,2);
 const original=await db.doc('landownerActivities/report/history/1').get();assert.equal(original.data().values.acres,1);
 const detail=await run({action:'detail',propertyId:'property',id:'report'},user);assert.equal(detail.item.status,'approved');assert.equal(detail.history.length,2);
 await db.doc('clients/client').update({status:'inactive'});
 await assert.rejects(run({action:'list',propertyId:'property'},user),e=>e.code==='permission-denied');
 console.log('PASS real emulator transactions, immutable records, direct rules denial, inactive membership');
}finally{await env.cleanup();await admin.app().delete();}
})().catch(e=>{console.error(e);process.exitCode=1;});
