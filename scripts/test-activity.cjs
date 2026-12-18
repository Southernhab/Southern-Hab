const assert=require('node:assert/strict');
const service=require('../functions/activity');
class HttpsError extends Error{constructor(code,message){super(message);this.code=code;}}
const store=new Map();
const clone=o=>structuredClone(o);
class Ref {constructor(path){this.path=path;this.id=path.split('/').at(-1);}collection(name){return new Col(this.path+'/'+name);}async get(){const data=store.get(this.path);return {id:this.id,exists:!!data,data:()=>clone(data)};}}
class Col {constructor(path,filters=[],limit=Infinity,after=null){Object.assign(this,{path,filters,max:limit,after});}doc(id){return new Ref(this.path+'/'+id);}where(k,op,v){assert.equal(op,'==');return new Col(this.path,[...this.filters,[k,v]],this.max,this.after);}orderBy(){return this;}limit(n){return new Col(this.path,this.filters,n,this.after);}startAfter(s){return new Col(this.path,this.filters,this.max,s.id);}async get(){let docs=[];for(const [k,v] of store)if(k.startsWith(this.path+'/')&&k.split('/').length===this.path.split('/').length+1&&this.filters.every(([a,b])=>v[a]===b)){const ref=new Ref(k);if(!this.after||ref.id>this.after)docs.push(await ref.get());}docs=docs.slice(0,this.max);return {docs,size:docs.length};}}
let notifications=0;
const db={collection:n=>new Col(n),runTransaction:async f=>{const writes=[];let w=false;const res=await f({get:r=>{assert(!w,'read after write');return r.get();},create:(r,v)=>{w=true;assert(!store.has(r.path));writes.push([r.path,v]);},set:(r,v)=>{w=true;writes.push([r.path,v]);}});for(const [k,v] of writes)store.set(k,clone(v));return res;}};
const {run,normalize,photos}=service({db,HttpsError,timestamp:()=>new Date().toISOString(),notify:async()=>{notifications++;}});
const setup=(p,c,u,role='client_owner',status='active')=>{store.set('properties/'+p,{clientId:c,status:'active',name:p});store.set('clients/'+c,{status});store.set('clientUsers/'+u,{active:true,userId:u,clientId:c,accessLevel:role});return {auth:{uid:u,token:{role,clientIds:[c]}}};};
const a=setup('p1','c1','u1'),b=setup('p2','c2','u2'),inactive=setup('p3','c3','u3','client_owner','inactive'),viewer=setup('p4','c4','u4','client_viewer');
const admin={auth:{uid:'staff',token:{role:'staff_admin'}}},field={auth:{uid:'field',token:{role:'field_staff'}}};
const values={type:'Food plot planting',date:'2025-12-01',acres:1,landownerExpenseCents:2345,area:'Plot',details:'Seed planted',practiceDetails:'oats',layerId:'layer1'};
store.set('arcgisMaps/layer1',{propertyId:'p1',clientId:'c1',active:true,clientVisible:true,title:'Plot 1'});
store.set('arcgisMaps/private',{propertyId:'p1',clientId:'c1',active:true,clientVisible:false,title:'Private'});
const submit={action:'submit',propertyId:'p1',id:'abc',values};
const invoke=(action,ctx=admin,extra={})=>run({action,propertyId:'p1',id:'abc',...extra},ctx);
const fail=(p,code)=>assert.rejects(p,e=>e.code===code);
(async()=>{
 await fail(run(submit,{}),'unauthenticated');await fail(run(submit,b),'permission-denied');
 await fail(run({...submit,propertyId:'p3'},inactive),'permission-denied');await fail(run({...submit,propertyId:'p4'},viewer),'permission-denied');
 await fail(run({...submit,values:{...values,layerId:'private'}},a),'permission-denied');
 await fail(run({...submit,values:{...values,acres:-1}},a),'invalid-argument');assert.throws(()=>normalize({...values,date:'2025-02-30'}));assert.throws(()=>photos(['garbage']));
 await run(submit,a);assert.equal(notifications,1);assert.equal(store.has('approvedLandownerActivities/abc'),false);
 assert.equal((await run(submit,a)).duplicate,true);assert.equal(notifications,1);
 await fail(invoke('detail',b),'permission-denied');await fail(invoke('review',a,{version:1,decision:'approve',values}),'permission-denied');await fail(invoke('review',field,{version:1,decision:'approve',values}),'permission-denied');
 await invoke('review',admin,{version:1,decision:'save_draft',values:{...values,details:'Private correction',layerId:'private'},note:'Private note'});
 let owner=await invoke('detail',a);assert.equal(owner.item.values.details,'Seed planted');assert.equal(owner.item.staffDraft,undefined);assert.equal(owner.history.length,1);
 await fail(invoke('review',admin,{version:1,decision:'approve',values}),'failed-precondition');
 await fail(invoke('review',admin,{version:2,decision:'approve',values:{...values,layerId:'private'}}),'permission-denied');
 await invoke('review',admin,{version:2,decision:'clarify',note:'Confirm seed rate'});
 await invoke('revise',a,{version:3,values:{...values,details:'Confirmed seed rate'}});assert.equal(notifications,2);
 assert.equal((await invoke('queue')).items.length,1);
 await invoke('review',admin,{version:4,decision:'approve',values:{...values,acres:2},note:'Verified'});
 const official=store.get('approvedLandownerActivities/abc');assert.equal(official.values.acres,2);assert.equal(official.values.landownerExpenseCents,2345);assert.equal(official.source,'landowner');
 owner=await invoke('detail',a);assert.equal(owner.history[0].values.acres,1);assert.equal(owner.item.status,'approved');
 await fail(invoke('review',admin,{version:5,decision:'approve',values}),'failed-precondition');assert.equal((await invoke('queue')).items.length,0);
 await run({...submit,id:'reject'},a);await invoke('review',admin,{id:'reject',version:1,decision:'reject',note:'Duplicate report'});assert(!store.has('approvedLandownerActivities/reject'));
 assert.equal((await invoke('list',a)).items.length,2);assert(![...store.keys()].some(k=>/^(budgets|projects|invoices|workRecords)\//.test(k)));
 const qa=setup('qa','qaClient','qaUser');store.get('clients/qaClient').qaOnly=true;store.get('properties/qa').qaOnly=true;
 await run({action:'submit',propertyId:'qa',id:'qaReport',values:{...values,layerId:null}},qa);
 assert(store.has('qaLandownerActivities/qaReport'));assert(!store.has('landownerActivities/qaReport'));
 assert.equal((await invoke('queue')).items.length,0);
 await run({action:'review',propertyId:'qa',id:'qaReport',version:1,decision:'approve',values:{...values,layerId:null}},admin);
 assert(store.has('qaApprovedLandownerActivities/qaReport'));assert(!store.has('approvedLandownerActivities/qaReport'));
 console.log('PASS QA-only submit, approval, queue isolation');
 console.log('PASS activity submission, auth, drafts, clarification, approval, immutable history, stale review, idempotency, rejection, GIS visibility and financial isolation (mock Firestore)');
})().catch(e=>{console.error(e);process.exitCode=1;});
