(function(){
'use strict';
const TYPES=['Food plot planting','Prescribed burning','Herbicide treatment','Timber thinning','Fertilization','Mowing / bush hogging','Firebreak maintenance','Wildlife observation','Road maintenance','Other'];
const DETAILS=['Seed blend, seeding rate and fertilizer','Burn unit and conditions observed','Product, application rate and method','Stand, contractor and work completed','Product and application rate','Equipment and coverage','Work performed and equipment','Species, count and observations','Road segment and repairs','Additional details'];
const statusLabel={pending:'Pending SHC review',clarification:'Information requested',approved:'Approved property record',rejected:'Not approved'};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const call=async data=>(await window.shcFunctions.httpsCallable('landownerActivity')(data)).data;
const btn=(text,cls='btn-primary')=>'<button type="button" class="btn '+cls+'">'+esc(text)+'</button>';
const field=(label,html)=>'<label style="display:grid;gap:5px;font-weight:600;font-size:14px">'+label+html+'</label>';
const input=(name,value='',attrs='')=>'<input name="'+name+'" value="'+esc(value)+'" '+attrs+' style="width:100%;padding:10px;border:1px solid #c7cfc3;border-radius:5px;font:inherit">';
const textarea=(name,value='',req='')=>'<textarea name="'+name+'" rows="3" maxlength="'+(name==='note'?1500:name==='practiceDetails'?1000:2500)+'" '+req+' style="width:100%;padding:10px;font:inherit;border:1px solid #c7cfc3;border-radius:5px">'+esc(value)+'</textarea>';
const panel=(title,body)=>'<section class="panel" style="margin-bottom:18px"><div class="panel-header"><h2>'+esc(title)+'</h2></div><div class="panel-body-p">'+body+'</div></section>';
const money=v=>v==null?'Not reported':'$'+(v/100).toFixed(2);
const dateNow=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
function select(name,options,value){return '<select name="'+name+'" style="width:100%;padding:10px;font:inherit;border:1px solid #c7cfc3;border-radius:5px">'+options.map(o=>'<option value="'+esc(o[0])+'" '+(o[0]===value?'selected':'')+'>'+esc(o[1])+'</option>').join('')+'</select>';}
function formValues(form){const e=form.elements;return {type:e.type.value,date:e.date.value,area:e.area.value,layerId:e.layerId.value||null,acres:e.acres.value===''?null:Number(e.acres.value),landownerExpenseCents:e.expense.value===''?null:Math.round(Number(e.expense.value)*100),details:e.details.value,practiceDetails:e.practiceDetails.value};}
function formHTML(v,layers,photos,disabled=false){
 v=v||{};let opts=[['','No mapped area / enter area below'],...layers.map(m=>[m.id,m.title])];
 if(v.layerId&&!layers.some(m=>m.id===v.layerId))opts.push([v.layerId,(v.layerTitle||'Previous layer')+' (no longer available; select another)']);
 return '<form class="shc-activity-form"><fieldset '+(disabled?'disabled':'')+' style="border:0;padding:0;min-width:0;display:grid;gap:14px">'+
 '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:14px">'+field('Activity type',select('type',TYPES.map(t=>[t,t]),v.type||TYPES[0]))+
 field('Date completed',input('date',v.date||dateNow(),'type="date" required max="'+dateNow()+'"'))+
 field('Mapped management area',select('layerId',opts,v.layerId||''))+field('Area / location notes',input('area',v.area,'maxlength="200" placeholder="e.g. east stand"'))+
 field('Acres treated (optional)',input('acres',v.acres,'type="number" min="0" max="1000000" step="any"'))+
 field('Landowner expense ($, optional)',input('expense',v.landownerExpenseCents==null?'':(v.landownerExpenseCents/100).toFixed(2),'type="number" min="0" max="10000000" step=".01"'))+'</div>'+
 field('What was done?',textarea('details',v.details,'required'))+
 '<label style="display:grid;gap:5px;font-weight:600;font-size:14px"><span data-practice>'+esc(DETAILS[TYPES.indexOf(v.type||TYPES[0])])+'</span>'+textarea('practiceDetails',v.practiceDetails)+'</label>'+
 (photos?field('Field photos (up to 4; compressed for upload)','<input name="photos" type="file" accept="image/*" multiple style="max-width:100%">'):'')+
 '</fieldset><p style="font-size:12px">Expenses are landowner-reported only, not SHC invoices or revenue.</p><div data-actions></div><p role="status" data-status></p></form>';
}
function bindDynamic(form){form.elements.type.addEventListener('change',()=>{form.querySelector('[data-practice]').textContent=DETAILS[TYPES.indexOf(form.elements.type.value)];});}
async function jpeg(file){
 if(file.size>30*1024*1024)throw Error('Photo too large (30 MB maximum).');
 const image=await createImageBitmap(file);try{
  const canvas=document.createElement('canvas'), scale=Math.min(1,1400/Math.max(image.width,image.height));
  canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
  const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
  for(let q=.82;q>=.32;q-=.1){const s=canvas.toDataURL('image/jpeg',q).split(',')[1];if(s&&s.length<=420000)return s;}
  throw Error('Photo too detailed. Select a smaller image.');
 }finally{image.close();}
}
async function attach(form){const files=Array.from(form.elements.photos?.files||[]);if(files.length>4)throw Error('Choose up to four photos.');return Promise.all(files.map(jpeg));}
function summary(v){return '<dl style="display:grid;grid-template-columns: minmax(100px,1fr) 2fr;gap:8px;margin:12px 0">'+
 [['Activity',v.type],['Date',v.date],['Area',v.layerTitle||v.area||'Not specified'],['Location notes',v.area],['Acres',v.acres??'Not reported'],['Landowner expense',money(v.landownerExpenseCents)],['Details',v.details],['Practice details',v.practiceDetails]].map(([k,x])=>'<dt style="font-weight:600">'+esc(k)+'</dt><dd style="margin:0;white-space:pre-wrap;overflow-wrap:anywhere">'+esc(x)+'</dd>').join('')+'</dl>';}
function cards(items){return items.length?items.map(d=>'<article style="padding:14px 0;border-bottom:1px solid #ddd"><strong>'+esc(d.values.type)+'</strong> <span class="chip">'+esc(statusLabel[d.status]||d.status)+'</span><p>'+esc(d.propertyName)+' · '+esc(d.values.date)+' · '+esc(d.values.layerTitle||d.values.area||'Area not specified')+'</p><button class="btn btn-ghost" data-activity="'+esc(d.id)+'" data-property="'+esc(d.propertyId)+'">View report</button></article>').join(''):'<p>No activity reports here yet.</p>';}
async function allLayers(propertyId,staff){const a=staff?await window.shcApi.staff.getMapLayers(propertyId):await window.shcApi.getMaps(propertyId);return a.filter(m=>staff?m.active===true:m.clientVisible===true);}
async function detail(host,propertyId,id,staff,back){
 host.innerHTML=panel('Activity report','Loading…');
 try{
 const [result,layers]=await Promise.all([call({action:'detail',propertyId,id}),allLayers(propertyId,staff)]);
 if(!host.isConnected)return;
 const d=result.item, claims=(await window.shcFirebaseAuth.currentUser.getIdTokenResult()).claims;
 host.innerHTML=panel(d.values.type,'<button class="btn btn-ghost" data-back>Back</button><p><strong>'+esc(statusLabel[d.status])+'</strong></p>'+summary(d.values)+(d.reviewNote?'<p><strong>SHC response:</strong> '+esc(d.reviewNote)+'</p>':'')+
 '<div data-photos>'+d.photoIds.map(p=>'<button class="btn btn-ghost" data-photo="'+esc(p)+'">View photo</button>').join(' ')+'</div>')+
 (staff&&['super_admin','staff_admin'].includes(claims.role)&&d.status==='pending'?panel('Review and correct',formHTML(d.staffDraft?.values||d.values,layers,false)+'<p>Private draft corrections remain hidden until approval. Approval can only associate published GIS layers.</p>'):'')+
 (!staff&&claims.role==='client_owner'&&d.submitterUid===window.shcFirebaseAuth.currentUser.uid&&d.status==='clarification'?panel('Respond to SHC',formHTML(d.values,layers,true)):'')+
 panel('Submission and decision history',result.history.map(h=>'<details style="margin:10px 0"><summary>Revision '+esc(h.version)+' · '+esc(h.action.replaceAll('_',' '))+'</summary>'+summary(h.values)+(h.note?'<p>'+esc(h.note)+'</p>':'')+'</details>').join(''));
 host.querySelector('[data-back]').onclick=back;
 host.querySelectorAll('[data-photo]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{const r=await call({action:'photo',propertyId,id,photoId:b.dataset.photo});const img=document.createElement('img');img.src='data:image/jpeg;base64,'+r.jpeg;img.alt='Submitted field photograph';img.style.cssText='display:block;max-width:100%;max-height:500px;margin:10px 0';b.replaceWith(img);}catch(e){b.disabled=false;b.textContent=e.message;}});
 const f=host.querySelector('form');if(!f)return;bindDynamic(f);const actions=f.querySelector('[data-actions]');
 if(staff){actions.innerHTML=field('Review notes / clarification request',textarea('note',d.staffDraft?.note||''))+'<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">'+['save_draft','approve','clarify','reject'].map((x,i)=>'<button type="button" class="btn '+(x==='approve'?'btn-primary':'btn-ghost')+'" data-decision="'+x+'">'+['Save private corrections','Approve official record','Request clarification','Reject'][i]+'</button>').join('')+'</div>';
 actions.querySelectorAll('[data-decision]').forEach(b=>b.onclick=async()=>{const decision=b.dataset.decision;if(['approve','save_draft'].includes(decision)&&!f.reportValidity())return;if(decision==='approve'&&!confirm('Approve this as a permanent property management record?'))return;await perform(f,async()=>call({action:'review',propertyId,id,version:d.version,decision,values:formValues(f),note:f.elements.note.value}),()=>detail(host,propertyId,id,staff,back));});
 }else{actions.innerHTML='<button type="submit" class="btn btn-primary">Resubmit for review</button>';f.onsubmit=e=>{e.preventDefault();perform(f,async()=>call({action:'revise',propertyId,id,version:d.version,values:formValues(f),photos:await attach(f)}),back);};}
 }catch(e){host.innerHTML=panel('Activity report',esc(e.message)+'<p><button class="btn btn-ghost" data-back>Back</button></p>');host.querySelector('[data-back]').onclick=back;}
}
async function perform(f,fn,done){const buttons=[...f.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);const s=f.querySelector('[data-status]');s.textContent='Saving…';try{await fn();s.textContent='Saved.';await done();}catch(e){s.textContent='Not saved: '+e.message;buttons.forEach(b=>b.disabled=false);}}
async function owner(host,propertyId,preview,api){
 host.innerHTML=panel('Report an activity','Loading…');
 try{
 const [r,layers]=await Promise.all([preview?Promise.resolve({items:[],canSubmit:false}):call({action:'list',propertyId}),api.getMaps(propertyId)]);
 if(!host.isConnected)return;
 host.innerHTML=panel('Report an activity',preview?'<p><strong>Staff preview — submission disabled.</strong> The landowner can complete this form after activation.</p>'+formHTML(null,layers,true,true):r.canSubmit?'<p>Tell SHC about completed work. Nothing enters the official record until approved.</p>'+formHTML(null,layers,true):'<p>Your account has view-only access.</p>')+
 panel('Property activity history','<div data-items>'+cards(r.items)+'</div><div data-more></div>');
 const f=host.querySelector('form');if(f){bindDynamic(f);f.querySelector('[data-actions]').innerHTML='<button type="submit" class="btn btn-primary" '+(preview?'disabled':'')+'>Submit for SHC review</button>';const id=crypto.randomUUID();f.onsubmit=e=>{e.preventDefault();if(preview)return;perform(f,async()=>call({action:'submit',propertyId,id,values:formValues(f),photos:await attach(f)}),()=>owner(host,propertyId,preview,api));};}
 const back=()=>owner(host,propertyId,preview,api);bindCards(host,false,back);
 paged(host,r,{action:'list',propertyId},false,back);
 }catch(e){host.innerHTML=panel('Activity reporting',esc(e.message));}
}
function bindCards(host,staff,back){host.querySelectorAll('[data-activity]').forEach(b=>b.onclick=()=>detail(host,b.dataset.property,b.dataset.activity,staff,back));}
function paged(host,r,query,staff,back){const more=host.querySelector('[data-more]');if(!more)return;more.innerHTML=r.next?btn('Load more','btn-ghost'):'';if(r.next)more.querySelector('button').onclick=async e=>{e.target.disabled=true;try{const next=await call({...query,cursor:r.next});if(!host.isConnected)return;host.querySelector('[data-items]').insertAdjacentHTML('beforeend',cards(next.items));bindCards(host,staff,back);paged(host,next,query,staff,back);}catch(err){e.target.disabled=false;more.append(document.createTextNode(err.message));}};}
async function staff(host,initial=''){
 host.innerHTML=panel('Landowner activity review','Loading…');
 try{const props=await window.shcApi.staff.getAllProperties();if(!host.isConnected)return;
 host.innerHTML=panel('Landowner activity review','<p>Review incoming reports or choose a property to view its complete activity history.</p>'+field('Review queue / property',select('property',[['','All pending reports'],...props.map(p=>[p.id,p.name+' — '+(p.clients?.display_name||'')])],initial))+'<div data-items>Loading…</div><div data-more></div>');
 const sel=host.querySelector('select');
 const load=async()=>{const selected=sel.value,query=selected?{action:'list',propertyId:selected}:{action:'queue'};try{const r=await call(query);if(sel.value!==selected||!host.isConnected)return;host.querySelector('[data-items]').innerHTML=cards(r.items);const back=()=>staff(host,selected);bindCards(host,true,back);paged(host,r,query,true,back);}catch(e){host.querySelector('[data-items]').textContent=e.message;}};
 sel.onchange=load;await load();
 }catch(e){host.innerHTML=panel('Landowner activity review',esc(e.message));}
}
window.shcActivity={owner,staff};
})();
