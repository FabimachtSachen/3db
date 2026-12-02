import type {Model} from './modelGeometry';

// Small, demand-rendered WebGL viewer: no library files, thumbnails or preferences are written.
export function createModelRenderer(canvas:HTMLCanvasElement, model:Model, onError:(message:string)=>void,
  {interactive = true, onFirstFrame, tint = [0.30, 0.64, 0.91]}:
    {interactive?: boolean; onFirstFrame?: () => void; tint?: readonly [number, number, number]} = {}) {
  const gl=canvas.getContext('webgl',{antialias:true,alpha:false});
  if(!gl)throw Error('WebGL ist nicht verfügbar. Bitte WebView2 und Grafiktreiber prüfen.');
  const shaders:WebGLShader[]=[];let program:WebGLProgram|null=null,buffer:WebGLBuffer|null=null;
  const release=()=>{if(buffer)gl.deleteBuffer(buffer);if(program)gl.deleteProgram(program);shaders.forEach(s=>gl.deleteShader(s))};
  try{
    const compile=(type:number,source:string)=>{
      const shader=gl.createShader(type);
      if(!shader)throw Error('Grafikspeicher nicht verfügbar');
      shaders.push(shader);gl.shaderSource(shader,source);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error('WebGL-Shader konnte nicht erstellt werden');
      return shader;
    };
    const vertex=compile(gl.VERTEX_SHADER,`attribute vec3 position; attribute vec3 normal;
      uniform mat4 projection; uniform mat4 view; varying vec3 n;
      void main(){ n=normal; gl_Position=projection*view*vec4(position,1.0); }`);
    const fragment=compile(gl.FRAGMENT_SHADER,`precision mediump float; varying vec3 n; uniform vec3 tint;
      void main(){ vec3 normal=normalize(n); if(!gl_FrontFacing)normal=-normal;
        float light=0.35+0.65*max(dot(normal,normalize(vec3(0.5,-0.6,1.0))),0.0);
        gl_FragColor=vec4(tint*light,1.0); }`);
    program=gl.createProgram();if(!program)throw Error('WebGL-Programm fehlt');
    gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('WebGL-Programm konnte nicht verknüpft werden');
    gl.useProgram(program);
    gl.uniform3f(gl.getUniformLocation(program, 'tint'), ...tint);
    const radius=Math.hypot(...model.dimensions)/2;
    const vertices=new Float32Array(model.positions.length*2);
    for(let i=0;i<model.positions.length;i+=9){
      const p=Array.from(model.positions.slice(i,i+9),v=>v/radius);
      const a=[p[3]-p[0],p[4]-p[1],p[5]-p[2]],b=[p[6]-p[0],p[7]-p[1],p[8]-p[2]];
      const n=cross(a,b),len=Math.hypot(...n)||1;
      for(let j=0;j<3;j++){vertices.set(p.slice(j*3,j*3+3),i*2+j*6);vertices.set(n.map(v=>v/len),i*2+j*6+3)}
    }
    buffer=gl.createBuffer();if(!buffer)throw Error('WebGL-Puffer fehlt');
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
    for(const [name,offset] of [['position',0],['normal',12]] as const){
      const location=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,3,gl.FLOAT,false,24,offset);
    }
    const projection=gl.getUniformLocation(program,'projection'),view=gl.getUniformLocation(program,'view');
    gl.enable(gl.DEPTH_TEST);gl.clearColor(0.065,0.085,0.12,1);
    let yaw=-Math.PI/4,pitch=Math.PI/5,distance=4,pan=[0,0,0],frame=0,disposed=false;
    const basis=()=>{
      const direction=[Math.cos(pitch)*Math.cos(yaw),Math.cos(pitch)*Math.sin(yaw),Math.sin(pitch)];
      const right=normalize(cross([0,0,1],direction));
      return {direction,right,up:cross(direction,right)};
    };
    let firstFrame = true;
    const draw=()=>{
      frame=0;if(disposed||gl.isContextLost())return;
      const ratio=Math.min(window.devicePixelRatio||1,2);
      canvas.width=Math.max(1,Math.round(canvas.clientWidth*ratio));canvas.height=Math.max(1,Math.round(canvas.clientHeight*ratio));
      gl.viewport(0,0,canvas.width,canvas.height);
      const aspect=canvas.width/canvas.height,f=1/Math.tan(Math.PI/8),near=0.001,far=1000;
      gl.uniformMatrix4fv(projection,false,new Float32Array([f/aspect,0,0,0,0,f,0,0,0,0,(far+near)/(near-far),-1,0,0,2*far*near/(near-far),0]));
      const {direction:z,right:x,up:y}=basis(),eye=z.map((v,i)=>pan[i]+v*distance);
      gl.uniformMatrix4fv(view,false,new Float32Array([x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot(x,eye),-dot(y,eye),-dot(z,eye),1]));
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.drawArrays(gl.TRIANGLES,0,model.positions.length/3);
      if (firstFrame) {
        firstFrame = false;
        onFirstFrame?.();
      }
    };
    const request=()=>{if(!disposed&&!frame)frame=requestAnimationFrame(draw)};
    const reset=()=>{
      yaw=-Math.PI/4;pitch=Math.PI/5;pan=[0,0,0];
      const aspect=Math.max(canvas.clientWidth,1)/Math.max(canvas.clientHeight,1);
      distance=1.15/Math.sin(Math.min(Math.PI/8,Math.atan(Math.tan(Math.PI/8)*aspect)));
      request();
    };
    const zoom=(delta:number)=>{distance=Math.max(0.15,Math.min(100,distance*Math.exp(delta)));request()};
    const move=(dx:number,dy:number)=>{
      const {right,up}=basis(),factor=distance*2*Math.tan(Math.PI/8)/Math.max(canvas.clientHeight,1);
      pan=pan.map((v,i)=>v-dx*factor*right[i]+dy*factor*up[i]);request();
    };
    const rotate=(dx:number,dy:number)=>{yaw-=dx*0.008;pitch=Math.max(-Math.PI/2+0.01,Math.min(Math.PI/2-0.01,pitch+dy*0.008));request()};
    let pointer:{id:number;x:number;y:number;pan:boolean}|null=null;
    const down=(e:PointerEvent)=>{
      if(pointer)return;e.preventDefault();canvas.focus();canvas.setPointerCapture(e.pointerId);
      pointer={id:e.pointerId,x:e.clientX,y:e.clientY,pan:e.button!==0||e.shiftKey};
    };
    const drag=(e:PointerEvent)=>{
      if(!pointer||pointer.id!==e.pointerId)return;
      const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;
      if(pointer.pan)move(dx,dy);else rotate(dx,dy);
      pointer.x=e.clientX;pointer.y=e.clientY;
    };
    const up=(e:PointerEvent)=>{if(pointer?.id===e.pointerId){pointer=null;if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId)}};
    const wheel=(e:WheelEvent)=>{e.preventDefault();zoom(Math.max(-0.5,Math.min(0.5,e.deltaY*(e.deltaMode===0?0.001:0.03))))};
    const menu=(e:Event)=>e.preventDefault();
    const key=(e:KeyboardEvent)=>{
      const dirs:Record<string,number[]>={ArrowLeft:[-12,0],ArrowRight:[12,0],ArrowUp:[0,-12],ArrowDown:[0,12]};
      if(dirs[e.key]){e.preventDefault();const [x,y]=dirs[e.key];if(e.shiftKey)move(x,y);else rotate(x,y)}
      if(['+','=','-','Home'].includes(e.key)){e.preventDefault();if(e.key==='Home')reset();else zoom(e.key==='-'?0.15:-0.15)}
    };
    const lost=(e:Event)=>{e.preventDefault();onError('Grafikkontext verloren. Bitte Vorschau neu laden.')};
    if (interactive) {
      canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointermove',drag);
      canvas.addEventListener('pointerup',up);canvas.addEventListener('pointercancel',up);canvas.addEventListener('lostpointercapture',up);
      canvas.addEventListener('wheel',wheel,{passive:false});canvas.addEventListener('contextmenu',menu);canvas.addEventListener('keydown',key);
    }
    canvas.addEventListener('webglcontextlost',lost);
    const observer=new ResizeObserver(request);observer.observe(canvas);reset();
    const setHorizontalOrbit = (position: number) => {
      yaw = -Math.PI / 4 - Math.max(-1, Math.min(1, position)) * Math.PI / 2;
      request();
    };
    return {reset,zoom,setHorizontalOrbit,dispose:()=>{
      disposed=true;cancelAnimationFrame(frame);observer.disconnect();
      canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointermove',drag);canvas.removeEventListener('pointerup',up);
      canvas.removeEventListener('pointercancel',up);canvas.removeEventListener('lostpointercapture',up);canvas.removeEventListener('wheel',wheel);
      canvas.removeEventListener('contextmenu',menu);canvas.removeEventListener('keydown',key);canvas.removeEventListener('webglcontextlost',lost);release();
    }};
  }catch(e){release();throw e}
}
const dot=(a:number[],b:number[])=>a.reduce((s,v,i)=>s+v*b[i],0);
const cross=(a:number[],b:number[])=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const normalize=(a:number[])=>{const n=Math.hypot(...a)||1;return a.map(v=>v/n)};
