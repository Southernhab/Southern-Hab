'use strict';
// All activity data is server-only under existing default-deny Firestore rules.
module.exports = function activityService({db, HttpsError, timestamp, notify}) {
  const types = ['Food plot planting','Prescribed burning','Herbicide treatment','Timber thinning','Fertilization','Mowing / bush hogging','Firebreak maintenance','Wildlife observation','Road maintenance','Other'];
  const deny = () => { throw new HttpsError('permission-denied','Activity access denied.'); };
  const bad = msg => { throw new HttpsError('invalid-argument',msg); };
  const conflict = () => { throw new HttpsError('failed-precondition','This report has changed. Reload before proceeding.'); };
  const id = v => { if(typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(v)) bad('Invalid identifier.'); return v; };
  const str = (v,n,required=false) => { if(v==null) v=''; if(typeof v!=='string'||v.length>n||(required&&!v.trim())) bad('Missing or invalid text.'); return v.trim(); };
  const number = (v,max,integer=false) => { if(v==null||v==='')return null; if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>max||(integer&&!Number.isInteger(v)))bad('Invalid numeric value.'); return v; };
  const adminRole = r => ['super_admin','staff_admin'].includes(r);
  const staffRole = r => adminRole(r)||r==='field_staff';
  const collection = db.collection('landownerActivities');
  const scopedCollection = s => s.qaOnly ? db.collection('qaLandownerActivities') : collection;
  function normalize(d) {
    if(!d || !types.includes(d.type))bad('Choose an activity type.');
    const date=str(d.date,10,true);
    const parsed=new Date(date+'T00:00:00Z');
    // US date boundary allows current local date even just across UTC midnight.
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(+parsed)||parsed.toISOString().slice(0,10)!==date||date<'1900-01-01'||+parsed>Date.now()+86400000)bad('Enter a valid completed date.');
    return {type:d.type,date,acres:number(d.acres,1000000),landownerExpenseCents:number(d.landownerExpenseCents,1000000000,true),area:str(d.area,200),layerId:d.layerId?id(d.layerId):null,details:str(d.details,2500,true),practiceDetails:str(d.practiceDetails,1000)};
  }
  function photos(v) {
    if(v==null)return [];
    if(!Array.isArray(v)||v.length>4)bad('Attach at most four photos.');
    return v.map(p=>{
      if(typeof p!=='string'||p.length>420000||!/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(p))bad('Invalid or oversized JPEG photo.');
      const b=Buffer.from(p,'base64');
      if(b.length<4||b[0]!==255||b[1]!==216||b[b.length-2]!==255||b[b.length-1]!==217||b.toString('base64')!==p)bad('Invalid JPEG photo.');
      return p;
    });
  }
  async function scope(reader,propertyId,ctx,write=false) {
    const role=ctx.auth.token.role, uid=ctx.auth.uid;
    const property=await reader.get(db.collection('properties').doc(id(propertyId)));
    if(!property.exists)deny();
    const p=property.data();
    const qaOnly=p.qaOnly===true;
    if(qaOnly) {
      const qaClient=await reader.get(db.collection('clients').doc(p.clientId));
      if(!qaClient.exists||qaClient.data().qaOnly!==true)deny();
    }
    if(staffRole(role)) { if(write&&!adminRole(role))deny();return {propertyId,clientId:p.clientId,propertyName:p.name||'Property',...(qaOnly?{qaOnly:true}:{})}; }
    if(!['client_owner','client_viewer'].includes(role)||write&&role!=='client_owner'||!Array.isArray(ctx.auth.token.clientIds)||!ctx.auth.token.clientIds.includes(p.clientId)||p.status!=='active')deny();
    const client=await reader.get(db.collection('clients').doc(p.clientId));
    const members=await reader.get(db.collection('clientUsers').where('userId','==',uid).where('clientId','==',p.clientId));
    if(!client.exists||client.data().status!=='active'||!members.docs.some(m=>m.data().active===true&&m.data().accessLevel===role))deny();
    return {propertyId,clientId:p.clientId,propertyName:p.name||'Property',...(qaOnly?{qaOnly:true}:{})};
  }
  async function link(reader,data,s,staff) {
    if(!data.layerId)return {...data,layerTitle:null};
    let m=await reader.get(db.collection('arcgisMaps').doc(data.layerId));
    if(!m.exists||m.data().propertyId!==s.propertyId||m.data().clientId!==s.clientId||m.data().active!==true||(!staff&&m.data().clientVisible!==true))deny();
    return {...data,layerTitle:str(m.data().title||'Management area',200)};
  }
  const publicRecord = (d,staff) => {
    const {staffDraft,...rest}=d;
    return staff?d:rest;
  };
  function checkRecord(s,d) { if(d.propertyId!==s.propertyId||d.clientId!==s.clientId)deny(); }
  async function run(data,ctx) {
    if(!ctx.auth)throw new HttpsError('unauthenticated','Sign in first.');
    data=data||{};
    const role=ctx.auth.token.role, uid=ctx.auth.uid, staff=staffRole(role);
    const direct={get:ref=>ref.get()};
    const action=data.action;
    if(action==='queue') {
      if(!staff)deny();
      let q=collection.where('status','==','pending');
      if(data.cursor)q=q.startAfter(await collection.doc(id(data.cursor)).get());
      const snap=await q.limit(51).get();
      return {items:snap.docs.slice(0,50).map(x=>({id:x.id,...publicRecord(x.data(),true)})),next:snap.size>50?snap.docs[49].id:null};
    }
    if(action==='list') {
      const s=await scope(direct,data.propertyId,ctx);
      const collection=scopedCollection(s);
      let q=collection.where('propertyId','==',s.propertyId);
      if(data.cursor){const cursor=await collection.doc(id(data.cursor)).get();if(!cursor.exists)bad('Invalid cursor.');checkRecord(s,cursor.data());q=q.startAfter(cursor);}
      const snap=await q.limit(51).get();
      return {items:snap.docs.slice(0,50).filter(x=>x.data().clientId===s.clientId).map(x=>({id:x.id,...publicRecord(x.data(),staff)})),next:snap.size>50?snap.docs[49].id:null,canSubmit:role==='client_owner',canReview:adminRole(role)};
    }
    if(action==='detail'||action==='photo'){
      const s=await scope(direct,data.propertyId,ctx);
      const ref=scopedCollection(s).doc(id(data.id)), doc=await ref.get();
      if(!doc.exists)deny();checkRecord(s,doc.data());
      if(action==='photo'){
        const p=await ref.collection('photos').doc(id(data.photoId)).get();
        if(!p.exists)deny();return {jpeg:p.data().jpeg};
      }
      const history=await ref.collection('history').orderBy('version').get();
      return {item:{id:ref.id,...publicRecord(doc.data(),staff)},history:history.docs.map(x=>x.data()).filter(x=>staff||x.action!=='save_draft')};
    }
    if(!['submit','revise','review'].includes(action))bad('Invalid action.');
    if(action==='review'?!adminRole(role):role!=='client_owner')deny();
    const result=await db.runTransaction(async tx=>{
      const s=await scope(tx,data.propertyId,ctx,true);
      const ref=scopedCollection(s).doc(id(data.id));
      const existing=await tx.get(ref);
      let current=existing.exists?existing.data():null;
      if(current)checkRecord(s,current);
      if(action==='submit'&&current){
        if(current.submitterUid===uid)return {id:ref.id,duplicate:true};
        deny();
      }
      if(action!=='submit'&&(!current||data.version!==current.version))conflict();
      let values, status, note='', version=current?current.version+1:1, photoIds=[], uploaded=[];
      if(action==='submit'||action==='revise'){
        if(action==='revise'&&(current.status!=='clarification'||current.submitterUid!==uid))deny();
        values=await link(tx,normalize(data.values),s,false);
        uploaded=photos(data.photos);
        photoIds=(current?current.photoIds:[]).concat(uploaded.map((_,i)=>version+'_'+i));
        if(photoIds.length>12||version>100)bad('Report limit reached. Contact SHC.');
        status='pending';
      }else{
        if(current.status!=='pending')conflict();
        if(!['approve','clarify','reject','save_draft'].includes(data.decision))bad('Choose a review decision.');
        note=str(data.note,1500,data.decision==='clarify'||data.decision==='reject');
        values=data.decision==='approve'||data.decision==='save_draft'?await link(tx,normalize(data.values),s,data.decision==='save_draft'):current.values;
        photoIds=current.photoIds;
        status={approve:'approved',clarify:'clarification',reject:'rejected',save_draft:'pending'}[data.decision];
      }
      const at=timestamp(), entry={version,action:action==='review'?data.decision:action,actorUid:uid,at,values,note,photoIds};
      const record={...s,submitterUid:current?current.submitterUid:uid,version,status,values:action==='review'&&data.decision==='save_draft'?current.values:values,photoIds,createdAt:current?current.createdAt:at,updatedAt:at,reviewNote:action==='review'&&data.decision!=='save_draft'?note:'',staffDraft:action==='review'&&data.decision==='save_draft'?{values,note}:null};
      if(action==='submit') tx.create(ref,record);else tx.set(ref,record);
      tx.create(ref.collection('history').doc(String(version)),entry);
      uploaded.forEach((jpeg,i)=>tx.create(ref.collection('photos').doc(version+'_'+i),{jpeg,createdAt:at}));
      if(status==='approved')tx.create(db.collection(s.qaOnly?'qaApprovedLandownerActivities':'approvedLandownerActivities').doc(ref.id),{...s,activityId:ref.id,values,photoIds,source:'landowner',submittedBy:record.submitterUid,approvedBy:uid,approvedAt:at,reviewNote:note});
      return {id:ref.id,status,duplicate:false,...(s.qaOnly?{qaOnly:true}:{})};
    });
    if(!result.duplicate&&['submit','revise'].includes(action))await notify(result.qaOnly?'QA TEST activity awaiting review':'Landowner activity awaiting review','A landowner submitted an activity. Sign in to SHC administration to review it. No property information is included in this email.');
    return result;
  }
  return {run, normalize, photos};
};
