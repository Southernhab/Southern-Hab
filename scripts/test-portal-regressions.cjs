'use strict';
// Dependency-free relationship, persistence and authorization regression tests.
// This mock suite does not replace Firebase Emulator / live deployment tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const DEL = Symbol('delete'), stamp = '2026-12-17T12:00:00Z';
function makeDb(seed = {}) {
  const records = new Map(Object.entries(seed));
  let seq = 0;
  let writes = [];
  const snapshot = (key) => ({
    id: key.split('/').pop(),
    exists: records.has(key),
    data: () => records.get(key),
    get ref() { return ref(key); }
  });
  function commit(ops) {
    const next = new Map(records);
    for (const [kind, key, value, opts] of ops) {
      if (db.rejectWrite === key || db.rejectWrite === '*') throw Error('mock write rejected');
      if (kind === 'update' && !next.has(key)) throw Error('missing record');
      let result = (kind === 'update' || opts?.merge) ? {...next.get(key)} : {};
      for (const [k,v] of Object.entries(value || {})) {
        if (v === DEL) delete result[k]; else result[k] = v;
      }
      next.set(key,result);
    }
    records.clear(); next.forEach((v,k)=>records.set(k,v)); writes.push(...ops);
  }
  function ref(key) {
    return {
      key, id: key.split('/').pop(),
      get: async () => snapshot(key),
      set: async (value,opts) => commit([['set',key,value,opts]]),
      update: async value => commit([['update',key,value]])
    };
  }
  function query(col, filters = []) {
    return {
      doc(id) {return ref(col+'/'+(id || 'new-'+(++seq)));},
      async add(value) {const r=this.doc();await r.set(value);return r;},
      where(field,op,value) { return query(col,[...filters,[field,op,value]]); },
      orderBy() {return this;},
      limit() {return this;},
      async get() {
        const docs = Array.from(records.keys()).filter(k=>k.startsWith(col+'/') && k.split('/').length===2).filter(k=>filters.every(([f,op,v])=>{
          const x=f==='__name__' ? k.split('/').pop() : records.get(k)[f];
          return op==='in' ? v.includes(x) : x===v;
        })).map(snapshot);
        return {docs,size:docs.length,empty:docs.length===0};
      }
    };
  }
  const db = {
    records,writes,
    collection: query,
    batch() {
      const ops=[];
      return {set(r,v,o){ops.push(['set',r.key,v,o]);},update(r,v){ops.push(['update',r.key,v]);},async commit(){commit(ops);}};
    },
    async runTransaction(cb) {
      const ops=[];
      await cb({get:q=>q.get(),set(r,v,o){ops.push(['set',r.key,v,o]);},update(r,v){ops.push(['update',r.key,v]);}});
      commit(ops);
    }
  };
  return db;
}
function loadApi(db, callable, role = "staff_admin") {
  const files = new Map(), calls = [];
  const storage = {ref:()=>({child:key=>({
    put: async (file,meta)=>files.set(key,{file,meta}),
    delete: async ()=>files.delete(key)
  })})};
  const window={shcDb:db,shcStorage:storage,shcFunctions:{httpsCallable:name=>async payload=>{calls.push({name,payload});return {data:callable?await callable(name,payload):{ok:true}};}},shcFirebaseAuth:{currentUser:{uid:'staff',getIdTokenResult:async()=>({claims:{role}})}}};
  const firebase={firestore:{FieldValue:{serverTimestamp:()=>stamp,delete:()=>DEL},FieldPath:{documentId:()=>'__name__'}}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'portal/lib/api.js'),'utf8'),{window,firebase,console,Intl,URL,Blob,atob,Uint8Array});
  return {api:window.shcApi,files,calls};
}
function loadFunctions(db, signingFailure = false) {
  const signed=[];
  class HttpsError extends Error {constructor(code,msg){super(msg);this.code=code;}}
  const admin={initializeApp(){},firestore:()=>db,storage:()=>({bucket:()=>({file:key=>({
    exists:async()=>[true],getSignedUrl:async opts=>{signed.push({key,opts});if(signingFailure) throw Error('signing unavailable');return ['test-signed-url'];},getMetadata:async()=>[{size:'5',generation:'123'}],download:async()=>[Buffer.from('hello')]
  })})}),auth:()=>({})};
  admin.firestore.FieldValue={serverTimestamp:()=>stamp,delete:()=>DEL};
  const functions={config:()=>({shc:{}}),https:{onCall:fn=>fn,onRequest:fn=>fn,HttpsError}};
  const exports={};
  vm.runInNewContext(fs.readFileSync(path.join(root,'functions/index.js'),'utf8'),{exports,require:name=>name==='firebase-admin'?admin:functions,process:{env:{}},console,Date});
  return {exports,signed};
}
const file = (name,size=1250,type='')=>({name,size,type});
const staff = {auth:{uid:'staff',token:{role:'staff_admin'}}};
const owner = {auth:{uid:'owner',token:{role:'client_owner',clientIds:['c1']}}};
const viewer = {auth:{uid:'viewer',token:{role:'client_viewer',clientIds:['c1']}}};
const ownRecords = {
  'clients/c1':{status:'active',displayName:'Test client'},
  'properties/p1':{clientId:'c1',status:'active',name:'Test property'},
  'clientUsers/m1':{clientId:'c1',userId:'owner',active:true,accessLevel:'client_owner'},
};
test('create and reopen private notes; never add notes to client property',async()=>{
  const db=makeDb(),{api}=loadApi(db);
  const {id}=await api.staff.createProperty({client_id:'c1',name:'Example',ownership_notes_internal:'Private',physical_address:'Address one'});
  assert.equal(await api.staff.getPropertyInternalNotes(id),'Private');
  assert.equal(db.records.get('properties/'+id).physicalAddress,'Address one');
  assert.equal(db.records.get('properties/'+id).internalOwnershipNotes,undefined);
  await api.staff.updateProperty(id,{physical_address:'Address two',ownership_notes_internal:'Edited private'});
  assert.equal(await api.staff.getPropertyInternalNotes(id),'Edited private');
  assert.equal(db.records.get('properties/'+id).physicalAddress,'Address two');
  await api.staff.updateProperty(id,{name:'New name'});
  assert.equal(await api.staff.getPropertyInternalNotes(id),'Edited private');
  await api.staff.updateProperty(id,{ownership_notes_internal:''});
  assert.equal(await api.staff.getPropertyInternalNotes(id),'');
});
test('property and notes writes are atomic',async()=>{
  const db=makeDb({'properties/p1':{name:'Original'},'propertiesInternal/p1':{internalOwnershipNotes:'Original note'}}),{api}=loadApi(db);
  db.rejectWrite='propertiesInternal/p1';
  await assert.rejects(api.staff.updateProperty('p1',{name:'New',ownership_notes_internal:'New'}));
  assert.equal(db.records.get('properties/p1').name,'Original');
  assert.equal(await api.staff.getPropertyInternalNotes('p1'),'Original note');
});
test('all client names are resolved, even beyond the first ten records',async()=>{
  const seed={};
  for(let i=0;i<23;i++){seed['clients/c'+i]={displayName:'Client '+i,legalName:'Legal '+i};seed['properties/p'+i]={clientId:'c'+i,name:'Property '+i};}
  const {api}=loadApi(makeDb(seed));
  assert.equal((await api.staff.getAllProperties()).find(p=>p.id==='p22').clients.display_name,'Client 22');
  assert.equal((await api.staff.getAllClients()).find(p=>p.id==='c22').legal_name,'Legal 22');
});
test('Word report uploads privately to unique canonical path and draft appears in list',async()=>{
  const db=makeDb(ownRecords),{api,files}=loadApi(db);
  const first=await api.staff.uploadDocumentForProperty({clientId:'c1',propertyId:'p1',file:file('Test.DOCX'),title:'Test',clientVisible:true,documentStatus:'draft'});
  const second=await api.staff.uploadDocumentForProperty({clientId:'c1',propertyId:'p1',file:file('Test.DOCX'),title:'Second'});
  assert.match(first.storagePath,/^documents\/c1\/p1\/.+test\.docx$/);
  assert.notEqual(first.storagePath,second.storagePath);
  assert.equal(files.get(first.storagePath).meta.contentType,'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  const d=db.records.get('documents/'+first.id);
  assert.equal(d.clientVisible,false);assert.equal(d.documentStatus,'draft');assert.equal(d.publishedAt,null);
  assert.equal((await api.staff.getDocumentsForProperty('p1')).length,2);
  await api.staff.updateDocument(first.id,{documentStatus:'published',clientVisible:true});
  assert.equal(db.records.get('documents/'+first.id).clientVisible,true);
  await api.staff.updateDocument(first.id,{documentStatus:'draft',clientVisible:false});
  assert.equal(db.records.get('documents/'+first.id).publishedAt,null);
});
test('upload validation rejects mismatched property, unsafe extension, oversize, empty files',async()=>{
  const {api,files}=loadApi(makeDb(ownRecords));
  for(const bad of [
    {clientId:'other',propertyId:'p1',file:file('test.pdf')},
    {clientId:'c1',propertyId:'p1',file:file('test.html')},
    {clientId:'c1',propertyId:'p1',file:file('test.pdf',51*1024*1024)},
    {clientId:'c1',propertyId:'p1',file:file('test.pdf',0)}
  ]) await assert.rejects(api.staff.uploadDocumentForProperty(bad));
  assert.equal(files.size,0);
});
test('metadata failure removes uploaded orphan',async()=>{
  const db=makeDb(ownRecords),{api,files}=loadApi(db);
  db.rejectWrite='documents/new-1';
  await assert.rejects(api.staff.uploadDocumentForProperty({clientId:'c1',propertyId:'p1',file:file('test.pdf')}));
  assert.equal(files.size,0);
});
test('private project scope and specs persist in private record; draft visibility stays off',async()=>{
  const db=makeDb(ownRecords),{api}=loadApi(db);
  const {id}=await api.staff.upsertProject({propertyId:'p1',clientId:'c1',name:'Example',status:'draft',clientVisible:true,description:'Internal staff detail',clientNotes:'Public summary',serviceDetails:{internal:'private'},service_details:{internal:'private'},projectMap:{notes:'private'}});
  const pub=db.records.get('projects/'+id);
  assert.equal(pub.clientVisible,false);assert.equal(pub.description,'Public summary');assert.equal(pub.serviceDetails,undefined);
  const loaded=(await api.staff.getAllProjects()).find(x=>x.id===id);
  assert.equal(loaded.description,'Internal staff detail');assert.equal(loaded.serviceDetails.internal,'private');
});
test('currency uses explicit dollars rather than guessing cents from amount',()=>{
  const {api}=loadApi(makeDb());
  assert.equal(api.formatCurrency(49),'$49');
  assert.equal(api.formatCurrency(15000),'$15,000');
});
test('signed download requires a document record and rejects arbitrary or cross-client paths',async()=>{
  const db=makeDb({...ownRecords,'documents/d1':{clientId:'c1',propertyId:'p1',storagePath:'documents/c1/p1/one.pdf',clientVisible:true,documentStatus:'published'},'documents/d2':{clientId:'c1',propertyId:'p1',storagePath:'documents/c1/p1/two.docx',clientVisible:false,documentStatus:'draft'}});
  const {exports:f,signed}=loadFunctions(db);
  await assert.rejects(f.getSignedFileUrl({storagePath:'admin/private/test.pdf'},owner),{code:'invalid-argument'});
  await assert.rejects(f.getSignedFileUrl({documentId:'d1',storagePath:'admin/private/test.pdf'},owner),{code:'permission-denied'});
  await assert.rejects(f.getSignedFileUrl({documentId:'d2'},owner),{code:'permission-denied'});
  await assert.rejects(f.getSignedFileUrl({documentId:'d1'},{auth:{uid:'other',token:{role:'client_owner',clientIds:['c2']}}}),{code:'permission-denied'});
  assert.equal(signed.length,0);
  assert.equal((await f.getSignedFileUrl({documentId:'d1'},viewer)).url,'test-signed-url');
  assert.equal((await f.getSignedFileUrl({documentId:'d2'},staff)).url,'test-signed-url');
  assert.equal(signed[0].key,'documents/c1/p1/one.pdf');
  db.records.set('clients/c1',{status:'inactive'});
  await assert.rejects(f.getSignedFileUrl({documentId:'d1'},owner),{code:'permission-denied'});
});
test('client owner response updates action and review together, denies viewer and draft',async()=>{
  const db=makeDb({...ownRecords,'projects/proj':{propertyId:'p1',clientId:'c1',status:'active',clientVisible:true},'projects/draft':{propertyId:'p1',clientId:'c1',status:'draft',clientVisible:false}});
  const {exports:f}=loadFunctions(db);
  await assert.rejects(f.submitProjectAction({projectId:'proj',actionType:'defer'},viewer),{code:'permission-denied'});
  await assert.rejects(f.submitProjectAction({projectId:'draft',actionType:'defer'},owner),{code:'permission-denied'});
  await f.submitProjectAction({projectId:'proj',actionType:'question',comments:'Question'},owner);
  assert.equal(db.records.get('projects/proj').clientReviewStatus,'question');
  assert.equal(Array.from(db.records.keys()).filter(k=>k.startsWith('projectActions/')).length,1);
  db.rejectWrite='projects/proj';
  await assert.rejects(f.submitProjectAction({projectId:'proj',actionType:'defer'},owner));
  assert.equal(Array.from(db.records.keys()).filter(k=>k.startsWith('projectActions/')).length,1);
});

test('authenticated fallback returns only authorized bounded chunks and reconstructs the file',async()=>{
  const db=makeDb({...ownRecords,'documents/d1':{clientId:'c1',propertyId:'p1',storagePath:'documents/c1/p1/one.pdf',clientVisible:true,documentStatus:'published'},'documents/d2':{clientId:'c1',propertyId:'p1',storagePath:'documents/c1/p1/two.docx',clientVisible:false,documentStatus:'draft'}});
  const {exports:f}=loadFunctions(db,true);
  const info=await f.getSignedFileUrl({documentId:'d1'},owner);
  assert.equal(info.mode,'chunked');assert.equal(info.size,5);
  await assert.rejects(f.getSignedFileUrl({documentId:'d2',offset:0,generation:'123'},owner),{code:'permission-denied'});
  await assert.rejects(f.getSignedFileUrl({documentId:'d1',offset:1,generation:'123'},owner),{code:'invalid-argument'});
  await assert.rejects(f.getSignedFileUrl({documentId:'d1',offset:0,generation:'999'},owner),{code:'invalid-argument'});
  await assert.rejects(f.getSignedFileUrl({documentId:'d1',offset:-1,generation:'123'},staff),{code:'invalid-argument'});
  const {api}=loadApi(db,async(name,payload)=>f[name](payload,staff));
  const url=await api.getDocumentUrl('d2');
  assert.equal(await (await fetch(url)).text(),'hello');URL.revokeObjectURL(url);
  db.records.set('clients/c1',{status:'inactive'});
  await assert.rejects(f.getSignedFileUrl({documentId:'d1',offset:0,generation:'123'},owner),{code:'permission-denied'});
});

test('staff preview is scoped to selected client, read-only, and draft review excludes staff notes',async()=>{
 const db=makeDb({
  'clients/c1':{status:'inactive',displayName:'Test Client',primaryContactName:'Test Client'},
  'clients/c2':{status:'active',displayName:'Other Client'},
  'properties/p1':{clientId:'c1',status:'active',name:'Property',clientManagementSummary:'Summary'},
  'properties/p2':{clientId:'c2',status:'active',name:'Other Property'},
  'projects/live':{propertyId:'p1',clientId:'c1',status:'active',clientVisible:true,name:'Published',clientNotes:'Public'},
  'projects/draft':{propertyId:'p1',clientId:'c1',status:'draft',clientVisible:false,name:'Draft',clientNotes:'Draft-facing summary',description:'STAFF SECRET'},
  'projectsInternal/draft':{staffDescription:'STAFF SECRET'},
  'documents/draft':{propertyId:'p1',clientId:'c1',documentStatus:'draft',clientVisible:false,title:'Draft report'},
  'documents/public':{propertyId:'p1',clientId:'c1',documentStatus:'published',clientVisible:true,title:'Published report'},
  'projects/other':{propertyId:'p2',clientId:'c2',status:'active',clientVisible:true,name:'Other'}
 });
 const {api}=loadApi(db);
 const published=await api.createClientPreview('p1',false);
 assert.equal(published.clientStatus,'inactive');
 assert.equal((await published.api.getProjects('p1')).length,1);
 assert.equal((await published.api.getDocuments('c1',{propertyId:'p1'})).length,1);
 await assert.rejects(published.api.getProjects('p2'),/outside preview/);
 await assert.rejects(published.api.updateProfile({first_name:'Changed'}),/read-only/);
 await assert.rejects(published.api.getDocumentUrl('draft'),/outside preview/);
 const drafts=await api.createClientPreview('p1',true);
 const projects=await drafts.api.getProjects('p1');
 assert.equal(projects.length,2);
 assert.equal(projects.find(p=>p.id==='draft').status,'planned');
 assert.equal(projects.find(p=>p.id==='draft').client_notes,'Draft-facing summary');
 assert.ok(!JSON.stringify(projects).includes('STAFF SECRET'));
 assert.equal((await drafts.api.getDocuments('c1',{propertyId:'p1'})).length,2);
 await assert.rejects(loadApi(db,null,'client_owner').api.createClientPreview('p1',true),/Staff access required/);
 assert.equal(db.records.get('clients/c1').status,'inactive');
 assert.equal(db.records.get('projects/draft').clientVisible,false);
 assert.equal(db.writes.length,0);
});
