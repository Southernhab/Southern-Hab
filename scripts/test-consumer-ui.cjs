const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
(async()=>{
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try{
const page=await browser.newPage({viewport:{width:390,height:844}});
await page.goto('http://localhost:8765/');
const html=fs.readFileSync('portal/app/index.html','utf8').replace(/<script[\s\S]*?<\/script>/gi,'').replace(/<link[^>]*>/gi,'');
await page.setContent(html);
await page.addStyleTag({path:'portal/portal.css'});
await page.evaluate(()=>{
const slow=(x,ms)=>new Promise(r=>setTimeout(()=>r(x),ms));
window.calls=[];window.shcAuth={requireAuth:async()=>({claims:{role:'client_owner'},profile:{id:'u',firstName:'Test',lastName:'Owner',phone:'123'}}),isStaff:()=>false,isClient:()=>true,getClientIds:async()=>['c1','c2']};
window.shcDb={collection:()=>({doc:id=>({get:async()=>({exists:true,data:()=>({displayName:id})})})})};
const properties=[{id:'p1',name:'First property',clientId:'c1',acreage:10},{id:'p2',name:'Second property',clientId:'c2',acreage:20}];
window.shcApi={getMyProperties:async()=>properties,getPropertyOverview:id=>slow({property_name:id,acreage:10},250),getProjects:()=>slow([],100),getPropertySections:()=>slow([],50),getWorkHistory:async()=>[],getWildlifeSurveys:()=>slow([],180),getHarvestRecords:async()=>[],getBudgets:()=>slow([],180),getDocuments:(client,opts)=>{window.calls.push(['docs',client,opts.propertyId]);return slow([],50)},getMessages:client=>{window.calls.push(['messages',client]);return slow([],30)},getMaps:async()=>[],formatCurrency:v=>v==null?'-':'$'+v,formatDate:v=>v||'-',updateProfile:async f=>{window.calls.push(['profile',f]);await slow(null,150)},sendMessage:async f=>{window.calls.push(['send',f]);await slow(null,150)}};
window.shcGIS={render:()=>{}};
});
await page.addScriptTag({path:path.resolve('portal/app/app.js')});
await page.getByRole('heading',{name:'Overview',exact:true}).waitFor();
async function nav(section){await page.evaluate(s=>location.hash=s,section);}
await nav('wildlife');await page.waitForTimeout(20);await nav('account');await page.getByRole('heading',{name:'Account',exact:true}).waitFor();await page.waitForTimeout(350);assert.equal(await page.locator('#portal-content h1').textContent(),'Account');
await page.locator('#property-selector').selectOption('p2');await nav('reports');await page.getByRole('heading',{name:'Reports & Files',exact:true}).waitFor();assert((await page.evaluate(()=>window.calls)).some(x=>x[0]==='docs'&&x[1]==='c2'&&x[2]==='p2'));
await nav('account');await page.locator('#acc-phone').fill('');await page.getByRole('button',{name:'Save Changes'}).click();await page.getByText('Profile updated.').waitFor();assert((await page.evaluate(()=>window.calls)).some(x=>x[0]==='profile'&&x[1].phone===''));
await nav('messages');await page.getByRole('button',{name:'New Message'}).click();await page.locator('#c-subject').fill('Synthetic');await page.locator('#c-body').fill('Synthetic');await page.getByRole('button',{name:'Send Message'}).click();await page.getByRole('button',{name:'New Message'}).waitFor();assert.equal((await page.evaluate(()=>window.calls)).filter(x=>x[0]==='send').length,1);assert.equal((await page.evaluate(()=>window.calls)).find(x=>x[0]==='send')[1].clientId,'c2');
for(const section of ['overview','property','work','wildlife','plan','reports','messages','map','account']){await nav(section);await page.locator('#portal-content h1').waitFor();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Mobile overflow '+section);}
console.log('PASS mobile consumer routes, rapid navigation, multi-client properties, profile save and atomic message UI');
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
