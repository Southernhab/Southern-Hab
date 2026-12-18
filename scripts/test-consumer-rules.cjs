const assert=require('node:assert/strict');
const fs=require('node:fs');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,setDoc,getDoc,updateDoc,writeBatch,serverTimestamp,collection,query,where,getDocs}=require('firebase/firestore');
(async()=>{
assert(process.env.FIRESTORE_EMULATOR_HOST,'Never run outside emulator');
const env=await initializeTestEnvironment({projectId:'demo-shc-consumer',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
try{
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async c=>{
 const d=c.firestore(); for(const [p,v] of Object.entries({'users/u':{active:true,role:'client_owner',clientIds:['c1'],firstName:'Test',lastName:'Owner',phone:'123'},'users/v':{active:true,role:'client_owner',clientIds:['c2']},'clients/c1':{status:'active'},'clients/c2':{status:'active'},'properties/p1':{clientId:'c1',status:'active'},'properties/p2':{clientId:'c2',status:'active'},'messages/foreign':{clientId:'c2',propertyId:'p2',clientVisible:true,status:'open'},'messages/private':{clientId:'c1',propertyId:'p1',clientVisible:false,status:'open'},'messageEntries/hidden':{messageId:'private',clientId:'c1',internalOnly:false,body:'hidden'},'messageEntries/foreign':{messageId:'foreign',clientId:'c1',internalOnly:false,body:'wrong parent'},'documents/draft':{clientId:'c1',propertyId:'p1',clientVisible:false,documentStatus:'draft'},'documents/public':{clientId:'c1',propertyId:'p1',clientVisible:true,documentStatus:'published'}}))await setDoc(doc(d,p),v);
 });
 const d=env.authenticatedContext('u',{role:'client_owner',clientIds:['c1']}).firestore();
 const other=env.authenticatedContext('v',{role:'client_owner',clientIds:['c2']}).firestore();
 await assertSucceeds(updateDoc(doc(d,'users/u'),{firstName:'Updated',phone:'',updatedAt:serverTimestamp()}));
 assert.equal((await getDoc(doc(d,'users/u'))).data().phone,'');
 await assertFails(updateDoc(doc(d,'users/u'),{role:'super_admin'}));
 await assertFails(updateDoc(doc(d,'users/u'),{active:false}));
 await assertFails(updateDoc(doc(d,'users/v'),{firstName:'No'}));
 await assertFails(getDoc(doc(other,'documents/public'))); await assertFails(getDoc(doc(d,'documents/draft')));
 await assertSucceeds(getDoc(doc(d,'documents/public')));
 await assertSucceeds(getDocs(query(collection(d,'properties'),where('clientId','==','c1'),where('status','==','active'))));
 await env.withSecurityRulesDisabled(async c=>{
  await setDoc(doc(c.firestore(),'budgets/draft'),{clientId:'c1',propertyId:'p1',clientVisible:false});
  await setDoc(doc(c.firestore(),'budgetItems/hidden'),{clientId:'c1',budgetId:'draft'});
  await setDoc(doc(c.firestore(),'mapFiles/private'),{clientId:'c1',propertyId:'p1'});
 });
 await assertFails(getDoc(doc(d,'budgetItems/hidden')));
 await assertFails(getDoc(doc(d,'mapFiles/private')));
 
 function msg(propertyId='p1'){return {clientId:'c1',propertyId,subject:'Synthetic emulator test',category:'question',status:'open',createdBy:'u',clientVisible:true,createdAt:serverTimestamp(),updatedAt:serverTimestamp()};}
 function entry(mid){return {messageId:mid,clientId:'c1',senderId:'u',body:'Synthetic only',internalOnly:false,createdAt:serverTimestamp()};}
 let batch=writeBatch(d);batch.set(doc(d,'messages/new'),msg());batch.set(doc(d,'messageEntries/new'),entry('new'));await assertSucceeds(batch.commit());
 await assertSucceeds(getDocs(query(collection(d,'messageEntries'),where('messageId','==','new'),where('internalOnly','==',false))));
 batch=writeBatch(d);batch.set(doc(d,'messages/bad'),msg('p2'));batch.set(doc(d,'messageEntries/bad'),entry('bad'));await assertFails(batch.commit());
 await assertFails(setDoc(doc(d,'messageEntries/injection'),entry('foreign')));
 await assertFails(setDoc(doc(d,'messageEntries/private'),entry('private')));
 await assertFails(updateDoc(doc(d,'messages/new'),{clientId:'c2'}));
 await assertFails(getDoc(doc(d,'messageEntries/hidden')));
 await assertFails(getDoc(doc(d,'messageEntries/foreign')));
 batch=writeBatch(d);batch.set(doc(d,'messageEntries/reply'),entry('new'));batch.update(doc(d,'messages/new'),{status:'open',updatedAt:serverTimestamp()});await assertSucceeds(batch.commit());
 await env.withSecurityRulesDisabled(async c=>updateDoc(doc(c.firestore(),'clients/c1'),{status:'inactive'}));
 await assertFails(setDoc(doc(d,'messages/inactive'),msg()));
 await assertFails(getDoc(doc(d,'documents/public')));
 console.log('PASS authenticated profile, clearing phone, cross-client denial, atomic message and reply, private/foreign thread denial, inactive write denial, published-only reports');
 } finally{await env.cleanup();}
})().catch(e=>{console.error(e);process.exitCode=1;});
