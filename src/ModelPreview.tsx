import {useEffect,useRef,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {parseModel} from './modelGeometry';
import type {Model,PreviewSource} from './modelGeometry';
import {createModelRenderer} from './modelRenderer';

export default function ModelPreview({projectId,relativePath,onClose,hidePath=false}:{projectId:string;relativePath:string;onClose:()=>void;hidePath?:boolean}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const controls=useRef<ReturnType<typeof createModelRenderer>|null>(null);
  const [model,setModel]=useState<Model|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let cancelled=false;setModel(null);setError('');
    void invoke<PreviewSource>('read_model_preview',{id:projectId,relativePath}).then(source=>{
      if(cancelled)return;
      const parsed=parseModel(source);
      if(!cancelled)setModel(parsed);
    }).catch(e=>{if(!cancelled)setError(String(e))});
    return()=>{cancelled=true};
  },[projectId,relativePath,attempt]);
  useEffect(()=>{
    if(!model||error||!canvas.current)return;
    try{
      const viewer=createModelRenderer(canvas.current,model,setError);controls.current=viewer;
      return()=>{controls.current=null;viewer.dispose()};
    }catch(e){setError(String(e))}
  },[model,error]);
  const format=(n:number)=>n.toLocaleString('de-DE',{maximumFractionDigits:3});
  return <section className="model-preview" aria-label="3D-Modellvorschau">
    <div className="panel-heading"><div><h3>3D-Vorschau</h3>{!hidePath&&<p className="model-path">{relativePath}</p>}</div><button className="btn tiny" onClick={onClose}>Vorschau schließen</button></div>
    {error?<div role="alert"><p>{error}</p><button className="btn" onClick={()=>setAttempt(v=>v+1)}>Erneut laden</button></div>:<>
      {!model&&<p role="status">Lade Modell …</p>}
      {model&&<>
        <div className="buttons"><button className="btn tiny" onClick={()=>controls.current?.reset()}>Zentrieren / Ansicht zurücksetzen</button><button className="btn tiny" aria-label="Vergrößern" onClick={()=>controls.current?.zoom(-0.2)}>+</button><button className="btn tiny" aria-label="Verkleinern" onClick={()=>controls.current?.zoom(0.2)}>−</button><button className="btn tiny" onClick={()=>setAttempt(v=>v+1)}>Modell neu laden</button></div>
        <canvas ref={canvas} className="model-canvas" tabIndex={0} aria-label="Interaktive 3D-Ansicht" aria-describedby="model-preview-help"/>
        <p id="model-preview-help" className="muted">Drehen: linke Maustaste · Zoomen: Mausrad · Verschieben: rechte/mittlere Maustaste oder Umschalt + Ziehen. Tastatur: Pfeile drehen, Umschalt + Pfeile verschieben, +/− zoomen, Pos1 setzt zurück.</p>
        <p><strong>X × Y × Z: {(model.originalDimensions||model.dimensions).map(format).join(' × ')} mm</strong><br/>{model.parts} Mesh-Instanz(en) · {format(model.positions.length/9)} Vorschau-Dreiecke{model.sourceTriangles ? ` (Original: ${format(model.sourceTriangles)})` : ''} · Z zeigt nach oben</p>
        {model.warnings.map((w,i)=><p className="muted" key={i}>{w}</p>)}
      </>}
    </>}
  </section>;
}
