import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseThreeMf} from '../src/modelGeometry.ts';

// These tests isolate graph assembly from DOMParser. The browser suite tests
// actual XML parsing using the same geometry code and real browser DOM.
const core='http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const prod='http://schemas.microsoft.com/3dmanufacturing/production/2015/06';
function node(localName,attributes={},children=[]){
  return {localName,namespaceURI:core,children,
    getAttribute:name=>attributes[name]??null,
    getAttributeNS:(ns,name)=>ns===prod?attributes['p:'+name]??null:null,
    lookupNamespaceURI:prefix=>prefix==='p'?prod:null};
}
const mesh=(id='1')=>node('object',{id},[node('mesh',{},[
  node('vertices',{},[[0,0,0],[2,0,0],[0,3,4]].map(([x,y,z])=>node('vertex',{x:String(x),y:String(y),z:String(z)}))),
  node('triangles',{},[node('triangle',{v1:'0',v2:'1',v3:'2'})])
])]);
const model=(objects,items=[node('item',{objectid:'1'})],unit='millimeter',attrs={})=>node('model',{unit,...attrs},[node('resources',{},objects),node('build',{},items)]);
const component=(id,attrs={})=>node('component',{objectid:id,...attrs});
const group=(id,components)=>node('object',{id},[node('components',{},components)]);
function assemble(root,extras=[]){
  const documents=[{path:'3D/3dmodel.model',xml:root},...extras];
  return parseThreeMf(documents,x=>x);
}
test('3MF graph applies build and nested component transforms to every instance',()=>{
  const root=model([mesh(),group('2',[component('1',{transform:'1 0 0 0 1 0 0 0 1 10 0 0'})])],
    [node('item',{objectid:'1'}),node('item',{objectid:'2',transform:'0 1 0 -1 0 0 0 0 1 0 0 0'})]);
  const m=assemble(root);assert.equal(m.parts,2);assert.deepEqual(m.dimensions,[5,12,4]);
  assert.equal(m.positions.length,18);
});
test('3MF production graph resolves external parts and converts distinct units',()=>{
  const root=model([group('2',[component('1',{'p:path':'/3D/Objects/part.model',transform:'1 0 0 0 1 0 0 0 1 10 0 0'})])],
    [node('item',{objectid:'2'})],'millimeter',{requiredextensions:'p'});
  const m=assemble(root,[{path:'3D/Objects/part.model',xml:model([mesh()],undefined,'centimeter')}]);
  assert.deepEqual(m.dimensions,[20,30,40]);assert.deepEqual(m.center,[20,15,20]);assert.equal(m.parts,1);
});
test('3MF graph skips unused resources and non-printable build items',()=>{
  const m=assemble(model([mesh(),mesh('99')],[node('item',{objectid:'1'}),node('item',{objectid:'99',printable:'false'})]));
  assert.equal(m.parts,1);assert.deepEqual(m.dimensions,[2,3,4]);
  assert.equal(m.warnings.length,2);
});
test('3MF graph rejects cycles, missing parts, invalid indices and required extensions',()=>{
  assert.throws(()=>assemble(model([group('1',[component('1')])])),/3MF/);
  assert.throws(()=>assemble(model([mesh()],[node('item',{objectid:'99'})])),/3MF/);
  assert.throws(()=>assemble(model([group('1',[component('1',{'p:path':'/3D/missing.model'})])])),/3MF/);
  assert.throws(()=>assemble(model([mesh()],undefined,undefined,{requiredextensions:'unknown'})),/3MF/);
  const bad=mesh();bad.children[0].children[1].children[0]=node('triangle',{v1:'0',v2:'1',v3:'999'});
  assert.throws(()=>assemble(model([bad])),/3MF/);
  assert.throws(()=>assemble(model([mesh(),mesh()])),/3MF/);
});
test('3MF OPC root relationship selects a non-default main model',()=>{
  const relationship=node('Relationships',{},[node('Relationship',{Type:'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel',Target:'/3D/main.model'})]);
  const m=parseThreeMf([{path:'_rels/.rels',xml:relationship},{path:'3D/main.model',xml:model([mesh()],undefined,'inch')}],x=>x);
  assert.deepEqual(m.dimensions,[50.8,76.19999999999999,101.6]);
});
