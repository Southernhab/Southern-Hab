const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),zlib=require('node:zlib');
require('../portal/lib/gis.js');
const gis=globalThis.shcGIS;
const point={type:'Point',coordinates:[-87.8,31,3]};
test('normalizes coordinates and removes unreviewed imported properties',()=>{
 const out=gis.validate({type:'Feature',properties:{name:'Unit A',privateNotes:'secret'},geometry:point});
 assert.deepEqual(out.features[0],{type:'Feature',properties:{name:'Unit A'},geometry:{type:'Point',coordinates:[-87.8,31]}});
});
test('supports closed polygons, holes, lines, points and multi geometries',()=>{
 const ring=[[-87,31],[-87,31.01],[-87.01,31.01],[-87,31]];
 const g=gis.validate({type:'GeometryCollection',geometries:[point,{type:'Polygon',coordinates:[ring]},{type:'MultiLineString',coordinates:[[ring[0],ring[1]]]}]});
 assert.equal(g.features[0].geometry.geometries.length,3);
});
test('rejects invalid coordinates, empty and nonclosed boundaries, projected CRS and huge geometry',()=>{
 for(const bad of [{type:'Point',coordinates:[99999,31]},{type:'Point',coordinates:[null,31]},{type:'Polygon',coordinates:[[[0,0],[1,1],[0,1],[1,0]]]},{type:'FeatureCollection',features:[]},{...point,crs:{}},{type:'MultiPoint',coordinates:Array.from({length:30001},()=>[0,0])}])assert.throws(()=>gis.validate(bad));
});
test('GeoJSON file import is normalized',async()=>{
 const file=new Blob([JSON.stringify(point)]);Object.defineProperty(file,'name',{value:'test.geojson'});
 assert.equal((await gis.parse(file)).features.length,1);
});
function zip(text,compress=true){
 const name=Buffer.from('doc.kml'),raw=Buffer.from(text),body=compress?zlib.deflateRawSync(raw):raw, method=compress?8:0;
 const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(method,8);local.writeUInt32LE(body.length,18);local.writeUInt32LE(raw.length,22);local.writeUInt16LE(name.length,26);
 const dir=Buffer.alloc(46);dir.writeUInt32LE(0x02014b50);dir.writeUInt16LE(method,10);dir.writeUInt32LE(body.length,20);dir.writeUInt32LE(raw.length,24);dir.writeUInt16LE(name.length,28);
 const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(dir.length+name.length,12);end.writeUInt32LE(local.length+name.length+body.length,16);
 const all=Buffer.concat([local,name,body,dir,name,end]);return all.buffer.slice(all.byteOffset,all.byteOffset+all.byteLength);
}
test('KMZ stored and deflated entry extraction; malformed input rejected',async()=>{
 const kml='<kml><Placemark><Point><coordinates>-87,31</coordinates></Point></Placemark></kml>';
 assert.equal(await gis.unzipKml(zip(kml,false)),kml);
 assert.equal(await gis.unzipKml(zip(kml,true)),kml);
 await assert.rejects(gis.unzipKml(new ArrayBuffer(25)));
});
test('GIS reads filter client visibility and active; drafts stored private; preview scopes property',()=>{
 const code=fs.readFileSync(path.join(__dirname,'../portal/lib/api.js'),'utf8');
 assert.match(code,/collection\('arcgisMaps'\)\s*\.where\('propertyId', '==', propertyId\)\s*\.where\('clientVisible', '==', true\)\s*\.where\('active', '==', true\)/);
 assert.match(code,/active:true,clientVisible:false,createdAt:now/);
 assert.match(code,/getMaps: async function \(id\) \{\s*scopeProperty\(id\);/);
 assert.match(code,/snap.data\(\).propertyId!==propertyId/);
});
