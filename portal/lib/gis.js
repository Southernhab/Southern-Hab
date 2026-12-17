// SHC GIS: normalize imported vector data before storing or displaying it.
(function(root) {
  'use strict';
  const MAX_BYTES = 700000, MAX_POINTS = 30000, MAX_FILE = 5 * 1024 * 1024;
  const TYPES = {
    boundary:['Property boundary','#f8d65b'], timber:['Timber stands','#31a66e'],
    burn:['Burn units','#f28c35'], firebreak:['Firebreaks / access roads','#e8e8e8'],
    foodplot:['Food plots','#a7e05e'], cogongrass:['Cogongrass / treatment areas','#e85c69'],
    tortoise:['Gopher tortoise observations','#a99bff'], activity:['Management activities','#55bdf0'],
    other:['Other GIS layer','#f5f5f5']
  };
  function validate(input) {
    let count=0;
    function pos(p) {
      if (!Array.isArray(p) || p.length < 2 || !p.slice(0,2).every(Number.isFinite) ||
          Math.abs(p[0])>180 || Math.abs(p[1])>85.051129) throw Error('Coordinates must use WGS84 longitude/latitude in degrees.');
      if (++count>MAX_POINTS) throw Error('Too many vertices; simplify or split this layer.');
      return p.slice(0,2);
    }
    function list(a,fn,min) {
      if (!Array.isArray(a) || a.length<min) throw Error('Invalid or empty geometry.');
      return a.map(fn);
    }
    const line=a=>list(a,pos,2);
    const ring=a=>{let r=list(a,pos,4); if(r[0][0]!==r.at(-1)[0]||r[0][1]!==r.at(-1)[1]) throw Error('Polygon rings must be closed.'); return r;};
    const poly=a=>list(a,ring,1);
    const geom=(g,depth=0)=>{
      if(!g||depth>8) throw Error('Invalid geometry.');
      const f={Point:pos,MultiPoint:a=>list(a,pos,1),LineString:line,MultiLineString:a=>list(a,line,1),Polygon:poly,MultiPolygon:a=>list(a,poly,1)};
      if(g.type==='GeometryCollection') return {type:g.type,geometries:list(g.geometries,x=>geom(x,depth+1),1)};
      if(!Object.hasOwn(f,g.type)) throw Error('Unsupported geometry: '+g.type);
      return {type:g.type,coordinates:f[g.type](g.coordinates)};
    };
    if(input?.crs) throw Error('Re-export as WGS84 (EPSG:4326) GeoJSON without a custom CRS.');
    const features=input?.type==='FeatureCollection'?input.features:input?.type==='Feature'?[input]:[{type:'Feature',geometry:input}];
    if(!Array.isArray(features)||!features.length||features.length>3000) throw Error('A layer must contain 1–3,000 features.');
    const result={type:'FeatureCollection',features:features.map(f=>{
      if(f?.type!=='Feature') throw Error('Invalid GeoJSON feature.');
      const n=f.properties?.name ?? f.properties?.Name ?? f.properties?.title;
      return {type:'Feature',properties:{name:typeof n==='string'?n.slice(0,160):''},geometry:geom(f.geometry)};
    })};
    if(new TextEncoder().encode(JSON.stringify(result)).length>MAX_BYTES) throw Error('Layer exceeds 700 KB after normalization. Simplify or split it.');
    return result;
  }
  function kml(text) {
    if(/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error('KML external entities are not supported.');
    const doc=new DOMParser().parseFromString(text,'application/xml');
    if(doc.getElementsByTagName('parsererror').length||doc.documentElement.localName!=='kml') throw Error('Invalid KML document.');
    const children=(n,name)=>Array.from(n?.children||[]).filter(e=>e.localName===name);
    const first=(n,name)=>children(n,name)[0];
    function coords(n){return (first(n,'coordinates')?.textContent||'').trim().split(/\s+/).filter(Boolean).map(s=>s.split(',').slice(0,2).map(x=>x.trim()===''?NaN:Number(x)));}
    function geometry(n) {
      switch(n.localName){
        case 'Point': return {type:'Point',coordinates:coords(n)[0]};
        case 'LineString': return {type:'LineString',coordinates:coords(n)};
        case 'Polygon': return {type:'Polygon',coordinates:[coords(first(first(n,'outerBoundaryIs'),'LinearRing')),...children(n,'innerBoundaryIs').map(b=>coords(first(b,'LinearRing')))]};
        case 'MultiGeometry': return {type:'GeometryCollection',geometries:Array.from(n.children).map(geometry).filter(Boolean)};
        default:return null;
      }
    }
    if(doc.getElementsByTagNameNS('*','NetworkLink').length||doc.getElementsByTagNameNS('*','GroundOverlay').length||doc.getElementsByTagNameNS('*','Track').length) throw Error('Export vector placemarks, not network links, image overlays or tracks.');
    const features=Array.from(doc.getElementsByTagNameNS('*','Placemark')).map(p=>{
      const g=Array.from(p.children).map(geometry).filter(Boolean);
      if(!g.length) throw Error('A KML placemark has no supported vector geometry.');
      return {type:'Feature',properties:{name:first(p,'name')?.textContent||''},geometry:g.length===1?g[0]:{type:'GeometryCollection',geometries:g}};
    });
    return validate({type:'FeatureCollection',features});
  }
  async function unzipKml(buffer){
    const a=new Uint8Array(buffer), v=new DataView(buffer);
    if(a.length>MAX_FILE||a.length<22) throw Error('Invalid or oversized KMZ.');
    let end=-1;
    for(let i=a.length-22;i>=Math.max(0,a.length-65557);i--) if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===a.length){end=i;break;}
    if(end<0||v.getUint16(end+4,true)||v.getUint16(end+6,true)) throw Error('Invalid or multi-part KMZ.');
    let offset=v.getUint32(end+16,true), entries=v.getUint16(end+10,true), found=[];
    if(entries>200) throw Error('KMZ contains too many files.');
    for(let i=0;i<entries;i++){
      if(offset+46>end||v.getUint32(offset,true)!==0x02014b50) throw Error('Invalid KMZ directory.');
      const n=v.getUint16(offset+28,true), x=v.getUint16(offset+30,true), c=v.getUint16(offset+32,true);
      if(offset+46+n+x+c>end) throw Error('Invalid KMZ directory.');
      const name=new TextDecoder().decode(a.subarray(offset+46,offset+46+n));
      if(/\.kml$/i.test(name)) found.push({flags:v.getUint16(offset+8,true),method:v.getUint16(offset+10,true),size:v.getUint32(offset+24,true),compressed:v.getUint32(offset+20,true),local:v.getUint32(offset+42,true)});
      offset+=46+n+x+c;
    }
    if(found.length!==1) throw Error('KMZ must contain exactly one KML document.');
    const f=found[0], p=f.local;
    if(f.flags&1||f.size>MAX_FILE||p+30>a.length||v.getUint32(p,true)!==0x04034b50) throw Error('Unsupported or oversized KMZ entry.');
    const start=p+30+v.getUint16(p+26,true)+v.getUint16(p+28,true);
    if(start+f.compressed>end) throw Error('Truncated KMZ entry.');
    const bytes=a.subarray(start,start+f.compressed);
    if(f.method===0){if(bytes.length!==f.size) throw Error('Invalid KMZ size.'); return new TextDecoder().decode(bytes);}
    if(f.method!==8||typeof DecompressionStream==='undefined') throw Error('KMZ compression not supported by this browser. Extract and upload the KML instead.');
    const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    let total=0, chunks=[];
    try{while(true){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>MAX_FILE||total>f.size) throw Error('Oversized KMZ entry.');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
    if(total!==f.size)throw Error('Incomplete KMZ entry.');
    return new Blob(chunks).text();
  }
  async function parse(file){
    if(!file||file.size>MAX_FILE)throw Error('Choose a GIS file up to 5 MB.');
    const ext=file.name.split('.').pop().toLowerCase();
    if(ext==='kmz')return kml(await unzipKml(await file.arrayBuffer()));
    if(ext==='kml')return kml(await file.text());
    if(['json','geojson'].includes(ext))return validate(JSON.parse(await file.text()));
    throw Error('Choose a KML, KMZ or GeoJSON file.');
  }
  let current;
  function render(container,layers){
    if(current){current.remove();current=null;}
    container.replaceChildren();
    const usable=layers.filter(l=>l.geometryJson);
    if(!usable.length){container.textContent='No GIS layers have been added to this property yet.';return;}
    if(!root.L){container.textContent='Map library could not load. Refresh to retry.';return;}
    const L=root.L, mapEl=document.createElement('div');
    mapEl.style.cssText='height:clamp(350px,65vh,680px);background:#26392f;border-radius:4px;z-index:0';
    mapEl.setAttribute('aria-label','Interactive property aerial map');
    const legend=document.createElement('div');legend.style.cssText='display:flex;flex-wrap:wrap;gap:8px 16px;padding:12px 0;font-size:13px';
    const status=document.createElement('p');status.style.cssText='font-size:12px;color:var(--moss)';
    container.append(mapEl,legend,status);
    const map=current=L.map(mapEl,{maxZoom:20});
    const base=L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',{maxNativeZoom:19,maxZoom:20,attribution:'Imagery: USGS The National Map / USDA NAIP',noWrap:true});
    let dynamic=false, image=null, imageRequest=0, loaded=0, failed=0;
    function dynamicImage(){
      if(!dynamic||!mapEl.isConnected)return;
      const b=map.getBounds(), p=L.CRS.EPSG3857.project(b.getSouthWest()), q=L.CRS.EPSG3857.project(b.getNorthEast()), size=map.getSize();
      const query=new URLSearchParams({bbox:[p.x,p.y,q.x,q.y].join(','),bboxSR:'3857',imageSR:'3857',size:[Math.min(1600,size.x),Math.min(1600,size.y)].join(','),format:'jpg',f:'image'});
      const id=++imageRequest;
      const next=L.imageOverlay('https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage?'+query,b,{pane:'tilePane',opacity:0});
      next.on('load',()=>{if(id!==imageRequest||!dynamic){next.remove();return;}if(image)image.remove();image=next;image.setOpacity(1);status.textContent='Aerial imagery: USGS / USDA NAIP.';});
      next.on('error',()=>{next.remove();if(id===imageRequest)status.textContent='Aerial imagery is unavailable. The GIS outlines and scale remain visible.';});
      next.addTo(map);
    }
    let fallbackControl;
    function switchImagery(){
      if(dynamic)return;
      dynamic=true;map.removeLayer(base);map.attributionControl.addAttribution('Imagery: USGS The National Map / USDA NAIP');if(fallbackControl)fallbackControl.textContent='USGS NAIP imagery';
      status.textContent='Loading alternate aerial imagery…';dynamicImage();
    }
    base.on('tileload',()=>{loaded++;if(!dynamic)status.textContent='';});
    base.on('tileerror',()=>{failed++;if(!dynamic)status.textContent='Some aerial imagery could not load. GIS outlines remain available.';});
    base.on('load',()=>{if(!dynamic&&failed>0&&loaded===0)switchImagery();});
    map.on('moveend',()=>{if(dynamic)dynamicImage();else{loaded=0;failed=0;}});
    
    const bounds=L.latLngBounds([]);
    usable.forEach(layer=>{
      try{
        const color=(TYPES[layer.layerType]||TYPES.other)[1];
        const geo=L.geoJSON(validate(JSON.parse(layer.geometryJson)),{style:{color,weight:3,fillOpacity:.22},pointToLayer:(_,latlng)=>L.circleMarker(latlng,{radius:6,color,fillColor:color,fillOpacity:.9,weight:2}),onEachFeature:(f,l)=>{const el=document.createElement('span');el.textContent=f.properties.name||layer.title;l.bindPopup(el);}}).addTo(map);
        bounds.extend(geo.getBounds());
        const label=document.createElement('label');label.style.cssText='display:inline-flex;align-items:center;gap:6px;cursor:pointer';
        const check=document.createElement('input');check.type='checkbox';check.checked=true;
        check.addEventListener('change',()=>check.checked?geo.addTo(map):map.removeLayer(geo));
        const swatch=document.createElement('span');swatch.style.cssText='width:13px;height:13px;display:inline-block;border:1px solid #777;background:'+color;
        label.append(check,swatch,document.createTextNode(layer.title+(layer.clientVisible===false?' (draft)':'')));legend.append(label);
      }catch(e){status.textContent='A GIS layer could not be displayed: '+e.message;}
    });
    if(bounds.isValid())map.fitBounds(bounds,{padding:[24,24],maxZoom:17});else map.setView([0,0],2);
    base.addTo(map);
    const fit=document.createElement('button');fit.type='button';fit.className='btn btn-ghost btn-sm';fit.textContent='Fit property';fit.onclick=()=>{if(bounds.isValid())map.fitBounds(bounds,{padding:[24,24],maxZoom:17});else map.setView([0,0],2);
    base.addTo(map);};legend.append(fit);
    fallbackControl=document.createElement('button');fallbackControl.type='button';fallbackControl.className='btn btn-ghost btn-sm';fallbackControl.textContent='Try alternate aerial imagery';fallbackControl.onclick=switchImagery;legend.append(fallbackControl);
    L.control.scale({imperial:true,metric:false}).addTo(map);
    requestAnimationFrame(()=>map.invalidateSize());
  }
  root.shcGIS={TYPES,validate,parse,kml,unzipKml,render};
})(typeof window==='undefined'?globalThis:window);
