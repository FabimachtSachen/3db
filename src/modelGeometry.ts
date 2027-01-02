// Geometry retains source X/Y/Z axes. Positions are centered in millimetres
// before conversion to Float32, preserving precision for far-offset models.
import {reduceIndexedTriangles} from './meshReduction';

export type Matrix = number[];
export type PreviewSource = {format: string; bytes: number[]; documents: {path: string; xml: string}[]; simplification?: {sourceTriangles:number;previewTriangles:number;originalDimensions:number[]}};
export type Model = {positions: Float32Array; dimensions: number[]; center: number[]; parts: number; warnings: string[];originalDimensions?:number[];sourceTriangles?:number};
export const MAX_TRIANGLES = 300_000;
export const identity = (): Matrix => [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
export function multiply(a: Matrix, b: Matrix): Matrix {
  const out = Array(16).fill(0);
  for(let c=0;c<4;c++)for(let r=0;r<4;r++)for(let k=0;k<4;k++)out[c*4+r]+=a[k*4+r]*b[c*4+k];
  return out;
}
export function transformPoint(m: Matrix, p: number[]): number[] {
  return [0,1,2].map(r=>m[r]*p[0]+m[4+r]*p[1]+m[8+r]*p[2]+m[12+r]);
}
export function parseTransform(value: string | null): Matrix {
  if(value===null)return identity();
  const n=value.trim().split(/\s+/).map(Number);
  if(n.length!==12||n.some(x=>!Number.isFinite(x)))throw Error('Ungültige 3MF-Transformation');
  return [n[0],n[1],n[2],0,n[3],n[4],n[5],0,n[6],n[7],n[8],0,n[9],n[10],n[11],1];
}
export function unitScale(unit: string): number {
  const n: Record<string,number>={micron:0.001,millimeter:1,centimeter:10,inch:25.4,foot:304.8,meter:1000};
  if(!(unit in n))throw Error('Unbekannte 3MF-Einheit: '+unit);
  return n[unit];
}
const scale=(s:number):Matrix=>[s,0,0,0,0,s,0,0,0,0,s,0,0,0,0,1];
function finish(points: number[], parts: number, warnings: string[]): Model {
  if(!points.length||points.length%9)throw Error('Keine darstellbaren Dreiecke im Modell');
  if(points.length/9>MAX_TRIANGLES)throw Error('Modell überschreitet das Limit von 300.000 Dreiecken');
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  points.forEach((v,i)=>{
    if(!Number.isFinite(v)||Math.abs(v)>1e9)throw Error('Ungültige oder zu große Modellkoordinaten');
    const axis=i%3;min[axis]=Math.min(min[axis],v);max[axis]=Math.max(max[axis],v);
  });
  const dimensions=max.map((v,i)=>v-min[i]);
  if(Math.max(...dimensions)===0)throw Error('Modell besitzt keine Ausdehnung');
  const center=min.map((v,i)=>(v+max[i])/2);
  return {positions:new Float32Array(points.map((v,i)=>v-center[i%3])),dimensions,center,parts,warnings};
}
export function parseStl(bytes: Uint8Array): Model {
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const count=bytes.length>=84?data.getUint32(80,true):0;
  const points:number[]=[];
  // Binary STL headers may start with "solid"; byte count is authoritative.
  if(bytes.length>=84&&84+count*50===bytes.length){
    if(count>MAX_TRIANGLES)throw Error('Zu viele STL-Dreiecke');
    for(let i=0;i<count;i++)for(let j=0;j<9;j++)points.push(data.getFloat32(84+i*50+12+j*4,true));
  }else{
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    if(!/^\s*solid\b/i.test(text)||! /\bendsolid\b/i.test(text))throw Error('Ungültige oder abgeschnittene STL-Datei');
    // Validate every facet rather than silently accepting a partial mesh.
    const facets=[...text.matchAll(/facet\s+normal\s+[^\r\n]+\s+outer\s+loop\s+([\s\S]*?)\s+endloop\s+endfacet/gi)];
    if(facets.length>MAX_TRIANGLES)throw Error('Zu viele STL-Dreiecke');
    if(facets.length!==(text.match(/\bendfacet\b/gi)||[]).length||facets.length!==(text.match(/\bfacet\b/gi)||[]).length)throw Error('Ungültige STL-Facetten');
    for(const facet of facets){
      const vertices=[...facet[1].matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)];
      if(vertices.length!==3)throw Error('STL-Facette benötigt drei Eckpunkte');
      for(const v of vertices)points.push(Number(v[1]),Number(v[2]),Number(v[3]));
    }
  }
  return finish(points,1,['STL enthält keine Einheit; Koordinaten werden als Millimeter interpretiert.']);
}
const children=(e:Element,name:string)=>Array.from(e.children).filter(x=>x.localName===name);
const child=(e:Element,name:string)=>children(e,name)[0];
function xmlDocument(xml:string):Element {
  if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('DTD und Entities sind in 3MF nicht erlaubt');
  const doc=new DOMParser().parseFromString(xml,'application/xml');
  if(doc.getElementsByTagName('parsererror').length||doc.getElementsByTagNameNS('*','parsererror').length)throw Error('Ungültiges 3MF-XML');
  return doc.documentElement;
}
function numberAttribute(e:Element,name:string):number {
  const value=e.getAttribute(name);
  if(value===null||!value.trim()||!Number.isFinite(Number(value)))throw Error('Ungültiges 3MF-Attribut: '+name);
  return Number(value);
}
export function resolvePartPath(base:string,target:string):string {
  let decoded:string;
  try{decoded=decodeURIComponent(target)}catch{throw Error('Ungültiger 3MF-Verweis')}
  if(/[\\:#?]/.test(decoded))throw Error('Externe 3MF-Verweise sind nicht erlaubt');
  const segments=(decoded.startsWith('/')?decoded.slice(1):base.slice(0,base.lastIndexOf('/')+1)+decoded).split('/');
  const result:string[]=[];
  for(const s of segments){if(s==='..'){if(!result.length)throw Error('3MF-Pfad verlässt das Archiv');result.pop()}else if(s&&s!=='.')result.push(s)}
  return result.join('/');
}
export function parseThreeMf(documents: PreviewSource['documents'], parseXml:(xml:string)=>Element=xmlDocument): Model {
  const core='http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
  const production='http://schemas.microsoft.com/3dmanufacturing/production/2015/06';
  const roots=new Map<string,Element>();
  const units=new Map<string,number>();
  for(const d of documents){
    if(!d.path.toLowerCase().endsWith('.model'))continue;
    const root=parseXml(d.xml);
    if(root.localName!=='model'||root.namespaceURI!==core)throw Error('Nicht unterstütztes 3MF-Modellformat');
    for(const prefix of (root.getAttribute('requiredextensions')||'').split(/\s+/).filter(Boolean)){
      if(root.lookupNamespaceURI(prefix)!==production)throw Error('Benötigte 3MF-Erweiterung wird nicht unterstützt: '+prefix);
    }
    roots.set(d.path,root);units.set(d.path,unitScale(root.getAttribute('unit')||'millimeter'));
  }
  const relationships=documents.find(d=>d.path==='_rels/.rels');
  let rootPath:string;
  if(relationships){
    const rel=children(parseXml(relationships.xml),'Relationship').find(e=>e.getAttribute('Type')==='http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel');
    if(!rel||rel.getAttribute('TargetMode')==='External')throw Error('Kein lokales 3MF-Hauptmodell');
    rootPath=resolvePartPath('',rel.getAttribute('Target')||'');
  }else{
    // Compatibility fallback for slicer packages omitting OPC relationships.
    rootPath=roots.has('3D/3dmodel.model')?'3D/3dmodel.model':'';
  }
  if(!roots.has(rootPath))throw Error('3MF-Hauptmodell fehlt');
  const objects=new Map<string,Map<string,Element>>();
  for(const [path,root] of roots){
    const map=new Map<string,Element>();
    const resources=child(root,'resources');
    if(resources)for(const obj of children(resources,'object')){
      const id=obj.getAttribute('id');
      if(!id||map.has(id))throw Error('Ungültige oder doppelte 3MF-Objekt-ID');
      map.set(id,obj);
    }
    objects.set(path,map);
  }
  const points:number[]=[];let parts=0,instances=0,sourceTriangles=0;
  const rawMin=[Infinity,Infinity,Infinity],rawMax=[-Infinity,-Infinity,-Infinity];
  let reduced=false;
  const warnings=['Geometrievorschau ohne Slicer-Einstellungen, Texturen oder verbindliche Filamentfarben.'];
  const visit=(path:string,id:string,matrix:Matrix,ancestors:Set<string>)=>{
    const key=path+'#'+id;
    if(ancestors.has(key)||ancestors.size>64)throw Error('Zyklische oder zu tiefe 3MF-Bauteilstruktur');
    if(++instances>10000)throw Error('Zu viele 3MF-Bauteilinstanzen');
    const obj=objects.get(path)?.get(id);
    if(!obj)throw Error('3MF-Bauteil fehlt: '+key);
    const next=new Set(ancestors);next.add(key);
    const mesh=child(obj,'mesh'),components=child(obj,'components');
    if(Boolean(mesh)===Boolean(components))throw Error('3MF-Objekt benötigt Mesh oder Bauteile');
    if(mesh){
      const vertices=child(mesh,'vertices'),triangles=child(mesh,'triangles');
      if(!vertices||!triangles)throw Error('Unvollständiges 3MF-Mesh');
      const vs=children(vertices,'vertex');
      const ts=children(triangles,'triangle');
      const coords=vs.map(v=>['x','y','z'].map(a=>numberAttribute(v,a)));
      const triangleIndices=new Uint32Array(ts.length*3);
      for(let i=0;i<ts.length;i++)for(let axis=0;axis<3;axis++){
        const index=numberAttribute(ts[i],['v1','v2','v3'][axis]);
        if(!Number.isSafeInteger(index)||index<0||index>=coords.length)throw Error('Ungültiger 3MF-Dreiecksindex');
        triangleIndices[i*3+axis]=index;
      }
      // The 3MF source is immutable; only the render geometry is reduced.
      const remaining=MAX_TRIANGLES-Math.floor(points.length/9);
      if(remaining<=0)throw Error('3MF-Vorschau enthält zu viele Bauteilinstanzen');
      const budget=Math.min(240_000,remaining);
      const simplified=reduceIndexedTriangles(coords,triangleIndices,budget);
      sourceTriangles+=ts.length;
      reduced ||= simplified.reduced;
      if(simplified.reduced){
        // Count original source coordinates before clustering; dimensions in mm
        // account for the component and build transformations.
        for(const v of coords){
          const p=transformPoint(matrix,v);
          for(let axis=0;axis<3;axis++){
            rawMin[axis]=Math.min(rawMin[axis],p[axis]);
            rawMax[axis]=Math.max(rawMax[axis],p[axis]);
          }
        }
      }
      for(const index of simplified.indices){
        points.push(...transformPoint(matrix,simplified.vertices[index]));
      }
      if(ts.length)parts++;
    }else if(components){
      for(const c of children(components,'component')){
        const target=c.getAttributeNS(production,'path');
        const targetPath=target?resolvePartPath('',target):path;
        if(!units.has(targetPath))throw Error('Verknüpfte 3MF-Modelldatei fehlt: '+targetPath);
        const local=multiply(parseTransform(c.getAttribute('transform')),scale(units.get(targetPath)!/units.get(path)!));
        visit(targetPath,c.getAttribute('objectid')||'',multiply(matrix,local),next);
      }
    }
  };
  const build=child(roots.get(rootPath)!,'build');
  if(!build)throw Error('3MF enthält keine Bauanordnung');
  for(const item of children(build,'item')){
    if(item.getAttribute('printable')==='false'||item.getAttribute('printable')==='0'){warnings.push('Nicht druckbare Bauobjekte wurden ausgelassen.');continue}
    visit(rootPath,item.getAttribute('objectid')||'',multiply(scale(units.get(rootPath)!),parseTransform(item.getAttribute('transform'))),new Set());
  }
  const result=finish(points,parts,warnings);
  if(reduced){
    result.sourceTriangles=sourceTriangles;
    if(rawMin.every(Number.isFinite)&&rawMax.every(Number.isFinite)){
      result.originalDimensions=rawMax.map((v,i)=>v-rawMin[i]);
    }
    result.warnings.push(`3MF-Vorschau vereinfacht: ${sourceTriangles.toLocaleString('de-DE')} Originaldreiecke → ${(result.positions.length/9).toLocaleString('de-DE')} Anzeigedreiecke. Die 3MF-Datei bleibt unverändert.`);
  }
  return result;
}
export function parseModel(source: PreviewSource):Model {
  let model:Model;
  if(source.format==='stl')model=parseStl(new Uint8Array(source.bytes));
  else if(source.format==='3mf')model=parseThreeMf(source.documents);
  else if(source.format==='obj')model=parseObj(new TextDecoder().decode(new Uint8Array(source.bytes)));
  else throw Error('Nicht unterstütztes Modellformat');
  if(source.simplification){
    const info=source.simplification;
    model.originalDimensions=info.originalDimensions;
    model.sourceTriangles=info.sourceTriangles;
    model.warnings.push(`Optimierte Vorschau: ${info.sourceTriangles.toLocaleString('de-DE')} → ${info.previewTriangles.toLocaleString('de-DE')} Dreiecke. Die originale Datei wird nicht verändert.`);
  }
  return model;
}

export function parseObj(text: string): Model {
  const vertices: number[][] = [];
  const points: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [kind, ...fields] = line.split('#', 1)[0].trim().split(/\s+/);
    if (kind === 'v') {
      const vertex = fields.slice(0, 3).map(Number);
      if (vertex.length !== 3 || !vertex.every(Number.isFinite)) throw Error('Ungültiger OBJ-Vertex');
      vertices.push(vertex);
    }
    if (kind !== 'f') continue;
    if (fields.length < 3 || points.length / 9 + fields.length - 2 > MAX_TRIANGLES) {
      throw Error('Ungültige oder zu große OBJ-Fläche');
    }
    const face = fields.map(field => {
      const index = Number(field.split('/')[0]);
      const resolved = index > 0 ? index - 1 : vertices.length + index;
      if (!Number.isInteger(index) || !index || !vertices[resolved]) throw Error('Ungültiger OBJ-Index');
      return vertices[resolved];
    });
    for (let i = 1; i < face.length - 1; i++) points.push(...face[0], ...face[i], ...face[i + 1]);
  }
  return finish(points, 1, ['OBJ enthält keine verbindliche Einheit; Koordinaten werden als Millimeter interpretiert.']);
}
