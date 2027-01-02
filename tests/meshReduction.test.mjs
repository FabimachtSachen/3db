import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reduceIndexedTriangles} from '../src/meshReduction.ts';

test('3MF preview reduces a 320k-triangle grid into a bounded detailed mesh',()=>{
  const width=400,height=400;
  const vertices=[];
  for(let y=0;y<=height;y++)for(let x=0;x<=width;x++){
    vertices.push([x*0.1,y*0.1,Math.sin(x*0.09)*Math.cos(y*0.11)*0.25]);
  }
  const input=new Uint32Array(width*height*6);
  let p=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const a=y*(width+1)+x,b=a+1,c=a+(width+1),d=c+1;
    input.set([a,b,c,b,d,c],p);p+=6;
  }
  const before=Array.from(input.subarray(0,12));
  const result=reduceIndexedTriangles(vertices,input,240_000);
  assert.equal(result.sourceTriangles,320_000);
  assert.equal(result.reduced,true);
  assert.ok(result.indices.length/3>=150_000,'not enough detail in regular mesh');
  assert.ok(result.indices.length/3<=240_000,'exceeded WebGL budget');
  assert.deepEqual(Array.from(input.subarray(0,12)),before,'source data must be unchanged');
  assert.ok(result.indices.every(index=>index<result.vertices.length),'index outside output');
});

test('3MF preview rejects corrupt indices and invalid coordinates',()=>{
  assert.throws(()=>reduceIndexedTriangles([[0,0,0],[1,0,0],[0,1,0]],new Uint32Array([0,1,42]),100),/index/i);
  assert.throws(()=>reduceIndexedTriangles([[0,0,0],[Number.NaN,0,0],[0,1,0],[1,1,0]],new Uint32Array([0,1,2,1,2,3]),1),/koordinaten/i);
  assert.throws(()=>reduceIndexedTriangles([[0,0,0]],new Uint32Array([0,0,0]),0),/Budget/);
});
