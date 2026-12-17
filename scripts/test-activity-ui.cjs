const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const path=require('node:path');
(async()=>{
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
try{
const page=await browser.newPage({viewport:{width:390,height:844}});
await page.goto('http://localhost:8765/'); 
await page.setContent('<main id="root" style="width:100%;max-width:700px"></main><style>*{box-sizing:border-box}body{margin:6px}button{padding:10px}</style>');
await page.evaluate(()=>{
 window.calls=[];window.role='client_owner';window.status='pending';window.item=null;
 window.shcFirebaseAuth={currentUser:{uid:'owner',getIdTokenResult:async()=>({claims:{role:window.role}})}};
 window.shcApi={getMaps:async()=>[{id:'plot',title:'Food plot',clientVisible:true}],staff:{getMapLayers:async()=>[{id:'plot',title:'Food plot',active:true,clientVisible:true}],getAllProperties:async()=>[{id:'p',name:'Property'}]}};
 window.shcFunctions={httpsCallable:()=>async d=>{window.calls.push(d);if(d.action==='submit'){window.item={id:d.id,propertyId:'p',propertyName:'Property',values:d.values,status:'pending',version:1,photoIds:[],submitterUid:'owner'};return {data:{ok:true}};} if(d.action==='review'){window.item.status=d.decision==='approve'?'approved':'clarification';return {data:{ok:true}};}if(d.action==='detail')return {data:{item:window.item,history:[]}};return {data:{items:window.item?[window.item]:[],canSubmit:true}};}};
});
await page.addScriptTag({path:path.resolve(__dirname,'../portal/lib/activity.js')});
await page.evaluate(()=>window.shcActivity.owner(document.querySelector('#root'),'p',true,window.shcApi));
assert(await page.getByRole('button',{name:'Submit for SHC review'}).isDisabled());assert.equal(await page.evaluate(()=>window.calls.length),0);
await page.evaluate(()=>window.shcActivity.owner(document.querySelector('#root'),'p',false,window.shcApi));
await page.locator('[name=type]').selectOption('Herbicide treatment');assert.equal(await page.locator('[data-practice]').textContent(),'Product, application rate and method');
await page.locator('[name=layerId]').selectOption('plot');await page.locator('[name=acres]').fill('1.25');await page.locator('[name=expense]').fill('35.29');await page.locator('[name=details]').fill('Synthetic UI test only');
await page.getByRole('button',{name:'Submit for SHC review'}).click();await page.getByRole('button',{name:'View report'}).waitFor();
const submit=await page.evaluate(()=>window.calls.find(d=>d.action==='submit'));assert.equal(submit.values.landownerExpenseCents,3529);assert.equal(submit.values.layerId,'plot');
assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'mobile content overflows viewport');
await page.evaluate(()=>{window.role='staff_admin';return window.shcActivity.staff(document.querySelector('#root'));});
await page.getByRole('button',{name:'View report'}).click();
await page.getByRole('button',{name:'Approve official record'}).waitFor();
page.on('dialog',d=>d.accept());await page.getByRole('button',{name:'Approve official record'}).click();await page.getByText('Approved property record',{exact:true}).waitFor();
assert.equal(await page.evaluate(()=>window.calls.find(d=>d.action==='review').decision),'approve');
console.log('PASS mobile reporting, read-only preview, dynamic fields, GIS association, expense conversion, staff review and approval (mock backend)');
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
