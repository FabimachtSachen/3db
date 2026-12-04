import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseStl,parseObj,parseTransform,transformPoint,multiply,unitScale,resolvePartPath,MAX_TRIANGLES} from '../src/modelGeometry.ts';

test('OBJ preview reads polygon faces, texture indices and relative vertex indices', () => {
  const model = parseObj('v 0 0 0\nv 4 0 0\nv 4 3 0\nv 0 3 0\nf -4/1 -3/2 -2/3 -1/4');
  assert.deepEqual(model.dimensions, [4, 3, 0]);
  assert.equal(model.positions.length, 18);
  assert.throws(() => parseObj('v 0 0 0\nf 1 2 3'), /OBJ-Index/);
});

const ascii=(vertices='vertex -2 0 1\nvertex 8 0 1\nvertex -2 20 31')=>new TextEncoder().encode('solid example\nfacet normal 0 0 1\nouter loop\n'+vertices+'\nendloop\nendfacet\nendsolid example');
test('ASCII STL dimensions and centering include negative coordinates',()=>{
  const m=parseStl(ascii());assert.deepEqual(m.dimensions,[10,20,30]);assert.deepEqual(m.center,[3,10,16]);assert.equal(m.parts,1);
});
test('binary STL with a solid header is detected by byte count',()=>{
  const bytes=new Uint8Array(134);bytes.set(new TextEncoder().encode('solid binary'));
  const v=new DataView(bytes.buffer);v.setUint32(80,1,true);
  [0,0,0,10,0,0,0,20,30].forEach((n,i)=>v.setFloat32(96+i*4,n,true));
  assert.deepEqual(parseStl(bytes).dimensions,[10,20,30]);
  v.setFloat32(96,NaN,true);assert.throws(()=>parseStl(bytes));
});
test('centering before Float32 conversion preserves small details far from the origin',()=>{
  const m=parseStl(ascii('vertex 999999990 0 0\nvertex 999999991 0 0\nvertex 999999990 1 1'));
  assert.deepEqual(m.dimensions,[1,1,1]);
  assert.deepEqual(Array.from(m.positions),[-0.5,-0.5,-0.5,0.5,-0.5,-0.5,-0.5,0.5,0.5]);
});
test('STL rejects empty, truncated, malformed, non-finite and excessive meshes',()=>{
  for(const bytes of [new Uint8Array(),new TextEncoder().encode('solid empty\nendsolid'),ascii('vertex NaN 0 0\nvertex 1 1 1\nvertex 2 2 2'),ascii('vertex 0 0 0'),ascii().slice(0,100)]){
    assert.throws(()=>parseStl(bytes));
  }
  const large=new Uint8Array(84+(MAX_TRIANGLES+1)*50);new DataView(large.buffer).setUint32(80,MAX_TRIANGLES+1,true);
  assert.throws(()=>parseStl(large),/STL/);
});
test('3MF row-vector transforms compose in parent/child order',()=>{
  const rotate=parseTransform('0 1 0 -1 0 0 0 0 1 10 20 30');
  const translate=parseTransform('1 0 0 0 1 0 0 0 1 2 3 4');
  assert.deepEqual(transformPoint(rotate,[1,2,3]),[8,21,33]);
  assert.deepEqual(transformPoint(multiply(rotate,translate),[1,2,3]),[5,23,37]);
  assert.throws(()=>parseTransform('1 2 3'));assert.throws(()=>parseTransform('NaN 0 0 0 1 0 0 0 1 0 0 0'));
});
test('all 3MF units convert to millimetres and unknown units fail',()=>{
  assert.deepEqual(['micron','millimeter','centimeter','inch','foot','meter'].map(unitScale),[0.001,1,10,25.4,304.8,1000]);
  assert.throws(()=>unitScale('yard'));
});
test('OPC part references normalize locally and never resolve to network resources',()=>{
  assert.equal(resolvePartPath('','/3D/Objects/part.model'),'3D/Objects/part.model');
  assert.equal(resolvePartPath('3D/main.model','Objects/part%20one.model'),'3D/Objects/part one.model');
  for(const p of ['../../outside.model','https://example.test/a.model','//host:80/a','C:/a.model','bad%ZZ']){
    assert.throws(()=>resolvePartPath('',p));
  }
});
